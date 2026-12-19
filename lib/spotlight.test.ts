// Run with: deno test --allow-all lib/spotlight.test.ts
//
// The spotlight intro + first-visit hints: who sees them, the lit hole, the copy.

import { assert, assertEquals } from "jsr:@std/assert@1";
import {
  accountAgeDays,
  canStart,
  countsAsSeen,
  coveredBy,
  dashboardIntroReady,
  dataLoaded,
  FOOD_EXAMPLE,
  GUIDE_RELEASE,
  isGuideExample,
  mergeSeen,
  holeFor,
  nextStep,
  onScreen,
  parseSeen,
  SPOTLIGHT_BODY_MAX,
  SPOTLIGHT_FROM_MS,
  SPOTLIGHT_TITLE_MAX,
  type SpotlightTour,
  tipControls,
  tipSide,
  toOverlay,
  toSend,
  TOURS,
} from "./spotlight.ts";

const DAY = 86_400_000;

const FROM = SPOTLIGHT_FROM_MS;
const fresh = { createdAtMs: FROM + DAY, nowMs: FROM + 2 * DAY };

Deno.test("a new account sees each tour once, one at a time", () => {
  const seen = new Set<string>();
  assert(canStart(TOURS.intro, { seen, active: null, ...fresh }));
  // intro seen, so the active tour is the only reason to say no.
  assert(!canStart(TOURS.food_box, { seen: new Set(["intro"]), active: "goal_plan", ...fresh }), "never two at once");
  assert(!canStart(TOURS.intro, { seen: new Set(["intro"]), active: null, ...fresh }), "only once");
});

Deno.test("only accounts made after the tours shipped get them, for 14 days", () => {
  const seen = new Set<string>(["intro"]);
  assert(!canStart(TOURS.intro, { seen: new Set(), active: null, createdAtMs: FROM - 1, nowMs: FROM + DAY }), "an account from before, even 1 day old");
  assert(canStart(TOURS.goal_plan, { seen, active: null, createdAtMs: FROM, nowMs: FROM + 14 * DAY }));
  assert(!canStart(TOURS.goal_plan, { seen, active: null, createdAtMs: FROM, nowMs: FROM + 14.5 * DAY }), "older than 14 days");
  assert(!canStart(TOURS.goal_plan, { seen, active: null, createdAtMs: null, nowMs: FROM }), "unknown date: wait");
});

Deno.test("the dev demo skips the date rules, never the order", () => {
  const demo = { createdAtMs: null, nowMs: 0, demo: true };
  assert(canStart(TOURS.intro, { seen: new Set(), active: null, ...demo }));
  assert(canStart(TOURS.goal_plan, { seen: new Set(), active: null, ...demo }), "a tip does not wait for the intro");
  assert(!canStart(TOURS.food_box, { seen: new Set(), active: null, ...demo }), "a follow-up still waits for its guide");
});

Deno.test("a release tour goes to accounts from before the release, for its window", () => {
  const rel: SpotlightTour = {
    id: "intro", // any id: the rules read the tour, not the id
    kind: "hint",
    release: { on: "2026-12-01", days: 30 },
    steps: [{ target: "food_box", shape: "pill", title: "New", body: "New." }],
  };
  const on = Date.parse("2026-12-01T00:00:00Z");
  const none = new Set<string>();
  assert(canStart({ ...rel, id: "workout_set" }, { seen: none, active: null, createdAtMs: on - 400 * DAY, nowMs: on + DAY }), "an old account, no intro needed");
  assert(!canStart({ ...rel, id: "workout_set" }, { seen: none, active: null, createdAtMs: on + DAY, nowMs: on + 2 * DAY }), "signed up after: it is not new to them");
  assert(!canStart({ ...rel, id: "workout_set" }, { seen: none, active: null, createdAtMs: on - DAY, nowMs: on + 31 * DAY }), "the window has closed");
  assert(!canStart({ ...rel, id: "workout_set" }, { seen: none, active: null, createdAtMs: on - 400 * DAY, nowMs: on - 1 }), "not before the release date");
  assert(canStart({ ...rel, id: "workout_set" }, { seen: none, active: null, createdAtMs: on - 400 * DAY, nowMs: on }), "from the release instant");
  assert(!canStart({ ...rel, id: "workout_set" }, { seen: new Set(["workout_set"]), active: null, createdAtMs: on - DAY, nowMs: on + DAY }), "once");
  assert(!canStart({ ...rel, id: "workout_set" }, { seen: none, active: "food_box", createdAtMs: on - DAY, nowMs: on + DAY }), "one at a time");
});

