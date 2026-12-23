/**
 * The pattern a person trains, learned from their logged sessions, and the
 * workout that comes next in it. This is TODAY (todayPick.ts) for everyone who
 * has no goal plan, or whose plan has no routines for the current phase.
 *
 * It replaces two guesses. "The saved routine done longest ago" offered Friday
 * on three Mondays to someone whose routines are their weekdays, and kept one
 * Legs routine up for weeks while they trained past it. "The split in the
 * session names" saw nothing in blank workouts or renamed ones.
 *
 * 1. DAYS. Their sessions of the last 12 weeks are grouped into the days they
 *    train. Sessions that share a name are one day ("Push 1", "mini Push 1 +
 *    Cardio"). A session whose name says nothing ("Evening workout"), or is
 *    used once, joins the day whose exercises and muscles it is like. Two names
 *    for the same exercises are one day ("Chest & Tricep", "Chest and Triceps").
 * 2. CLUES. Three things can say which day is next:
 *      weekday  what they did on this weekday before
 *      order    what they did after the day they trained last
 *      gap      how many sessions they usually leave between two of a day
 *    Nobody is put in a box ("weekday person"). Each clue is scored on this
 *    person's own last sessions: would it have been right? Its say in the pick
 *    is that score (the weekday counts double: the other two both read the
 *    sequence), so a clue that fits them leads and one that does not fades,
 *    also when their habits change.
 * 3. NOT STUCK. The same walk over the last sessions knows which day the card
 *    would have offered each time. A day they trained past three times running
 *    is not offered again until they do it.
 * 4. THE WORKOUT. A saved routine that is that day is offered as itself. Else
 *    the day is built from its last four sessions: the exercises they repeat,
 *    each with the sets, reps and top weight of its last time.
 *
 * 5. A REST BY HAND. Someone who sets rest on a day they usually train keeps
 *    that day's workout: it is offered next, on whichever day that is. The
 *    weekday clue alone would jump to the next day's workout.
 *
 * Every pick carries the clue that decided it as counts read from the log
 * (`PatternWhy`), and patternLine() says it in one line.
 *
 * The app and the server must make the same pick from the same workouts, so
 * nothing here looks further back than the phone's 90-day read, and nothing
 * depends on the order rows arrive in.
 *
 * Numbers were chosen by replaying real accounts (scripts/today-replay). The
 * result barely moves when they do.
 *
 * Pure: no network, no clock but `now`. Unit-tested in ownPattern.test.ts.
 */
import { exerciseMuscle } from './muscles.ts';
import {
  dayPart, familyOf, sessionKey, title, workoutFromSession, writtenDay,
  type HistoryDay, type HistorySet, type HistorySplit, type HistoryWorkout,
} from './historySplit.ts';

/** How far back sessions are read, in days. Inside the phone's 90-day read. */
const WINDOW_DAYS = 84;
/** No session for this long: the history is not what they train now. */
const STALE_DAYS = 21;
/** A day not trained for this long has left the pattern. */
const LIVE_DAYS = 28;
/** A day trained only once is in the pattern for this long. */
const ONCE_DAYS = 14;
/** Working sets a lifting session needs. */
const MIN_SETS = 3;
/** Likeness (0 to 1) at which a session with no telling name joins a day. */
const JOINS = 0.5;
/** Share of exercises in common at which two names are one day, or a routine is that day. */
const SAME_DAY = 0.6;
/** Likeness of the muscle work at which two days train the same thing. */
const SAME_WORK = 0.8;
/** What is left of the gap clue for a day that trains what the last session trained. */
const TWICE_RUNNING = 0.05;
/** A session this many days after another still came after it. */
const FOLLOWS_DAYS = 7;
/** Order and gap both read the sequence, so they tend to agree. The weekday speaks for two, or after
 *  one missed Friday they would offer Friday on Monday to someone who trains by the week. */
const WEEKDAY_SAY = 2;
/** Sessions of the past the clues are scored on. */
const SCORED = 12;
/** A day rested by hand keeps its workout for the next session for this many days. */
const REST_HOLD_DAYS = 7;
/** Sessions on a weekday that make it one they train on. */
const TRAINS_ON = 2;
/** Offered and trained past this many times running: not offered again until done. */
const MAX_SKIPS = 3;
/** Sessions a built day is read from. */
const BUILT_FROM = 4;

