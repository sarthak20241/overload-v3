// deno test --allow-all lib/pushAsk.test.ts
//
// When the app asks for push permission (not on first open: after a food log
// on a second day), and where a tapped push lands.

import { assert, assertEquals, assertFalse } from "jsr:@std/assert@1";
import { ASK_COPY, askDecision, askThenSave, noteFoodDay, pushRoute, REASK_AFTER_DAYS, REPORT_AGAIN_MS, reportTokenFail, showWhileOpen, tokenFail, tokenFailKey } from "./pushAsk.ts";

const NOW = "2026-11-20T10:00:00Z";

Deno.test("food days: distinct, newest kept, at most 14", () => {
  let d: string[] = [];
  d = noteFoodDay(d, "2026-11-01");
  d = noteFoodDay(d, "2026-11-01");
  assertEquals(d, ["2026-11-01"]);
  for (let i = 2; i <= 20; i++) d = noteFoodDay(d, `2026-11-${String(i).padStart(2, "0")}`);
  assertEquals(d.length, 14);
  assertEquals(d[d.length - 1], "2026-11-20");
  assert(!d.includes("2026-11-01"));
});

Deno.test("first day of logging: wait (never on first open, never on day one)", () => {
  assertEquals(askDecision({ days: ["2026-11-20"], askedAt: null, perm: "undetermined", now: NOW }), "wait");
  assertEquals(askDecision({ days: [], askedAt: null, perm: "undetermined", now: NOW }), "wait");
});

Deno.test("a log on a second day: ask", () => {
  assertEquals(askDecision({ days: ["2026-11-19", "2026-11-20"], askedAt: null, perm: "undetermined", now: NOW }), "ask");
});

Deno.test("already granted (trial reminder, Drona build): just save the token", () => {
  assertEquals(askDecision({ days: [], askedAt: null, perm: "granted", now: NOW }), "sync");
});

Deno.test("denied, blocked, or no native module: never ask", () => {
  for (const perm of ["denied", "missing"] as const) {
    assertEquals(askDecision({ days: ["2026-11-19", "2026-11-20"], askedAt: null, perm, now: NOW }), "never");
  }
});

Deno.test("said Not now: ask again only after the wait", () => {
  const days = ["2026-11-19", "2026-11-20"];
  assertEquals(askDecision({ days, askedAt: "2026-11-10T10:00:00Z", perm: "undetermined", now: NOW }), "wait");
  const longAgo = new Date(Date.parse(NOW) - (REASK_AFTER_DAYS + 1) * 86_400_000).toISOString();
  assertEquals(askDecision({ days, askedAt: longAgo, perm: "undetermined", now: NOW }), "ask");
});

Deno.test("tap: a food lapse push opens Nutrition; anything else is not ours", () => {
  assertEquals(pushRoute({ type: "food_lapse", screen: "nutrition" }), "/nutrition");
  assertEquals(pushRoute({ type: "ready", target: "x" }), null);
  assertEquals(pushRoute({ type: "workout", screen: "today", key: "2026-12-18" }), "/(app)?today=push");
  // Our own message (drona-push send): the screen it names, home when unknown.
  assertEquals(pushRoute({ type: "drona", screen: "nutrition" }), "/nutrition");
  assertEquals(pushRoute({ type: "drona", screen: "home" }), "/");
  // A Connect buyer who never finished: the push opens the ChatGPT/Claude setup.
  assertEquals(pushRoute({ type: "drona", screen: "connect" }), "/connect-ai");
  assertEquals(pushRoute({ type: "drona", screen: "somewhere-else" }), "/");
  assertEquals(pushRoute({ type: "drona" }), "/");
  // The reminder the widget guide set: the guide opens over home, and it shows with the app open too.
  assertEquals(pushRoute({ type: "widget_guide" }), "/");
  assert(showWhileOpen({ type: "widget_guide" }));
  assertEquals(pushRoute({}), null);
});

Deno.test("ask copy: coach voice, short, no dashes, no numbers", () => {
  for (const s of [ASK_COPY.title, ASK_COPY.body, ASK_COPY.yes]) {
    assert(!s.includes("—") && !s.includes("–"), s);
    assert(!/\d/.test(s), s);
  }
  assert(ASK_COPY.body.length <= 140);
});

// A yes to the OS prompt saves the token at once, wherever the ask is. The
// saver that runs on app open (PushSync) lives in app/(app)/_layout.tsx, and
// sign-up's plan screen and paywall sit outside that group: a yes there was
// never saved for anyone who left before the dashboard.
Deno.test("a yes saves the token at once; a no saves nothing", async () => {
  let saves = 0;
  assertEquals(await askThenSave(async () => true, async () => { saves++; }), true);
  assertEquals(saves, 1);
  assertEquals(await askThenSave(async () => false, async () => { saves++; }), false);
  assertEquals(saves, 1);
});

