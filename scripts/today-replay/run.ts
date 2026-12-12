/**
 * TODAY replay: for each past lifting session of real people, what would the
 * card have offered that morning from the sessions before it, and is that what
 * they then did? Compares this checkout's pick with an older one.
 *
 * Reads a local data file and writes nothing. The file holds people's training,
 * so it stays OUTSIDE the repo. Its shape is `Data` below; the read-only query
 * that makes it is in README.md beside this file.
 *
 *   git show origin/main:supabase/functions/_shared/todayPick.ts > /tmp/old/todayPick.ts   # and its imports
 *   DATA=/path/data.json OLD=/tmp/old/todayPick.ts deno run -A scripts/today-replay/run.ts
 *   PERSON=9 SHOW=1   one person, session by session
 *   FROM=2026-11-12   only sessions from that day on
 *
 * Left out: health-app cardio and other sessions with no lifting in them, the
 * second session of a day, a person's first session (nothing to go on), and
 * mornings whose pick came from a goal plan's phase (another engine's job).
 *
 * A match: the same routine, or the offer holds at least half of the exercises
 * AND at least half of the muscles they trained. `strict` also asks that they
 * did at least half of what was offered, so one huge offer cannot match all.
 */
import { exerciseMuscle } from "../../supabase/functions/_shared/muscles.ts";
import { patternLine } from "../../supabase/functions/_shared/ownPattern.ts";
import * as now from "../../supabase/functions/_shared/todayPick.ts";

type SetRow = [number | null, number | null, number | null, number | null]; // reps, kg, seconds, metres
interface Data {
  /** [person, started, finished, name, routine, source, created, [exercise, sets][]], times on the person's own clock. */
  workouts: [number, string, string, string | null, string | null, string | null, string, [number, SetRow[]][] | null][];
  /** [exercise, name, muscle_group, target_muscle, category, metric_type] */
  exercises: [number, string, string | null, string | null, string | null, string | null][];
  /** [person, routine, name, created, phase, [exercise, sets][]] */
  routines: [number, string, string | null, string, string | null, [number, number][] | null][];
  /** [person, program, start_date, status, created, updated, [phase, weeks, offset][]] */
  programs: [number, string, string, string, string, string, [string, number, number][] | null][];
}

const env = (k: string) => Deno.env.get(k) ?? "";
const data: Data = JSON.parse(await Deno.readTextFile(env("DATA")));
const old = env("OLD") ? await import(`file://${env("OLD")}`) as typeof now : null;

const EX = new Map(data.exercises.map(([id, name, muscle_group, target_muscle, category, metric_type]) =>
  [id, { name, muscle_group, target_muscle, category, metric_type }] as const));
const keyOf = (name: string | null | undefined) => (name ?? "").trim().toLowerCase();

// deno-lint-ignore no-explicit-any
type Row = any;
const workoutRow = (w: Data["workouts"][number]): Row => ({
  name: w[3], routine_id: w[4], started_at: w[1], finished_at: w[2], created_at: w[6],
  workout_sets: (w[7] ?? []).flatMap(([x, sets], i) => sets.map(([reps, weight_kg, duration_seconds, distance_m], j) => ({
    completed: true, set_type: "normal", order: i * 100 + j, reps, weight_kg, duration_seconds, distance_m, exercises: EX.get(x),
  }))),
});
const trained = (w: Row) => {
  const ex = new Set<string>(), mus = new Set<string>();
  let sets = 0;
  for (const s of w.workout_sets) {
    const m = exerciseMuscle(s.exercises);
    if (m === "cardio") continue;
    sets += 1;
    ex.add(keyOf(s.exercises?.name));
    if (m) mus.add(m);
  }
  return { ex, mus, sets };
};
/** What a pick offers: its routine, exercises and muscles. Null = nothing to start ("Build a session"). */
const offered = (p: Row) => {
  const list: Row[] = p.kind === "history" ? p.split.days[0].workout.exercises
    : p.kind === "planned" ? (p.routine.routine_exercises ?? []).map((r: Row) => r.exercises) : null;
  if (!list) return null;
  const ex = new Set<string>(), mus = new Set<string>();
  for (const e of list) {
    const m = exerciseMuscle(EX.get([...EX].find(([, v]) => v === e)?.[0] ?? -1) ?? e);
    if (m === "cardio") continue;
    ex.add(keyOf(e?.name));
    if (m) mus.add(m);
  }
  return { id: p.routine?.id ?? null, name: p.routine?.name ?? p.split?.days[0].name, ex, mus };
};
const share = (a: Set<string>, b: Set<string>) => a.size === 0 ? 0 : [...a].filter((x) => b.has(x)).length / a.size;
const grade = (o: ReturnType<typeof offered>, w: Row) => {
  if (!o) return { hit: false, strict: false, day: false };
  const did = trained(w);
  if (o.id && o.id === w.routine_id) return { hit: true, strict: true, day: true };
  const hit = share(did.ex, o.ex) >= 0.5 && share(did.mus, o.mus) >= 0.5;
  const day = share(did.mus, o.mus) >= 0.5 && share(o.mus, did.mus) >= 0.5;
  return { hit, day, strict: hit && share(o.ex, did.ex) >= 0.5 && share(o.mus, did.mus) >= 0.5 };
};

