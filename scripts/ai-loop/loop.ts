// The learning loop for the food box. One command to remember:
//   deno run -A --node-modules-dir=none scripts/ai-loop/loop.ts next
// It says what to do now. README.md has the picture. It only READS the live
// database, calls no model by itself, and never changes the app.
import * as C from "./core.ts";
import { HOME, load, type Memory, pool, readJson, REPO, type Round, roundDir, rows, rpc, runFor, save, writeJson, writeText } from "./store.ts";

const [cmd = "next", ...args] = Deno.args;
const flag = (n: string) => { const i = args.indexOf(`--${n}`); return i < 0 ? null : args[i + 1] ?? ""; };
const has = (n: string) => args.includes(`--${n}`);
const words = C.plainWords(args);
const say = (s = "") => console.log(s);
const enc = encodeURIComponent;
const HOUR = 3_600_000;

// ── Helpers ─────────────────────────────────────────────────────────────────

type Trace = C.TraceRow & { card_lines?: number };
const m: Memory = load();
const open = () => m.state.rounds.find((r) => r.stage !== "done") ?? null;
/** Saved by start() after hidePeople, so `user_id` is P1 or P8-owner here, never an account id. */
const traces = (id: string) => readJson<Trace[]>(`${roundDir(id)}/traces.json`);
function realId(p: string): string {
  const id = Object.entries(m.people).find(([, v]) => v === p)?.[0];
  if (!id) throw new Error(`${p} is not in ${HOME}/people.json, so this person's data cannot be read`);
  return id;
}

const hidePeople = <T>(v: T): T => JSON.parse(C.hideIds(JSON.stringify(v), m.people));
async function namePeople(ids: string[]): Promise<void> {
  const fresh = [...new Set(ids)].filter((u) => u && !m.people[u]);
  if (!fresh.length) return;
  const admins = new Set((await rows<{ clerk_user_id: string }>("admin_users?select=clerk_user_id&order=clerk_user_id")).map((r) => r.clerk_user_id));
  let n = Math.max(0, ...Object.values(m.people).map((p) => parseInt(p.slice(1)) || 0));
  for (const u of fresh) m.people[u] = `P${++n}${admins.has(u) ? "-owner" : ""}`;
}
function writePacks(dir: string, brief: string, packs: unknown[]): void {
  writeText(`${dir}/BRIEF.md`, Deno.readTextFileSync(`${REPO}scripts/ai-loop/briefs/${brief}.md`));
  writeText(`${dir}/lessons.md`, readText(`${HOME}/lessons.md`) ?? "No lessons yet.\n");
  packs.forEach((p, i) => writeJson(`${dir}/pack_${i + 1}.json`, p));
}
function readText(p: string): string | null { try { return Deno.readTextFileSync(p); } catch { return null; } }
function outs<T>(dir: string, n: number): { got: T[]; missing: number[] } {
  const got: T[] = [], missing: number[] = [];
  for (let i = 1; i <= n; i++) { const v = readJson<T | null>(`${dir}/out_${i}.json`, null); if (v) got.push(v); else missing.push(i); }
  return { got, missing };
}
/** Set when a scheduled job runs one step only. */
let job: C.Job | null = null;
function askAgents(r: Round, stage: string, missing: number[], who: string): void {
  if (job && stage !== job) { say(`\nDONE. Your step is finished. The ${stage} job does the next one. Stop here.`); return; }
  say(`\nNOW: start ${missing.length} ${who} (one per pack), each a NEW agent. Give each one this text:`);
  for (const i of missing) say(`  Read ${roundDir(r.id)}/${stage}/BRIEF.md and do that job for pack_${i}.json in the same folder. Write out_${i}.json there.`);
  say("Then run `next` again.");
}
let deployed: C.Deploy[] | null = null;
/** Each version of the coach that was live, and from which second. A run's log
 *  is read once and kept in deploys.json (GitHub drops logs after 90 days). */
async function deploys(): Promise<C.Deploy[]> {
  if (deployed) return deployed;
  const run = (cmd: string, ...args: string[]) => runFor(90_000, REPO, cmd, ...args);
  if ((await run("git", "fetch", "--quiet", "origin", "main")).code) throw new Error("git could not fetch main in time, so the live code is not known. Nothing is lost: run the same command again");
  const r = await run("gh", "run", "list", "--workflow", "deploy-functions.yml", "--limit", "200", "--json", "databaseId,updatedAt,conclusion");
  if (r.code) throw new Error("gh could not list the deploys (is `gh auth status` fine?): " + r.err);
  const list = (JSON.parse(r.out) as { databaseId: number; updatedAt: string; conclusion: string }[]).filter((x) => x.conclusion === "success").sort((x, y) => y.updatedAt.localeCompare(x.updatedAt));
  const kept = readJson<Record<string, C.Deploy | null>>(`${HOME}/deploys.json`, {});
  // Back to the version that was live when the first round starts.
  const from = m.state.rounds.map((x) => x.since).sort()[0] ?? new Date(Date.now() - 7 * 86_400_000).toISOString();
  // GitHub's list is short. The older deploys we kept stay in the row.
  const listed = new Set(list.map((x) => String(x.databaseId)));
  const all: C.Deploy[] = Object.entries(kept).filter(([id, x]) => x && !listed.has(id)).map(([, x]) => x!);
  for (let i = 0; i < list.length; i += 6) {
    const part = await Promise.all(list.slice(i, i + 6).map(async (x) => {
      if (x.databaseId in kept) return kept[x.databaseId];
      const log = await run("gh", "run", "view", String(x.databaseId), "--log");
      if (log.code) throw new Error(`gh could not read the log of deploy ${x.databaseId}. The logs read so far are kept: run the same command again. ${log.err}`);
      // Not kept: once readDeployLog knows the new words, the next run reads it again.
      if (C.deployUnclear(log.out)) { say(`WARNING: the log of deploy ${x.databaseId} cannot be read. If it deployed ai-coach, scores sit on the version before it. Look at readDeployLog in core.ts.`); return null; }
      kept[x.databaseId] = C.readDeployLog(log.out);
      writeJson(`${HOME}/deploys.json`, kept);
      return kept[x.databaseId];
    }));
    all.push(...part.filter((x) => x !== null));
    if (part.some((x) => x && Date.parse(x.live_at) <= Date.parse(from))) break;
  }
  // The same server code again is not a new version.
  const out: C.Deploy[] = [];
  let last = "";
  for (const d of all.sort((x, y) => x.live_at.localeCompare(y.live_at))) {
    if ((await run("git", "cat-file", "-e", d.sha)).code && (await run("git", "fetch", "--quiet", "origin", d.sha)).code) say(`(the code of deploy ${d.sha.slice(0, 8)} is not on GitHub any more: counted as a version of its own)`);
    if (last && (await run("git", "diff", "--quiet", last, d.sha, "--", "supabase/functions/ai-coach", "supabase/functions/_shared")).code === 0) continue;
    out.push({ sha: d.sha.slice(0, 8), live_at: d.live_at }); last = d.sha;
  }
  return deployed = out;
}
const pct = (x: number) => `${Math.round(x * 100)}%`;

// ── Step 1: pull ────────────────────────────────────────────────────────────

