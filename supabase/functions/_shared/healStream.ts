/**
 * A streamed Claude reply that breaks half way goes on by itself.
 *
 * The person has already read the first half, so the reply is never started
 * again: the next answer is told what was written and goes on from there, and
 * the caller sees one reply. claudeBackup.ts gives the answers to try, in
 * order: Claude again, then Gemini.
 *
 * What makes the joint clean:
 *   - Text goes out one whole word at a time, so a break is never in a word.
 *   - A tool call or a thinking block goes out only when it is complete. Half
 *     of one is dropped, not run.
 *   - A tool call that did arrive whole ends the turn: the caller runs it and
 *     asks again, as always. Asking again here could make the call twice.
 *   - Thinking of a later answer is left out once anything was sent: its
 *     signature belongs to a request the caller never made, and Claude refuses
 *     it in the next turn.
 */
// deno-lint-ignore-file no-explicit-any
type Json = any;

/** No byte for this long is a broken stream. Claude sends pings in between. */
export const STREAM_IDLE_MS = 30_000;
/** Text with no space (Chinese, a long link) is not held longer than this. */
const HELD_TEXT = 24;

/** A later answer is held this long at its start, to see if it repeats the end. */
const JOINT_TEXT = 120;

/** `next` without the words `had` already ends with ("into your " + "into your belly"). */
function withoutRepeat(had: string, next: string): string {
  const lead = next.length - next.trimStart().length;
  const said = next.slice(lead);
  const end = had.trimEnd();
  for (let n = Math.min(end.length, said.length); n > 0; n--) {
    const same = said.slice(0, n);
    if (!end.endsWith(same)) continue;
    const before = end[end.length - n - 1] ?? " ";
    const after = said[n] ?? " ";
    // Whole words only, and never bare numbers: "10, 10, 10" is a set, not a repeat.
    if (/[\p{L}\p{N}]/u.test(before) || /[\p{L}\p{N}]/u.test(after) || !/\p{L}/u.test(same)) continue;
    const rest = said.slice(n);
    return /\s$/.test(had) ? rest.replace(/^ +/, "") : rest;
  }
  return next;
}

const GO_ON =
  "[From the app, not the user: the connection broke at the end of the text above, and the person has already read it. " +
  "Go on from that exact point. Do not repeat it, do not start again, and do not mention the break. If a tool call was next, make it.]";

