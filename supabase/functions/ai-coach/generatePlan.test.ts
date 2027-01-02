import { assertEquals } from "jsr:@std/assert@1";
import {
  EQUIPMENT_RULE,
  MAX_NEW_NAME,
  MAX_NEW_PER_DAY,
  MAX_NEW_PER_PLAN,
  SKELETON_RETRY_BUDGET_MS,
  assemblePlan,
  groundSkeleton,
  parseSkeleton,
  runGeneratePlan,
  type TextCaller,
} from "./generatePlan.ts";

const CATALOG = ["Bench Press", "T-Bar Row", "Treadmill Run", "Plank"];

const SKELETON = [
  "PLAN | Upper Plus Mobility | Upper/Lower | 2",
  "DAY | Upper | Press and pull",
  "SLOT | Bench Press",
  "SLOT | T Bar Row",
  "NEW | Couch Stretch | Hip Flexors | Bodyweight | duration",
  "DAY | Conditioning | Easy cardio",
  "SLOT | Treadmill Run",
  "NEW | Banded Shoulder Dislocate | shoulders | other | Weight-Reps",
].join("\n");

Deno.test("a NEW line becomes a slot that carries the custom-exercise template", () => {
  const s = parseSkeleton(SKELETON)!;
  assertEquals(s.days[0].slots, ["Bench Press", "T Bar Row", "Couch Stretch"]);
  assertEquals(s.new_exercises?.["Couch Stretch"], {
    muscle_group: "Hip Flexors",
    category: "Bodyweight",
    metric_type: "duration",
  });
});

Deno.test("the template is matched loosely and held to the app's vocabulary", () => {
  const s = parseSkeleton(SKELETON)!;
  assertEquals(s.new_exercises?.["Banded Shoulder Dislocate"], {
    muscle_group: "Shoulders",
    category: "Other",
    metric_type: "weight_reps",
  });
  const bad = parseSkeleton("DAY | A | b\nNEW | Odd Thing | Elbows | Kettlebell | vibes")!;
  // Off-vocabulary values fall back to what the create form starts on, so the
  // insert can never fail the metric_type check.
  assertEquals(bad.new_exercises?.["Odd Thing"], {
    muscle_group: "Other",
    category: "Other",
    metric_type: "weight_reps",
  });
});

Deno.test("a catalog exercise under another spelling takes the catalog's name", () => {
  const s = groundSkeleton(parseSkeleton(SKELETON)!, CATALOG);
  assertEquals(s.days[0].slots[1], "T-Bar Row");
});

Deno.test("a NEW exercise that is really in the catalog is folded back to it", () => {
  const s = groundSkeleton(parseSkeleton("DAY | A | b\nNEW | plank | Core | Bodyweight | duration")!, CATALOG);
  assertEquals(s.days[0].slots, ["Plank"]);
  assertEquals(s.new_exercises, undefined);
});

Deno.test("only the invented exercise reaches the client with a template", () => {
  const s = groundSkeleton(parseSkeleton(SKELETON)!, CATALOG);
  const plan = assemblePlan(s, [null, null], "why");
  const upper = plan.workouts[0].exercises;
  assertEquals(upper.map((e) => e.new_exercise?.metric_type ?? null), [null, null, "duration"]);
});

Deno.test("the day fill is told which new exercises are held for time", async () => {
  const prompts: string[] = [];
  const usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  const call: TextCaller = ({ label, messages }) => {
    prompts.push(`${label}::${String(messages[0].content)}`);
    if (label === "skeleton") return Promise.resolve({ text: SKELETON, usage });
    if (label === "rationale") return Promise.resolve({ text: "Because.", usage });
    return Promise.resolve({ text: "EX | Couch Stretch | 2 | 45s | 60 | Squeeze the glute", usage });
  };
  const r = await runGeneratePlan("Build me a plan.", { call, catalog: CATALOG, system: [] });
  const d1 = prompts.find((p) => p.startsWith("fill:d1::"))!;
  assertEquals(d1.includes("Measured by time, not reps: Couch Stretch."), true);
  const d2 = prompts.find((p) => p.startsWith("fill:d2::"))!;
  assertEquals(d2.includes("Measured by time"), false);
  assertEquals(r.plan?.workouts[0].exercises[2].new_exercise?.muscle_group, "Hip Flexors");
});