const blank = () => ({ n: 0, old: 0, oldStrict: 0, oldDay: 0, oldNone: 0, now: 0, nowStrict: 0, nowDay: 0, nowNone: 0 });
const total = blank();
const people = new Map<number, ReturnType<typeof blank>>();
let stuckOld = 0, stuckNow = 0, ms = 0;

for (const person of [...new Set(data.workouts.map((w) => w[0]))]) {
  if (env("PERSON") && Number(env("PERSON")) !== person) continue;
  const all = data.workouts.filter((w) => w[0] === person).map(workoutRow);
  const days = new Set<string>();
  const run = { old: ["", 0] as [string, number], now: ["", 0] as [string, number] };
  for (const w of all) {
    const day = w.started_at.slice(0, 10);
    if (days.has(day) || trained(w).sets < 3) continue;
    days.add(day);
    if (env("FROM") && day < env("FROM")) continue;
    const before = all.filter((x) => x.finished_at < `${day}T00:00:00`);
    if (before.every((x) => trained(x).sets < 3)) continue;
    const routines = (data.routines ?? [])
      .filter((r) => r[0] === person && r[3] < `${day}T00:00:00`)
      .map(([, id, name, created_at, program_phase_id, exs]) => ({
        id, name, created_at, program_phase_id,
        routine_exercises: (exs ?? []).map(([x, sets]) => ({ sets, exercises: EX.get(x) })),
      }))
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    const pr = (data.programs ?? []).find((p) => p[0] === person && p[4].slice(0, 10) < day && (p[3] === "active" || p[5].slice(0, 10) > day));
    const program = pr ? {
      id: pr[1], start_date: pr[2],
      phases: (pr[6] ?? []).map(([id, duration_weeks, start_offset_weeks]) => ({ id, duration_weeks, start_offset_weeks })),
    } : null;
    const at = new Date(`${day}T06:00:00`);
    const input = { routines, workouts: before, program, now: at } as Row;
    const t = performance.now();
    const pick = now.pickToday(input) as Row;
    ms += performance.now() - t;
    if (pick.fromProgram) continue;
    const was = old ? old.pickToday(input) as Row : pick;
    const a = offered(was), b = offered(pick);
    const ga = grade(a, w), gb = grade(b, w);
    if (!people.has(person)) people.set(person, blank());
    for (const t of [total, people.get(person)!]) {
      t.n += 1;
      t.old += +ga.hit; t.oldStrict += +ga.strict; t.oldDay += +ga.day; t.oldNone += +!a;
      t.now += +gb.hit; t.nowStrict += +gb.strict; t.nowDay += +gb.day; t.nowNone += +!b;
    }
    // Stuck: the same offer missed for the third session running, or more.
    for (const [side, o, g] of [["old", a, ga], ["now", b, gb]] as const) {
      const k = o ? `${o.id}|${o.name}` : "";
      run[side] = g.hit || !k ? ["", 0] : run[side][0] === k ? [k, run[side][1] + 1] : [k, 1];
      if (run[side][1] >= 3) side === "old" ? stuckOld++ : stuckNow++;
    }
    if (env("SHOW")) {
      const line = pick.why ? patternLine(pick.why) : "";
      console.log(day, at.toDateString().slice(0, 3), (w.name ?? "").slice(0, 24).padEnd(24),
        "| old", ga.hit ? "Y" : "-", (a?.name ?? "(build)").slice(0, 20).padEnd(20),
        "| new", gb.hit ? "Y" : "-", (b?.name ?? "(build)").slice(0, 20).padEnd(20), pick.kind.slice(0, 4), line);
    }
  }
}

const pct = (a: number, n: number) => `${a}/${n} ${n ? Math.round((a / n) * 100) : 0}%`.padEnd(13);
const line = (label: string, t: ReturnType<typeof blank>) => console.log(
  label.padEnd(10), pct(t.old, t.n), pct(t.now, t.n), "  strict", pct(t.oldStrict, t.n), pct(t.nowStrict, t.n), "  muscles", pct(t.oldDay, t.n), pct(t.nowDay, t.n), "  none", t.oldNone, "->", t.nowNone);
console.log("\n           old           new");
for (const [p, t] of [...people].sort((a, b) => b[1].n - a[1].n)) line(`person ${p}`, t);
line("all", total);
const list = [...people.values()].filter((t) => t.n >= 5);
const mean = (k: "old" | "now") => Math.round(100 * list.reduce((s, t) => s + t[k] / t.n, 0) / Math.max(1, list.length));
console.log(`average of people with 5+ sessions (${list.length}): ${mean("old")}% -> ${mean("now")}%`);
console.log(`same offer missed 3+ sessions running: ${stuckOld} -> ${stuckNow}   (${(ms / Math.max(1, total.n)).toFixed(2)} ms a pick)`);