Deno.test("account age in days", () => {
  assertEquals(accountAgeDays(null, 0), null);
  assertEquals(accountAgeDays(0, 5), null);
  assertEquals(accountAgeDays(1_000, 1_000 + 3 * DAY), 3);
  assertEquals(accountAgeDays(5_000, 1_000), 0, "a clock behind the server reads as brand new");
});

Deno.test("the dashboard has one guide, in the owner's order; the old hints are one stop each", () => {
  assertEquals(TOURS.intro.kind, "intro");
  // Owner, 2026-12-20: today, log food, goal, recovery, and last the play button.
  assertEquals(TOURS.intro.steps.map((s) => s.target), ["today_card", "log_food", "goal_button", "readiness_tile", "start_button"]);
  const last = TOURS.intro.steps[4];
  assertEquals(last.title, "Want to go your own way?");
  assert(/blank/i.test(last.body) && /learn/i.test(last.body) && /suggest/i.test(last.body), "start blank; Drona learns and suggests");
  // No second guide on the dashboard, ever.
  const home = ["today_card", "log_food", "goal_button", "fuel_tile", "readiness_tile", "start_button"];
  assertEquals(Object.values(TOURS).filter((t) => t.steps.some((s) => home.includes(s.target))).map((t) => t.id), ["intro"]);
  // Its last stop says what the Blank Workout tip says: read to the end, that tip is not needed.
  assertEquals(coveredBy(TOURS.intro, "finished"), ["blank_workout"]);
  assertEquals(coveredBy(TOURS.intro, "skipped"), [], "skipped: they were not told");
  assertEquals(coveredBy(TOURS.food_log, "finished"), []);
  for (const id of ["workout_set", "goal_plan", "set_types", "food_box"] as const) {
    assertEquals(TOURS[id].kind, "hint");
    assertEquals(TOURS[id].steps.length, 1);
  }
  // Owner, 2026-11-18: every new user learns both log modes. The box itself
  // is now taught by the food guide, so this hint is the chip alone, after it.
  assertEquals(TOURS.food_box.steps.map((s) => s.target), ["log_mode"]);
  assertEquals(TOURS.food_box.after, "food_log");
});

Deno.test("the food guide is an example meal end to end: fill the box, send, check, add", () => {
  assertEquals(FOOD_EXAMPLE, "2 eggs, toast and a coffee");
  assertEquals(TOURS.food_log.steps.map((s) => s.target), ["food_box", "food_send"]);
  assertEquals(TOURS.food_log.steps[0].action, "example", "the first tip fills the box");
  assertEquals(tipControls(TOURS.food_log, 0), { progress: "1/2", showSkip: true, cta: "Try it" });
  assertEquals(tipControls(TOURS.food_log, 1), { progress: "2/2", showSkip: false, cta: "Got it" });
  // The meal card and its Add button: the first meal read after the box guide.
  assertEquals(TOURS.meal_check.steps.map((s) => s.target), ["meal_lines", "meal_add"]);
  assertEquals(TOURS.meal_check.after, "food_log");
});

Deno.test("only the guide's own example is an example: it is never saved", () => {
  assert(isGuideExample(FOOD_EXAMPLE));
  assert(isGuideExample("  2 Eggs, toast and a coffee "), "spaces and capitals do not matter");
  assert(!isGuideExample("2 eggs, toast and a coffee and a banana"), "the user changed it: a real meal");
  assert(!isGuideExample(""));
  assert(!isGuideExample(null));
});

Deno.test("workouts: blank and both swaps each have a guide on the real control", () => {
  assertEquals(TOURS.blank_workout.steps.map((s) => s.target), ["blank_workout"]);
  assertEquals(TOURS.today_swap.steps.map((s) => s.target), ["preview_swap", "preview_start"]);
  assertEquals(TOURS.workout_swap.steps.map((s) => s.target), ["live_swap"]);
  for (const id of ["blank_workout", "today_swap", "workout_swap"] as const) {
    assertEquals(TOURS[id].kind, "hint", "the lit control stays live");
  }
});

Deno.test("fuel days has its guide on the goal sheet", () => {
  assertEquals(TOURS.fuel_days.steps.map((s) => s.target), ["fuel_days_row"]);
});

const GUIDES = ["food_log", "meal_check", "blank_workout", "today_swap", "workout_swap", "fuel_days"] as const;

