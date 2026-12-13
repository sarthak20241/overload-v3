/**
 * One person, one step: make the week plan, or decide today, or put today's
 * decision on the TODAY card. A run every 15 minutes takes one step each, so the
 * week and the day never share one function's time limit.
 *
 * The thinking is in ../_shared/todayAgent.ts. This file decides WHEN it runs and
 * what reaches the card. Tested in run.test.ts against an in-memory store.
 */
import { addDaysISO, cleanDayWorkout, type DayWorkout } from '../_shared/plannedDays.ts';
import { planTheDay, planTheWeek, type AgentDeps } from '../_shared/todayAgent.ts';
import type { BriefInput } from '../_shared/todayBrief.ts';
import { type SavedDay, type SavedWeek, whereWeStand } from '../_shared/todayNews.ts';
import type { EngineExercise } from '../_shared/weekPlan.ts';

/** Their own clock. After the late messages, before the first gym hour. */
export const FROM_HOUR = 3;
/** From here on they may have seen the card: a late decision is not made. */
export const UNTIL_HOUR = 10;
/** Runs a day that may call the AI. A normal day needs one, the first of a week two. */
export const MAX_TRIES = 4;

export interface Person { user_id: string; mode: 'hidden' | 'show'; tried_on: string | null; tries: number }
export interface WeekRow { id: number; program: string; plan: SavedWeek }
export interface DayRow { day: string; week_id: number; shown_at: string | null; plan: SavedDay }
/** A row for planned_days, as the app reads it. `why` is the card's sentence. */
export interface CardRow { day: string; kind: 'session' | 'rest'; routine_id: string | null; workout: (DayWorkout & { why: string }) | null }
/** The session that comes after a rest day. */
export interface NextUp { routine_id: string | null; day: string }

export interface Store {
  brief(): Promise<BriefInput>;
  catalog(): Promise<EngineExercise[]>;
  week(): Promise<WeekRow | null>;
  days(weekId: number): Promise<DayRow[]>;
  today(day: string): Promise<DayRow | null>;
  /** Count this run before the AI is called. */
  tried(day: string, tries: number): Promise<void>;
  saveWeek(week: SavedWeek, program: string, trace: unknown): Promise<void>;
  /** False = today already has a decision. */
  saveDay(weekId: number, plan: SavedDay, trace: unknown): Promise<boolean>;
  /** Writes the card only when the day has none of their own. */
  show(row: CardRow, next: NextUp | null): Promise<void>;
  shown(day: string): Promise<void>;
}

export type Step = 'asleep' | 'done' | 'no_plan' | 'gave_up' | 'week' | 'no_week' | 'day' | 'card';

/**
 * What goes on the card. Null = leave the card as it is: their own day, a done
 * day, or a decision with nothing to show.
 */
export function cardFor(plan: SavedDay, week: SavedWeek, routineIds: ReadonlySet<string>): { row: CardRow; next: NextUp | null } | null {
  if (plan.by === 'hand' || plan.by === 'done') return null;
  const routineOf = (id: string | null) => {
    const r = week.sessions.find((s) => s.id === id)?.routine_id ?? null;
    return r && routineIds.has(r) ? r : null;
  };
  if (plan.workout) {
    const cleaned = cleanDayWorkout(plan.workout);
    if ('error' in cleaned) return null;
    // A new workout does not count as the routine it stands in for.
    return { row: { day: plan.day, kind: 'session', routine_id: plan.change === 'new' ? null : routineOf(plan.session), workout: { ...cleaned.workout, why: plan.card } }, next: null };
  }
  // Rest, or pain nobody has read yet: no workout is pushed.
  const after = plan.days.find((d) => d.day > plan.day && d.session);
  return {
    row: { day: plan.day, kind: 'rest', routine_id: null, workout: null },
    next: { routine_id: routineOf(after?.session ?? null), day: after?.day ?? addDaysISO(plan.day, 1) },
  };
}

const programOf = (b: BriefInput) => (b.program ? `${b.program.start}|${b.program.title}` : '');

export async function stepFor(
  person: Person, store: Store, deps: AgentDeps, clock: { day: string; hour: number },
  /** A check by hand: any hour, and only the steps the cron would take. */
  anyHour = false,
): Promise<Step> {
  if (!anyHour && (clock.hour < FROM_HOUR || clock.hour >= UNTIL_HOUR)) return 'asleep';
  const { day } = clock;
  const saved = await store.today(day);
  const week = await store.week();
  if (saved) {
    if (person.mode !== 'show' || saved.shown_at || !week || week.id !== saved.week_id) return 'done';
    const b = await store.brief();
    return await putOnCard(saved.plan, week.plan, b, store);
  }
  const tries = person.tried_on === day ? person.tries : 0;
  if (tries >= MAX_TRIES) return 'gave_up';

  const b = await store.brief();
  if (b.today !== day || !b.program || b.routines.length === 0) return 'no_plan';
  const rows = week ? await store.days(week.id) : [];
  const mornings = rows.filter((r) => r.day < day).map((r) => r.plan).sort((x, y) => x.day.localeCompare(y.day));
  await store.tried(day, tries + 1);
  const catalog = await store.catalog();

  if (!week || day > week.plan.ends_on || week.program !== programOf(b) || mornings.at(-1)?.remake_week) {
    const now = week ? whereWeStand(week.plan, mornings, day) : null;
    const r = await planTheWeek({ ...b, readings: now?.readings ?? [], weekPlan: week ? `Focus was: ${week.plan.focus}` : null }, catalog, deps, now?.standing ?? []);
    if (!r.week) {
      console.error(`[drona-today] no week: ${r.faults.join(' ').slice(0, 300)}`);
      return 'no_week';
    }
    await store.saveWeek(r.week, programOf(b), { words: r.words, problems: r.problems });
    return 'week';
  }

  const r = await planTheDay(b, catalog, week.plan, mornings, deps);
  const first = await store.saveDay(week.id, r.day, { news: r.news, words: r.words, what_happened: r.what_happened, problems: r.problems });
  if (!first || person.mode !== 'show') return 'day';
  return await putOnCard(r.day, week.plan, b, store);
}

async function putOnCard(plan: SavedDay, week: SavedWeek, b: BriefInput, store: Store): Promise<Step> {
  const card = cardFor(plan, week, new Set(b.allRoutines.map((r) => r.id)));
  if (card) await store.show(card.row, card.next);
  await store.shown(plan.day);
  return card ? 'card' : 'day';
}