Deno.test("a catalog name written without its punctuation still folds to the catalog", () => {
  const s = groundSkeleton(parseSkeleton("DAY | A | b\nNEW | TBar Row | Back | Barbell | weight_reps")!, CATALOG);
  assertEquals(s.days[0].slots, ["T-Bar Row"]);
  assertEquals(s.new_exercises, undefined);
});

Deno.test("a timed invention whose fill died falls back to a time, not 8-12 reps", () => {
  const s = groundSkeleton(parseSkeleton(SKELETON)!, CATALOG);
  const plan = assemblePlan(s, [null, null], "why");
  const reps = plan.workouts[0].exercises.map((e) => e.reps);
  assertEquals(reps, ["8-12", "8-12", "30s"]);
});

Deno.test("an exercise named like an object property is not mistaken for a template", () => {
  const s = parseSkeleton("DAY | A | b\nSLOT | constructor\nNEW | __proto__ | Core | Bodyweight | duration")!;
  const plan = assemblePlan(s, [null], "why");
  assertEquals(plan.workouts[0].exercises[0].new_exercise, undefined);
  assertEquals(plan.workouts[0].exercises[0].reps, "8-12");
  assertEquals(plan.workouts[0].exercises[1].new_exercise?.metric_type, "duration");
});

Deno.test("a runaway invented name is cut at a word boundary before it is saved", () => {
  const long = "Slow Controlled Half Kneeling Hip Flexor Stretch With Overhead Reach And Rotation Toward The Front Leg";
  const s = parseSkeleton(`DAY | A | b\nNEW | ${long} | Hip Flexors | Bodyweight | duration`)!;
  const name = s.days[0].slots[0];
  assertEquals(name.length <= MAX_NEW_NAME, true);
  assertEquals(long.startsWith(name), true);
  assertEquals(s.new_exercises?.[name]?.metric_type, "duration");
});

Deno.test("a carry measured by distance falls back to meters and its fill is told so", async () => {
  const skel = "DAY | A | b\nSLOT | Bench Press\nNEW | Sandbag Carry | Grip | Other | weight_distance";
  const s = groundSkeleton(parseSkeleton(skel)!, CATALOG);
  assertEquals(assemblePlan(s, [null], "why").workouts[0].exercises[1].reps, "20m");
  const prompts: string[] = [];
  const usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  const call: TextCaller = ({ label, messages }) => {
    prompts.push(`${label}::${String(messages[0].content)}`);
    if (label === "skeleton") return Promise.resolve({ text: skel, usage });
    if (label === "rationale") return Promise.resolve({ text: "Because.", usage });
    return Promise.resolve({ text: "EX | Bench Press | 3 | 5 | 120", usage });
  };
  await runGeneratePlan("Build me a plan.", { call, catalog: CATALOG, system: [] });
  const d1 = prompts.find((p) => p.startsWith("fill:d1::"))!;
  assertEquals(d1.includes("Measured by distance, not reps: Sandbag Carry."), true);
});

Deno.test("control characters never reach a saved exercise name", () => {
  const s = parseSkeleton("DAY | A | b\nNEW | Couch\u0007 Stretch\u001b | Hip Flexors | Bodyweight | duration")!;
  assertEquals(s.days[0].slots, ["Couch Stretch"]);
  const star = parseSkeleton("DAY | A | b\nNEW | Couch*Stretch | Hip Flexors | Bodyweight | duration")!;
  assertEquals(star.days[0].slots, ["CouchStretch"]);
});

Deno.test("an unknown SLOT name is cleaned like a NEW name", () => {
  const s = parseSkeleton("DAY | A | b\nSLOT | Odd*Row\u0007")!;
  assertEquals(s.days[0].slots, ["OddRow"]);
});

