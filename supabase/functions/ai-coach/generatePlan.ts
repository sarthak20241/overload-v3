/**
 * Fan-out plan generation.
 *
 * Replaces the single forced-tool call for generate_plan. Measured on
 * tools/plan-eval (18 runs per pipeline, onboarding cases, 2026-07-19):
 *
 *   baseline (1 forced tool call)   p50 29.3s   p95 39.9s   1650 out tok
 *   fanout   (skeleton + parallel)  p50 11.8s   p95 15.9s   1252 out tok
 *
 * Both passed 18/18 on the deterministic gate. Fan-out also had FEWER
 * cross-day exercise repeats than the single call (6/18 runs vs 9/18): giving
 * variant selection its own dedicated decision beats burying it 1650 tokens
 * deep in a JSON emission.
 *
 * SHAPE
 *   1. Skeleton (one call). Split, day names and themes, and the exact
 *      exercise assigned to every slot. This is the only call that sees the
 *      whole week, which is deliberate: choosing a flat press for day 1 and an
 *      incline press for day 4 is cross-day judgment. Fills never choose
 *      movements, so two days cannot collide by accident.
 *   2. Fills + rationale (N+1 calls, all in flight at once). Each fill turns
 *      one day's assigned exercises into sets/reps/rest. No cues since
 *      2026-12-12: every exercise already has its how-to in the app. Each receives the
 *      COMPLETE skeleton, because input is the cheap axis (~85% of input
 *      tokens are cache reads) and context is near-free insurance.
 *   3. Assembly (no model). Deterministic, and the skeleton wins on naming so
 *      a drifting fill cannot rename or drop an exercise.
 *
 * WHY LINES INSTEAD OF TOOL JSON
 * Two measured reasons. Tool JSON costs ~82 output tokens per exercise against
 * ~22 for a line, and latency is almost purely a function of output tokens
 * (latency_ms = 62 + 16.35 * output_tokens, R^2 = 0.971). And forced
 * tool_choice does not stream: 50% of its payload arrives at 98% of wall
 * clock, versus 63% for text. Lines are what make progressive rendering
 * possible at all.
 *
 * NEW EXERCISES
 * The catalog has no stretches or mobility drills and only basic cardio. When
 * nothing in it fits, the skeleton may write a NEW line instead of a SLOT line,
 * carrying the same template the app's custom exercise form fills: muscle
 * group, equipment, and how it is measured. The code, not the model, checks
 * each field against _shared/exerciseVocab.ts, and a NEW name that is really a
 * catalog exercise under another spelling is folded back to the catalog row so
 * its history is not split across two rows.
 *
 * Runtime-agnostic on purpose (same pattern as parseMeal.ts): all I/O is
 * injected, so tools/plan-eval can drive this exact code from Node.
 */

import {
  ALL_MUSCLE_GROUPS,
  CATEGORIES,
  METRIC_TYPE_VALUES,
  normalizeNewExercise,
  type NewExerciseDef,
} from "../_shared/exerciseVocab.ts";
import { askedFor, type Kit } from "../_shared/exerciseKit.ts";
import { breaks, rulesFrom, safeSwap } from "../_shared/ruledOut.ts";
import { isLongCardio } from "./cardioAsk.ts";
import type { CatalogRow } from "./planCatalog.ts";
import { fitWorkoutToMinutes, maxExercisesFor, restCeiling } from "./sessionTime.ts";

export interface PlanExercise {
  name: string;
  sets: number;
  reps: string;
  rest_seconds: number;
  note?: string;
  /**
   * Set only on an exercise Drona invented because the catalog had nothing
   * that fit. The client saves it as the user's own custom exercise with this
   * template instead of the bare "Other" a name-only insert gets.
   */
  new_exercise?: NewExerciseDef;
}

export interface PlanWorkout {
  name: string;
  note?: string;
  exercises: PlanExercise[];
}

/** The generate_plan tool-input shape the client already renders. Unchanged. */
export interface GeneratedPlan {
  name: string;
  split_type?: string;
  days_per_week?: number;
  rationale: string;
  workouts: PlanWorkout[];
}

export interface PlanSkeleton {
  name: string;
  split_type?: string;
  days_per_week?: number;
  days: { name: string; note?: string; slots: string[] }[];
  /** Template for each NEW slot, keyed by its exact slot name. */
  new_exercises?: Record<string, NewExerciseDef>;
}

/** One text-completion call. Injected so the eval can drive the real code. */
export type TextCaller = (args: {
  system: unknown;
  messages: { role: string; content: unknown }[];
  maxTokens: number;
  model?: string;
  label: string;
}) => Promise<TextCallResult>;

export interface TextCallResult {
  text: string;
  usage: PlanUsage;
  /**
   * Why the model stopped ("end_turn", "max_tokens", ...) and the type of
   * every content block it sent. Optional because the eval callers do not
   * have them. Only `text` blocks reach `text`, so a reply that hit the cap
   * with no text says which block types took the tokens.
   */
  stop_reason?: string;
  block_types?: string[];
}

export interface PlanUsage {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens: number;
  cache_creation_input_tokens: number;
}

export interface PlanStage {
  label: string;
  ms: number;
  output_tokens: number;
  startedAt: number;
}