const PULL = `${HOME}/pull.json`;
const notePull = (how: C.PullNote["how"], said: string) => writeJson(PULL, { at: new Date().toISOString(), how, said } satisfies C.PullNote);
const why = () => C.whyNothing(open(), readJson<C.PullNote | null>(PULL, null), new Date().toISOString());

async function start(): Promise<void> {
  const since = flag("since") ?? m.state.pulled_to;
  const least = Number(flag("min") ?? 0);
  if (!Number.isFinite(least)) throw new Error("--min must be a number");
  if (!since) throw new Error("first run: say from when, for example `next --since 2026-12-23T00:00:00Z`");
  const max = Number(flag("max") ?? 150);
  const all = C.notPulled(await rows<Trace>(`food_bar_traces?select=*&created_at=gt.${enc(since)}&order=created_at,id`), m.state.rounds.flatMap((r) => traces(r.id)));
  // Talks of the last 4 hours can still go on, so they wait for the next round.
  const until = C.roundEnd(all, new Date(Date.now() - 4 * HOUR).toISOString(), max);
  const mine = all.filter((r) => Date.parse(r.created_at) <= Date.parse(until));
  if (!mine.length || mine.length < least) {
    const later = all.length - mine.length;
    const said = (mine.length ? `Only ${mine.length} new messages in finished talks. A round starts at ${least}. They stay for the next run.` : `No new finished talks since ${C.ownerTime(since)}.`) +
      (later ? ` ${later} more are in talks that can still go on.` : "");
    notePull("quiet", said);
    return say(`NOTHING TO DO. ${said}`);
  }
  await namePeople(mine.map((r) => r.user_id));
  const id = `${until.slice(0, 10)}-${String(m.state.rounds.length + 1).padStart(2, "0")}`;
  const dir = roundDir(id);
  const hidden = hidePeople(mine);
  const talks = C.makeTalks(hidden);
  const packs = C.splitTalks(talks, 45);
  writeJson(`${dir}/traces.json`, hidden);
  writeJson(`${dir}/talks.json`, talks);
  writePacks(`${dir}/truth`, "truth", packs.map((p) => ({
    known: C.knownFor(m.bank, p.flatMap((t) => t.messages.map((x) => x.text))).map((b) => ({ id: b.id, food: b.food, brand: b.brand, kind: b.kind, per100: b.per100, sure: b.checked_by_owner ? "owner" : b.sure })),
    talks: p,
  })));
  const r: Round = { id, since, until, stage: "truth", packs: packs.length, messages: mine.length, counts: true };
  m.state.rounds.push(r);
  m.state.pulled_to = until;
  save(m);
  notePull("started", `The truth job started round ${id} with ${mine.length} messages.`);
  say(`Round ${id}: ${mine.length} messages, ${talks.length} talks, ${new Set(mine.map((x) => x.user_id)).size} people. ${all.length - mine.length} newer messages wait for the next round.`);
  askAgents(r, "truth", packs.map((_, i) => i + 1), "TRUTH agents");
}

// ── Step 2: truth in, judge packs out ───────────────────────────────────────

function judgeTalks(id: string, truth: C.TrueTalk[]): C.JudgeTalk[] {
  const by = new Map(traces(id).map((r) => [C.midOf(r.id), r]));
  const t = new Map(truth.map((x) => [x.sid, x]));
  return readJson<C.Talk[]>(`${roundDir(id)}/talks.json`).filter((x) => t.has(x.sid)).map((x) => ({
    sid: x.sid, person: x.person, truth: t.get(x.sid)!,
    messages: x.messages.map((q) => {
      const r = by.get(q.mid)!;
      // No path, no steps, no version: the judge sees what the person saw.
      return { mid: q.mid, at: q.at, text: q.text, photo: q.photo, card_open: r.card_open, status: r.status, served_text: r.served_text,
        items: (r.served?.items ?? []).map((i) => ({ food_name: i.food_name, grams: i.grams, quantity: i.quantity, serving_label: i.serving_label, kcal: i.kcal, protein_g: i.protein_g, source: i.source })) };
    }),
  }));
}
function takeTruth(r: Round): void {
  const dir = roundDir(r.id);
  const { got, missing } = outs<C.TrueTalk[]>(`${dir}/truth`, r.packs);
  if (missing.length) return askAgents(r, "truth", missing, "TRUTH agents");
  const talks = readJson<C.Talk[]>(`${dir}/talks.json`);
  const truth = got.flat();
  const bad = C.checkTruth(talks, truth);
  if (bad.length) { say(`The truth files have ${bad.length} faults. Send them back to the same agents (or repair them), then run \`next\`:`); bad.slice(0, 40).forEach((b) => say(`  ${b}`)); return; }
  const b = C.mergeBank(m.bank, truth, r.id);
  writeJson(`${dir}/truth.json`, truth);
  const real = judgeTalks(r.id, truth);
  if (!real.length) throw new Error(`round ${r.id} has no talk to judge: look at ${dir}/talks.json and truth.json`);
  // Old talks that were all right, with a fault we put in: do we still trust the judge?
  const old = m.state.rounds.filter((x) => x.stage === "done").slice(-3).flatMap((x) => {
    const j = readJson<C.Judged>(`${roundDir(x.id)}/judged.json`);
    const fine = new Set(j.messages.filter((q) => q.done === "yes").map((q) => q.sid));
    for (const l of j.lines) if (l.verdict !== "right") fine.delete(l.sid);
    return judgeTalks(x.id, readJson(`${roundDir(x.id)}/truth.json`)).filter((t) => fine.has(t.sid) && t.messages.every((q) => !q.photo));
  });
  const { talks: planted, plants } = C.plantFaults(old, Math.max(4, Math.round(real.length / 10)), real.length + 1, real[Math.floor(real.length / 2)].messages[0].at as string);
  const mixed: C.JudgeTalk[] = [];
  const gap = Math.max(1, Math.floor(real.length / (planted.length + 1)));
  real.forEach((t, i) => { mixed.push(t); if ((i + 1) % gap === 0 && planted.length) mixed.push(planted.shift()!); });
  mixed.push(...planted);
  const packs = Math.max(1, Math.round(mixed.reduce((a, t) => a + t.messages.length, 0) / 60));
  writePacks(`${dir}/judge`, "judge", Array.from({ length: packs }, (_, i) => mixed.filter((_, k) => k % packs === i)));
  writeJson(`${dir}/plants.json`, plants); // beside the judge's folder, never in it
  r.stage = "judge"; r.packs = packs;
  save(m);
  say(`Truth is in. New foods in the bank: ${b.added}. Used again: ${b.reused}. Bank now: ${m.bank.length}.`);
  if (b.conflicts.length) say(`Two rounds disagree (the owner decides): ${b.conflicts.join("; ")}`);
  askAgents(r, "judge", Array.from({ length: packs }, (_, i) => i + 1), "JUDGE agents");
}

// ── Step 3: marks in, cause packs out ───────────────────────────────────────

const badMids = (j: C.Judged) => new Set([...j.messages.filter((x) => x.done !== "yes").map((x) => x.mid), ...j.lines.filter((l) => l.verdict === "wrong").map((l) => l.mid)]);