const DAY_MS = 86_400_000;
const one = <T>(v: T | T[] | null | undefined): T | undefined => (Array.isArray(v) ? v[0] : v ?? undefined);
const ms = (iso: string | null | undefined) => {
  const t = new Date(iso || 0).getTime();
  return Number.isFinite(t) ? t : 0;
};
/** A local calendar day as a whole number, so day arithmetic never meets DST. */
const dayNumber = (d: Date) => Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS);
const CARDIO_METRICS = new Set(['duration', 'distance_duration', 'resistance_duration']);
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// ── Sessions ────────────────────────────────────────────────────────────────

type Exercise = {
  name?: string | null;
  muscle_group?: string | null;
  target_muscle?: string | null;
  metric_type?: string | null;
};
/** Exercise name -> sets, and muscle -> sets. */
interface Content {
  exercises: Map<string, number>;
  muscles: Map<string, number>;
}
interface Session extends Content {
  w: HistoryWorkout;
  at: number;
  day: number;
  weekday: number;
  /** What its name says it was, plural and "and" ignored. Null = nothing. */
  label: string | null;
  /** The saved routine it was started from, when they still have it. */
  routine: string | null;
  sets: number;
}

const exerciseKey = (name: string | null | undefined) => (name ?? '').trim().toLowerCase();
const isCardio = (e: Exercise | undefined, muscle: string | null) =>
  muscle === 'cardio' || (!muscle && CARDIO_METRICS.has(e?.metric_type ?? ''));

/** The day a name says, for comparing: "Chest and Triceps" and "Chest & Tricep" are one, "Push1" is "push 1". */
function labelOf(name: string | null | undefined): string | null {
  const key = sessionKey(name);
  // "Full Body" is what the app calls any blank workout of four or more
  // muscles, so it names no day: its exercises do.
  if (!key || key === 'full') return null;
  return key.replace(/([a-z])(\d+)\b/g, '$1 $2').split(' ')
    .filter((t) => t !== 'and')
    .map((t) => (t.length > 3 ? t.replace(/s$/, '') : t))
    .join(' ');
}

/** A workout's sets as logged. `order` starts again at 0 for each exercise, so
 *  which exercise came first is only in the order the rows arrived: good enough
 *  to show, never to decide on (the app and the server read the rows apart). */
const setsInOrder = (w: HistoryWorkout): HistorySet[] =>
  ((w.sets ?? w.workout_sets ?? []) as HistorySet[]).filter(Boolean)
    .sort((a, b) => Number(a.order ?? 0) - Number(b.order ?? 0));

/** A workout as a lifting session, or null when it has under 3 working sets that are not cardio. */
function readSession(w: HistoryWorkout, routines: ReadonlyMap<string, string | null | undefined> = new Map()): Session | null {
  const at = ms(w.started_at || w.created_at);
  if (!at) return null;
  const exercises = new Map<string, number>();
  const muscles = new Map<string, number>();
  let sets = 0;
  for (const s of setsInOrder(w)) {
    if (s.completed === false || s.set_type === 'warmup') continue;
    const e = one(s.exercises) as Exercise | undefined;
    const name = exerciseKey(e?.name);
    if (!name) continue;
    const muscle = exerciseMuscle(e);
    if (isCardio(e, muscle)) continue;
    sets += 1;
    exercises.set(name, (exercises.get(name) ?? 0) + 1);
    if (muscle) muscles.set(muscle, (muscles.get(muscle) ?? 0) + 1);
  }
  if (sets < MIN_SETS) return null;
  const d = new Date(at);
  return {
    w, at, sets, exercises, muscles, day: dayNumber(d), weekday: d.getDay(),
    label: labelOf(routines.get(w.routine_id ?? '')) ?? labelOf(w.name),
    routine: w.routine_id && routines.has(w.routine_id) ? w.routine_id : null,
  };
}