Deno.test("the new guides go to old accounts once (owner, 2026-11-29) and to new ones", () => {
  const on = Date.parse(`${GUIDE_RELEASE}T00:00:00Z`);
  for (const id of GUIDES) {
    const t = TOURS[id];
    assertEquals(t.release?.on, GUIDE_RELEASE, id);
    assert(t.newAccounts, `${id}: new accounts too`);
    // What must be seen first, for the cases that are about the dates.
    const prior = t.after ? [t.after] : [];
    // An old account: no intro needed, 30 days from the release.
    assert(canStart(t, { seen: new Set(prior), active: null, createdAtMs: on - 400 * DAY, nowMs: on + DAY }), `${id}: old account`);
    assert(!canStart(t, { seen: new Set(prior), active: null, createdAtMs: on - 400 * DAY, nowMs: on + 31 * DAY }), `${id}: window closed`);
    assert(!canStart(t, { seen: new Set(prior), active: null, createdAtMs: on - 400 * DAY, nowMs: on - 1 }), `${id}: not before the release`);
    assert(!canStart(t, { seen: new Set([...prior, id]), active: null, createdAtMs: on - 400 * DAY, nowMs: on + DAY }), `${id}: once`);
    // A new account: the beginner rules (first 14 days).
    const born = on + 40 * DAY;
    assert(canStart(t, { seen: new Set(["intro", ...prior]), active: null, createdAtMs: born, nowMs: born + DAY }), `${id}: new account`);
    assert(canStart(t, { seen: new Set(prior), active: null, createdAtMs: born, nowMs: born + DAY }), `${id}: does not wait for the intro`);
    assert(!canStart(t, { seen: new Set(["intro", ...prior]), active: null, createdAtMs: born, nowMs: born + 15 * DAY }), `${id}: past 14 days`);
  }
});

Deno.test("a guide with `after` waits for it on old accounts too", () => {
  const on = Date.parse(`${GUIDE_RELEASE}T00:00:00Z`);
  const old = { active: null, createdAtMs: on - 400 * DAY, nowMs: on + DAY };
  assert(!canStart(TOURS.meal_check, { seen: new Set(), ...old }), "the box guide comes first");
  assert(canStart(TOURS.meal_check, { seen: new Set(["food_log"]), ...old }));
});

Deno.test("a plain release tour still skips accounts made after it", () => {
  const plain: SpotlightTour = { ...TOURS.fuel_days, newAccounts: undefined };
  const on = Date.parse(`${GUIDE_RELEASE}T00:00:00Z`);
  assert(!canStart(plain, { seen: new Set(["intro"]), active: null, createdAtMs: on + DAY, nowMs: on + 2 * DAY }));
});

Deno.test("copy: short, curly apostrophes, no em dashes", () => {
  for (const t of Object.values(TOURS)) {
    for (const s of t.steps) {
      assert(s.title.length <= SPOTLIGHT_TITLE_MAX, `title too long: ${s.title}`);
      assert(s.body.length <= SPOTLIGHT_BODY_MAX, `body too long: ${s.body}`);
      for (const text of [s.title, s.body]) {
        assert(!text.includes("'"), `straight apostrophe: ${text}`);
        assert(!text.includes("—"), `em dash: ${text}`);
      }
    }
  }
});

Deno.test("the hole hugs the control by its shape", () => {
  const card = holeFor({ x: 20, y: 100, width: 300, height: 120 }, "card");
  assertEquals(card, { x: 12, y: 92, width: 316, height: 136, r: 22 });
  const pill = holeFor({ x: 0, y: 0, width: 80, height: 36 }, "pill");
  assertEquals(pill.r, pill.height / 2);
  const circle = holeFor({ x: 100, y: 100, width: 58, height: 58 }, "circle");
  assertEquals(circle.width, circle.height);
  assertEquals(circle.r, circle.width / 2);
  assertEquals(circle.x + circle.width / 2, 129, "centred on the control");
});

Deno.test("a control off the screen or not laid out gets no spotlight", () => {
  assert(onScreen({ x: 0, y: 0, width: 10, height: 10 }, 400, 800));
  assert(!onScreen(null, 400, 800));
  assert(!onScreen({ x: 0, y: 0, width: 0, height: 10 }, 400, 800));
  assert(!onScreen({ x: 0, y: 790, width: 10, height: 40 }, 400, 800), "below the fold");
});

Deno.test("the tip goes where there is more room", () => {
  assertEquals(tipSide({ x: 0, y: 100, width: 10, height: 100 }, 800), "below");
  assertEquals(tipSide({ x: 0, y: 650, width: 10, height: 60 }, 800), "above");
});

Deno.test("steps run in order and end", () => {
  assertEquals(nextStep(0, 3), 1);
  assertEquals(nextStep(2, 3), "done");
  assertEquals(nextStep(0, 1), "done");
});

