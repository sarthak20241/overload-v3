// deno test --allow-all lib/coachSeed.test.ts
import { assertEquals } from 'jsr:@std/assert@1';
import { readCoachCard, seedButtonLabel, seedTurns } from './coachSeed.ts';
import { cardsToRestore } from './chatCards.ts';

Deno.test('a card this build cannot draw is no card', () => {
  for (const bad of [null, undefined, {}, { name: 'propose_program', input: {} }, { name: 'change_schedule' }, { name: 'change_schedule', input: [] }]) {
    assertEquals(readCoachCard(bad), null);
  }
  assertEquals(readCoachCard({ name: 'propose_targets', input: { calories: 2000 } })?.name, 'propose_targets');
});

Deno.test('the chat opens with both turns, and the card is one it restores by itself', () => {
  const card = { name: 'propose_app_action', input: { action: 'log_weight', value: 78 } };
  const turns = seedTurns({ said: 'log my weight 78', reply: 'Check it.', card }, 1000);
  assertEquals(turns.map((t) => [t.id, t.role, t.content]), [['1000', 'user', 'log my weight 78'], ['1001', 'assistant', 'Check it.']]);
  assertEquals(cardsToRestore(turns, new Set()), [{ messageId: '1001', card: { key: '1001#0', ...card } }]);
});

Deno.test('a goal card is not kept on the message', () => {
  const [, reply] = seedTurns({ said: 'a', reply: 'b', card: { name: 'propose_targets', input: {} } }, 1);
  assertEquals(reply.cards, undefined);
  assertEquals(seedButtonLabel('propose_targets'), 'See the new goal');
});
