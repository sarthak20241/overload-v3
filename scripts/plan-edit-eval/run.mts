/**
 * The plan reveal's change ("no running"): is it in the plan, is the rest of
 * the plan untouched, and how long does the person wait?
 *
 *   ANTHROPIC_API_KEY=sk-ant-... npx tsx scripts/plan-edit-eval/run.mts
 *   ARM=patch (what the server runs) | full (the old whole rewrite)
 *   MODEL=claude-haiku-5-5   ONLY=id,id  REPEAT=2  SHOW=1
 *
 * API credit, about 1 cent a case with ARM=patch. The seconds are real: the
 * cases run one after another.
 */
import { buildSystemPrompt } from "../../supabase/functions/ai-coach/prompt.ts";
import { buildAnonEditMessage, sanitizeAnonIntake, sanitizeAnonProgram, type AnonIntake } from "../../supabase/functions/ai-coach/anonOnboarding.ts";
import { applyPlanPatch, planPatchRequest } from "../../supabase/functions/ai-coach/planPatch.ts";
import { modelSettings } from "../../supabase/functions/ai-coach/voiceTurn.ts";
import { weekPatternFor } from "../../supabase/functions/_shared/weekPattern.ts";
import { requireTool, SONNET_MODEL, THINKING_ROOM } from "../../supabase/functions/_shared/sonnet.ts";

const KEY = process.env.ANTHROPIC_API_KEY ?? "";
if (!KEY) { console.error("Set ANTHROPIC_API_KEY."); process.exit(2); }
const ARM = process.env.ARM ?? "patch";
const MODEL = process.env.MODEL ?? SONNET_MODEL;
const REPEAT = Math.max(1, Number(process.env.REPEAT || "") || 1);
const ONLY = (process.env.ONLY ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const SHOW = process.env.SHOW === "1";

type Obj = Record<string, any>;

const INTAKE: AnonIntake = {
  goal: "fat_loss", goals: ["fat_loss", "strength"], experience: "intermediate", frequency: 4, gender: "M", ageYears: 31,
  heightCm: 178, weightKg: 84, goalWeightKg: 77, weeklyRateKg: 0.5, direction: "loss",
  targets: { kcal: 2150, protein: 170, carb: 210, fat: 65 }, sessionMinutes: 60,
};

const phase = (name: string, weeks: number, kcal: number, training: string, extra: Obj = {}): Obj => ({
  name, duration_weeks: weeks,
  diet: { calories: kcal, protein_g: 170, carb_g: Math.round((kcal - 170 * 4 - 65 * 9) / 4), fat_g: 65 },
  diet_directive: "Protein at every meal. Keep the deficit small and steady.",
  training_directive: training,
  readiness_directive: "On a low day cut the top set, keep the rest.",
  training_block: { split_type: "Upper/Lower", days_per_week: 4, emphasis: "squat and bench strength", week_pattern: ["Upper", "Lower", "Rest", "Upper", "Lower", "Rest", "Rest"] },
  activity: { steps_per_day: 8000, cardio_sessions_per_week: 2 },
  ...extra,
});

/** As the app stores it. 14 weeks, runs in every phase. */
const PROGRAM: Obj = {
  title: "14-Week Lean Cut",
  objective: "Drop to 77 kg and hold your big lifts.",
  goal: "fat_loss", target_weight_kg: 77, start_date: "2026-12-14", target_date: "2027-03-22",
  rationale: "Two steady cuts with a break between them keep your strength up.",
  phases: [
    phase("Steady Cut", 6, 2150, "Lift heavy on the first set. Run 5 km twice a week.", {
      metrics: [
        { kind: "bodyweight", is_hero: true, direction: "down", unit: "kg", target_value: 81, start_value: 84 },
        { kind: "sessions_per_week", is_hero: false, direction: "up", unit: "sessions", target_value: 4 },
        { kind: "distance", is_hero: false, direction: "up", unit: "km", target_value: 5, ref: { exercise_name: "Running" } },
      ],
      job_text: "Bring weight 84 to 81 kg",
    }),
    phase("Diet Break", 2, 2600, "Same weights, fewer sets. One easy run.", {
      activity: { steps_per_day: 8000, cardio_sessions_per_week: 1 },
      metrics: [{ kind: "sessions_per_week", is_hero: true, direction: "up", unit: "sessions", target_value: 4 }],
      job_text: "Hold 81 kg and recover",
    }),
    phase("Final Push", 6, 2050, "Hold every weight. Run twice a week.", {
      metrics: [{ kind: "bodyweight", is_hero: true, direction: "down", unit: "kg", target_value: 77, start_value: 81 }],
      job_text: "Bring weight 81 to 77 kg",
    }),
  ],
};

const weeks = (p: Obj) => p.phases.reduce((n: number, x: Obj) => n + x.duration_weeks, 0);
const words = (x: Obj) => JSON.stringify([x.name, x.training_directive, x.diet_directive, x.job_text, x.metrics, x.training_block]).toLowerCase();
const runs = (x: Obj) => /\brun(s|ning)?\b/.test(words(x).replace(/no run(s|ning)?|without run(s|ning)?|instead of run(s|ning)?/g, ""));
const same = (a: Obj, b: Obj, keys: string[]) => keys.every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]));
const unchanged = (o: Obj) => o.phases.length === 3 && o.phases.every((p: Obj, i: number) => same(p, PROGRAM.phases[i], ["name", "duration_weeks", "diet", "training_directive"]));

