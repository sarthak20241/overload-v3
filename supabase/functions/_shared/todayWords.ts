/**
 * The person's own words, and how long each one is true.
 *
 * "Only 20 minutes" can mean the day it was said, this week, or from now on. "No
 * legs today" from last Tuesday is history. So every message, note and profile
 * answer gets a label here ([M3], [N1], [P1], [W2]) and its date, the agent says
 * what it means and WHICH DAYS it is about, and code holds on to that answer:
 * it is true from `from` to `until`, and not one day longer.
 *
 * Code never reads meaning. It only holds three lines the agent cannot cross:
 *   - every label gets an answer (the tick list);
 *   - pain has no last day: only the person ends it;
 *   - one day means one day.
 *
 * Drona's own readings ("legs get skipped when work is busy") live apart from
 * this, as `Reading`: never mixed with what the person said, always with the
 * reason and a last day. A guess must never come back as a fact.
 *
 * Pure. Tested in todayWords.test.ts.
 */
import type { BriefInput } from './todayBrief.ts';
import { addDaysISO, isISODay } from './plannedDays.ts';

// Words that make a chat message worth a line. It only sorts: what it leaves
// out is counted on the page.
export const TALK = /work ?out|train|session|routine|exercise|\bsets?\b|\breps?\b|\brest\b|gym|home|push|pull|\blegs?\b|upper|lower|full ?body|chest|back|shoulder|bicep|tricep|\barms?\b|glute|quad|hamstring|calf|calves|\babs?\b|core|squat|bench|deadlift|\brows?\b|press|curl|lift|weight|heavy|light(er)?\b|sore|pain|hurt|injur|ache|knee|elbow|wrist|ankle|\bhip|neck|tired|exhaust|sleep|slept|sick|ill\b|fever|travel|trip|hotel|vacation|holiday|away|busy|\btime\b|minutes|\bmins?\b|skip|miss(ed)?\b|tomorrow|today|week|goal|muscle|strength|stronger|run(ning)?\b|cardio|dumbbell|barbell|machine|equipment|dard|thak|aaj|kal\b/i;
// Never sorted out as a command, whatever else the message says. Also the test
// for "the AI is down and they may have written about pain": better one
// question too many.
export const HURTS = /hurt|pain(?!t)|injur|\bsore|\bsick|dizz|\bfaint|fever|\bill\b|unwell|ache\b|aching|swollen|swelling|\bsprain|\bstrain|\btore\b|\btorn\b|\bnumb\b|surgery|pregnan|\bdard\b|\bchot\b|\bbukhar/i;
// A command to the app ("switch to dark theme") is not talk about training.
const COMMAND = /\b(theme|csv|import|export|open (the|my|live)|rename|permission|password|account|purchase|subscription|notification|apple health|health connect|delete my|log \d)\b/i;
/** Messages about training that are shown, and the newest others next to them. */
const MAX_TALK = 25;
const MAX_OTHER = 5;
/** A note on a workout this many days back is still a word about now. */
const NOTE_DAYS = 10;

export type ChatLine = BriefInput['chat'][number];

/** The messages worth a line, oldest first, and how many were left out. */
export function pickTalk(chat: ChatLine[]): { said: ChatLine[]; left_out: number } {
  const letters = (t: string) => t.replace(/[^\p{L}\p{N}]/gu, '').length;
  const same = (t: string) => t.trim().toLowerCase();
  const command = (c: ChatLine) => COMMAND.test(c.user) && !HURTS.test(c.user);
  const isTalk = (c: ChatLine) => !command(c) && (c.planning || TALK.test(c.user || (c.drona ?? '')));
  // The same words on the same day are one message. On another day they are new:
  // "only 20 minutes" said on three days says more than said once.
  const fresh = chat.filter((c, i, l) => (letters(c.user) >= 5 || !c.user.trim()) && (c.user.trim() || (c.drona && TALK.test(c.drona)))
    && (!c.user.trim() || l.findIndex((x) => same(x.user) === same(c.user) && x.at.slice(0, 10) === c.at.slice(0, 10)) === i));
  const talk = fresh.filter(isTalk).slice(-MAX_TALK);
  const other = fresh.filter((c) => !isTalk(c) && !command(c)).slice(-MAX_OTHER);
  const said = fresh.filter((c) => talk.includes(c) || other.includes(c));
  return { said, left_out: fresh.length - said.length };
}