/** Exercises in common, 0 to 1 (of both lists together). */
function shared(a: Map<string, number>, b: Map<string, number>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let n = 0;
  for (const k of a.keys()) if (b.has(k)) n += 1;
  return (2 * n) / (a.size + b.size);
}

/** How alike the muscle work is, 0 to 1 (cosine over sets). */
function sameWork(a: Map<string, number>, b: Map<string, number>): number {
  let dot = 0, x = 0, y = 0;
  for (const [k, v] of a) { dot += v * (b.get(k) ?? 0); x += v * v; }
  for (const v of b.values()) y += v * v;
  return x && y ? dot / Math.sqrt(x * y) : 0;
}

const likeness = (a: Content, b: Content) => 0.6 * shared(a.exercises, b.exercises) + 0.4 * sameWork(a.muscles, b.muscles);

// ── Days ────────────────────────────────────────────────────────────────────

interface Day {
  label: string | null;
  /** Oldest first. */
  list: Session[];
}
const latest = (d: Day) => d.list[d.list.length - 1];
const byTime = (a: Session, b: Session) => a.at - b.at;

function groupDays(sessions: Session[]): Day[] {
  const uses = new Map<string, number>();
  for (const s of sessions) if (s.label) uses.set(s.label, (uses.get(s.label) ?? 0) + 1);
  const named = (s: Session) => !!s.label && uses.get(s.label)! >= 2;

  // A name used twice or more is a day.
  const days: Day[] = [];
  for (const s of sessions) {
    if (!named(s)) continue;
    const d = days.find((x) => x.label === s.label);
    if (d) d.list.push(s);
    else days.push({ label: s.label, list: [s] });
  }

  // Two names for the same exercises are one day, under the name used more.
  // "Push 1" and "Push 2" never are: the person numbered them apart. Nor are
  // two saved routines: someone with a Tuesday and a Friday of the same
  // exercises must not see Tuesday on a Friday.
  const numbered = (d: Day) => /\d$/.test(d.label ?? '');
  const savedApart = (a: Day, b: Day) => {
    const from = (d: Day) => new Set(d.list.flatMap((s) => s.routine ?? []));
    const x = from(a), y = from(b);
    return x.size > 0 && y.size > 0 && ![...x].some((id) => y.has(id));
  };
  for (let i = 0; i < days.length; i++) {
    for (let j = i + 1; j < days.length; j++) {
      const a = days[i], b = days[j];
      if ((numbered(a) && numbered(b)) || savedApart(a, b)) continue;
      const pairs = a.list.slice(-3).flatMap((x) => b.list.slice(-3).map((y) => shared(x.exercises, y.exercises)));
      if (pairs.reduce((p, q) => p + q, 0) / pairs.length < SAME_DAY) continue;
      if (b.list.length > a.list.length) a.label = b.label;
      a.list = [...a.list, ...b.list].sort(byTime);
      days.splice(j, 1);
      j -= 1;
    }
  }

  // The rest go by what was trained.
  for (const s of sessions) {
    if (named(s)) continue;
    let best: Day | null = null, most = 0;
    for (const d of days) {
      const like = Math.max(...d.list.slice(-3).map((x) => likeness(x, s)));
      if (like > most) { best = d; most = like; }
    }
    if (best && most >= JOINS) best.list = [...best.list, s].sort(byTime);
    else days.push({ label: s.label, list: [s] });
  }
  return days;
}

// ── What comes next ─────────────────────────────────────────────────────────

export type Clue = 'weekday' | 'order' | 'gap';
const CLUES: Clue[] = ['weekday', 'order', 'gap'];
/** Day index -> how strongly a clue points at it. Adds up to 1, or empty when the clue has nothing to say. */
type Votes = Map<number, number>;

const normalized = (v: Votes): Votes => {
  let sum = 0;
  for (const x of v.values()) sum += x;
  return sum > 0 ? new Map([...v].map(([k, x]) => [k, x / sum])) : new Map();
};

/** Did session i come after the one before it, or just after a break? */
const follows = (sessions: Session[], i: number) => i > 0 && sessions[i].day - sessions[i - 1].day <= FOLLOWS_DAYS;

