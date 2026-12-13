// Every message a person sends is kept, with its time, in public.user_inputs
// (migration 20261213150000).
//
// It is written when the request ARRIVES, before any gate or model call. So a
// message is kept when the person was over a limit, when the model failed, and
// when they closed the app. coach_traces is written at the end of a request and
// deleted after 90 days, so it could not be the only copy.
//
// The row carries the id the trace will have. A trigger on coach_traces copies
// the words from there when this write did not land; the shared id keeps it at
// one row per message.

import { boxWords, FULL_TEXT_MAX_CHARS } from "./traceText.ts";

export interface UserInput {
  /** Where they said it: a chat mode, "food", "change_today", "onboarding_edit". */
  place: string;
  words: string;
}

/** The chats that exist. The app names its chat itself, so any other name is "chat". */
const PLACES = new Set([
  "chat", "discuss_plan", "discuss_program", "discuss_workout", "refine_plan", "refine_program", "refine_workout",
  "generate_plan", "generate_program", "generate_workout", "live_workout", "food", "onboarding_edit",
]);

/** What the person said in this request, or null when they said nothing
 *  (a chat the app opened from a card). */
export function inputOf(body: unknown): UserInput | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  const mode = typeof b.mode === "string" && b.mode ? b.mode : typeof b.force_tool === "string" && b.force_tool ? b.force_tool : "chat";
  const made = (place: string, words: string, files = 0): UserInput | null => {
    const said = `${files > 0 ? `[${files} file${files === 1 ? "" : "s"}] ` : ""}${words.trim()}`.trim();
    return said ? { place: place === "change_today" || PLACES.has(place) ? place : "chat", words: said.slice(0, FULL_TEXT_MAX_CHARS) } : null;
  };
  const count = (v: unknown) => (Array.isArray(v) ? v.length : 0);

  if (mode === "parse_meal") return made("food", typeof b.text === "string" ? b.text : "", count(b.images));
  if (mode === "onboarding_edit") return made(mode, typeof b.change === "string" ? b.change : "");
  if (!Array.isArray(b.messages)) return null;
  const last = [...b.messages].reverse().find((m) => (m as { role?: unknown } | null)?.role === "user") as { content?: unknown } | undefined;
  if (b.opened_by_app === true) {
    const box = boxWords(last?.content);
    return box ? made("change_today", box) : null;
  }
  return made(mode, typeof last?.content === "string" ? last.content : "", count(b.attachments));
}

// deno-lint-ignore no-explicit-any
type Db = any;

/** Keep it. Tried twice; never throws, never holds up the answer. */
export async function saveUserInput(db: Db, args: { traceId: string; userId: string; input: UserInput }): Promise<boolean> {
  const row = { trace_id: args.traceId, user_id: args.userId, place: args.input.place, words: args.input.words };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { error } = await db.from("user_inputs").upsert(row, { onConflict: "trace_id", ignoreDuplicates: true });
      if (!error) return true;
      console.log("[ai-coach] user input not saved:", String(error.message ?? error).slice(0, 200));
    } catch (e) {
      console.log("[ai-coach] user input save threw:", String(e).slice(0, 200));
    }
  }
  return false;
}
