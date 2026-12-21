// Routine cards named the user's way become the card the app reads, or go back
// to Drona with what to fix. Cases from Cindy (Upper B, Dec 21) and Eilidh
// (treadmill on four routines, Dec 20).
import { assert, assertEquals } from "jsr:@std/assert@1";
import { prepareRoutineCard, routineCardBackText, type ExerciseRow, type RoutineCardStore, type RoutineRow } from "./routineCard.ts";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ME = "user_cindy";

const CATALOG: ExerciseRow[] = [
  { id: id(1), name: "Overhead Press", created_by: null },
  { id: id(2), name: "Lat Pulldown", created_by: null },
  { id: id(3), name: "Preacher Curl", created_by: null },
  { id: id(4), name: "Ab Crunch Machine", created_by: null },
  { id: id(5), name: "Leg Press", created_by: null, metric_type: "weight_reps" },
  { id: id(6), name: "Seated Cable Row", created_by: null },
  { id: id(7), name: "Back Extension", created_by: null },
  { id: id(8), name: "Stair Machine", created_by: null, metric_type: "duration" },
  { id: id(9), name: "Treadmill Run", created_by: null, metric_type: "distance_duration" },
  { id: id(10), name: "Ab Crunch Machine", created_by: ME },
];

const slot = (ex: number, name: string, extra: Partial<RoutineRow["slots"][number]> = {}) => ({
  exercise_id: id(ex), name, sets: 3, reps_min: 8, reps_max: 12, rest_seconds: 90,
  target_duration_seconds: null, target_distance_m: null, note: null, superset_group: null, ...extra,
});

const ROUTINES: RoutineRow[] = [
  { id: id(100), name: "Upper B", slots: [slot(1, "Overhead Press"), slot(2, "Lat Pulldown", { note: "slow down" }), slot(3, "Preacher Curl")] },
  { id: id(101), name: "Upper A", slots: [slot(1, "Overhead Press"), slot(2, "Lat Pulldown")] },
  { id: id(102), name: "Monday: Full Body A", slots: [slot(5, "Leg Press"), slot(9, "Treadmill Run", { sets: 1, reps_min: 8, reps_max: 8, target_duration_seconds: 1800 })] },
];

function store(routines = ROUTINES): RoutineCardStore {
  return {
    routines: () => Promise.resolve(routines),
    exercisesByName: (names) => Promise.resolve(CATALOG.filter((e) => names.includes(e.name.toLowerCase()))),
    exercisesById: (ids) => Promise.resolve(CATALOG.filter((e) => ids.includes(e.id))),
    similar: (name) => Promise.resolve(CATALOG.filter((e) => name.toLowerCase().split(" ").some((w) => w.length > 2 && e.name.toLowerCase().includes(w))).map((e) => e.name)),
  };
}

Deno.test("Cindy: add abs to Upper B by name keeps every other exercise as it was", async () => {
  const r = await prepareRoutineCard({
    action: "edit_routine", routine: "Upper B",
    changes: [{ op: "add", exercise: "Ab Crunch Machine", sets: 3, reps_min: 12, reps_max: 15, rest_seconds: 60 }],
  }, store(), ME);
  assert(r.ok);
  assertEquals(r.input.id, id(100));
  assertEquals(r.input.routine, undefined);
  assertEquals(r.input.changes, undefined);
  const slots = r.input.slots as Record<string, unknown>[];
  assertEquals(slots.map((s) => s.exercise_id), [id(1), id(2), id(3), id(10)]); // her own Ab Crunch Machine first
  assertEquals(slots[1], { exercise_id: id(2), sets: 3, reps_min: 8, reps_max: 12, rest_seconds: 90, note: "slow down" });
  assertEquals(slots[3], { exercise_id: id(10), sets: 3, reps_min: 12, reps_max: 15, rest_seconds: 60 });
});

Deno.test("routine name is matched without case, and a name in id is read as a name", async () => {
  const r = await prepareRoutineCard({ action: "edit_routine", id: "upper b", changes: [{ op: "remove", exercise: "preacher curl" }] }, store(), ME);
  assert(r.ok);
  assertEquals(r.input.id, id(100));
  assertEquals((r.input.slots as { exercise_id: string }[]).map((s) => s.exercise_id), [id(1), id(2)]);
});

Deno.test("Eilidh: a 30 min treadmill added after a lift, place and time kept", async () => {
  const r = await prepareRoutineCard({
    action: "edit_routine", routine: "Monday",
    changes: [{ op: "add", exercise: "Stair Machine", after: "Leg Press", sets: 1, duration_seconds: 600 }],
  }, store(), ME);
  assert(r.ok);
  const slots = r.input.slots as Record<string, unknown>[];
  assertEquals(slots.map((s) => s.exercise_id), [id(5), id(8), id(9)]);
  assertEquals(slots[2].duration_seconds, 1800);
  assertEquals(slots[1], { exercise_id: id(8), sets: 1, duration_seconds: 600 });
});

