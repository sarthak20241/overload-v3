/**
 * Server-only PostHog reader: HogQL through the query API.
 *
 * The key is a PostHog personal API key with query:read, in the server-only
 * env var POSTHOG_PERSONAL_API_KEY. It never reaches the browser: this file
 * imports 'server-only', so a client import fails the build.
 *
 * Every query takes its inputs through `values` (HogQL placeholders such as
 * {from}), never by building the query string from input.
 */
import 'server-only';
import { isAdmin } from './admin-check';

export const POSTHOG_PROJECT_ID = '416885';
const HOST = process.env.POSTHOG_HOST || 'https://us.posthog.com';

export const posthogPersonUrl = (distinctId: string) =>
  `${HOST}/project/${POSTHOG_PROJECT_ID}/person/${encodeURIComponent(distinctId)}`;
export const posthogReplayUrl = (sessionId: string) =>
  `${HOST}/project/${POSTHOG_PROJECT_ID}/replay/${encodeURIComponent(sessionId)}`;

export class PostHogKeyMissing extends Error {
  constructor() { super('POSTHOG_PERSONAL_API_KEY is not set'); }
}

export function posthogConfigured(): boolean {
  return !!process.env.POSTHOG_PERSONAL_API_KEY;
}

type Values = Record<string, string | number | boolean | null | string[]>;

/** Runs one HogQL query; rows come back as objects keyed by column name. */
export async function hogql<T = Record<string, unknown>>(query: string, values: Values = {}): Promise<T[]> {
  const key = process.env.POSTHOG_PERSONAL_API_KEY;
  if (!key) throw new PostHogKeyMissing();
  // The layout's redirect is not a guard for data: layouts and pages render
  // apart. Every read checks on its own (cached once per request).
  if (!(await isAdmin())) throw new Error('admin only');
  const res = await fetch(`${HOST}/api/projects/${POSTHOG_PROJECT_ID}/query/`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: {
        kind: 'HogQLQuery',
        query,
        values,
        // Fills each {filters} in the query: leave out the "Internal / Test users".
        ...(query.includes('{filters}') ? { filters: { filterTestAccounts: true } } : {}),
      },
      name: 'admin-activity',
    }),
    cache: 'no-store',
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`PostHog ${res.status}: ${text.slice(0, 300)}`);
  }
  const json = (await res.json()) as { columns?: string[]; results?: unknown[][] };
  const cols = json.columns ?? [];
  return (json.results ?? []).map((row) => {
    const o: Record<string, unknown> = {};
    cols.forEach((c, i) => { o[c] = row[i]; });
    return o as T;
  });
}
