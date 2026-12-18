/**
 * Drona chat attachments: photos and PDFs the user adds to the message they
 * send (the paperclip in the chat box, components/ai/AICoachModal.tsx).
 *
 * The app sends them as `attachments` beside `messages`, for the turn being
 * sent only (older turns go back as words). They become image and document
 * blocks on the LAST user turn, before its words, and nowhere else. A request
 * with no attachments is exactly today's.
 *
 * Cost: the blocks stay in the conversation for every tool-loop step of this
 * turn, so each step pays for them again (as any long user turn does).
 *
 * Nothing is kept: the files live only inside this request's model call. The
 * base64 never goes in a trace or a log (attachmentTraceView).
 *
 * Pure, no imports. Tested in chatAttachments.test.ts.
 */

/** At most this many files per message. */
export const CHAT_ATTACH_MAX_FILES = 4;
/** All files together, decoded. The body cap is 7 MB (bodyLimit.ts) and
 *  base64 adds a third: 4.5 MB of files is 6 MB, which leaves about 1 MB for
 *  the words and the chat history. */
export const CHAT_ATTACH_MAX_TOTAL_BYTES = 4_500_000;
/** Words the model gets when the user sent only a file. */
export const NO_WORDS_TEXT = "(The user sent this with no message. Say what you see that matters for their training or food, and ask what they want to know.)";

type ImageType = "image/jpeg" | "image/png" | "image/webp";

export type ChatFile =
  | { type: "image"; media_type: ImageType; data: string; bytes: number }
  | { type: "pdf"; media_type: "application/pdf"; data: string; bytes: number; name?: string };

export type AttachGate =
  | { kind: "none" }
  | { kind: "bad"; error: "mode" | "too_many" | "type" | "data" | "too_large" }
  | { kind: "files"; files: ChatFile[] };

const ATTACH_MODES = new Set(["chat", "live_workout"]);
const IMAGE_TYPES = new Set<string>(["image/jpeg", "image/png", "image/webp"]);
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** What the first bytes say the file is. */
function sniff(b64: string): ImageType | "application/pdf" | null {
  let head: string;
  try {
    head = atob(b64.slice(0, 16));
  } catch {
    return null;
  }
  const c = (i: number) => head.charCodeAt(i);
  if (c(0) === 0xff && c(1) === 0xd8 && c(2) === 0xff) return "image/jpeg";
  if (c(0) === 0x89 && head.slice(1, 4) === "PNG") return "image/png";
  if (head.slice(0, 4) === "RIFF" && head.slice(8, 12) === "WEBP") return "image/webp";
  if (head.slice(0, 5) === "%PDF-") return "application/pdf";
  return null;
}

/** Read `attachments` off a coach chat body. Never throws. */
export function readChatAttachments(body: Record<string, unknown>, mode: string): AttachGate {
  const raw = body?.attachments;
  if (!Array.isArray(raw) || raw.length === 0) return { kind: "none" };
  if (!ATTACH_MODES.has(mode)) return { kind: "bad", error: "mode" };
  if (raw.length > CHAT_ATTACH_MAX_FILES) return { kind: "bad", error: "too_many" };
  const files: ChatFile[] = [];
  let total = 0;
  for (const r of raw) {
    const o = (r && typeof r === "object" ? r : {}) as Record<string, unknown>;
    const isImage = o.type === "image" && typeof o.media_type === "string" && IMAGE_TYPES.has(o.media_type);
    const isPdf = o.type === "pdf" && o.media_type === "application/pdf";
    if (!isImage && !isPdf) return { kind: "bad", error: "type" };
    const data = o.data;
    if (typeof data !== "string" || data.length < 16 || data.length % 4 !== 0) return { kind: "bad", error: "data" };
    const pad = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
    const bytes = (data.length / 4) * 3 - pad;
    total += bytes;
    if (total > CHAT_ATTACH_MAX_TOTAL_BYTES) return { kind: "bad", error: "too_large" };
    if (!BASE64.test(data)) return { kind: "bad", error: "data" };
    if (sniff(data) !== o.media_type) return { kind: "bad", error: "type" };
    if (isImage) {
      files.push({ type: "image", media_type: o.media_type as ImageType, data, bytes });
    } else {
      const name = typeof o.name === "string" ? o.name.trim().slice(0, 120) : "";
      files.push({ type: "pdf", media_type: "application/pdf", data, bytes, ...(name ? { name } : {}) });
    }
  }
  return { kind: "files", files };
}

/** The user's words a refused attachment gets back, in Drona's voice. */
export function attachRefusal(error: Exclude<AttachGate, { kind: "none" | "files" }>["error"]): string {
  switch (error) {
    case "too_many": return `I can take up to ${CHAT_ATTACH_MAX_FILES} files in one message. Send fewer and try again.`;
    case "too_large": return "Those files are too big for one message. Try one at a time, or a smaller PDF.";
    case "mode": return "I can only look at files in our chat. Send it there.";
    default: return "I couldn't open that file. Photos and PDFs work.";
  }
}

type Msg = { role: string; content: string | unknown[] };

/** The conversation with the files on the last user turn, before its words. */
export function withAttachments<T extends Msg>(messages: T[], files: ChatFile[]): Array<Omit<T, "content"> & { content: string | unknown[] }> {
  if (files.length === 0) return messages;
  let last = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "user") { last = i; break; }
  }
  if (last < 0) return messages;
  const m = messages[last];
  const words = typeof m.content === "string" ? m.content.trim() : "";
  const blocks: unknown[] = files.map((f) =>
    f.type === "image"
      ? { type: "image", source: { type: "base64", media_type: f.media_type, data: f.data } }
      : { type: "document", source: { type: "base64", media_type: f.media_type, data: f.data }, ...(f.name ? { title: f.name } : {}) }
  );
  if (Array.isArray(m.content)) blocks.push(...m.content);
  else blocks.push({ type: "text", text: words || NO_WORDS_TEXT });
  return messages.map((x, i) => (i === last ? { ...x, content: blocks } : x));
}

/** What the trace keeps: kinds and sizes, never the file. */
export function attachmentTraceView(files: ChatFile[]): Array<{ type: string; media_type: string; bytes: number }> {
  return files.map((f) => ({ type: f.type, media_type: f.media_type, bytes: f.bytes }));
}
