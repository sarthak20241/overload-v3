/**
 * Is something new this morning? (.planning/today-daily-plan.md)
 *
 * The week plan did the heavy reading and wrote every session in full. So most
 * mornings today's workout is already there, and no AI runs. This file finds the
 * mornings that are different. It only wakes Drona: it never says what the news
 * means, and what it finds is shown to Drona as it is.
 *
 * Also here: what is saved of a week and of a day, and how the two add up to
 * "where we stand now".
 *
 * Pure. Tested in todayNews.test.ts.
 */
import type { BriefInput, BriefSession } from './todayBrief.ts';
import { dayName } from './todayBrief.ts';
import { addDaysISO, type DayWorkout } from './plannedDays.ts';
import { HURTS, type Reading, type Standing, trueOn, type Word, wordsOf } from './todayWords.ts';
import { daysApart, exerciseMuscle, type MuscleSets, sessionSets, sumSets } from './weekPlan.ts';

/** How to set the weight. The number itself always comes from their log. */
export type Load = 'normal' | 'hold' | 'lighter';
export interface PlannedExercise {
  name: string;
  sets: number;
  reps_min: number;
  reps_max: number;
  /** For an exercise that is held, not counted. */
  seconds: number | null;
  rest_seconds: number;
  load: Load;
}
export interface PlannedSession {
  id: string; // S1, S2...
  name: string;
  /** The phase routine it grew from. */
  routine_id: string | null;
  exercises: PlannedExercise[];
  /** Sets per muscle, so "did they do it?" is asked by muscle, not by exercise name. */
  muscles: Record<string, number>;
  why: string;
}
/** Null = a rest day. */
export interface WeekDay { day: string; session: string | null }
export interface Question { ask: string; options: string[] }

export interface SavedWeek {
  made_on: string;
  /** Last day of the plan week. */
  ends_on: string;
  /** What this week must give the goal. */
  focus: string;
  sessions: PlannedSession[];
  days: WeekDay[];
  /** "If Tuesday is missed, drop arms, not legs." */
  if_then: string[];
  /** What they said that still counts, with its days. */
  standing: Standing[];
  readings: Reading[];
  question: Question | null;
  /** Keys of every word already answered. */
  seen: string[];
}

export type Change = 'keep' | 'move' | 'lighter' | 'swap' | 'new' | 'rest';
export type Sure = 'sure' | 'likely' | 'maybe' | 'unknown';
export interface SavedDay {
  day: string;
  /** hand = they set this day themselves; done = they trained already; plan = nothing new; drona = the agent chose; safe = the plan without the part in doubt; ask_first = no workout until they say how it feels. */
  by: 'hand' | 'done' | 'plan' | 'drona' | 'safe' | 'ask_first';
  change: Change;
  how_sure: Sure;
  /** The session it is, by the week's id. Null for a rest day. */
  session: string | null;
  workout: DayWorkout | null;
  card: string;
  question: Question | null;
  /** Show the "Go lighter" button. */
  offer_lighter: boolean;
  /** From today to the end of the week, as it stands after this morning. */
  days: WeekDay[];
  /** Words the week plan did not know yet. */
  added: Standing[];
  /** Standing things the person said are over. */
  ended: string[];
  readings: Reading[];
  seen: string[];
  /** What they should hear about a doctor. */
  help: 'none' | 'see_someone' | 'now';
  /** The week plan no longer fits: make it again. */
  remake_week: boolean;
}

export interface Now {
  days: WeekDay[];
  standing: Standing[];
  readings: Reading[];
  seen: Set<string>;
  /** Questions asked in the last 7 days, newest first. */
  asked: { day: string; ask: string }[];
}

