// deno test --allow-all --no-check --unstable-sloppy-imports --import-map=lib/directFetchRetry.test-import-map.json lib/planChangeRequest.test.ts
//
// A plan card whose answer never arrives. On 2026-12-30 the server saved the
// day and answered 200, but the phone had stopped waiting at 10 s and the card
// said "Not set. No connection". Now the saved days are read first.

import { assertEquals } from "jsr:@std/assert@1";
import { FakeTime } from "jsr:@std/testing@1/time";
import { tokens } from "./test-shims/supabase.ts";
import { requestPlanChange } from "./dailySuggestion.ts";

const changes = [{ day: "2026-12-30", action: "rest" as const }];
const SAVED = { data: [{ day: "2026-12-30", kind: "rest", routine_id: null, workout: null }], error: null };
const EMPTY = { data: [], error: null };
const DOWN = { data: null, error: { message: "Network request failed" } };

/** planned_days as the phone reads it: one answer per read, the last one repeats. */
function fakeDb(...answers: unknown[]) {
  const db = { reads: 0, from: () => query };
  const query = {
    select: () => query, eq: () => query, in: () => query,
    abortSignal: () => Promise.resolve(answers[Math.min(db.reads++, answers.length - 1)]),
  };
  // deno-lint-ignore no-explicit-any
  return db as any;
}

const realFetch = globalThis.fetch;
/** Tap the card with `fetch` faked, and let `seconds` go by. */
async function tap(fetchFake: (init: RequestInit) => Promise<Response>, db: unknown, seconds: number, clerkId: string | null = "u1") {
  using time = new FakeTime();
  tokens.cached = "good";
  globalThis.fetch = ((_url: string, init: RequestInit) => fetchFake(init)) as typeof fetch;
  try {
    let got: unknown = "still waiting";
    // deno-lint-ignore no-explicit-any
    const done = requestPlanChange(db as any, clerkId, "Asia/Kolkata", changes).then((r) => { got = r; });
    for (let s = 0; s < seconds; s++) await time.tickAsync(1000);
    if (got !== "still waiting") await done;
    return got;
  } finally {
    globalThis.fetch = realFetch;
  }
}

const reply = () => new Response(JSON.stringify({ planned: [], saved: false, suggestion: null }), { status: 200 });
const never = (init: RequestInit) =>
  new Promise<Response>((_, reject) => init.signal!.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))));
const after = (ms: number) => (init: RequestInit) =>
  Promise.race([never(init), new Promise<Response>((r) => setTimeout(() => r(reply()), ms))]);
const offline = () => Promise.reject(new TypeError("Network request failed"));

Deno.test("an answer after 12 seconds still counts", async () => {
  const db = fakeDb(DOWN);
  assertEquals(await tap(after(12_000), db, 15), { suggestion: null, error: null });
  assertEquals(db.reads, 0);
});

Deno.test("no answer, but the day was saved: a success", async () => {
  assertEquals(await tap(never, fakeDb(SAVED), 25), { suggestion: null, error: null });
});

Deno.test("no answer, and the save lands while we look: the second look finds it", async () => {
  const db = fakeDb(EMPTY, SAVED);
  assertEquals(await tap(never, db, 25), { suggestion: null, error: null });
  assertEquals(db.reads, 2);
});

Deno.test("no answer and nothing saved: says so, not that they are offline", async () => {
  assertEquals(await tap(never, fakeDb(EMPTY), 25), { suggestion: null, error: "That did not save. Try again." });
});

Deno.test("slow and cannot look: does not claim either way", async () => {
  const slow = { suggestion: null, error: "Your connection is slow, so this may not have saved. Tap again to be sure." };
  assertEquals(await tap(never, fakeDb(DOWN), 25), slow);
  assertEquals(await tap(never, fakeDb(SAVED), 25, null), slow);
});

Deno.test("really offline: still says no connection, at once", async () => {
  assertEquals(await tap(offline, fakeDb(DOWN), 1), { suggestion: null, error: "No connection. Try again when you are online." });
});

Deno.test("a reply cut off by the time limit is no answer, not an old server", async () => {
  const cut = (init: RequestInit) => Promise.resolve({
    ok: true, status: 200,
    json: () => new Promise((_, reject) => init.signal!.addEventListener("abort", () => reject(new Error("aborted")))),
  } as unknown as Response);
  assertEquals(await tap(cut, fakeDb(SAVED), 25), { suggestion: null, error: null });
});

Deno.test("a 5xx after the save is a success; one that saved nothing, or a refusal, is not", async () => {
  const failed = { suggestion: null, error: "Could not change it just now. Try again in a moment." };
  const status = (code: number, body = "{}") => () => Promise.resolve(new Response(body, { status: code }));
  assertEquals(await tap(status(504), fakeDb(SAVED), 5), { suggestion: null, error: null });
  assertEquals(await tap(status(502), fakeDb(EMPTY), 5), failed);
  // The server said no: its reason stands, and nothing is read.
  const db = fakeDb(SAVED);
  assertEquals(await tap(status(400, '{"error":"That day has passed."}'), db, 5), { suggestion: null, error: "That day has passed." });
  assertEquals(db.reads, 0);
});

Deno.test("a 200 whose body broke off is no answer; an old server's 200 still says so", async () => {
  const broken = () => Promise.resolve(new Response('{"plan', { status: 200 }));
  assertEquals(await tap(broken, fakeDb(SAVED), 5), { suggestion: null, error: null });
  const old = () => Promise.resolve(new Response('{"suggestion":null}', { status: 200 }));
  assertEquals(await tap(old, fakeDb(SAVED), 5), { suggestion: null, error: "Moving sessions is not switched on yet." });
});
