// Run with: deno test --allow-all lib/chatCards.test.ts
//
// A card Drona shows in the chat (save a food, change a day, log an outside
// workout, an app action) is kept with its message, so it comes back after
// the app is closed: still tappable if it was not used, shown as done if it
// was, and never applied twice.

import { assert, assertEquals } from "jsr:@std/assert@1";
import {
  cardKey,
  cardReports,
  cardsSignature,
  cardsToRestore,
  isKeptTool,
  type StoredCard,
  succeeded,
  withCard,
  withCardDone,
} from "./chatCards.ts";

type Msg = { id: string; role: string; content: string; cards?: StoredCard[] };
const msgs = (): Msg[] => [
  { id: "u1", role: "user", content: "move today to pull" },
  { id: "a1", role: "assistant", content: "Done, tap to confirm." },
];
const card = { key: cardKey("a1", 0), name: "change_schedule", input: { changes: [{ day: "2026-12-11" }] } };

Deno.test("only the confirm cards are kept; a live workout edit is not", () => {
  for (const n of ["propose_app_action", "create_custom_food", "create_custom_meal", "change_schedule", "log_outside_workout", "plan_day_workout"]) {
    assert(isKeptTool(n), n);
  }
  assert(!isKeptTool("edit_active_workout"));
  assert(!isKeptTool("propose_targets"));
});

Deno.test("withCard: the card goes on its message, once", () => {
  const a = withCard(msgs(), "a1", card);
  assertEquals(a[1].cards, [card]);
  assertEquals(a[0].cards, undefined);
  const b = withCard(a, "a1", card);
  assertEquals(b[1].cards?.length, 1, "the same key is never added twice");
  assertEquals(withCard(msgs(), "nope", card).some((m) => m.cards), false);
});

Deno.test("withCardDone: a used card keeps what it showed, so it comes back as done", () => {
  const a = withCard(msgs(), "a1", card);
  const kept = { schedule: { changes: [] }, result: { error: null } };
  const b = withCardDone(a, card.key, "done", kept);
  assertEquals(b[1].cards?.[0].status, "done");
  assertEquals(b[1].cards?.[0].kept, kept);
  assertEquals(a[1].cards?.[0].status, undefined, "the old list is not changed");
});

Deno.test("cardsToRestore: every kept card not already on screen", () => {
  let a = withCard(msgs(), "a1", card);
  const second = { key: cardKey("a1", 1), name: "create_custom_food", input: { name: "Shake" } };
  a = withCard(a, "a1", second);
  assertEquals(cardsToRestore(a, new Set()).map((c) => c.card.key), [card.key, second.key]);
  assertEquals(cardsToRestore(a, new Set([card.key])).map((c) => c.card.key), [second.key]);
  assertEquals(cardsToRestore(a, new Set())[0].messageId, "a1");
});

Deno.test("cardsToRestore: a stored card of an unknown tool is left out", () => {
  const a = withCard(msgs(), "a1", { key: "a1#9", name: "some_future_tool", input: {} });
  assertEquals(cardsToRestore(a, new Set()), []);
});

Deno.test("succeeded: only a result with no error marks a card as used", () => {
  assert(succeeded({ error: null }));
  assert(succeeded({ savedMealId: "x", logged: true }));
  assert(!succeeded({ error: "No connection" }));
  assert(!succeeded(null));
  assert(!succeeded(undefined));
});

Deno.test("cardsSignature: changes when a card is added or used, not when text grows", () => {
  const a = withCard(msgs(), "a1", card);
  const s0 = cardsSignature(msgs());
  const s1 = cardsSignature(a);
  const s2 = cardsSignature(withCardDone(a, card.key, "done", { result: { error: null } }));
  assert(s0 !== s1 && s1 !== s2);
  const grown = a.map((m) => (m.id === "a1" ? { ...m, content: m.content + " more" } : m));
  assertEquals(cardsSignature(grown), s1);
});

const shown = (key: string, input: Record<string, unknown> = { action: 'edit_routine' }) => ({ key, name: 'propose_app_action', input });

Deno.test('a card nobody tapped is waiting, a tapped one is saved, a closed one is dismissed', () => {
  let chat = [
    { id: 'a1', role: 'assistant', cards: [shown('a1#0')] }, { id: 'u1', role: 'user' },
    { id: 'a2', role: 'assistant', cards: [shown('a2#0')] }, { id: 'u2', role: 'user' },
    { id: 'a3', role: 'assistant', cards: [shown('a3#0')] }, { id: 'u3', role: 'user' },
  ] as { id: string; role: string; cards?: StoredCard[] }[];
  chat = withCardDone(chat, 'a1#0', 'done', {});
  chat = withCardDone(chat, 'a2#0', 'dismissed');
  assertEquals(cardReports(chat).map((r) => [r.ago, r.status]), [[3, 'saved'], [2, 'dismissed'], [1, 'waiting']]);
});

Deno.test('a reply that was only a card is reported too; a chat with no cards reports nothing', () => {
  assertEquals(cardReports([{ id: 'a', role: 'assistant', cards: [shown('a#0')] }, { id: 'u', role: 'user' }]).length, 1);
  assertEquals(cardReports([{ id: 'a', role: 'assistant' }, { id: 'u', role: 'user' }]), []);
});

Deno.test('applied by itself, half failed, never shown and gone are told apart', () => {
  const at = (card: StoredCard, opts = {}) =>
    cardReports([{ id: 'a', role: 'assistant', cards: [card] }, { id: 'u', role: 'user' }], opts)[0].status;
  assertEquals(at({ ...shown('k'), status: 'done', kept: { automatic: true } }), 'saved_auto');
  assertEquals(at({ ...shown('k'), status: 'done', kept: { result: { error: 'log failed' } } }), 'partly_saved');
  assertEquals(at(shown('k'), { canShow: () => false }), 'not_shown');
  const targets = { messageId: 'a', card: { key: 't', name: 'propose_targets', input: { calories: 1800 } }, gone: true };
  assertEquals(cardReports([{ id: 'a', role: 'assistant' }, { id: 'u', role: 'user' }], { extra: [targets] })[0],
    { ago: 1, tool: 'propose_targets', what: 'calories: 1800', status: 'gone' });
});

Deno.test('only the last eight cards go', () => {
  const chat = Array.from({ length: 12 }, (_, i) => ({ id: `a${i}`, role: 'assistant', cards: [shown(`${i}`, { n: i })] }));
  assertEquals(cardReports(chat).map((r) => r.what), [4, 5, 6, 7, 8, 9, 10, 11].map((n) => `n: ${n}`));
});

Deno.test('a tap that changed nothing is never reported as saved', () => {
  const at = (kept: unknown) => cardReports([{ id: 'a', role: 'assistant', cards: [{ ...shown('k'), status: 'done', kept }] }, { id: 'u', role: 'user' }])[0];
  const off = at({ automatic: false, said: 'Notifications are off. You can change access in Settings.' });
  assertEquals(off.status, 'answered');
  assert(off.what.startsWith('the app said: Notifications are off.'), off.what);
  assertEquals(at({ result: { applied: 0, skipped: ['Squat has logged sets'] } }).status, 'refused');
  assertEquals(at({ result: { applied: 1, skipped: ['Squat has logged sets'] } }).status, 'partly_saved');
  assertEquals(at({ result: { applied: 2, skipped: [] } }).status, 'saved');
});