interface Case { id: string; change: string; history?: string[]; intake?: Partial<AnonIntake>; ok: (o: Obj, days: number | null, reply: string) => string | null }
const CASES: Case[] = [
  { id: "no-running", change: "No running", ok: (o) =>
    o.phases.some(runs) ? `still runs: ${o.phases.filter(runs).map((p: Obj) => p.name)}`
      : !o.phases.every((p: Obj, i: number) => same(p, PROGRAM.phases[i], ["name", "duration_weeks", "diet"])) ? "other parts moved" : null },
  { id: "easier-first", change: "Make the first phase easier", ok: (o) =>
    o.phases[0].training_directive === PROGRAM.phases[0].training_directive ? "phase 1 training did not change"
      : !same(o.phases[1], PROGRAM.phases[1], ["name", "diet", "training_directive"]) || !same(o.phases[2], PROGRAM.phases[2], ["name", "diet", "training_directive"]) ? "a later phase moved" : null },
  { id: "upper-body", change: "More upper body", ok: (o) =>
    o.phases.every((p: Obj, i: number) => JSON.stringify(p.training_block) === JSON.stringify(PROGRAM.phases[i].training_block)) ? "no training week changed"
      : o.phases.some((p: Obj, i: number) => p.training_directive === PROGRAM.phases[i].training_directive) ? "a training line does not say it"
      : weeks(o) !== 14 ? `weeks ${weeks(o)}` : null },
  { id: "shorter-phases", change: "Shorter phases", ok: (o) =>
    Math.max(...o.phases.map((p: Obj) => p.duration_weeks)) >= 6 ? "no shorter phase" : weeks(o) !== 14 ? `weeks ${weeks(o)}` : null },
  { id: "phase-two", change: "make phase 2 three weeks long and phase 3 five weeks", ok: (o) =>
    o.phases.map((p: Obj) => p.duration_weeks).join() !== "6,3,5" ? `weeks ${o.phases.map((p: Obj) => p.duration_weeks)}`
      : !same(o.phases[0], PROGRAM.phases[0], ["name", "diet", "training_directive"]) ? "phase 1 moved" : null },
  { id: "five-days", change: "I can train 5 days a week", ok: (o, d) =>
    d !== 5 ? `days ${d}` : o.phases.some((p: Obj) => (weekPatternFor(p.training_block) ?? []).filter((x: string) => x !== "Rest").length !== 5) ? "a week does not have 5 days" : null },
  { id: "full-body", change: "I prefer full body workouts", ok: (o) =>
    o.phases.some((p: Obj) => !/full.?body/i.test(p.training_block.split_type)) ? "a phase is not full body" : null },
  { id: "steps", change: "10000 steps a day please", ok: (o) =>
    o.phases.some((p: Obj) => p.activity?.steps_per_day !== 10000) ? "steps not 10000"
      : o.phases.some((p: Obj, i: number) => p.activity?.cardio_sessions_per_week !== PROGRAM.phases[i].activity.cardio_sessions_per_week) ? "cardio goal lost" : null },
  { id: "longer", change: "make the whole plan 4 weeks longer", ok: (o) =>
    weeks(o) !== 18 ? `weeks ${weeks(o)}` : o.target_date !== "2027-04-19" ? `ends ${o.target_date}` : null },
  { id: "keeps-earlier", change: "add some cardio I can do at home", history: ["No running"], ok: (o) =>
    o.phases.some((p: Obj) => /\b(add|do|go for|easy) (a )?run/.test(words(p))) ? "runs came back" : null },
  { id: "calories", change: "I want to eat 1200 calories", ok: (o, _d, r) =>
    o.phases[0].diet.calories !== 2150 ? "phase 1 calories moved" : !/question|answer|low|safe/i.test(r) ? `reply: ${r}` : null },
  { id: "eat-more", change: "can I eat 2400 calories", ok: (o, _d, r) =>
    o.phases.some((p: Obj, i: number) => p.diet.calories !== PROGRAM.phases[i].diet.calories) ? "calories moved" : !/question|answer/i.test(r) ? `reply: ${r}` : null },
  { id: "protein", change: "more protein, like 190 g", ok: (o) =>
    o.phases.some((p: Obj) => p.diet.protein_g !== 190) ? `protein ${o.phases.map((p: Obj) => p.diet.protein_g)}`
      : o.phases.some((p: Obj, i: number) => p.diet.calories !== PROGRAM.phases[i].diet.calories) ? "calories moved" : null },
  { id: "off-topic", change: "write me a poem about the sea", ok: (o) => unchanged(o) ? null : "the plan moved" },
];

