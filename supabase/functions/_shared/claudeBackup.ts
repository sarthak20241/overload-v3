/**
 * Gemini answers when Claude cannot.
 *
 * installClaudeBackup() wraps this worker's fetch, so every call to Claude's
 * Messages API in the function is covered, whoever makes it. Claude is always
 * asked first. Only when Claude is down or refuses our account (no credit, a
 * bad key, a rate limit, a server error, no connection) is the same request
 * translated for Gemini, and Gemini's answer translated back. The caller sees
 * a normal Messages response (or its event stream) and needs no change.
 *
 * Not covered, on purpose:
 *   - a request Claude calls invalid (400): that is our bug, and must show
 *   - a call the caller itself cut off (its own time limit, or the person left)
 *   - a call that uses Claude's own web search, in a function that gives no
 *     `search` (ai-coach gives one: Exa, ai-coach/backupSearch.ts)
 *   - a picture or file given by link, which Gemini would not see
 *   - a Gemini answer we cannot use: the caller gets Claude's own error
 *
 * A reply that breaks half way goes on from where it stopped (healStream.ts):
 * Claude is asked once more, then Gemini.
 *
 * A streamed answer from Gemini arrives all at once, with no typing effect.
 * temperature, top_p, top_k, stop_sequences and an answer begun for the model
 * are not translated, so a call with one gets no backup. No call of ours has one.
 * These calls are not in the shared count of Gemini's limits (ai-coach
 * geminiBudget.ts), so in a long outage a photo read can meet a 429 sooner,
 * and with Claude out too that photo fails.
 *
 * On by default. Secret CLAUDE_BACKUP=off stops it. Needs GEMINI_API_KEY, on
 * Google's PAID tier: on the free tier Google may use what people write.
 *
 * Cost: Claude's usage in a translated answer is 0, because Claude billed
 * nothing. Gemini's own tokens are one token_usage_log row (claude_backup).
 */
// deno-lint-ignore-file no-explicit-any
import { healStream, sse } from "./healStream.ts";

type Json = any;

const CLAUDE_URL = "https://api.anthropic.com/v1/messages";
/** Which Gemini stands in for which Claude. */
export const BACKUP_FOR_HAIKU = "gemini-3.1-flash-lite";
export const BACKUP_FOR_SONNET = "gemini-4-hydrogen";
export const backupModel = (claude: string) => (claude.includes("haiku") ? BACKUP_FOR_HAIKU : BACKUP_FOR_SONNET);

/** Our tool-call ids for calls Gemini made. Claude accepts them in history. */
const ID = "toolu_gemini_";
/** Gemini wants the signature of its own tool calls back in the same reply.
 *  Kept here by id, because a field of our own on a block is a 400 at Claude. */
const signatures = new Map<string, string>();
const MAX_SIGNATURES = 500;
/** Google's own stand-in for a signature we no longer have (another worker made
 *  the call). Without one, the first call of a step is a 400. */
const NO_SIGNATURE = "skip_thought_signature_validator";

const textOf = (content: Json): string =>
  typeof content === "string" ? content : (content ?? []).map((b: Json) => b?.text ?? "").filter(Boolean).join("\n");

const isWebSearch = (t: Json) => String(t?.type ?? "").startsWith("web_search_");

const UNTRANSLATED = ["temperature", "top_p", "top_k", "stop_sequences"];

/** Tools that run on Claude's servers have no counterpart, but for the web
 *  search when the function gives us one. */
export function canTranslate(body: Json, hasSearch = false): boolean {
  // Dropped without a word, these would change the answer in an outage only.
  if (UNTRANSLATED.some((k) => body[k] != null)) return false;
  if ((body.messages ?? []).filter((m: Json) => m.role !== "system").at(-1)?.role === "assistant") return false;
  // A picture or file given by link would be left out, and Gemini would answer
  // about something it never saw.
  const unseen = (b: Json): boolean =>
    ((b?.type === "image" || b?.type === "document") && b.source?.type !== "base64") ||
    (b?.type === "tool_result" && Array.isArray(b.content) && b.content.some(unseen));
  if ((body.messages ?? []).some((m: Json) => Array.isArray(m.content) && m.content.some(unseen))) return false;
  return !(body.tools ?? []).some((t: Json) => !t.input_schema && !(hasSearch && isWebSearch(t)));
}

