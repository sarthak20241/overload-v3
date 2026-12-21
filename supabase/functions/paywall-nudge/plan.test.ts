import { assertEquals } from "jsr:@std/assert@1";
import { armFor, type Config, decide, isAppleRelay, platformOf, type Signup, type State } from "./plan.ts";

const NOW = new Date("2026-12-21T10:00:00Z");
const cfg: Config = {
  from: new Date("2026-12-21T00:00:00Z"),
  exclude: new Set(["user_owner"]),
  couponLastDay: "2027-01-31",
};
const minsAgo = (m: number) => NOW.getTime() - m * 60_000;
const signup = (o: Partial<Signup> = {}): Signup => ({
  id: "user_abc",
  createdAt: minsAgo(40),
  firstName: "Asha",
  email: "asha@example.com",
  apple: false,
  ...o,
});
const state = (o: Partial<State> = {}): State => ({
  user_id: "user_abc",
  has_profile: true,
  tier: "free",
  purchase_provider: null,
  purchase_id: null,
  timezone: "Asia/Kolkata",
  trialing: false,
  connect: false,
  granted_before: false,
  nudged: false,
  push_platform: "ios",
  ...o,
});

Deno.test("a free iPhone account 40 minutes old gets its arm", () => {
  assertEquals(decide(signup(), state(), NOW, "coupon", cfg), {
    send: true, arm: "coupon", variant: "coupon", platform: "ios", appleRelay: false, note: null,
  });
  assertEquals(decide(signup(), state(), NOW, "trial", cfg).send, true);
});

Deno.test("the window: not before 30 minutes, not after 3 hours, not before launch", () => {
  assertEquals(decide(signup({ createdAt: minsAgo(29) }), state(), NOW, "trial", cfg), { send: false, reason: "too_new" });
  assertEquals(decide(signup({ createdAt: minsAgo(181) }), state(), NOW, "trial", cfg), { send: false, reason: "too_old" });
  const late = { ...cfg, from: new Date(minsAgo(35)) };
  assertEquals(decide(signup(), state(), NOW, "trial", late), { send: false, reason: "before_launch" });
});

Deno.test("never twice, never to a paying, trialing or excluded account", () => {
  const no = (s: State | undefined, u = signup()) => decide(u, s, NOW, "trial", cfg);
  assertEquals(no(state({ nudged: true })), { send: false, reason: "already_nudged" });
  assertEquals(no(state({ purchase_provider: "apple", tier: "monthly" })), { send: false, reason: "store_purchase" });
  assertEquals(no(state({ purchase_id: "GPA.123" })), { send: false, reason: "store_purchase" });
  assertEquals(no(state({ tier: "monthly" })), { send: false, reason: "paying_or_pro" });
  assertEquals(no(state({ trialing: true })), { send: false, reason: "trialing" });
  assertEquals(no(state({ connect: true })), { send: false, reason: "connect" });
  assertEquals(no(state({ granted_before: true })), { send: false, reason: "granted_before" });
  assertEquals(no(state(), signup({ id: "user_owner" })), { send: false, reason: "excluded" });
  assertEquals(no(state(), signup({ email: null })), { send: false, reason: "no_verified_email" });
});

Deno.test("no profile row yet still counts as free", () => {
  assertEquals(decide(signup(), undefined, NOW, "trial", cfg).send, true);
});

Deno.test("the coupon half off iPhone, or after the codes end, gets the trial", () => {
  const android = decide(signup(), state({ push_platform: "android" }), NOW, "coupon", cfg);
  assertEquals(android, { send: true, arm: "coupon", variant: "trial", platform: "android", appleRelay: false, note: "not_iphone" });
  const unknown = decide(signup(), state({ push_platform: null }), NOW, "coupon", cfg);
  assertEquals(unknown.send && unknown.variant, "trial");
  const ended = decide(signup(), state(), new Date("2027-02-01T00:30:00Z"), "coupon", {
    ...cfg, from: new Date(0),
  });
  // 40 minutes before Feb 1 00:30 is still inside the window only if createdAt moves with it.
  assertEquals(ended, { send: false, reason: "too_old" });
  const feb = new Date("2027-02-01T10:00:00Z");
  const endedOk = decide(signup({ createdAt: feb.getTime() - 40 * 60_000 }), state(), feb, "coupon", cfg);
  assertEquals(endedOk.send && endedOk.variant, "trial");
  assertEquals(endedOk.send && endedOk.note, "codes_ended");
});

Deno.test("platform: push token, then Sign in with Apple or a relay address", () => {
  assertEquals(platformOf("android", "x@privaterelay.appleid.com", true), "android");
  assertEquals(platformOf(null, "x@privaterelay.appleid.com", false), "ios");
  assertEquals(platformOf(null, "x@gmail.com", true), "ios");
  assertEquals(platformOf(null, "x@gmail.com", false), "unknown");
  assertEquals(isAppleRelay("AB12@PrivateRelay.AppleID.com"), true);
});

Deno.test("the arm is fixed per account and matches the SQL rule", async () => {
  assertEquals(await armFor("user_abc"), await armFor("user_abc"));
  // Same answers as get_byte(sha256(convert_to(id, 'UTF8')), 0) % 2 in Postgres
  // (Postgres gave these four on Dec 21).
  assertEquals(await armFor("user_test_a"), "coupon");
  assertEquals(await armFor("user_test_b"), "trial");
  assertEquals(await armFor("user_test_c"), "coupon");
  assertEquals(await armFor("user_test_d"), "trial");
  const ids = ["user_a", "user_b", "user_c", "user_d", "user_e", "user_f", "user_g", "user_h"];
  const arms = await Promise.all(ids.map(armFor));
  assertEquals(new Set(arms).size, 2);
});
