/**
 * Does a sign-up plan stay inside the equipment the person has, and carry yoga
 * only when they asked for it?
 *
 * Each case runs the two calls a new account gets, with today's code: the
 * program (generate_program, the anonymous brief) and then phase 1's workouts
 * (runGeneratePlan on the anonymous phase brief). Every exercise in the built
 * plan is then checked by its equipment label (exercises.equipment, read from
 * the migration so it runs before the column is live), or by name and template
 * when it is an invented one.
 *
 *   none     no dumbbell, barbell, cable or machine exercise, nothing on a bar
 *   weights  no barbell, cable or machine exercise, nothing on a bar, no bench
 *   mixed    the kit they list (dumbbells and a pull-up bar), all of it used, no bench
 *   gym      the control: gym equipment is still used
 *   yoga     in the plan when their words name it, in no other plan
 *   wishes   every exercise or style they name is in the plan, in the catalog or
 *            not, and what they dislike is not
 *   sports   the ones they name are the week's choices in phase 1's note, with a
 *            cardio goal; they are no fixed day, and no other sport turns up.
 *            Built the signed-in way (lib/phaseBuildPrompt.ts), but sports-guest
 *
 * Run (API credit; 15 cases, about 6 Sonnet calls and 8 cents each):
 *   ANTHROPIC_API_KEY=... npx tsx scripts/plan-kit-eval/run.mts     # ONLY=id  REPEAT=2  SHOW=1
 * Reads EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY for the catalog.
 */
import { buildSystemPrompt } from "../../supabase/functions/ai-coach/prompt.ts";
import {
  buildAnonPhaseMessage, buildAnonProgramMessage, sanitizeAnonIntake, sanitizeAnonPhase, type AnonIntake,
} from "../../supabase/functions/ai-coach/anonOnboarding.ts";
import { readFileSync } from "node:fs";
import { catalogFor, type CatalogRow } from "../../supabase/functions/ai-coach/planCatalog.ts";
import { askedFor, kitFromWords, kitMissing } from "../../supabase/functions/_shared/exerciseKit.ts";
import { runGeneratePlan, type TextCaller } from "../../supabase/functions/ai-coach/generatePlan.ts";
import { phaseBuildPrompt, phaseBuildSeed } from "../../lib/phaseBuildPrompt.ts";
import { requireTool, SONNET_MODEL, SONNET_SETTINGS, sonnetSettings, THINKING_ROOM, thinkingRoom } from "../../supabase/functions/_shared/sonnet.ts";