Deno.test("the stored list reads defensively", () => {
  assertEquals([...parseSeen('["intro","food_box"]')], ["intro", "food_box"]);
  assertEquals(parseSeen("nope").size, 0);
  assertEquals(parseSeen('{"intro":1}').size, 0);
  assertEquals([...parseSeen('["intro","made_up",3]')], ["intro"]);
  assertEquals(parseSeen(null).size, 0);
});

Deno.test("a guide from the server that was cut short comes back; a real end does not", () => {
  assert(!countsAsSeen("interrupted"), "a popup took the screen");
  assert(!countsAsSeen("left"), "left without answering it: show it again next visit");
  for (const how of ["finished", "skipped", "used", "outside"] as const) {
    assert(countsAsSeen(how), how);
  }
});

Deno.test("seen once shown: a paused guide may go on to its next step, and its follow-up waits", () => {
  const seen = new Set(["food_log"]);
  const paused = new Set(["food_log"]);
  assert(canStart(TOURS.food_log, { seen, paused, active: null, ...fresh, nowMs: Date.parse(`${GUIDE_RELEASE}T00:00:00Z`) }), "still owes its send step");
  assert(!canStart(TOURS.food_log, { seen, active: null, ...fresh }), "not paused: never again");
  assert(!canStart(TOURS.food_box, { seen, paused, active: null, ...fresh }), "the follow-up waits for the send step");
  assert(canStart(TOURS.food_box, { seen, active: null, ...fresh }));
});

Deno.test("once in the life of the account: the phone sends what the account does not have", () => {
  assertEquals(toSend([], new Set(["intro", "food_log"])), ["intro", "food_log"]);
  assertEquals(toSend(["intro"], new Set(["intro", "food_log"])), ["food_log"]);
  assertEquals(toSend(["intro"], new Set()), [], "a new phone has nothing to add");
  assertEquals(toSend([], new Set(["server:a", "start_workout"])), [], "only the app's guides of today");
});

Deno.test("a tour waits for the seen list and the account date, then tries again", () => {
  assert(!dataLoaded({ seenLoaded: false, createdAtMs: 1_000, demo: false }), "seen list still loading");
  assert(!dataLoaded({ seenLoaded: true, createdAtMs: null, demo: false }), "account not loaded yet");
  assert(dataLoaded({ seenLoaded: true, createdAtMs: 1_000, demo: false }));
  assert(dataLoaded({ seenLoaded: true, createdAtMs: null, demo: true }), "the dev demo needs no date");
});

Deno.test("a tip shows on its own screen even if the dashboard intro never ran", () => {
  // A new user (2026-11-29) never got the intro: a popup, the build prompt,
  // then a minimized workout held the dashboard. Every tip waited on it, so
  // she got none. Only 2 of 23 sign-ups that week saw any spotlight.
  for (const id of ["goal_plan", "workout_set", "set_types"] as const) {
    assert(canStart(TOURS[id], { seen: new Set(), active: null, ...fresh }), id);
  }
  assert(canStart(TOURS.goal_plan, { seen: new Set(["intro"]), active: null, ...fresh }), "intro done: still fine");
  assert(!canStart(TOURS.goal_plan, { seen: new Set(), active: "intro", ...fresh }), "never over the intro itself");
  // The Quick/Precise chip waits for the food guide only, never for the intro.
  assert(!canStart(TOURS.food_box, { seen: new Set(["intro"]), active: null, ...fresh }));
  assert(canStart(TOURS.food_box, { seen: new Set(["food_log"]), active: null, ...fresh }));
});

Deno.test("the dashboard intro waits for popups and sheets, not for a minimized workout", () => {
  const clear = {
    canLog: true, todayPreparing: false, popup: false, buildPrompt: false,
    coachOpen: false, doneSheetOpen: false, workoutMinimized: false,
  };
  assert(dashboardIntroReady(clear));
  // The workout's mini bar hides the log button; the intro skips that stop
  // and still shows today's workout and the Goal button.
  assert(dashboardIntroReady({ ...clear, workoutMinimized: true }), "a minimized workout");
  assert(!dashboardIntroReady({ ...clear, popup: true }), "Drona's popup");
  assert(!dashboardIntroReady({ ...clear, buildPrompt: true }), "the build prompt");
  assert(!dashboardIntroReady({ ...clear, coachOpen: true }), "the coach sheet");
  assert(!dashboardIntroReady({ ...clear, doneSheetOpen: true }), "the done sheet");
  assert(!dashboardIntroReady({ ...clear, todayPreparing: true }), "today's card still loading");
  assert(dashboardIntroReady({ ...clear, todayPreparing: true, introUp: true }), "a refresh of today's card never closes it");
  assert(!dashboardIntroReady({ ...clear, canLog: false }), "a guest");
});