/** The week as saved, plus every morning since. */
export function whereWeStand(week: SavedWeek, mornings: SavedDay[], today: string): Now {
  const past = mornings.filter((d) => d.day >= week.made_on && d.day < today).sort((a, b) => a.day.localeCompare(b.day));
  const days = new Map(week.days.map((d) => [d.day, d.session] as const));
  const standing = new Map(week.standing.map((s) => [s.id, s] as const));
  const seen = new Set(week.seen);
  let readings = week.readings;
  const asked: Now['asked'] = week.question ? [{ day: week.made_on, ask: week.question.ask }] : [];
  for (const d of past) {
    for (const x of d.days) days.set(x.day, x.session);
    for (const s of d.added) standing.set(s.id, s);
    for (const id of d.ended) standing.delete(id);
    for (const k of d.seen) seen.add(k);
    if (d.by !== 'plan') readings = d.readings;
    if (d.question) asked.unshift({ day: d.day, ask: d.question.ask });
  }
  return {
    days: [...days].map(([day, session]) => ({ day, session })).sort((a, b) => a.day.localeCompare(b.day)),
    standing: [...standing.values()].filter((s) => !s.until || s.until >= today),
    readings: readings.filter((r) => r.until >= today),
    seen,
    asked: asked.filter((a) => daysApart(a.day, today) <= 7),
  };
}

// ── The news ────────────────────────────────────────────────────────────────

export type NewsKind = 'words' | 'since_plan' | 'missed' | 'other_session' | 'cut_short' | 'long_cardio' | 'away' | 'recovery';
export interface News { kind: NewsKind; text: string; refs?: string[] }

/** Sets that make a session training, not one opened and left. */
const REAL = 4;
/** They did this share of the planned work: that was the session. */
const SAME_WORK = 0.5;
const LONG_CARDIO_MIN = 45;
/** This far under their own usual readiness. */
const LOW_BY = 15;
const SHORT_NIGHT_MIN = 300;
/** Mornings in a row one missed session wakes Drona. After that the plan goes on. */
const MISSED_MORNINGS = 3;

const total = (m: MuscleSets) => [...m.values()].reduce((a, b) => a + b, 0);
const muscleText = (m: MuscleSets) => [...m].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', ');
export const lifted = (s: BriefSession) => total(sessionSets(s)) >= REAL;

/** How much of a planned session a day's work covered, muscle by muscle (0 to 1). */
export function coverage(plan: PlannedSession, did: MuscleSets): number {
  const want = Object.entries(plan.muscles);
  const all = want.reduce((a, [, n]) => a + n, 0);
  return all === 0 ? 0 : want.reduce((a, [m, n]) => a + Math.min(n, did.get(m) ?? 0), 0) / all;
}

/** Hard cardio minutes of a day. A walk is not leg work, and a timer left running says nothing. */
const cardioOn = (b: BriefInput, day: string) => b.sessions
  .filter((s) => s.day === day && !/walk/i.test(s.name ?? '') && s.exercises.every((e) => exerciseMuscle(e.exercise) === 'cardio' || e.sets.length === 0))
  .reduce((a, s) => a + ((s.minutes ?? 0) <= 240 ? s.minutes ?? 0 : 0), 0);

/** Last night, when it is clearly not a normal one for THEM. Form defaults and early reads do not count. */
export function lowRecovery(b: BriefInput): string | null {
  const now = b.recovery.find((r) => r.day === b.today);
  if (!now) return null;
  const usual = b.recovery.filter((r) => r.day < b.today && r.readiness != null && !r.early_read).map((r) => r.readiness!);
  const mean = usual.reduce((x, y) => x + y, 0) / Math.max(1, usual.length);
  if (now.readiness != null && !now.early_read && usual.length >= 7 && now.readiness <= mean - LOW_BY) return `readiness ${now.readiness}, their usual is ${Math.round(mean)}`;
  if (now.sleep_min != null && !now.sleep_is_default && now.sleep_min > 0 && now.sleep_min < SHORT_NIGHT_MIN) return `slept ${Math.floor(now.sleep_min / 60)}h ${String(now.sleep_min % 60).padStart(2, '0')}m`;
  return null;
}

