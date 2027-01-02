/**
 * The language of the app's own words.
 *
 * The English sentence is the key: tr('Start workout'). So the code still reads
 * as English, and a sentence with no translation yet shows in English, never as
 * a blank or a code. Other languages are word lists in lib/i18n/<lang>.ts: German,
 * Spanish, French, Italian, Brazilian Portuguese and Dutch.
 *
 * Rules for a new string:
 *  - Whole sentences. tr('{n} sets left', { n }), never tr('sets') + n: other
 *    languages put the words in another order.
 *  - One sentence per count: n === 1 ? tr('{n} set', { n }) : tr('{n} sets', { n }).
 *  - Words that are saved, compared or sent to Drona stay English. Translate
 *    them where they are shown: tr(exercise.muscle_group).
 *  - Lowercase a label inside a sentence with lc(), not toLowerCase(): German
 *    nouns keep their capital.
 *  - One English word, two meanings: say which after "||". tr('Back||muscle') is
 *    "Back" in English and "Rücken" in German; tr('Back') is the button.
 *  - node scripts/i18n/check.mjs says what has no translation.
 *
 * The language is set once, before any screen loads (lib/i18nStart.ts), so tr()
 * also works in a constant at the top of a file. Pure: no React, no storage.
 */
export type Lang = 'en' | 'de' | 'es' | 'fr' | 'it' | 'pt' | 'nl';
export type Words = Readonly<Record<string, string>>;
type Vars = Record<string, string | number | null | undefined>;

let current: Lang = 'en';
let words: Words = {};
/** For Intl: the language with the phone's region ("es-MX"), which decides dates and "1,5" or "1.5". */
let tag: string = 'en';

export function setLanguage(lang: Lang, list: Words = {}, region?: string | null): void {
  current = lang;
  words = list;
  tag = region && /^[A-Za-z]{2}$/.test(region) ? `${lang}-${region.toUpperCase()}` : lang;
}

export const language = (): Lang => current;

/** The one-letter weekday names, Sunday first: S M T W T F S. */
export const weekLetters = (): string[] =>
  Array.from({ length: 7 }, (_, d) => new Date(2023, 0, 1 + d, 12).toLocaleDateString(locale('en-US'), { weekday: 'narrow' }));

/** A short date from a month's short name and the day: "Dec 20", "20. Dez", "20 déc". */
export const shortDate = (month: string, day: number): string =>
  current === 'en' ? `${month} ${day}` : current === 'de' ? `${day}. ${month}` : `${day} ${month.toLowerCase()}`;

/** The language to start in: the phone's first language that is ready, else English. */
export function pickLanguage(phone: readonly (string | null | undefined)[], ready: readonly Lang[]): Lang {
  const first = phone[0]?.toLowerCase().split(/[-_]/)[0];
  return ready.find((l) => l === first) ?? 'en';
}

const fill = (s: string, vars?: Vars): string =>
  vars ? s.replace(/\{(\w+)\}/g, (all, k) => (Object.hasOwn(vars, k) ? String(vars[k] ?? '') : all)) : s;

/** fill, for a language whose short dates end with a dot ("9. Jan."): a value
 *  that ends with one takes the place of the sentence's own dot, so no date
 *  shows two. The value itself is never changed: it can be a person's words. */
const fillOneDot = (s: string, vars?: Vars): string =>
  fill(vars ? s.replace(/\{(\w+)\}\.(?!\.)/g, (all, k) => (/(^|[^.])\.$/.test(String(vars[k] ?? '')) ? `{${k}}` : all)) : s, vars);

/** The sentence in the app's language. Unknown text comes back as it is. */
export function tr(key: string, vars?: Vars): string {
  if (!key) return key;
  if (current !== 'en' && Object.hasOwn(words, key)) return fillOneDot(words[key], vars);
  const at = key.indexOf('||');
  if (at > 0) return tr(key.slice(0, at), vars);
  if (current === 'en') return fill(key, vars);
  // " and more": the spaces belong to the layout, not to the words.
  const bare = key.trim();
  if (bare !== key && Object.hasOwn(words, bare)) return fill(key.replace(bare, () => words[bare]), vars);
  return fill(key, vars);
}

/** A muscle or muscle group as the catalog names it ("Back", "Neck"). Saved and compared in English. */
export const trMuscle = (name: string): string => tr(`${name}||muscle`);

/** A label in the middle of a sentence: as written in German (nouns keep their capital), else lower case. */
export const lc = (s: string): string => (current === 'de' ? s : s.toLowerCase());

/**
 * For dates and numbers. `english` is what the screen used before languages
 * existed (often 'en-US', or undefined for the phone's own).
 */
export const locale = (english?: string): string | undefined => (current === 'en' ? english : tag);

/** Where our languages other than English still write "1.5": Spanish from Mexico
 *  to Panama, in the US and in Peru, and German or Italian in Switzerland. */
const POINT = /^(es-(MX|US|GT|HN|NI|SV|PA|DO|PR|PE|CU)|(de|it)-CH|de-LI)$/;

/** "72.5" -> "72,5" where the language writes it so. Only for text, never for a box someone types in. */
export const dec = (s: string): string => (current === 'en' || POINT.test(tag) ? s : s.replace(/(\d)\.(\d)/g, '$1,$2'));

/** What every call to Drona sends, so he writes in the person's language
 *  (supabase/functions/ai-coach/userLanguage.ts). Nothing for English. */
export function languageField(): { language?: Lang } {
  return language() === 'en' ? {} : { language: language() };
}
