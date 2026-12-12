// A drawn picture in Drona's reply, for a point about form that a clip and
// words do not make clear: an elbow angle, a hand position, wrong against
// right side by side.
//
// Drona calls draw_form_picture. The server has Google's image model draw it,
// then a second Google model looks at the picture and says whether it shows
// what was asked in a position a coach would accept. A picture that fails is
// never shown: the tool tells Drona there is none, and the words carry it.
//
// The check is not optional. On 2026-12-12 about half of nine test pictures
// were wrong or useless (a bar tilted across the belly under a green tick; a
// "wrong" and a "right" figure in the same position). gemini-3.8-flash is the
// best judge we tried, but not a steady one: asked three times about the same
// weak picture it passed it twice. The clearly good ones passed every time. So
// CHECKS reads run side by side and all must say yes. It is a small set, and a
// weak picture can still get through. When Drona draws at all is measured by
// scripts/form-reply-eval/run.mts.
//
// About $0.07 and 25 to 35 seconds a picture. The day cap is FORM_PICTURE_LIMITS.
//
// The reply carries the picture as a fence only the server writes:
//
//   ```picture
//   {"id":"<uuid>","caption":"Elbows about 45 degrees from your sides"}
//   ```
//
// The app builds the address from the id and its own project address, so a
// fence can never point at another site. The fence is hidden again before the
// chat goes back to the model (hidePictures): with no example to copy, Drona
// does not write one.
//
// No Deno globals, and no IO but what the caller passes in.

const API = "https://generativelanguage.googleapis.com/v1beta/models";

export const FORM_PICTURE_TOOL_NAME = "draw_form_picture";
export const FORM_PICTURE_BUCKET = "form-pictures";
export const FORM_PICTURE_MODEL = "gemini-nano-banana-3";
export const FORM_PICTURE_CHECK_MODEL = "gemini-3.8-flash";
/** Separate reads of one picture; a single no hides it. */
export const CHECKS = 3;
const DRAW_TIMEOUT_MS = 45_000;
const CHECK_TIMEOUT_MS = 25_000;
/** The bucket takes up to 5 MB; a 1K picture is about 0.4 MB. */
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_EXERCISE = 80;
const MAX_SHOW = 600;
const MAX_CAPTION = 140;

export const FORM_PICTURE_TOOL = {
  name: FORM_PICTURE_TOOL_NAME,
  description:
    "Draw one picture that explains a point about exercise form, and show it in your reply. It takes about half a minute. A second model checks the picture; if it came out wrong, nothing is shown and the result says so. At most one per reply.",
  input_schema: {
    type: "object" as const,
    properties: {
      exercise: { type: "string", description: "The exercise's plain name, e.g. Barbell Bench Press." },
      show: {
        type: "string",
        description:
          "What the picture must make clear, in concrete body positions: the camera side, the moment of the movement, and the joint or hand position that matters. For a comparison, say what the wrong figure does on the left and what the right one does on the right. No words or labels: the picture has none. Nothing about the user: no name, age, weight, injury or other personal detail.",
      },
      caption: { type: "string", description: "One short line for under the picture: the point to look at." },
    },
    required: ["exercise", "show", "caption"],
  },
};

export const FORM_PICTURE_BEHAVIOR = `<drawing_form>
You can draw one picture with draw_form_picture. The clip already shows how a whole exercise moves. Draw only for what a clip and two sentences do not make clear: a joint angle, a hand or foot position, a wrong and a right position side by side, or when the user asks for a picture or a drawing.
- Write your answer in words first, then call the tool. It takes about half a minute, and the words are what the user trains by.
- One picture per reply. Put nothing about the user in it.
- When the result says it was not drawn, carry on in words, or add a clip. Do not mention a failed picture unless the user asked for one; then say in one line that it did not come out right and give them the words.
- When it was drawn, it is already in your reply, below your words. Add at most one short line after it.
- Not for pain or an injury. Those need the right words, not a picture.
</drawing_form>`;

export interface DrawInput {
  exercise: string;
  show: string;
  caption: string;
}

