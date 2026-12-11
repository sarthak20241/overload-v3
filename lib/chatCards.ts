/**
 * Drona's chat cards, kept with the message that proposed them.
 *
 * A card (save a food, change a day, log an outside workout, an app action)
 * used to live only in the chat screen's memory: closing the app kept the
 * reply's words and lost its card. Each card is now stored on its message as
 * the tool call that made it (`name` + `input`), so:
 *   - a card not used yet is built again from that call with TODAY's date, by
 *     the same code that built it the first time. A card for a day that has
 *     passed then says so and cannot be applied;
 *   - a card that was used keeps what it showed and its result (`kept`), comes
 *     back as done, and cannot be applied a second time.
 *
 * Not kept: the live workout edit (that chat is not saved at all) and the
 * nutrition target banner (it is not attached to a message).
 *
 * No imports: Deno tests this file directly (lib/chatCards.test.ts).
 */

export interface StoredCard {
  /** Stable per card: the message id and the card's place in that turn. */
  key: string;
  /** The tool Drona called. */
  name: string;
  /** That call's raw input. */
  input: Record<string, unknown>;
  /** Set once the user used or dismissed the card. */
  status?: 'done' | 'dismissed';
  /** What a used card showed (its parsed entry and result), JSON only. */
  kept?: unknown;
}

const KEPT_TOOLS = new Set([
  'propose_app_action',
  'create_custom_food',
  'create_custom_meal',
  'change_schedule',
  'log_outside_workout',
  'plan_day_workout',
]);

export function isKeptTool(name: string): boolean {
  return KEPT_TOOLS.has(name);
}

export function cardKey(messageId: string, seq: number): string {
  return `${messageId}#${seq}`;
}

type WithCards = { id: string; cards?: StoredCard[] };

/** Put a card on its message. The same key is never added twice. */
export function withCard<M extends WithCards>(messages: M[], messageId: string, card: StoredCard): M[] {
  return messages.map((m) => {
    if (m.id !== messageId) return m;
    if (m.cards?.some((c) => c.key === card.key)) return m;
    return { ...m, cards: [...(m.cards ?? []), card] };
  });
}

/** Mark a card used (or dismissed), with what it showed. */
export function withCardDone<M extends WithCards>(
  messages: M[], key: string, status: 'done' | 'dismissed', kept?: unknown,
): M[] {
  return messages.map((m) => {
    if (!m.cards?.some((c) => c.key === key)) return m;
    return {
      ...m,
      cards: m.cards.map((c) => (c.key === key ? { ...c, status, ...(kept !== undefined ? { kept } : {}) } : c)),
    };
  });
}

/** The stored cards that are not on screen yet, oldest message first. */
export function cardsToRestore<M extends WithCards>(
  messages: M[], onScreen: ReadonlySet<string>,
): { messageId: string; card: StoredCard }[] {
  const out: { messageId: string; card: StoredCard }[] = [];
  for (const m of messages) {
    for (const card of m.cards ?? []) {
      if (!onScreen.has(card.key) && isKeptTool(card.name)) out.push({ messageId: m.id, card });
    }
  }
  return out;
}

/** Did an apply work? Every card's result carries `error` only when it failed. */
export function succeeded(result: unknown): boolean {
  if (!result || typeof result !== 'object') return false;
  return !(result as { error?: unknown }).error;
}

/** A short string that changes when any card is added or used. The chat store
 *  compares only the last message's text, which misses a card on an older one. */
export function cardsSignature<M extends WithCards>(messages: M[]): string {
  let sig = '';
  for (const m of messages) {
    for (const c of m.cards ?? []) sig += `${c.key}:${c.status ?? ''};`;
  }
  return sig;
}