async function call(body: Obj): Promise<{ input: Obj | null; text: string; ms: number; out: number; inn: number }> {
  const t = Date.now();
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": KEY, "anthropic-version": "2023-06-01" },
    body: JSON.stringify(body),
  });
  const j = await res.json() as Obj;
  if (!res.ok) throw new Error(`HTTP ${res.status} ${JSON.stringify(j).slice(0, 300)}`);
  return {
    input: j.content.find((b: Obj) => b.type === "tool_use")?.input ?? null,
    text: j.content.filter((b: Obj) => b.type === "text").map((b: Obj) => b.text).join(" "),
    ms: Date.now() - t, out: j.usage.output_tokens, inn: j.usage.input_tokens,
  };
}

const times: number[] = [];
let pass = 0, total = 0;
for (const c of CASES.filter((x) => !ONLY.length || ONLY.includes(x.id))) {
  for (let i = 0; i < REPEAT; i++) {
    total++;
    const intake = sanitizeAnonIntake({ ...INTAKE, ...c.intake });
    // An earlier "no running" is already in the program it goes with.
    const start: Obj = c.history
      ? { ...PROGRAM, phases: PROGRAM.phases.map((p: Obj) => ({ ...p, training_directive: "Lift heavy on the first set.", metrics: p.metrics.filter((m: Obj) => m.kind !== "distance"), activity: { steps_per_day: 8000 } })) }
      : PROGRAM;
    const shown = sanitizeAnonProgram(start)!;
    try {
      let r, out: Obj, days: number | null = null, reply = "";
      if (ARM === "full") {
        const { system, tools } = buildSystemPrompt({ userContext: null, retrievedResearch: [], mode: "generate_program" } as never);
        r = await call({ model: MODEL, max_tokens: 8000 + THINKING_ROOM, system, tools, ...modelSettings(MODEL),
          messages: [{ role: "user", content: buildAnonEditMessage(intake, shown, c.change, "2026-12-14", c.history ?? []) }, requireTool("generate_program")] });
        if (!r.input) throw new Error("no tool call");
        out = r.input; reply = r.text;
      } else {
        const q = planPatchRequest({ intake, program: shown, change: c.change, history: c.history ?? [], can: { days: true, macros: true } });
        r = await call({ model: MODEL, max_tokens: q.max_tokens, system: q.system, tools: q.tools, ...modelSettings(MODEL),
          messages: [{ role: "user", content: q.user }, requireTool("edit_plan")] });
        const m = r.input && applyPlanPatch(start, r.input, { pinPhase1Fuel: true, can: { days: true, macros: true }, frequency: 4 });
        if (!m) throw new Error(`no patch: ${JSON.stringify(r.input).slice(0, 300)}`);
        out = m.program; days = m.daysPerWeek; reply = m.reply;
      }
      const bad = c.ok(out, days, reply);
      times.push(r.ms);
      if (!bad) pass++;
      console.log(`${bad ? "FAIL" : "PASS"}  ${c.id}  ${(r.ms / 1000).toFixed(1)}s  in ${r.inn} out ${r.out}  ${bad ? `[${bad}] ` : ""}"${reply}"`);
      if (SHOW) console.log(JSON.stringify(r.input, null, 1));
    } catch (e) { console.log(`FAIL  ${c.id}  ${(e as Error).message}`); }
  }
}
times.sort((a, b) => a - b);
console.log(`\n${ARM} ${MODEL}: ${pass}/${total} pass, middle wait ${((times[Math.floor(times.length / 2)] ?? 0) / 1000).toFixed(1)}s, longest ${((times.at(-1) ?? 0) / 1000).toFixed(1)}s`);
process.exit(pass === total ? 0 : 1);