const oneLine = (v: unknown, max: number) =>
  (typeof v === "string" ? v : "").replace(/\s+/g, " ").replace(/`/g, "'").trim().slice(0, max).trim();

export function readDrawInput(raw: Record<string, unknown> | null | undefined): DrawInput | null {
  const exercise = oneLine(raw?.exercise, MAX_EXERCISE);
  const show = oneLine(raw?.show, MAX_SHOW);
  if (!exercise || !show) return null;
  return { exercise, show, caption: oneLine(raw?.caption, MAX_CAPTION) || exercise };
}

export function drawPrompt(i: DrawInput): string {
  return "A clean instructional fitness illustration on a plain white background. One adult in plain grey training clothes, "
    + "realistic body proportions, correct anatomy, level and physically possible equipment, matte 3D-render look, soft even light. "
    + "No words, letters, numbers, logos or watermarks anywhere in the picture. "
    + "If two positions are compared, draw two figures side by side with a clear, easy to see difference: "
    + "the wrong one on the left with a small red cross, the right one on the right with a small green tick. "
    + `Exercise: ${i.exercise}. Show: ${i.show}`;
}

export function checkPrompt(i: DrawInput): string {
  return `You check a drawn exercise picture before a beginner sees it. A wrong picture can get someone hurt, so when you are not sure, fail it.
Exercise: ${i.exercise}
It must show: ${i.show}
First describe what each figure's joints and the equipment actually do in this picture. Then judge:
- matches: every figure shows the position asked for, and a wrong/right pair differs clearly in exactly the asked way.
- safe: any figure shown as correct is in a position a good coach would accept, with level, physically possible equipment and normal anatomy. The body is where that exercise puts it (lying, hinged, standing) and the bar or handle is where that moment of the lift puts it.
- clear: a beginner sees the point within two seconds on a phone. In a wrong/right pair the two bodies must look obviously different, not a few degrees apart.
Answer with JSON only: {"seen": string, "matches": boolean, "safe": boolean, "clear": boolean}`;
}

export interface GeminiUse {
  model: string;
  input_tokens: number;
  /** Text, thinking and picture tokens, each at its own price (see usdOf). */
  text_tokens: number;
  image_tokens: number;
  latency_ms: number;
}

/** Dollars per 1M tokens, from Google's price page on 2026-12-12 (standard
 *  tier). gemini-3.8-flash doubles on 2027-01-01. */
function priceOf(model: string, now: Date): { input: number; text: number; image: number } | null {
  if (model === FORM_PICTURE_MODEL) return { input: 1.5, text: 7.5, image: 30 };
  if (model === FORM_PICTURE_CHECK_MODEL) {
    const x = now >= new Date("2027-01-01T00:00:00Z") ? 2 : 1;
    return { input: 0.75 * x, text: 3.75 * x, image: 0 };
  }
  return null;
}

export function usdOf(use: GeminiUse, now: Date): number {
  const p = priceOf(use.model, now);
  if (!p) return 0;
  return (use.input_tokens * p.input + use.text_tokens * p.text + use.image_tokens * p.image) / 1e6;
}

export interface FormPictureDeps {
  apiKey: string;
  fetchFn?: typeof fetch;
  model?: string;
  checkModel?: string;
  /** One slot of the user's day, taken before any paid call. */
  reserve: () => Promise<{ ok: true } | { ok: false; reason: string }>;
  /** Gives that slot back: Google refused the draw, so nothing was paid. */
  release?: () => Promise<void>;
  /** Saves the picture under this name. Throws or returns false when it could not. */
  store: (name: string, bytes: Uint8Array, mime: string) => Promise<boolean>;
  log?: (use: GeminiUse, step: "draw" | "check", ok: boolean) => void;
  newId?: () => string;
  /** The wait before a failed check is asked again. */
  retryMs?: number;
}

export type DrawResult =
  | { ok: true; id: string; caption: string }
  | { ok: false; reason: "bad_input" | "limit" | "draw_failed" | "check_failed" | "rejected" | "store_failed"; detail?: string };

interface Part {
  text?: string;
  thought?: boolean;
  inlineData?: { mimeType?: string; data?: string };
}

async function callGemini(
  deps: FormPictureDeps,
  model: string,
  body: Record<string, unknown>,
  timeoutMs: number,
): Promise<{ ok: true; parts: Part[]; use: GeminiUse } | { ok: false; error: string; refused?: boolean }> {
  const t0 = Date.now();
  const ctl = new AbortController();
  // Covers the body too: a picture arrives as one large JSON body.
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await (deps.fetchFn ?? fetch)(`${API}/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": deps.apiKey },
      body: JSON.stringify(body),
      signal: ctl.signal,
    });
    if (!res.ok) return { ok: false, refused: true, error: `${res.status} ${(await res.text()).slice(0, 160)}` };
    // deno-lint-ignore no-explicit-any
    const data = await res.json() as any;
    const u = data?.usageMetadata ?? {};
    // deno-lint-ignore no-explicit-any
    const image = (u.candidatesTokensDetails ?? []).find((d: any) => d?.modality === "IMAGE")?.tokenCount ?? 0;
    return {
      ok: true,
      parts: data?.candidates?.[0]?.content?.parts ?? [],
      use: {
        model,
        input_tokens: u.promptTokenCount ?? 0,
        text_tokens: Math.max(0, (u.candidatesTokenCount ?? 0) - image) + (u.thoughtsTokenCount ?? 0),
        image_tokens: image,
        latency_ms: Date.now() - t0,
      },
    };
  } catch (e) {
    return { ok: false, error: ctl.signal.aborted ? `timeout ${timeoutMs}ms` : String(e).slice(0, 160) };
  } finally {
    clearTimeout(timer);
  }
}

