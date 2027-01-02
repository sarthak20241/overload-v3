/**
 * Sets the app's language from the phone, before any screen loads. The first
 * import in index.js: words in a constant at the top of a file are read when
 * that file loads.
 *
 * A language is for everyone only when it is in LIVE. Development builds follow
 * the phone for every language we have, or EXPO_PUBLIC_LANG=de for one run.
 */
import { getLocales } from 'expo-localization';
import { pickLanguage, setLanguage, type Lang } from './i18n.ts';

/** German waits for a native speaker to read it, and for the server's words. */
const LIVE: readonly Lang[] = ['en'];
const ALL: readonly Lang[] = ['en', 'de'];

function start(): void {
  try {
    const forced = __DEV__ ? process.env.EXPO_PUBLIC_LANG : undefined;
    const lang = pickLanguage(forced ? [forced] : getLocales().map((l) => l.languageCode), __DEV__ ? ALL : LIVE);
    if (lang === 'de') setLanguage('de', (require('./i18n/de') as typeof import('./i18n/de')).de);
  } catch {
    // English is always there.
  }
}
start();
