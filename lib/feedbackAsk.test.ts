// Run with: deno test --allow-all lib/feedbackAsk.test.ts
import { assertEquals } from 'jsr:@std/assert@1';
import { accountDay, feedbackTitle, shouldAskFeedback } from './feedbackAsk.ts';

const at = (day: number, hour = 12) => new Date(2026, 10, day, hour);

Deno.test('first ask on the third calendar day, not before', () => {
  const createdAt = at(1, 23);
  assertEquals(accountDay(createdAt, at(1, 23)), 1);
  assertEquals(shouldAskFeedback({ createdAt, lastAt: null, now: at(2) }), false);
  assertEquals(shouldAskFeedback({ createdAt, lastAt: null, now: at(3, 0) }), true);
});

Deno.test('then once every 30 days at most', () => {
  const createdAt = at(1);
  const lastAt = at(3).getTime();
  assertEquals(shouldAskFeedback({ createdAt, lastAt, now: new Date(2026, 11, 2, 12) }), false);
  assertEquals(shouldAskFeedback({ createdAt, lastAt, now: new Date(2026, 11, 3, 12) }), true);
});

Deno.test('no account date, no ask', () => {
  assertEquals(shouldAskFeedback({ createdAt: null, lastAt: null, now: at(9) }), false);
});

Deno.test('title is the first line, cut at 100 letters', () => {
  assertEquals(feedbackTitle('  Add dark icons\nplease '), 'Add dark icons');
  assertEquals(feedbackTitle('a'.repeat(150)).length, 100);
});
