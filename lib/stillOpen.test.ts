import { assert, assertEquals } from 'jsr:@std/assert@1';
import { replanTopic, showStillOpen, stillOpenWords, type StillOpen } from './stillOpen.ts';
import { coachTopicContext } from './coachTopic.ts';

const rested: StillOpen = { due: '2026-12-14', late: 1, rested: true, first: true };
const quiet: StillOpen = { ...rested, rested: false };

Deno.test('the card shows for one day, until it is answered', () => {
  assert(showStillOpen(rested, null, '2026-12-15'));
  const seen = { due: '2026-12-14', day: '2026-12-15', answered: false };
  assert(showStillOpen(rested, seen, '2026-12-15'));
  assertEquals(showStillOpen(rested, { ...seen, answered: true }, '2026-12-15'), false);
  assertEquals(showStillOpen({ ...rested, late: 2 }, seen, '2026-12-16'), false);
});

Deno.test('a day that went by comes once a week at most; a rest by hand always', () => {
  const seen = { due: '2026-12-10', day: '2026-12-11', answered: true };
  assertEquals(showStillOpen(quiet, seen, '2026-12-15'), false);
  assert(showStillOpen(quiet, seen, '2026-12-18'));
  assert(showStillOpen(rested, seen, '2026-12-15'));
});

Deno.test('the words are short and never say missed', () => {
  assertEquals(stillOpenWords(rested, 'Push'), { title: 'Push is still open', body: 'You rested yesterday. What now?' });
  assertEquals(stillOpenWords({ ...rested, late: 2 }, 'Push').body, 'You rested 2 days. What now?');
  assertEquals(stillOpenWords(quiet, 'Push').body, 'It was up yesterday. What now?');
  assertEquals(stillOpenWords({ ...quiet, late: 2 }, 'Push').body, 'It was up on Monday. What now?');
});

Deno.test('replan: Drona acts in the first reply and knows the days left', () => {
  const t = coachTopicContext(replanTopic(rested, 'Push', 6, '2026-12-15'));
  assert(t.includes('Monday 2026-12-14') && t.includes('Sunday, 5 days after today'));
  assert(t.includes('on the button') && t.includes('Act on it in your first reply'));
  assert(!t.includes('…'), 'a fact was cut');
  assert(coachTopicContext(replanTopic(rested, 'Push', 6, '2026-12-20')).includes('Today is Sunday'));
});
