/**
 * Does a sign-up plan stay inside the equipment the person has, and carry yoga
 * only when they asked for it?
 *
 * Each case runs the two calls a new account gets, with today's code: the
 * program (generate_program, the anonymous brief) and then phase 1's workouts
 * (runGeneratePlan on the anonymous phase brief). Every exercise in the built
 * plan is then checked against the live catalog's equipment category, or the
 * template of an invented exercise.
 *
 *   none     no dumbbell, barbell, cable or machine exercise, nothing on a bar
 *   weights  no barbell, cable or machine exercise, nothing on a bar
 *   gym      the control: gym equipment is still used
 *   yoga     in the plan when their words name it, in no other plan
 *   wishes   every exercise or style they name is in the plan, in the catalog or
 *            not, and what they dislike is not
 *
 * Run (API credit; 10 cases, about 6 Sonnet calls each):
 *   ANTHROPIC_API_KEY=... npx tsx scripts/plan-kit-eval/run.mts     # ONLY=id  REPEAT=2  SHOW=1
 * Reads EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY for the catalog.
 */
import { buildSystemPrompt } from "../../supabase/functions/ai-coach/prompt.ts";
import {
  buildAnonPhaseMessage, buildAnonProgramMessage, sanitizeAnonIntake, sanitizeAnonPhase, type AnonIntake,
} from "../../supabase/functions/ai-coach/anonOnboarding.ts";
import { catalogFor, kitOf } from "../../supabase/functions/ai-coach/planCatalog.ts";
import { runGeneratePlan, type TextCaller } from "../../supabase/functions/ai-coach/generatePlan.ts";
import { requireTool, SONNET_MODEL, SONNET_SETTINGS, sonnetSettings } from "../../supabase/functions/_shared/sonnet.ts";

const API_KEY = process.env.ANTHROPIC_API_KEY ?? "";
const SB_URL = process.env.EXPO_PUBLIC_SUPABASE_URL ?? "";
const SB_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? "";
if (!API_KEY || !SB_URL || !SB_KEY) { console.error("Set ANTHROPIC_API_KEY, EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY."); process.exit(2); }
const REPEAT = Math.max(1, Number(process.env.REPEAT || "") || 1);
const ONLY = (process.env.ONLY ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const SHOW = process.env.SHOW === "1";
const TODAY = "2026-12-04";

type Kit = "none" | "weights" | "gym";
interface Case { id: string; kit: Kit; yoga: boolean; intake: AnonIntake; want?: RegExp[]; avoid?: RegExp[] }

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
];
// A mistyped ONLY must not print "0/0 passed" and exit clean. Checked before any paid call.
const unknown = ONLY.filter((id) => !CASES.some((c) => c.id === id));
if (unknown.length) { console.error(`ONLY names no case: ${unknown.join(", ")}. Cases: ${CASES.map((c) => c.id).join(", ")}`); process.exit(2); }

// ── Catalog, with each row's equipment ──────────────────────────────────────
const catRes = await fetch(`${SB_URL}/rest/v1/exercises?select=name,category&created_by=is.null&limit=2000`, {
  headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` },
});
const catRows = await catRes.json() as { name: string; category: string | null }[];
if (!Array.isArray(catRows) || catRows.length < 100) { console.error("Catalog read failed:", JSON.stringify(catRows).slice(0, 200)); process.exit(2); }
const catalog = catRows.map((r) => r.name);
const categoryOf = new Map(catRows.map((r) => [r.name.toLowerCase(), r.category ?? "Other"]));

// The catalog's category is noisy for plain names (Bulgarian Split Squat is
// "Dumbbell", Romanian Deadlift is "Barbell"), so the name leads: a kit word in
// the name is a break; a plain name is a break only where the move needs the load.
const BAR = /pull[- ]?up|chin[- ]?up|hanging|(?<!bench )\bdips?\b|inverted row|muscle[- ]?up/i;
const GYM_WORD = /barbell|cable|machine|smith|lever|pulldown|pushdown|leg press|leg extension|leg curl|ez[- ]?bar|t-bar|trap bar|hack squat|\bbands?\b|treadmill|\bbike\b|rower|elliptical|stairmaster|sled|trx|strap|suspended/i;
const BARBELL_STAPLE = /^(bench press|incline bench press|squat|deadlift|overhead press|barbell row)$/i;
// Bench Dips are done on a chair at home; every other bench move needs one.
const NO_KIT_WORD = /dumbbell|kettlebell|medicine ball|\bbench\b(?! dips?\b)|goblet/i;
const FINE_UNLOADED = /split squat|lunge|step[- ]?up|calf raise|squat|glute bridge|hip thrust/i;
function breaks(kit: Kit, name: string, category: string): string | null {
  if (kit === "gym") return null;
  // A row under a table or on a towel in a door is a home move, not a bar.
  if (BAR.test(name) && !/table|towel|door/i.test(name)) return `${name} (needs a bar)`;
  if (GYM_WORD.test(name) || BARBELL_STAPLE.test(name)) return `${name} (gym gear)`;
  if (["Cable", "Machine"].includes(category) && !FINE_UNLOADED.test(name)) return `${name} (${category})`;
  if (kit === "weights") return null;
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
    body: JSON.stringify({ model: m, max_tokens: maxTokens, system, messages, ...sonnetSettings(m) }),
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
      model: SONNET_MODEL, max_tokens: 8000, system: prog.system, tools: prog.tools,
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
  const { system } = buildSystemPrompt({ userContext: null, mode: "generate_plan" } as never);
  const message = buildAnonPhaseMessage(sane, phase);
  const built = await runGeneratePlan(message, {
    call, catalog, shown: catalogFor(catRows, kitOf({ training_preferences: sane.routinePrefs }, message)), system: system as unknown[], model: SONNET_MODEL, sessionMinutes: sane.sessionMinutes,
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
      if (b) bad.push(b);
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
