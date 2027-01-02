import { assertEquals } from 'jsr:@std/assert@1';
import { dec, languageField, lc, locale, pickLanguage, setLanguage, tr, trMuscle, shortDate, weekLetters, type Lang } from './i18n.ts';
import { de, SHOWN } from './i18n/de.ts';
import { es } from './i18n/es.ts';
import { fr } from './i18n/fr.ts';
import { it } from './i18n/it.ts';
import { nl } from './i18n/nl.ts';
import { pt } from './i18n/pt.ts';
import { DAY_NAMES } from '../supabase/functions/_shared/fuelDays.ts';
import { heroStatusLine, METRIC_STATUSES } from '../supabase/functions/_shared/phaseMetrics.ts';

const LISTS = { de, es, fr, it, pt, nl } as const;

const inGerman = (list: Record<string, string>, run: () => void) => {
  setLanguage('de', list);
  try { run(); } finally { setLanguage('en'); }
};

Deno.test('English: the sentence itself, with its values', () => {
  assertEquals(tr('{n} sets left', { n: 3 }), '3 sets left');
  assertEquals(tr('{n} sets left'), '{n} sets left');
  assertEquals(tr('{a}{b}', { a: null, b: undefined }), '');
  assertEquals(lc('Breakfast'), 'breakfast');
  assertEquals([locale('en-US'), locale()], ['en-US', undefined]);
  assertEquals(dec('72.5 kg'), '72.5 kg');
  assertEquals(languageField(), {});
});

Deno.test('German: the words from the list, values in their own place', () => {
  inGerman({ '{n} sets left': 'Noch {n} Sätze', 'and more': 'und mehr' }, () => {
    assertEquals(tr('{n} sets left', { n: 3 }), 'Noch 3 Sätze');
    assertEquals(tr(' and more '), ' und mehr ');
    assertEquals(lc('Frühstück'), 'Frühstück');
    assertEquals([locale('en-US'), locale()], ['de', 'de']);
    assertEquals(dec('72.5 kg, 1.25'), '72,5 kg, 1,25');
    assertEquals(languageField(), { language: 'de' });
  });
});

Deno.test('no German yet: English, never a blank or a code', () => {
  inGerman({}, () => {
    assertEquals(tr('{n} sets left', { n: 3 }), '3 sets left');
    assertEquals(tr('toString'), 'toString');
    assertEquals(tr(''), '');
  });
});

Deno.test('a value is never read as a placeholder or a pattern', () => {
  assertEquals(tr('Delete {name}?', { name: '$& {n}' }), 'Delete $& {n}?');
});

Deno.test('the phone\'s first language decides, when it is ready', () => {
  assertEquals(pickLanguage(['de-AT'], ['en', 'de']), 'de');
  assertEquals(pickLanguage(['de-DE'], ['en']), 'en');
  assertEquals(pickLanguage(['fr-FR', 'de-DE'], ['en', 'de']), 'en');
  assertEquals([pickLanguage(['pt'], ['en', 'pt']), pickLanguage(['es-MX'], ['en', 'es'])], ['pt', 'es']);
  assertEquals(pickLanguage([null], ['en', 'de']), 'en');
});

Deno.test('every language keeps every {value} and line break, has no long dash and no "||", and is informal', () => {
  const vars = (s: string) => [...new Set(s.match(/\{\w+\}/g) ?? [])].sort().join() + (s.match(/\n/g) ?? []).length;
  const formal = {
    de: /\bIhnen\b|\bSie (können|haben|müssen)\b/, es: /\b(usted|ustedes|vosotros|vos)\b/i, fr: /\b(votre|vos|vous (avez|pouvez|êtes))\b/i,
    it: /\b(Lei (può|ha|deve)|Suo|Sua)\b/, pt: /\b(o senhor|a senhora)\b/i, nl: /\b(uw|u (kunt|hebt|heeft|bent|wilt|moet|krijgt|ziet))\b/,
  };
  for (const [lang, list] of Object.entries(LISTS)) {
    for (const [k, v] of Object.entries(list)) {
      assertEquals(vars(v), vars(k), `${lang}: ${k}`);
      assertEquals(/—|\|\|/.test(v) || formal[lang as keyof typeof formal].test(v), false, `${lang}: ${v}`);
    }
  }
});