Deno.test("replace keeps the old prescription and place", async () => {
  const r = await prepareRoutineCard({ action: "edit_routine", routine: "Upper B", changes: [{ op: "replace", exercise: "Lat Pulldown", with: "Seated Cable Row" }] }, store(), ME);
  assert(r.ok);
  const slots = r.input.slots as Record<string, unknown>[];
  assertEquals(slots[1], { exercise_id: id(6), sets: 3, reps_min: 8, reps_max: 12, rest_seconds: 90, note: "slow down" });
});

Deno.test("update changes only the fields it names", async () => {
  const r = await prepareRoutineCard({ action: "edit_routine", routine: "Upper B", changes: [{ op: "update", exercise: "Overhead Press", sets: 4 }] }, store(), ME);
  assert(r.ok);
  assertEquals((r.input.slots as Record<string, unknown>[])[0], { exercise_id: id(1), sets: 4, reps_min: 8, reps_max: 12, rest_seconds: 90 });
});

Deno.test("an exercise the catalog lacks goes back with close names, never to the user", async () => {
  const r = await prepareRoutineCard({ action: "edit_routine", routine: "Upper B", changes: [{ op: "add", exercise: "back machine", sets: 3 }] }, store(), ME);
  assert(!r.ok);
  const text = routineCardBackText(r.problems);
  assert(text.includes("Stair Machine") || text.includes("Ab Crunch Machine"));
  assert(text.includes("Never ask the user for an id"));
  assert(text.includes("choices block"));
});

Deno.test("an unknown routine lists theirs; two that fit say ask with choices", async () => {
  const none = await prepareRoutineCard({ action: "edit_routine", routine: "Push Day", changes: [{ op: "remove", exercise: "Leg Press" }] }, store(), ME);
  assert(!none.ok);
  assert(none.problems[0].includes("Upper A") && none.problems[0].includes("Upper B"));
  const two = await prepareRoutineCard({ action: "edit_routine", routine: "Upper", changes: [{ op: "remove", exercise: "Lat Pulldown" }] }, store(), ME);
  assert(!two.ok);
  assert(two.problems[0].includes("more than one routine"));
});

Deno.test("a full list that keeps none of the routine goes back (it would wipe it)", async () => {
  const r = await prepareRoutineCard({ action: "edit_routine", routine: "Upper B", slots: [{ exercise: "Ab Crunch Machine", sets: 3 }] }, store(), ME);
  assert(!r.ok);
  assert(r.problems.some((p) => p.includes("send changes instead")));
});

Deno.test("adding an exercise already there, or out of range values, go back", async () => {
  const dup = await prepareRoutineCard({ action: "edit_routine", routine: "Upper B", changes: [{ op: "add", exercise: "Lat Pulldown" }] }, store(), ME);
  assert(!dup.ok);
  const range = await prepareRoutineCard({ action: "edit_routine", routine: "Upper B", changes: [{ op: "update", exercise: "Overhead Press", sets: 40 }] }, store(), ME);
  assert(!range.ok);
  const order = await prepareRoutineCard({ action: "edit_routine", routine: "Upper B", changes: [{ op: "update", exercise: "Overhead Press", reps_min: 12, reps_max: 6 }] }, store(), ME);
  assert(!order.ok);
});

Deno.test("create_routine from a routine the user typed, by names", async () => {
  const r = await prepareRoutineCard({
    action: "create_routine", name: "My Upper B",
    slots: [{ exercise: "Ab Crunch Machine", sets: 3, reps_min: 12, reps_max: 15 }, { exercise: "Leg Press", sets: 3 }, { exercise: "Stair Machine", sets: 1, duration_seconds: 120 }],
  }, store(), ME);
  assert(r.ok);
  assertEquals((r.input.slots as { exercise_id: string }[]).map((s) => s.exercise_id), [id(10), id(5), id(8)]);
  assertEquals(r.input.id, undefined);
});

Deno.test("an existing full card with ids still passes untouched in meaning", async () => {
  const r = await prepareRoutineCard({ action: "edit_routine", id: id(100), slots: [{ exercise_id: id(1) }, { exercise_id: id(2) }, { exercise_id: id(3) }, { exercise_id: id(4), sets: 3 }] }, store(), ME);
  assert(r.ok);
  assertEquals((r.input.slots as unknown[]).length, 4);
});

Deno.test("header-only edits and other cards pass", async () => {
  const head = await prepareRoutineCard({ action: "edit_routine", routine: "Upper B", name: "Upper B (core)" }, store(), ME);
  assert(head.ok);
  assertEquals(head.input.id, id(100));
  assertEquals(head.input.slots, undefined);
  const other = await prepareRoutineCard({ action: "log_weight", value: 70, unit: "kg" }, store(), ME);
  assert(other.ok && !other.changed);
});