const NOTE_ORDER = ['injury', 'constraint', 'equipment', 'schedule', 'preference', 'goal_context', 'decision'];
const noteRank = (c: string) => (NOTE_ORDER.indexOf(c) + 1 || 99);
/** Notes that still count today, the ones about safety first. */
export const liveNotes = (b: Pick<BriefInput, 'notes' | 'today'>) =>
  [...b.notes].filter((n) => !n.until || n.until >= b.today)
    .sort((x, y) => noteRank(x.category) - noteRank(y.category) || y.noted.localeCompare(x.noted));

/** One thing they said. */
export interface Word {
  /** The label on the page: M = message, N = note, P = profile answer, W = note on a workout, E = said earlier and still true. */
  ref: string;
  /** The same words keep the same key from day to day; a changed note gets a new one. */
  key: string;
  /** YYYY-MM-DD, or with the time for a message. Null = not known (a sign-up answer). */
  said: string | null;
  text: string;
}

/** A short fingerprint, so "already answered" can be saved without their words. */
export function fingerprint(s: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/** "No", "none", "n/a": an answer that nothing is wrong. */
const NOTHING = /^\W*(no|none|nope|nothing|nil|na|n\/a|no injur(y|ies)|not any)\W*$/i;

/** Everything they said that can matter for training, labelled. */
export function wordsOf(b: BriefInput): Word[] {
  const out: Word[] = [];
  const add = (kind: string, i: number, said: string | null, text: string, id: string) =>
    out.push({ ref: `${kind}${i + 1}`, key: fingerprint(`${kind}|${id}|${text.trim()}`), said, text: text.trim() });
  const answers = [[b.profile.injuries, b.profile.dated?.injuries], [b.profile.preferences, b.profile.dated?.preferences]] as const;
  answers.forEach(([text, day], i) => { if (text?.trim() && !NOTHING.test(text)) add('P', i, day ?? null, text, `${i}`); });
  liveNotes(b).forEach((n, i) => add('N', i, n.noted, n.value, `${n.category}|${n.key}`));
  pickTalk(b.chat).said.filter((c) => c.user.trim()).forEach((c, i) => add('M', i, c.at, c.user, c.at));
  b.sessions.filter((s) => s.note?.trim() && s.day >= addDaysISO(b.today, -NOTE_DAYS) && s.day <= b.today)
    .forEach((s, i) => add('W', i, s.day, s.note!, s.day));
  return out;
}

// ── What the agent says about them ──────────────────────────────────────────

/**
 * A new week reads only recent chat. What they said before that and did not end
 * (a knee that hurts) comes along in their own words, or it would be forgotten.
 */
export function stillOpen(standing: Standing[], words: Word[], today: string): Word[] {
  const here = new Set(words.map((w) => w.text));
  return standing
    .filter((s) => s.kind !== 'other' && (!s.until || s.until >= today) && s.quotes.length > 0 && !s.quotes.some((q) => here.has(q.text)))
    .map((s, i) => {
      const last = s.quotes[s.quotes.length - 1];
      return { ref: `E${i + 1}`, key: fingerprint(`E|${last.said}|${last.text}`), said: last.said, text: last.text };
    });
}

export const WORD_KINDS = ['pain', 'ill', 'sore', 'limit', 'wish', 'dislike', 'day_choice', 'other'] as const;
export type WordKind = typeof WORD_KINDS[number];
export const LASTS = ['one_day', 'some_days', 'this_week', 'until_they_say', 'over'] as const;
export type Lasts = typeof LASTS[number];

/** One line of the tick list, as the agent writes it. */
export interface WordLine {
  refs: string[];
  kind: WordKind;
  means: string;
  lasts: Lasts;
  /** The days it is about. Null = see `settle`. */
  from: string | null;
  until: string | null;
  /** The most minutes a session may take, when that is what they said. */
  minutes: number | null;
  /** What it does to the plan, or why it does nothing. */
  used: string;
}

/** A thing they said that still counts, kept with the plan. */
export interface Standing {
  id: string; // F1, F2...
  kind: WordKind;
  means: string;
  from: string;
  /** Last day it is true. Null = until they say so. */
  until: string | null;
  minutes: number | null;
  /** Their own words, with the day: the second AI judges from these, not from `means`. */
  quotes: { said: string | null; text: string }[];
}

const dayOf = (s: string | null) => (s ? s.slice(0, 10) : null);
/** The Sunday that ends the week of `day`. */
export const sundayOf = (day: string) => addDaysISO(day, (7 - new Date(`${day}T00:00:00Z`).getUTCDay()) % 7);

/**
 * The agent's line with real dates in it, or null when it is over or past.
 *   one_day         one day only: the day it names, else the day it was said
 *   some_days       from .. until, both named by the agent
 *   this_week       to the Sunday of the week it was said in, unless it names another end
 *   until_they_say  no last day
 * Pain never gets a last day, whatever the agent wrote: only "over" ends it.
 */
export function settle(line: WordLine, words: Word[], today: string, id: string): Standing | null {
  if (line.lasts === 'over') return null;
  const mine = words.filter((w) => line.refs.includes(w.ref));
  const said = mine.map((w) => dayOf(w.said)).filter((d): d is string => !!d).sort().at(-1) ?? today;
  let from = isISODay(line.from) ? line.from : line.kind === 'pain' ? said : line.lasts === 'until_they_say' ? (said < today ? said : today) : said;
  let until: string | null = isISODay(line.until) ? line.until : null;
  if (line.kind === 'pain' || line.lasts === 'until_they_say') until = null;
  else if (line.lasts === 'one_day') until = from;
  else if (line.lasts === 'this_week') until = until ?? sundayOf(said);
  else until = until ?? from; // "some days" with no end named: do not stretch it
  if (until && until < from) [from, until] = [until, from];
  if (until && until < today) return null; // history
  return {
    id, kind: line.kind, means: line.means, from, until,
    minutes: line.minutes && line.minutes >= 5 && line.minutes <= 300 ? Math.round(line.minutes) : null,
    quotes: mine.map((w) => ({ said: w.said, text: w.text })),
  };
}

export const trueOn = (s: Standing, day: string) => s.from <= day && (!s.until || s.until >= day);

/** The shortest time any word allows on that day. */
export function minutesOn(standing: Standing[], day: string): number | null {
  const all = standing.filter((s) => trueOn(s, day) && s.minutes).map((s) => s.minutes!);
  return all.length ? Math.min(...all) : null;
}

/** What is wrong with a tick list: a label with no answer, or a label that is not there. */
export function tickErrors(refs: string[], lines: WordLine[], nothing: string[]): string[] {
  const answered = new Set([...lines.flatMap((l) => l.refs), ...nothing]);
  const out: string[] = [];
  const missing = refs.filter((r) => !answered.has(r));
  if (missing.length) out.push(`You gave no answer for ${missing.join(', ')}. Each one needs a line in "words", or a place in "not_about_training".`);
  const strange = [...answered].filter((r) => !refs.includes(r));
  if (strange.length) out.push(`${strange.join(', ')} is not a label on the page.`);
  const lost = lines.filter((l) => l.lasts === 'some_days' && (!isISODay(l.from) || !isISODay(l.until)));
  for (const l of lost) out.push(`${l.refs.join(', ')} lasts "some_days": give both "from" and "until".`);
  return out;
}

// ── Drona's own readings ────────────────────────────────────────────────────

/** Something Drona concluded. It is not something the person said. */
export interface Reading {
  id: string; // D1, D2...
  says: string;
  /** What on the page shows it. */
  because: string;
  sure: 'likely' | 'maybe';
  made: string;
  /** Always a last day: a reading nobody repeats goes away. */
  until: string;
}
export interface ReadingLine { says: string; because: string; sure: 'likely' | 'maybe'; until: string | null }

/** A reading lives two weeks unless it names less, four at most. */
const READING_DAYS = 14;
const READING_MAX = 28;
/** Readings kept at once: the newest. */
export const MAX_READINGS = 8;

/** The old readings that still count, then the new ones, each with a last day. */
export function nextReadings(old: Reading[], over: string[], fresh: ReadingLine[], today: string): Reading[] {
  const kept = old.filter((r) => !over.includes(r.id) && r.until >= today);
  let n = old.reduce((m, r) => Math.max(m, Number(r.id.slice(1)) || 0), 0);
  const added = fresh.filter((r) => r.says.trim() && r.because.trim()).map((r): Reading => {
    const cap = addDaysISO(today, READING_MAX);
    const until = isISODay(r.until) && r.until > today ? (r.until > cap ? cap : r.until) : addDaysISO(today, READING_DAYS);
    n += 1;
    return { id: `D${n}`, says: r.says.trim().slice(0, 300), because: r.because.trim().slice(0, 300), sure: r.sure, made: today, until };
  });
  return [...kept, ...added].slice(-MAX_READINGS);
}