/** Gemini's thinking comes out of the same cap, also at its lowest level, and
 *  some of our Haiku calls allow 130 tokens. A cap: only what is written is billed. */
const GEMINI_THINKING_ROOM = 1000;

/** One web search: the pages as text, and what it cost. Null when it failed. */
export type BackupSearch = (query: string, signal?: AbortSignal) => Promise<{ text: string; usd: number } | null>;

const SEARCH_TOOL = {
  name: "web_search",
  description: "Search the web. Returns the best pages: title, url and the part of the text that answers the query.",
  input_schema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
};

/** A Messages request as a generateContent request. */
export function toGemini(body: Json): Json {
  const names = new Map<string, string>();
  const ready = new Set<string>();
  const contents: { role: string; parts: Json[] }[] = [];
  const push = (role: string, parts: Json[]) => {
    if (!parts.length) return;
    const last = contents[contents.length - 1];
    if (last?.role === role) last.parts.push(...parts);
    else contents.push({ role, parts });
  };
  const media = (b: Json) =>
    (b.type === "image" || b.type === "document") && b.source?.type === "base64"
      ? [{ inlineData: { mimeType: b.source.media_type, data: b.source.data } }]
      : [];
  for (const m of body.messages) {
    if (m.role === "system") {
      push("user", [{ text: `[From the app, not the user: ${textOf(m.content)}]` }]);
      continue;
    }
    const blocks: Json[] = typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content ?? [];
    const parts: Json[] = [];
    let firstCall = true;
    for (const b of blocks) {
      if (b.type === "text") {
        if (b.text) parts.push({ text: b.text });
      } else if (b.type === "tool_use") {
        names.set(b.id, b.name);
        // A call Claude made has no signature, and Gemini can refuse it as a
        // function call. So it, and its result, go in as words.
        if (String(b.id).startsWith(ID)) {
          // Only the first of several calls at once carries one.
          const sig = signatures.get(b.id) ?? (firstCall ? NO_SIGNATURE : undefined);
          firstCall = false;
          parts.push({ functionCall: { id: b.id, name: b.name, args: b.input ?? {} }, ...(sig ? { thoughtSignature: sig } : {}) });
        } else {
          parts.push({ text: `[You called the tool ${b.name} with ${JSON.stringify(b.input ?? {})}]` });
        }
      } else if (b.type === "tool_result") {
        const list: Json[] = Array.isArray(b.content) ? b.content : [];
        const refs: string[] = list.filter((x) => x.type === "tool_reference").map((x) => x.tool_name);
        refs.forEach((n) => ready.add(n));
        const said = refs.length ? `Ready to call now: ${refs.join(", ")}` : textOf(b.content);
        const name = names.get(b.tool_use_id) ?? "tool";
        parts.push(
          String(b.tool_use_id).startsWith(ID)
            ? { functionResponse: { id: b.tool_use_id, name, response: { [b.is_error ? "error" : "result"]: said } } }
            : { text: `[Result of ${name}${b.is_error ? " (it failed)" : ""}: ${said}]` },
          ...list.flatMap(media),
        );
      } else {
        parts.push(...media(b));
      }
      // Claude's thinking blocks mean nothing to another model: left out.
    }
    push(m.role === "assistant" ? "model" : "user", parts);
  }
  const tools = (body.tools ?? []).filter((t: Json) => !t.defer_loading || ready.has(t.name));
  const choice = body.tool_choice?.type;
  const forced = choice === "any" || choice === "tool";
  const format = body.output_config?.format;
  const system = typeof body.system === "string" ? [{ text: body.system }] : (body.system ?? []).map((b: Json) => ({ text: b.text }));
  return {
    ...(system.length ? { systemInstruction: { parts: system } } : {}),
    contents,
    ...(tools.length
      ? {
        tools: [{ functionDeclarations: tools.map((t: Json) => ({ name: t.name, description: t.description, parametersJsonSchema: t.input_schema })) }],
        ...(forced
          ? { toolConfig: { functionCallingConfig: { mode: "ANY", ...(choice === "tool" ? { allowedFunctionNames: [body.tool_choice.name] } : {}) } } }
          : choice === "none"
          ? { toolConfig: { functionCallingConfig: { mode: "NONE" } } }
          : {}),
      }
      : {}),
    generationConfig: {
      maxOutputTokens: body.max_tokens + GEMINI_THINKING_ROOM,
      thinkingConfig: { thinkingLevel: backupModel(body.model) === BACKUP_FOR_HAIKU ? "minimal" : "low" },
      ...(format?.type === "json_schema" ? { responseMimeType: "application/json", responseJsonSchema: format.schema } : {}),
    },
  };
}

