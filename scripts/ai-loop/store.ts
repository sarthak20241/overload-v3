// Where the loop keeps what it learned: outside the repo, because it holds real
// messages. ~/.config/overload/loops/food (LOOP_HOME to change it).
import type { BankFood, Issue, ReplayCase, ReplayRun, Score } from "./core.ts";

const home = Deno.env.get("HOME");
if (!home && !Deno.env.get("LOOP_HOME")) throw new Error("HOME is not set. Set LOOP_HOME to the folder of the loop's memory.");
export const HOME = Deno.env.get("LOOP_HOME") ?? `${home}/.config/overload/loops/food`;
export const REPO = new URL("../../", import.meta.url).pathname;

export interface Round {
  id: string; since: string; until: string; stage: "truth" | "judge" | "cause" | "done"; packs: number;
  messages: number; judge_found?: string; judge_slips?: number; counts: boolean; scores?: Score[]; note?: string;
}
export interface Memory {
  state: { pulled_to: string | null; rounds: Round[] };
  people: Record<string, string>; // real id -> P1, P2 ...
  bank: BankFood[]; issues: Issue[]; cases: ReplayCase[];
  runs: ReplayRun[];
  /** The owner's word on a truth or a mark. It always wins, and it is the check on the judge. */
  owner: { at: string; what: "truth" | "mark"; ref: string; ours: string; theirs: string; agreed: boolean }[];
}
const EMPTY: Memory = { state: { pulled_to: null, rounds: [] }, people: {}, bank: [], issues: [], cases: [], runs: [], owner: [] };

export function readJson<T>(path: string, or?: T): T {
  try { return JSON.parse(Deno.readTextFileSync(path)); }
  catch (e) { if (or !== undefined && e instanceof Deno.errors.NotFound) return or; throw new Error(`${path}: ${(e as Error).message}`); }
}
/** Written beside the file and moved over it, so a stop half way loses nothing. */
export function writeJson(path: string, v: unknown): void {
  Deno.mkdirSync(path.slice(0, path.lastIndexOf("/")), { recursive: true, mode: 0o700 });
  Deno.writeTextFileSync(`${path}.tmp`, JSON.stringify(v, null, 1), { mode: 0o600 });
  Deno.renameSync(`${path}.tmp`, path);
}
export function writeText(path: string, v: string): void {
  Deno.mkdirSync(path.slice(0, path.lastIndexOf("/")), { recursive: true, mode: 0o700 });
  Deno.writeTextFileSync(path, v, { mode: 0o600 });
}
export function load(): Memory {
  return Object.fromEntries(Object.entries(EMPTY).map(([k, v]) => [k, readJson(`${HOME}/${k}.json`, structuredClone(v))])) as unknown as Memory;
}
/** The state goes last: when another job reads "my turn now", all the rest is there. */
export function save(m: Memory): void {
  for (const [k, v] of Object.entries(m)) if (k !== "state") writeJson(`${HOME}/${k}.json`, v);
  writeJson(`${HOME}/state.json`, m.state);
}
export const roundDir = (id: string) => `${HOME}/rounds/${id}`;

/** Runs a command and gives up after `ms`: a dead connection once held a job for over an hour. */
export async function runFor(ms: number, cwd: string, cmd: string, ...args: string[]): Promise<{ code: number; out: string; err: string }> {
  const p = new Deno.Command(cmd, { cwd, args, stdin: "null", stdout: "piped", stderr: "piped" }).spawn();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Not only the kill: a child of the command can keep the pipe open.
  const late = new Promise<null>((ok) => { timer = setTimeout(() => { try { p.kill("SIGKILL"); } catch { /* it just ended */ } p.unref(); ok(null); }, ms); });
  const o = await Promise.race([p.output(), late]);
  clearTimeout(timer);
  if (!o) return { code: 124, out: "", err: `${cmd} ${args[0] ?? ""} gave no answer in ${Math.round(ms / 1000)} seconds, so it was stopped` };
  return { code: o.code, out: new TextDecoder().decode(o.stdout), err: new TextDecoder().decode(o.stderr) };
}

