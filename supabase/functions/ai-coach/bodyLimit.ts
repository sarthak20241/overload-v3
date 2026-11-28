// A request body read through a byte cap, then parsed as JSON.
//
// ai-coach reads every body before it knows who is asking or what they want
// (the anonymous onboarding path reads it before the sign-in check). Plain
// `req.json()` buffers a body of any size, so one huge request could fill the
// worker's memory before any check runs. This stops reading at the cap.
//
// Pure apart from the Request it is given; no Deno globals.

/** The largest body ai-coach reads: two photos at the photo read's own cap
 *  (2,000,000 bytes each decoded, about 5.33 MB as base64) plus a note, the
 *  card and the turns. Every other mode sends a few KB. */
export const AI_COACH_MAX_BODY_BYTES = 7_000_000;

export type JsonBody =
  | { ok: true; value: unknown }
  | { ok: false; status: 400 | 413; error: string };

export async function readJsonLimited(req: Request, maxBytes: number = AI_COACH_MAX_BODY_BYTES): Promise<JsonBody> {
  // A declared length over the cap is refused before a byte is read. It is
  // only a claim, so the read below counts the bytes too.
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    return { ok: false, status: 413, error: "body_too_large" };
  }
  if (!req.body) return { ok: false, status: 400, error: "empty_body" };
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return { ok: false, status: 413, error: "body_too_large" };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400, error: "body_unreadable" };
  }
  if (total === 0) return { ok: false, status: 400, error: "empty_body" };
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.byteLength;
  }
  try {
    return { ok: true, value: JSON.parse(new TextDecoder().decode(bytes)) };
  } catch {
    return { ok: false, status: 400, error: "invalid_json" };
  }
}
