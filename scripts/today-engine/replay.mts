/**
 * The Today engine on real past days: on the morning of each session that
 * people with a phase plan logged, what did the old pick offer, what would the
 * new one have offered, and what did they do?
 *
 *   ENV_FILE=/path/.env.local npx tsx scripts/today-engine/replay.mts
 *   SHOW=8   prints that many whole days (no names, no ids)
 *   WHO=all  adds admin accounts (left out by default)
 *
 * Read only. Only sessions from before the day are given to either pick.
 *
 * Scores, per person first, then the mean over people (one person with many
 * sessions must not decide the result):
 *   match  working sets offered and done on the same muscles / the larger of the two
 *   goal   of the sets this week still needed that morning, the share the offer holds
 */
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { planDay } from '../../supabase/functions/_shared/dayPlan.ts';
import { pickToday } from '../../supabase/functions/_shared/todayPick.ts';
import { weekPatternFor, REST } from '../../supabase/functions/_shared/weekPattern.ts';
import { addDaysISO } from '../../supabase/functions/_shared/plannedDays.ts';
import { wallClock } from '../../supabase/functions/_shared/wallClock.ts';
import { daysApart, type LoggedSession, type MuscleSets, type PlanRoutine, planWeek, routineSets, sessionSets, sumSets, weekSoFar } from '../../supabase/functions/_shared/weekPlan.ts';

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
const { data: admins } = await db.from('admin_users').select('*');
const adminText = JSON.stringify(admins ?? []);
const phases = await all('coach_program_phases', 'id, program_id, user_id, seq, duration_weeks, start_offset_weeks, training_block');
const programs = await all('coach_programs', 'id, user_id, start_date, status, created_at, total_weeks');
const routinesAll = await all('routines', `id, user_id, name, created_at, program_phase_id, routine_exercises(sets, reps_min, reps_max, rest_seconds, order, note, target_duration_seconds, target_distance_m, exercises(${EX}))`);
const catalogAll = await all('exercises', `${EX}, created_by`, (q) => q.is('created_by', null));
const users = [...new Set(routinesAll.filter((r) => r.program_phase_id).map((r) => r.user_id))]
  .filter((u) => process.env.WHO === 'all' || !adminText.includes(u));

const overlap = (a: MuscleSets, b: MuscleSets) => { let n = 0; for (const [m, x] of a) n += Math.min(x, b.get(m) ?? 0); return n; };
const total = (m: MuscleSets) => [...m.values()].reduce((x, y) => x + y, 0);
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const text = (m: MuscleSets) => [...m].map(([k, n]) => `${k} ${n}`).join(', ');

const people: { old: number[]; neu: number[]; oldGoal: number[]; newGoal: number[] }[] = [];
const kinds: Record<string, number> = {};
const minutes: number[] = [];
const skipped: Record<string, number> = {};
const why = (k: string) => { skipped[k] = (skipped[k] ?? 0) + 1; };
let shown = 0;
let restOffered = 0;

