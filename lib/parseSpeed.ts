/**
 * The user's food-parse tier: Auto (the default: an estimate for plain food,
 * the label for a brand; every account, but only where the `food-auto` flag is
 * on: hooks/useAutoMode), Quick (fast mode, estimate-first, and what Auto runs
 * as where its flag is off), or Precise (Pro: Drona reads the product's real
 * numbers off the web, cross-checks two sources, and banks the answer so the
 * next log of the same food is free and instant).
 *
 * There used to be a third, Thorough (the full catalog + decide pipeline with
 * no speed field). It is no longer offered: a device that still stores it
 * reads as the default. Logged rows keep their 'thorough' tier label; only the pick
 * is gone.
 *
 * Sticky per device via AsyncStorage, guestMode's idiom: the default is the
 * ABSENCE of the key, so a fresh install, a cleared cache, or a storage error
 * all land on Auto. A pick of Quick is stored too. Before Auto was the default
 * a Quick pick cleared the key, so those devices move to Auto once. Corrections ignore this entirely - a follow-up on a meal
 * under review always runs the full pipeline, which is the existing behaviour
 * in nutrition.tsx, not something this flag controls.
 *
 * Entitlement is NOT stored here. Precise is Pro-only, but a preference that
 * remembered "you were Pro" would strand a lapsed subscriber on a tier the
 * server now refuses. The stored value is only what the user asked for; who is
 * allowed to have it is read live from useCoachAccess at the call site
 * (effectiveParseSpeed), which degrades Precise to Quick rather than letting
 * a stale preference turn into a 402 the user cannot log through.
 *
 * Two screens pick the tier (the Nutrition food box and the food search), so
 * the last pick is also kept in memory: a screen that comes back into focus
 * reads it at once (peekParseSpeed) instead of waiting on storage while a
 * hand-off from the other screen is already parsing.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { tr } from './i18n.ts';

export type ParseSpeed = 'quick' | 'auto' | 'precise';

/** PostHog flag (variant "on") that shows Auto. The server has its own lock,
 *  the FOOD_AUTO secret. */
export const FOOD_AUTO_FLAG = 'food-auto';

const KEY = 'overload.parseSpeed';

/** The tier before anybody picks one. effectiveParseSpeed runs it as Quick
 *  where Auto is not on. */
export const DEFAULT_PARSE_SPEED: ParseSpeed = 'auto';

/** What each tier is called and does, one short line each. Shared by the
 *  tier sheet and the food search's mode switch, so the two never describe
 *  the same mode in different words. A mode is shown by its name, never by an
 *  icon: no symbol says "Auto" on its own (owner, 2026-12-19). */
export const PARSE_SPEED_COPY: Record<ParseSpeed, { title: string; sub: string }> = {
  quick: { title: tr('Quick'), sub: tr('Fast estimate from your words.') },
  auto: { title: tr('Auto'), sub: tr('Quick for plain food. Reads the label for brands.') },
  precise: { title: tr('Precise'), sub: tr('Reads the label. Best for packaged food.') },
};

/** The tiers to offer, the default first. */
export function parseSpeedChoices(canUseAuto: boolean): ParseSpeed[] {
  return canUseAuto ? ['auto', 'quick', 'precise'] : ['quick', 'precise'];
}

/** Wire value for a tier. The stored keys are the words the UI uses; the
 *  server's are the pipeline's own ('fast' / 'super'). Keeping the two
 *  vocabularies apart means renaming a tier in the sheet never silently
 *  changes which pipeline runs. */
export function parseSpeedWire(v: ParseSpeed): 'fast' | 'auto' | 'super' {
  return v === 'precise' ? 'super' : v === 'auto' ? 'auto' : 'fast';
}

/** The `speed` a message carries. A first message says its tier. A correction
 *  (a meal is on screen) runs the full pipeline, so Precise says nothing: its
 *  lookup is already banked, and running it again would be slow and paid
 *  twice. Quick and Auto still say who they are, so a fresh re-parse the
 *  correction triggers ("not from saved meals") comes back in that tier. */
export function messageSpeed(tier: ParseSpeed, correcting: boolean): { speed?: 'fast' | 'auto' | 'super' } {
  return correcting && tier === 'precise' ? {} : { speed: parseSpeedWire(tier) };
}

let _last: ParseSpeed | null = null;
/** Bumped by every pick. A storage read that started before a pick must not
 *  write its older value over it when it resolves. */
let _picks = 0;

/** The last tier read or picked in this app run, or null before any. */
export function peekParseSpeed(): ParseSpeed | null {
  return _last;
}

export async function getParseSpeed(): Promise<ParseSpeed> {
  const picks = _picks;
  let read: ParseSpeed;
  try {
    const v = await AsyncStorage.getItem(KEY);
    // A stored 'thorough' (the retired tier) falls through to the default.
    read = v === 'precise' || v === 'quick' ? v : DEFAULT_PARSE_SPEED;
  } catch {
    // Fail open to the default tier, never block logging on storage.
    read = DEFAULT_PARSE_SPEED;
  }
  // A pick landed while this read ran: it is newer than what storage held.
  if (picks !== _picks && _last) return _last;
  _last = read;
  return read;
}

export async function setParseSpeed(v: ParseSpeed): Promise<void> {
  _picks += 1;
  _last = v;
  try {
    await AsyncStorage.setItem(KEY, v);
  } catch {
    // Losing the preference is survivable; surfacing an error here is not worth it.
  }
}

/** Which tier actually runs, given what the user picked and what they are
 *  entitled to. Precise without Pro, or Auto where it is not on, falls back
 *  to Quick, so the log still goes through. */
export function effectiveParseSpeed(picked: ParseSpeed, canUsePrecise: boolean, canUseAuto: boolean): ParseSpeed {
  if (picked === 'precise') return canUsePrecise ? 'precise' : 'quick';
  if (picked === 'auto') return canUseAuto ? 'auto' : 'quick';
  return picked;
}

/** What a card line's Double-check adds to its request.
 *
 *  A Precise card's check must say it is Precise (`tier`) and that this food
 *  box can take the agent's answers (`canCreate`): the server sends a later
 *  Precise message beside a card to the food agent, which has the label
 *  lookup, only when both are there. Without them the check ran as the
 *  retired middle tier, and the router could hand it to a reply with no web
 *  tool that told the user it "can't look up online labels".
 *
 *  A Quick or Auto card adds nothing, so its check runs exactly as before.
 *  The card's own tier wins over the current pick: the check belongs to the
 *  card. The server still checks the account may use Precise. */
export function doubleCheckRoute(
  cardTier: ParseSpeed | undefined,
  current: ParseSpeed,
): { tier: 'precise'; canCreate: true } | Record<string, never> {
  return (cardTier ?? current) === 'precise' ? { tier: 'precise', canCreate: true } : {};
}