export interface GeneratePlanDeps {
  call: TextCaller;
  /** Global exercise catalog names. Grounds the skeleton's slot assignment. */
  catalog: string[];
  /** The part of it the model is shown (planCatalog.ts). Default: all of it. */
  shown?: string[];
  /** Cached system blocks from buildSystemPrompt. */
  system: unknown[];
  /** Fires when the skeleton lands, so the client can render structure early. */
  onSkeleton?: (s: PlanSkeleton) => void;
  /** Fires as each day's prescriptions land. */
  onDay?: (index: number, workout: PlanWorkout) => void;
  model?: string;
  fillModel?: string;
  now?: () => number;
  /**
   * The most minutes one session may take (sessionTime.ts sessionCap). Every
   * call that picks exercises or sets is told it, and the assembled days are
   * trimmed to it in code, so a fill that ignores it cannot ship a long day.
   * Undefined or null: no limit, the plan is what the model wrote.
   */
  sessionMinutes?: number | null;
  /** They asked for cardio in their sessions (cardioAsk.ts): the trim keeps it. */
  keepCardio?: boolean;
  /** What this person must not be given. Absent: nothing is checked. */
  limits?: PlanLimits;
}

export interface PlanLimits {
  /** Every text that may say no to a lift: the request (it carries the phase's line), the injury note, the preferences. */
  words: (string | null | undefined)[];
  rows: CatalogRow[];
  kit: Kit;
  /** What they typed themselves in this request: a lift they ask for by name there stays. */
  typed?: string;
}

/** A slot that broke a limit, and what took its place (null = left out). */
export interface ReplacedSlot {
  day: number;
  from: string;
  to: string | null;
  said: string;
  /** It broke the limit and stayed: the day's only lift, with no stand-in. */
  kept?: true;
}

export interface GeneratePlanResult {
  plan: GeneratedPlan | null;
  error?: string;
  usage: PlanUsage;
  calls: number;
  stages: PlanStage[];
  /** Set when a pick broke a limit: what the check did with it. */
  replaced?: ReplacedSlot[];
}

// ── Format specs ────────────────────────────────────────────────────────────
// Kept next to their parsers so the two can never drift.

export const SKELETON_FORMAT_SPEC = `Emit ONLY this exact line format. No JSON, no markdown, no code fences, no commentary.

PLAN | <plan name> | <split type> | <days per week>
DAY | <workout name> | <one-line focus for this session>
SLOT | <exact exercise name from the catalog>
SLOT | <exact exercise name from the catalog>
NEW | <new exercise name> | <muscle group> | <equipment> | <measured by>
DAY | <next workout name> | <focus>
SLOT | ...

Rules:
- One SLOT or NEW line per exercise, in the order they should be performed, compounds first.
- SLOT carries ONLY the exercise name. No sets, no reps, no rest, no cue.
- Every SLOT name must be copied character-for-character from the catalog.
- NEW is for an exercise the catalog does not have: one the lifter asked for, or one that fits them better than anything in it (a stretch, a mobility drill, a cardio or conditioning piece, a move for their kit). Never write NEW for an exercise the catalog already has under any spelling.
- A NEW name is a plain, specific exercise name a lifter would recognise, in the lifter's own words when they named it.
- <muscle group> is one of: ${ALL_MUSCLE_GROUPS.join(", ")}.
- <equipment> is one of: ${CATEGORIES.join(", ")}.
- <measured by> is one of: ${METRIC_TYPE_VALUES.join(", ")}. A stretch, hold, or mobility drill is duration. Cardio covering ground is distance_duration; cardio on a machine set to a level is resistance_duration.
- Never use the | character inside a field value.`;

export const FILL_FORMAT_SPEC = `Emit ONLY EX lines, one per exercise, in the order given. No JSON, no markdown, no commentary, no DAY line.

EX | <exercise name exactly as given> | <sets> | <reps> | <rest seconds>

Rules:
- One EX line per assigned exercise, same order, same names. Do not add, drop, rename, or reorder exercises.
- <sets> is a plain integer 1-6. <rest seconds> is a plain integer 30-300.
- <reps> is a plain range like 6-10, or a single number like 5. For a timed
  exercise (planks, carries, holds, stretches) write seconds as a number
  followed by s, e.g. 45s. For cardio done for time write minutes followed
  by min, e.g. 20min. For a carry or sled pushed for distance write meters
  followed by m, e.g. 20m.
- Nothing after the rest. No tips, no cues: the app already shows how to do
  each exercise.
- Never use the | character inside a field value.`;

// ── Parsers ─────────────────────────────────────────────────────────────────
// Liberal by design: a dropped exercise is far worse than a slightly-off rest,
// so every field has a fallback and unparseable lines are skipped.

const cell = (s: string | undefined) => (s ?? "").trim();

/** Longest name an invented exercise may carry into the exercises table. */
export const MAX_NEW_NAME = 60;

/**
 * Most invented exercises one day may keep. Each one becomes a permanent
 * custom exercise when the plan is saved, so a rambling model, or text in the
 * user's context steering it, must not be able to fill the library. The
 * prompt asks for one or two cardio or mobility slots per session and, for a
 * person without equipment, a NEW line where the catalog has no move they can
 * do (EQUIPMENT_RULE); this is the ceiling the code holds.
 * Enough for a whole day the user asked for that the catalog does not cover
 * (kettlebell flows, calisthenics skills, Pilates): an invention past the cap
 * is dropped, and dropping what they asked for is worse than a long library.
 */
