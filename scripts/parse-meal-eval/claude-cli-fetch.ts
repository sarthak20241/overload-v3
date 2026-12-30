/**
 * A `fetch` stand-in that answers Anthropic Messages API calls by shelling out
 * to `claude -p`, so the eval can run on a Claude subscription instead of API
 * credit.
 *
 * parseMeal.ts only ever reaches the model through `deps.fetchFn`, so nothing
 * in the pipeline needs to know. What this has to bridge:
 *
 *   - The pipeline forces a tool call (`tool_choice`), which the CLI has no
 *     equivalent for. We inline the tool's JSON Schema into the system prompt
 *     and demand a bare JSON object back, then re-wrap it as a `tool_use`
 *     content block so callers see the response shape they expect.
 *   - The CLI is an agent, not a raw completion. `--system-prompt` replaces
 *     its default prompt outright and the tool flags stop it wandering off to
 *     read files, which keeps this close to a plain model call.
 *
 * Caveats, because they matter when reading the results:
 *   - LATENCY IS MEANINGLESS here. Each call pays CLI process startup and
 *     agent-session overhead, so it is seconds slower than the real path.
 *     Use this to check correctness, never to judge speed.
 *   - Prompt caching is not exercised, and token counts are the CLI's, so
 *     the token total is not comparable to an API run either.
 */

import { spawn } from "node:child_process";
import { tmpdir } from "node:os";

// Overridable because the ceiling is the CLI's, not the pipeline's. A long
// full-day message (audit-full-day-long) can sit past 180s when the CLI is
// contended, and the harness then reports a transport timeout as a case
// failure - which reads as a regression in parse_meal and is not one.
const CLI_TIMEOUT_MS = Math.max(30_000, Number(process.env.EVAL_CLI_TIMEOUT_MS || "") || 180_000);

// No tool of the CLI's own, no MCP server. A list of names to deny was not
// enough: the owner's connectors still came along, about 20,000 tokens of them,
// and a call to one ends the run at --max-turns 1 with no answer.
// Works with CLI 2.1.353. One that does not know --tools stops with that error.
const NO_TOOLS = ["--tools", "", "--strict-mcp-config"];

/** Why the CLI gave no answer. A run that ends at --max-turns has no `result`,
 *  only a subtype. */
const cliError = (e: { result?: string; subtype?: string; errors?: unknown }): string =>
  String(e.result ?? `${e.subtype ?? "no reason given"} ${e.errors ? JSON.stringify(e.errors) : ""}`).slice(0, 400);

interface ToolDef {
  name: string;
  description?: string;
  input_schema?: unknown;
}

/** The system field is either a string or the cache-control block form. */
function systemToText(system: unknown): string {
  if (typeof system === "string") return system;
  if (Array.isArray(system)) {
    return system
      .map((b) => (b && typeof b === "object" && "text" in b ? String((b as { text: unknown }).text) : ""))
      .filter(Boolean)
      .join("\n\n");
  }
  return "";
}

/**
 * Flatten a Messages conversation to plain text. The web-lookup path is
 * multi-turn and carries tool_use / tool_result blocks, so those are rendered
 * rather than dropped - the model needs the search results to answer.
 */
function messagesToText(messages: unknown[]): string {
  const parts: string[] = [];
  for (const m of messages) {
    if (!m || typeof m !== "object") continue;
    const { role, content } = m as { role: string; content: unknown };
    const label = role === "assistant" ? "Assistant" : "User";
    if (typeof content === "string") {
      parts.push(`${label}: ${content}`);
      continue;
    }
    if (!Array.isArray(content)) continue;
    const chunks: string[] = [];
    for (const b of content) {
      if (!b || typeof b !== "object") continue;
      const block = b as Record<string, unknown>;
      if (block.type === "text") chunks.push(String(block.text));
      else if (block.type === "tool_use") {
        chunks.push(`[called ${String(block.name)} with ${JSON.stringify(block.input)}]`);
      } else if (block.type === "tool_result") {
        const c = block.content;
        chunks.push(`[result: ${typeof c === "string" ? c : JSON.stringify(c)}]`);
      }
    }
    if (chunks.length) parts.push(`${label}: ${chunks.join("\n")}`);
  }
  return parts.join("\n\n");
}