function bytesOf(base64: string): Uint8Array {
  const bin = atob(base64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const PICTURE_TYPES = new Set(["image/jpeg", "image/png"]);

/** All three must be a real true: a missing or garbled answer is a no. */
export function pictureApproved(text: string): boolean {
  const m = /\{[\s\S]*\}/.exec(text);
  if (!m) return false;
  try {
    const v = JSON.parse(m[0]);
    return v?.matches === true && v?.safe === true && v?.clear === true;
  } catch {
    return false;
  }
}

/** Draw, check, save. Never throws: every way it can go wrong is a reason. */
export async function drawFormPicture(
  raw: Record<string, unknown> | null | undefined,
  deps: FormPictureDeps,
): Promise<DrawResult> {
  const input = readDrawInput(raw);
  if (!input) return { ok: false, reason: "bad_input" };
  try {
    const slot = await deps.reserve();
    if (!slot.ok) return { ok: false, reason: "limit", detail: slot.reason };

    const drawn = await callGemini(deps, deps.model ?? FORM_PICTURE_MODEL, {
      contents: [{ parts: [{ text: drawPrompt(input) }] }],
      generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "4:3" } },
    }, DRAW_TIMEOUT_MS);
    if (!drawn.ok) {
      // Google does not bill an error status. A timeout or a lost connection
      // may still be billed, so that slot stays used.
      if (drawn.refused) {
        try { await deps.release?.(); } catch { /* the slot stays used */ }
      }
      return { ok: false, reason: "draw_failed", detail: drawn.error };
    }
    const pic = drawn.parts.find((p) => p.inlineData?.data && !p.thought)?.inlineData;
    const mime = pic?.mimeType ?? "";
    deps.log?.(drawn.use, "draw", !!pic);
    if (!pic?.data || !PICTURE_TYPES.has(mime)) return { ok: false, reason: "draw_failed", detail: `no picture (${mime || "none"})` };
    // Four base64 letters hold three bytes: too big is known before decoding.
    if (pic.data.length > Math.ceil(MAX_BYTES / 3) * 4) return { ok: false, reason: "draw_failed", detail: "over 5 MB" };
    const bytes = bytesOf(pic.data);
    if (bytes.length === 0 || bytes.length > MAX_BYTES) return { ok: false, reason: "draw_failed", detail: `${bytes.length} bytes` };

    const check = () =>
      callGemini(deps, deps.checkModel ?? FORM_PICTURE_CHECK_MODEL, {
        contents: [{ parts: [{ inlineData: { mimeType: mime, data: pic.data } }, { text: checkPrompt(input) }] }],
        generationConfig: { responseMimeType: "application/json" },
      }, CHECK_TIMEOUT_MS);
    const checks = await Promise.all(Array.from({ length: CHECKS }, async () => {
      const first = await check();
      // The picture is paid for and one of the user's few a day: a busy Google
      // gets a second ask. Not after a timeout, the user has waited enough.
      if (first.ok || first.error.startsWith("timeout")) return first;
      await new Promise((r) => setTimeout(r, deps.retryMs ?? 1_000));
      return check();
    }));
    let failed: DrawResult | null = null;
    for (const checked of checks) {
      if (!checked.ok) { failed ??= { ok: false, reason: "check_failed", detail: checked.error }; continue; }
      const verdict = checked.parts.filter((p) => !p.thought).map((p) => p.text ?? "").join("");
      const good = pictureApproved(verdict);
      deps.log?.(checked.use, "check", good);
      if (!good) failed ??= { ok: false, reason: "rejected", detail: verdict.slice(0, 300) };
    }
    if (failed) return failed;

    const id = (deps.newId ?? (() => crypto.randomUUID()))();
    // The id alone, no extension: the stored content type says what it is.
    const stored = await deps.store(id, bytes, mime);
    return stored ? { ok: true, id, caption: input.caption } : { ok: false, reason: "store_failed" };
  } catch (e) {
    return { ok: false, reason: "store_failed", detail: String(e).slice(0, 160) };
  }
}

/** What Drona reads back. Never the id: nothing for him to copy into a reply. */
export function drawToolResult(r: DrawResult): Record<string, unknown> {
  if (r.ok) return { drawn: true, note: "The picture is in your reply now, below your words." };
  if (r.reason === "limit") return { drawn: false, note: "No more pictures for this user right now. Explain it in words, or add a clip." };
  if (r.reason === "bad_input") return { drawn: false, note: "Give exercise and show." };
  return { drawn: false, note: "The picture did not come out right, so it is not shown. Explain it in words, or add a clip." };
}

/** The fence the app draws (lib/coachBlocks.ts). */
export function pictureFence(p: { id: string; caption: string }): string {
  return `\`\`\`picture\n${JSON.stringify({ id: p.id, caption: p.caption })}\n\`\`\``;
}

const PICTURE_FENCE = /```picture[ \t]*\n([\s\S]*?)\n?```/g;

/** A past reply as the model reads it: what the picture showed, not the fence. */
export function hidePictures(content: string): string {
  if (!content.includes("```picture")) return content;
  return content.replace(PICTURE_FENCE, (_m, inner: string) => {
    let caption = "";
    try { caption = oneLine(JSON.parse(inner)?.caption, MAX_CAPTION); } catch { /* an old or cut fence */ }
    return caption ? `(The user saw your drawing here: ${caption})` : "(The user saw your drawing here.)";
  });
}
