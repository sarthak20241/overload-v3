// Run with: deno test --allow-all lib/chatCards.test.ts
//
// A card Drona shows in the chat (save a food, change a day, log an outside
// workout, an app action) is kept with its message, so it comes back after
// the app is closed: still tappable if it was not used, shown as done if it
// was, and never applied twice.

import { assert, assertEquals } from "jsr:@std/assert@1";
import {
  cardKey,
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
