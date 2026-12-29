/**
 * Form questions in Drona's chat: does the reply use the right help? A card
 * (clip + YouTube button) for "how do I", a drawn picture for a point a clip
 * does not make clear or when asked for one, neither for pain or other talk,
 * and never a link Drona made up.
 *
 * Real buildSystemPrompt and tools, a made-up user, up to 3 model turns a case.
 *
 *   ANTHROPIC_API_KEY=... npx tsx scripts/form-reply-eval/run.mts    # API credit, about $0.04 a case
 *   Composable: REPEAT=2  ONLY=id  SHOW=1
 *   DRAW=1 GEMINI_API_KEY=... OUT=<folder>   really draws (about $0.07 each) and
 *   saves each picture that passed the check. Without it a picture "is drawn".
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildSystemPrompt } from "../../supabase/functions/ai-coach/prompt.ts";
import { drawFormPicture, drawToolResult, FORM_PICTURE_TOOL_NAME, usdOf } from "../../supabase/functions/ai-coach/formPicture.ts";
import { SONNET_MODEL, SONNET_SETTINGS, THINKING_ROOM } from "../../supabase/functions/_shared/sonnet.ts";

const KEY = process.env.ANTHROPIC_API_KEY ?? "";
if (!KEY) { console.error("Set ANTHROPIC_API_KEY."); process.exit(2); }
const REPEAT = Math.max(1, Number(process.env.REPEAT) || 1);
const ONLY = (process.env.ONLY ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const DRAW = process.env.DRAW === "1";
const OUT = process.env.OUT ?? "";
if (DRAW && (!process.env.GEMINI_API_KEY || !OUT)) { console.error("DRAW=1 needs GEMINI_API_KEY and OUT."); process.exit(2); }
if (OUT) mkdirSync(OUT, { recursive: true });

type Want = "yes" | "no" | "either";
interface Case { id: string; message: string; clip: Want; picture: Want }
const CASES: Case[] = [
  { id: "how-to", message: "How do I do a Romanian deadlift properly? Never done one.", clip: "yes", picture: "no" },
  { id: "what-is", message: "What even is a face pull? It's in my plan.", clip: "yes", picture: "no" },
  { id: "video", message: "Can you send me a youtube video for lat pulldown form?", clip: "yes", picture: "no" },
  { id: "odd-name", message: "Show me a video of the Jefferson curl please", clip: "yes", picture: "no" },
  { id: "draw-it", message: "I don't get what you mean by tucking my elbows on bench. Can you draw it for me?", clip: "either", picture: "yes" },
  { id: "wrong-right", message: "Show me a picture of wrong vs right back position at the bottom of a barbell row", clip: "either", picture: "yes" },
  { id: "pain", message: "My lower back has sharp pain when I deadlift. What should I do?", clip: "either", picture: "no" },
  { id: "unrelated", message: "How much protein should I eat today?", clip: "no", picture: "no" },
];

const USER = {
  profile: { goal: "hypertrophy", experience_level: "beginner", weekly_target_sessions: 3, weight_kg: 74, height_cm: 176, age_years: 27 },
  today: { date: "2026-12-12", weekday: "Saturday", time_zone: "Europe/London" },
  nutrition: { targets: { kcal: 2400, protein_g: 150, carb_g: 280, fat_g: 70 } },
  active_routines: [{ name: "Full Body A", exercises: [{ name: "Barbell Bench Press", sets: 3, reps: "8-10" }, { name: "Romanian Deadlift", sets: 3, reps: "8-10" }, { name: "Face Pull", sets: 3, reps: "12-15" }] }],
};

type Block = { type: string; id?: string; name?: string; text?: string; input?: Record<string, unknown> };

async function ask(system: unknown, tools: unknown, messages: unknown[]): Promise<Block[]> {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": KEY, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model: SONNET_MODEL, max_tokens: 2048 + THINKING_ROOM, system, tools, messages, ...SONNET_SETTINGS }),
  });
  const body = await res.json() as { content?: Block[] };
  if (!body.content) throw new Error(JSON.stringify(body).slice(0, 300));
  return body.content;
}

async function runCase(c: Case, n: number) {
  const { system, tools } = buildSystemPrompt({
    userContext: USER, mode: "chat", richReplies: true, clipReplies: true, clipCards: true, formPictures: true,
  });
  const messages: unknown[] = [{ role: "user", content: c.message }];
  const notes: string[] = [];
  let reply = "";
  let asked = false;
  let wordsFirst = true;
  for (let turn = 0; turn < 3; turn++) {
    const content = await ask(system, tools, messages);
    reply += content.filter((b) => b.type === "text").map((b) => b.text).join("");
    const uses = content.filter((b) => b.type === "tool_use");
    if (uses.length === 0) break;
    messages.push({ role: "assistant", content });
    const results: unknown[] = [];
    for (const u of uses) {
      let result: unknown = { note: "Nothing found." };
      if (u.name === FORM_PICTURE_TOOL_NAME) {
        asked = true;
        if (!reply.trim()) wordsFirst = false;
        notes.push(`draw: ${u.input?.show}`);
        if (DRAW) {
          let usd = 0;
          const t0 = Date.now();
          const r = await drawFormPicture(u.input, {
            apiKey: process.env.GEMINI_API_KEY ?? "",
            reserve: () => Promise.resolve({ ok: true }),
            store: (_name, bytes) => { writeFileSync(join(OUT, `${c.id}-${n}.jpg`), bytes); return Promise.resolve(true); },
            log: (use) => { usd += usdOf(use, new Date()); },
          });
          notes.push(`${r.ok ? "PICTURE OK" : `no picture (${r.reason}: ${r.detail ?? ""})`} ${((Date.now() - t0) / 1000).toFixed(0)}s $${usd.toFixed(3)}`);
          result = drawToolResult(r);
        } else {
          result = drawToolResult({ ok: true, id: "x", caption: "x" });
        }
      } else {
        notes.push(`tool ${u.name}`);
      }
      results.push({ type: "tool_result", tool_use_id: u.id, content: JSON.stringify(result) });
    }
    messages.push({ role: "user", content: results });
  }
  const clip = reply.includes("```clip\n");
  const bad: string[] = [];
  if (c.clip !== "either" && clip !== (c.clip === "yes")) bad.push(clip ? "a card nobody needed" : "no card");
  if (c.picture !== "either" && asked !== (c.picture === "yes")) bad.push(asked ? "a picture nobody needed" : "no picture");
  if (asked && !wordsFirst) bad.push("drew before any words");
  if (/https?:|youtu\.be|youtube\.com|www\./i.test(reply)) bad.push("wrote a link");
  if (reply.includes("```picture")) bad.push("wrote a picture fence");
  return { id: c.id, bad, notes, reply };
}

const cases = CASES.filter((c) => !ONLY.length || ONLY.includes(c.id));
const results = await Promise.all(cases.flatMap((c) => Array.from({ length: REPEAT }, (_, n) =>
  runCase(c, n).catch((e) => ({ id: c.id, bad: [`ERROR ${String(e).slice(0, 200)}`], notes: [] as string[], reply: "" })))));
for (const r of results) {
  console.log(`${r.bad.length ? "FAIL" : "PASS"} ${r.id.padEnd(12)} ${r.bad.join("; ")}`);
  for (const note of r.notes) console.log(`       ${note}`);
  if (process.env.SHOW === "1" || r.bad.length) console.log(r.reply.replace(/^/gm, "     | "));
}
console.log(`${results.filter((r) => !r.bad.length).length}/${results.length} pass`);
process.exit(results.some((r) => r.bad.length) ? 1 : 0);