export interface BackupUsage {
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
}

/** Gemini's answer as a Messages response, or null when it is not one we can
 *  use (blocked, a broken tool call, nothing said). */
export function fromGemini(data: Json, model: string): { message: Json; usage: BackupUsage } | null {
  const c = data?.candidates?.[0];
  const content: Json[] = [];
  for (const p of c?.content?.parts ?? []) {
    if (p.thought) continue;
    if (p.functionCall?.name) {
      const id = `${ID}${crypto.randomUUID().replaceAll("-", "")}`;
      if (p.thoughtSignature) {
        if (signatures.size >= MAX_SIGNATURES) signatures.delete(signatures.keys().next().value!);
        signatures.set(id, p.thoughtSignature);
      }
      content.push({ type: "tool_use", id, name: p.functionCall.name, input: p.functionCall.args ?? {} });
    } else if (typeof p.text === "string" && p.text) {
      const last = content[content.length - 1];
      if (last?.type === "text") last.text += p.text;
      else content.push({ type: "text", text: p.text });
    }
  }
  const why = c?.finishReason;
  if (!content.length || (why !== "STOP" && why !== "MAX_TOKENS")) return null;
  const u = data.usageMetadata ?? {};
  const read = u.cachedContentTokenCount ?? 0;
  return {
    message: {
      id: `msg_gemini_${crypto.randomUUID().replaceAll("-", "")}`,
      type: "message",
      role: "assistant",
      model,
      content,
      // Cut off at the cap stays cut off, a tool call too: callers must not run half of one.
      stop_reason: why === "MAX_TOKENS" ? "max_tokens" : content.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn",
      stop_sequence: null,
      usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    },
    usage: {
      input_tokens: Math.max(0, (u.promptTokenCount ?? 0) - read),
      output_tokens: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0),
      cache_read_tokens: read,
    },
  };
}

/** A finished message as the events a streaming caller reads. */
export function asEvents(m: Json): string {
  const { content, stop_reason, ...rest } = m;
  const events: Json[] = [{ type: "message_start", message: { ...rest, content: [], stop_reason: null } }];
  content.forEach((b: Json, index: number) => {
    const isText = b.type === "text";
    events.push(
      { type: "content_block_start", index, content_block: isText ? { type: "text", text: "" } : { type: "tool_use", id: b.id, name: b.name, input: {} } },
      { type: "content_block_delta", index, delta: isText ? { type: "text_delta", text: b.text } : { type: "input_json_delta", partial_json: JSON.stringify(b.input) } },
      { type: "content_block_stop", index },
    );
  });
  events.push({ type: "message_delta", delta: { stop_reason, stop_sequence: null }, usage: { output_tokens: 0 } }, { type: "message_stop" });
  return events.map(sse).join("");
}

/** Is this Claude being unavailable to us, and not a fault in our request?
 *  "account": the key or the credit, so the next call fails the same way. */
export function claudeIsOut(status: number, body: string): "account" | "busy" | null {
  if (status === 401 || status === 402) return "account";
  if (status === 400) return /credit balance/i.test(body) ? "account" : null;
  // A 403 can be about one model or feature: Gemini answers, Claude is asked next time.
  return status === 403 || status === 429 || status >= 500 ? "busy" : null;
}

/** After an account fault, how long Claude is not asked at all. */
const SKIP_CLAUDE_MS = 60_000;

export interface BackupLog {
  model: string;
  asked: string;
  why: string;
  ok: boolean;
  usage: BackupUsage;
  latency_ms: number;
  error?: string;
}

