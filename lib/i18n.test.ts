import { assertEquals } from 'jsr:@std/assert@1';
import { dec, languageField, lc, locale, pickLanguage, setLanguage, tr, trMuscle } from './i18n.ts';
import { de } from './i18n/de.ts';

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
  assertEquals(pickLanguage([null], ['en', 'de']), 'en');
});

Deno.test('German keeps every {value}, and has no long dash and no formal "Sie"', () => {
  const vars = (s: string) => [...new Set(s.match(/\{\w+\}/g) ?? [])].sort().join();
  for (const [k, v] of Object.entries(de)) {
    assertEquals(vars(v), vars(k), k);
    assertEquals(/—|\bIhnen\b|\bSie (können|haben|müssen)\b/.test(v), false, v);
  }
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
