import { assertEquals } from 'jsr:@std/assert@1';
import { BUILD_IT, asksToBuild, isPureAffirmative } from './coachAffirm.ts';
import { setLanguage } from './i18n.ts';

Deno.test('the Build it button text forces the build', () => {
  assertEquals(isPureAffirmative(BUILD_IT), true);
});

Deno.test('a plain yes forces; a yes with a change does not', () => {
  assertEquals(isPureAffirmative('yes'), true);
  assertEquals(isPureAffirmative('yep build it'), true);
  assertEquals(isPureAffirmative('yes but bump volume'), false);
  assertEquals(isPureAffirmative(''), false);
});

Deno.test('Build it shows only under a question about building', () => {
  assertEquals(asksToBuild("That's a 10-week cut in 3 blocks. Want me to build it now, or adjust the shape first?"), true);
  assertEquals(asksToBuild('Phases below.\n\nShall I build this program?'), true);
  // Clarifying questions: the plan is not agreed yet.
  assertEquals(asksToBuild('Before I lay it out: how many days a week can you train?'), false);
  assertEquals(asksToBuild('Do you have a race on a set day? I can build around it.'), false);
  assertEquals(asksToBuild('Here is the plan.'), false);
  // "build" that is not about building the plan.
  assertEquals(asksToBuild('Do you want to build up your legs first?'), false);
  assertEquals(asksToBuild('Ready? Should I build the program as written?'), true);
  // Mentions building the plan but does not offer to.
  assertEquals(asksToBuild('Can I build it around your Sunday race?'), false);
  // Two closing questions: the offer is not the last one.
  assertEquals(asksToBuild('Three blocks, 10 weeks. Want me to build it? Or change the days first?'), true);
  assertEquals(asksToBuild('Shall I go ahead and build it?'), true);
  // An offer earlier in the message, then a new clarifying paragraph: not yet.
  assertEquals(asksToBuild('Want me to build it?\n\nActually, first: any injuries I should know about?'), false);
  assertEquals(asksToBuild(null), false);
});

Deno.test('German: a plain yes builds, a yes with more in it does not, and the offer is seen', () => {
  // An English app: as it was before German.
  assertEquals([isPureAffirmative('Klar'), asksToBuild('Soll ich den Plan erstellen?')], [false, false]);
  setLanguage('de');
  assertEquals(isPureAffirmative(BUILD_IT), true);
  for (const yes of ['Ja', 'ja, bitte', 'Mach das', 'Passt!']) assertEquals(isPureAffirmative(yes), true, yes);
  // "Genau" answers a question of Drona's ("4 days, right?"): it is no order to build.
  assertEquals(isPureAffirmative('Genau'), false);
  for (const no of ['Nein', 'Ja, aber mit 4 Tagen', 'Ändere die Tage']) assertEquals(isPureAffirmative(no), false, no);
  assertEquals(asksToBuild('Drei Blöcke, 10 Wochen. Soll ich den Plan erstellen?'), true);
  assertEquals(asksToBuild('Soll ich mehr Beintraining einplanen?'), false);
  setLanguage('en');
});

Deno.test('every other language: a plain yes builds, more than a yes does not, and only the offer to build is seen', () => {
  const say = {
    es: { yes: ['Sí', 'si', 'Sí, créalo', '¡Dale!', 'Hazlo'], no: ['No', 'Sí, pero con 4 días', 'Exacto'],
      offer: ['¿Creo el plan?', '¿Te lo creo ya?', '¿Quieres que cree el plan?', '¿Empiezo a crear el plan?'], other: ['¿Quieres que añada más piernas?', '¿Cuántos días puedes entrenar?', 'No lo creo, ¿cambiamos los días?', 'No te lo creo, ¿seguro?'] },
    fr: { yes: ['Oui', 'oui, crée-le', 'Vas-y !', 'C’est parti', 'ça marche'], no: ['Non', 'Oui mais 4 jours', 'Exact'],
      offer: ['Je crée le plan ?', 'Je te crée ce plan\u00a0?', 'Tu veux que je le crée ?', 'Ça te va, je le crée ?'], other: ['Tu veux que je change les jours ?', 'Combien de jours par semaine ?'] },
    it: { yes: ['Sì', 'si, crealo', 'Va bene', 'Procedi!'], no: ['No', 'Sì, ma con 4 giorni', 'Esatto'],
      offer: ['Creo il piano?', 'Lo creo?', 'Vuoi che lo crei?', 'Vuoi che crei il piano adesso?', 'Posso creare il piano?'], other: ['Vuoi che aggiunga più gambe?', 'Quanti giorni puoi allenarti?'] },
    pt: { yes: ['Sim', 'pode montar', 'Bora!', 'Manda ver', 'sim, monta o plano'], no: ['Não', 'Sim, mas com 4 dias', 'Isso', 's'],
      offer: ['Posso montar o plano?', 'Posso montar agora?', 'Quer que eu monte o plano?', 'Monto o plano agora?', 'Vamos montar?'], other: ['Quer que eu troque os dias?', 'Quantos dias você treina?', 'Posso criar agora.'] },
    nl: { yes: ['Ja', 'ja graag', 'Doe maar', 'Maak het plan', 'Klinkt goed'], no: ['Nee', 'Ja, maar met 4 dagen', 'Klopt'],
      offer: ['Zal ik het plan maken?', 'Zal ik het nu maken?', 'Wil je dat ik het maak?'], other: ['Zal ik meer benen toevoegen?', 'Hoeveel dagen kun je trainen?'] },
  } as const;
  for (const [lang, w] of Object.entries(say)) {
    setLanguage('en');
    assertEquals([isPureAffirmative(w.yes[0]), asksToBuild(w.offer[0])], [false, false], `${lang} in an English app`);
    setLanguage(lang as keyof typeof say);
    assertEquals(isPureAffirmative(BUILD_IT), true);
    for (const t of w.yes) assertEquals(isPureAffirmative(t), true, t);
    for (const t of w.no) assertEquals(isPureAffirmative(t), false, t);
    for (const t of w.offer) assertEquals(asksToBuild(`10. \n\n${t}`), true, t);
    for (const t of w.other) assertEquals(asksToBuild(t), false, t);
  }
  setLanguage('en');
});
