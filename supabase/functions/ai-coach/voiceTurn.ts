// Talk mode (the app's hands-free Drona chat): a spoken turn.
//
// The app sends `voice: true` on a chat turn the user spoke in talk mode. That
// turn runs on Haiku 5.5, not Sonnet 5.5, with a short-reply instruction, and
// no drawn blocks (nothing on screen is read out). Measured live 2026-11-29
// with Drona's real prompt: about $0.0004 a reply on Haiku with the ~24K-token
// context read from cache (about $0.003 on a cold cache), against an
// estimated $0.05 a reply on Sonnet.
//
// Only plain streamed chat. A build (force_tool) or any other mode (live
// workout edits, refine, discuss) keeps Sonnet and its long budgets: those
// turns write plans and workouts, not a few spoken sentences. An app that
// does not send the flag, or a server without this file, gets today's chat.

import { SONNET_MODEL, SONNET_SETTINGS } from "../_shared/sonnet.ts";

export const VOICE_MODEL = "claude-haiku-5-5";

/** 2 or 3 spoken sentences are well under 200 tokens; the rest is room for a
 *  tool call (propose_targets, a details fetch) and the odd longer answer. */
export const VOICE_MAX_TOKENS = 700;

export const VOICE_REPLY_BLOCK =
  "This turn is spoken. The user talked to you in talk mode, and your reply is read aloud by a voice. " +
  "Answer in 2 or 3 short sentences of plain speech, like a coach talking at the gym: the one thing that matters most, then the next step. " +
  "Stop there. Do not add an offer to say more or to put details in the chat. " +
  "No lists, tables, markdown, headings, links, charts or blocks: none of it can be heard. " +
  "Say numbers the way people say them (80 kilos for 8 reps). " +
  "Go longer only when the user asks for more detail, or when a short answer would be wrong or unsafe, " +
  "for example pain, an injury or a medical question. Even then keep it to about 6 sentences.";

/** A spoken turn: the app's flag on a streamed, plain chat turn. */
export function isVoiceTurn(body: unknown, mode: string, forceTool: string | null): boolean {
  if (!body || typeof body !== "object") return false;
  const b = body as { voice?: unknown; stream?: unknown };
  return b.voice === true && b.stream === true && mode === "chat" && !forceTool;
}

/** The request settings for `model`. Sonnet's between_tools thinking is a 400
 *  on Haiku, so each model gets its own; Haiku runs its default adaptive
 *  thinking at low effort, for a fast spoken answer. */
export function modelSettings(model: string): Record<string, unknown> {
  if (model === SONNET_MODEL) return SONNET_SETTINGS;
  if (model === VOICE_MODEL) return { output_config: { effort: "low" } };
  return {};
}

/** The system blocks with the spoken-reply instruction after them, so the
 *  cached prefix (static prompt, user context) stays the same. */
export function withVoiceBlock(system: unknown): unknown[] {
  return [...(system as unknown[]), { type: "text", text: VOICE_REPLY_BLOCK }];
}