Deno.test('every language has the same sentences as German, and the words that come from data', () => {
  for (const [lang, list] of Object.entries(LISTS)) {
    assertEquals(Object.keys(de).filter((k) => !Object.hasOwn(list, k)), [], lang);
    assertEquals(SHOWN.filter((k) => !Object.hasOwn(list, k)), [], lang);
  }
});

Deno.test('numbers and dates follow the region too: Spanish in Mexico writes 1.5, in Spain 1,5', () => {
  const say = (lang: 'es' | 'de' | 'pt', region?: string) => { setLanguage(lang, {}, region); return [locale(), dec('72.5 kg')]; };
  assertEquals(say('es', 'MX'), ['es-MX', '72.5 kg']);
  assertEquals(say('es', 'ES'), ['es-ES', '72,5 kg']);
  assertEquals(say('pt', 'br'), ['pt-BR', '72,5 kg']);
  assertEquals(say('de', 'CH'), ['de-CH', '72.5 kg']);
  // No region, or one that is no region ("419"): the language alone.
  assertEquals([say('es'), say('es', '419')], [['es', '72,5 kg'], ['es', '72,5 kg']]);
  setLanguage('en');
  assertEquals([locale('en-US'), dec('72.5')], ['en-US', '72.5']);
});

Deno.test('only German keeps the capital of a label inside a sentence', () => {
  setLanguage('es'); assertEquals(lc('Desayuno'), 'desayuno');
  setLanguage('de'); assertEquals(lc('Frühstück'), 'Frühstück');
  setLanguage('en');
});

Deno.test('one English word with two meanings: "||" says which, and English never shows it', () => {
  setLanguage('en');
  assertEquals([tr('Back'), tr('Back||side'), trMuscle('Back'), trMuscle('Chest')], ['Back', 'Back', 'Back', 'Chest']);
  setLanguage('de', de);
  assertEquals([tr('Back'), tr('Back||side'), trMuscle('Back'), trMuscle('Chest')], ['Zurück', 'Hinten', 'Rücken', 'Brust']);
  setLanguage('en');
});

Deno.test('a German short date at the end of a sentence: one dot, and three dots stay', () => {
  setLanguage('de', { 'From {d}.': 'Ab {d}.', 'Wait...': 'Warte...', 'Delete {name}?': '{name} löschen?' });
  assertEquals([tr('From {d}.', { d: '9. Jan.' }), tr('Wait...')], ['Ab 9. Jan.', 'Warte...']);
  // A person's own words are never changed.
  assertEquals([tr('Delete {name}?', { name: 'Legs..' }), tr('From {d}.', { d: 'Push' })], ['Legs.. löschen?', 'Ab Push.']);
  setLanguage('en');
});

Deno.test('a short date in the order of the language', () => {
  setLanguage('en'); assertEquals(shortDate('Dec', 20), 'Dec 20');
  setLanguage('de'); assertEquals(shortDate('Dez', 20), '20. Dez');
  setLanguage('es'); assertEquals(shortDate('Dic', 20), '20 dic'); // small in a date, capital alone under a chart
  setLanguage('en');
});

Deno.test('words the app builds while it runs have a translation in every language', () => {
  const built = [...DAY_NAMES, ...METRIC_STATUSES.map(heroStatusLine)].filter(Boolean);
  for (const [name, list] of Object.entries({ de, es, fr, it, pt, nl }) as [string, Record<string, string>][]) {
    assertEquals(built.filter((w) => !list[w]), [], name);
  }
});

Deno.test('seven weekday letters in every language, Sunday first', () => {
  for (const [lang, want] of Object.entries({ de: 'SMDMDFS', es: 'DLMXJVS', fr: 'DLMMJVS', it: 'DLMMGVS', pt: 'DSTQQSS', nl: 'ZMDWDVZ' })) {
    setLanguage(lang as Lang);
    assertEquals(weekLetters().join(''), want, lang);
  }
  setLanguage('en');
  assertEquals(weekLetters().join(''), 'SMTWTFS');
});