Deno.test("the ask never waits on the save, and a failed save is not an error", async () => {
  let release = () => {};
  const slow = new Promise<void>((r) => { release = r; });
  assertEquals(await askThenSave(async () => true, () => slow), true); // returns before the save ends
  release();
  assertEquals(await askThenSave(async () => true, () => Promise.reject(new Error("offline"))), true);
  // A save that throws before it returns a promise still never fails the ask.
  assertEquals(await askThenSave(async () => true, () => { throw new Error("no module"); }), true);
});

Deno.test("no code asks for notification permission without saving the token", async () => {
  // The wrapper itself, and the one place that uses it.
  const allowed = new Set(["lib/notifications.ts", "lib/pushRegistration.ts"]);
  const offenders: string[] = [];
  const walk = async (dir: string) => {
    for await (const e of Deno.readDir(dir)) {
      const path = `${dir}/${e.name}`;
      if (e.isDirectory) await walk(path);
      else if (/\.tsx?$/.test(e.name) && !e.name.includes(".test.")) {
        if (/\brequestNotificationPermission\s*\(/.test(await Deno.readTextFile(path))) offenders.push(path);
      }
    }
  };
  const root = new URL("..", import.meta.url).pathname;
  for (const dir of ["app", "components", "hooks", "lib"]) await walk(`${root}${dir}`);
  assertEquals(
    offenders.map((p) => p.slice(root.length)).filter((p) => !allowed.has(p)),
    [],
    "use requestPushPermission from lib/pushRegistration.ts",
  );
});

Deno.test("push ask: one Continue button, so it always goes on to the phone's ask (App Review 5.1.1(iv))", () => {
  assertEquals(ASK_COPY.yes, "Continue");
  assertFalse("no" in ASK_COPY, "no way to close the message before the phone asks");
});

Deno.test("open app: our server pushes show, kept-sheet notices and unknown data stay hidden", () => {
  assert(showWhileOpen({ type: "drona", screen: "home", campaign: "dec9-drona-schedule" }));
  assert(showWhileOpen({ type: "drona" }));
  assert(showWhileOpen({ type: "food_lapse" }));
  assertFalse(showWhileOpen({ coachSession: 3, route: "/nutrition" }));
  assertFalse(showWhileOpen({}));
});

// A yes with no saved phone was silent: on Android a third of the yeses never
// reached push_tokens, and nothing said why.
Deno.test("a failed phone save is reported once per reason, and again a day later", () => {
  const t0 = Date.parse(NOW);
  const fail = { step: "token", detail: "SERVICE_NOT_AVAILABLE" } as const;
  assert(reportTokenFail(null, fail, t0));
  const last = { key: tokenFailKey(fail), at: t0 };
  assertFalse(reportTokenFail(last, fail, t0 + 60_000)); // every return to the app tries again: no flood
  assert(reportTokenFail(last, { step: "save", detail: "refused" }, t0 + 60_000)); // a new reason
  assert(reportTokenFail(last, fail, t0 + REPORT_AGAIN_MS));
});

Deno.test("no permission or no module is not a failure to report", () => {
  assertEquals(tokenFail("token", "no_permission"), null);
  assertEquals(tokenFail("token", "no_module"), null);
  assertEquals(tokenFail("token", new Error("Fetching the token failed: SERVICE_NOT_AVAILABLE")), { step: "token", detail: "Fetching the token failed: SERVICE_NOT_AVAILABLE" });
  assertEquals(tokenFail("save", "refused"), { step: "save", detail: "refused" });
});

Deno.test("the reason never carries a token, and stays short", () => {
  const f = tokenFail("save", `bad ExponentPushToken[abcDEF123456] ${"x".repeat(300)}`)!;
  assertFalse(f.detail.includes("abcDEF123456"));
  assert(f.detail.length <= 120);
  // A native error can carry a raw FCM or device token, which has no Expo wrapper.
  const fcm = "dQw4w9WgXcQ:APA91bHun4MxP5egoKMwt2KZFBaFUH-1RYqx_abcdefghijklmnop";
  const g = tokenFail("token", `register failed for ${fcm} (SERVICE_NOT_AVAILABLE)`)!;
  assertFalse(g.detail.includes("APA91b"));
  assert(g.detail.includes("SERVICE_NOT_AVAILABLE")); // the reason itself stays
  assertFalse(tokenFail("token", `apns ${"a1b2c3d4".repeat(8)}`)!.detail.includes("a1b2c3d4a1b2"));
});

Deno.test("the phone is saved from the app's root, so an account the paywall stops tries again", async () => {
  // PushSync lives in (app), which a locked account never reaches: a save that
  // failed at the paywall's ask was never tried again.
  assert(/syncPushToken\(/.test(await Deno.readTextFile("components/push/PushTaps.tsx")));
  assert(/<PushTaps/.test(await Deno.readTextFile("app/_layout.tsx")));
});