Deno.test("an exercise name matches a slot one way only: 'barbell row' never means a slot called 'Row'", async () => {
  const withRow: RoutineRow[] = [{ id: id(200), name: "Back", slots: [slot(6, "Row"), slot(2, "Lat Pulldown")] }];
  const r = await prepareRoutineCard({ action: "edit_routine", routine: "Back", changes: [{ op: "remove", exercise: "Barbell Row" }] }, store(withRow), ME);
  assert(!r.ok);
  const part = await prepareRoutineCard({ action: "edit_routine", routine: "Back", changes: [{ op: "remove", exercise: "pulldown" }] }, store(withRow), ME);
  assert(part.ok);
  assertEquals((part.input.slots as { exercise_id: string }[]).map((s) => s.exercise_id), [id(6)]);
});

Deno.test("a routine named inside longer words is found ('upper b day')", async () => {
  const r = await prepareRoutineCard({ action: "edit_routine", routine: "my upper b day", changes: [{ op: "remove", exercise: "Preacher Curl" }] }, store(), ME);
  assert(r.ok);
  assertEquals(r.input.id, id(100));
});

Deno.test("update with an empty note removes the note", async () => {
  const r = await prepareRoutineCard({ action: "edit_routine", routine: "Upper B", changes: [{ op: "update", exercise: "Lat Pulldown", note: "" }] }, store(), ME);
  assert(r.ok);
  assertEquals((r.input.slots as Record<string, unknown>[])[1], { exercise_id: id(2), sets: 3, reps_min: 8, reps_max: 12, rest_seconds: 90 });
});

Deno.test("a routine with a very short name is found only by that exact name", async () => {
  const short: RoutineRow[] = [{ id: id(300), name: "A", slots: [slot(1, "Overhead Press")] }, ...ROUTINES];
  const r = await prepareRoutineCard({ action: "edit_routine", routine: "a day with legs", changes: [{ op: "remove", exercise: "Overhead Press" }] }, store(short), ME);
  assert(!r.ok);
  const exact = await prepareRoutineCard({ action: "edit_routine", routine: "a", name: "A2" }, store(short), ME);
  assert(exact.ok);
  assertEquals(exact.input.id, id(300));
});

Deno.test("removing one half of a superset leaves the other as a plain exercise", async () => {
  const paired: RoutineRow[] = [{ id: id(400), name: "Arms", slots: [slot(3, "Preacher Curl", { superset_group: 1 }), slot(2, "Lat Pulldown", { superset_group: 1 }), slot(1, "Overhead Press")] }];
  const r = await prepareRoutineCard({ action: "edit_routine", routine: "Arms", changes: [{ op: "remove", exercise: "Lat Pulldown" }] }, store(paired), ME);
  assert(r.ok);
  assertEquals((r.input.slots as Record<string, unknown>[])[0].superset_group, undefined);
});

Deno.test("replacing a timed exercise with a lift drops the time it cannot record", async () => {
  const r = await prepareRoutineCard({ action: "edit_routine", routine: "Monday", changes: [{ op: "replace", exercise: "Treadmill Run", with: "Leg Press", reps_min: 10, reps_max: 12 }] }, store(), ME);
  assert(!r.ok); // Leg Press is already in Monday
  const fresh: RoutineRow[] = [{ id: id(500), name: "Cardio", slots: [slot(9, "Treadmill Run", { sets: 1, target_duration_seconds: 1800 })] }];
  const ok = await prepareRoutineCard({ action: "edit_routine", routine: "Cardio", changes: [{ op: "replace", exercise: "Treadmill Run", with: "Leg Press", reps_min: 10, reps_max: 12 }] }, store(fresh), ME);
  assert(ok.ok);
  assertEquals((ok.input.slots as Record<string, unknown>[])[0], { exercise_id: id(5), sets: 1, reps_min: 10, reps_max: 12, rest_seconds: 90 });
  // Asking for a time on a lift goes back.
  const bad = await prepareRoutineCard({ action: "edit_routine", routine: "Cardio", changes: [{ op: "add", exercise: "Leg Press", duration_seconds: 600 }] }, store(fresh), ME);
  assert(!bad.ok);
});

Deno.test("a saved value a card cannot carry is reported, never shortened", async () => {
  const long: RoutineRow[] = [{ id: id(600), name: "Long", slots: [slot(1, "Overhead Press", { note: "x".repeat(300) }), slot(2, "Lat Pulldown", { rest_seconds: 2400 })] }];
  const r = await prepareRoutineCard({ action: "edit_routine", routine: "Long", changes: [{ op: "add", exercise: "Preacher Curl" }] }, store(long), ME);
  assert(!r.ok);
  assertEquals(r.problems.length, 2);
  assert(r.problems.every((p) => p.includes("Routines screen")));
});

Deno.test("a whole new list replaces the routine when they asked for that (replace_all)", async () => {
  const r = await prepareRoutineCard({ action: "edit_routine", routine: "Upper B", replace_all: true, slots: [{ exercise: "Ab Crunch Machine", sets: 3 }, { exercise: "Leg Press", sets: 3 }] }, store(), ME);
  assert(r.ok);
  assertEquals(r.input.replace_all, undefined);
  assertEquals((r.input.slots as unknown[]).length, 2);
});
