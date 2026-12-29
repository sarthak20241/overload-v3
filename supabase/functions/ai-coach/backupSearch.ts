// The web search a stand-in for Claude uses (_shared/claudeBackup.ts): Exa,
// which we already use for food labels. Not Google's own search: its terms do
// not let us keep the results, and a food line is kept in the diary.
import { type ExaDeps, exaSearch } from "./exa.ts";
import { textForReader } from "./exaLookup.ts";

const RESULTS = 5;

/** One search as text for the model, with what it cost. Null when Exa failed. */
export async function backupSearch(query: string, deps: ExaDeps): Promise<{ text: string; usd: number } | null> {
  const s = await exaSearch(query, { maxResults: RESULTS }, deps);
  if (!s.ok) {
    deps.log?.(`[claude_backup] exa ${s.failure}`);
    return null;
  }
  const pages = s.results.flatMap((r) => {
    const t = r.url ? textForReader(r) : null;
    return t ? [`${r.title}\n${r.url}\n${t.text}`] : [];
  });
  return { text: pages.join("\n\n---\n\n") || "No pages found.", usd: s.usd };
}