/** Pull the JSON object out of the CLI's reply, fenced or not. */
function extractJson(text: string): unknown {
  const trimmed = text.trim();
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fence ? fence[1].trim() : trimmed;
  try {
    return JSON.parse(body);
  } catch {
    // Fall back to the outermost braces: the model sometimes prefaces the
    // object with a sentence despite being told not to.
    const start = body.indexOf("{");
    const end = body.lastIndexOf("}");
    if (start === -1 || end <= start) throw new Error(`no JSON in CLI reply: ${body.slice(0, 300)}`);
    return JSON.parse(body.slice(start, end + 1));
  }
}

function runClaude(args: string[], stdin: string): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    // The child must not inherit this process's Claude Code auth context:
    //  - ANTHROPIC_API_KEY / _AUTH_TOKEN take priority over subscription OAuth,
    //    which defeats the point of routing through the CLI at all;
    //  - ANTHROPIC_BASE_URL points at the host session's endpoint, which
    //    rejects a subscription token with a 401 that reads like bad creds;
    //  - the CLAUDE_CODE_* session vars belong to the parent's session.
    const childEnv = { ...process.env };
    for (const k of Object.keys(childEnv)) {
      if (k.startsWith("CLAUDE_CODE_") || k === "ANTHROPIC_API_KEY" || k === "ANTHROPIC_AUTH_TOKEN" || k === "ANTHROPIC_BASE_URL") {
        delete childEnv[k];
      }
    }
    // Except the CI token, which is how a headless run authenticates.
    if (process.env.CLAUDE_CODE_OAUTH_TOKEN) childEnv.CLAUDE_CODE_OAUTH_TOKEN = process.env.CLAUDE_CODE_OAUTH_TOKEN;
    // Run outside the repo so the CLI does not pick up CLAUDE.md, skills, or
    // project settings - those would contaminate the prompt under test.
    const child = spawn("claude", args, { cwd: tmpdir(), env: childEnv, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`claude -p exceeded ${CLI_TIMEOUT_MS}ms`));
    }, CLI_TIMEOUT_MS);
    child.stdout.on("data", (d) => { stdout += d; });
    child.stderr.on("data", (d) => { stderr += d; });
    child.on("error", (e) => { clearTimeout(timer); reject(e); });
    child.on("close", (code) => { clearTimeout(timer); resolve({ code: code ?? -1, stdout, stderr }); });
    child.stdin.end(stdin);
  });
}

/**
 * Drop-in for `deps.fetchFn`. Only understands the Messages endpoint; anything
 * else falls through to real fetch (the eval also calls Voyage for embeddings).
 */
export interface CliFetchOptions {
  /** Run each call on the model its body names (the food box mixes Haiku and
   *  Sonnet), not the one fixed model. */
  modelFromBody?: boolean;
  /** Free tool choice, the way the API does it when tool_choice is absent or
   *  "auto": the model may answer in words, or call one or more tools at once.
   *  tool_choice "none", or no tools, is a plain text answer. Off by default,
   *  so parse_meal's forced-tool calls keep their exact contract. */
  freeChoice?: boolean;
  /** tool_choice "any" the way the API does it: one or more calls in one answer,
   *  and no answer in words. Without it "any" is exactly one call. A named tool
   *  (parse_meal) is not touched. */
  severalCalls?: boolean;
}

