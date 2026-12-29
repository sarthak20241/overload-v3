// Run with: deno test --allow-all supabase/functions/_shared/claudeBackup.test.ts
// Fake answers only: no call leaves the machine.
// deno-lint-ignore-file no-explicit-any
import { assert, assertEquals, assertRejects, assertStringIncludes } from "jsr:@std/assert@1";
import { type BackupLog, type BackupSearch, backupModel, backupOn, claudeIsOut, toGemini, withClaudeBackup } from "./claudeBackup.ts";

const URL_ = "https://api.anthropic.com/v1/messages";
const TOOL = { name: "log_meal", description: "Log it", input_schema: { type: "object", properties: { kcal: { type: "number" } } } };
const ask = (over: any = {}) => ({ model: "claude-haiku-5-5", max_tokens: 500, messages: [{ role: "user", content: "2 eggs" }], ...over });
const said = (parts: any[], finishReason = "STOP") => ({ candidates: [{ content: { parts }, finishReason }], usageMetadata: { promptTokenCount: 100, cachedContentTokenCount: 40, candidatesTokenCount: 10, thoughtsTokenCount: 5 } });

function world(claude: (n: number) => Response | Error, gemini: any = said([{ text: "ok" }]), now?: () => number, search?: BackupSearch, spent: number[] = []) {
  const calls: { to: "claude" | "gemini"; url: string; body: any }[] = [];
  const logs: BackupLog[] = [];
  const real = ((url: string, init: any) => {
    const to = url.startsWith(URL_) ? "claude" : "gemini";
    calls.push({ to, url, body: JSON.parse(init.body) });
    if (init.signal?.aborted) return Promise.reject(new DOMException("x", "AbortError"));
    if (to === "gemini") return Promise.resolve(gemini instanceof Response ? gemini.clone() : Response.json(typeof gemini === "function" ? gemini(calls) : gemini));
    const r = claude(calls.length);
    return r instanceof Error ? Promise.reject(r) : Promise.resolve(r);
  }) as any;
  const f = withClaudeBackup(real, { geminiKey: "k", log: (r) => logs.push(r), now, search, logSearch: (usd) => spent.push(usd) });
  const send = (body: any, signal?: AbortSignal) => f(URL_, { method: "POST", body: JSON.stringify(body), signal });
  return { calls, logs, send, to: () => calls.map((c) => c.to) };
}
const down = (status: number, body = "{}") => () => new Response(body, { status });

Deno.test("Claude answers: its own response, and Gemini is not asked", async () => {
  const w = world(() => Response.json({ content: [{ type: "text", text: "hi" }] }));
  assertEquals((await (await w.send(ask())).json()).content[0].text, "hi");
  assertEquals(w.to(), ["claude"]);
});

Deno.test("Claude down, busy, out of credit or unreachable: Gemini answers in Claude's shape", async () => {
  for (const c of [down(529), down(500), down(429), down(401), down(400, '{"error":{"message":"Your credit balance is too low"}}'), () => new TypeError("connect")]) {
    const w = world(c, said([{ text: "thinking", thought: true }, { functionCall: { name: "log_meal", args: { kcal: 140 } } }]));
    const res = await w.send(ask({ tools: [TOOL], tool_choice: { type: "any" } }));
    const m = await res.json();
    assertEquals([res.status, m.stop_reason, m.content.length], [200, "tool_use", 1]);
    assertEquals([m.content[0].name, m.content[0].input], ["log_meal", { kcal: 140 }]);
    // Claude billed nothing; Gemini's tokens are in the log, thinking as output.
    assertEquals(m.usage.input_tokens, 0);
    assertEquals(w.logs[0].usage, { input_tokens: 60, output_tokens: 15, cache_read_tokens: 40 });
  }
});

Deno.test("a fault in our own request is Claude's 400, unread by Gemini", async () => {
  const w = world(down(400, '{"error":{"message":"messages: bad"}}'));
  const res = await w.send(ask());
  assertEquals(res.status, 400);
  assertStringIncludes(await res.text(), "messages: bad");
  assertEquals(w.to(), ["claude"]);
});