export const MAX_NEW_PER_DAY = 8;

/**
 * Most DISTINCT invented exercises one plan may keep. The per-day cap alone
 * still lets a 7-day plan create 56 library rows. Repeating an invention on
 * another day costs nothing here, since it is one row. In the CLI eval a
 * mobility plan used at most six. A no-equipment plan uses more: in
 * plan-kit-eval (2026-12-04) one invented 8 bodyweight moves, and the old cap
 * of 8 then dropped the yoga flow the user had asked for. 30 covers a four or
 * five day plan in a style the catalog does not have.
 */
export const MAX_NEW_PER_PLAN = 30;

/**
 * Slowest first skeleton that still gets a second try. See runGeneratePlan:
 * past this, a retry plus the fills would not land before the client's 75s
 * abort.
 */
export const SKELETON_RETRY_BUDGET_MS = 25_000;

/**
 * Clean an invented name before it can become a permanent custom exercise:
 * drop control characters and *, then cut a runaway name at a word boundary.
 * The * goes because PostgREST reads it as a wildcard in the app's ILIKE
 * lookup, which escapes only % and _.
 * Catalog names never get near the cap; a NEW name past it is the model
 * rambling.
 */
function capName(raw: string): string {
  const n = raw.replace(/[\u0000-\u001f\u007f*]/g, "").replace(/\s+/g, " ").trim();
  if (n.length <= MAX_NEW_NAME) return n;
  const cut = n.slice(0, MAX_NEW_NAME);
  const space = cut.lastIndexOf(" ");
  return (space > 20 ? cut.slice(0, space) : cut).trim();
}

