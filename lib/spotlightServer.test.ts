// Run with: deno test --allow-all lib/spotlightServer.test.ts
//
// Guides we start from the server (guide_requests): a guide the app has,
// shown again, or our own words on a screen's real controls.

import { assert, assertEquals } from "jsr:@std/assert@1";
import { canStart, isBuiltIn, SPOTLIGHT_BODY_MAX, SPOTLIGHT_FROM_MS, SPOTLIGHT_TITLE_MAX, TOURS } from "./spotlight.ts";
import {
  parseServerGuide,
  pendingFor,
  blockingGuide,
  requestIdsFor,
  screenOfTour,
  SCREEN_TARGETS,
  SERVER_GUIDE_MAX_STEPS,
  type ServerGuide,
} from "./spotlightServer.ts";

const DAY = 86_400_000;

function ok(row: { id?: string; tour_id?: string | null; custom?: unknown }): ServerGuide {
  const r = parseServerGuide({ id: row.id ?? "r1", tour_id: row.tour_id ?? null, custom: row.custom ?? null });
  if ("error" in r) throw new Error(`expected a guide, got: ${r.error}`);
  return r.guide;
}
function err(row: { tour_id?: string | null; custom?: unknown }): string {
  const r = parseServerGuide({ id: "r1", tour_id: row.tour_id ?? null, custom: row.custom ?? null });
  if (!("error" in r)) throw new Error("expected an error");
  return r.error;
}

Deno.test("forced: a guide shows again for an old account that already saw it", () => {
  const old = { createdAtMs: SPOTLIGHT_FROM_MS - 400 * DAY, nowMs: SPOTLIGHT_FROM_MS + 30 * DAY };
  const seen = new Set<string>(["intro"]);
  assert(!canStart(TOURS.intro, { seen, active: null, ...old }), "without the server: seen, and too old");
  assert(canStart(TOURS.intro, { seen, active: null, ...old, forced: true }), "the server asked for it");
  assert(canStart(TOURS.food_box, { seen: new Set(), active: null, ...old, forced: true }), "a follow-up does not wait either");
  assert(!canStart(TOURS.intro, { seen, active: "goal_plan", ...old, forced: true }), "still one at a time");
  assert(canStart(TOURS.intro, { seen, active: null, createdAtMs: null, nowMs: 0, forced: true }), "no account date needed");
});

Deno.test("a built-in guide by its id", () => {
  const g = ok({ tour_id: "intro" });
  assertEquals(g, { requestId: "r1", kind: "builtin", tourId: "intro" });
  assertEquals(err({ tour_id: "made_up" }), "unknown_tour");
  // Object.prototype names are not guides.
  assertEquals(err({ tour_id: "toString" }), "unknown_tour");
});

Deno.test("a custom guide: our words on one screen's controls, tap anywhere moves on", () => {
  const g = ok({
    id: "abc",
    custom: {
      screen: "home",
      steps: [
        { target: "today_card", title: "Your workout is here", body: "Tap it, then tap Start. 30 minutes." },
        { target: "log_food", title: "Log your meals", body: "Type what you ate, like 2 roti and dal." },
      ],
    },
  });
  if (g.kind !== "custom") throw new Error("expected a custom guide");
  assertEquals(g.tourId, "server:abc");
  assertEquals(g.screen, "home");
  assertEquals(g.tour.kind, "intro", "never a hint: the screen does not know our guide, so it cannot end a hint");
  assertEquals(g.tour.steps.map((s) => s.target), ["today_card", "log_food"]);
  // No shape given: the shape the app's own guides use for that control.
  assertEquals(g.tour.steps.map((s) => s.shape), ["card", "circle"]);
  assertEquals(g.tour.steps.every((s) => !s.action), true, "no Try it on our guides");
});

Deno.test("custom: straight apostrophes become curly, a shape can be set", () => {
  const g = ok({ custom: { screen: "nutrition", steps: [{ target: "food_box", shape: "card", title: "It's easy", body: "Type what you ate." }] } });
  if (g.kind !== "custom") throw new Error("expected a custom guide");
  assertEquals(g.tour.steps[0].title, "It’s easy");
  assertEquals(g.tour.steps[0].shape, "card");
});