Deno.test("Gemini fails, is blocked or says nothing: the caller gets Claude's own error", async () => {
  for (const g of [new Response("busy", { status: 503 }), said([], "SAFETY"), { promptFeedback: { blockReason: "OTHER" } }, said([{ text: "x" }], "MALFORMED_FUNCTION_CALL")]) {
    const w = world(down(529, "overloaded"), g);
    const res = await w.send(ask());
    assertEquals([res.status, await res.text(), w.logs[0].ok], [529, "overloaded", false]);
  }
});

Deno.test("a call the caller cut off is not sent to Gemini", async () => {
  const w = world(() => new Response("{}"));
  await assertRejects(() => w.send(ask(), AbortSignal.abort()), DOMException);
  assertEquals(w.to(), ["claude"]);
});

Deno.test("Claude's own web search has no stand-in in a function that gives no search", async () => {
  const w = world(down(529));
  assertEquals((await w.send(ask({ tools: [{ type: "web_search_20250305", name: "web_search" }, TOOL] }))).status, 529);
  assertEquals(w.to(), ["claude"]);
});

Deno.test("no credit: Claude is left alone for a minute, then asked again; a busy Claude is asked each time", async () => {
  let t = 0;
  const w = world(down(401), undefined, () => t);
  await w.send(ask());
  await w.send(ask());
  t = 61_000;
  await w.send(ask());
  assertEquals(w.to(), ["claude", "gemini", "gemini", "claude", "gemini"]);
  const b = world(down(529));
  await b.send(ask());
  await b.send(ask());
  assertEquals(b.to(), ["claude", "gemini", "claude", "gemini"]);
});

Deno.test("Haiku gets the small model, Sonnet the large one", async () => {
  assertEquals([backupModel("claude-haiku-5-5"), backupModel("claude-sonnet-5-6")], ["gemini-3.1-flash-lite", "gemini-4-hydrogen"]);
  const w = world(down(500));
  await w.send(ask({ model: "claude-sonnet-5-6" }));
  assertStringIncludes(w.calls[1].url, "/models/gemini-4-hydrogen:generateContent");
  // hydrogen has no "minimal" level.
  assertEquals(w.calls[1].body.generationConfig.thinkingConfig.thinkingLevel, "low");
});

Deno.test("the request: system, picture, forced tool, JSON answer, app notes", () => {
  const g = toGemini(ask({
    system: [{ type: "text", text: "You are Drona", cache_control: { type: "ephemeral" } }],
    tools: [TOOL, { ...TOOL, name: "later", defer_loading: true }],
    tool_choice: { type: "tool", name: "log_meal" },
    output_config: { effort: "low", format: { type: "json_schema", schema: { type: "object" } } },
    messages: [
      { role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: "AAA" } }, { type: "text", text: "this" }] },
      { role: "system", content: "End with log_meal" },
    ],
  }));
  assertEquals(g.systemInstruction, { parts: [{ text: "You are Drona" }] });
  assertEquals(g.contents, [{ role: "user", parts: [{ inlineData: { mimeType: "image/jpeg", data: "AAA" } }, { text: "this" }, { text: "[From the app, not the user: End with log_meal]" }] }]);
  assertEquals(g.tools[0].functionDeclarations.map((t: any) => t.name), ["log_meal"]);
  assertEquals(g.toolConfig, { functionCallingConfig: { mode: "ANY", allowedFunctionNames: ["log_meal"] } });
  assertEquals(g.generationConfig.responseJsonSchema, { type: "object" });
});

Deno.test("a tool loop: Gemini's call goes back with its signature; Claude's calls and thinking do not go as calls", async () => {
  const w = world(down(529), said([{ functionCall: { name: "log_meal", args: { kcal: 1 } }, thoughtSignature: "SIG" }]));
  const first = await (await w.send(ask({ tools: [TOOL] }))).json();
  await w.send(ask({
    tools: [TOOL],
    messages: [
      { role: "user", content: "2 eggs" },
      { role: "assistant", content: [{ type: "thinking", thinking: "", signature: "c" }, { type: "tool_use", id: "toolu_1", name: "log_meal", input: { kcal: 9 } }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "saved" }] },
      { role: "assistant", content: first.content },
      { role: "user", content: [{ type: "tool_result", tool_use_id: first.content[0].id, content: [{ type: "text", text: "done" }] }] },
    ],
  }));
  const c = w.calls[3].body.contents;
  assertEquals(c[1].parts, [{ text: '[You called the tool log_meal with {"kcal":9}]' }]);
  assertEquals(c[2].parts, [{ text: "[Result of log_meal: saved]" }]);
  assertEquals([c[3].parts[0].thoughtSignature, c[3].parts[0].functionCall.name], ["SIG", "log_meal"]);
  assertEquals(c[4].parts[0].functionResponse, { id: first.content[0].id, name: "log_meal", response: { result: "done" } });
  // Nothing of ours on the block: Claude refuses a field it does not know.
  assertEquals(Object.keys(first.content[0]).sort(), ["id", "input", "name", "type"]);
});

