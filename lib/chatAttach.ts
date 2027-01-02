/**
 * The Drona chat box (components/ai/AICoachModal.tsx ChatScreen): a paperclip
 * on the left (camera, photo library, PDF), the text, and ONE round button on
 * the right: the mic while there is nothing to send, send once there is, stop
 * while Drona replies. Same rule as the food box (lib/foodBoxRow roundSlot).
 *
 * Files go with the message being sent only, as `attachments` beside
 * `messages` (supabase/functions/ai-coach/chatAttachments.ts has the server's
 * caps, kept equal here). Older turns go back as words, with a short note
 * that a file was sent, so Drona knows one was there. Nothing is kept: the
 * base64 is dropped once the turn is sent; the chat keeps only the kind, the
 * name and the local file for the picture in the bubble.
 *
 * No imports, so Deno can test it directly: deno test lib/chatAttach.test.ts
 */

/** PostHog flag for the paperclip. Off until the ai-coach function that
 *  reads attachments is deployed: an older server would drop the files and
 *  answer the words alone. */
import { tr } from './i18n.ts';
export const CHAT_ATTACH_FLAG = 'chat-attachments';
export const CHAT_ATTACH_FLAG_FALLBACK = 'off';

/** Equal to CHAT_ATTACH_MAX_FILES / CHAT_ATTACH_MAX_TOTAL_BYTES on the server. */
export const CHAT_ATTACH_MAX_FILES = 4;
export const CHAT_ATTACH_MAX_TOTAL_BYTES = 4_500_000;

export type ChatFileKind = 'image' | 'pdf';

/** A file waiting in the box, ready to send. */
export interface PendingChatFile {
  /** Local id for the chip. */
  id: string;
  kind: ChatFileKind;
  media_type: 'image/jpeg' | 'application/pdf';
  /** Base64, no data: prefix. */
  data: string;
  bytes: number;
  /** Local file, for the thumbnail. */
  uri: string;
  /** A PDF's file name. */
  name?: string;
}

/** What a sent message keeps of its files (persisted with the chat). */
export interface SentChatFile {
  kind: ChatFileKind;
  uri?: string;
  name?: string;
}

/** The flag says the paperclip shows. */
export function attachShows(flag: string | null): boolean {
  return flag === 'on' || flag === 'true' || flag === 'test';
}

/** Base64 length to bytes. */
export function base64Bytes(b64: string): number {
  if (!b64) return 0;
  const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.floor((b64.length / 4) * 3) - pad;
}

/** Can one more file of this size go in? */
export function canAddFile(files: { bytes: number }[], bytes: number): 'ok' | 'too_many' | 'too_large' {
  if (files.length >= CHAT_ATTACH_MAX_FILES) return 'too_many';
  const total = files.reduce((n, f) => n + f.bytes, 0) + bytes;
  return total > CHAT_ATTACH_MAX_TOTAL_BYTES ? 'too_large' : 'ok';
}

export const ATTACH_COPY = {
  menuTitle: tr('Add to your message'),
  camera: tr('Take photo'),
  library: tr('Choose photo'),
  document: tr('Choose PDF'),
  cancel: tr('Cancel'),
  tooMany: tr('Up to {CHAT_ATTACH_MAX_FILES} files in one message.', { CHAT_ATTACH_MAX_FILES }),
  tooLarge: tr('That is too big to send. Try a smaller file.'),
  failed: tr("I couldn't open that file. Photos and PDFs work."),
  cameraOff: tr('The camera is off for Overload. Turn it on in Settings to take a photo.'),
  removeLabel: tr('Remove file'),
  attachLabel: tr('Add a photo or PDF'),
  sendFailed: tr("I couldn't read that file. A PDF with a password or a very long one may not open. Try a photo of the page."),
} as const;

/** The words for a refused request that carried files, or null for the
 *  normal error path. The server's 400 says what was wrong (its own words,
 *  ai-coach/chatAttachments.ts attachRefusal); a 413 is the body cap. */
export function attachHttpMessage(status: number, body: string, hadFiles: boolean): string | null {
  if (!hadFiles) return null;
  if (status === 413) return ATTACH_COPY.tooLarge;
  if (status !== 400) return null;
  try {
    const e = (JSON.parse(body) as { error?: unknown }).error;
    return typeof e === 'string' && e.trim() ? e : ATTACH_COPY.failed;
  } catch {
    return ATTACH_COPY.failed;
  }
}

/** A turn with files that failed with the generic line most likely failed on
 *  the file (the model refuses an encrypted or too-long PDF): say that.
 *  Offline, signed out and busy keep their own words. */
export function fileTurnError(message: string, generic: string, hadFiles: boolean): string {
  return hadFiles && message === generic ? ATTACH_COPY.sendFailed : message;
}

/** There is something to send: words, or a file. */
export function hasSendable(text: string, files: unknown[]): boolean {
  return text.trim().length > 0 || files.length > 0;
}

/** The round button on the right of the chat box. */
export function chatRoundSlot(s: {
  loading: boolean;
  hasSendable: boolean;
  micAvailable: boolean;
  micBusy: boolean;
  /** Words typed while Drona replies send once the reply ends, instead of the
   *  button turning into stop under the thumb (Dec 21: a user typed her answer
   *  mid-reply and her tap stopped it, five times, so no card ever arrived). */
  queue?: boolean;
}): 'stop' | 'mic' | 'send' | 'queue' {
  if (s.loading) return s.queue && s.hasSendable ? 'queue' : 'stop';
  if (!s.micAvailable) return 'send';
  // A clip in progress keeps the mic: swapping it out would end the clip.
  if (s.micBusy) return 'mic';
  return s.hasSendable ? 'send' : 'mic';
}

/** The `attachments` field of the request. */
export function attachmentsPayload(files: PendingChatFile[]): Array<{ type: ChatFileKind; media_type: string; data: string; name?: string }> {
  return files.map((f) => ({ type: f.kind, media_type: f.media_type, data: f.data, ...(f.name ? { name: f.name } : {}) }));
}

/** What the sent message keeps: no base64. */
export function sentFiles(files: PendingChatFile[]): SentChatFile[] {
  return files.map((f) => ({ kind: f.kind, uri: f.uri, ...(f.name ? { name: f.name } : {}) }));
}

/** An older turn's words, with a note of the files it carried. The files
 *  themselves are not sent again. */
export function turnTextWithFiles(content: string, files: SentChatFile[] | undefined): string {
  if (!files || files.length === 0) return content;
  const photos = files.filter((f) => f.kind === 'image').length;
  const pdfs = files.filter((f) => f.kind === 'pdf');
  const parts: string[] = [];
  if (photos) parts.push(photos === 1 ? 'a photo' : `${photos} photos`);
  for (const p of pdfs) parts.push(p.name ? `a PDF (${p.name})` : 'a PDF');
  const note = `[Sent ${parts.join(' and ')}. It is not shown again.]`;
  return content.trim() ? `${content}\n${note}` : note;
}

/** What a file-only message shows as its words in the chat (empty: only the
 *  thumbnails show). */
export function shownWords(content: string): string {
  return content.trim();
}