Deno.test("custom: refused when it could not show right", () => {
  const step = { target: "food_box", title: "Hi", body: "There." };
  assertEquals(err({ custom: null }), "empty");
  assertEquals(err({ custom: "home" }), "bad_custom");
  assertEquals(err({ custom: { screen: "profile", steps: [step] } }), "bad_screen");
  assertEquals(err({ custom: { screen: "nutrition", steps: [] } }), "no_steps");
  assertEquals(
    err({ custom: { screen: "nutrition", steps: Array(SERVER_GUIDE_MAX_STEPS + 1).fill(step) } }),
    "too_many_steps",
  );
  // A control from another screen would never be on screen here.
  assertEquals(err({ custom: { screen: "nutrition", steps: [{ ...step, target: "today_card" }] } }), "step_1_target");
  assertEquals(err({ custom: { screen: "nutrition", steps: [step, { ...step, target: "nope" }] } }), "step_2_target");
  assertEquals(err({ custom: { screen: "nutrition", steps: [{ ...step, shape: "star" }] } }), "step_1_shape");
  assertEquals(err({ custom: { screen: "nutrition", steps: [{ ...step, title: "  " }] } }), "step_1_title");
  assertEquals(err({ custom: { screen: "nutrition", steps: [{ ...step, title: "x".repeat(SPOTLIGHT_TITLE_MAX + 1) }] } }), "step_1_title");
  assertEquals(err({ custom: { screen: "nutrition", steps: [{ ...step, body: "x".repeat(SPOTLIGHT_BODY_MAX + 1) }] } }), "step_1_body");
  assertEquals(err({ custom: { screen: "nutrition", steps: [{ ...step, body: "Fast — and easy." }] } }), "step_1_body");
  assertEquals(err({ tour_id: "intro", custom: { screen: "home", steps: [step] } }), "both");
});

Deno.test("every screen's controls are real targets the app's guides light", () => {
  const known = new Set(Object.values(TOURS).flatMap((t) => t.steps.map((s) => s.target)));
  for (const [screen, targets] of Object.entries(SCREEN_TARGETS)) {
    for (const t of targets) assert(known.has(t), `${screen}: ${t}`);
  }
});

Deno.test("pendingFor: the oldest custom guide for this screen, skipping ended ones", () => {
  const a = ok({ id: "a", custom: { screen: "home", steps: [{ target: "today_card", title: "A", body: "A." }] } });
  const b = ok({ id: "b", custom: { screen: "nutrition", steps: [{ target: "food_box", title: "B", body: "B." }] } });
  const c = ok({ id: "c", custom: { screen: "home", steps: [{ target: "log_food", title: "C", body: "C." }] } });
  const built = ok({ id: "d", tour_id: "intro" });
  const list = [built, a, b, c];
  assertEquals(pendingFor(list, "home", new Set()), "server:a");
  assertEquals(pendingFor(list, "home", new Set(["server:a"])), "server:c");
  assertEquals(pendingFor(list, "nutrition", new Set()), "server:b");
  assertEquals(pendingFor(list, "workout", new Set()), null);
});

Deno.test("a guide we asked for goes first on its screen; others wait only there", () => {
  const custom = ok({ id: "a", custom: { screen: "home", steps: [{ target: "today_card", title: "A", body: "A." }] } });
  const again = ok({ id: "b", tour_id: "food_log" });
  // A normal guide on the home screen waits for ours.
  assert(blockingGuide([custom], new Set(), TOURS.fuel_readiness) != null);
  assert(blockingGuide([custom], new Set(), TOURS.start_workout) != null, "the tab bar's Start reads as home");
  // Not on another screen, and not once ours has ended.
  assertEquals(blockingGuide([custom], new Set(), TOURS.food_box), null);
  assertEquals(blockingGuide([custom], new Set(["server:a"]), TOURS.fuel_readiness), null);
  // A built-in guide we asked for holds back the others on its own screen.
  assert(blockingGuide([again], new Set(), TOURS.food_box) != null);
  assertEquals(blockingGuide([again], new Set(), TOURS.food_log), null, "never holds back itself");
  // A guide on a sheet has no screen here: it never waits.
  assertEquals(blockingGuide([custom], new Set(), TOURS.blank_workout), null);
  assertEquals(screenOfTour(TOURS.goal_plan), "goal_plan");
  assertEquals(screenOfTour(TOURS.blank_workout), null);
});

