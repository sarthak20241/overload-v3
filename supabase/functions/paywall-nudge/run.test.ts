import { assertEquals } from "jsr:@std/assert@1";
import { DEFAULT_CODES } from "./emails.ts";
import type { Config, Signup, State } from "./plan.ts";
import { type Claim, type Deps, runNudge } from "./run.ts";

const NOW = new Date("2026-12-21T10:00:00Z");
const cfg: Config = { from: new Date(0), exclude: new Set(), couponLastDay: "2027-01-31" };
const ago = (m: number) => NOW.getTime() - m * 60_000;

// user_test_a = coupon arm, user_test_b = trial arm (see plan.test.ts).
function fake(signups: Signup[], states: State[], opts: { grant?: Date | null; failSend?: boolean; taken?: string[] } = {}) {
  const log: string[] = [];
  const claims = new Set(opts.taken ?? []);
  const sent: { to: string; subject: string; variant: string }[] = [];
  const deps: Deps = {
    signups: () => Promise.resolve(signups),
    state: () => Promise.resolve(states),
    claim(row: Claim) {
      log.push(`claim ${row.user_id} ${row.variant}`);
      if (claims.has(row.user_id)) return Promise.resolve(false);
      claims.add(row.user_id);
      return Promise.resolve(true);
    },
    grantTrial(id) {
      log.push(`grant ${id}`);
      return Promise.resolve(opts.grant === undefined ? new Date("2026-12-28T10:00:00Z") : opts.grant);
    },
    send(id, to, subject, _text, variant) {
      log.push(`send ${id}`);
      if (opts.failSend) return Promise.reject(new Error("resend 500"));
      sent.push({ to, subject, variant });
      return Promise.resolve({ id: "re_1" });
    },
    record(id, patch) {
      log.push(`record ${id} ${patch.status}`);
      return Promise.resolve();
    },
  };
  return { deps, log, sent };
}
const su = (id: string, m = 40): Signup => ({ id, createdAt: ago(m), firstName: "A", email: `${id}@example.com`, apple: false });
const st = (id: string, o: Partial<State> = {}): State => ({
  user_id: id, has_profile: true, tier: "free", purchase_provider: null, purchase_id: null, timezone: null,
  trialing: false, connect: false, granted_before: false, nudged: false, push_platform: "ios", ...o,
});
const base = { now: NOW, cfg, codes: DEFAULT_CODES, canReply: false, dry: false, maxSends: 20 };

Deno.test("trial: claim, then grant, then send, then record", async () => {
  const f = fake([su("user_test_b")], [st("user_test_b")]);
  const r = await runNudge(f.deps, base);
  assertEquals(f.log, ["claim user_test_b trial", "grant user_test_b", "send user_test_b", "record user_test_b sent"]);
  assertEquals(r.sent, { trial: 1, coupon: 0 });
  assertEquals(f.sent[0].subject, "Your free 7 days of Overload Pro");
});

Deno.test("coupon on iPhone: no grant", async () => {
  const f = fake([su("user_test_a")], [st("user_test_a")]);
  const r = await runNudge(f.deps, base);
  assertEquals(f.log, ["claim user_test_a coupon", "send user_test_a", "record user_test_a sent"]);
  assertEquals(r.sent, { trial: 0, coupon: 1 });
});

Deno.test("bought between the decision and the grant: no email", async () => {
  const f = fake([su("user_test_b")], [st("user_test_b")], { grant: null });
  const r = await runNudge(f.deps, base);
  assertEquals(f.log, ["claim user_test_b trial", "grant user_test_b", "record user_test_b skipped"]);
  assertEquals(f.sent.length, 0);
  assertEquals(r.skipped.not_eligible_at_grant, 1);
});

Deno.test("already claimed by another run: nothing sent", async () => {
  const f = fake([su("user_test_a")], [st("user_test_a")], { taken: ["user_test_a"] });
  await runNudge(f.deps, base);
  assertEquals(f.sent.length, 0);
});

Deno.test("a failed send is recorded and does not stop the run", async () => {
  const f = fake([su("user_test_a"), su("user_test_c", 50)], [st("user_test_a"), st("user_test_c")], { failSend: true });
  const r = await runNudge(f.deps, base);
  assertEquals(r.failed, 2);
  assertEquals(f.log.filter((l) => l.endsWith("failed")).length, 2);
});

Deno.test("dry run writes and sends nothing", async () => {
  const f = fake([su("user_test_a"), su("user_test_b"), su("user_test_d", 10)], [st("user_test_a"), st("user_test_b", { push_platform: "android" }), st("user_test_d")]);
  const r = await runNudge(f.deps, { ...base, dry: true });
  assertEquals(f.log, []);
  assertEquals(r.would_send, { trial: 1, coupon: 1 });
  assertEquals(r.skipped.too_new, 1);
});

Deno.test("the run cap stops sends, oldest sign-up first", async () => {
  const f = fake([su("user_test_a", 40), su("user_test_c", 90)], [st("user_test_a"), st("user_test_c")]);
  const r = await runNudge(f.deps, { ...base, maxSends: 1 });
  assertEquals(f.log[0], "claim user_test_c coupon");
  assertEquals(r.skipped.run_cap, 1);
});

Deno.test("out of time: no new sends start, the rest wait for the next run", async () => {
  let t = 0;
  const f = fake([su("user_test_a", 40), su("user_test_c", 90)], [st("user_test_a"), st("user_test_c")]);
  const slow = { ...f.deps, send: (...a: Parameters<Deps["send"]>) => { t += 40_000; return f.deps.send(...a); } };
  const r = await runNudge(slow, { ...base, budgetMs: 35_000, clock: () => t });
  assertEquals(r.sent.coupon, 1);
  assertEquals(r.skipped.out_of_time, 1);
});

Deno.test("an account claimed by another run does not use a slot in the cap", async () => {
  const f = fake([su("user_test_a", 90), su("user_test_c", 40)], [st("user_test_a"), st("user_test_c")], { taken: ["user_test_a"] });
  const r = await runNudge(f.deps, { ...base, maxSends: 1 });
  assertEquals(r.sent.coupon, 1);
  assertEquals(r.skipped.claimed_elsewhere, 1);
});

Deno.test("a claim that errors skips that account and the run goes on", async () => {
  const f = fake([su("user_test_a", 90), su("user_test_c", 40)], [st("user_test_a"), st("user_test_c")]);
  const deps = { ...f.deps, claim: (row: Claim) => row.user_id === "user_test_a" ? Promise.reject(new Error("check")) : f.deps.claim(row) };
  const r = await runNudge(deps, base);
  assertEquals(r.failed, 1);
  assertEquals(r.sent.coupon, 1);
});