Deno.test("the first template for an invented name wins", () => {
  const s = parseSkeleton(
    "DAY | A | b\nNEW | Couch Stretch | Hip Flexors | Bodyweight | duration\nDAY | B | c\nNEW | Couch Stretch | Quads | Other | weight_reps",
  )!;
  assertEquals(s.new_exercises?.["Couch Stretch"]?.metric_type, "duration");
});

Deno.test("two spellings of one catalog exercise in a day leave it there once", () => {
  const s = groundSkeleton(parseSkeleton("DAY | A | b\nSLOT | T Bar Row\nSLOT | Bench Press\nSLOT | T-Bar Row")!, CATALOG);
  assertEquals(s.days[0].slots, ["T-Bar Row", "Bench Press"]);
});

Deno.test("a day keeps at most MAX_NEW_PER_DAY invented exercises", () => {
  const news = Array.from({ length: MAX_NEW_PER_DAY + 3 }, (_, i) => `NEW | Stretch ${i + 1} | Hip Flexors | Bodyweight | duration`);
  const s = groundSkeleton(parseSkeleton(["DAY | A | b", "SLOT | Bench Press", ...news, "NEW | plank | Core | Bodyweight | duration"].join("\n"))!, CATALOG);
  const day = s.days[0].slots;
  // The catalog lift and the folded "plank" stay; only real inventions count.
  assertEquals(day.includes("Bench Press"), true);
  assertEquals(day.includes("Plank"), true);
  assertEquals(day.filter((n) => n.startsWith("Stretch")).length, MAX_NEW_PER_DAY);
  // Dropped inventions leave no template behind.
  assertEquals(Object.keys(s.new_exercises ?? {}).length, MAX_NEW_PER_DAY);
});

Deno.test("a plan keeps at most MAX_NEW_PER_PLAN distinct invented exercises", () => {
  const lines: string[] = [];
  let n = 0;
  for (let d = 0; d < 6; d++) {
    lines.push(`DAY | D${d + 1} | x`, "SLOT | Bench Press");
    for (let k = 0; k < 6; k++) lines.push(`NEW | Drill ${++n} | Hip Flexors | Bodyweight | duration`);
  }
  // A repeat of an early invention on the last day must survive the cap.
  lines.push("NEW | Drill 1 | Hip Flexors | Bodyweight | duration");
  const s = groundSkeleton(parseSkeleton(lines.join("\n"))!, CATALOG);
  const names = new Set(s.days.flatMap((d) => d.slots).filter((x) => x.startsWith("Drill")));
  assertEquals(names.size, MAX_NEW_PER_PLAN);
  assertEquals(s.days[5].slots.includes("Drill 1"), true);
  assertEquals(names.has(`Drill ${MAX_NEW_PER_PLAN + 1}`), false);
  assertEquals(Object.keys(s.new_exercises ?? {}).length, MAX_NEW_PER_PLAN);
});

