/**
 * The one notification about the day 2 offer (lib/quickOffer.ts): who gets
 * it, and setting or dropping it.
 *
 * It is about a price, so Apple (4.5.4) wants two things: the person agreed to
 * it on our own screen, and can turn it off in the app. They agree on the
 * paywall's reminder screen: OFFER_CONSENT stands over the button that leads
 * to the phone's question, and only a yes to that question counts. Someone
 * who allowed notifications earlier, under other words, never agreed and
 * never gets it. The switch is under "More" on the locked paywall, the one
 * screen these people can reach.
 *
 * Kept per account on this phone. Best-effort: nothing here throws.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { cancelOfferNotice, scheduleOfferNotice } from '@/lib/notifications';
import { OFFER_NOTICE, offerNoticeSeconds } from '@/lib/quickOffer';

/** Says what the phone's question is for. Shown before it, never after. */
export const OFFER_CONSENT =
  'Your phone will ask about notifications next. I use them for this reminder, and one time if I have a lower price for you.';

export type OfferNoticeChoice = 'on' | 'off' | null;

const key = (userId: string) => `offer.notice.v1::${userId}`;

/** 'on' = agreed, 'off' = turned off under More, null = never agreed. */
export async function offerNoticeChoice(userId: string): Promise<OfferNoticeChoice> {
  try {
    const v = await AsyncStorage.getItem(key(userId));
    return v === 'on' || v === 'off' ? v : null;
  } catch {
    return null;
  }
}

/** Save a yes or a no. A no drops one already set. */
export async function setOfferNoticeChoice(userId: string, choice: 'on' | 'off'): Promise<void> {
  if (choice === 'off') await cancelOfferNotice();
  try {
    await AsyncStorage.setItem(key(userId), choice);
  } catch {
    /* not saved: reads as "never agreed", so nothing is sent */
  }
}

/**
 * Set the notification for an account whose offer has not opened yet. Safe to
 * call on every visit: it lands at the same time and replaces itself. Resolves
 * to whether one is set.
 */
export async function planOfferNotice(userId: string, sinceFirstSeenMs: number): Promise<boolean> {
  if ((await offerNoticeChoice(userId)) !== 'on') return false;
  const seconds = offerNoticeSeconds(sinceFirstSeenMs, new Date());
  if (seconds === null) return false;
  return scheduleOfferNotice(OFFER_NOTICE, seconds);
}