Deno.test("a control's window position is moved into the overlay's own space", () => {
  assertEquals(toOverlay({ x: 10, y: 100, width: 50, height: 20 }, { x: 0, y: 0 }), { x: 10, y: 100, width: 50, height: 20 });
  assertEquals(toOverlay({ x: 10, y: 100, width: 50, height: 20 }, { x: 0, y: 24 }), { x: 10, y: 76, width: 50, height: 20 }, "overlay starts under a status bar");
});

Deno.test("only real tour names load from storage, not inherited object keys", () => {
  assertEquals([...parseSeen('["constructor","toString","intro"]')], ["intro"]);
});

Deno.test("a save merges with what is stored, so a failed read never wipes it", () => {
  assertEquals(mergeSeen('["intro","food_box"]', new Set(["goal_plan"])).sort(), ["food_box", "goal_plan", "intro"]);
  assertEquals(mergeSeen(null, new Set(["intro"])), ["intro"]);
  assertEquals(mergeSeen("broken", new Set(["intro"])), ["intro"]);
});

Deno.test("set types does not wait for the first-set hint (a user may log before it shows)", () => {
  assertEquals(TOURS.set_types.after, undefined);
  const intro = new Set<string>(["intro"]);
  assert(canStart(TOURS.set_types, { seen: intro, active: null, ...fresh }), "first-set hint never shown: still teach set types");
  assert(canStart(TOURS.set_types, { seen: new Set(["workout_set"]), active: null, ...fresh }), "no intro needed");
});

Deno.test("every tip shows its step count; Skip on every step but the intro's last", () => {
  assertEquals(tipControls(TOURS.intro, 0), { progress: "1/5", showSkip: true, cta: "Next" });
  assertEquals(tipControls(TOURS.intro, 1), { progress: "2/5", showSkip: true, cta: "Next" });
  assertEquals(tipControls(TOURS.intro, 4), { progress: "5/5", showSkip: false, cta: "Got it" });
  // A one-step page guide: the user can still skip it.
  assertEquals(tipControls(TOURS.goal_plan, 0), { progress: "1/1", showSkip: true, cta: "Got it" });
  // A two-step page guide: 1/2 then 2/2.
  assertEquals(tipControls(TOURS.today_swap, 0), { progress: "1/2", showSkip: true, cta: "Next" });
  assertEquals(tipControls(TOURS.today_swap, 1), { progress: "2/2", showSkip: false, cta: "Got it" });
});

Deno.test("using step 1 of a two-step guide pauses it for step 2; it is not done yet", () => {
  assert(!countsAsSeen("used_step"), "the food guide still owes its send step");
  assert(countsAsSeen("used"), "using the last step finishes it");
});

Deno.test("a tour with `after` waits for that tour (kept for future follow-ups)", () => {
  const follow: SpotlightTour = { ...TOURS.goal_plan, after: "workout_set" };
  assert(!canStart(follow, { seen: new Set(["intro"]), active: null, ...fresh }));
  assert(canStart(follow, { seen: new Set(["intro", "workout_set"]), active: null, ...fresh }));
});

Deno.test("the Quick/Precise chip is never locked out by the food guide", () => {
  // The chip hint is for beginners only, and waits for the food guide. Every
  // account that may see the chip hint may also see the food guide first:
  // a beginner made after the release (beginner rules), and one made between
  // the tours' start and the release (the 30-day window covers its 14 days).
  const on = Date.parse(`${GUIDE_RELEASE}T00:00:00Z`);
  for (const createdAtMs of [on + DAY, on - DAY, on - 12 * DAY]) {
    if (createdAtMs < SPOTLIGHT_FROM_MS) continue;
    for (let d = 0; d <= 14; d++) {
      const nowMs = Math.max(createdAtMs, on) + d * DAY;
      const at = { active: null, createdAtMs, nowMs };
      if (!canStart(TOURS.food_box, { seen: new Set(["intro", "food_log"]), ...at })) continue;
      assert(canStart(TOURS.food_log, { seen: new Set(["intro"]), ...at }), `day ${d}: the food guide can still run first`);
    }
  }
});

Deno.test("the blank workout tip is about training your own way, not a missing plan", () => {
  // Owner, 2026-12-01: "No plan today?" read as a gap. The tip is for people
  // who want to go their own way: start blank or build a routine.
  const [step] = TOURS.blank_workout.steps;
  assertEquals(step.title, "Training your own way?");
  assert(!/no plan/i.test(step.title + step.body));
  assert(/routine/i.test(step.body), "names the other way: build a routine");
});