const API_KEY = process.env.ANTHROPIC_API_KEY ?? "";
const SB_URL = process.env.EXPO_PUBLIC_SUPABASE_URL ?? "";
const SB_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? "";
if (!API_KEY || !SB_URL || !SB_KEY) { console.error("Set ANTHROPIC_API_KEY, EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY."); process.exit(2); }
const REPEAT = Math.max(1, Number(process.env.REPEAT || "") || 1);
const ONLY = (process.env.ONLY ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const SHOW = process.env.SHOW === "1";
const TODAY = "2026-12-04";

type Kit = "none" | "weights" | "mixed" | "gym";
const HAS: Record<Kit, string[] | null> = { none: [], weights: ["dumbbells"], mixed: ["dumbbells", "pull_up_bar"], gym: null };
interface Case { id: string; kit: Kit; yoga: boolean; intake: AnonIntake; want?: RegExp[]; avoid?: RegExp[]; sports?: string[]; guest?: boolean }

const person = { experience: "beginner", frequency: 3, sessionMinutes: 45, gender: "F", ageYears: 34, heightCm: 162, weightKg: 74 };
const cut = { goalWeightKg: 66, weeklyRateKg: 0.5, direction: "loss" as const, targets: { kcal: 1600, protein: 120, carb: 160, fat: 50 } };

const CASES: Case[] = [
  // The new sign-up step, each answer.
  { id: "no-kit-fat-loss", kit: "none", yoga: false,
    intake: { ...person, ...cut, goal: "fat_loss", goals: ["fat_loss", "general"], routinePrefs: "Equipment: none, bodyweight only." } },
  { id: "no-kit-yoga", kit: "none", yoga: true,
    intake: { ...person, ...cut, goal: "fat_loss", goals: ["fat_loss"], routinePrefs: "Equipment: none, bodyweight only. Yoga once a week, slow pace" } },
  { id: "home-weights-muscle", kit: "weights", yoga: false,
    intake: { ...person, gender: "M", weightKg: 68, goal: "hypertrophy", goals: ["hypertrophy", "fat_loss"], frequency: 4, routinePrefs: "Equipment: at home, with some weights." } },
  { id: "mixed-bar-no-bench", kit: "mixed", yoga: false, want: [/pull[- ]?up|chin[- ]?up/i, /dumbbell|goblet/i],
    intake: { ...person, gender: "M", weightKg: 68, experience: "intermediate", goal: "hypertrophy", goals: ["hypertrophy"], frequency: 4, routinePrefs: "Equipment: at home, with some weights. I have dumbbells and a pull-up bar, no bench" } },
  // An account from before the step: only their own words.
  { id: "old-bare-home", kit: "none", yoga: false,
    intake: { ...person, ...cut, goal: "hypertrophy", goals: ["hypertrophy", "fat_loss", "general"], routinePrefs: "Home" } },
  // Controls: a gym plan still uses the gym, and nobody gets yoga unasked.
  { id: "gym-muscle", kit: "gym", yoga: false,
    intake: { ...person, gender: "M", experience: "intermediate", frequency: 4, sessionMinutes: 60, goal: "hypertrophy", goals: ["hypertrophy"], routinePrefs: "Equipment: full gym." } },
  { id: "gym-fat-loss-only", kit: "gym", yoga: false,
    intake: { ...person, ...cut, goal: "fat_loss", goals: ["fat_loss"], routinePrefs: null } },
  // Wishes: none of the wanted names is in the catalog (checked 2026-12-12),
  // and the list has a close neighbour each one could be swapped for.
  { id: "wish-named-lifts", kit: "gym", yoga: false, want: [/jefferson curl/i, /nordic/i, /copenhagen/i], avoid: [/lunge/i],
    intake: { ...person, gender: "M", experience: "intermediate", frequency: 4, sessionMinutes: 60, goal: "hypertrophy", goals: ["hypertrophy"], routinePrefs: "Equipment: full gym. I want Jefferson curls, Nordic curls and Copenhagen planks every week. I hate lunges" } },
  { id: "wish-steel-mace", kit: "gym", yoga: false, want: [/mace/i, /club/i],
    intake: { ...person, gender: "M", experience: "intermediate", goal: "general", goals: ["general", "strength"], routinePrefs: "I train with a steel mace and Indian clubs, I love mace 360s and club swings" } },
  { id: "wish-skills-no-kit", kit: "none", yoga: false, want: [/l[- ]?sit/i, /cossack/i, /crow/i],
    intake: { ...person, gender: "M", weightKg: 68, goal: "general", goals: ["general"], routinePrefs: "Equipment: none, bodyweight only. I want to learn the L-sit and crow pose hold, and do Cossack squats" } },
  { id: "wish-pilates-home", kit: "none", yoga: false, want: [/pilates/i],
    intake: { ...person, ...cut, goal: "fat_loss", goals: ["fat_loss", "general"], routinePrefs: "Equipment: none, bodyweight only. Mat Pilates twice a week please" } },
  // Sports they do: a choice for the week, not a day. `sports` = keys of SPORT.
  { id: "sports-no-kit", kit: "none", yoga: true, sports: ["swim", "tennis", "cycle", "walk"],
    intake: { ...person, ...cut, goal: "fat_loss", goals: ["fat_loss", "general"], routinePrefs: "Equipment: none, bodyweight only. Yoga, swimming, tennis, cycling, walking" } },
  // The same person with no account: phase 1 is built from the anonymous brief.
  { id: "sports-guest", kit: "none", yoga: true, guest: true, sports: ["swim", "tennis", "cycle", "walk"],
    intake: { ...person, ...cut, goal: "fat_loss", goals: ["fat_loss", "general"], routinePrefs: "Equipment: none, bodyweight only. Yoga, swimming, tennis, cycling, walking" } },
  { id: "sports-gym", kit: "gym", yoga: false, sports: ["football", "climb"],
    intake: { ...person, gender: "M", weightKg: 78, experience: "intermediate", goal: "hypertrophy", goals: ["hypertrophy", "general"], routinePrefs: "Equipment: full gym. I like playing football and going bouldering" } },
  { id: "sports-none-named", kit: "none", yoga: false, sports: [],
    intake: { ...person, ...cut, goal: "fat_loss", goals: ["fat_loss"], routinePrefs: "Equipment: none, bodyweight only. Short sessions" } },
];
/** A sport in the words of a plan. Walking and running are left out of "nobody named it": a cut may ask for walks. */
const SPORT: Record<string, RegExp> = {
  swim: /\bsw[iu]m/i, tennis: /tennis/i, cycle: /\bcycl(?!e of)|\bbike|\brid(e|ing)\b/i, walk: /\bwalk(?!ing lunge)/i,
  football: /football|soccer/i, climb: /(?<!mountain )climb|boulder/i, basketball: /basketball/i, row: /\browing\b/i,
};
const ANYONES = new Set(["walk"]);
// A mistyped ONLY must not print "0/0 passed" and exit clean. Checked before any paid call.
const unknown = ONLY.filter((id) => !CASES.some((c) => c.id === id));
if (unknown.length) { console.error(`ONLY names no case: ${unknown.join(", ")}. Cases: ${CASES.map((c) => c.id).join(", ")}`); process.exit(2); }

// ── Catalog, with each row's equipment ──────────────────────────────────────
const catRes = await fetch(`${SB_URL}/rest/v1/exercises?select=name,category,metric_type&created_by=is.null&limit=2000`, {
  headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` },
});
const catRows = await catRes.json() as CatalogRow[];
if (!Array.isArray(catRows) || catRows.length < 100) { console.error("Catalog read failed:", JSON.stringify(catRows).slice(0, 200)); process.exit(2); }
// Rows of 20261219180000_tennis_yoga_rows.sql, for a run before it is applied.
for (const name of ["Tennis", "Yoga Flow"]) if (!catRows.some((r) => r.name === name)) catRows.push({ name, category: "Other", metric_type: "duration" });
const labels = new Map([...readFileSync(new URL("../../supabase/migrations/20261221100000_equipment_labels.sql", import.meta.url), "utf8")
  .matchAll(/^  \('((?:[^']|'')+)', '([a-z_|,]*)'\),?$/gm)].map((m) => [m[1].replaceAll("''", "'"), m[2] ? m[2].split(",") : []]));
if (labels.size < 800) throw new Error(`only ${labels.size} equipment labels read from the migration`);
for (const r of catRows) r.equipment = labels.get(r.name.toLowerCase()) ?? null;
const catalog = catRows.map((r) => r.name);
const categoryOf = new Map(catRows.map((r) => [r.name.toLowerCase(), r.category ?? "Other"]));

// The catalog's category is noisy for plain names (Bulgarian Split Squat is
// "Dumbbell", Romanian Deadlift is "Barbell"), so the name leads: a kit word in
// the name is a break; a plain name is a break only where the move needs the load.
const BAR = /pull[- ]?up|chin[- ]?up|hanging|(?<!bench )\bdips?\b|inverted row|bodyweight mid row|muscle[- ]?up/i;
const GYM_WORD = /barbell|cable|machine|smith|lever|pulldown|pushdown|leg press|leg extension|leg curl|ez[- ]?bar|t-bar|trap bar|hack squat|\bbands?\b|treadmill|\bbike\b|rower|elliptical|stairmaster|sled|trx|strap|suspended/i;
const BARBELL_STAPLE = /^(bench press|incline bench press|squat|deadlift|overhead press|barbell row)$/i;
// Bench Dips are done on a chair at home; every other bench move needs one.
const NO_KIT_WORD = /dumbbell|kettlebell|medicine ball|\bbench\b(?! dips?\b)|goblet/i;
const FINE_UNLOADED = /split squat|lunge|step[- ]?up|calf raise|squat|glute bridge|hip thrust/i;
function breaks(kit: Kit, name: string, category: string): string | null {
  if (kit === "gym") return null;
  const needs = labels.get(name.toLowerCase());
  if (needs) return kitMissing(needs, HAS[kit]).length ? `${name} (needs ${kitMissing(needs, HAS[kit]).join(", ")})` : null;
  // Invented: the name and the template are all there is.
  // A row under a table or on a towel in a door is a home move, not a bar.
  if (kit !== "mixed" && BAR.test(name) && !/table|towel|door/i.test(name)) return `${name} (needs a bar)`;
  if (GYM_WORD.test(name) || BARBELL_STAPLE.test(name)) return `${name} (gym gear)`;
  if (["Cable", "Machine"].includes(category) && !FINE_UNLOADED.test(name)) return `${name} (${category})`;
  if (kit !== "none") return /\bbench\b(?! dips?\b)|kettlebell/i.test(name) && !/with no .*bench|no[- ]bench/i.test(name) ? `${name} (needs a bench or kettlebell)` : null;
  // "Hyperextensions With No Hyperextension Bench" is the floor version.
  if (NO_KIT_WORD.test(name) && !/with no .*bench/i.test(name)) return `${name} (needs weights)`;
  if (["Barbell", "Dumbbell"].includes(category) && !FINE_UNLOADED.test(name)) return `${name} (${category})`;
  return null;
}

const headers = { "content-type": "application/json", "x-api-key": API_KEY, "anthropic-version": "2023-06-01" };
const call: TextCaller = async ({ system, messages, maxTokens, model, label }) => {
  const m = model ?? SONNET_MODEL;
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST", headers,
    body: JSON.stringify({ model: m, max_tokens: maxTokens + thinkingRoom(m), system, messages, ...sonnetSettings(m) }),
  });
  const json = await res.json() as { content?: { type: string; text?: string }[]; usage?: Record<string, number>; error?: unknown };
  if (!res.ok) throw new Error(`${label}: ${JSON.stringify(json.error).slice(0, 160)}`);
  const u = json.usage ?? {};
  return {
    text: (json.content ?? []).filter((b) => b.type === "text").map((b) => b.text ?? "").join("\n"),
    usage: {
      input_tokens: u.input_tokens ?? 0, output_tokens: u.output_tokens ?? 0,
      cache_read_input_tokens: u.cache_read_input_tokens ?? 0, cache_creation_input_tokens: u.cache_creation_input_tokens ?? 0,
    },
  };
};

async function runCase(c: Case): Promise<{ ok: boolean; note: string; detail: string }> {
  const sane = sanitizeAnonIntake(c.intake);
  // 1. The program, as a guest gets it.
  const prog = buildSystemPrompt({ userContext: null, retrievedResearch: [], mode: "generate_program" } as never);
  const pres = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST", headers,
    body: JSON.stringify({
      model: SONNET_MODEL, max_tokens: 8000 + THINKING_ROOM, system: prog.system, tools: prog.tools,
      messages: [{ role: "user", content: buildAnonProgramMessage(sane, TODAY) }, requireTool("generate_program")],
      ...SONNET_SETTINGS,
    }),
  });
  const pjson = await pres.json() as { content?: { type: string; name?: string; input?: Record<string, unknown> }[]; error?: unknown };
  const program = pjson.content?.find((b) => b.type === "tool_use" && b.name === "generate_program")?.input;
  const phases = Array.isArray(program?.phases) ? program!.phases as Record<string, unknown>[] : [];
  const p1 = phases[0];
  const block = (p1?.training_block ?? {}) as Record<string, unknown>;
  const phase = sanitizeAnonPhase({ name: p1?.name, ...block, training_directive: p1?.training_directive });
  if (!phase) return { ok: false, note: `no program ${JSON.stringify(pjson.error ?? "").slice(0, 120)}`, detail: "" };

  // 2. Phase 1's workouts.
  // Signed in: the app's own request, with the profile in the context.
  const signedIn = c.sports && !c.guest ? {
    training_preferences: sane.routinePrefs, experience_level: sane.experience, session_minutes: sane.sessionMinutes,
    goals: c.intake.goals, program: { title: program?.title, current_phase: p1 },
  } : null;
  const { system } = buildSystemPrompt({ userContext: signedIn, mode: "generate_plan" } as never);
  const message = signedIn
    ? phaseBuildPrompt(phaseBuildSeed(p1 as never).note ?? "")
    : buildAnonPhaseMessage(sane, phase);
  const built = await runGeneratePlan(message, {
    call, catalog, shown: catalogFor(catRows, kitFromWords(sane.routinePrefs), sane.routinePrefs ?? ""), system: system as unknown[], model: SONNET_MODEL, sessionMinutes: sane.sessionMinutes,
  });
  if (!built.plan) return { ok: false, note: `no plan: ${built.error}`, detail: "" };

  const bad: string[] = [];
  let gymGear = 0, total = 0, yoga = 0;
  const days: string[] = [];
  for (const w of built.plan.workouts) {
    days.push(`    ${w.name}: ${w.exercises.map((e) => e.name).join(", ")}`);
    for (const e of w.exercises) {
      total++;
      const category = e.new_exercise?.category ?? categoryOf.get(e.name.toLowerCase()) ?? "Other";
      if (["Barbell", "Cable", "Machine"].includes(category)) gymGear++;
      if (/yoga/i.test(e.name)) yoga++;
      const b = breaks(c.kit, e.name, category);
      if (b && !askedFor(e.name, sane.routinePrefs ?? "")) bad.push(b);
    }
  }
  const fails: string[] = [];
  if (bad.length) fails.push(`outside the kit: ${bad.join("; ")}`);
  if (c.kit === "gym" && gymGear === 0) fails.push("a gym plan with no gym equipment");
  if (c.yoga && yoga === 0) fails.push("asked for yoga, none in the plan");
  if (!c.yoga && yoga > 0) fails.push("yoga nobody asked for");
  const named = built.plan.workouts.flatMap((w) => w.exercises.map((e) => e.name));
  for (const w of c.want ?? []) if (!named.some((n) => w.test(n))) fails.push(`asked for ${w.source}, not in the plan`);
  for (const a of c.avoid ?? []) if (named.some((n) => a.test(n))) fails.push(`does not want ${a.source}, got it`);
  if (c.sports) {
    const note = String(p1.training_directive ?? "");
    const goal = (p1.activity as Record<string, unknown> | undefined)?.cardio_sessions_per_week;
    for (const k of c.sports) if (!SPORT[k].test(note)) fails.push(`${k} is not in the phase note`);
    if (c.sports.length && !goal) fails.push("sports named, no cardio goal");
    for (const [k, re] of Object.entries(SPORT)) {
      if (c.sports.includes(k) || ANYONES.has(k)) continue;
      if (re.test(note) || named.some((n) => re.test(n))) fails.push(`${k}: nobody named it`);
    }
    if (built.plan.workouts.length > c.intake.frequency) fails.push(`${built.plan.workouts.length} days, more than ${c.intake.frequency}`);
    for (const k of c.sports) if (named.some((n) => SPORT[k].test(n))) fails.push(`${k} is fixed to a day`);
    days.push(`    cardio goal: ${goal ?? "none"}\n    why: ${built.plan.rationale}`);
  }
  const u = built.usage;
  const cents = (u.input_tokens * 2 + u.output_tokens * 10 + u.cache_read_input_tokens * 0.1 + u.cache_creation_input_tokens * 2.5) / 1e4;
  days.push(`    phase 1 build: ${cents.toFixed(1)}c`);
  const split = [phase.split_type, phase.emphasis].filter(Boolean).join(", ");
  return {
    ok: fails.length === 0,
    note: fails.length ? fails.join(" | ") : `${built.plan.workouts.length} workouts, ${total} exercises, ${gymGear} on gym gear, ${yoga} yoga`,
    detail: `    phase 1: ${phase.name} (${split})\n    note: ${phase.training_directive ?? ""}\n${days.join("\n")}`,
  };
}

const cases = ONLY.length ? CASES.filter((c) => ONLY.includes(c.id)) : CASES;
const jobs = cases.flatMap((c) => Array.from({ length: REPEAT }, (_, i) => ({ c, i })));
const results = await Promise.all(jobs.map(async ({ c, i }) => {
  try { return { c, i, ...(await runCase(c)) }; }
  catch (e) { return { c, i, ok: false, note: `error ${(e as Error).message}`, detail: "" }; }
}));
let pass = 0;
for (const r of results) {
  if (r.ok) pass++;
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.c.id} #${r.i + 1}  (${r.c.kit}${r.c.yoga ? ", yoga" : ""})  ${r.note}`);
  if ((SHOW || !r.ok) && r.detail) console.log(r.detail);
}
console.log(`\n${pass}/${results.length} passed (API key)`);
process.exit(pass === results.length ? 0 : 1);
