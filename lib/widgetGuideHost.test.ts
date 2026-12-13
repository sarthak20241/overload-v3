// deno test --allow-all --no-check --import-map=lib/widgetGuideHost.test-import-map.json lib/widgetGuideHost.test.ts
import { assertEquals } from 'jsr:@std/assert@1';
import { FakeTime } from 'jsr:@std/testing@1/time';
import AsyncStorage from './test-shims/asyncStorage.ts';
import { phone } from './test-shims/notifications.ts';
import { checkReminder, dropReminder, type GuideSource, offerWidgetGuide, remindLater, setWidgetGuideOpener, widgetGuideShown } from './widgetGuideHost.ts';

const DAY = 86_400_000;
const days = ['2026-12-12', '2026-12-13'];

/** A phone at 1 PM on the person's second food day. `opened`: each time the guide opened by itself. */
async function onPhone(run: (p: { log: (foodDays?: string[]) => Promise<void>; later: (ms: number) => void; opened: GuideSource[]; busy: (b: boolean) => void }) => Promise<void>) {
  const time = new FakeTime(new Date(2026, 11, 13, 13));
  const opened: GuideSource[] = [];
  let busy = false;
  await AsyncStorage.removeItem('widgets.guide.v1');
  Object.assign(phone, { allowed: true, widgetSeconds: null });
  (globalThis as { onHomeScreen?: string[] }).onHomeScreen = [];
  const off = setWidgetGuideOpener((s) => { if (!busy) opened.push(s); return !busy; });
  try {
    await run({
      opened, busy: (b) => { busy = b; }, later: (ms) => time.tick(ms),
      log: async (foodDays = days) => { offerWidgetGuide(foodDays); await time.tickAsync(2500); for (let i = 0; i < 20; i++) await Promise.resolve(); },
    });
  } finally { off(); time.restore(); }
}

// First in the file: the mark lasts as long as the app runs.
Deno.test('the guide counts as this visit\'s question once it opened, not when it was turned down', () => onPhone(async (p) => {
  p.busy(true);
  await p.log();
  assertEquals(widgetGuideShown(), false);
  p.busy(false);
  await p.log();
  assertEquals(widgetGuideShown(), true);
}));

Deno.test('opens once on day two; a busy moment does not use it up', () => onPhone(async (p) => {
  await p.log(days.slice(1));
  assertEquals(p.opened, []);
  p.busy(true);
  await p.log();
  p.busy(false);
  await p.log();
  await p.log();
  assertEquals(p.opened, ['food_log']);
}));

Deno.test('later, with notifications on: one notification four days on, and the app stays quiet', () => onPhone(async (p) => {
  await p.log();
  await remindLater();
  assertEquals(phone.widgetSeconds, (4 * DAY) / 1000);
  p.later(5 * DAY);
  await p.log();
  assertEquals(p.opened, ['food_log']);
}));

Deno.test('later, with no notifications: the guide comes back one time after a food log', () => onPhone(async (p) => {
  phone.allowed = false;
  await p.log();
  await remindLater();
  p.later(3 * DAY);
  await p.log();
  assertEquals(p.opened, ['food_log']);
  p.later(DAY);
  await p.log();
  p.later(9 * DAY);
  await p.log();
  assertEquals(p.opened, ['food_log', 'reminder']);
}));

Deno.test('a widget added by themselves in between drops the reminder; one they already had does not', () => onPhone(async (p) => {
  const g = globalThis as { onHomeScreen?: string[] };
  g.onHomeScreen = ['fuel systemMedium'];
  await p.log();
  await remindLater();
  await checkReminder();
  assertEquals(phone.widgetSeconds !== null, true);
  g.onHomeScreen = ['fuel systemMedium', 'training systemSmall'];
  await checkReminder();
  assertEquals(phone.widgetSeconds, null);
}));

Deno.test('a sign-out takes the reminder off, and the guide does not start again', () => onPhone(async (p) => {
  phone.allowed = false;
  await p.log();
  await remindLater();
  await dropReminder();
  p.later(5 * DAY);
  await p.log();
  assertEquals(p.opened, ['food_log']);
}));
