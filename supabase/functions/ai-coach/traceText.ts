// The words on a coach_traces row. Each message keeps a 200-character preview
// (the admin lists read it) and, since migration
// 20261202100000_coach_traces_full_text, the whole text: the person's message
// in user_message and Drona's answer in response_text. A cap stops a runaway
// body; real messages are far below it (the app caps typed text at a few
// thousand letters).

export const PREVIEW_MAX_CHARS = 200;
export const FULL_TEXT_MAX_CHARS = 20_000;

export function preview(text: string | null | undefined): string | null {
  if (!text) return null;
  return text.length > PREVIEW_MAX_CHARS ? text.slice(0, PREVIEW_MAX_CHARS) : text;
}

function full(text: string | null | undefined): string | null {
  if (!text) return null;
  return text.length > FULL_TEXT_MAX_CHARS ? text.slice(0, FULL_TEXT_MAX_CHARS) : text;
}

export interface TraceText {
  last_user_message_preview: string | null;
  response_preview: string | null;
  user_message?: string | null;
  response_text?: string | null;
}

/**
 * The person's own words inside a turn the app wrote, or null. A chat opened
 * from the dashboard's "change today" box carries what they typed as one fact
 * of the hidden turn (lib/coachTopic.ts todayEditTopic). The rest of that turn
 * is app text and never counts as theirs.
 */
export function boxWords(turn: unknown): string | null {
  if (typeof turn !== "string") return null;
  return /^- They wrote this in the box: "(.+)"$/m.exec(turn)?.[1].trim() || null;
}

/** The person's message: whole text and preview, set together. */
export function setTraceUserMessage(trace: TraceText, text: string | null | undefined): void {
  trace.last_user_message_preview = preview(text);
  trace.user_message = full(text);
}

/** Drona's answer: whole text and preview, set together. */
export function setTraceResponse(trace: TraceText, text: string | null | undefined): void {
  trace.response_preview = preview(text);
  trace.response_text = full(text);
}