// Production, 2026-11: two skeleton replies hit the 2000-token cap with no
// usable text (one empty, one only the PLAN line). A tap on Generate again
// worked, so the build now does that second try itself.
function flakySkeletonCaller(skeletons: string[]) {
  const usage = { input_tokens: 10, output_tokens: 2000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  const labels: string[] = [];
  let n = 0;
  const call: TextCaller = ({ label }) => {
    labels.push(label);
    if (label.startsWith("skeleton")) {
      const text = skeletons[n++] ?? "";
      return Promise.resolve({ text, usage, stop_reason: "max_tokens", block_types: text ? ["thinking", "text"] : ["thinking"] });
    }
    if (label === "rationale") return Promise.resolve({ text: "Because.", usage });
    return Promise.resolve({ text: "EX | Bench Press | 3 | 5 | 120", usage });
  };
  return { call, labels };
}

Deno.test("an empty skeleton reply is tried once more and the plan still builds", async () => {
  const { call, labels } = flakySkeletonCaller(["", SKELETON]);
  const r = await runGeneratePlan("Build me a plan.", { call, catalog: CATALOG, system: [] });
  assertEquals(r.error, undefined);
  assertEquals(r.plan?.workouts.length, 2);
  assertEquals(labels.filter((l) => l.startsWith("skeleton")), ["skeleton", "skeleton_retry"]);
  // Both skeleton calls are counted: 2 skeletons + 2 fills + 1 rationale.
  assertEquals(r.calls, 5);
  assertEquals(r.usage.input_tokens, 50);
  assertEquals(r.stages.filter((s) => s.label.startsWith("skeleton")).map((s) => s.label), ["skeleton", "skeleton_retry"]);
});

Deno.test("a skeleton cut off after the PLAN line is tried once more", async () => {
  const { call } = flakySkeletonCaller(["PLAN | Phase 1 Volume Base Full Body | Full", SKELETON]);
  const r = await runGeneratePlan("Build me a plan.", { call, catalog: CATALOG, system: [] });
  assertEquals(r.plan?.name, "Upper Plus Mobility");
});

Deno.test("two empty skeleton replies still fail, and the error says why", async () => {
  const { call, labels } = flakySkeletonCaller(["", ""]);
  const r = await runGeneratePlan("Build me a plan.", { call, catalog: CATALOG, system: [] });
  assertEquals(r.plan, null);
  assertEquals(r.error?.startsWith("skeleton parse failed twice"), true);
  assertEquals(r.error?.includes("stop=max_tokens blocks=thinking"), true);
  assertEquals(r.error?.endsWith('"<empty>"'), true);
  // No third try, and no fills were started.
  assertEquals(labels, ["skeleton", "skeleton_retry"]);
  assertEquals(r.calls, 2);
});

Deno.test("a good skeleton is not called twice", async () => {
  const { call, labels } = flakySkeletonCaller([SKELETON]);
  const r = await runGeneratePlan("Build me a plan.", { call, catalog: CATALOG, system: [] });
  assertEquals(r.plan !== null, true);
  assertEquals(labels.filter((l) => l.startsWith("skeleton")), ["skeleton"]);
});

Deno.test("every plan call has at least 2x the most it has needed in production", async () => {
  // Max output tokens seen in coach_traces (successful builds, 60 days to
  // 2026-11-05; rationale since the 25-word prompt in #327). A guard on the
  // constants, not on behaviour: bump these by hand when a re-query of
  // spans.stages[].output_tokens finds a new max.
  const MAX_SEEN: Record<string, number> = { skeleton: 853, fill: 614, rationale: 78 };
  const caps: Record<string, number> = {};
  const usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  const call: TextCaller = ({ label, maxTokens }) => {
    caps[label.startsWith("fill:") ? "fill" : label] = maxTokens;
    if (label === "skeleton") return Promise.resolve({ text: SKELETON, usage });
    if (label === "rationale") return Promise.resolve({ text: "Because.", usage });
    return Promise.resolve({ text: "EX | Bench Press | 3 | 5 | 120", usage });
  };
  await runGeneratePlan("Build me a plan.", { call, catalog: CATALOG, system: [] });
  for (const [label, seen] of Object.entries(MAX_SEEN)) {
    assertEquals(caps[label] >= 2 * seen, true, `${label} cap ${caps[label]} < 2 x ${seen}`);
  }
});

Deno.test("a slow empty skeleton is not retried, so the client is not left waiting past its abort", async () => {
  const { call: inner, labels } = flakySkeletonCaller(["", SKELETON]);
  let clock = 0;
  // The first skeleton takes 1s longer than the retry budget.
  const call: TextCaller = (args) => {
    if (args.label === "skeleton") clock += SKELETON_RETRY_BUDGET_MS + 1000;
    return inner(args);
  };
  const r = await runGeneratePlan("Build me a plan.", { call, catalog: CATALOG, system: [], now: () => clock });
  assertEquals(r.plan, null);
  assertEquals(labels, ["skeleton"]);
  assertEquals(r.error?.includes("stop=max_tokens blocks=thinking"), true);
  assertEquals(r.error?.includes(`no retry after ${(SKELETON_RETRY_BUDGET_MS + 1000) / 1000}s`), true);
  // Worst case that still retries: budget + a 4000-token runaway (~30s) +
  // fills (~10s) + setup (~3s) must land before the client's 75s abort.
  assertEquals(SKELETON_RETRY_BUDGET_MS + 30_000 + 10_000 + 3_000 < 75_000, true);
});

Deno.test("an empty skeleton inside the budget is still retried", async () => {
  const { call: inner, labels } = flakySkeletonCaller(["", SKELETON]);
  let clock = 0;
  const call: TextCaller = (args) => {
    if (args.label === "skeleton") clock += SKELETON_RETRY_BUDGET_MS - 1000;
    return inner(args);
  };
  const r = await runGeneratePlan("Build me a plan.", { call, catalog: CATALOG, system: [], now: () => clock });
  assertEquals(r.plan !== null, true);
  assertEquals(labels.filter((l) => l.startsWith("skeleton")), ["skeleton", "skeleton_retry"]);
});

Deno.test("the skeleton is told equipment is a hard limit, and what a bare 'home' means", async () => {
  let skeleton = "";
  const usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  const call: TextCaller = ({ label, messages }) => {
    if (label === "skeleton") skeleton = String(messages[0].content);
    if (label === "skeleton") return Promise.resolve({ text: SKELETON, usage });
    if (label === "rationale") return Promise.resolve({ text: "Because.", usage });
    return Promise.resolve({ text: "EX | Bench Press | 3 | 8-12 | 90", usage });
  };
  await runGeneratePlan("Build me a plan.", { call, catalog: CATALOG, system: [] });
  assertEquals(skeleton.includes(EQUIPMENT_RULE), true);
  assertEquals(/Equipment is a hard limit/.test(EQUIPMENT_RULE), true);
  assertEquals(/home and say nothing about equipment: they have none/i.test(EQUIPMENT_RULE), true);
  // Yoga is the user's call: only when their own words name it.
  assertEquals(/Never add yoga/.test(EQUIPMENT_RULE), true);
  // A sport is the week's optional cardio, not a day of the split; nobody gets one they did not name.
  assertEquals(/belongs to the week/.test(EQUIPMENT_RULE), true);
  assertEquals(/Never add a sport they did not name/.test(EQUIPMENT_RULE), true);
});

// plan-kit-eval, 2026-12-04: a no-equipment plan invented 8 bodyweight moves,
// the cap of 8 then dropped the yoga flow the user asked for, and the plan
// shipped a "Yoga" day with nothing in it.
Deno.test("a three-day bodyweight plan keeps its inventions and the yoga day they asked for", () => {
  const lines: string[] = [];
  let n = 0;
  for (let d = 0; d < 3; d++) {
    lines.push(`DAY | Full Body ${d + 1} | x`, "SLOT | Plank");
    for (let k = 0; k < 3; k++) lines.push(`NEW | Floor Move ${++n} | Back | Bodyweight | bodyweight_reps`);
  }
  lines.push("DAY | Yoga | slow", "NEW | Slow Yoga Flow | Other | Bodyweight | duration");
  const s = groundSkeleton(parseSkeleton(lines.join("\n"))!, CATALOG);
  assertEquals(s.days[3].slots, ["Slow Yoga Flow"]);
});

Deno.test("a day the caps left with nothing is not shipped empty", () => {
  const lines: string[] = [];
  let n = 0;
  for (let d = 0; d < 4; d++) {
    lines.push(`DAY | D${d + 1} | x`);
    for (let k = 0; k < MAX_NEW_PER_DAY; k++) lines.push(`NEW | Drill ${++n} | Hip Flexors | Bodyweight | duration`);
  }
  const s = groundSkeleton(parseSkeleton(lines.join("\n"))!, CATALOG);
  assertEquals(s.days.every((d) => d.slots.length > 0), true);
  assertEquals(s.days.flatMap((d) => d.slots).length, MAX_NEW_PER_PLAN);
});

// 2026-12-12: the app already shows how to do each exercise, so the build no
// longer pays for a tip on every one of them.
Deno.test("a build asks for no tips, and one written anyway is not kept", async () => {
  const prompts: string[] = [];
  const usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  const call: TextCaller = ({ label, messages }) => {
    prompts.push(`${label}::${String(messages[0].content)}`);
    if (label === "skeleton") return Promise.resolve({ text: SKELETON, usage });
    if (label === "rationale") return Promise.resolve({ text: "Because.", usage });
    return Promise.resolve({ text: "EX | Bench Press | 4 | 5 | 180 | Top set heavy", usage });
  };
  const r = await runGeneratePlan("Build me a plan.", { call, catalog: CATALOG, system: [] });
  const fill = prompts.find((p) => p.startsWith("fill:d1::"))!;
  assertEquals(/coaching cue/i.test(fill), false);
  assertEquals(r.plan!.workouts.flatMap((w) => w.exercises).some((e) => e.note !== undefined), false);
  assertEquals(r.plan!.workouts[0].exercises[0].sets, 4);
});

Deno.test("the structure call puts the lifter's wishes before the catalog", async () => {
  const prompts: string[] = [];
  const usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  const call: TextCaller = ({ label, messages }) => {
    prompts.push(`${label}::${String(messages[0].content)}`);
    return Promise.resolve({ text: label === "skeleton" ? SKELETON : "", usage });
  };
  await runGeneratePlan("Build me a plan.", { call, catalog: CATALOG, system: [] });
  const skel = prompts.find((p) => p.startsWith("skeleton::"))!;
  assertEquals(skel.includes("What the lifter asks for comes first, the catalog second."), true);
  assertEquals(skel.includes("Prefer the catalog"), false);
});

Deno.test("a shortened list is what the model sees, and the full one still folds a NEW name back", async () => {
  let seen = "";
  const usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  const call: TextCaller = ({ label, system }) => {
    if (label === "skeleton") {
      seen = JSON.stringify(system);
      return Promise.resolve({ text: "DAY | A | b\nSLOT | Plank\nNEW | t bar row | Back | Barbell | weight_reps", usage });
    }
    return Promise.resolve({ text: "EX | Plank | 3 | 45s | 60", usage });
  };
  const r = await runGeneratePlan("Build me a plan.", { call, catalog: CATALOG, shown: ["Plank"], system: [] });
  assertEquals(seen.includes("T-Bar Row"), false);
  assertEquals(r.plan!.workouts[0].exercises.map((e) => e.name), ["Plank", "T-Bar Row"]);
  assertEquals(r.plan!.workouts[0].exercises[1].new_exercise, undefined);
});

Deno.test("a singular or plural spelling folds to the catalog's own", () => {
  const list = ["Incline Dumbbell Curls", "Bench Press", "Kettlebell Swing"];
  const s = groundSkeleton(parseSkeleton("DAY | A | b\nNEW | Incline Dumbbell Curl | Biceps | Dumbbell | weight_reps\nSLOT | Kettlebell Swings\nSLOT | Bench Press")!, list);
  assertEquals(s.days[0].slots, ["Incline Dumbbell Curls", "Kettlebell Swing", "Bench Press"]);
  assertEquals(s.new_exercises, undefined);
});

// ── What the phase or the injury note rules out ─────────────────────────────

const row = (name: string, category: string, target_muscle: string, swap_pattern: string, equipment: string[]) =>
  ({ id: name, name, category, metric_type: "weight_reps", muscle_group: target_muscle, target_muscle, swap_pattern, equipment });
const LIFTS = [
  row("Bench Press", "Barbell", "Mid Chest", "horizontal_press", ["barbell", "rack", "bench"]),
  row("Machine Bench Press", "Machine", "Mid Chest", "horizontal_press", ["machine"]),
  row("Push-up", "Bodyweight", "Mid Chest", "horizontal_press", []),
  row("Squat", "Barbell", "Quads", "squat", ["barbell", "rack"]),
  row("Leg Press", "Machine", "Quads", "squat", ["machine"]),
  row("Star Jump", "Bodyweight", "Quads", "jump", []),
  row("Seated Cable Row", "Cable", "Upper Back", "horizontal_pull", ["cable"]),
];

/** One build with a fixed skeleton: the plan, what the app was shown first, and what the fills were told. */
async function buildWith(skeleton: string, words: string[], more: { kit?: string[] | null; typed?: string } = {}) {
  const usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  let shown: string[] = [];
  let fill = "";
  const r = await runGeneratePlan("Build me a plan.", {
    call: ({ label, messages }) => {
      if (label === "fill:d1") fill = String(messages[0].content);
      return Promise.resolve({ text: label === "skeleton" ? skeleton : label === "rationale" ? "Because." : "EX | x | 4 | 6-8 | 120", usage });
    },
    catalog: LIFTS.map((l) => l.name), system: [],
    limits: { words, rows: LIFTS, kit: more.kit ?? null, typed: more.typed },
    onSkeleton: (s) => { shown = s.days[0].slots; },
  });
  return { names: r.plan!.workouts[0].exercises.map((e) => e.name), shown, fill, calls: r.calls, replaced: r.replaced };
}

Deno.test("a slot the phase rules out gets a stand-in, before anyone sees the plan", async () => {
  const got = await buildWith("DAY | Upper A | Press\nSLOT | Bench Press\nSLOT | Seated Cable Row\nSLOT | Squat",
    ["Slow and steady, no barbell pressing, back squats or heavy deadlifts."]);
  assertEquals(got.names, ["Machine Bench Press", "Seated Cable Row", "Leg Press"]);
  assertEquals(got.shown, got.names);
  assertEquals(got.fill.includes("- Machine Bench Press"), true);
  assertEquals(got.fill.includes("- Bench Press"), false);
  // No extra model call: one skeleton, one fill, one rationale.
  assertEquals(got.calls, 3);
  assertEquals(got.replaced, [
    { day: 1, from: "Bench Press", to: "Machine Bench Press", said: "barbell pressing" },
    { day: 1, from: "Squat", to: "Leg Press", said: "back squats" },
  ]);
});

Deno.test("the injury note counts too, and the stand-in is one they have the kit for", async () => {
  const got = await buildWith("DAY | A | b\nSLOT | Bench Press\nSLOT | Seated Cable Row", ["Full body, RIR 2.", "sore wrist, no barbell pressing"], { kit: [] });
  assertEquals(got.names, ["Push-up", "Seated Cable Row"]);
});

Deno.test("nothing ruled out: the plan is what the model wrote", async () => {
  const got = await buildWith("DAY | A | b\nSLOT | Bench Press\nSLOT | Squat", ["RIR 2, no grinding reps.", "sore back"]);
  assertEquals(got.names, ["Bench Press", "Squat"]);
  assertEquals(got.replaced, undefined);
});

Deno.test("a lift they typed by name in this request stays", async () => {
  const got = await buildWith("DAY | A | b\nSLOT | Bench Press\nSLOT | Squat", ["No barbell pressing or back squats."],
    { typed: "I am cleared now, please put the bench press back" });
  assertEquals(got.names, ["Bench Press", "Leg Press"]);
});

Deno.test("no stand-in: an invented jump is left out, but never the last exercise of a day", async () => {
  const jump = "NEW | Skater Jumps | Cardio | Bodyweight | duration";
  const got = await buildWith(`DAY | A | b\nSLOT | Leg Press\n${jump}`, ["no jumping"]);
  assertEquals(got.names, ["Leg Press"]);
  const only = await buildWith(`DAY | A | b\n${jump}`, ["no jumping"]);
  assertEquals(only.names, ["Skater Jumps"]);
  // It broke the limit and stayed: the trace has to show that.
  assertEquals(only.replaced, [{ day: 1, from: "Skater Jumps", to: null, said: "jumping", kept: true }]);
  // Two of them and nothing to put there: the day gets shorter, never empty.
  const both = await buildWith(`DAY | A | b\n${jump}\nNEW | Tuck Jumps | Cardio | Bodyweight | duration`, ["no jumping"]);
  assertEquals(both.names, ["Tuck Jumps"]);
  assertEquals(both.replaced, [
    { day: 1, from: "Skater Jumps", to: null, said: "jumping" },
    { day: 1, from: "Tuck Jumps", to: null, said: "jumping", kept: true },
  ]);
});
