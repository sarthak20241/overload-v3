// Exa client: web search for Precise's web lookup.
//
// One request does three jobs that used to be four calls (a Tavily search, a
// Tavily page fetch and two Jev calls):
//   - finds the pages,
//   - hands back each page's text and the excerpts that answer our query,
//   - judges each page against typed questions (`decisions`), which Exa runs on
//     Jev. Same question shapes and calibrated answers as jev.ts, no extra fee.
//
// Why not Anthropic's server-side web_search: it pastes every result page into
// Haiku's context and bills us to read all of it, relevant or not (about 39k
// input tokens per Precise log). Here our code sees the results first.
//
// Runtime-agnostic on purpose, like jev.ts and parseMeal.ts: no Deno globals,
// no jsr:/https: imports, fetch injected. That lets the probe drive the real
// code from Node.
//
// Never throws. A search provider that is down must degrade to the fallback
// lookup, never take a meal log with it.

import type { JevAnswer, JevQuestion } from "./jev.ts";

export const EXA_SEARCH_URL = "https://api.exa.ai/search";

/** "auto" is Exa's balanced type and fetches a page live when it holds no copy
 *  of it. "lite" costs $0.003 less and only reads stored copies. */
export const EXA_SEARCH_TYPE = "auto";
/** List price of one "auto" search with up to 10 results, page text and
 *  excerpts included (exa.ai/pricing, checked 2026-12-12). Used only when a
 *  response carries no costDollars. */
export const EXA_SEARCH_USD = 0.007;
/** Page text kept per result: long enough to reach a panel under a shop page's
 *  menus, short enough that eight results stay a small response. */
export const EXA_TEXT_CHARS = 20_000;
/** Excerpt characters asked for per result. A full Indian label panel with
 *  per-100 g and per-serving columns fits. Exa treats it as a target, not a cap. */
export const EXA_EXCERPT_CHARS = 1_500;

export interface ExaDeps {
  apiKey: string;
  timeoutMs: number;
  fetchFn?: typeof fetch;
  abortSignal?: AbortSignal;
  log?: (msg: string) => void;
}

export interface ExaDecisions {
  /** Guidance for every question. At most 5,000 characters. */
  decisionPrompt: string;
  /** 1 to 100 questions, at most 15,000 characters together. */
  questions: Record<string, JevQuestion>;
}

export interface ExaSearchOptions {
  /** ISO 3166-1 alpha-2 country the results should suit ("IN"). */
  country?: string | null;
  /** 1-10. Above 10 Exa charges per extra result. Default 8. */
  maxResults?: number;
  /** What this search is for: which pages should rank first, which are no use,
   *  and the facts wanted from them. Exa asks for it on any search that is one
   *  step of a larger job. At most 4,096 characters. */
  objective?: string;
  /** What the excerpts should answer. Default: the query. */
  excerptQuery?: string;
  decisions?: ExaDecisions;
}

export interface ExaResult {
  title: string;
  url: string;
  /** The parts of the page that answer excerptQuery, in page order. Exa marks
   *  a cut inside one with " ... ". */
  excerpts: string[];
  /** The page's text, when Exa had it. */
  text: string | null;
}

export type ExaFailure =
  | "no_key"
  | "auth"
  | "invalid_request"
  | "rate_limited"
  | "out_of_credits"
  | "overloaded"
  | "timeout"
  | "http_error"
  | "bad_response";

export type ExaSearchResult =
  | {
    ok: true;
    results: ExaResult[];
    /** Answers by question name. Empty when none were asked, or when Exa could
     *  not judge (every question refused). */
    answers: Record<string, JevAnswer>;
    /** Set when Exa rejected the optional parts and this is the bare retry:
     *  nobody judged these pages. Holds what Exa said. */
    optionsRejected?: string;
    usd: number;
  }
  | { ok: false; failure: ExaFailure; detail: string; usd: number };

function failureFor(status: number): ExaFailure {
  if (status === 401 || status === 403) return "auth";
  if (status === 400 || status === 422) return "invalid_request";
  // Named on its own so the logs say "top up", not "bug".
  if (status === 402) return "out_of_credits";
  if (status === 429) return "rate_limited";
  if (status === 503) return "overloaded";
  return "http_error";
}

/** The two Exa documents as "retry with backoff"; neither is billed. A meal's
 *  foods are looked up side by side, so a short burst can meet the per-second
 *  limit, and one short wait costs less than the fallback lookup. */
const RETRYABLE = new Set([429, 503]);
const RETRY_BASE_MS = 400;
const RETRY_MAX_MS = 1_500;