/** The votes of each clue on `day`, from the first `n` sessions alone. `ids[i]` is the day session i was;
 *  `alike(a, b)`: those two days train the same thing. */
function readClues(
  sessions: Session[], ids: number[], n: number, day: number, weekday: number, alike: (a: number, b: number) => boolean,
): Record<Clue, Votes> {
  const add = (v: Votes, id: number, x: number) => v.set(id, (v.get(id) ?? 0) + x);
  // The third time back counts half as much as the last one.
  const weekdayVotes: Votes = new Map(), orderVotes: Votes = new Map();
  let seen = 0, followed = 0;
  for (let i = n - 1; i >= 0; i--) {
    if (sessions[i].weekday === weekday) add(weekdayVotes, ids[i], 0.5 ** (seen++ / 3));
    if (follows(sessions, i) && ids[i - 1] === ids[n - 1]) add(orderVotes, ids[i], 0.5 ** (followed++ / 3));
  }

  // The gap clue: of the times they left a day at least this long, how often
  // did they do it at exactly this point? A round of all their days stands in
  // until there are enough of those.
  const gapVotes: Votes = new Map();
  const last = new Map<number, number>(), times = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    last.set(ids[i], i);
    times.set(ids[i], (times.get(ids[i]) ?? 0) + 1);
  }
  const live = [...last].filter(([id, i]) => day - sessions[i].day <= (times.get(id)! >= 2 ? LIVE_DAYS : ONCE_DAYS));
  for (const [id, i] of live) {
    const gap = n - i;
    let now = 0, later = 0, before = -1;
    for (let j = 0; j < n; j++) {
      if (ids[j] !== id) continue;
      if (before >= 0 && j - before >= gap) {
        later += 1;
        if (j - before === gap) now += 1;
      }
      before = j;
    }
    // "Pull 1" the session after "Pull 2" is the same muscles twice running.
    const rested = alike(id, ids[n - 1]) ? TWICE_RUNNING : 1;
    gapVotes.set(id, rested * (now + 0.6 * Math.min(1, gap / live.length) ** 2) / (later + 1));
  }
  // Only a day still in the pattern can come next.
  const alive = new Set(live.map(([id]) => id));
  for (const v of [weekdayVotes, orderVotes]) for (const id of [...v.keys()]) if (!alive.has(id)) v.delete(id);
  return { weekday: normalized(weekdayVotes), order: normalized(orderVotes), gap: normalized(gapVotes) };
}

const best = (v: Votes) => {
  let id = -1, most = -1;
  for (const [k, x] of v) if (x > most) { id = k; most = x; }
  return id;
};

/** Why a day was picked, as counts read from the log. */
export type PatternWhy =
  /** `times` of the last `of` sessions on this weekday were this day. */
  | { clue: 'weekday'; weekday: number; times: number; of: number }
  /** `times` of the last `of` times they did `after`, this day came next. */
  | { clue: 'order'; after: string; times: number; of: number }
  /** Last done `days` ago; `longest` = longer ago than every other day of theirs. */
  | { clue: 'gap'; days: number; longest: boolean }
  /** It was up on `weekday`, which they set as rest. */
  | { clue: 'moved'; weekday: number };

interface Next {
  days: Day[];
  /** Index of the day that comes next. */
  id: number;
  why: PatternWhy;
  /** Days in the pattern today, as indexes. */
  live: number[];
}

/** How many past cases a line counts: "4 of your last 5 Mondays". */
const COUNTED = 5;

