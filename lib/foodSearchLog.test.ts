// Run with: deno test lib/foodSearchLog.test.ts
//
// lib/foodSearchLog.ts has no imports, so Deno can test it directly.

import { assertEquals } from "jsr:@std/assert@1";
import {
  cleanSearchQuery,
  createSearchLog,
  MAX_QUERY_CHARS,
  type SearchLogProps,
} from "./foodSearchLog.ts";

// A hand-driven clock: run() fires the pending timer, if any.
function fakeTimers() {
  let pending: (() => void) | null = null;
  return {
    timers: {
      set: (fn: () => void) => { pending = fn; return 1; },
      clear: () => { pending = null; },
    },
    run() { const fn = pending; pending = null; fn?.(); },
    get armed() { return pending !== null; },
  };
}

function setup() {
  const sent: SearchLogProps[] = [];
  const clock = fakeTimers();
  const log = createSearchLog((p) => sent.push(p), clock.timers);
  const search = (query: string, resultCount = 3, yoursCount = 0) => {
    log.typing(query);
    log.finished({ query, resultCount, bundledCount: 0, yoursCount, tab: "all" });
  };
  return { sent, clock, log, search };
}

Deno.test("typing through a word sends only the word they stopped on", () => {
  const { sent, clock, search } = setup();
  search("li");
  search("lidl");
  search("lidl yogurt", 0);
  assertEquals(sent.length, 0);
  clock.run();
  assertEquals(sent.map((p) => p.query), ["lidl yogurt"]);
  assertEquals(sent[0].no_results, true);
  assertEquals(sent[0].result_count, 0);
});

Deno.test("a search still on its way does not send the shorter one early", () => {
  const { sent, clock, log, search } = setup();
  search("chick");
  log.typing("chicken"); // the next search has not come back yet
  assertEquals(clock.armed, false);
  search("chicken");
  clock.run();
  assertEquals(sent.map((p) => p.query), ["chicken"]);
});

Deno.test("picking before the newer search lands sends nothing stale", () => {
  const { sent, log, search } = setup();
  search("chick");
  log.typing("chicken"); // picked or left before "chicken" came back
  log.flush();
  assertEquals(sent.length, 0);
});

Deno.test("the same words searched again keep their wait", () => {
  const { sent, clock, log, search } = setup();
  search("oats");
  log.typing("oats"); // a re-run whose search then fails
  clock.run();
  assertEquals(sent.map((p) => p.query), ["oats"]);
});

Deno.test("picking a food sends the search at once, and only once", () => {
  const { sent, clock, log, search } = setup();
  search("paneer");
  log.flush();
  assertEquals(sent.map((p) => p.query), ["paneer"]);
  clock.run();
  log.flush();
  assertEquals(sent.length, 1);
});

Deno.test("clearing the box sends what was there", () => {
  const { sent, log, search } = setup();
  search("skyr", 0);
  log.typing("");
  assertEquals(sent.map((p) => p.query), ["skyr"]);
});

Deno.test("the same search coming back again is not counted twice", () => {
  const { sent, clock, log, search } = setup();
  search("egg");
  clock.run();
  log.typing("egg");
  log.finished({ query: "egg", resultCount: 3, bundledCount: 0, yoursCount: 0, tab: "all" });
  clock.run();
  assertEquals(sent.length, 1);
});

Deno.test("going back to an earlier word after a change counts again", () => {
  const { sent, clock, search } = setup();
  search("egg");
  clock.run();
  search("eggs");
  clock.run();
  search("egg");
  clock.run();
  assertEquals(sent.map((p) => p.query), ["egg", "eggs", "egg"]);
});

Deno.test("own foods matching means it was not a miss", () => {
  const { sent, clock, search } = setup();
  search("mum's dal", 0, 1);
  clock.run();
  assertEquals(sent[0].no_results, false);
  assertEquals(sent[0].yours_count, 1);
});

Deno.test("the query is trimmed, spaces collapsed, and cut", () => {
  assertEquals(cleanSearchQuery("  greek   yogurt "), "greek yogurt");
  assertEquals(cleanSearchQuery("x".repeat(500)).length, MAX_QUERY_CHARS);
});