/** What is new since the last decision. Empty = today is the week plan's session. */
export function newsToday(b: BriefInput, week: SavedWeek, mornings: SavedDay[], words: Word[] = wordsOf(b)): News[] {
  const { today } = b;
  const now = whereWeStand(week, mornings, today);
  const out: News[] = [];
  const todays = now.days.find((d) => d.day === today)?.session ?? null;
  const byId = new Map(week.sessions.map((s) => [s.id, s] as const));

  const fresh = words.filter((w) => !now.seen.has(w.key));
  if (fresh.length) out.push({ kind: 'words', text: `They said something the plan has not answered yet: ${fresh.map((w) => w.ref).join(', ')}`, refs: fresh.map((w) => w.ref) });
  const known = new Set(week.standing.map((s) => s.id));
  if (todays) {
    for (const s of now.standing.filter((x) => !known.has(x.id) && x.kind !== 'other' && trueOn(x, today))) {
      out.push({ kind: 'since_plan', text: `The week plan was written before this, so today's session does not know it: ${s.means} [${s.id}]` });
    }
  }

  // Yesterday: what it was meant to be, and what it was.
  const yesterday = addDaysISO(today, -1);
  const all = b.sessions.filter((s) => s.day < today && lifted(s));
  const last = all.reduce<string | null>((d, s) => (!d || s.day > d ? s.day : d), null);
  const gap = last ? daysApart(last, today) : null;
  if (yesterday >= week.made_on) {
    const id = now.days.find((d) => d.day === yesterday)?.session ?? null;
    const plan = id ? byId.get(id) : null;
    const did = all.filter((s) => s.day === yesterday);
    if (plan && did.length === 0 && b.plannedDays.some((d) => d.day === yesterday && d.kind === 'rest')) {
      out.push({ kind: 'missed', text: `They set yesterday to rest themselves, so "${plan.name}" [${plan.id}] was not done. That is their choice, not a miss.` });
    } else if (plan && did.length === 0) {
      let times = 1;
      for (let d = addDaysISO(yesterday, -1); now.days.find((x) => x.day === d)?.session === id && !all.some((s) => s.day === d); d = addDaysISO(d, -1)) times += 1;
      if (times <= MISSED_MORNINGS && (gap == null || gap < 5)) {
        out.push({ kind: 'missed', text: `"${plan.name}" [${plan.id}] was on the card yesterday and was not done${times > 1 ? `, ${times} days in a row now` : ''}. They did not say why, unless their words below do.` });
      }
    } else if (did.length > 0) {
      const worked = sumSets(did.map(sessionSets));
      const work = did.map((s) => `${s.name ? `"${s.name}"` : 'a workout'} (${muscleText(sessionSets(s))})`).join(' and ');
      // Other exercises for the same muscles are the same session: the plan goes on.
      const [main] = plan ? Object.keys(plan.muscles) : [];
      if (!plan) out.push({ kind: 'other_session', text: `Yesterday was a rest day in the plan, and they trained: ${work}` });
      else if (coverage(plan, worked) < SAME_WORK) out.push({ kind: 'other_session', text: `Yesterday the plan was "${plan.name}" [${plan.id}], and they did ${work}` });
      else if (main && !worked.get(main)) out.push({ kind: 'cut_short', text: `Yesterday they did "${plan.name}" [${plan.id}] without its main muscle, ${main}` });
    }
  }
  if (gap != null && gap === 5) out.push({ kind: 'away', text: `No training for 5 days, since ${dayName(last!)}` });
  const ran = cardioOn(b, yesterday);
  if (ran >= LONG_CARDIO_MIN && todays) out.push({ kind: 'long_cardio', text: `Yesterday: ${ran} minutes of cardio that was not a walk` });
  const low = lowRecovery(b);
  if (low && todays) out.push({ kind: 'recovery', text: `Last night: ${low}` });
  return out;
}

/** One weak sign and nothing else: the law says keep the workout and show "Go lighter". No AI needed. */
export const onlyWeakSign = (news: News[]) => news.length === 1 && news[0].kind === 'recovery';

/** New words that may be about pain. Used only when the AI cannot be reached. */
export const mayBePain = (b: BriefInput, now: Now, words: Word[] = wordsOf(b)) => words.some((w) => !now.seen.has(w.key) && HURTS.test(w.text));