async function post(
  body: Record<string, unknown>,
  deps: ExaDeps,
): Promise<{ ok: true; data: any } | { ok: false; failure: ExaFailure; detail: string }> {
  if (!deps.apiKey) return { ok: false, failure: "no_key", detail: "EXA_API_KEY not set" };
  const fetchFn = deps.fetchFn ?? fetch;
  const controller = new AbortController();
  // One clock for both attempts: a retry never lengthens the wait.
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs);
  if (deps.abortSignal?.aborted) controller.abort();
  const onAbort = () => controller.abort();
  deps.abortSignal?.addEventListener("abort", onAbort, { once: true });
  try {
    for (let attempt = 0; ; attempt++) {
      const res = await fetchFn(EXA_SEARCH_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-api-key": deps.apiKey },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (!data || typeof data !== "object") return { ok: false, failure: "bad_response", detail: "not json" };
        return { ok: true, data };
      }
      const text = await res.text().catch(() => "");
      if (!RETRYABLE.has(res.status) || attempt > 0 || controller.signal.aborted) {
        return { ok: false, failure: failureFor(res.status), detail: `${res.status} ${text.slice(0, 160)}` };
      }
      const after = Number(res.headers.get("retry-after")) * 1000;
      await new Promise((r) => setTimeout(r, after > 0 ? Math.min(after, RETRY_MAX_MS) : RETRY_BASE_MS));
    }
  } catch (e) {
    const aborted = controller.signal.aborted;
    return { ok: false, failure: aborted ? "timeout" : "http_error", detail: String(e).slice(0, 160) };
  } finally {
    clearTimeout(timer);
    deps.abortSignal?.removeEventListener("abort", onAbort);
  }
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

/**
 * One search. A failed request reports $0: Exa bills a completed search.
 *
 * If Exa rejects the optional parts (a question it will not take, a country it
 * does not know), the search is retried ONCE without them. Pages nobody judged
 * still reach the reader, which checks the food itself; no search is no answer.
 */
export async function exaSearch(query: string, opts: ExaSearchOptions, deps: ExaDeps): Promise<ExaSearchResult> {
  const base: Record<string, unknown> = {
    query,
    type: EXA_SEARCH_TYPE,
    numResults: Math.min(Math.max(opts.maxResults ?? 8, 1), 10),
    // Text AND excerpts, where Exa's guide says pick one: an excerpt sometimes
    // holds a panel's headings and no numbers, and the page text is the backup.
    // Both are in the search price (exa.ai/docs/admin/pricing, 2026-12-12).
    contents: {
      text: { maxCharacters: EXA_TEXT_CHARS },
      highlights: { query: opts.excerptQuery ?? query, maxCharacters: EXA_EXCERPT_CHARS },
    },
  };
  const full: Record<string, unknown> = { ...base };
  if (opts.country) full.userLocation = opts.country;
  if (opts.objective) full.objective = opts.objective;
  if (opts.decisions) full.decisions = opts.decisions;
  const hasOptional = Object.keys(full).length > Object.keys(base).length;

  let res = await post(full, deps);
  let optionsRejected: string | undefined;
  if (!res.ok && res.failure === "invalid_request" && hasOptional) {
    deps.log?.(`[exa] optional params rejected, retrying bare: ${res.detail}`);
    optionsRejected = res.detail;
    res = await post(base, deps);
  }
  if (!res.ok) return { ...res, usd: 0 };

  for (const w of Array.isArray(res.data.warnings) ? res.data.warnings : []) {
    deps.log?.(`[exa] warning ${str(w?.code)} ${str(w?.path)}: ${str(w?.message).slice(0, 160)}`);
  }

  const raw = Array.isArray(res.data.results) ? res.data.results : [];
  const results: ExaResult[] = raw.map((r: any) => ({
    title: str(r?.title).slice(0, 300),
    url: str(r?.url).slice(0, 500),
    excerpts: (Array.isArray(r?.highlights) ? r.highlights : []).map(str).filter((h: string) => h.trim()),
    text: str(r?.text).trim() ? str(r.text) : null,
  }));
  const answers = res.data.decisions?.answers;
  const total = res.data.costDollars?.total;
  return {
    ok: true,
    // Every row is kept, even one with no url: the questions name a result by
    // its place in this list, so dropping one would shift the answers.
    results,
    answers: answers && typeof answers === "object" ? answers : {},
    ...(optionsRejected ? { optionsRejected } : {}),
    usd: typeof total === "number" && Number.isFinite(total) && total >= 0 ? total : EXA_SEARCH_USD,
  };
}