export function withClaudeBackup(
  real: typeof fetch,
  opts: { geminiKey: string; log?: (row: BackupLog) => void; now?: () => number; search?: BackupSearch; logSearch?: (usd: number) => void; note?: (what: string) => void; idleMs?: number },
): typeof fetch {
  const now = opts.now ?? Date.now;
  let skipUntil = 0;

  /** One Gemini call, as a Messages response. Null when it gave nothing usable. */
  async function askGemini(body: Json, why: string, signal: AbortSignal | null | undefined): Promise<Json | null> {
    const model = backupModel(String(body.model));
    const started = now();
    const log = (ok: boolean, usage?: BackupUsage, error?: string) =>
      opts.log?.({ model, asked: body.model, why, ok, usage: usage ?? { input_tokens: 0, output_tokens: 0, cache_read_tokens: 0 }, latency_ms: now() - started, ...(error ? { error } : {}) });
    try {
      const res = await real(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": opts.geminiKey },
        body: JSON.stringify(toGemini(body)),
        signal,
      });
      if (!res.ok) {
        // Status only: Google's text can quote what the person wrote.
        await res.body?.cancel().catch(() => {});
        log(false, undefined, `gemini HTTP ${res.status}`);
        return null;
      }
      const data = await res.json();
      const got = fromGemini(data, model);
      if (!got) {
        log(false, undefined, `gemini stop ${String(data?.candidates?.[0]?.finishReason ?? data?.promptFeedback?.blockReason ?? "empty").slice(0, 40)}`);
        return null;
      }
      log(true, got.usage);
      return got.message;
    } catch (e) {
      log(false, undefined, `gemini ${(e as Error)?.name ?? "error"}`);
      // The caller's own limit or a person who left: that is the caller's to see.
      if (signal?.aborted) throw e;
      return null;
    }
  }

  /** Claude searches the web inside one request. Here the searches run between
   *  Gemini calls, and the caller gets the answer after them, as from Claude. */
  async function searchThenAnswer(body: Json, why: string, signal: AbortSignal | null | undefined): Promise<Json | null> {
    const own = body.tools.filter((t: Json) => !isWebSearch(t));
    // Told to report now: what Claude had read is not in the request in a form
    // Gemini can use, so its report would come from memory.
    if (body.tool_choice) return null;
    let left: number = body.tools.find(isWebSearch).max_uses ?? 5;
    let searched = false;
    const messages = [...body.messages];
    for (;;) {
      const m = await askGemini({
        ...body,
        messages,
        // First a search, and only that. After it: search again, or call the
        // tool the answer goes in (or just write, when the caller has none).
        tools: !searched ? [SEARCH_TOOL] : left > 0 ? [SEARCH_TOOL, ...own] : own,
        ...(!searched || own.length ? { tool_choice: { type: "any" } } : {}),
      }, why, signal);
      const asked: Json[] = (m?.content ?? []).filter((b: Json) => b.type === "tool_use" && b.name === SEARCH_TOOL.name);
      if (!m || !asked.length) return searched ? m : null;
      // Cut off at the cap, or a search it was not offered: no answer here.
      if (m.stop_reason !== "tool_use" || left <= 0) return null;
      const results = await Promise.all(asked.map(async (b, i) => {
        const query = String(b.input?.query ?? "").trim().slice(0, 300);
        const got = i < left && query ? await opts.search!(query, signal ?? undefined).catch(() => null) : null;
        if (got) opts.logSearch?.(got.usd);
        return { b, got, content: got?.text ?? (i < left ? "The search failed." : "No searches left.") };
      }));
      // Nothing was read: an answer now would come from memory, not the web.
      if (!results.some((r) => r.got)) return null;
      searched = true;
      left -= asked.length;
      // Another tool called beside a search is dropped: it was filled in blind.
      messages.push(
        { role: "assistant", content: m.content.filter((b: Json) => b.type !== "tool_use" || asked.includes(b)) },
        { role: "user", content: results.map((r) => ({ type: "tool_result", tool_use_id: r.b.id, content: r.content, ...(r.got ? {} : { is_error: true }) })) },
      );
    }
  }

  async function gemini(body: Json, why: string, signal: AbortSignal | null | undefined): Promise<Response | null> {
    const m = await ((body.tools ?? []).some(isWebSearch) ? searchThenAnswer : askGemini)(body, why, signal);
    if (!m) return null;
    return body.stream
      ? new Response(asEvents(m), { status: 200, headers: { "content-type": "text/event-stream" } })
      : new Response(JSON.stringify(m), { status: 200, headers: { "content-type": "application/json" } });
  }

  /** Claude started to answer. If the answer breaks: Claude once more, then Gemini. */
  async function whole(res: Response, url: string, init: RequestInit, body: Json): Promise<Response> {
    const claude = (b: Json) => real(url, { ...init, body: JSON.stringify(b) });
    if (body.stream && res.body) {
      const stream = healStream(res.body, body, {
        signal: init.signal,
        idleMs: opts.idleMs,
        onBreak: (what) => opts.note?.(`${body.model}: ${what}`),
        next: [
          async (b) => {
            const r = await claude(b).catch((e) => { if (init.signal?.aborted) throw e; return null; });
            if (r?.ok) return r.body;
            await r?.body?.cancel().catch(() => {});
            return null;
          },
          async (b) => (await gemini(b, "reply broke", init.signal))?.body ?? null,
        ],
      });
      return new Response(stream, { status: res.status, headers: res.headers });
    }
    for (let r = res, tries = 0; ; tries++) {
      try {
        const text = await r.text();
        return new Response(text, { status: r.status, headers: r.headers });
      } catch (e) {
        if (init.signal?.aborted) throw e;
        opts.note?.(`${body.model}: answer cut off`);
        const again = tries === 0 ? await claude(body).catch(() => null) : null;
        if (again?.ok) {
          r = again;
          continue;
        }
        await again?.body?.cancel().catch(() => {});
        const got = await gemini(body, "reply broke", init.signal);
        if (got) return got;
        throw e;
      }
    }
  }

  return (async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
    if (typeof url !== "string" || !url.startsWith(CLAUDE_URL) || typeof init?.body !== "string") return real(url, init);
    let body: Json;
    try {
      body = JSON.parse(init.body);
    } catch {
      return real(url, init);
    }
    if (!canTranslate(body, !!opts.search)) return real(url, init);
    if (now() < skipUntil) {
      const got = await gemini(body, "skipped", init.signal);
      if (got) return got;
      return real(url, init);
    }
    let res: Response;
    try {
      res = await real(url, init);
    } catch (e) {
      if (init.signal?.aborted) throw e;
      const got = await gemini(body, "no connection", init.signal);
      if (got) return got;
      throw e;
    }
    if (res.ok) return whole(res, url, init, body);
    const text = await res.text();
    const same = () => new Response(text, { status: res.status, headers: res.headers });
    const out = claudeIsOut(res.status, text);
    if (!out) return same();
    if (out === "account") skipUntil = now() + SKIP_CLAUDE_MS;
    return (await gemini(body, `HTTP ${res.status}`, init.signal)) ?? same();
  }) as typeof fetch;
}

