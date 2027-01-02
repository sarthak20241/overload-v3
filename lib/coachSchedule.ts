/**
 * Drona changing which session a day holds: "make today Pull", "move today's
 * session to tomorrow", "skip Saturday".
 *
 * The return path for the `change_schedule` tool. Like the food and workout
 * edit tools, the model never writes: its input arrives as a structured
 * payload, this module checks it against the user's own routines and days,
 * and the user's tap on the card is the write (lib/dailySuggestion
 * requestPlanChange -> the daily-suggestion function, mode "plan", which
 * checks every change again before it saves anything).
 *
 * Pure, and its only import is the shared plan rules, so `deno test` reaches
 * it (lib/coachSchedule.test.ts).
 */
import { addDaysISO, isISODay, MAX_PLAN_CHANGES, PLAN_DAYS_AHEAD } from '../supabase/functions/_shared/plannedDays';
import { locale, tr } from './i18n.ts';

export type ScheduleAction = 'session' | 'rest' | 'clear';

export interface CoachScheduleChange {
  day: string; // YYYY-MM-DD, local
  action: ScheduleAction;
  /** session: the routine as the user saved it. */
  routineName: string | null;
  /** session: its id, when it matched one of the user's routines. */
  routineId: string | null;
}

export interface CoachSchedule {
  summary: string;
  changes: CoachScheduleChange[];
  /** Why the card cannot apply, in words for the user. Null = it can. */
  problem: string | null;
}

export interface RoutineRef {
  id: string;
  name?: string | null;
}

const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

/** The routine the model named: exact first, then ignoring case and spaces. */
export function matchRoutine(name: string, routines: ReadonlyArray<RoutineRef>): RoutineRef | null {
  const exact = routines.find((r) => (r.name ?? '') === name);
  if (exact) return exact;
  const key = norm(name);
  const loose = routines.filter((r) => norm(r.name ?? '') === key);
  return loose.length === 1 ? loose[0] : null;
}

/**
 * Normalize a `change_schedule` tool input. Null when there is nothing worth a
 * card (no usable day). A card that cannot apply (a routine the user does not
 * have, a day that has passed) still shows, with `problem` saying why, so the
 * model's mistake is visible instead of silently dropped.
 */
export function parseCoachSchedule(
  input: Record<string, unknown> | null | undefined,
  routines: ReadonlyArray<RoutineRef>,
  today: string,
): CoachSchedule | null {
  if (!input || typeof input !== 'object') return null;
  const raw = Array.isArray(input.changes) ? input.changes : [];
  const byDay = new Map<string, CoachScheduleChange>();
  const problems: string[] = [];
  for (const item of raw.slice(0, MAX_PLAN_CHANGES)) {
    const c = (item ?? {}) as Record<string, unknown>;
    const day = typeof c.date === 'string' ? c.date.trim() : '';
    if (!isISODay(day) || byDay.has(day)) continue;
    const action = c.action === 'rest' || c.action === 'clear' || c.action === 'session' ? c.action : null;
    if (!action) continue;
    const name = typeof c.routine_name === 'string' ? c.routine_name.trim().slice(0, 80) : '';
    if (action === 'session' && !name) continue;
    const routine = action === 'session' ? matchRoutine(name, routines) : null;
    if (action === 'session' && !routine) problems.push(tr('You have no saved routine called "{name}".', { name }));
    if (day < today) problems.push(tr('{day} has passed.', { day: dayLabel(day, today) }));
    else if (day > addDaysISO(today, PLAN_DAYS_AHEAD)) problems.push(tr('{day} is more than four weeks away.', { day: dayLabel(day, today) }));
    byDay.set(day, {
      day,
      action,
      routineName: action === 'session' ? (routine?.name ?? name) : null,
      routineId: routine?.id ?? null,
    });
  }
  if (byDay.size === 0) return null;
  const summary = typeof input.summary === 'string' ? input.summary.trim().slice(0, 300) : '';
  return {
    summary,
    changes: [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day)),
    // Every reason at once, so fixing one never reveals the next.
    problem: problems.length > 0 ? [...new Set(problems)].join(' ') : null,
  };
}

const atNoon = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d, 12);
};

/** "Today", "Tomorrow", else "Wed, Dec 10". */
export function dayLabel(day: string, today: string): string {
  if (day === today) return tr('Today');
  if (day === addDaysISO(today, 1)) return tr('Tomorrow');
  if (day === addDaysISO(today, -1)) return tr('Yesterday');
  return atNoon(day).toLocaleDateString(locale('en-US'), { weekday: 'short', month: 'short', day: 'numeric' });
}

/** One row of the card: when, and what that day becomes. */
export function scheduleLine(c: CoachScheduleChange, today: string): { when: string; what: string } {
  const what = c.action === 'session'
    ? (c.routineName ?? tr('Session'))
    : c.action === 'rest'
    ? tr('Rest day')
    : tr('Back to your rotation');
  return { when: dayLabel(c.day, today), what };
}

/** What the daily-suggestion function's mode "plan" takes. */
export function planChangesForRequest(s: CoachSchedule): { day: string; action: ScheduleAction; routine_id?: string }[] {
  return s.changes.map((c) =>
    c.action === 'session' ? { day: c.day, action: c.action, routine_id: c.routineId ?? '' } : { day: c.day, action: c.action }
  );
}
