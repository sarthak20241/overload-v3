/**
 * The sports and the yoga a person named themselves, read from their training
 * preferences and from Drona's notes about them. A sport they say no to ("no
 * running", "swimming hurts my shoulder") is not one.
 *
 * Pure. Covered by lib/namedActivities.test.ts.
 */

/** `noun` follows "a" in "A swim or ride fits today". Order = the order they are offered in. */
import { tr } from './i18n.ts';
const CARDIO: [re: RegExp, noun: string][] = [
  [/\bswim\w*\b/g, 'swim'],
  [/(?<!\b(?:carb|calorie|macro|menstrual) )\b(?:cycling|cyclist|biking|bikes?|bicycle)\b/g, 'ride'],
  [/\b(?:running|runs?|runner|jog\w*)\b(?! out\b)/g, 'run'],
  [/\b(?:hiking|hikes?|trekking)\b/g, 'hike'],
  [/\browing (?:machine|erg)\b/g, 'row'],
  [/\b(?<!table )tennis\b/g, 'tennis game'],
  [/\bbadminton\b/g, 'badminton game'],
  [/\b(?:football|soccer)\b/g, 'football game'],
  [/\bbasketball\b/g, 'basketball game'],
  [/\bsquash\b/g, 'squash game'],
  [/\bpadel\b/g, 'padel game'],
  [/\b(?:dance|dancing|zumba)\b/g, 'dance'],
  [/\b(?:walking|walks?)\b/g, 'walk'],
];

const YOGA: [re: RegExp, noun: string] = [/\byog(?:a|i)\b/g, 'yoga'];
/** Every sentence is read for all of them, so "no swimming, yoga" says no to both. */
const ALL = [YOGA, ...CARDIO];

const NO = /\b(?:no|not|never|don'?t|do not|doesn'?t|can'?t|cannot|won'?t|hates?|dislikes?|avoid(?:s|ing)?|without|quits?|stopped|skips?|refuses?)\b/g;
const PAIN = /\b(?:hurts?|pain\w*|injur\w*|sore|worse)\b/;
/** Drona's note on why someone needs it: "yoga would help their back pain". */
const HELPS = /\b(?:helps?|eases?|relieves?|good for)\b/;
/** The no that comes after the sport: "cycling is not my thing", "yoga isn't for me". */
const NO_AFTER = /^\s+(?:(?:doesn'?t|does not|didn'?t|won'?t)\b|(?:is|are|was)(?:n't|\s+not|\s+never)\s+(?:really\s+)?(?:my|for me|fun|something|an option|possible|allowed|safe|recommended|advised|good|ok|okay)\b)/;
const LIKES = /\b(?:i|but|love|loves|like|likes|enjoy|enjoys|play|plays|want|wants|do|does)\b/;
/** "no equipment" says no to the kit, not to the sport after it. */
const NO_KIT = /\b(?:no|without|zero|not any)\s+(?:gym\s+)?(?:equipment|kit|gym|weights?|dumbbells?|machines?)\b/g;

/** Is the match in this part of a sentence something the person does not want? */
function refused(part: string, at: number, end: number): boolean {
  if ((PAIN.test(part) && !HELPS.test(part)) || NO_AFTER.test(part.slice(end))) return true;
  const before = part.slice(0, at);
  const last = [...before.matchAll(NO)].pop();
  if (!last) return false;
  const after = before.slice(last.index! + last[0].length);
  // "don't lift but I love to swim" likes it; "don't like to swim" does not.
  return !/\b(?:and|but|i)\b/.test(after) || !LIKES.test(after.replace(/^\s*(?:really\s+)?(?:like|love|enjoy|want|do|play)\b/, ''));
}

function named(texts: readonly (string | null | undefined)[]): string[] {
  const yes = new Set<string>();
  const no = new Set<string>();
  for (const text of texts) {
    const clean = (text ?? '').toLowerCase().replace(/[’‘]/g, "'").replace(NO_KIT, ' ');
    for (const sentence of clean.split(/[.;!?\n]|\bbut\b/)) {
      // "no running, swimming": the no goes on over a plain list of sports.
      let carried = false;
      for (const part of sentence.split(',')) {
        let saidNo = false;
        for (const [re, noun] of ALL) {
          for (const m of part.matchAll(re)) {
            const bad = refused(part, m.index!, m.index! + m[0].length) || (carried && !LIKES.test(part));
            (bad ? no : yes).add(noun);
            if (bad) saidNo = true;
          }
        }
        carried = saidNo;
      }
    }
  }
  // One clear no is enough.
  return ALL.map(([, noun]) => noun).filter((n, i, all) => yes.has(n) && !no.has(n) && all.indexOf(n) === i);
}

export const namesYoga = (texts: readonly (string | null | undefined)[]): boolean =>
  named(texts).includes('yoga');

export const namedCardio = (texts: readonly (string | null | undefined)[]): string[] =>
  named(texts).filter((n) => n !== 'yoga');

/** The sport line. Two sports at most; none named = a walk, which anyone can do. `too` = beside a session. */
export function cardioLine(sports: readonly string[], too = false): string {
  const [a = 'walk', b] = sports;
  const sport = b ? tr('{a} or {b}', { a: tr(a), b: tr(b) }) : tr(a);
  return too ? tr('A {sport} fits too.', { sport }) : tr('A {sport} fits today.', { sport });
}

/** The line when yoga is on offer too. "game" goes, so it stays short: "Add yoga, tennis or run". */
export function yogaAndCardioLine(sports: readonly string[], rest: boolean): string {
  const [a = 'walk', b] = sports;
  const short = (x: string) => tr(x.replace(' game', ''));
  if (b) return rest ? tr('Yoga, {a} or {b} today', { a: short(a), b: short(b) }) : tr('Add yoga, {a} or {b}', { a: short(a), b: short(b) });
  return rest ? tr('Yoga or a {a} today', { a: tr(a) }) : tr('Add yoga or a {a}', { a: tr(a) });
}

/** "Swim, ride or walk": up to three of them, for the sheet. */
export function sportsTitle(sports: readonly string[]): string {
  const names = (sports.length ? sports : ['walk']).slice(0, 3).map((x) => tr(x.replace(' game', '')));
  const text = names.length > 1 ? tr('{a} or {b}', { a: names.slice(0, -1).join(', '), b: names[names.length - 1] }) : names[0];
  return text[0].toUpperCase() + text.slice(1);
}