// ── The live database, read only ────────────────────────────────────────────

/** KEY=value lines: with `export`, with quotes, with a comment behind. */
export function parseEnv(text: string): Record<string, string> {
  return Object.fromEntries(text.split("\n").map((l) => l.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|(.*?))\s*(?:\s#.*)?$/)).filter((x) => !!x).map((x) => [x![1], x![2] ?? x![3] ?? x![4] ?? ""]));
}
function env(): Record<string, string> {
  const git = new Deno.Command("git", { args: ["-C", REPO, "rev-parse", "--path-format=absolute", "--git-common-dir"] }).outputSync();
  // Not a git folder: look beside this copy.
  const main = git.success ? new TextDecoder().decode(git.stdout).trim().replace(/\/\.git$/, "") : REPO.replace(/\/$/, "");
  const file = Deno.env.get("LOOP_ENV") ?? `${main}/.env.local`;
  let text: string;
  try { text = Deno.readTextFileSync(file); } catch { throw new Error(`cannot read ${file}. Set LOOP_ENV to the file with EXPO_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.`); }
  return parseEnv(text);
}
export async function again(f: () => Promise<Response>, waitMs = 1000): Promise<Response> {
  for (let i = 1;; i++) {
    try { const r = await f(); if (r.status < 500 || i === 4) return r; await r.body?.cancel(); }
    catch (e) { if (i === 4) throw e; }
    await new Promise((ok) => setTimeout(ok, waitMs * i));
  }
}
let conn: { url: string; key: string } | null = null;
/** The two search functions the app itself uses. They only read. */
const READ_RPC = new Set(["search_foods_ranked_with_servings", "precise_cache_candidates"]);
/** A GET, or a POST to one of the two searches. Nothing else can be sent. */
async function call(path: string, headers: Record<string, string>, search?: Record<string, unknown>): Promise<unknown> {
  if (path.startsWith("rpc/") !== !!search || (search && !READ_RPC.has(path.slice(4)))) throw new Error(`the loop only reads: ${path.split("?")[0]} is not on its list`);
  if (!conn) { const e = env(); conn = { url: e.EXPO_PUBLIC_SUPABASE_URL, key: e.SUPABASE_SERVICE_ROLE_KEY }; if (!conn.url || !conn.key) throw new Error("no Supabase url or service key in .env.local"); }
  // Reads only, so a lost connection or a busy server is safe to try again.
  const r = await again(() => fetch(`${conn!.url}/rest/v1/${path}`, { ...(search ? { method: "POST", body: JSON.stringify(search) } : {}), headers: { apikey: conn!.key, authorization: `Bearer ${conn!.key}`, "content-type": "application/json", ...headers } }));
  if (!r.ok) throw new Error(`read failed (${r.status}) ${path.split("?")[0]}: ${(await r.text()).slice(0, 200)}`);
  return await r.json();
}
/** Every row of a read, 500 at a time. GET only. */
export async function rows<T = Record<string, unknown>>(path: string): Promise<T[]> {
  // Without an order the database may give a row twice, or never, between pages.
  if (!/[?&]order=/.test(path)) throw new Error(`a paged read needs an order: ${path.split("?")[0]}`);
  const out: T[] = [];
  for (let at = 0;; at += 500) {
    const page = await call(path, { range: `${at}-${at + 499}`, "range-unit": "items" }) as T[];
    out.push(...page);
    if (page.length < 500) return out;
  }
}
export async function rpc<T = Record<string, unknown>>(name: string, body: Record<string, unknown>): Promise<T[]> {
  const r = await call(`rpc/${name}`, {}, body);
  return Array.isArray(r) ? r as T[] : [];
}
/** Six reads at a time, answers in order. */
export async function pool<A, B>(list: A[], f: (a: A) => Promise<B>): Promise<B[]> {
  const out: B[] = new Array(list.length);
  let at = 0;
  await Promise.all(Array.from({ length: 6 }, async () => { for (let i = at++; i < list.length; i = at++) out[i] = await f(list[i]); }));
  return out;
}
