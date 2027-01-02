/**
 * When food search sends its food_searched event, and with what.
 *
 * The screen searches 140 ms after each keystroke so the rows keep up with
 * typing. Logging each of those would fill PostHog with half words ("li",
 * "lid", "lidl y"), so this keeps only the newest finished search and sends it
 * once the person has stopped for SEARCH_SETTLE_MS, or at once when they act
 * on it (pick a food, open Quick add, hand it to Drona), clear the box or
 * leave the screen.
 *
 * The event carries the words typed, so a search that found nothing shows
 * what was missing from the catalog, not only that something was.
 *
 * No imports, so Deno can test it directly: deno test lib/foodSearchLog.test.ts
 */

/** How long the box must sit still before the search counts as the final one. */
export const SEARCH_SETTLE_MS = 1500;

/** Longer than any food name; a pasted paragraph is cut here. */
export const MAX_QUERY_CHARS = 120;

export interface FinishedSearch {
  /** The words the catalog was searched with. */
  query: string;
  /** Catalog rows that came back. */
  resultCount: number;
  /** Offline staple rows painted before the catalog answered. */
  bundledCount: number;
  /** The person's own foods that matched on the device. */
  yoursCount: number;
  /** Of resultCount, the near misses: no food had every word typed. */
  closeCount?: number;
  tab: string;
}

export type SearchLogProps = {
  query: string;
  query_length: number;
  result_count: number;
  bundled_count: number;
  yours_count: number;
  close_count: number;
  /** Nothing at all to pick: no catalog row and none of their own foods. A
   *  search with only near misses is a gap too: result_count = close_count. */
  no_results: boolean;
  tab: string;
};

/** Trimmed, inner spaces collapsed, cut at MAX_QUERY_CHARS. Case is kept. */
export function cleanSearchQuery(query: string): string {
  return query.trim().replace(/\s+/g, ' ').slice(0, MAX_QUERY_CHARS);
}

export function searchLogProps(s: FinishedSearch): SearchLogProps {
  const query = cleanSearchQuery(s.query);
  return {
    query,
    query_length: query.length,
    result_count: s.resultCount,
    bundled_count: s.bundledCount,
    yours_count: s.yoursCount,
    close_count: s.closeCount ?? 0,
    no_results: s.resultCount === 0 && s.yoursCount === 0,
    tab: s.tab,
  };
}

export interface SearchLog {
  /** The box changed. An empty box sends what was waiting (they gave up on it). */
  typing(query: string): void;
  /** A search came back; it waits SEARCH_SETTLE_MS before it is sent. */
  finished(search: FinishedSearch): void;
  /** Send what is waiting now: they acted on it or left the screen. */
  flush(): void;
}

type Timers = {
  set: (fn: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
};

const realTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

export function createSearchLog(
  send: (props: SearchLogProps) => void,
  timers: Timers = realTimers,
  settleMs = SEARCH_SETTLE_MS,
): SearchLog {
  let waiting: FinishedSearch | null = null;
  let timer: unknown = null;
  // The last search sent, so the same search coming back again (a re-render,
  // a new client) is not counted twice. Cleared once the words change.
  let sentKey: string | null = null;
  let sentQuery: string | null = null;

  const stopTimer = () => {
    if (timer !== null) timers.clear(timer);
    timer = null;
  };

  const flush = () => {
    stopTimer();
    const s = waiting;
    waiting = null;
    if (!s) return;
    const props = searchLogProps(s);
    if (!props.query) return;
    const key = `${props.tab}\n${props.query}`;
    if (key === sentKey) return;
    sentKey = key;
    sentQuery = props.query;
    send(props);
  };

  return {
    typing(query) {
      const q = cleanSearchQuery(query);
      if (q !== sentQuery) { sentKey = null; sentQuery = null; }
      // An empty box: they gave up on what was there, which still counts.
      if (!q) { flush(); return; }
      // Other words: the waiting search no longer matches the box, and the
      // one on its way replaces it when it lands. The same words (a re-run)
      // keep their wait, so a re-run that fails does not lose the search.
      if (waiting && cleanSearchQuery(waiting.query) !== q) {
        waiting = null;
        stopTimer();
      }
    },
    finished(search) {
      waiting = search;
      stopTimer();
      timer = timers.set(flush, settleMs);
    },
    flush,
  };
}