export function makeClaudeCliFetch(model: string, opts: CliFetchOptions = {}): typeof fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    const href = typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
    if (!href.includes("api.anthropic.com")) return fetch(url as never, init);

    const payload = JSON.parse(String(init?.body ?? "{}")) as {
      model?: string;
      system?: unknown;
      messages?: unknown[];
      tools?: ToolDef[];
      tool_choice?: { type: string; name?: string };
    };
    const callModel = opts.modelFromBody && typeof payload.model === "string" ? payload.model : model;
    if (opts.freeChoice) {
      const choice = payload.tool_choice?.type ?? "auto";
      if (choice === "auto" || choice === "none" || !(payload.tools ?? []).length) {
        return freeChoiceCall(callModel, payload, choice === "none" ? [] : payload.tools ?? []);
      }
    }

    if (opts.severalCalls && payload.tool_choice?.type === "any" && (payload.tools ?? []).length) {
      return freeChoiceCall(callModel, payload, payload.tools!, true);
    }

    const forced = payload.tool_choice?.name;
    const tools = payload.tools ?? [];
    // Two shapes the API supports and the CLI cannot:
    //   a named tool_choice  -> the model fills ONE schema (parse_meal)
    //   tool_choice "any"    -> the model PICKS a tool, then fills it (Drona
    //                           cards: propose or hold). Forcing tools[0] here
    //                           silently deletes the choice and every answer
    //                           reads as a proposal, which is how the first
    //                           B1 eval scored the model 2/6 for holds it had
    //                           written in plain words.
    const choose = !forced && tools.length > 1;
    const tool = forced ? tools.find((t) => t.name === forced) : tools[0];
    if (!tool) throw new Error(`claude-cli shim: no tool to force (tool_choice=${JSON.stringify(payload.tool_choice)})`);

    const contract = choose
      ? [
          "## Output contract",
          "",
          "You must answer by calling exactly ONE of these functions. Pick the one that fits, then produce its arguments.",
          "",
          ...tools.flatMap((t) => [
            `### ${t.name}`,
            t.description ? t.description : "",
            "Arguments JSON Schema:",
            JSON.stringify(t.input_schema, null, 2),
            "",
          ]),
          'Reply with ONLY this JSON object, nothing else: {"tool": "<function name>", "input": { ...its arguments... }}',
          "No prose, no explanation, no code fence.",
          "Do not use any tools; answer from the conversation alone.",
        ]
      : [
          "## Output contract",
          "",
          `You must answer by producing the arguments for a function called \`${tool.name}\`.`,
          tool.description ? `Its purpose: ${tool.description}` : "",
          "",
          "Its arguments must match this JSON Schema exactly:",
          "",
          JSON.stringify(tool.input_schema, null, 2),
          "",
          "Reply with ONLY that JSON object. No prose, no explanation, no code fence.",
          "Do not use any tools; answer from the conversation alone.",
        ];
    const system = [systemToText(payload.system), "", ...contract].filter(Boolean).join("\n");

    const args = [
      "-p",
      "--output-format", "json",
      "--model", callModel,
      "--system-prompt", system,
      "--max-turns", "1",
      ...NO_TOOLS,
    ];

    const { code, stdout, stderr } = await runClaude(args, messagesToText(payload.messages ?? []));

    // Parse stdout FIRST, even on a nonzero exit: the CLI reports auth and API
    // failures in the JSON envelope's `result` and leaves stderr empty, so
    // going by exit code alone turns every such failure into a bare
    // "exited 1:" with nothing to debug.
    let envelope: { result?: string; usage?: { input_tokens?: number; output_tokens?: number }; is_error?: boolean; subtype?: string; errors?: unknown } | null = null;
    try {
      envelope = JSON.parse(stdout);
    } catch { /* fall through to the raw-output error below */ }

    if (!envelope) {
      const detail = (stdout || stderr).slice(0, 400) || "(no output)";
      return new Response(`claude -p exited ${code} with no JSON envelope: ${detail}`, { status: 502 });
    }
    if (envelope.is_error || code !== 0) {
      return new Response(`claude -p failed (exit ${code}): ${cliError(envelope)}`, { status: 502 });
    }

    let input: unknown;
    let chosen = tool.name;
    try {
      input = extractJson(String(envelope.result ?? ""));
      if (choose) {
        const pick = input as { tool?: unknown; input?: unknown };
        const name = typeof pick?.tool === "string" ? pick.tool : "";
        if (!tools.some((t) => t.name === name)) throw new Error(`picked an unknown tool: ${JSON.stringify(input).slice(0, 200)}`);
        chosen = name;
        input = pick.input ?? {};
      }
    } catch (e) {
      return new Response(`claude-cli shim: ${String(e).slice(0, 400)}`, { status: 502 });
    }

    // Re-wrap as a Messages API response so callers are none the wiser.
    return new Response(
      JSON.stringify({
        id: "msg_claude_cli",
        type: "message",
        role: "assistant",
        model: callModel,
        content: [{ type: "tool_use", id: "toolu_claude_cli", name: chosen, input }],
        stop_reason: "tool_use",
        usage: {
          input_tokens: envelope.usage?.input_tokens ?? 0,
          output_tokens: envelope.usage?.output_tokens ?? 0,
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as typeof fetch;
}

/** One CLI call where the model may answer in words or call tools, as with
 *  the API's tool_choice "auto". Several tool calls in one answer are allowed,
 *  as the API allows parallel tool use. */
async function freeChoiceCall(
  model: string,
  payload: { system?: unknown; messages?: unknown[] },
  tools: ToolDef[],
  /** tool_choice "any": an answer in words is not one. */
  mustCall = false,
): Promise<Response> {
  const contract = tools.length
    ? [
      "## Output contract",
      "",
      mustCall ? "You must answer by calling one or more of these functions:" : "You may call these functions:",
      "",
      ...tools.flatMap((t) => [
        `### ${t.name}`,
        t.description ? t.description : "",
        "Arguments JSON Schema:",
        JSON.stringify(t.input_schema, null, 2),
        "",
      ]),
      ...(mustCall
        ? [
          "Reply with ONLY this JSON object, nothing else. One call is the usual answer; several run at once:",
          '  {"calls": [{"tool": "<function name>", "input": { ...its arguments... }}, ...]}',
        ]
        : [
          "Reply with ONLY one JSON object, nothing else. Either:",
          '  {"calls": [{"tool": "<function name>", "input": { ...its arguments... }}, ...]}  to call one or more functions (all run at once), or',
          '  {"text": "<your words to the user>"}  to answer without calling any.',
        ]),
      "No prose outside the JSON, no code fence.",
      "Do not use any tools of your own; answer from the conversation alone.",
    ]
    : [
      "## Output contract",
      "",
      "Answer in plain words. Do not use any tools; answer from the conversation alone.",
    ];
  const system = [systemToText(payload.system), "", ...contract].filter(Boolean).join("\n");
  const args = [
    "-p",
    "--output-format", "json",
    "--model", model,
    "--system-prompt", system,
    "--max-turns", "1",
    ...NO_TOOLS,
  ];
  const { code, stdout, stderr } = await runClaude(args, messagesToText(payload.messages ?? []));
  let envelope: { result?: string; usage?: { input_tokens?: number; output_tokens?: number }; is_error?: boolean; subtype?: string; errors?: unknown } | null = null;
  try {
    envelope = JSON.parse(stdout);
  } catch { /* below */ }
  if (!envelope) {
    return new Response(`claude -p exited ${code} with no JSON envelope: ${(stdout || stderr).slice(0, 400) || "(no output)"}`, { status: 502 });
  }
  if (envelope.is_error || code !== 0) {
    return new Response(`claude -p failed (exit ${code}): ${cliError(envelope)}`, { status: 502 });
  }
  const raw = String(envelope.result ?? "");
  let content: unknown[];
  if (!tools.length) {
    content = [{ type: "text", text: raw.trim() }];
  } else {
    try {
      const o = extractJson(raw) as { calls?: unknown; text?: unknown; tool?: unknown; input?: unknown };
      const calls = Array.isArray(o.calls) ? o.calls : typeof o.tool === "string" ? [{ tool: o.tool, input: o.input }] : [];
      if (calls.length) {
        content = calls.map((c, i) => {
          const cc = c as { tool?: unknown; input?: unknown };
          const name = typeof cc.tool === "string" ? cc.tool : "";
          if (!tools.some((t) => t.name === name)) throw new Error(`picked an unknown tool: ${name}`);
          return { type: "tool_use", id: `toolu_claude_cli_${i}`, name, input: cc.input ?? {} };
        });
      } else if (typeof o.text === "string") {
        content = [{ type: "text", text: o.text }];
      } else {
        // Valid JSON with neither calls nor text ({}): the harness, not a reply.
        return new Response(`claude-cli shim: no calls and no text in ${raw.slice(0, 200)}`, { status: 502 });
      }
    } catch (e) {
      // Words are an answer in words, even words that mention a brace. A
      // reply that STARTS like JSON (or a code fence) and broke, or that names
      // a tool that does not exist, is a harness error, never scored as a reply.
      if (String(e).includes("unknown tool") || /^\s*(\{|```)/.test(raw)) {
        return new Response(`claude-cli shim: ${String(e).slice(0, 400)}`, { status: 502 });
      }
      content = [{ type: "text", text: raw.trim() }];
    }
  }
  if (mustCall && !content.some((x) => (x as { type: string }).type === "tool_use")) {
    return new Response(`claude-cli shim: words where a call was asked: ${raw.slice(0, 200)}`, { status: 502 });
  }
  return new Response(
    JSON.stringify({
      id: "msg_claude_cli",
      type: "message",
      role: "assistant",
      model,
      content,
      stop_reason: content.some((b) => (b as { type: string }).type === "tool_use") ? "tool_use" : "end_turn",
      usage: { input_tokens: envelope.usage?.input_tokens ?? 0, output_tokens: envelope.usage?.output_tokens ?? 0 },
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}