function readNext(sessions: Session[], today: number, weekday: number): Next | null {
  const days = groupDays(sessions);
  const idOf = new Map(days.flatMap((d, i) => d.list.map((s) => [s, i] as const)));
  const ids = sessions.map((s) => idOf.get(s)!);

  const work = days.map((d) => {
    const all = new Map<string, number>();
    for (const s of d.list.slice(-BUILT_FROM)) for (const [m, x] of s.muscles) all.set(m, (all.get(m) ?? 0) + x);
    return all;
  });
  const alike = (a: number, b: number) => a === b
    || ((!!familyOf(days[a].label ?? '') && familyOf(days[a].label!) === familyOf(days[b].label ?? ''))
      || sameWork(work[a], work[b]) >= SAME_WORK);

  // Each clue starts at one right in three and is then scored on their own sessions.
  const right: Record<Clue, number> = { weekday: 1, order: 1, gap: 1 };
  const asked: Record<Clue, number> = { weekday: 3, order: 3, gap: 3 };
  const say = (c: Clue) => (right[c] / asked[c]) ** 2 * (c === 'weekday' ? WEEKDAY_SAY : 1);
  const skips = new Map<number, number>();
  const decide = (votes: Record<Clue, Votes>) => {
    const total: Votes = new Map();
    for (const c of CLUES) for (const [id, x] of votes[c]) total.set(id, (total.get(id) ?? 0) + say(c) * x);
    const open = new Map([...total].filter(([id]) => (skips.get(id) ?? 0) < MAX_SKIPS));
    return best(open.size > 0 ? open : total);
  };

  for (let n = Math.max(1, sessions.length - SCORED); n < sessions.length; n++) {
    const votes = readClues(sessions, ids, n, sessions[n].day, sessions[n].weekday, alike);
    const offered = decide(votes);
    const did = ids[n];
    for (const c of CLUES) {
      // Six sessions on, a score counts half.
      right[c] = 1 + (right[c] - 1) * 0.89;
      asked[c] = 3 + (asked[c] - 3) * 0.89;
      if (votes[c].size === 0) continue;
      asked[c] += 1;
      right[c] += votes[c].get(did) ?? 0;
    }
    skips.delete(did);
    if (offered >= 0 && offered !== did) skips.set(offered, (skips.get(offered) ?? 0) + 1);
  }

  const n = sessions.length;
  const votes = readClues(sessions, ids, n, today, weekday, alike);
  const id = decide(votes);
  // Every day they had has left the pattern.
  if (id < 0) return null;

  // The line: the clue that said most for this day, when the log backs it.
  const on = sessions.flatMap((s, i) => (s.weekday === weekday ? [ids[i]] : [])).slice(-COUNTED);
  const after = ids.flatMap((x, i) => (follows(sessions, i) && ids[i - 1] === ids[n - 1] ? [x] : [])).slice(-COUNTED);
  const count = (list: number[]) => list.filter((x) => x === id).length;
  const backed = (list: number[]) => count(list) >= 2 && count(list) * 2 > list.length;
  const led = [...CLUES].sort((a, b) => say(b) * (votes[b].get(id) ?? 0) - say(a) * (votes[a].get(id) ?? 0));
  const live = [...votes.gap.keys()];
  let why: PatternWhy = {
    clue: 'gap',
    days: today - latest(days[id]).day,
    longest: live.length > 1 && live.every((x) => x === id || latest(days[x]).at > latest(days[id]).at),
  };
  for (const c of led) {
    if (c === 'gap') break;
    if (c === 'weekday' && backed(on)) { why = { clue: 'weekday', weekday, times: count(on), of: on.length }; break; }
    if (c === 'order' && backed(after)) { why = { clue: 'order', after: dayName(days[ids[n - 1]]), times: count(after), of: after.length }; break; }
  }
  return { days, id, why, live };
}

/** The pick in one short line. Every number in it is a count from their log.
 *  `daysAhead`: the pick was made for that many days from today ("up next"). */
export function patternLine(why: PatternWhy, daysAhead = 0): string {
  if (why.clue === 'weekday') {
    const day = WEEKDAYS[why.weekday];
    return why.times === why.of
      ? `You did this on your last ${why.of} ${day}s.`
      : `You did this on ${why.times} of your last ${why.of} ${day}s.`;
  }
  if (why.clue === 'order') {
    return why.times === why.of
      ? `This came after ${why.after} the last ${why.of} times.`
      : `This came after ${why.after} ${why.times} of the last ${why.of} times.`;
  }
  if (why.clue === 'moved') return `Moved from ${WEEKDAYS[why.weekday]}, your rest day.`;
  const days = why.days - daysAhead;
  const ago = days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
  return why.longest ? `You last did this ${ago}. It has waited longest.` : `You last did this ${ago}.`;
}