export const sse = (e: Json) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`;

async function* eventsOf(body: ReadableStream<Uint8Array>, idleMs: number): AsyncGenerator<Json> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const idle = new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error("stream stalled")), idleMs); });
      const { done, value } = await Promise.race([reader.read(), idle]).finally(() => clearTimeout(timer));
      if (done) return;
      buffer += decoder.decode(value, { stream: true });
      const chunks = buffer.split("\n\n");
      buffer = chunks.pop() ?? "";
      for (const chunk of chunks) {
        const data = chunk.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("");
        if (data) yield JSON.parse(data);
      }
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}

export interface HealOptions {
  /** The answers to try after a break, in order: a stream, or null for none. */
  next: ((body: Json) => Promise<ReadableStream<Uint8Array> | null>)[];
  signal?: AbortSignal | null;
  idleMs?: number;
  onBreak?: (what: string) => void;
}

async function* healed(first: ReadableStream<Uint8Array>, body: Json, opts: HealOptions): AsyncGenerator<Json> {
  let index = 0;
  /** All text the caller has, and the text block it is still in. */
  let written = "";
  let open: number | null = null;
  let sent = false;
  let calledTool = false;

  async function* play(stream: ReadableStream<Uint8Array>, again: boolean): AsyncGenerator<Json, boolean> {
    let held = "";
    let buffered: Json[] | null = null;
    let ended = false;
    /** The first text of a later answer, which must fit what is written. */
    let joint = again && written !== "";
    let fresh = false;
    const text = (t: string): Json => {
      written += t;
      sent = true;
      return { type: "content_block_delta", index: open, delta: { type: "text_delta", text: t } };
    };
    const meet = () => {
      joint = false;
      held = withoutRepeat(written, held);
      if (/\s$/.test(written)) held = held.replace(/^ +/, "");
      // The text before it was a finished block: this is a new paragraph.
      else if (fresh && held) held = `\n\n${held.trimStart()}`;
    };
    for await (const e of eventsOf(stream, opts.idleMs ?? STREAM_IDLE_MS)) {
      if (e.type === "error") throw new Error(`stream error: ${String(e.error?.type ?? "unknown")}`);
      if (e.type === "message_start") {
        // Passed on each time: a later answer's tokens are billed too.
        yield e;
      } else if (e.type === "content_block_start") {
        if (e.content_block?.type !== "text") {
          buffered = [e];
        } else if (open === null) {
          open = index++;
          fresh = true;
          yield { ...e, index: open };
        }
      } else if (e.type === "content_block_delta") {
        if (buffered) {
          buffered.push(e);
        } else if (e.delta?.type === "text_delta") {
          held += e.delta.text;
          if (joint) {
            if (held.trim().length < JOINT_TEXT) continue;
            meet();
          }
          const cut = held.length > HELD_TEXT && !/\s/.test(held) ? held.length : held.search(/\S*$/);
          if (cut > 0) {
            yield text(held.slice(0, cut));
            held = held.slice(cut);
          }
        }
      } else if (e.type === "content_block_stop") {
        if (buffered) {
          const block: Json[] = [...buffered, e];
          const type = buffered[0].content_block?.type;
          buffered = null;
          if (type !== "tool_use" && again && sent) continue;
          if (type === "tool_use" && open !== null) {
            yield { type: "content_block_stop", index: open };
            open = null;
          }
          const at = index++;
          for (const b of block) yield { ...b, index: at };
          sent = true;
          if (type === "tool_use") calledTool = true;
        } else if (open !== null) {
          if (joint && held.trim()) meet();
          if (held) yield text(held);
          held = "";
          yield { type: "content_block_stop", index: open };
          open = null;
        }
      } else if (e.type === "message_delta") {
        ended = true;
        if (open !== null) {
          yield { type: "content_block_stop", index: open };
          open = null;
        }
        yield e;
      }
    }
    return ended;
  }

  let stream: ReadableStream<Uint8Array> | null = first;
  let why: unknown;
  for (let i = -1; ; i++) {
    if (stream) {
      try {
        if (yield* play(stream, i >= 0)) {
          yield { type: "message_stop" };
          return;
        }
        why = new Error("stream cut off");
      } catch (e) {
        // The caller's own time limit, or a person who left.
        if (opts.signal?.aborted) throw e;
        why = e;
      }
      opts.onBreak?.((why as Error)?.message ?? String(why));
      if (calledTool) {
        if (open !== null) yield { type: "content_block_stop", index: open };
        yield { type: "message_delta", delta: { stop_reason: "tool_use", stop_sequence: null }, usage: { output_tokens: 0 } };
        yield { type: "message_stop" };
        return;
      }
    }
    const ask = opts.next[i + 1];
    if (!ask) break;
    stream = await ask(
      written.trim()
        ? { ...body, messages: [...body.messages, { role: "assistant", content: [{ type: "text", text: written }] }, { role: "user", content: GO_ON }] }
        : body,
    );
  }
  yield { type: "error", error: { type: "api_error", message: `reply broke: ${(why as Error)?.message ?? "no answer"}` } };
}

export function healStream(first: ReadableStream<Uint8Array>, body: Json, opts: HealOptions): ReadableStream<Uint8Array> {
  const events = healed(first, body, opts);
  const encoder = new TextEncoder();
  return new ReadableStream({
    async pull(c) {
      const { done, value } = await events.next();
      if (done) c.close();
      else c.enqueue(encoder.encode(sse(value)));
    },
    async cancel() {
      await events.return(undefined);
    },
  });
}