Deno.test("two requests for the same guide: answering it ends both", () => {
  const a = ok({ id: "a", tour_id: "intro" });
  const b = ok({ id: "b", tour_id: "intro" });
  const c = ok({ id: "c", tour_id: "food_log" });
  assertEquals(requestIdsFor([a, b, c], "intro"), ["a", "b"]);
  assertEquals(requestIdsFor([a, b, c], "food_log"), ["c"]);
  assertEquals(requestIdsFor([a, b, c], "goal_plan"), []);
});

Deno.test("blockingGuide names the one server guide holding a screen back", () => {
  const home = ok({ id: "a", custom: { screen: "home", steps: [{ target: "today_card", title: "A", body: "A." }] } });
  const food = ok({ id: "b", tour_id: "food_log" });
  assertEquals(blockingGuide([home, food], new Set(), TOURS.fuel_readiness), "server:a");
  assertEquals(blockingGuide([home, food], new Set(), TOURS.food_box), "food_log");
  assertEquals(blockingGuide([home, food], new Set(["server:a"]), TOURS.fuel_readiness), null, "released or ended: no hold");
});

Deno.test("copy limits count characters the way the database does (an emoji is one)", () => {
  // 27 letters + 1 emoji = 28 characters (29 UTF-16 units): fits, as in guide_steps_ok().
  const title = "x".repeat(27) + "💪";
  const g = ok({ custom: { screen: "home", steps: [{ target: "today_card", title, body: "Go." }] } });
  if (g.kind !== "custom") throw new Error("expected a custom guide");
  assertEquals(g.tour.steps[0].title, title);
});

Deno.test("a screen lists only controls drawn whenever it is up", () => {
  // The tab bar (Start) is hidden on the food screen; the set row and set
  // number appear only after Start Exercise.
  assert(!SCREEN_TARGETS.nutrition.includes("start_button"));
  assertEquals([...SCREEN_TARGETS.workout], ["live_swap"]);
});

Deno.test("the database's guide check lists the same controls per screen", async () => {
  const sql = await Deno.readTextFile(new URL("../supabase/migrations/20261130140000_guide_requests.sql", import.meta.url));
  const fromSql: Record<string, string[]> = {};
  for (const m of sql.matchAll(/when '(\w+)' then array\[([^\]]*)\]/g)) {
    fromSql[m[1]] = [...m[2].matchAll(/'(\w+)'/g)].map((x) => x[1]);
  }
  assertEquals(fromSql, Object.fromEntries(Object.entries(SCREEN_TARGETS).map(([k, v]) => [k, [...v]])));
  // And the same length limits.
  assert(sql.includes(`between 1 and ${SPOTLIGHT_TITLE_MAX}`), "title limit");
  assert(sql.includes(`between 1 and ${SPOTLIGHT_BODY_MAX}`), "body limit");
});

Deno.test("trimmed the way the database trims: spaces, no-break spaces, tabs, line breaks", () => {
  const nbsp = "\u00a0";
  assertEquals(err({ custom: { screen: "home", steps: [{ target: "today_card", title: nbsp, body: "Go." }] } }), "step_1_title");
  const g = ok({ custom: { screen: "home", steps: [{ target: "today_card", title: `${nbsp}Hi`, body: " Go.\t" }] } });
  if (g.kind !== "custom") throw new Error("expected a custom guide");
  assertEquals(g.tour.steps[0].title, "Hi");
  assertEquals(g.tour.steps[0].body, "Go.");
});

Deno.test("isBuiltIn: the app's own guides only", () => {
  assert(isBuiltIn("intro"));
  assert(!isBuiltIn("server:abc"));
  assert(!isBuiltIn("toString"), "Object.prototype names are not guides");
});
