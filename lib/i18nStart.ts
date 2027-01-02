/**
 * Sets the app's language from the phone, before any screen loads. The first
 * import in index.js: words in a constant at the top of a file are read when
 * that file loads.
 *
 * A language is for everyone only when it is in LIVE. Development builds follow
 * the phone for every language we have, or EXPO_PUBLIC_LANG=de for one run
 * (EXPO_PUBLIC_LANG=es-MX: with a region).
 */
import { getLocales } from 'expo-localization';
import { pickLanguage, setLanguage, type Lang, type Words } from './i18n.ts';

/** The others wait for a native speaker to read them, and for the server's words. */
const LIVE: readonly Lang[] = ['en'];

/** Each word list is read only when its language starts: nobody pays for the other five. */
const LISTS: Readonly<Record<Exclude<Lang, 'en'>, () => Words>> = {
  de: () => (require('./i18n/de') as typeof import('./i18n/de')).de,
  es: () => (require('./i18n/es') as typeof import('./i18n/es')).es,
  fr: () => (require('./i18n/fr') as typeof import('./i18n/fr')).fr,
  it: () => (require('./i18n/it') as typeof import('./i18n/it')).it,
  pt: () => (require('./i18n/pt') as typeof import('./i18n/pt')).pt,
  nl: () => (require('./i18n/nl') as typeof import('./i18n/nl')).nl,
};
const ALL = ['en', ...Object.keys(LISTS)] as Lang[];

function start(): void {
  try {
    const forced = __DEV__ ? process.env.EXPO_PUBLIC_LANG : undefined;
    const phone = getLocales();
    const lang = pickLanguage(forced ? [forced] : phone.map((l) => l.languageCode), __DEV__ ? ALL : LIVE);
    if (lang !== 'en') setLanguage(lang, LISTS[lang](), forced ? forced.split(/[-_]/)[1] : phone[0]?.regionCode);
  } catch {
    // English is always there.
  }
}
start();
