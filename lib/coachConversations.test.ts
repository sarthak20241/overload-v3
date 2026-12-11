// deno test --allow-all --no-check --unstable-sloppy-imports --import-map=lib/coachConversations.test-import-map.json lib/coachConversations.test.ts
import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import {
  ensureActiveConversationId, hydrateCoachConversations, listConversations, saveActiveMessages, startNewConversation,
} from './coachConversations.ts';

Deno.test('a topic chat is titled by its topic and counts only what the chat shows', async () => {
  const user = 'user_topic_test';
  await hydrateCoachConversations(user);
  startNewConversation(user);
  saveActiveMessages(user, [
    { id: 'c', role: 'user', content: '[OPENED FROM THE APP...] long hidden note', context: { title: 'Bench press stalled' } },
    { id: 'a', role: 'assistant', content: 'Hey, I looked at your bench.' },
  ], { immediate: true });
  const [chat] = listConversations(user);
  assertEquals(chat.title, 'Bench press stalled');
  assertEquals(chat.messageCount, 1);
});

Deno.test('the hidden topic turn survives a save, flag included', async () => {
  const user = 'user_topic_keep';
  await hydrateCoachConversations(user);
  startNewConversation(user);
  saveActiveMessages(user, [
    { id: 'c', role: 'user', content: 'NOTE', context: { title: 'T' } },
    { id: 'a', role: 'assistant', content: '' }, // streaming placeholder, dropped
  ], { immediate: true });
  const { getActiveMessages } = await import('./coachConversations.ts');
  assertEquals(getActiveMessages(user), [{ id: 'c', role: 'user', content: 'NOTE', context: { title: 'T' } }]);
});

Deno.test('a topic opened over an old chat sends under the NEW conversation id', async () => {
  // The topic effect calls startNewChat() and then handleSend in the same tick;
  // handleSend reads the id through ensureActiveConversationId.
  const user = 'user_topic_id';
  await hydrateCoachConversations(user);
  const old = ensureActiveConversationId(user);
  saveActiveMessages(user, [{ id: 'u', role: 'user', content: 'old chat' }], { immediate: true });
  const fresh = startNewConversation(user);
  assertEquals(ensureActiveConversationId(user), fresh.id);
  assertEquals(fresh.id === old, false);
});

// Cards kept with their message (lib/chatCards).
Deno.test('a reply that is only a card (no words) is saved with its card', async () => {
  const user = 'user_card_only';
  await hydrateCoachConversations(user);
  startNewConversation(user);
  const card = { key: 'a#0', name: 'change_schedule', input: { changes: [] } };
  saveActiveMessages(user, [
    { id: 'u', role: 'user', content: 'make today pull' },
    { id: 'a', role: 'assistant', content: '', cards: [card] },
  ], { immediate: true });
  const { getActiveMessages } = await import('./coachConversations.ts');
  assertEquals(getActiveMessages(user)?.[1], { id: 'a', role: 'assistant', content: '', cards: [card] });
});

Deno.test('a card used on an OLDER message is saved, not skipped as "nothing changed"', async () => {
  const user = 'user_card_old';
  await hydrateCoachConversations(user);
  startNewConversation(user);
  const card = { key: 'a#0', name: 'create_custom_food', input: { name: 'Shake' } };
  const list = [
    { id: 'u', role: 'user' as const, content: 'save my shake' },
    { id: 'a', role: 'assistant' as const, content: 'Here it is.', cards: [card] },
    { id: 'u2', role: 'user' as const, content: 'thanks' },
    { id: 'a2', role: 'assistant' as const, content: 'Any time.' },
  ];
  saveActiveMessages(user, list, { immediate: true });
  saveActiveMessages(user, list.map((m) => (m.id === 'a' ? { ...m, cards: [{ ...card, status: 'done' as const }] } : m)), { immediate: true });
  const { getActiveMessages } = await import('./coachConversations.ts');
  assertEquals(getActiveMessages(user)?.[1].cards?.[0].status, 'done');
});

Deno.test('chat search: a title match leads, a word inside a reply finds its chat with the words around it', async () => {
  const user = 'user_search';
  await hydrateCoachConversations(user);
  const { searchConversations } = await import('./coachConversations.ts');
  startNewConversation(user);
  saveActiveMessages(user, [
    { id: 'u1', role: 'user', content: 'How much protein do I need?' },
    { id: 'a1', role: 'assistant', content: 'Aim for about 140 g a day. Creatine is a different question.' },
  ], { immediate: true });
  startNewConversation(user);
  saveActiveMessages(user, [
    { id: 'u2', role: 'user', content: 'Is creatine safe?' },
    { id: 'a2', role: 'assistant', content: 'Yes, for most people.' },
  ], { immediate: true });
  startNewConversation(user);
  saveActiveMessages(user, [
    { id: 'c', role: 'user', content: 'HIDDEN creatine note', context: { title: 'Bench press stalled' } },
    { id: 'a3', role: 'assistant', content: 'Your bench has not moved in 3 weeks.' },
  ], { immediate: true });

  const hits = searchConversations(user, '  CREATINE ');
  assertEquals(hits.map((h) => h.title), ['Is creatine safe?', 'How much protein do I need?']);
  assertEquals(hits[0].snippet, undefined);
  assertEquals(hits[1].snippet?.includes('Creatine is a different question'), true);
  // Every word must be there, in any order, across the title and the messages.
  assertEquals(searchConversations(user, 'protein 140').length, 1);
  assertEquals(searchConversations(user, 'protein squat').length, 0);
  // No words typed: the whole list, as the drawer shows it.
  assertEquals(searchConversations(user, '   ').length, 3);
});
