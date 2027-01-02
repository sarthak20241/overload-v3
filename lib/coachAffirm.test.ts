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