async function takeMarks(r: Round): Promise<void> {
  const dir = roundDir(r.id);
  const { got, missing } = outs<C.Judged>(`${dir}/judge`, r.packs);
  if (missing.length) return askAgents(r, "judge", missing, "JUDGE agents");
  const list = traces(r.id);
  const plants = readJson<C.Plant[]>(`${dir}/plants.json`);
  const { judged: j, unknown } = C.knownMarks({ lines: got.flatMap((x) => x.lines), messages: got.flatMap((x) => x.messages) }, new Set([...list.map((x) => C.midOf(x.id)), ...plants.map((p) => p.mid)]));
  if (unknown.length) say(`The judge marked ${unknown.length} ids that are not in this round. Not counted: ${unknown.join(", ")}`);
  const lost = [...list.map((x) => C.midOf(x.id)), ...plants.map((p) => p.mid)].filter((x) => !j.messages.some((q) => q.mid === x));
  if (lost.length) { say(`The judge left out ${lost.length} messages: ${lost.join(", ")}. Send it back, then run \`next\`.`); return; }
  const s = C.scorePlants(j, plants);
  // No finished round to take good answers from: nothing was planted.
  r.judge_found = s.of ? `${s.found} of ${s.of}` : "0 of 0 (not checked)";
  if (s.of && s.found / s.of < C.JUDGE_FLOOR) {
    // Its marks do not count. Another judge does the job from the start.
    for (let i = 1; i <= r.packs; i++) Deno.renameSync(`${dir}/judge/out_${i}.json`, `${dir}/refused_judge_${i}_${Date.now()}.json`);
    save(m);
    if (job) { say(`REFUSED. The judge found only ${r.judge_found} faults that we put in ourselves, so its marks do not count. Do not try again in this run: the next judge run, a new agent, does it from the start. Stop here.`); return; }
    say(`The judge found only ${r.judge_found} faults that we put in ourselves. Its marks do not count.`);
    return askAgents(r, "judge", Array.from({ length: r.packs }, (_, i) => i + 1), "NEW JUDGE agents");
  }
  const clean = C.dropPlants(j, plants);
  r.judge_slips = C.settleVerdicts(clean);
  writeJson(`${dir}/judged.json`, clean);
  const bad = [...badMids(clean)];
  const packs = await causePacks(r, clean, bad);
  writePacks(`${dir}/cause`, "cause", packs);
  r.stage = "cause"; r.packs = packs.length;
  save(m);
  if (!s.of) say("WARNING: there was no old good answer to plant a fault in, so nobody checked this judge. Read its marks yourself (`check`) before you act on them.");
  say(`Marks are in. The judge found ${r.judge_found} faults that we put in. Code changed ${r.judge_slips} of its ${clean.lines.length} marks (arithmetic).`);
  say(`${bad.length} of ${list.length} messages need a cause.`);
  if (!packs.length) return await finish(r);
  askAgents(r, "cause", packs.map((_, i) => i + 1), "CAUSE agents");
}
async function causePacks(r: Round, j: C.Judged, bad: string[]): Promise<unknown[]> {
  const truth = readJson<C.TrueTalk[]>(`${roundDir(r.id)}/truth.json`);
  const list = traces(r.id);
  const live = await deploys();
  const [precise, alias] = await Promise.all([
    rows<Record<string, unknown>>("precise_cache?select=id,cache_key,display_name,brand,base_unit,kcal,protein_g,carb_g,fat_g,servings,evidence,verified,source_note,created_at,last_verified_at&order=id"),
    rows<Record<string, unknown>>("precise_alias?select=id,alias_key,row_id,source,confidence,created_at,user_id&order=id"),
  ]);
  const { cannotReplay, freeze } = await import("./freeze.ts");
  const { dryCase } = await import("./replay.ts");
  const saved = new Map<string, Record<string, unknown>[]>(), diary = new Map<string, Record<string, unknown>[]>();
  const cut = (v: unknown) => { const s = JSON.stringify(v ?? null); return s.length > 5000 ? `${s.slice(0, 5000)}... (cut)` : v; };
  const now = new TextDecoder().decode(new Deno.Command("git", { cwd: REPO, args: ["rev-parse", "--short=8", "origin/main"] }).outputSync().stdout).trim();
  await pool([...new Set(bad.map((mid) => realId(list.find((x) => C.midOf(x.id) === mid)!.user_id)))], async (user) => {
      saved.set(user, await rows(`user_food_cache?select=food_name,brand,kcal,protein_g,carb_g,fat_g,serving_label,serving_grams,source,origin,aliases,confirmed_at,last_logged_at&user_id=eq.${enc(user)}&order=id`));
      diary.set(user, await rows(`meal_entries?select=food_name,kcal,grams_logged,quantity,serving_unit,source,origin,copied_from,logged_via,created_at,meals!inner(user_id)&meals.user_id=eq.${enc(user)}&order=created_at,id`));
  });
  // The complete caches, for what a search by name cannot find.
  const people = [...saved.keys()];
  await namePeople(alias.map((a) => String(a.user_id ?? "")));
  const data = `${roundDir(r.id)}/cause/data`;
  writeJson(`${data}/user_cache.json`, hidePeople(Object.fromEntries(people.map((u) => [m.people[u], saved.get(u)]))));
  writeJson(`${data}/diary.json`, hidePeople(Object.fromEntries(people.map((u) => [m.people[u], diary.get(u)!.map((e) => ({ ...e, meals: undefined }))]))));
  writeJson(`${data}/precise_cache.json`, precise);
  writeJson(`${data}/precise_alias.json`, hidePeople(alias));
  writeText(`${roundDir(r.id)}/cause/PIPELINE.md`, Deno.readTextFileSync(`${REPO}scripts/ai-loop/briefs/pipeline.md`));
  /** The text the model read, built again as a replay does. */
  const modelSaw = async (t: Trace, mark: C.JudgedMessage, lines: C.JudgedLine[]): Promise<unknown> => {
    const before = C.cardBefore(list, t);
    if (!before || "photo" in (t.request ?? {}) || cannotReplay(t, undefined, [], before)?.includes("no answer")) return null;
    const c = await freeze(t, realId(t.user_id), t.user_id, undefined, lines, before, mark, { role: "fault", issues: [], look: true });
    return typeof c === "string" ? null : JSON.parse((await dryCase(c)).user || "null");
  };
  const items = await pool(bad, async (mid) => {
    const t = list.find((x) => C.midOf(x.id) === mid)!;
    const user = realId(t.user_id);
    const lines = j.lines.filter((l) => l.mid === mid);
    const names = [...new Set([...lines.flatMap((l) => [l.food, l.app_name]), ...truth.flatMap((x) => x.foods).filter((f) => f.mid === mid).flatMap((f) => [f.food, f.said])].filter((x): x is string => !!x))].slice(0, 10);
    const like = (n: unknown) => names.some((x) => C.sameFood(x, String(n)));
    const first = new Map<string, unknown>();
    for (const e of diary.get(user)!) { const k = C.nameKey(String(e.food_name)); if (like(e.food_name) && !first.has(k)) first.set(k, { ...e, meals: undefined }); }
    const mark = j.messages.find((x) => x.mid === mid)!, sid = mark.sid;
    return {
      mid, sid, at: t.created_at, code: C.versionAt(live, t.created_at), code_now: now, answered_by: t.answered_by, speed: t.speed, status: t.status, text: t.input_text, card_open: t.card_open,
      app_said: t.served_text, card_after: t.served?.items ?? [], marks: { message: j.messages.find((x) => x.mid === mid), lines }, truth: truth.find((x) => x.sid === sid)?.foods.filter((f) => f.mid === mid || f.in_final),
      right_reply: truth.find((x) => x.sid === sid)?.right_reply ?? null, recent_turns: t.request?.recent_turns ?? [],
      steps: (t.steps ?? []).map((s) => ({ ...s, input: cut(s.input), result: cut(s.result) })),
      model_saw: await modelSaw(t, mark, lines).catch(() => null),
      own_foods: saved.get(user)!.filter((c) => like(c.food_name)).slice(0, 15), first_save: [...first.values()].slice(0, 15),
      precise: precise.filter((c) => like(`${c.brand ?? ""} ${c.display_name}`)).slice(0, 12).map((c) => ({ ...c, evidence: undefined })),
      catalog: Object.fromEntries(await Promise.all(names.map(async (n) => [n, (await rpc("search_foods_ranked_with_servings", { q: n, lim: 5 })).map((f) => `${f.brand ? `${f.brand} ` : ""}${f.name}: ${f.kcal} kcal per 100 ${f.base_unit ?? "g"}`)]))),
    };
  });
  const issues = C.rankIssues(m.issues).map((i) => ({ id: i.id, title: i.title, where: i.where, cause: i.cause, state: i.state }));
  const packs = [];
  for (let i = 0; i < items.length; i += 9) packs.push({ issues, messages: hidePeople(items.slice(i, i + 9)) });
  return packs;
}

