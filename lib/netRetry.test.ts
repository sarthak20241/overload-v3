// Run with: deno test --allow-all lib/netRetry.test.ts
//
// A coach reply or a food parse that drops because the phone locked, the app
// went to the background, or the signal blinked must not end in "try again".
// The server never saw an error in these cases: the phone lost the request.
// This file pins the three rules that turn those drops into a quiet retry:
//   1. which failures are drops (worth one more try) and which are not,
//   2. the retry waits until the app is on screen again, then a moment more,
//   3. a retry never repeats something the user already saw act (a card).

import { assert, assertEquals } from "jsr:@std/assert@1";
import {
  type AppStateLike,
  backgroundWatch,
  failureReason,
  isDropped,
  mayRetryDrop,
  resendDropOnce,
  awayTooLong,
  RESEND_MAX_WAIT_MS,
  STREAM_ENDED_EARLY,
  whenActive,
} from "./netRetry.ts";

/** An AppState that the test moves by hand. */
function fakeAppState(start: string) {
  const listeners = new Set<(s: string) => void>();
  const app: AppStateLike & { move: (s: string) => void; count: () => number } = {
    currentState: start,
    addEventListener(_t, fn) {
      listeners.add(fn);
      return { remove: () => listeners.delete(fn) };
    },
    move(s) {
      app.currentState = s;
      for (const fn of [...listeners]) fn(s);
    },
    count: () => listeners.size,
  };
  return app;
}

Deno.test("drops: what iOS and Android say when the socket dies", () => {
  for (
    const d of [
      "Network error: TypeError: Network request failed",
      "Network error: The network connection was lost.",
      "Network error: The Internet connection appears to be offline.",
      "Network error: java.net.SocketException: Software caused connection abort",
      "Network error: The request timed out.",
      "Network error: Connection reset by peer",
      "Auth token timed out after 10000ms (slow connection?)",
      STREAM_ENDED_EARLY,
    ]
  ) assert(isDropped(d), `"${d}" is a drop`);
});

Deno.test("not drops: the server answered, so a resend would get the same answer", () => {
  for (
    const d of [
      "HTTP 500: internal",
      "HTTP 401: jwt expired",
      "HTTP 429: rate limited",
      "No auth token available (offline?)", // no Clerk session at all
      "Unknown error",
    ]
  ) assert(!isDropped(d), `"${d}" is not a drop`);
});

Deno.test("reason: one word for analytics, so we can see which drop wins", () => {
  assertEquals(failureReason("Auth token timed out after 10000ms (slow connection?)"), "token_timeout");
  assertEquals(failureReason("No auth token available (offline?)"), "no_token");
  assertEquals(failureReason(STREAM_ENDED_EARLY), "stream_cut");
  assertEquals(failureReason("Network error: The network connection was lost."), "connection_lost");
  assertEquals(failureReason("HTTP 401: jwt expired"), "auth");
  assertEquals(failureReason("HTTP 429: slow down"), "busy");
  assertEquals(failureReason("HTTP 503: down"), "server");
  assertEquals(failureReason("HTTP 400: bad"), "http_4xx");
  assertEquals(failureReason("Unknown error"), "other");
});

Deno.test("retry rule: once, never after a card was shown, mid-reply only if the caller can wipe it", () => {
  const base = { retried: false, structuredSeen: false, progressed: false, canRestart: false };
  assert(mayRetryDrop(base), "nothing shown yet: retry");
  assert(!mayRetryDrop({ ...base, retried: true }), "only once");
  assert(!mayRetryDrop({ ...base, structuredSeen: true, canRestart: true }), "a card was shown: a resend could show it twice");
  assert(!mayRetryDrop({ ...base, progressed: true }), "words on screen and no way to wipe them");
  assert(mayRetryDrop({ ...base, progressed: true, canRestart: true }), "words on screen, caller wipes them first");
});

Deno.test("whenActive: on screen already, it waits only the settle time", async () => {
  const app = fakeAppState("active");
  const t0 = Date.now();
  assertEquals(await whenActive(app, undefined, 20), true);
  assert(Date.now() - t0 >= 15);
  assertEquals(app.count(), 0, "no listener left behind");
});

Deno.test("whenActive: in the background, it waits for the user to come back", async () => {
  const app = fakeAppState("background");
  let done = false;
  const p = whenActive(app, undefined, 0).then((v) => { done = true; return v; });
  await new Promise((r) => setTimeout(r, 10));
  assertEquals(done, false, "still away: no resend into a frozen network");
  app.move("inactive");
  await new Promise((r) => setTimeout(r, 10));
  assertEquals(done, false, "inactive is not on screen");
  app.move("active");
  assertEquals(await p, true);
  assertEquals(app.count(), 0);
});

Deno.test("whenActive: a Stop while waiting ends the wait with no resend", async () => {
  const app = fakeAppState("background");
  const ctl = new AbortController();
  const p = whenActive(app, ctl.signal, 0);
  ctl.abort();
  assertEquals(await p, false);
  assertEquals(app.count(), 0);
});

Deno.test("whenActive: a Stop during the settle time also ends it", async () => {
  const app = fakeAppState("active");
  const ctl = new AbortController();
  const p = whenActive(app, ctl.signal, 50);
  ctl.abort();
  assertEquals(await p, false);
});

