// deno test --allow-all lib/pushPrefs.test.ts
import { assert, assertEquals } from "jsr:@std/assert@1";
import { type PushPrefs, readPrefs, reminderAsk, REMINDER_ASK_COPY, stepTime, tappedPush, TIME_CHIPS, timeLabel, usualReminder } from "./pushPrefs.ts";

Deno.test("read: what the server sends; food and news are on unless switched off", () => {
  assertEquals(readPrefs({ workout_available: true, workout: null, workout_at: null, food: true, news: false, has_routine: true, starts: [1080] }), {
    workoutAvailable: true, workout: null, workoutAt: null, food: true, news: false, hasRoutine: true, starts: [1080],
  });
  assertEquals(readPrefs(null), null);
  assertEquals(readPrefs({})?.workoutAvailable, false);
});

Deno.test("time: half-hour steps inside the server's range; chips are inside it too", () => {
  assertEquals(stepTime("17:00", 1), "17:30");
  assertEquals(stepTime("05:00", -1), "05:00");
  assertEquals(stepTime("21:30", 1), "21:30");
  for (const c of TIME_CHIPS) assert(c.at >= "05:00" && c.at <= "21:30");
  assertEquals(timeLabel("17:30", "en-US").replace(/\s/g, " "), "5:30 PM");
  assertEquals(timeLabel("17:30", "en-GB"), "17:30");
});

Deno.test("usual time: an hour before, only when they have one", () => {
  assertEquals(usualReminder([1110, 1100, 1120, 1105, 1115, 1090]), "17:30"); // about 18:30
  assertEquals(usualReminder([1110, 1100, 1120]), null);
  assertEquals(usualReminder([400, 420, 1100, 1120, 720, 900, 410, 1150]), null);
  assertEquals(usualReminder([300, 300, 300, 310, 320, 300]), "05:00");
});

const prefs = (over: Partial<PushPrefs> = {}): PushPrefs =>
  ({ workoutAvailable: true, workout: null, workoutAt: null, food: true, news: true, hasRoutine: true, starts: [], ...over });
const ask = (over: Partial<Parameters<typeof reminderAsk>[0]> = {}) =>
  reminderAsk({ prefs: prefs(), perm: "granted", askedAt: null, now: 100 * 86_400_000, ...over });

Deno.test("ask: once, only where it is open, with a session to remind of", () => {
  assertEquals(ask(), "sheet");
  assertEquals(ask({ prefs: null }), null);
  assertEquals(ask({ prefs: prefs({ workoutAvailable: false }) }), null);
  assertEquals(ask({ prefs: prefs({ workout: false }) }), null);
  assertEquals(ask({ prefs: prefs({ hasRoutine: false }) }), null);
  assertEquals(ask({ askedAt: 80 * 86_400_000 }), null);
  assertEquals(ask({ askedAt: 60 * 86_400_000 }), "sheet");
});

Deno.test("ask: the phone's own ask waits for a first workout, and a no is never asked again", () => {
  assertEquals(ask({ perm: "undetermined" }), null);
  assertEquals(ask({ perm: "undetermined", prefs: prefs({ starts: [1080] }) }), "permission");
  assertEquals(ask({ perm: "denied", prefs: prefs({ starts: [1080] }) }), null);
  assertEquals(ask({ perm: "missing" }), null);
});

Deno.test("copy: one Continue button, no dashes, short", () => {
  assertEquals(REMINDER_ASK_COPY.yes, "Continue");
  assert(!/[—–]/.test(REMINDER_ASK_COPY.title + REMINDER_ASK_COPY.body));
  assert(REMINDER_ASK_COPY.body.length <= 140);
});

Deno.test("tap: the server row it came from; a campaign sent before keys still counts", () => {
  assertEquals(tappedPush({ type: "workout", key: "2026-12-18" }), { kind: "workout", key: "2026-12-18" });
  assertEquals(tappedPush({ type: "drona", campaign: "nov-checkin" }), { kind: "manual", key: "nov-checkin" });
  assertEquals(tappedPush({ type: "food_lapse" }), null);
  assertEquals(tappedPush({ type: "widget_guide", key: "x" }), null);
});
