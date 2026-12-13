/**
 * The Today engine against the old pick, on every real phase plan we have, with
 * made-up people who do exactly what Today offers but miss some days.
 *
 *   npx tsx scripts/today-engine/simulate.mts
 *
 * Read only: it reads plans (routines), never anyone's workouts. Both picks get
 * the same people and the same missed days (a fixed seed). Four weeks each; the
 * first is left out of the scores.
 *
 *   covered  of the sets the plan wants in a week, the share that got done
 *   worst    the same for the muscle that came off worst that week
 *   skipped  weeks in which a muscle the plan trains got nothing
 *   sore     share of the sets done on a muscle that worked hard in the last two days
 *   sets     working sets per session (more is not better: it is the price)
 */
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { planDay, tiredMuscles } from '../../supabase/functions/_shared/dayPlan.ts';
import { addDaysISO } from '../../supabase/functions/_shared/plannedDays.ts';
import { pickToday } from '../../supabase/functions/_shared/todayPick.ts';
import { REST, weekPatternFor } from '../../supabase/functions/_shared/weekPattern.ts';
import { type EngineExercise, exerciseMuscle, type LoggedSession, type PlanRoutine, planWeek, routineSets, sessionSets, sumSets } from '../../supabase/functions/_shared/weekPlan.ts';