Deno.test("a streaming caller gets Claude's events", async () => {
  const w = world(down(529), said([{ text: "Well " }, { text: "done" }, { functionCall: { name: "log_meal", args: { kcal: 2 } } }]));
  const res = await w.send(ask({ stream: true, tools: [TOOL] }));
  assertEquals(res.headers.get("content-type"), "text/event-stream");
  const ev = (await res.text()).split("\n").filter((l) => l.startsWith("data: ")).map((l) => JSON.parse(l.slice(6)));
  assertEquals(ev[0].type, "message_start");
  assertEquals(ev.at(-1).type, "message_stop");
  assertEquals(ev.find((e) => e.delta?.type === "text_delta").delta.text, "Well done");
  assertEquals(JSON.parse(ev.find((e) => e.delta?.type === "input_json_delta").delta.partial_json), { kcal: 2 });
  assertEquals(ev.find((e) => e.type === "message_delta").delta.stop_reason, "tool_use");
});

Deno.test("cut off at the cap is max_tokens, with a tool call too", async () => {
  const w = world(down(529), said([{ functionCall: { name: "log_meal", args: {} } }], "MAX_TOKENS"));
  assertEquals((await (await w.send(ask({ tools: [TOOL] }))).json()).stop_reason, "max_tokens");
});

Deno.test("the switch is off unless it says on; other calls pass through", async () => {
  assertEquals([undefined, "", "off", "true", "on", " ON "].map(backupOn), [false, false, false, false, true, true]);
  assertEquals([claudeIsOut(404, ""), claudeIsOut(413, "")], [null, null]);
  assertEquals([claudeIsOut(401, ""), claudeIsOut(402, ""), claudeIsOut(403, "")], ["account", "account", "busy"]);
  let seen = "";
  const f = withClaudeBackup(((u: string) => { seen = u; return Promise.resolve(new Response("x", { status: 500 })); }) as any, { geminiKey: "k" });
  assertEquals((await f("https://example.com", { method: "POST", body: "{}" })).status, 500);
  assertEquals(seen, "https://example.com");
});

Deno.test("every function that calls Claude installs the backup", async () => {
  const root = new URL("../", import.meta.url);
  const uses = async (dir: URL): Promise<boolean> => {
    for await (const e of Deno.readDir(dir)) {
      if (e.isDirectory) { if (await uses(new URL(e.name + "/", dir))) return true; continue; }
      if (!e.name.endsWith(".ts") || e.name.includes(".test.")) continue;
      if (/api\.anthropic\.com\/v1\/messages|ANTHROPIC_API_KEY/.test(await Deno.readTextFile(new URL(e.name, dir)))) return true;
    }
    return false;
  };
  const found: string[] = [];
  for await (const d of Deno.readDir(root)) {
    if (!d.isDirectory || d.name === "_shared" || !(await uses(new URL(d.name + "/", root)))) continue;
    found.push(d.name);
    assert((await Deno.readTextFile(new URL(d.name + "/index.ts", root))).includes(`installClaudeBackup("${d.name}"`), d.name);
  }
  assert(found.length >= 5, found.join());
});

Deno.test("a Gemini call from another worker: the first of the step gets the stand-in signature", () => {
  const use = (id: string) => ({ type: "tool_use", id: `toolu_gemini_${id}`, name: "log_meal", input: {} });
  const g = toGemini(ask({ messages: [{ role: "user", content: "x" }, { role: "assistant", content: [use("a"), use("b")] }] }));
  assertEquals(g.contents[1].parts.map((p: any) => p.thoughtSignature), ["skip_thought_signature_validator", undefined]);
});

