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

/** One card of this chat, as Drona is told about it (ai-coach/cardNotes.ts). */
export interface CardReport {
  /** How many messages the user has sent since: 1 = the reply just before this one. */
  ago: number;
  tool: string;
  /** What was on it, in a few words. */
  what: string;
  status: 'waiting' | 'saved' | 'saved_auto' | 'partly_saved' | 'answered' | 'refused' | 'dismissed' | 'gone' | 'not_shown';
}

const REPORT_MAX = 8;
const WHAT_MAX = 220;

/** A tool call in a few words: its plain values, and a count for each list. */
function inShort(input: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(input)) {
    if (v === null || v === undefined || v === '') continue;
    if (Array.isArray(v)) {
      const names = v.map((x) => {
        const o = (x ?? {}) as Record<string, unknown>;
        return [o.day ?? o.date, o.action, o.routine_name ?? o.name].filter((s) => typeof s === 'string' && s).join(' ');
      }).filter(Boolean);
      parts.push(`${k}: ${v.length}${names.length ? ` (${names.slice(0, 6).join(', ')})` : ''}`);
    } else if (typeof v === 'object') continue;
    else parts.push(`${k}: ${String(v).replace(/\s+/g, ' ').slice(0, 60)}`);
  }
  return parts.join(', ').slice(0, WHAT_MAX);
}

/** What a used card kept: how it went, in the words of the screen that did it. */
interface Kept {
  automatic?: unknown;
  /** The phone's answer to a device action ("Notifications are off"). */
  said?: unknown;
  /** `applied` and `skipped`: a change to the live workout (lib/workoutCoachEdit). */
  result?: { error?: unknown; applied?: unknown; skipped?: unknown } | null;
}

/** A used card is not always a change made: the phone or the workout can refuse. */
function used(kept: Kept): CardReport['status'] {
  const { result } = kept;
  if (result?.applied === 0) return 'refused';
  if (result?.error || (Array.isArray(result?.skipped) && result.skipped.length > 0)) return 'partly_saved';
  if (typeof kept.said === 'string' && kept.said) return 'answered';
  return kept.automatic === true ? 'saved_auto' : 'saved';
}

function said(kept: Kept): string {
  const words = typeof kept.said === 'string' ? kept.said
    : Array.isArray(kept.result?.skipped) ? kept.result.skipped.filter((s) => typeof s === 'string').join(' ') : '';
  return words ? `the app said: ${words.replace(/\s+/g, ' ').slice(0, 120)}` : '';
}

/**
 * The cards of this chat and what became of them, oldest first. The words of a
 * chat never say if a card was tapped, so without this Drona guesses: he told
 * a user a session was changed when the card still waited, and later that he
 * had changed nothing when they had saved it.
 *
 * @param messages  the chat, this turn's user message last
 * @param extra     cards that are not kept on a message (targets, live workout)
 * @param canShow   false for a card the app could not read, so none was shown
 */
export function cardReports(
  messages: { id: string; role: string; cards?: StoredCard[] }[],
  opts: { extra?: { messageId: string; card: StoredCard; gone?: boolean }[]; canShow?: (card: StoredCard) => boolean } = {},
): CardReport[] {
  const out: CardReport[] = [];
  let ago = 0;
  for (let i = messages.length - 1; i >= 0 && out.length < REPORT_MAX; i--) {
    const m = messages[i];
    if (m.role === 'user') { ago += 1; continue; }
    const own = (m.cards ?? []).map((card) => ({ card, gone: false }));
    const more = (opts.extra ?? []).filter((e) => e.messageId === m.id).map((e) => ({ card: e.card, gone: !!e.gone }));
    for (const { card, gone } of [...own, ...more].reverse()) {
      const kept = (card.kept ?? {}) as Kept;
      out.push({
        ago,
        tool: card.name,
        what: [said(kept), inShort(card.input)].filter(Boolean).join('; ').slice(0, WHAT_MAX),
        status: card.status === 'dismissed' ? 'dismissed'
          : card.status === 'done' ? used(kept)
          : opts.canShow && !opts.canShow(card) ? 'not_shown'
          : gone ? 'gone' : 'waiting',
      });
    }
  }
  return out.slice(0, REPORT_MAX).reverse();
}