for (const u of users) {
  const { data: prof } = await db.from('user_profiles').select('timezone').eq('clerk_user_id', u).maybeSingle();
  const tz = prof?.timezone ?? 'Asia/Kolkata';
  const rows = await all('workouts', `id, name, routine_id, started_at, finished_at, created_at, workout_sets(completed, set_type, weight_kg, reps, order, exercises(${EX}))`, (q) => q.eq('user_id', u).not('finished_at', 'is', null));
  if (rows.length === 0) continue;
  const sessions: (LoggedSession & { raw: Any })[] = rows.map((w) => {
    const per = new Map<string, LoggedSession['exercises'][number]>();
    for (const s of w.workout_sets ?? []) {
      if (!s.exercises || s.completed === false || s.set_type === 'warmup') continue;
      if (!per.has(s.exercises.id)) per.set(s.exercises.id, { exercise: s.exercises, sets: [] });
      per.get(s.exercises.id)!.sets.push({ weight_kg: s.weight_kg == null ? null : Number(s.weight_kg), reps: s.reps == null ? null : Number(s.reps) });
    }
    return { day: (wallClock(w.started_at, tz) ?? w.started_at).slice(0, 10), routine_id: w.routine_id, name: w.name, exercises: [...per.values()], raw: w };
  });
  const mine = routinesAll.filter((r) => r.user_id === u);
  const score = { old: [] as number[], neu: [] as number[], oldGoal: [] as number[], newGoal: [] as number[] };

  for (const day of [...new Set(sessions.map((s) => s.day))].sort()) {
    const did = sumSets(sessions.filter((s) => s.day === day).map(sessionSets));
    if (total(did) < 4) continue; // a walk, or a session that was opened and left
    // The program they were on that day: the newest one made before it whose phase has routines.
    const made = (iso: string) => (wallClock(iso, tz) ?? iso).slice(0, 10) < day;
    const prog = programs.filter((p) => p.user_id === u && made(p.created_at) && p.start_date <= day).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
    if (!prog) { why('no program yet'); continue; }
    const since = daysApart(prog.start_date, day);
    const phase = phases.find((p) => p.program_id === prog.id && since >= p.start_offset_weeks * 7 && since < (p.start_offset_weeks + p.duration_weeks) * 7);
    const own = phase ? mine.filter((r) => r.program_phase_id === phase.id && made(r.created_at)).sort((a, b) => a.created_at.localeCompare(b.created_at)) : [];
    if (!phase) { why('past the last phase'); continue; }
    if (own.length === 0) { why(mine.some((r) => r.program_phase_id === phase.id) ? 'phase routines made later' : 'phase has no routines'); continue; }

    const plan: PlanRoutine[] = own.map((r) => ({
      id: r.id, name: r.name,
      slots: (r.routine_exercises ?? []).filter((x: Any) => x.exercises).sort((a: Any, b: Any) => (a.order ?? 0) - (b.order ?? 0)).map((x: Any) => ({ ...x, exercise: x.exercises, sets: x.sets ?? 3, reps_min: x.reps_min ?? 0, reps_max: x.reps_max ?? 0, rest_seconds: x.rest_seconds ?? 90 })),
    }));
    const phaseStart = addDaysISO(prog.start_date, phase.start_offset_weeks * 7);
    const weekStart = addDaysISO(prog.start_date, Math.floor(since / 7) * 7);
    const before = sessions.filter((s) => s.day < day);
    const pattern = weekPatternFor(phase.training_block);
    const week = planWeek({ routines: plan, trains: pattern?.map((l) => l !== REST), sessions: before, weekStart, phaseStart });
    const offer = planDay({ today: day, weekStart, phaseStart, week, routines: plan, sessions: before.filter((s) => daysApart(s.day, day) <= 84), catalog: catalogAll });
    if (!offer) continue;

    const wallRow = (w: Any) => ({ ...w, started_at: wallClock(w.started_at, tz), finished_at: wallClock(w.finished_at, tz), created_at: wallClock(w.created_at, tz) });
    const oldPick = pickToday({
      routines: mine.filter((r) => made(r.created_at)).sort((a, b) => b.created_at.localeCompare(a.created_at)).map((r) => ({ ...r, created_at: wallClock(r.created_at, tz) })),
      workouts: before.map((s) => wallRow(s.raw)),
      program: { id: prog.id, start_date: prog.start_date, phases: [{ ...phase, week_pattern: pattern ?? null }] },
      now: new Date(`${day}T06:00:00`),
    });
    const oldRoutine = oldPick.kind === 'planned' ? oldPick.routine : oldPick.kind === 'rest' ? oldPick.next : null;
    if (oldPick.kind === 'rest') restOffered += 1;
    const oldSets = routineSets(plan.find((r) => r.id === oldRoutine?.id) ?? { id: '', name: '', slots: [] });
    const known = new Map([...catalogAll, ...plan.flatMap((r) => r.slots.map((s) => s.exercise)), ...before.flatMap((s) => s.exercises.map((e) => e.exercise))].map((e) => [e.name, e]));
    const newSets = routineSets({ id: '', name: '', slots: offer.workout.exercises.map((e) => ({ ...e, exercise: known.get(e.name)! })) });

    // What the week still needed that morning.
    const soFar = weekSoFar(week, plan, before, weekStart, day);
    const need: MuscleSets = new Map();
    for (const [m, n] of sumSets(week.order.map((id) => routineSets(plan.find((r) => r.id === id)!)))) need.set(m, Math.max(0, n - (soFar.sets.get(m) ?? 0)));
    const match = (o: MuscleSets) => overlap(o, did) / Math.max(total(o), total(did), 1);
    const goal = (o: MuscleSets) => overlap(o, need) / Math.max(1, total(o));
    score.old.push(match(oldSets));
    score.neu.push(match(newSets));
    score.oldGoal.push(goal(oldSets));
    score.newGoal.push(goal(newSets));
    for (const c of offer.changes) kinds[c.kind] = (kinds[c.kind] ?? 0) + 1;
    minutes.push(offer.workout.exercises.length);

    if (shown < Number(process.env.SHOW ?? 0)) {
      shown += 1;
      console.log(`\n--- person ${people.length + 1}, day ${since + 1} of the plan. Week: ${week.order.map((id) => plan.find((r) => r.id === id)!.name).join(' > ')}  done: ${soFar.done.length}, sessions: ${soFar.sessions}`);
      console.log(`old:  ${oldPick.kind === 'rest' ? 'REST, next ' : ''}${oldRoutine?.name ?? '-'} (${text(oldSets)})`);
      console.log(`new:  ${offer.workout.name} (${text(newSets)})\n      "${offer.reason}"`);
      console.log(offer.workout.exercises.map((e) => `        ${e.name}  ${e.sets} x ${e.reps_min}-${e.reps_max}${e.weight_kg ? ` at ${e.weight_kg} kg` : ''}`).join('\n'));
      console.log(`did:  ${text(did)}`);
    }
  }
  if (score.old.length > 0) people.push(score);
}

const pct = (n: number) => `${Math.round(n * 100)}%`;
console.log(`\n${people.length} people, ${people.reduce((n, p) => n + p.old.length, 0)} days with a session and a phase plan (${restOffered} where the old pick said rest)`);
console.log(`match  old ${pct(mean(people.map((p) => mean(p.old))))}  new ${pct(mean(people.map((p) => mean(p.neu))))}`);
console.log(`goal   old ${pct(mean(people.map((p) => mean(p.oldGoal))))}  new ${pct(mean(people.map((p) => mean(p.newGoal))))}`);
people.forEach((p, i) => console.log(`  person ${i + 1}: ${p.old.length} days  match ${pct(mean(p.old))} -> ${pct(mean(p.neu))}  goal ${pct(mean(p.oldGoal))} -> ${pct(mean(p.newGoal))}`));
console.log('days left out:', JSON.stringify(skipped));
console.log('changes made:', JSON.stringify(kinds), ' exercises per day:', mean(minutes).toFixed(1));