function toInt(s: string | undefined, fallback: number, lo: number, hi: number): number {
  const n = parseInt(cell(s), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(hi, Math.max(lo, n));
}

export function parseSkeleton(raw: string): PlanSkeleton | null {
  const days: PlanSkeleton["days"] = [];
  let name = "";
  let split_type: string | undefined;
  let days_per_week: number | undefined;
  // Keyed by model-written names, so no prototype: "constructor" must not
  // read as a template, and "__proto__" must be a plain key.
  const new_exercises: Record<string, NewExerciseDef> = Object.create(null);

  for (const line of raw.split("\n")) {
    const parts = line.trim().replace(/^[`*\-\s]+/, "").split("|");
    const tag = cell(parts[0]).toUpperCase();
    if (tag === "PLAN") {
      name = cell(parts[1]) || name;
      split_type = cell(parts[2]) || undefined;
      const d = parseInt(cell(parts[3]), 10);
      if (Number.isFinite(d)) days_per_week = d;
    } else if (tag === "DAY") {
      days.push({ name: cell(parts[1]) || `Day ${days.length + 1}`, note: cell(parts[2]) || undefined, slots: [] });
    } else if (tag === "SLOT") {
      if (days.length === 0) continue;
      // Cleaned like a NEW name: a SLOT the catalog does not know is saved
      // under this name too. Safe for real catalog names (longest is 58
      // chars, none has a * or a control character).
      const n = capName(cell(parts[1]));
      if (n) days[days.length - 1].slots.push(n);
    } else if (tag === "NEW") {
      if (days.length === 0) continue;
      const n = capName(cell(parts[1]));
      if (!n) continue;
      days[days.length - 1].slots.push(n);
      // First template wins, the same rule as a catalog-name collision.
      if (!Object.hasOwn(new_exercises, n)) new_exercises[n] = normalizeNewExercise(parts[2], parts[3], parts[4]);
    }
  }

  if (days.length === 0 || days.every((d) => d.slots.length === 0)) return null;
  const out: PlanSkeleton = { name: name || "Training Plan", split_type, days_per_week, days };
  if (Object.keys(new_exercises).length > 0) out.new_exercises = new_exercises;
  return out;
}

export function parseFill(raw: string): PlanExercise[] {
  const out: PlanExercise[] = [];
  for (const line of raw.split("\n")) {
    const parts = line.trim().replace(/^[`*\-\s]+/, "").split("|");
    if (cell(parts[0]).toUpperCase() !== "EX") continue;
    const name = cell(parts[1]);
    if (!name) continue;
    out.push({
      name,
      sets: toInt(parts[2], 3, 1, 6),
      reps: cell(parts[3]) || "8-12",
      rest_seconds: toInt(parts[4], 90, 30, 300),
    });
  }
  return out;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** Own-key template lookup; never an inherited property. */
function templateOf(defs: PlanSkeleton["new_exercises"], slot: string): NewExerciseDef | undefined {
  return defs && Object.hasOwn(defs, slot) ? defs[slot] : undefined;
}

/** Loose key for catalog matching: the catalog is inconsistently punctuated. */
const catalogKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/** Looser still: also ignores spacing, so "TBar Row" finds "T-Bar Row". */
const squashedKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
/** Singular and plural are one exercise: "Incline Dumbbell Curl" finds "Incline Dumbbell Curls". */
const pluralKey = (s: string) => catalogKey(s).split(" ").map((w) => w.length > 3 ? w.replace(/([^s])s$/, "$1") : w).join("");

/**
 * Hold the skeleton to the catalog. Any slot, SLOT or NEW, whose name is a
 * catalog exercise under a different spelling ("T Bar Row" for "T-Bar Row")
 * takes the catalog's spelling and loses any NEW template. Saving the model's
 * spelling instead creates a near-duplicate row whose history is split from
 * the real one. Mutates and returns the skeleton.
 */
export function groundSkeleton(skeleton: PlanSkeleton, catalog: string[]): PlanSkeleton {
  const byKey = new Map(catalog.map((c) => [catalogKey(c), c]));
  // First catalog row wins a squashed-key collision, matching the earlier
  // passes' preference for the catalog's own spelling.
  const bySquashed = new Map<string, string>();
  for (const c of catalog) if (!bySquashed.has(squashedKey(c))) bySquashed.set(squashedKey(c), c);
  const byPlural = new Map<string, string>();
  for (const c of catalog) if (!byPlural.has(pluralKey(c))) byPlural.set(pluralKey(c), c);
  const defs = skeleton.new_exercises ?? {};
  for (const day of skeleton.days) {
    day.slots = day.slots.map((slot) => {
      const hit = byKey.get(catalogKey(slot)) ?? bySquashed.get(squashedKey(slot)) ?? byPlural.get(pluralKey(slot));
      if (!hit) return slot;
      // Templates are keyed by name, not by day, so one delete covers every
      // day that used this name; a later day finding it gone is a no-op.
      delete defs[slot];
      return hit;
    });
    // Folding can turn two spellings of one exercise ("T Bar Row" and
    // "T-Bar Row") into the same slot twice in a day. Keep the first.
    day.slots = day.slots.filter((slot, i) => day.slots.indexOf(slot) === i);
    // Counted AFTER folding, so a NEW line that was really a catalog row does
    // not use up the day's allowance. Extra inventions are dropped whole.
    let invented = 0;
    day.slots = day.slots.filter((slot) => !Object.hasOwn(defs, slot) || ++invented <= MAX_NEW_PER_DAY);
  }
  // Plan-wide ceiling on distinct inventions, in plan order: the first
  // MAX_NEW_PER_PLAN names keep every day they appear on, later names are dropped everywhere.
  const allowed = new Set<string>();
  for (const day of skeleton.days) {
    day.slots = day.slots.filter((slot) => {
      if (!Object.hasOwn(defs, slot) || allowed.has(slot)) return true;
      if (allowed.size >= MAX_NEW_PER_PLAN) return false;
      allowed.add(slot);
      return true;
    });
  }
  // A template whose every slot was dropped would otherwise linger unused.
  const kept = new Set(skeleton.days.flatMap((d) => d.slots));
  for (const name of Object.keys(defs)) if (!kept.has(name)) delete defs[name];
  if (skeleton.new_exercises && Object.keys(defs).length === 0) delete skeleton.new_exercises;
  // A day the caps emptied would ship as a workout with nothing in it.
  if (skeleton.days.some((d) => d.slots.length > 0)) skeleton.days = skeleton.days.filter((d) => d.slots.length > 0);
  return skeleton;
}

/**
 * Hold the skeleton to what the phase and the injury note rule out
 * (_shared/ruledOut.ts). The prompt says it too, and the model mostly listens;
 * this is the part that does not depend on it. A slot that breaks a limit gets
 * the closest exercise that does not, with no model call, so a build takes no
 * longer. With none to be had it is left out, unless the day would be empty.
 * Mutates the skeleton and returns what changed.
 */
export function holdToLimits(skeleton: PlanSkeleton, limits: PlanLimits): ReplacedSlot[] {
  const rules = rulesFrom(limits.words);
  const out: ReplacedSlot[] = [];
  if (rules.length === 0) return out;
  const rows = limits.rows.map((r) => ({ ...r, id: r.id ?? r.name }));
  const byName = new Map(rows.map((r) => [r.name, r]));
  skeleton.days.forEach((day, d) => {
    for (const slot of [...day.slots]) {
      const def = templateOf(skeleton.new_exercises, slot);
      const ex = byName.get(slot) ?? { id: slot, name: slot, muscle_group: def?.muscle_group ?? null, category: def?.category ?? null, metric_type: def?.metric_type ?? null };
      const said = breaks(ex, rules);
      if (!said || askedFor(slot, limits.typed ?? "")) continue;
      // Not one the week holds already, when there is a choice.
      const week = new Set(skeleton.days.flatMap((x) => x.slots));
      const to = (safeSwap(ex, rows, rules, week, limits.kit) ?? safeSwap(ex, rows, rules, new Set(day.slots), limits.kit))?.name ?? null;
      // The last one stays, whichever it is: a day with nothing in it is worse, and
      // the trace says it broke a limit (kept). Rare: the catalog nearly always has a stand-in.
      if (!to && day.slots.length === 1) { out.push({ day: d + 1, from: slot, to, said, kept: true }); continue; }
      day.slots = to ? day.slots.map((s) => (s === slot ? to : s)) : day.slots.filter((s) => s !== slot);
      out.push({ day: d + 1, from: slot, to, said });
    }
  });
  const kept = new Set(skeleton.days.flatMap((d) => d.slots));
  const defs = skeleton.new_exercises;
  for (const name of Object.keys(defs ?? {})) if (!kept.has(name)) delete defs![name];
  return out;
}

/**
 * Stitch skeleton + fills + rationale. The skeleton is the source of truth for
 * structure and naming: a fill that renamed or dropped an exercise is
 * corrected back here rather than silently changing the plan.
 */
export function assemblePlan(
  skeleton: PlanSkeleton,
  fills: (PlanExercise[] | null)[],
  rationale: string,
): GeneratedPlan {
  return {
    name: skeleton.name,
    split_type: skeleton.split_type,
    days_per_week: skeleton.days_per_week,
    rationale: rationale.trim(),
    workouts: skeleton.days.map((day, i) => buildWorkout(day, fills[i], skeleton.new_exercises)),
  };
}

export function buildWorkout(
  day: PlanSkeleton["days"][number],
  filled: PlanExercise[] | null,
  newExercises?: Record<string, NewExerciseDef>,
): PlanWorkout {
  const list = filled ?? [];
  const byName = new Map(list.map((e) => [norm(e.name), e]));
  // A dead or short fill falls back to 3 x 8-12. For an exercise held for
  // time that is a rep target on something nobody counts in reps, so a timed
  // invention falls back to a time instead.
  const fallbackReps = (def: NewExerciseDef | undefined) =>
    def?.metric_type === "duration" || def?.metric_type === "duration_weight" ? "30s"
    : def?.metric_type === "distance_duration" || def?.metric_type === "resistance_duration" ? "10min"
    : def?.metric_type === "weight_distance" ? "20m"
    : "8-12";
  return {
    name: day.name,
    note: day.note,
    exercises: day.slots.map((slot, j) => {
      // Positional fallback covers a fill that kept order but drifted on name.
      const hit = byName.get(norm(slot)) ?? list[j];
      const ex: PlanExercise = {
        name: slot,
        sets: hit?.sets ?? 3,
        reps: hit?.reps ?? fallbackReps(templateOf(newExercises, slot)),
        rest_seconds: hit?.rest_seconds ?? 90,
      };
      const def = templateOf(newExercises, slot);
      if (def) ex.new_exercise = def;
      return ex;
    }),
  };
}

// ── Prompt assembly ─────────────────────────────────────────────────────────

/**
 * Strip directives that contradict the line format.
 *
 * Not cosmetic. Leaving "emit generate_plan directly" in the intake produced a
 * 3/18 skeleton failure rate where the model ignored the format spec and wrote
 * `generate_plan({"plan_name":...` as literal text. Intermittent enough that
 * it reproduced 0/3 in isolation.
 */
export function stripToolDirectives(msg: string): string {
  return msg
    .replace(/\n?This is a fresh account[^\n]*/g, "")
    .replace(/\n?Before calling generate_plan[^\n]*/g, "")
    .replace(/\s*Before calling generate_plan[^.]*\./g, "")
    .replace(
      /- Exercise names MUST be copied character-for-character from this catalog, nothing else: [^\n]*/,
      "- Use the spelling of the <exercise_catalog> in the system prompt for every exercise it has.",
    );
}

const stripRationaleDirective = (msg: string) =>
  msg.replace(/\n- The rationale should read like[^\n]*/g, "");

const VARIANT_RULE =
  `Design the STRUCTURE only. Assign the specific exercise for every slot yourself: across days that train the same muscle, deliberately pick complementary variants (for example a flat press on one day and an incline press on another, a squat pattern on one day and a hinge pattern on another). Do not repeat the same exercise on two different days unless the program genuinely calls for it.

Not every slot has to be a lift. When the lifter's goals, preferences, or limitations call for it (fat loss or endurance, a stiff or tight area, a mobility or flexibility goal, a request for cardio), add cardio, conditioning, mobility, or stretching slots: usually a short warm-up drill at the start of a session or a finisher or cool-down at the end. Keep it to one or two such slots per session, so the session still fits its length. When nothing calls for it, keep the plan to lifting.`;

/**
 * The lifter's wishes against our list. The old rule said "Prefer the catalog"
 * and nothing else, so an exercise they named that the catalog lacks could come
 * back as the nearest one it has.
 */
export const WISHES_RULE =
  `What the lifter asks for comes first, the catalog second. Read their training preferences, their notes and this request for anything they name: an exercise, a style (kettlebells, calisthenics, Olympic lifts, Pilates), a piece of kit, a skill, something they dislike. Every exercise or style they name is in the plan (a sport they play or cardio they do elsewhere has its own rule below), as a SLOT when the catalog has that exercise and as a NEW line when it does not. Never put the nearest catalog exercise in its place, and never leave it out because the catalog lacks it. What they dislike stays out. Only an injury they told you about, or kit they do not have, comes before their wish; then use the closest thing that is safe and possible for them.`;

/**
 * What the lifter can train with, and what the plan is for. Before this rule a
 * profile that said only "Home" got dumbbell plans, and sometimes cables and
 * machines (25 sign-ups read on 2026-12-04). The app now asks the equipment
 * outright at sign-up (lib/trainingPlace.ts) and writes the answer as the first
 * sentence of the training preferences; older accounts have only their own
 * words, so the rule also says what a bare "home" means.
 */
export const EQUIPMENT_RULE =
  `Equipment is a hard limit, not a preference. Before you assign anything, settle what the lifter has, from their training preferences and this request:
- user_context.equipment, when present, is their saved list: that, what this request adds, and bodyweight, nothing else. "gym" is everything, [] is nothing. The lines below are for when it is absent.
- They say home and say nothing about equipment: they have none. Bodyweight only.
- No equipment, or bodyweight only: exercises done with the body alone on the floor, a wall, a chair or a step. No dumbbells, bands, barbells, benches, machines or cables, and nothing that hangs from a bar or straps: no pull-ups, chin-ups, inverted or bodyweight rows, or hanging work. Train the back lying face down on the floor instead.
- Weights at home, without saying which: dumbbells and bodyweight. No barbells, machines, cables or bands, and nothing that hangs from a bar.
- Equipment they list by name: that equipment and bodyweight, nothing else.
- A gym, or nothing said about place or equipment: everything is available.
Then hold every SLOT and NEW line to it. A catalog exercise whose name carries equipment they lack is out, even when it could be done without it (with no equipment, a catalog split squat named for dumbbells is out), and so is a lift that only means something under a load they do not have. Use the catalog's bodyweight or dumbbell version when it has one; when it has none, write a NEW line (a bodyweight split squat, a floor press) rather than break the limit. A note from the program that asks for equipment they lack gives way to this.

When their preferences name activities of their own, sort each one by itself, also when they come in one list:
- Yoga, Pilates or stretching they named: write it in this plan. One timed slot (a 10 to 20 minute yoga flow) at the end of one session, or as often as they ask, or its own day when they ask for a day of it; not move by move. The program's split and note do not remove it, even when they say nothing about it. Never add yoga when their own words do not name it.
- A sport or cardio they do outside these sessions (swimming, a ball or racket game, climbing, cycling, running, walking): leave it out of this plan. It belongs to the week: it is their optional cardio on any day they like, and the program already offers it. Do not write a SLOT or NEW line for it and do not give it a day, unless they ask for it inside a session or on a day of its own. Before or after their lifting is inside the session ("strength, then 30 min on the treadmill", "cardio at the end of every session"): write it as its own line on every day they ask for, in the order they ask, with the time they gave. Never add a sport they did not name.

When fat loss is the lifter's only goal, with no muscle or strength goal beside it, the sessions exist to keep muscle while the diet does the work: a few basic movements that cover the whole body, nothing that takes skill to learn. Do not plan it like a bodybuilding program.`;

/**
 * Read last, right before the model writes. The preferences sit far up in the
 * profile, and in plan-kit-eval (2026-12-19) a yoga named in one list with four
 * sports was left out in two builds of three without this line. It repeats
 * WISHES_RULE and EQUIPMENT_RULE on purpose: change it with them.
 */
const LAST_LOOK =
  `Before you write, read their training preferences once more. Every exercise, style and floor practice (yoga, Pilates, stretching) they name has a line in this plan; every sport or outside cardio they name has none, unless they asked for it in a session.`;

/**
 * The fill never sees the catalog or the NEW template, so without this it has
 * no way to know a new stretch is held for time, and writes 3 x 8-12 for it.
 */
function measureHint(slots: string[], defs: PlanSkeleton["new_exercises"]): string {
  const timed = slots.filter((s) => {
    const m = templateOf(defs, s)?.metric_type;
    return m === "duration" || m === "duration_weight" || m === "distance_duration" || m === "resistance_duration";
  });
  const far = slots.filter((s) => templateOf(defs, s)?.metric_type === "weight_distance");
  return [
    timed.length ? `Measured by time, not reps: ${timed.join(", ")}.` : "",
    far.length ? `Measured by distance, not reps: ${far.join(", ")}.` : "",
  ].filter(Boolean).join("\n");
}

function skeletonText(s: PlanSkeleton): string {
  return s.days
    .map((d, i) => `D${i + 1} ${d.name}${d.note ? ` :: ${d.note}` : ""}\n${d.slots.map((x) => `  - ${x}`).join("\n")}`)
    .join("\n");
}

// ── Orchestration ───────────────────────────────────────────────────────────

export async function runGeneratePlan(
  userMessage: string,
  deps: GeneratePlanDeps,
): Promise<GeneratePlanResult> {
  const now = deps.now ?? (() => Date.now());
  const t0 = now();
  const stages: PlanStage[] = [];
  const usage: PlanUsage = {
    input_tokens: 0, output_tokens: 0,
    cache_read_input_tokens: 0, cache_creation_input_tokens: 0,
  };
  let calls = 0;

  const add = (u: PlanUsage) => {
    usage.input_tokens += u.input_tokens;
    usage.output_tokens += u.output_tokens;
    usage.cache_read_input_tokens += u.cache_read_input_tokens;
    usage.cache_creation_input_tokens += u.cache_creation_input_tokens;
  };

  // Catalog rides in a CACHED system block, not the user turn. Measured: cuts
  // uncached input from ~7175 to ~758 tokens and the TTFT cost of carrying the
  // full 787-name catalog from ~740ms to ~220ms. The block is shared by every
  // parallel fill, so each one gets it as a cache read.
  const system = [
    ...deps.system,
    {
      type: "text",
      text: `<exercise_catalog>\n${(deps.shown ?? deps.catalog).join("; ")}\n</exercise_catalog>`,
      cache_control: { type: "ephemeral" },
    },
  ];

  const intake = stripToolDirectives(userMessage);
  const cap = deps.sessionMinutes && deps.sessionMinutes > 0 ? deps.sessionMinutes : null;
  // One rule, said to the skeleton and to every fill. The code trim after
  // the fills is the guarantee; this is so the model plans the short session
  // itself and the trim has little to do.
  const timeRule = cap
    ? `Time limit: every session must fit in ${cap} minutes, sets and rest included. The lifter asked for this, so it is a hard limit, not a preference.`
    : "";

  // ── Stage 1: skeleton ─────────────────────────────────────────────────────
  const skelTime = cap
    ? `\n\n${timeRule} That leaves room for about ${maxExercisesFor(cap)} exercises a session at most; assign no more.`
    : "";
  const skelPrompt = `${stripRationaleDirective(intake)}${skelTime}\n\n${VARIANT_RULE}\n\n${WISHES_RULE}\n\n${EQUIPMENT_RULE}\n\n${SKELETON_FORMAT_SPEC}\n\n${LAST_LOOK}`;
  const runSkeleton = async (label: "skeleton" | "skeleton_retry") => {
    const started = now();
    const r = await deps.call({
      system,
      messages: [{ role: "user", content: skelPrompt }],
      // At least 2x the most a good skeleton has needed. coach_traces,
      // successful builds, 60 days to 2026-11-05: n=36, p50 460, p95 829,
      // max 853. 4000 is ~4.7x. The old 2000 cap was hit twice with no usable
      // text (both used exactly 2000). Only tokens used are billed, so the
      // headroom costs nothing on a normal build; it adds time only in a
      // runaway, which the one retry below still catches.
      maxTokens: 4000,
      model: deps.model,
      label,
    });
    add(r.usage);
    calls++;
    stages.push({ label, ms: now() - started, output_tokens: r.usage.output_tokens, startedAt: started - t0 });
    const parsed = parseSkeleton(r.text);
    return { r, skeleton: parsed && groundSkeleton(parsed, deps.catalog) };
  };
  // Why a reply gave no skeleton: the stop reason and the block types. Kept
  // short and put BEFORE the reply text, since the trace keeps 200 chars.
  const why = (r: TextCallResult) =>
    `stop=${r.stop_reason ?? "?"} blocks=${r.block_types?.join(",") || "none"}`;

  // A call that THROWS (timeout, 429, 5xx) is not retried here: callAnthropic
  // owns transport errors, and a hung upstream already spent up to 80s.
  const firstStart = now();
  let first: Awaited<ReturnType<typeof runSkeleton>>;
  try {
    first = await runSkeleton("skeleton");
  } catch (e) {
    return { plan: null, error: `skeleton call failed: ${String(e).slice(0, 200)}`, usage, calls, stages };
  }
  const firstMs = now() - firstStart;

  // A reply that came back but gave no skeleton (seen in production: no
  // text, or only the PLAN line, with output_tokens at the cap) is a one-off
  // far more often than a bad prompt, and a second try by hand usually works.
  // So try once more, with the same prompt, before returning the error. Only
  // the skeleton gets this: a dead fill already falls back to defaults.
  //
  // Not when the first try was slow. The onboarding client gives up at 75s
  // (lib/onboardingDrona.ts), and a second skeleton plus the fills must fit
  // inside that. The two failed skeletons spent 2000 tokens in ~15s, so a
  // runaway to the 4000 cap is ~30s. Worst case that still retries: a first
  // try at the 25s budget, a ~30s runaway retry, ~10s of fills, and a few
  // seconds of setup before the first call: ~68s, under 75s. A 35s budget
  // would have allowed ~80s.
  let skeleton = first.skeleton;
  if (!skeleton && firstMs > SKELETON_RETRY_BUDGET_MS) {
    const head = first.r.text.replace(/\s+/g, " ").trim().slice(0, 200) || "<empty>";
    return {
      plan: null,
      error: `skeleton parse failed (${why(first.r)}), no retry after ${Math.round(firstMs / 1000)}s: "${head}"`,
      usage, calls, stages,
    };
  }
  if (!skeleton) {
    console.log(`[generatePlan] skeleton gave no plan (${why(first.r)}), retrying once`);
    let second: Awaited<ReturnType<typeof runSkeleton>>;
    try {
      second = await runSkeleton("skeleton_retry");
    } catch (e) {
      return {
        plan: null,
        error: `skeleton parse failed (${why(first.r)}), retry call failed: ${String(e).slice(0, 160)}`,
        usage, calls, stages,
      };
    }
    skeleton = second.skeleton;
    if (!skeleton) {
      const head = second.r.text.replace(/\s+/g, " ").trim().slice(0, 200) || "<empty>";
      return {
        plan: null,
        error: `skeleton parse failed twice (${why(first.r)}; retry ${why(second.r)}): "${head}"`,
        usage, calls, stages,
      };
    }
  }
  const changed = deps.limits ? holdToLimits(skeleton, deps.limits) : [];
  const replaced = changed.length > 0 ? changed : undefined;
  deps.onSkeleton?.(skeleton);
  const sk = skeleton;
  // A day as the client sees it: assembled from the fill, then held to the cap.
  const finalDay = (i: number, filled: PlanExercise[] | null) => {
    const w = buildWorkout(sk.days[i], filled, sk.new_exercises);
    return cap ? fitWorkoutToMinutes(w, cap, deps.keepCardio ? isLongCardio : undefined).workout : w;
  };

  // ── Stage 2: fills + rationale, all in flight at once ─────────────────────
  const skelSummary = skeletonText(skeleton);

  const fillJobs = skeleton.days.map((day, i) => async () => {
    const started = now();
    const r = await deps.call({
      system: deps.system, // fills do not need the catalog: names are assigned
      messages: [{
        role: "user",
        content: [
          `Here is the full plan structure that has already been decided:`,
          ``,
          skelSummary,
          ``,
          `Write the prescription for D${i + 1} (${day.name}) ONLY. The exercises and their order are fixed; your job is sets, reps and rest for each. Take the other days into account so weekly volume and fatigue make sense.`,
          ``,
          `Exercises for D${i + 1}, in order:`,
          ...day.slots.map((s) => `- ${s}`),
          ...(() => {
            const hint = measureHint(day.slots, skeleton.new_exercises);
            return hint ? [``, hint] : [];
          })(),
          ...(cap
            ? [``, `${timeRule} Add it up: sets x (work + rest) over all ${day.slots.length} exercises stays under ${cap} minutes. Rest at most ${Math.min(restCeiling(cap), 300)} seconds, and give fewer sets until it fits; keep every exercise.`]
            : []),
          ``,
          FILL_FORMAT_SPEC,
        ].join("\n"),
      }],
      // At least 2x the most a fill has needed: max 614 over 157 fills in
      // coach_traces (60 days to 2026-11-05). 2400 is ~3.9x.
      maxTokens: 2400,
      model: deps.fillModel ?? deps.model,
      label: `fill:d${i + 1}`,
    });
    // Measure THIS call's own duration, here, before the other parallel jobs
    // settle. Computing `now() - started` in the post-allSettled loop instead
    // would read the same clock for every stage and report the whole parallel
    // phase as each stage's duration — which is exactly the bug this replaces.
    return { kind: "fill" as const, index: i, text: r.text, usage: r.usage, started, ms: now() - started };
  });

  const rationaleJob = async () => {
    const started = now();
    const r = await deps.call({
      system: deps.system,
      messages: [{
        role: "user",
        content: [
          `Here is the training plan you just designed for this lifter:`,
          ``,
          skelSummary,
          ``,
          intake,
          ``,
          `Write ONLY the rationale: 1-2 short sentences, 25 words at most, plain prose, no lists, no headings, no preamble, no em dashes. Why this split at this frequency fits their goal. Only when their training preferences name a sport or cardio that is not in the plan above, add one more short sentence that offers those, by name, as optional cardio on any day.`,
        ].join("\n"),
      }],
      // Already over 2x: since #327 (25 words, live 2026-11-01) rationales
      // have used at most 78 tokens. The 629 in older traces was the
      // paragraph prompt under the old 700 cap.
      maxTokens: 200,
      model: deps.model,
      label: "rationale",
    });
    return { kind: "rationale" as const, index: -1, text: r.text, usage: r.usage, started, ms: now() - started };
  };

  const settled = await Promise.allSettled([...fillJobs.map((f) => f()), rationaleJob()]);

  const fills: (PlanExercise[] | null)[] = skeleton.days.map(() => null);
  let rationale = "";
  // Promise.allSettled swallows rejection reasons. Keeping them is not
  // optional: an eval run where the API returned 400 for every fill reported
  // only "7/7 day-fills failed", which read like a prompt bug and cost real
  // time to rule out.
  const failureReasons: string[] = [];

  for (const s of settled) {
    if (s.status !== "fulfilled") {
      failureReasons.push(String(s.reason).slice(0, 160));
      continue;
    }
    const { kind, index, text, usage: u, started, ms } = s.value;
    add(u);
    calls++;
    stages.push({
      // `ms` was measured inside the job the instant its own call returned;
      // `startedAt` is its offset from run start. Together they place each
      // parallel call on a real timeline, so a straggling fill is visible.
      label: kind === "fill" ? `fill:d${index + 1}` : "rationale",
      ms, output_tokens: u.output_tokens, startedAt: started - t0,
    });
    if (kind === "fill") {
      fills[index] = parseFill(text);
      deps.onDay?.(index, finalDay(index, fills[index]));
    } else {
      rationale = text.trim();
    }
  }

  const totalDays = skeleton.days.length;
  const deadFills = fills.filter((f) => f === null || f.length === 0).length;
  const reasonSuffix = failureReasons.length ? ` (${failureReasons[0]})` : "";

  // Partial failure is survivable: one day falls back to sane defaults rather
  // than losing the plan. WIDESPREAD failure is not, and must not be dressed
  // up as success. With every fill dead, assemblePlan still returns a
  // structurally valid plan in which every exercise is 3 x 8-12 @ 90s with no
  // cue and no rationale. That would sail past a caller checking only for
  // null, and onboarding would save it as if Drona had written it. Fail loudly
  // instead so the caller can fall back to the deterministic starter plan.
  const tooManyDead = deadFills > Math.floor(totalDays / 2);
  if (tooManyDead) {
    return {
      plan: null,
      error: `${deadFills}/${totalDays} day-fills failed${reasonSuffix}`,
      usage, calls, stages,
    };
  }
  if (!rationale) {
    return {
      plan: null,
      error: `rationale call failed${reasonSuffix}`,
      usage, calls, stages,
    };
  }

  const plan = assemblePlan(skeleton, fills, rationale);
  if (cap) plan.workouts = plan.workouts.map((_w, i) => finalDay(i, fills[i]));
  return {
    plan,
    error: deadFills > 0 ? `${deadFills}/${totalDays} day-fills failed, defaults applied${reasonSuffix}` : undefined,
    usage, calls, stages,
    ...(replaced ? { replaced } : {}),
  };
}

