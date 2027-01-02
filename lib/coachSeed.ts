/**
 * A food box reply that came with one of Drona's change cards ("log my weight
 * 78 kg", "move today's workout"). The box shows the words and one button; the
 * button opens Drona's chat with those words, the reply and the card already
 * there, so the card is the chat's own and the user's tap is still the write.
 *
 * Pure: no React, no network (lib/coachSeed.test.ts).
 */
import { cardKey, isKeptTool, type StoredCard } from './chatCards.ts';
import { tr } from './i18n.ts';

export interface CoachSeed {
  /** What the user wrote in the food box. */
  said: string;
  /** Drona's line. The box shows the button only beside this same line. */
  reply: string;
  card: { name: string; input: Record<string, unknown> };
}

/** The nutrition goal card: above the chat's input, not under a message. */
export const TARGETS_CARD = 'propose_targets';

/** The server's `coach_card`, or null when this build cannot draw it. */
export function readCoachCard(raw: unknown): CoachSeed['card'] | null {
  const c = raw as { name?: unknown; input?: unknown } | null;
  if (!c || typeof c.name !== 'string' || !c.input || typeof c.input !== 'object' || Array.isArray(c.input)) return null;
  if (c.name !== TARGETS_CARD && !isKeptTool(c.name)) return null;
  return { name: c.name, input: c.input as Record<string, unknown> };
}

/** The button's words. The tap opens the card; nothing is saved by it. */
export function seedButtonLabel(name: string): string {
  if (name === TARGETS_CARD) return tr('See the new goal');
  if (name === 'change_schedule' || name === 'plan_day_workout') return tr('See the change');
  return tr('Check and confirm');
}

export interface SeedTurn { id: string; role: 'user' | 'assistant'; content: string; cards?: StoredCard[] }

/** The chat's first two turns. The goal card is not kept on a message, so it
 *  is left off here and the chat opens it itself. */
export function seedTurns(seed: CoachSeed, now: number): [SeedTurn, SeedTurn] {
  const id = String(now + 1);
  return [
    { id: String(now), role: 'user', content: seed.said },
    {
      id, role: 'assistant', content: seed.reply,
      ...(isKeptTool(seed.card.name) ? { cards: [{ key: cardKey(id, 0), name: seed.card.name, input: seed.card.input }] } : {}),
    },
  ];
}