/** CLAUDE_BACKUP: on unless it says "off". */
export const backupOn = (raw: string | undefined) => raw?.trim().toLowerCase() !== "off";

/** Call once, at the top of a function's index.ts. */
export function installClaudeBackup(fn: string, extra: { search?: BackupSearch } = {}): void {
  const geminiKey = Deno.env.get("GEMINI_API_KEY");
  if (!backupOn(Deno.env.get("CLAUDE_BACKUP")) || !geminiKey) return;
  const real = globalThis.fetch.bind(globalThis);
  const base = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const logRow = (row: Json) => {
    if (!base || !key) return;
    const write = real(`${base}/rest/v1/rpc/log_token_usage`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: key, Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        p_pipeline: "claude_backup", p_input_tokens: 0, p_output_tokens: 0, p_cache_read_tokens: 0,
        p_cache_creation_tokens: 0, p_latency_ms: null, p_status: "success", p_error_message: null, ...row,
      }),
    }).then((x) => x.body?.cancel(), () => {});
    // Written after the answer has gone out.
    (globalThis as Json).EdgeRuntime?.waitUntil?.(write);
  };
  globalThis.fetch = withClaudeBackup(real, {
    geminiKey,
    search: extra.search,
    note: (what) => console.log(`[claude_backup] ${fn}: reply broke, ${what}`),
    logSearch: (usd) => logRow({ p_provider: "exa", p_model: "exa-search", p_metadata: { function: fn, exa_usd: usd } }),
    log: (r) => {
      console.log(`[claude_backup] ${fn}: ${r.asked} -> ${r.model} (${r.why}) ${r.ok ? "answered" : r.error} in ${r.latency_ms} ms`);
      logRow({
        p_provider: "google", p_model: r.model, p_input_tokens: r.usage.input_tokens, p_output_tokens: r.usage.output_tokens,
        p_cache_read_tokens: r.usage.cache_read_tokens, p_metadata: { function: fn, asked: r.asked, why: r.why },
        p_latency_ms: Math.round(r.latency_ms), p_status: r.ok ? "success" : "error", p_error_message: r.error ?? null,
      });
    },
  });
}