const file = process.env.ENV_FILE ?? new URL('../../.env.local', import.meta.url);
const env = Object.fromEntries(readFileSync(file, 'utf8').split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
const db = createClient(env.EXPO_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
// deno-lint-ignore no-explicit-any
type Any = any;
async function all(table: string, select: string, filter: (q: Any) => Any = (q) => q): Promise<Any[]> {
  const out: Any[] = [];
  for (let from = 0; ; from += 500) {
    const { data, error } = await filter(db.from(table).select(select)).order('id', { ascending: true }).range(from, from + 499);
    if (error) throw new Error(`${table}: ${error.message}`);
    out.push(...data);
    if (data.length < 500) return out;
  }
}
const EX = 'id, name, muscle_group, target_muscle, swap_pattern, category, metric_type';
const phases = await all('coach_program_phases', 'id, training_block');
const rows = await all('routines', `id, name, created_at, program_phase_id, routine_exercises(sets, reps_min, reps_max, rest_seconds, order, target_duration_seconds, target_distance_m, exercises(${EX}))`, (q) => q.not('program_phase_id', 'is', null));
const catalog = await all('exercises', EX, (q) => q.is('created_by', null));

const plans = phases.map((ph) => ({
  pattern: weekPatternFor(ph.training_block),
  routines: rows.filter((r) => r.program_phase_id === ph.id).sort((a, b) => a.created_at.localeCompare(b.created_at)).map((r): PlanRoutine => ({
    id: r.id, name: r.name,
    slots: (r.routine_exercises ?? []).filter((x: Any) => x.exercises).sort((a: Any, b: Any) => (a.order ?? 0) - (b.order ?? 0))
      .map((x: Any) => ({ ...x, exercise: x.exercises, sets: x.sets ?? 3, reps_min: x.reps_min ?? 0, reps_max: x.reps_max ?? 0, rest_seconds: x.rest_seconds ?? 90 })),
  })),
})).filter((p) => p.routines.length >= 2 && p.routines.every((r) => r.slots.length > 0) && p.pattern);

const START = '2026-03-02'; // a Monday
const rng = (seed: number) => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const total = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0);

function run(plan: (typeof plans)[number], engine: boolean, turnout: number, seed: number) {
  const rand = rng(seed);
  const { routines } = plan;
  const trains = plan.pattern!.map((l) => l !== REST);
  const byEx = new Map<string, EngineExercise>([...catalog, ...routines.flatMap((r) => r.slots.map((s) => s.exercise))].map((e) => [e.name, e]));
  const log: LoggedSession[] = [];
  let sore = 0; let sets = 0; let added = 0;
  for (let d = 0; d < 28; d += 1) {
    const here = rand() < turnout; // drawn every day, so both picks miss the same days
    if (!trains[d % 7] || !here) continue;
    const day = addDaysISO(START, d);
    const weekStart = addDaysISO(START, Math.floor(d / 7) * 7);
    let done: LoggedSession;
    if (engine) {
      const week = planWeek({ routines, trains, sessions: log, weekStart, phaseStart: START });
      const p = planDay({ today: day, weekStart, phaseStart: START, week, routines, sessions: log, catalog });
      if (!p) continue;
      for (const c of p.changes) if (process.env.KINDS) kinds[`${turnout} ${c.kind}`] = (kinds[`${turnout} ${c.kind}`] ?? 0) + 1;
      added += p.changes.some((c) => c.kind === 'added') ? 1 : 0;
      done = { day, routine_id: p.routine_id, name: p.workout.name, exercises: p.workout.exercises.map((e) => ({ exercise: byEx.get(e.name)!, sets: Array.from({ length: e.sets }, () => ({ weight_kg: 40, reps: 8 })) })) };
    } else {
      const pick: Any = pickToday({
        routines: routines.map((r, i) => ({ id: r.id, name: r.name, created_at: `2026-03-01T0${i}:00:00`, program_phase_id: 'ph', routine_exercises: r.slots.map((s) => ({ sets: s.sets, exercises: s.exercise })) })) as Any,
        workouts: log.map((s, i) => ({ id: String(i), name: s.name, routine_id: s.routine_id, started_at: `${s.day}T18:00:00`, finished_at: `${s.day}T19:00:00`, created_at: `${s.day}T18:00:00`, workout_sets: s.exercises.flatMap((e) => e.sets.map(() => ({ completed: true, exercises: e.exercise }))) })) as Any,
        program: { id: 'pr', start_date: START, phases: [{ id: 'ph', seq: 1, start_offset_weeks: 0, duration_weeks: 4, week_pattern: plan.pattern }] } as Any,
        now: new Date(`${day}T06:00:00`),
      });
      const r = routines.find((x) => x.id === (pick.routine ?? pick.next)?.id);
      if (!r) continue;
      done = { day, routine_id: r.id, name: r.name, exercises: r.slots.map((s) => ({ exercise: s.exercise, sets: Array.from({ length: s.sets }, () => ({ weight_kg: 40, reps: 8 })) })) };
    }
    const tired = tiredMuscles(log, day);
    for (const e of done.exercises) { sets += e.sets.length; if (tired.has(exerciseMuscle(e.exercise) ?? '')) sore += e.sets.length; }
    log.push(done);
  }
  // Weeks 2 to 4, against one full week of the plan.
  const perWeek = trains.filter(Boolean).length;
  const want = new Map<string, number>();
  for (const [m, n] of sumSets(routines.map(routineSets))) want.set(m, (n * perWeek) / routines.length);
  const out = { covered: [] as number[], worst: [] as number[], skipped: [] as number[] };
  for (let w = 1; w < 4; w += 1) {
    const inWeek = log.filter((s) => s.day >= addDaysISO(START, w * 7) && s.day < addDaysISO(START, w * 7 + 7));
    if (inWeek.length === 0) continue;
    const did = sumSets(inWeek.map(sessionSets));
    const parts = [...want].filter(([, n]) => n >= 3).map(([m, n]) => Math.min(1, (did.get(m) ?? 0) / n));
    if (parts.length === 0) continue;
    out.covered.push([...want].reduce((a, [m, n]) => a + Math.min(n, did.get(m) ?? 0), 0) / total(want));
    out.worst.push(Math.min(...parts));
    out.skipped.push(parts.some((x) => x === 0) ? 1 : 0);
  }
  return { ...out, sore: sets ? sore / sets : 0, sets: log.length ? sets / log.length : 0, added: log.length ? added / log.length : 0 };
}

const kinds: Record<string, number> = {};
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const pct = (n: number) => `${Math.round(n * 100)}%`.padStart(5);
console.log(`${plans.length} real phase plans, 4 weeks each`);
console.log('people          pick   covered  worst  skipped   sore   sets  days with added work');
for (const turnout of [1, 0.75, 0.5]) {
  for (const engine of [false, true]) {
    const rs = plans.flatMap((p, i) => [1, 2, 3].map((k) => run(p, engine, turnout, i * 10 + k)));
    console.log(`train ${pct(turnout)}    ${engine ? 'new' : 'old'}    ${pct(mean(rs.flatMap((r) => r.covered)))}  ${pct(mean(rs.flatMap((r) => r.worst)))}   ${pct(mean(rs.flatMap((r) => r.skipped)))}  ${pct(mean(rs.map((r) => r.sore)))}  ${mean(rs.map((r) => r.sets)).toFixed(1)}   ${engine ? pct(mean(rs.map((r) => r.added))) : ''}`);
  }
}
if (process.env.KINDS) console.log(kinds);
