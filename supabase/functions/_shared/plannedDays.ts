/**
 * Days the user (through Drona) planned by hand: "make today Pull", "move
 * today's session to tomorrow", "skip Saturday", "Legs on Monday".
 *
 * One row per user per local day in planned_days (migration
 * 20261209120000). A row beats the rotation for that day only: the TODAY
 * pick for that day becomes the planned session, or a rest day. Every other
 * day keeps the normal rules in todayPick.ts, which read what was actually
 * trained, so a moved or swapped session carries the rotation on by itself
 * once it is done.
 *
 * Written only by the daily-suggestion function (mode "plan"), which checks
 * every change here first. Pure: no imports, so the app and `deno test` both
 * reach it.
 */

export type PlannedKind = 'session' | 'rest';

/** A planned_days row, as the pick reads it. */
export interface PlannedDay {
  day: string; // YYYY-MM-DD, the user's local day
  kind: PlannedKind;
  /** session: the routine to train. rest: null. */
  routine_id: string | null;
}

/** One change Drona asked for, checked. */
export type PlanChange =
  | { day: string; action: 'session'; routine_id: string }
  | { day: string; action: 'rest' }
  /** Back to the normal pick for that day. */
  | { day: string; action: 'clear' };

/** How far ahead a day can be planned. Four weeks covers "next week's Monday". */
export const PLAN_DAYS_AHEAD = 28;
/** Changes in one request: a fortnight planned day by day. */
export const MAX_PLAN_CHANGES = 14;

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A real calendar day as YYYY-MM-DD, or false. "2026-02-30" is not one. */
export function isISODay(v: unknown): v is string {
  if (typeof v !== 'string') return false;
  const m = ISO_DAY.exec(v);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

/** `iso` plus `n` calendar days. Pure date arithmetic, no time zone. */
export function addDaysISO(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

/**
 * Check Drona's changes before anything is written. Days are the user's own
 * (today = their local day). Refused, with a reason the coach can repeat:
 * a day in the past, more than PLAN_DAYS_AHEAD ahead, a routine that is not
 * theirs, the same day twice, or nothing to do.
 */
export function cleanPlanChanges(
  raw: unknown,
  today: string,
  routineIds: ReadonlySet<string>,
): { changes: PlanChange[] } | { error: string } {
  if (!Array.isArray(raw) || raw.length === 0) return { error: 'changes must hold at least one day.' };
  if (raw.length > MAX_PLAN_CHANGES) return { error: `At most ${MAX_PLAN_CHANGES} days at once.` };
  const last = addDaysISO(today, PLAN_DAYS_AHEAD);
  const seen = new Set<string>();
  const changes: PlanChange[] = [];
  for (const [i, item] of raw.entries()) {
    const c = (item ?? {}) as Record<string, unknown>;
    const where = `Change ${i + 1}`;
    if (!isISODay(c.day)) return { error: `${where}: day must be YYYY-MM-DD.` };
    const day = c.day;
    if (day < today) return { error: `${where}: ${day} has passed. Only today and later days can be planned.` };
    if (day > last) return { error: `${where}: ${day} is more than ${PLAN_DAYS_AHEAD} days ahead.` };
    if (seen.has(day)) return { error: `${where}: ${day} appears twice. Give each day once.` };
    seen.add(day);
    if (c.action === 'rest' || c.action === 'clear') {
      changes.push({ day, action: c.action });
      continue;
    }
    if (c.action !== 'session') return { error: `${where}: action must be session, rest or clear.` };
    const id = typeof c.routine_id === 'string' ? c.routine_id : '';
    if (!id || !routineIds.has(id)) return { error: `${where}: that routine is not one of this account's routines.` };
    changes.push({ day, action: 'session', routine_id: id });
  }
  return { changes };
}

/** The planned row for `day` that still applies: a rest, or a session whose
 *  routine still exists. A deleted routine's day falls back to the rotation. */
export function plannedFor(
  planned: ReadonlyArray<PlannedDay> | null | undefined,
  day: string,
  routineIds: ReadonlySet<string>,
): PlannedDay | null {
  const p = (planned ?? []).find((x) => x.day === day);
  if (!p) return null;
  if (p.kind === 'rest') return p;
  return p.kind === 'session' && p.routine_id && routineIds.has(p.routine_id) ? p : null;
}
