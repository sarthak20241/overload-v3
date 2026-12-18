import { assertRejects, assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import {
  catchMemory, type CatchDeps, factExtras, GATE_YES, MAX_FACTS, type MemoryFactIn, readMemoryRows, readWriterCalls, saveResult,
  writerSystem,
} from "./dronaMemory.ts";

const tool = (input: Record<string, unknown>) => ({ type: "tool_use", name: "remember_fact", input });

Deno.test("readWriterCalls: only valid facts, keys tidied, no duplicates, at most MAX_FACTS", () => {
  const facts = readWriterCalls([
    { type: "text", text: "saving" },
    tool({ category: "diet", key: "  Milk   Intolerance ", value: " Avoids  milk. " }),
    tool({ category: "diet", key: "milk intolerance", value: "a duplicate" }),
    tool({ category: "mood", key: "today", value: "tired" }),
    tool({ category: "injury", key: "", value: "no key" }),
    tool({ category: "injury", key: "knee", value: "x".repeat(301) }),
    { type: "tool_use", name: "forget_fact", input: { key: "diet" } },
    tool({ category: "schedule", key: "night shift", value: "Works nights." }),
    tool({ category: "equipment", key: "home", value: "Dumbbells." }),
    tool({ category: "preference", key: "running", value: "Hates running." }),
  ]);
  assertEquals(facts.map((f) => f.key), ["milk intolerance", "night shift", "home"].slice(0, MAX_FACTS));
  assertEquals(facts[0].value, "Avoids milk.");
  assertEquals(readWriterCalls(null), []);
});

Deno.test("writerSystem: shows current memory so a fact is updated, not copied", () => {
  const s = writerSystem([{ category: "diet", key: "diet type", value: "Vegetarian." }], "2026-10-19");
  assertEquals(s.includes("- diet / diet type: Vegetarian."), true);
  assertEquals(s.includes("today is 2026-10-19"), true);
  assertEquals(writerSystem([], "2026-10-19").includes("(nothing saved yet)"), true);
  // A forgotten fact is listed apart, as never to save again, and not as current memory.
  const f = writerSystem([{ category: "diet", key: "diet type", value: "Vegan.", status: "dismissed" }], "2026-10-19");
  assertEquals(f.includes("(nothing saved yet)"), true);
  assertEquals(f.includes("Never save them again, in any wording:\n- diet / diet type: Vegan."), true);
});

/** Jev and Anthropic behind one fake fetch: `gate` is Jev's noul, `writer` the model's content (or an HTTP status). */
function deps(gate: number | null, writer: unknown[] | number, saved: MemoryFactIn[] = [], over: Partial<CatchDeps> = {}) {
  const calls = { jev: 0, writer: 0 };
  const fetchFn = (async (url: string | URL) => {
    if (String(url).includes("typesafe.ai")) {
      calls.jev += 1;
      if (gate == null) return new Response("down", { status: 500 });
      return Response.json({ model: "jev-1.13.0", answers: { lasting: { type: "noul", noul: gate } }, usage: {} });
    }
    calls.writer += 1;
    if (typeof writer === "number") return new Response("err", { status: writer });
    return Response.json({ content: writer, usage: { input_tokens: 10, output_tokens: 5 } });
  }) as typeof fetch;
  const d: CatchDeps = {
    jev: { apiKey: "k", timeoutMs: 1000, fetchFn }, anthropicKey: "a", fetchFn, today: "2026-10-19",
    readMemory: async () => [],
    saveFact: async (f) => { saved.push(f); return "saved" as const; },
    ...over,
  };
  return { d, calls };
}

Deno.test("catchMemory: a 'no' stops at Jev, with no writer call", async () => {
  const { d, calls } = deps(GATE_YES - 0.01, [tool({ category: "diet", key: "x", value: "y" })]);
  const r = await catchMemory("2 eggs and toast", "food_log", d);
  assertEquals([r.outcome, calls.jev, calls.writer], ["no", 1, 0]);
});

Deno.test("catchMemory: a yes at the line goes to the writer, and its facts are saved", async () => {
  const saved: MemoryFactIn[] = [];
  const { d, calls } = deps(GATE_YES, [tool({ category: "diet", key: "diet type", value: "Vegetarian." })], saved);
  const r = await catchMemory("i'm vegetarian", "food_log", d);
  assertEquals([r.outcome, r.saved, calls.writer, saved[0]?.key], ["saved", 1, 1, "diet type"]);
});

Deno.test("catchMemory: the writer may keep nothing", async () => {
  const { d } = deps(0.9, [{ type: "text", text: "" }]);
  assertEquals((await catchMemory("i train in the evening sometimes", "chat", d)).outcome, "nothing");
});

Deno.test("catchMemory: failures are 'failed' (the sweep retries them), never thrown", async () => {
  assertEquals((await catchMemory("i'm vegetarian", "chat", deps(null, []).d)).outcome, "failed");
  assertEquals((await catchMemory("i'm vegetarian", "chat", deps(0.9, 529).d)).outcome, "failed");
  // Facts written, none saved: failed, not "nothing to keep".
  const { d } = deps(0.9, [tool({ category: "diet", key: "diet type", value: "Vegetarian." })], [], {
    saveFact: async () => { throw new Error("db down"); },
  });
  assertEquals((await catchMemory("i'm vegetarian", "chat", d)).outcome, "failed");
});

Deno.test("catchMemory: under 3 characters is never asked about", async () => {
  const { d, calls } = deps(0.9, []);
  assertEquals([(await catchMemory(" ok ", "chat", d)).outcome, calls.jev], ["no", 0]);
});

Deno.test("readMemoryRows: live facts (60) and forgotten ones (40) read apart, live first", async () => {
  const asked: string[] = [];
  const db = {
    from: (table: string) => ({
      select: (_c: string) => ({
        eq: (_c1: string, user: string) => ({
          eq: (_c2: string, status: string) => ({
            order: () => ({
              limit: (n: number) => {
                asked.push(`${table}:${user}:${status}:${n}`);
                return Promise.resolve({ data: [{ category: "diet", key: status, value: "v", status }] });
              },
            }),
          }),
        }),
      }),
    }),
  };
  const rows = await readMemoryRows(db, "u1");
  assertEquals(asked.sort(), ["coach_memory:u1:active:60", "coach_memory:u1:dismissed:40"]);
  assertEquals(rows.map((r) => r.status), ["active", "dismissed"]);
});

Deno.test("catchMemory: the time limit covers the reply body, not only the headers", async () => {
  const fetchFn = ((url: string | URL, init?: RequestInit) => {
    if (String(url).includes("typesafe.ai")) {
      return Promise.resolve(Response.json({ model: "j", answers: { lasting: { type: "noul", noul: 0.9 } }, usage: {} }));
    }
    // Headers at once, then a body that never ends until the signal aborts it.
    const body = new ReadableStream({
      start(c) { init?.signal?.addEventListener("abort", () => c.error(new DOMException("aborted", "AbortError"))); },
    });
    return Promise.resolve(new Response(body, { status: 200, headers: { "content-type": "application/json" } }));
  }) as typeof fetch;
  const started = Date.now();
  const r = await catchMemory("i'm vegetarian", "chat", {
    jev: { apiKey: "k", timeoutMs: 1000, fetchFn }, anthropicKey: "a", fetchFn, timeoutMs: 50, today: "2026-10-19",
    readMemory: async () => [], saveFact: async () => "saved" as const,
  });
  assertEquals([r.outcome, Date.now() - started < 2000], ["failed", true]);
});

Deno.test("a save refused on purpose is nothing to keep (no retry); a save that could not happen is a failure", async () => {
  const fact = [tool({ category: "diet", key: "diet type", value: "Vegan." })];
  assertEquals((await catchMemory("i'm vegan", "chat", deps(0.9, fact, [], { saveFact: async () => "refused" }).d)).outcome, "nothing");
  assertEquals((await catchMemory("i'm vegan", "chat", deps(0.9, fact, [], { saveFact: async () => "error" }).d)).outcome, "failed");
  assertEquals(saveResult({ saved: true, id: "x" }, null), "saved");
  assertEquals(saveResult({ saved: false, reason: "the person asked to forget this" }, null), "refused");
  assertEquals(saveResult(null, { message: "db down" }), "error");
  assertEquals(saveResult(null, null), "error");
});

Deno.test("catchMemory: extra questions ride the same Jev call, and their answers come back even on a 'no'", async () => {
  let asked: string[] = [];
  const fetchFn = (async (url: string | URL, init?: RequestInit) => {
    if (String(url).includes("typesafe.ai")) {
      asked = Object.keys(JSON.parse(String(init?.body)).questions);
      return Response.json({ model: "j", answers: { lasting: { type: "noul", noul: 0.1 }, pain: { type: "noul", noul: 0.9 } }, usage: {} });
    }
    return Response.json({ content: [] });
  }) as typeof fetch;
  const r = await catchMemory("my knee hurts", "chat", {
    jev: { apiKey: "k", timeoutMs: 1000, fetchFn }, anthropicKey: "a", fetchFn, today: "2026-10-19",
    readMemory: async () => [], saveFact: async () => "saved" as const,
    extraQuestions: { pain: { type: "noul", instructions: "pain?" } },
  });
  assertEquals(asked.sort(), ["lasting", "pain"]);
  assertEquals([r.outcome, (r.answers?.pain as { noul: number }).noul], ["no", 0.9]);
});

Deno.test('readWriterCalls: kind and replaces_key ride along; a bad kind or a self-replace is dropped, the fact kept', () => {
  const facts = readWriterCalls([
    { type: 'tool_use', name: 'remember_fact', input: { category: 'equipment', key: 'Gym Access', value: 'Trains in a full gym now.', kind: 'lasting', replaces_key: ' Home  Equipment ' } },
    { type: 'tool_use', name: 'remember_fact', input: { category: 'preference', key: 'hip thrust', value: 'Trying hip thrust.', kind: 'someday', replaces_key: 'hip thrust' } },
  ]);
  assertEquals(facts, [
    { category: 'equipment', key: 'gym access', value: 'Trains in a full gym now.', kind: 'lasting', replaces_key: 'home equipment' },
    { category: 'preference', key: 'hip thrust', value: 'Trying hip thrust.' },
  ]);
  assertEquals(factExtras(facts[0]), { p_kind: 'lasting', p_replaces_key: 'home equipment' });
  assertEquals(factExtras(facts[1]), {});
});

Deno.test('writerSystem: notes show their kind and last day, and the writer is told to end what a new fact makes wrong', () => {
  const sys = writerSystem([
    { category: 'schedule', key: 'trip', value: 'Away.', kind: 'for_now', expires_on: '2026-12-20', status: 'active' },
  ], '2026-12-11');
  assertStringIncludes(sys, '- schedule / trip: Away. (for_now, until 2026-12-20)');
  assertStringIncludes(sys, 'replaces_key');
});

Deno.test("readMemoryRows: before the migration (no kind column) it reads the old columns", async () => {
  const cols: string[] = [];
  const db = {
    from: (_t: string) => ({
      select: (c: string) => ({
        eq: () => ({
          eq: (_c2: string, status: string) => ({
            order: () => ({
              limit: () => {
                cols.push(`${status}:${c}`);
                if (c.includes("kind")) return Promise.resolve({ data: null, error: { code: "42703", message: "column coach_memory.kind does not exist" } });
                return Promise.resolve({ data: [{ category: "diet", key: status, value: "v", status }], error: null });
              },
            }),
          }),
        }),
      }),
    }),
  };
  const rows = await readMemoryRows(db, "u1");
  assertEquals(rows.map((r) => r.status), ["active", "dismissed"]);
  assertEquals(cols.filter((c) => c.startsWith("active")).length, 2);
});

Deno.test("readMemoryRows: any other read error throws, never an empty list", async () => {
  const db = {
    from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ order: () => ({
      limit: () => Promise.resolve({ data: null, error: { code: "57014", message: "timeout" } }),
    }) }) }) }) }),
  };
  await assertRejects(() => readMemoryRows(db as never, "u1"), Error, "memory read");
});