const WEB = { type: "web_search_20250305", name: "web_search", max_uses: 2 };
const REPORT = { name: "report_labels", description: "Report", input_schema: { type: "object", properties: {} } };
const call = (name: string, args: any) => ({ functionCall: { name, args } });
/** Gemini's answers in order, one per call. */
const script = (...turns: any[][]) => { let n = 0; return () => said(turns[Math.min(n++, turns.length - 1)]); };

Deno.test("a web search: Gemini searches with ours, reads the pages, and the caller sees only the answer", async () => {
  const asked: string[] = [];
  const spent: number[] = [];
  const w = world(down(529), script([call("web_search", { query: "epigamia yogurt nutrition" })], [call("report_labels", { kcal: 75 })]), undefined,
    (q) => { asked.push(q); return Promise.resolve({ text: "Epigamia\nhttps://e.com\nPer 100 g: 75 kcal", usd: 0.007 }); }, spent);
  const m = await (await w.send(ask({ tools: [WEB, REPORT] }))).json();
  assertEquals([asked, spent], [["epigamia yogurt nutrition"], [0.007]]);
  assertEquals(m.content.map((b: any) => [b.name, b.input]), [["report_labels", { kcal: 75 }]]);
  assertEquals(w.to(), ["claude", "gemini", "gemini"]);
  const [first, second] = [w.calls[1].body, w.calls[2].body];
  assertEquals(first.tools[0].functionDeclarations.map((t: any) => t.name), ["web_search", "report_labels"]);
  assertEquals(first.toolConfig.functionCallingConfig.mode, "ANY");
  assertStringIncludes(second.contents.at(-1).parts[0].functionResponse.response.result, "75 kcal");
});

Deno.test("a web search: no more than Claude's own limit, then the answer", async () => {
  let n = 0;
  const three = [1, 2, 3].map((i) => call("web_search", { query: `q${i}` }));
  const w = world(down(529), script(three, [call("report_labels", {})]), undefined, () => { n++; return Promise.resolve({ text: "page", usd: 0 }); });
  assertEquals((await w.send(ask({ tools: [WEB, REPORT] }))).status, 200);
  assertEquals(n, 2);
  assertEquals(w.calls[2].body.tools[0].functionDeclarations.map((t: any) => t.name), ["report_labels"]);
});

Deno.test("a web search that fails: Claude's own error, never numbers from memory", async () => {
  for (const search of [() => Promise.resolve(null), () => Promise.reject(new Error("exa"))]) {
    const w = world(down(529), script([call("web_search", { query: "q" })], [call("report_labels", { kcal: 1 })]), undefined, search);
    assertEquals((await w.send(ask({ tools: [WEB, REPORT] }))).status, 529);
    assertEquals(w.to(), ["claude", "gemini"]);
  }
});

Deno.test("a web search request that must report now does not search", async () => {
  const w = world(down(529), said([call("report_labels", {})]), undefined, () => Promise.reject(new Error("no")));
  assertEquals((await w.send(ask({ tools: [WEB, REPORT], tool_choice: { type: "tool", name: "report_labels" } }))).status, 200);
  assertEquals(w.calls[1].body.tools[0].functionDeclarations.map((t: any) => t.name), ["report_labels"]);
  assertEquals(w.calls[1].body.toolConfig.functionCallingConfig.allowedFunctionNames, ["report_labels"]);
});

Deno.test("a picture given by link is not answered blind, also inside a tool result", async () => {
  const link = { type: "image", source: { type: "url", url: "https://x.com/a.jpg" } };
  for (const block of [link, { type: "tool_result", tool_use_id: "t", content: [link] }]) {
    const w = world(down(529));
    assertEquals((await w.send(ask({ messages: [{ role: "user", content: [block] }] }))).status, 529);
    assertEquals(w.to(), ["claude"]);
  }
});

Deno.test("a small cap leaves room for Gemini's thinking", () => {
  assertEquals(toGemini(ask({ max_tokens: 130 })).generationConfig.maxOutputTokens, 1130);
});
