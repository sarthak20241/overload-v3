// deno test --allow-all supabase/functions/_shared/workoutPush.test.ts
import { assert, assertEquals } from "jsr:@std/assert@1";
import { decideWorkout, type Session, weekLeft, type WorkoutFacts, workoutWords } from "./workoutPush.ts";

const TODAY = "2026-12-18"; // a Friday
const NOW = "2026-12-18T12:30:00Z";
const ago = (h: number) => new Date(Date.parse(NOW) - h * 3_600_000).toISOString();
const facts = (over: Partial<WorkoutFacts> = {}): WorkoutFacts => ({
  today: TODAY, scheduled: true, trained: ["2026-12-16", "2026-12-14"], first_trained: "2026-10-01", recent: [], now: NOW, ...over,
});

Deno.test("a planned training day, not trained yet: send", () => assertEquals(decideWorkout(facts()), "send"));

Deno.test("already trained today: nothing, also for a first session", () => {
  assertEquals(decideWorkout(facts({ trained: [TODAY] })), "trained_today");
  assertEquals(decideWorkout(facts({ trained: [TODAY], first_trained: TODAY })), "trained_today");
});

Deno.test("no plan for the day: only on a weekday they really train", () => {
  assertEquals(decideWorkout(facts({ scheduled: false })), "not_training_day");
  assertEquals(decideWorkout(facts({ scheduled: false, trained: ["2026-12-11"] })), "not_training_day");
  assertEquals(decideWorkout(facts({ scheduled: false, trained: ["2026-12-11", "2026-11-27"] })), "send");
});

Deno.test("no plan and too new for a habit: after a day's rest", () => {
  assertEquals(decideWorkout(facts({ scheduled: false, trained: ["2026-12-16"], first_trained: "2026-12-14" })), "send");
  assertEquals(decideWorkout(facts({ scheduled: false, trained: ["2026-12-17"], first_trained: "2026-12-14" })), "not_training_day");
});

Deno.test("never trained: two reminders, not on days in a row, then quiet", () => {
  const f = (recent: WorkoutFacts["recent"]) => decideWorkout(facts({ trained: [], first_trained: null, recent }));
  assertEquals(f([]), "first");
  assertEquals(f([{ sent_at: ago(24), used: false }]), "too_soon");
  assertEquals(f([{ sent_at: ago(48), used: true }]), "first");
  assertEquals(f([{ sent_at: ago(72), used: false }, { sent_at: ago(120), used: false }]), "first_done");
});

Deno.test("three unused in a row: a 30 day pause; one used keeps it going", () => {
  const unused = [24, 72, 120].map((h) => ({ sent_at: ago(h), used: false }));
  assertEquals(decideWorkout(facts({ recent: unused })), "paused");
  assertEquals(decideWorkout(facts({ recent: unused.slice(0, 2) })), "send");
  assertEquals(decideWorkout(facts({ recent: [unused[0], { ...unused[1], used: true }, unused[2]] })), "send");
  assertEquals(decideWorkout(facts({ recent: unused.map((r, i) => ({ ...r, sent_at: ago(24 * (31 + i)) })) })), "send");
});

const session = (over: Partial<Session> = {}): Session =>
  ({ session: "Pull A", exercises: 6, lift: { name: "Barbell Row", weight_kg: 60, reps: 8 }, unit: "kg", ...over });

Deno.test("words: the session, the last weight in the person's unit, no dashes, short enough", () => {
  assertEquals(workoutWords(session(), false, TODAY).title, "Today: Pull A");
  assert(workoutWords(session(), false, TODAY).body.includes("Barbell Row, 60 kg for 8 last time."));
  assert(workoutWords(session({ unit: "lbs" }), false, TODAY).body.includes("132.3 lbs for 8"));
  assertEquals(workoutWords(session({ lift: null, exercises: 1 }), true, TODAY).body, "Pull A, 1 exercise. Open it and I'll take you through it set by set.");
  for (const s of [session(), session({ lift: null }), session({ lift: null, exercises: 0 }), session({ session: "Upper body strength and conditioning, week three" })]) {
    for (const first of [true, false]) {
      for (const day of ["2026-12-18", "2026-12-19", "2026-12-20"]) {
        const w = workoutWords(s, first, day);
        assert(w.title.length <= 50 && w.body.length <= 140, JSON.stringify(w));
        assert(!/[—–]|undefined|null|NaN/.test(w.title + w.body), JSON.stringify(w));
      }
    }
  }
  // Two days in a row never read the same.
  assert(workoutWords(session(), false, "2026-12-18").body !== workoutWords(session(), false, "2026-12-19").body);
});

const SAT = "2026-12-19", SUN = "2026-12-20";
const week = (over: Partial<WorkoutFacts> = {}) =>
  facts({ today: SAT, now: `${SAT}T12:30:00Z`, scheduled: false, trained: ["2026-12-14", "2026-12-16"], week_goal: 3, week_done: 2, ...over });

Deno.test("one session left: only on Saturday or Sunday, and only exactly one", () => {
  assertEquals(weekLeft(week()), true);
  assertEquals(weekLeft(week({ today: SUN })), true);
  assertEquals(weekLeft(week({ today: TODAY })), false); // Friday
  assertEquals(weekLeft(week({ today: "2026-12-21" })), false); // Monday
  for (const [week_goal, week_done] of [[3, 1], [3, 3], [3, 4], [1, 0], [null, 2], [undefined, undefined]] as const) {
    assertEquals(weekLeft(week({ week_goal, week_done })), false, `${week_done} of ${week_goal}`);
  }
});

Deno.test("one session left: goes out on a day they do not usually train, once a weekend", () => {
  assertEquals(decideWorkout(week()), "send");
  assertEquals(decideWorkout(week({ week_done: 1 })), "not_training_day");
  const sunday = (recent: WorkoutFacts["recent"]) => decideWorkout(week({ today: SUN, now: `${SUN}T12:30:00Z`, recent }));
  assertEquals(sunday([{ sent_at: `${SAT}T12:30:00Z`, used: false }]), "not_training_day");
  assertEquals(sunday([{ sent_at: "2026-12-18T12:30:00Z", used: false }]), "send");
  // The other rules still win.
  assertEquals(decideWorkout(week({ trained: [SAT] })), "trained_today");
  const unused = [24, 72, 120].map((h) => ({ sent_at: ago(h), used: false }));
  assertEquals(decideWorkout(week({ recent: unused })), "paused");
});

Deno.test("one session left: the words name the count and today's session", () => {
  const bodies = [SAT, SUN].map((day) => workoutWords(session(), false, day, { goal: 4, done: 3 }));
  for (const w of bodies) {
    assertEquals(w.title, "One session left this week");
    assert(w.body.startsWith("3 of 4 done.") && w.body.includes("Pull A") && !/[—–]/.test(w.body), w.body);
  }
  assert(bodies[0].body !== bodies[1].body);
  assert(workoutWords(session({ session: "Upper body strength and conditioning, week three" }), false, SAT, { goal: 7, done: 6 }).body.length <= 140);
});