// ── The day as a workout ────────────────────────────────────────────────────

/** Share of a day's sets that makes a muscle part of its name. */
const MAIN_MUSCLE = 0.2;
const LEG_MUSCLES = new Set(['Quads', 'Hamstrings', 'Glutes', 'Calves']);

/** What the person calls the day, or the muscles it trains when no name says. */
function dayName(d: Day): string {
  for (const s of [...d.list].reverse()) {
    const written = writtenDay(s.w.name ?? '');
    // The whole name must be the day: "mini legs" and "Sunday legs" are ways to write Legs.
    if (d.label && labelOf(written) === d.label && sessionKey(written) === dayPart(written).toLowerCase()) return written;
  }
  if (d.label) return title(d.label);
  const sets = new Map<string, number>();
  let all = 0;
  for (const s of d.list.slice(-BUILT_FROM)) for (const [m, n] of s.muscles) { sets.set(m, (sets.get(m) ?? 0) + n); all += n; }
  const main = [...sets].filter(([, n]) => n >= all * MAIN_MUSCLE).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([m]) => title(m));
  if (main.length >= 2 && main.every((m) => LEG_MUSCLES.has(m))) return 'Legs';
  if (sets.size >= 5 && main.length !== 1) return 'Full Body';
  if (main.length === 0) return sets.size > 0 ? 'Full Body' : 'Your usual workout';
  return main.length === 1 ? `${main[0]} Day` : main.length === 2 ? main.join(' & ') : `${main[0]}, ${main[1]} & ${main[2]}`;
}

/** The exercises they repeat on this day, each as they last did it, in their usual order. */
function usualSession(d: Day): HistoryWorkout {
  const recent = d.list.slice(-BUILT_FROM).reverse();
  const seen = new Map<string, { worth: number; place: number; times: number; from: Session }>();
  recent.forEach((s, i) => {
    const names = [...s.exercises.keys()];
    names.forEach((name, j) => {
      const e = seen.get(name) ?? { worth: 0, place: 0, times: 0, from: s };
      e.worth += 0.85 ** i;
      e.place += j / names.length;
      e.times += 1;
      seen.set(name, e);
    });
  });
  const sizes = recent.map((s) => s.exercises.size).sort((a, b) => a - b);
  const usual = sizes[Math.floor(sizes.length / 2)];
  const keep = [...seen].sort((a, b) => b[1].worth - a[1].worth || (a[0] < b[0] ? -1 : 1)).slice(0, usual)
    .sort((a, b) => a[1].place / a[1].times - b[1].place / b[1].times);
  let order = 0;
  const sets = keep.flatMap(([name, e]) =>
    setsInOrder(e.from.w)
      .filter((s) => exerciseKey((one(s.exercises) as Exercise | undefined)?.name) === name)
      .map((s) => ({ ...s, order: order++ })));
  return { name: latest(d).w.name, workout_sets: sets };
}

function historyDay(d: Day): HistoryDay | null {
  const name = dayName(d);
  const workout = workoutFromSession(name, usualSession(d));
  return workout && { key: d.label ?? name.toLowerCase(), name, sessions: d.list.length, lastDone: latest(d).at, workout };
}

// ── Saved routines ──────────────────────────────────────────────────────────

export interface OwnRoutine {
  id: string;
  name?: string | null;
  created_at?: string | null;
  // deno-lint-ignore no-explicit-any
  routine_exercises?: { exercises?: any }[] | null;
}

function routineContent(r: OwnRoutine): Content {
  const exercises = new Map<string, number>();
  const muscles = new Map<string, number>();
  for (const re of r.routine_exercises ?? []) {
    const e = one(re?.exercises) as Exercise | undefined;
    const muscle = exerciseMuscle(e);
    if (isCardio(e, muscle)) continue;
    const name = exerciseKey(e?.name);
    if (name) exercises.set(name, 1);
    if (muscle) muscles.set(muscle, (muscles.get(muscle) ?? 0) + 1);
  }
  return { exercises, muscles };
}

/**
 * The saved routine that is this day, if any: the one its last sessions were
 * started from, else one that holds the exercises they do on it. A routine
 * that only shares the name ("Legs", other exercises) is not that day.
 */