// ── Step 4: causes in, memory and cases written, report ─────────────────────

async function finish(r: Round): Promise<void> {
  const dir = roundDir(r.id);
  const { got, missing } = outs<{ rows: C.CauseRow[] }>(`${dir}/cause`, r.packs);
  if (missing.length) return askAgents(r, "cause", missing, "CAUSE agents");
  const j = readJson<C.Judged>(`${dir}/judged.json`);
  const list = traces(r.id);
  const at = new Map(list.map((x) => [C.midOf(x.id), x.created_at]));
  // Two agents can both write "new:a", so the pack number goes in the name.
  const found = got.flatMap((g, i) => g.rows.map((x) => (x.issue.startsWith("new") ? { ...x, issue: `${x.issue}#${i}` } : x)));
  const merged = C.mergeIssues(m.issues, found, r.id, at);
  C.doubtTruth(j, merged.truth_wrong, merged.kept);
  const closed = C.watchFixed(m.issues, [...at.values()], r.id);
  r.scores = C.scoreByVersion(j, at, await deploys());
  const frozen = await makeCases(r, j);
  writeJson(`${dir}/judged.json`, j);
  r.stage = "done";
  save(m);
  writeText(`${dir}/REPORT.md`, report(r, j, merged, closed, frozen));
  say(readText(`${dir}/REPORT.md`)!);
  say(`(saved: ${dir}/REPORT.md)`);
}
async function makeCases(r: Round, j: C.Judged): Promise<{ faults: number; controls: number; no: Record<string, number> }> {
  const { cannotReplay, freeze } = await import("./freeze.ts");
  const truth = new Map(readJson<C.TrueTalk[]>(`${roundDir(r.id)}/truth.json`).map((t) => [t.sid, t]));
  const list = traces(r.id);
  const bad = badMids(j);
  const out = { faults: 0, controls: 0, no: {} as Record<string, number> };
  const jobs: { mark: C.JudgedMessage; t: Trace; lines: C.JudgedLine[]; before: C.ServedItem[]; role: "fault" | "control" }[] = [];
  const add = (mark: C.JudgedMessage, role: "fault" | "control") => {
    const t = list.find((x) => C.midOf(x.id) === mark.mid)!;
    if (m.cases.some((c) => c.mid === mark.mid)) return false;
    const lines = j.lines.filter((l) => l.mid === mark.mid);
    const before = C.cardBefore(list, t);
    const no = cannotReplay(t, truth.get(mark.sid), lines, before);
    if (no) { if (role === "fault") out.no[no] = (out.no[no] ?? 0) + 1; return false; }
    jobs.push({ mark, t, lines, before: before!, role });
    return true;
  };
  const sure = j.messages.filter((q) => !q.doubt);
  out.no["our true value was wrong"] = j.messages.length - sure.length;
  if (!out.no["our true value was wrong"]) delete out.no["our true value was wrong"];
  for (const x of sure.filter((q) => bad.has(q.mid))) if (add(x, "fault")) out.faults++;
  // As many good answers as bad ones: a fix must not break them.
  const good = sure.filter((q) => !bad.has(q.mid) && j.lines.filter((l) => l.mid === q.mid).every((l) => l.verdict === "right"));
  const want = Math.max(8, out.faults);
  const step = Math.max(1, Math.floor(good.length / (want * 1.5)));
  for (let i = 0; i < good.length && out.controls < want; i += step) if (add(good[i], "control")) out.controls++;
  const made = await pool(jobs, (x) => freeze(x.t, realId(x.t.user_id), x.t.user_id, truth.get(x.mark.sid), x.lines, x.before, x.mark, { role: x.role, issues: m.issues.filter((i) => i.seen.some((s) => s.mid === x.mark.mid)).map((i) => i.id) }));
  const fresh = made.filter((x) => typeof x !== "string");
  made.forEach((x, i) => { if (typeof x === "string" && jobs[i].role === "fault") { out.no[x] = (out.no[x] ?? 0) + 1; out.faults--; } });
  C.placeCases(m.cases, fresh);
  m.cases.push(...fresh);
  out.controls = fresh.filter((x) => x.role === "control").length;
  return out;
}

