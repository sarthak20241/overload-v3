// Run with: deno test --allow-all supabase/functions/ai-coach/bodyLimit.test.ts
//
// ai-coach reads every request body before it knows who is asking or what
// they want. A body is now read through a byte cap, so one huge request cannot
// fill the worker's memory before any check runs.

import { assert, assertEquals } from "jsr:@std/assert@1";
import { AI_COACH_MAX_BODY_BYTES, readJsonLimited } from "./bodyLimit.ts";

const post = (body: BodyInit | null, headers: Record<string, string> = {}) =>
  new Request("https://x.test/fn", { method: "POST", body, headers: { "Content-Type": "application/json", ...headers } });

Deno.test("body: a normal JSON body is read as before", async () => {
  const r = await readJsonLimited(post(JSON.stringify({ mode: "parse_meal", text: "2 eggs" })), 1000);
  assert(r.ok);
  assertEquals(r.value, { mode: "parse_meal", text: "2 eggs" });
});

Deno.test("body: the cap leaves room for two photos at the server's own per-image cap", () => {
  // 2 images x 2,000,000 bytes decoded is about 5.33 MB as base64, plus the rest.
  assert(AI_COACH_MAX_BODY_BYTES >= 6_000_000);
  assert(AI_COACH_MAX_BODY_BYTES <= 10_000_000);
});

Deno.test("body: a body over the cap is refused with 413, and reading stops at the cap", async () => {
  let pulled = 0;
  const chunk = new Uint8Array(1000).fill(65);
  const endless = new ReadableStream<Uint8Array>({
    pull(c) {
      pulled += chunk.length;
      c.enqueue(chunk);
    },
  });
  const r = await readJsonLimited(post(endless), 10_000);
  assert(!r.ok);
  assertEquals(r.status, 413);
  // It stopped soon after the cap, not at the end of an endless stream.
  assert(pulled <= 20_000, `read ${pulled} bytes`);
});

Deno.test("body: a declared length over the cap is refused before reading", async () => {
  let pulled = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(c) {
      pulled += 1;
      c.enqueue(new Uint8Array(10));
      c.close();
    },
  }, { highWaterMark: 0 }); // no pull until someone reads
  // Deno's Request drops a hand-set Content-Length, so the request is built
  // by hand here, as a client's would arrive.
  const req = { headers: new Headers({ "content-length": "999999999" }), body } as unknown as Request;
  const r = await readJsonLimited(req, 10_000);
  assert(!r.ok);
  assertEquals(r.status, 413);
  assertEquals(pulled, 0);
});

Deno.test("body: bad JSON or an empty body is a 400, as before", async () => {
  for (const body of ["{not json", "", null]) {
    const r = await readJsonLimited(post(body), 1000);
    assert(!r.ok, String(body));
    assertEquals(r.status, 400);
  }
});