function routineFor<R extends OwnRoutine>(d: Day, routines: R[]): R | null {
  for (const s of d.list.slice(-3).reverse()) {
    const r = s.w.routine_id ? routines.find((x) => x.id === s.w.routine_id) : undefined;
    if (r) return r;
  }
  const usual = readSession({ ...usualSession(d), started_at: latest(d).w.started_at ?? latest(d).w.created_at });
  if (!usual) return null;
  let found: R | null = null, most = 0;
  for (const r of routines) {
    const common = shared(routineContent(r).exercises, usual.exercises);
    // The name settles a near match, so half the exercises will do.
    const need = d.label && labelOf(r.name) === d.label ? 0.5 : SAME_DAY;
    if (common >= need && common > most) { found = r; most = common; }
  }
  return found;
}

// ── The pick ────────────────────────────────────────────────────────────────

export type OwnPick<R extends OwnRoutine> =
  | { routine: R; why: PatternWhy }
  /** No saved routine is that day: `split.days[0]` is it, built from their sessions. */
  | { routine: null; why: PatternWhy; split: HistorySplit };

/**
 * The workout that comes next in what this person trains, or null when their
 * sessions show nothing to follow (under two in 12 weeks, none for 3, or only
 * one-off days a while back).
 * Only sessions started before `now`'s local day count.
 */
export function pickOwnDay<R extends OwnRoutine>(
  workouts: ReadonlyArray<HistoryWorkout> | null | undefined,
  routines: R[],
  now: Date = new Date(),
  /** Days they set as rest by hand, YYYY-MM-DD. */
  restDays: readonly string[] = [],
): OwnPick<R> | null {
  const today = dayNumber(now);
  const names = new Map(routines.map((r) => [r.id, r.name]));
  // One session a day, the one with the most work in it.
  const main = new Map<number, Session>();
  for (const w of workouts ?? []) {
    const s = readSession(w, names);
    if (!s || s.day >= today || s.day < today - WINDOW_DAYS) continue;
    const held = main.get(s.day);
    if (!held || s.sets > held.sets || (s.sets === held.sets && s.at > held.at)) main.set(s.day, s);
  }
  const sessions = [...main.values()].sort(byTime);
  if (sessions.length < 2 || today - sessions[sessions.length - 1].day > STALE_DAYS) return null;

  let next = readNext(sessions, today, now.getDay());
  if (!next) return null;
  // The first day rested by hand since their last session, on a weekday they train.
  const last = sessions[sessions.length - 1].day;
  const rested = restDays.map((iso) => new Date(`${iso}T12:00:00`))
    .filter((d) => dayNumber(d) > last && dayNumber(d) < today && dayNumber(d) >= today - REST_HOLD_DAYS
      && sessions.filter((s) => s.weekday === d.getDay()).length >= TRAINS_ON)
    .sort((a, b) => a.getTime() - b.getTime())[0];
  if (rested) {
    const held = readNext(sessions, dayNumber(rested), rested.getDay());
    if (held && held.id !== next.id) next = { ...held, why: { clue: 'moved', weekday: rested.getDay() } };
  }
  const day = next.days[next.id];

  const routine = routineFor(day, routines);
  if (routine) return { routine, why: next.why };
  const built = historyDay(day);
  if (!built) return null;

  // The days worth saving as routines: trained twice, or a numbered day
  // ("Pull 2") done once beside a regular one of its family.
  const family = (label: string | null) => familyOf(label ?? '');
  const regular = next.live.map((id) => next.days[id]).filter((d) => d.list.length >= 2);
  const families = new Set(regular.map((d) => family(d.label)));
  const keep = next.live.map((id) => next.days[id])
    .filter((d) => d.list.length >= 2 || (!!d.label && family(d.label) !== d.label && families.has(family(d.label))));
  const rotation = keep.sort((a, b) => latest(a).at - latest(b).at)
    .flatMap((d) => (d === day ? [built] : historyDay(d) ?? []));
  return { routine: null, why: next.why, split: { days: [built, ...rotation.filter((d) => d !== built)], rotation } };
}