function scoreLine(s: { messages: number; good: number; lines: number; right: number; close: number; unsure: number }): string {
  const a = C.rateRange(s.good, s.messages), b = C.rateRange(s.right + s.close, s.lines - s.unsure);
  return `${s.good} of ${s.messages} good (${pct(a.rate)}, true rate ${pct(a.low)} to ${pct(a.high)}) | food numbers right or close ${pct(b.rate)}`;
}
function blinds(round: string): string[] {
  const all = m.issues.flatMap((i) => i.seen.filter((s) => s.round === round && s.blind).map((s) => `- ${i.id} ${s.mid}: ${s.blind!.missing} Log: ${s.blind!.log}`));
  return all.length ? all : ["- nothing was named"];
}
function report(r: Round, j: C.Judged, g: ReturnType<typeof C.mergeIssues>, closed: string[], f: { faults: number; controls: number; no: Record<string, number> }): string {
  const sum = (k: "messages" | "good" | "partly" | "bad" | "lines" | "right" | "close" | "wrong" | "unsure") => r.scores!.reduce((a, s) => a + s[k], 0);
  const all = { messages: sum("messages"), good: sum("good"), lines: sum("lines"), right: sum("right"), close: sum("close"), unsure: sum("unsure") };
  const name = (id: string) => { const i = m.issues.find((x) => x.id === id)!; return `- ${id} ${i.title} (${new Set(i.seen.map((s) => s.mid)).size} messages)`; };
  return [
    `# Round ${r.id}`, "", `${r.since.slice(0, 16)} to ${r.until.slice(0, 16)}. Judge check: found ${r.judge_found ?? "not measured"} faults that we put in.${r.note ? ` ${r.note}` : ""}`, "",
    `**${scoreLine(all)}**. Partly: ${sum("partly")}. Bad: ${sum("bad")}. Wrong food numbers: ${sum("wrong")}.`, "",
    "## By code version", ...r.scores!.filter((s) => s.messages >= 10).map((s) => `- ${s.version} (from ${s.from.slice(0, 16)}): ${scoreLine(s)}`),
    // Under 10 messages a rate says nothing.
    ...(r.scores!.some((s) => s.messages < 10) ? [`- ${r.scores!.filter((s) => s.messages < 10).length} versions with under 10 messages each: too few to score`] : []), "",
    "## Came back after a fix", ...(g.came_back.length ? g.came_back.map(name) : ["- none"]), "", "## New", ...(g.fresh.length ? g.fresh.map(name) : ["- none"]), "", "## Seen again", ...(g.again.length ? g.again.map(name) : ["- none"]), "",
    ...(closed.length ? ["## Closed (enough clean messages after the fix)", ...closed.map(name), ""] : []),
    ...(g.truth_wrong.length ? ["## Our true value may be wrong (the owner decides)", ...g.truth_wrong.map((x) => `- ${x.mid} ${x.food ?? ""}: ${x.cause}`), ""] : []),
    ...(g.refused.length ? ["## Causes refused", ...g.refused.map((x) => `- ${x}`), ""] : []),
    "## Replay cases", `- ${f.faults} bad answers and ${f.controls} good answers added. Total ${m.cases.length} (${m.cases.filter((c) => c.set === "held").length} held back).`,
    ...Object.entries(f.no).map(([k, n]) => `- ${n} bad answers cannot be replayed: ${k}`), "",
    "## What the loop could not see (log this, and the next cause is clear)", ...blinds(r.id), "",
    "## Bad answers with no cause yet", `- ${[...badMids(j)].filter((x) => !m.issues.some((i) => i.seen.some((q) => q.mid === x))).length}`, "",
    "## Worst food numbers", ...j.lines.filter((l) => l.verdict === "wrong").sort((a, b) => Math.abs((b.app_kcal ?? 0) - (b.true_best ?? 0)) - Math.abs((a.app_kcal ?? 0) - (a.true_best ?? 0))).slice(0, 8).map((l) => `- ${l.mid} ${l.food}: app ${l.app_kcal ?? "no line"}, true ${l.true_low} to ${l.true_high} (${l.fault ?? "number"})`), "",
  ].join("\n");
}

// ── Step 5: ideas. Kept in a file of its own: another step that saves at the
//    same time writes all of Memory, and would put an old copy over it. ───────

interface Ideas { thought: string[]; open: { id: string; rounds: string[] } | null; ideas: C.Idea[] }
const IDEAS = `${HOME}/ideas.json`;
const loadIdeas = () => readJson<Ideas>(IDEAS, { thought: [], open: null, ideas: [] });
const ideaDir = (id: string) => `${HOME}/ideas/${id}`;
const askedText = (i: C.Idea) => { const a = C.askedBy(i); return a.users || a.owner ? `${a.users} users, ${a.messages} messages${a.owner ? `, and you ${a.owner} times` : ""}` : "nobody asked: a free idea"; };
const ideaLines = (i: C.Idea) => [`${i.id} [${i.state}] ${i.title} (${askedText(i)}, sure: ${i.sure})`, `    need: ${i.need}`, `    idea: ${i.idea}`, `    today: ${i.today}`, `    we know it works when: ${i.measure}`, ...(i.owner_why ? [`    you said: ${i.owner_why}`] : [])];
const KIND_TITLE: Record<C.IdeaKind, string> = { want: "People want this", log: "I could not see this", loop: "I want to change this in myself", app: "Free ideas for the app" };
const listIdeas = (list: C.Idea[]) => C.IDEA_KINDS.flatMap((k) => { const of = C.rankIdeas(list).filter((i) => i.kind === k); return ["", `## ${KIND_TITLE[k]}`, ...(of.length ? of.flatMap(ideaLines) : ["- none"])]; });

/** How the loop itself does: only what code counted. */
function health(): unknown {
  return {
    rounds: m.state.rounds.map((r) => {
      let refused = 0;
      try { for (const f of Deno.readDirSync(roundDir(r.id))) if (f.name.startsWith("refused_judge")) refused++; } catch { /* no folder */ }
      return { id: r.id, stage: r.stage, messages: r.messages, judge_found: r.judge_found, judge_slips: r.judge_slips, judge_files_refused: refused, scores: r.scores };
    }),
    true_foods: { known: m.bank.length, checked_by_owner: m.bank.filter((b) => b.checked_by_owner).length, two_rounds_disagree: m.bank.filter((b) => b.conflicts.length).length, low_sure: m.bank.filter((b) => b.sure === "low").length },
    owner_checks: m.owner.length,
    cases: { all: m.cases.length, held_back: m.cases.filter((c) => c.set === "held").length, good_answers: m.cases.filter((c) => c.role === "control").length, an_agent_must_read: m.cases.filter((c) => c.want.read).length },
    replays: m.runs.map((r) => ({ label: r.label, repeat: r.repeat, cases: r.results.length, passed: r.results.reduce((a, x) => a + x.passed, 0), of: r.results.reduce((a, x) => a + x.of, 0) })),
  };
}
function think(): void {
  const s = loadIdeas();
  const person = new Map<string, string>();
  for (const r of m.state.rounds.filter((x) => x.stage === "done")) for (const t of traces(r.id)) person.set(C.midOf(t.id), t.user_id);
  if (!s.open) {
    const left = m.state.rounds.filter((r) => r.stage === "done" && !s.thought.includes(r.id));
    if (!left.length) return say(`NOTHING TO DO. No finished round without ideas. See \`ideas\`. Tell the owner why there is no new round:\n${why()}`);
    // Oldest first, and as many as one agent can read with care.
    const now: Round[] = [];
    for (const r of left) { if (now.length && now.reduce((a, x) => a + x.messages, 0) + r.messages > 400) break; now.push(r); }
    s.open = { id: `${now.at(-1)!.id}-ideas`, rounds: now.map((r) => r.id) };
    const talks = now.flatMap((r) => {
      const by = new Map(traces(r.id).map((t) => [C.midOf(t.id), t]));
      const j = readJson<C.Judged>(`${roundDir(r.id)}/judged.json`), mark = new Map(j.messages.map((x) => [x.mid, x]));
      return readJson<C.Talk[]>(`${roundDir(r.id)}/talks.json`).map((t) => ({
        // From the traces: round one's talks were written before the owner had a mark.
        round: r.id, person: by.get(t.messages[0].mid)?.user_id ?? t.person, messages: t.messages.map((q) => {
          const x = by.get(q.mid)!, k = mark.get(q.mid);
          return { mid: q.mid, at: q.at, hour: q.local_hour, text: q.text, photo: q.photo || undefined, card_open: x.card_open || undefined, app_said: x.served_text, card: (x.served?.items ?? []).map((i) => `${i.food_name}, ${i.grams ?? "?"} g, ${i.kcal} kcal`), good: k?.done, why: k?.why ?? undefined };
        }),
      }));
    });
    writePacks(ideaDir(s.open.id), "ideas", [{
      known_ideas: s.ideas, issues: m.issues.map((i) => ({ id: i.id, title: i.title, state: i.state, cause: i.cause, fix_idea: i.fix_idea, tries: i.tries, seen: i.seen.map((x) => ({ mid: x.mid, proof: x.proof, sure: x.sure, blind: x.blind })) })),
      loop_health: health(), reports: now.map((r) => readText(`${roundDir(r.id)}/REPORT.md`)), talks,
    }]);
    writeJson(IDEAS, s);
    say(`Ideas from ${s.open.rounds.join(", ")}: ${talks.length} talks.`);
  }
  const dir = ideaDir(s.open.id);
  const got = readJson<{ rows: C.IdeaRow[] } | null>(`${dir}/out_1.json`, null);
  if (!got) {
    say(`\nNOW: one NEW agent does this job:\n  Read ${dir}/BRIEF.md and do that job for pack_1.json in the same folder. The code is in ${REPO}. Write out_1.json there.`);
    return say(job ? "Then run the same command again." : "Then run `think` again.");
  }
  if (!Array.isArray(got.rows)) throw new Error(`${dir}/out_1.json has no rows`);
  const g = C.mergeIdeas(s.ideas, got.rows, person, m.issues, new Date().toISOString());
  const of = (ids: string[]) => s.ideas.filter((i) => ids.includes(i.id));
  // An idea the owner said no to is counted, and not shown again.
  const text = [`# Ideas after ${s.open.rounds.join(", ")}`, "", "Only ideas. Nothing was changed. Answer: `idea N1 yes`, `idea N1 no --why \"...\"`, `idea N1 done`.", ...listIdeas(of(g.fresh)), "",
    "## Seen again", ...(of(g.again).filter((i) => i.state !== "no").map((i) => `- ${i.id} [${i.state}] ${i.title} (${askedText(i)})`)), ...(g.refused.length ? ["", "## Refused by code", ...g.refused.map((x) => `- ${x}`)] : []), ""].join("\n");
  writeText(`${dir}/REPORT.md`, text);
  s.thought.push(...s.open.rounds); s.open = null;
  writeJson(IDEAS, s);
  say(text); say(`(saved: ${dir}/REPORT.md)`);
}
/** Beside the memory, before a command that changes many rows at once. */
function backup(...keys: (keyof Memory)[]): string {
  const kept = `${HOME}/backup/${new Date().toISOString().replace(/[:.]/g, "-")}`;
  for (const k of keys) writeJson(`${kept}/${k}.json`, m[k]);
  return kept;
}