Deno.test("backgroundWatch: says if the app left the screen during the request", () => {
  const app = fakeAppState("active");
  const w = backgroundWatch(app);
  assertEquals(w.left(), false);
  app.move("inactive");
  app.move("active");
  assertEquals(w.left(), false, "Control Center or a notification pull-down is not away");
  app.move("background");
  app.move("active");
  assertEquals(w.left(), true, "came back, but it did leave");
  w.stop();
  assertEquals(app.count(), 0);
  const w2 = backgroundWatch(fakeAppState("background"));
  assertEquals(w2.left(), true, "started away counts as away");
  w2.stop();
});

// The wrapper the food log's JSON parse runs through (lib/dietData parseMeal).
Deno.test("resendDropOnce: a drop is sent once more, after the app is back", async () => {
  const app = fakeAppState("background");
  let calls = 0;
  const p = resendDropOnce({
    app, settleMs: 0,
    run: () => Promise.resolve(++calls === 1 ? "drop" : "ok"),
    dropDetail: (r) => (r === "drop" ? "Network error: The network connection was lost." : null),
  });
  await new Promise((r) => setTimeout(r, 10));
  assertEquals(calls, 1, "no resend while away");
  app.move("active");
  assertEquals(await p, { result: "ok", retried: true, aborted: false });
  assertEquals(calls, 2);
});

Deno.test("resendDropOnce: a server answer is never sent again", async () => {
  let calls = 0;
  const out = await resendDropOnce({
    app: fakeAppState("active"), settleMs: 0,
    run: () => Promise.resolve(++calls),
    dropDetail: () => "HTTP 500: internal",
  });
  assertEquals(out, { result: 1, retried: false, aborted: false });
});

Deno.test("resendDropOnce: a second drop is the answer, no third send", async () => {
  let calls = 0;
  const out = await resendDropOnce({
    app: fakeAppState("active"), settleMs: 0,
    run: () => Promise.resolve(++calls),
    dropDetail: () => "Network error: Network request failed",
  });
  assertEquals(out, { result: 2, retried: true, aborted: false });
});

Deno.test("resendDropOnce: a cancel while away means no resend when the user returns", async () => {
  const app = fakeAppState("background");
  const ctl = new AbortController();
  let calls = 0;
  const p = resendDropOnce({
    app, signal: ctl.signal, settleMs: 0,
    run: () => Promise.resolve(++calls),
    dropDetail: () => "Network error: Network request failed",
  });
  ctl.abort();
  app.move("active");
  assertEquals(await p, { result: 1, retried: false, aborted: true });
  assertEquals(calls, 1);
});

// The food stream falls back to the JSON parse after a drop. That fallback IS
// the second send, so the JSON parse must not add a third.
Deno.test("resendDropOnce: a call that is already the resend is never sent again", async () => {
  let calls = 0;
  const out = await resendDropOnce({
    app: fakeAppState("active"), settleMs: 0, alreadyResent: true,
    run: () => Promise.resolve(++calls),
    dropDetail: () => "Network error: Network request failed",
  });
  assertEquals(out, { result: 1, retried: true, aborted: false });
  assertEquals(calls, 1);
});

// Back after a long time away: the moment has passed. A food log sent again
// the next morning would land on the wrong day; a chat reply nobody waits for
// costs a turn. The user gets the error line and decides.
Deno.test("resendDropOnce: away longer than the limit means no resend", async () => {
  const app = fakeAppState("background");
  let calls = 0;
  const p = resendDropOnce({
    app, settleMs: 0, maxWaitMs: 5,
    run: () => Promise.resolve(++calls),
    dropDetail: () => "Network error: Network request failed",
  });
  await new Promise((r) => setTimeout(r, 30));
  app.move("active");
  assertEquals(await p, { result: 1, retried: false, aborted: false });
  assertEquals(calls, 1);
});

Deno.test("awayTooLong: the limit is 5 minutes", () => {
  assertEquals(RESEND_MAX_WAIT_MS, 5 * 60_000);
  assertEquals(awayTooLong(1000, 1000 + RESEND_MAX_WAIT_MS), false);
  assertEquals(awayTooLong(1000, 1001 + RESEND_MAX_WAIT_MS), true);
});

// iOS reports the dead socket only when the app wakes up. So the time away is
// counted from when the app LEFT the screen, not from when the drop was seen.
Deno.test("resendDropOnce: time away counts from when the app left, not from the drop", async () => {
  const app = fakeAppState("active");
  let calls = 0;
  let release: (v: number) => void = () => {};
  const p = resendDropOnce({
    app, settleMs: 0, maxWaitMs: 20,
    run: () => (++calls === 1 ? new Promise<number>((r) => { release = r; }) : Promise.resolve(calls)),
    dropDetail: () => "Network error: The network connection was lost.",
  });
  app.move("background");
  await new Promise((r) => setTimeout(r, 60)); // away, past the limit
  app.move("active");
  release(1); // the drop shows up only now, on the return
  assertEquals(await p, { result: 1, retried: false, aborted: false });
  assertEquals(calls, 1);
});

Deno.test("backgroundWatch.since: when the app last left the screen", () => {
  const app = fakeAppState("active");
  const w = backgroundWatch(app);
  assertEquals(w.since(), null);
  const t = Date.now();
  app.move("background");
  assert((w.since() ?? 0) >= t);
  w.stop();
});