// ── Commands ────────────────────────────────────────────────────────────────

const issueOf = (id?: string) => { const i = m.issues.find((x) => x.id === id); if (!i) throw new Error(`no issue ${id}. See \`issues\`.`); return i; };
const runOf = (l?: string) => { const r = m.runs.filter((x) => x.label === l).at(-1); if (!r) throw new Error(`no replay run ${l}`); return r; };

async function next(): Promise<void> {
  const r = open();
  if (!r) {
    notePull("looking", "");
    try { await start(); } catch (e) { notePull("failed", (e as Error).message.slice(0, 300)); throw e; }
  }
  else if (r.stage === "truth") takeTruth(r);
  else if (r.stage === "judge") await takeMarks(r);
  else await finish(r);
}

switch (cmd) {
  case "next":
    await next();
    break;
  case "job": {
    // One scheduled job, one step. When the app opens late, all three start
    // together, so a job waits for the step before it.
    if (!["truth", "judge", "cause", "ideas"].includes(words[0])) throw new Error("job truth|judge|cause|ideas");
    job = words[0] as C.Job;
    const end = Date.now() + Number(flag("wait") ?? 540) * 1000;
    let turn = C.turnOf(job, open()?.stage ?? null);
    // "nothing" can also mean that the truth job has not started its round yet.
    while (turn !== "run" && Date.now() < end && (turn === "wait" || !open())) {
      await new Promise((ok) => setTimeout(ok, 5000));
      Object.assign(m, load());
      turn = C.turnOf(job, open()?.stage ?? null);
    }
    if (turn === "run") { if (job === "ideas") think(); else await next(); }
    else if (turn === "wait") { say(`WAIT. The ${open()!.stage} step is not finished. Run this same command again (6 times at most, then stop).`); }
    else say(`NOTHING TO DO for the ${job} job. Stop here, and tell the owner why:\n${why()}`);
    break;
  }
  case "think":
    think();
    break;
  case "ideas": {
    const all = loadIdeas().ideas;
    listIdeas(has("all") ? all : all.filter((i) => i.state === "new" || i.state === "yes")).forEach((x) => say(x));
    break;
  }
  case "idea": {
    const s = loadIdeas(), i = s.ideas.find((x) => x.id === words[0]);
    if (!i) throw new Error(`no idea ${words[0]}. See \`ideas\``);
    if (words[1]) {
      if (!["yes", "no", "done"].includes(words[1])) throw new Error("idea <id> yes|no|done --why \"...\"");
      i.state = words[1] as C.Idea["state"];
      if (flag("why")) i.owner_why = flag("why")!;
      writeJson(IDEAS, s);
    }
    ideaLines(i).forEach((x) => say(x));
    say(`    proof: ${i.proof}`);
    break;
  }
  case "split": {
    // More than one cause in one issue: split I10 parts.json
    const kept = backup("issues", "cases");
    const made = C.splitIssue(m.issues, m.cases, words[0], readJson<C.IssuePart[]>(words[1]));
    save(m);
    for (const id of made) say(`${id} ${issueOf(id).title}: ${issueOf(id).seen.length} messages, ${m.cases.filter((c) => c.issues.includes(id)).length} cases`);
    say(`${words[0]} is ${issueOf(words[0]).state}, with ${issueOf(words[0]).seen.length} messages left. The old lists are in ${kept}`);
    break;
  }
  case "recase": {
    // After a change in how a case is frozen or graded: make them all again.
    // Old runs hold other cases then, so they cannot be compared any more.
    // The old ones are kept beside them.
    const kept = backup("cases", "runs");
    // People edit their diary later, so the first picture of it is the true one.
    const was = new Map(m.cases.map((c) => [c.id, c.memory]));
    m.cases = []; m.runs = [];
    for (const r of m.state.rounds.filter((x) => x.stage === "done")) { const f = await makeCases(r, readJson(`${roundDir(r.id)}/judged.json`)); say(`${r.id}: ${f.faults} bad answers, ${f.controls} good answers${Object.entries(f.no).map(([why, n]) => `\n  ${n} left out: ${why}`).join("")}`); }
    for (const c of m.cases) c.memory = was.get(c.id) ?? c.memory;
    save(m);
    say(`The old cases and runs are in ${kept}`);
    break;
  }
  case "rescore": {
    // After a change in how versions are found: the marks stay, their version is looked up again.
    const live = await deploys(), first = m.state.rounds.map((x) => x.since).sort()[0];
    if (first && !live.some((d) => Date.parse(d.live_at) <= Date.parse(first))) throw new Error(`no deploy is known from before ${first}, so the oldest messages would lose their version. The scores stay as they are`);
    for (const r of m.state.rounds.filter((x) => x.stage === "done")) r.scores = C.scoreByVersion(readJson(`${roundDir(r.id)}/judged.json`), new Map(traces(r.id).map((t) => [C.midOf(t.id), t.created_at])), live);
    save(m);
    say("Scores are on the right versions. See `status`.");
    break;
  }
  case "status": {
    for (const r of m.state.rounds) {
      const t = r.scores ? r.scores.reduce((a, s) => ({ messages: a.messages + s.messages, good: a.good + s.good, lines: a.lines + s.lines, right: a.right + s.right, close: a.close + s.close, unsure: a.unsure + s.unsure }), { messages: 0, good: 0, lines: 0, right: 0, close: 0, unsure: 0 }) : null;
      say(`${r.id}  ${r.stage}  ${t ? scoreLine(t) : `${r.messages} messages`}  judge ${r.judge_found ?? "not measured"}`);
    }
    const marks = m.owner.filter((o) => o.what === "mark");
    say(`True foods known: ${m.bank.length} (${m.bank.filter((b) => b.checked_by_owner).length} checked by you). Your word against the judge: ${marks.filter((o) => o.agreed).length} of ${marks.length} the same.`);
    say(`Issues: ${["open", "came_back", "fixing", "watching", "closed"].map((s) => `${s} ${m.issues.filter((i) => i.state === s).length}`).join(", ")}. Replay cases: ${m.cases.length}, ${m.cases.filter((c) => c.set === "held").length} of them held back.`);
    break;
  }
  case "issues":
    for (const i of C.rankIssues(m.issues)) say(`${i.id}  ${i.state}  ${new Set(i.seen.map((s) => s.mid)).size} messages  ${m.cases.filter((c) => c.issues.includes(i.id)).length} cases  ${i.title}`);
    break;
  case "issue": {
    const i = issueOf(words[0]);
    const mine = m.cases.filter((c) => c.issues.includes(i.id));
    const held = new Set(mine.filter((c) => c.set === "held").map((c) => c.mid));
    say(`${i.id} ${i.title}\nstate: ${i.state}\nwhere: ${i.where}\ncause: ${i.cause}\nidea: ${i.fix_idea}`);
    say(`tried: ${i.tries.length ? i.tries.map((t) => `\n  ${t.kept ? "kept" : "taken out"}: ${t.what} -> ${t.result}`).join("") : "nothing yet"}`);
    for (const s of i.seen) if (!held.has(s.mid)) say(`seen: ${s.mid} ${s.food ?? ""}: ${s.proof}`);
    say(`cases: ${mine.length}, of which ${held.size} are held back (not shown).`);
    for (const c of mine) if (c.set === "train") say(`\n${c.id} "${c.input.text}"${c.input.card.length ? ` (card: ${c.input.card.map((x) => x.food_name).join(", ")})` : ""}\n  want: ${c.want.kind === "reply" ? `a good answer. ${c.want.right_reply ?? "No food logged."}` : c.want.foods.map((f) => `${f.names[0]} ${Math.round(f.low)} to ${Math.round(f.high)} kcal`).join("; ")}${c.want.read ? `\n  first time: ${c.want.first_fault} (an agent reads the new answer)` : ""}`);
    break;
  }
  case "replay": {
    const { cliModel, dryCase, replay } = await import("./replay.ts");
    const issue = flag("issue");
    const only = flag("only")?.split(",");
    const controls = m.cases.filter((c) => c.role === "control").slice(-Number(flag("controls") ?? 12));
    const cases = only ? m.cases.filter((c) => only.includes(c.id)) : issue ? [...m.cases.filter((c) => c.issues.includes(issue)), ...controls] : m.cases;
    if (!cases.length) throw new Error("no cases");
    if (has("dry")) {
      const built = await pool(cases, dryCase);
      for (const [i, c] of cases.entries()) { const d = built[i]; say(`${c.id} ${c.role} ${c.set}: ${d.chars} characters to the model, ${c.memory.length} saved rows, ${c.input.card.length} card lines`); if (has("show") && c.set === "train") say(d.user); }
      say(`${cases.length} cases build. No model was called.`);
      break;
    }
    const label = words[0];
    if (!label) throw new Error("give the run a name: `replay before-I3 --issue I3`");
    const repeat = Number(flag("repeat") ?? 2);
    if (Deno.env.get("LOOP_SPEND") !== "plan") throw new Error(`this makes about ${cases.length * repeat} to ${cases.length * repeat * 2} small model calls on your Claude plan (no API credit). Ask the owner, then set LOOP_SPEND=plan.`);
    Deno.env.delete("ANTHROPIC_API_KEY"); // The CLI would bill the key in place of the plan.
    if (m.runs.some((x) => x.label === label)) throw new Error(`a run named ${label} is there already`);
    const { run: r, reads } = await replay(cases, label, repeat, await cliModel(), say);
    // The reader's files first: a saved run that waits for a reader must have them.
    if (reads.length) {
      const dir = `${HOME}/reads/${label}`;
      writeJson(`${HOME}/reads/${label}.key.json`, reads);
      writePacks(dir, "read", [reads.map((x) => ({ ...x, case: undefined }))]);
      say(`\n${reads.length} answers need a reader. Start one NEW agent with this text (do not say which code made them):\n  Read ${dir}/BRIEF.md and do that job for pack_1.json in the same folder. Write out_1.json there.\nThen run \`read ${label}\`.`);
    }
    m.runs.push(r);
    save(m);
    const t = (f: (x: C.ReplayRun["results"][number]) => boolean) => { const x = r.results.filter(f); return `${x.reduce((a, y) => a + y.passed, 0)} of ${x.reduce((a, y) => a + y.of, 0)}`; };
    say(`\n${label} (${r.sha}): bad answers now right ${t((x) => x.role === "fault")}, good answers still right ${t((x) => x.role === "control")}, held back ${t((x) => x.set === "held")}`);
    break;
  }
  case "read": {
    const run = runOf(words[0]);
    const lost = C.takeReads(run, readJson(`${HOME}/reads/${run.label}.key.json`), readJson<{ rows: { ref: string; good: boolean; why: string }[] }>(`${HOME}/reads/${run.label}/out_1.json`).rows);
    if (lost.length) throw new Error(`the reader left out ${lost.join(", ")}`);
    save(m);
    say(`${run.label}: ${run.results.reduce((a, x) => a + x.passed, 0)} of ${run.results.reduce((a, x) => a + x.of, 0)} right.`);
    break;
  }
  case "gate": {
    const i = issueOf(words[0]);
    const after = runOf(words[2]);
    const { codePrint } = await import("./replay.ts");
    if (after.code !== await codePrint()) throw new Error(`the food code changed after the run ${after.label}, so that run says nothing about it. Replay it again under a new name`);
    const g = C.gate(runOf(words[1]), after, i.id);
    g.why.forEach((w) => say(w));
    i.tries.push({ at: new Date().toISOString(), what: flag("what") ?? words[2], result: g.why.join("; "), kept: g.keep });
    if (g.keep) i.state = "fixing";
    save(m);
    say(g.keep ? "KEEP the change. The owner decides on the merge and the deploy." : "TAKE THE CHANGE OUT. The try stays in the list.");
    if (!g.keep) Deno.exitCode = 1;
    break;
  }
  case "fixed": {
    const i = issueOf(words[0]);
    const at = flag("at") ?? (await deploys()).at(-1)?.live_at;
    if (!at) throw new Error("no finished deploy found, so the fix is not live. Give the time yourself: --at 2026-12-24T10:00:00Z");
    i.state = "watching"; i.fixed_by = words[1] ?? null; i.fixed_at = at; i.clean_since_fix = 0;
    i.clean_needed = C.cleanNeeded(i, m.state.rounds.filter((x) => x.stage === "done").reduce((n, x) => n + x.messages, 0));
    save(m);
    say(`${i.id} is watched from ${i.fixed_at}. If it shows again it is marked "came back". It closes after ${i.clean_needed} clean messages.`);
    break;
  }
  case "check": {
    // The few things worth the owner's time: what the scores lean on most.
    say("True values to check. Answer: owner truth <id> ok   or   owner truth <id> <kcal per 100>");
    for (const b of [...m.bank].filter((x) => !x.checked_by_owner).sort((a, b) => b.conflicts.length - a.conflicts.length || b.used - a.used).slice(0, 8)) say(`  ${b.id} ${b.brand ? `${b.brand} ` : ""}${b.food}: ${b.per100.kcal} kcal per 100${b.conflicts.length ? `, later also ${b.conflicts.map((c) => c.kcal).join(", ")}` : ""}`);
    const r = m.state.rounds.filter((x) => x.stage === "done").at(-1);
    if (!r) break;
    const j = readJson<C.Judged>(`${roundDir(r.id)}/judged.json`);
    const text = new Map(traces(r.id).map((t) => [C.midOf(t.id), t]));
    const seen = new Set(m.owner.map((o) => o.ref));
    const left = j.messages.filter((x) => !seen.has(x.mid));
    say("\nMarks to check. Answer: owner mark <message id> yes|partly|no");
    for (const x of [...left.filter((q) => q.done !== "yes").slice(0, 4), ...left.filter((q) => q.done === "yes").slice(0, 4)]) {
      const t = text.get(x.mid)!;
      say(`  ${x.mid} "${t.input_text.slice(0, 100)}" -> ${(t.served?.items ?? []).map((i) => `${i.food_name} ${i.kcal} kcal`).join(", ").slice(0, 160) || `"${(t.served_text ?? "").slice(0, 120)}"`}`);
    }
    break;
  }
  case "owner": {
    const [what, ref, said] = words;
    const now = new Date().toISOString();
    if (what === "truth") {
      const b = m.bank.find((x) => x.id === ref);
      if (!b || !said) throw new Error("owner truth <id> ok|<kcal per 100>");
      const kcal = said === "ok" ? b.per100.kcal! : Number(said);
      if (!Number.isFinite(kcal)) throw new Error("not a number");
      m.owner.push({ at: now, what: "truth", ref, ours: String(b.per100.kcal), theirs: String(kcal), agreed: said === "ok" });
      if (said !== "ok") writeText(`${HOME}/lessons.md`, `${readText(`${HOME}/lessons.md`) ?? "# Lessons from the owner. They win over your own view.\n"}- ${b.brand ? `${b.brand} ` : ""}${b.food}: ${kcal} kcal per 100, not ${b.per100.kcal}.${flag("why") ? ` ${flag("why")}` : ""}\n`);
      // The old macros and range belong to the old number.
      if (said !== "ok") b.per100 = { kcal };
      b.checked_by_owner = now; b.sure = "high";
    } else if (what === "mark") {
      const r = m.state.rounds.filter((x) => x.stage === "done" && traces(x.id).some((t) => C.midOf(t.id) === ref)).at(-1);
      if (!r || !["yes", "partly", "no"].includes(said)) throw new Error("owner mark <message id> yes|partly|no");
      const j = readJson<C.Judged>(`${roundDir(r.id)}/judged.json`);
      const x = j.messages.find((q) => q.mid === ref);
      if (!x) throw new Error(`${ref} was not judged in round ${r.id}, so there is no mark to change`);
      const live = await deploys(); // before anything is written: it can fail
      m.owner.push({ at: now, what: "mark", ref, ours: x.done, theirs: said, agreed: x.done === said });
      if (x.done !== said) writeText(`${HOME}/lessons.md`, `${readText(`${HOME}/lessons.md`) ?? "# Lessons from the owner. They win over your own view.\n"}- A judge marked "${x.done}", the owner says "${said}".${flag("why") ? ` ${flag("why")}` : ""}\n`);
      x.done = said as "yes";
      writeJson(`${roundDir(r.id)}/judged.json`, j);
      r.scores = C.scoreByVersion(j, new Map(traces(r.id).map((t) => [C.midOf(t.id), t.created_at])), live);
    } else throw new Error("owner truth ... or owner mark ...");
    save(m);
    say("Saved. The next truth and judge agents read it.");
    break;
  }
  case "import": {
    // Round 1 was done by hand, before this loop. Once only.
    const from = words[0];
    if (!from || m.state.rounds.length) throw new Error("import <folder of round 1>, into an empty loop only");
    const list = readJson<Trace[]>(`${from}/traces.json`);
    const real = new Map<string, string>();
    for (let i = 0; i < list.length; i += 50) for (const x of await rows<{ id: string; user_id: string }>(`food_bar_traces?select=id,user_id&id=in.(${list.slice(i, i + 50).map((t) => t.id).join(",")})&order=id`)) real.set(x.id, x.user_id);
    for (const t of list) if (real.has(t.id)) m.people[real.get(t.id)!] = t.user_id;
    const truth = [1, 2, 3, 4, 5].flatMap((i) => readJson<C.TrueTalk[]>(`${from}/truth/part${i}.json`));
    const j = readJson<C.Judged>(`${from}/judged.json`);
    const talks = readJson<C.Talk[]>(`${from}/sessions_all.json`);
    const seen = readJson<C.CauseRow[]>(`${from}/causes.json`);
    const last = list.map((t) => t.created_at).sort().at(-1)!;
    const r: Round = { id: "2026-12-23-01", since: "2026-12-16T00:00:00Z", until: new Date(Date.parse(last)).toISOString(), stage: "cause", packs: 1, messages: list.length, counts: true, note: "Done by hand, so the judge was not checked with planted faults." };
    const dir = roundDir(r.id);
    for (const [k, v] of Object.entries({ traces: list, talks, truth })) writeJson(`${dir}/${k}.json`, v);
    r.judge_slips = C.settleVerdicts(j);
    writeJson(`${dir}/judged.json`, j);
    writeJson(`${dir}/cause/out_1.json`, { rows: seen });
    C.mergeBank(m.bank, truth, r.id);
    m.state = { pulled_to: r.until, rounds: [r] };
    save(m);
    await finish(r);
    break;
  }
  default:
    say("next | job truth|judge|cause|ideas | think | ideas [--all] | idea <id> yes|no|done | split <issue> <file> | status | issues | issue <id> | replay <name> [--issue I1] [--dry] | read <name> | gate <id> <before> <after> | fixed <id> <PR> | check | owner truth|mark ...");
    Deno.exitCode = 1;
}
