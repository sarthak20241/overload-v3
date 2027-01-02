/**
 * The one notification about the day 2 offer (lib/quickOffer.ts): who gets
 * it, and setting or dropping it.
 *
 * It is about a price, so Apple (4.5.4) wants two things: the person agreed to
 * it on our own screen, and can turn it off in the app. They agree on the
 * paywall's reminder screen: OFFER_CONSENT stands over the button that leads
 * to the phone's question, and only a yes to that question counts. Someone
 * who allowed notifications earlier, under other words, never agreed and
 * never gets it, and neither does an older account that is not held at the
 * paywall: it would open on the dashboard, with no price to see. The switch is under "More" on the locked paywall, the one
 * screen these people can reach.
 *
 * Kept per account on this phone. Best-effort: nothing here throws.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { cancelOfferNotice, scheduleOfferNotice } from '@/lib/notifications';
import { OFFER_NOTICE, offerNoticeSeconds } from '@/lib/quickOffer';
import { tr } from './i18n.ts';

/** Says what the phone's question is for. Shown before it, never after. */
export const OFFER_CONSENT =
  tr('Your phone will ask about notifications next. I use them for this reminder, and one time if I have a lower price for you.');
/** The same line for an account that never gets the price note. */
export const REMINDER_CONSENT = tr('Your phone will ask about notifications next. I use them to send this reminder.');

export type OfferNoticeChoice = 'on' | 'off' | null;

const key = (userId: string) => `offer.notice.v1::${userId}`;

/** A no this phone could not save. It still holds until the app closes. */
const refused = new Set<string>();

/**
 * Goes up with every drop. Work that started under an older number must not
 * leave a note behind: setting one waits on the server and the phone, and the
 * person can say no, pay or sign out meanwhile.
 */
let turn = 0;
/** Read it before a wait (a server call), pass it to planOfferNotice after. */
export const offerNoticeTurn = (): number => turn;

/** Setting and dropping go to the phone one after the other, so an older note
 *  cleaning up after itself never takes a newer one with it. */
let last: Promise<unknown> = Promise.resolve();
function afterLast<T>(run: () => Promise<T>): Promise<T> {
  const next = last.then(run);
  last = next.catch(() => {});
  return next;
}

/** Drop the note: they came back, paid, said no or signed out. The number
 *  goes up at once, so one being set right now is dropped too. */
export function dropOfferNotice(): Promise<void> {
  turn += 1;
  return afterLast(cancelOfferNotice);
}

/** 'on' = agreed, 'off' = turned off under More, null = never agreed. */
export async function offerNoticeChoice(userId: string): Promise<OfferNoticeChoice> {
  if (refused.has(userId)) return 'off';
  try {
    const v = await AsyncStorage.getItem(key(userId));
    return v === 'on' || v === 'off' ? v : null;
  } catch {
    return null;
  }
}

/** Save a yes or a no. A no drops a note already set, saved or not. Resolves
 *  to whether it was saved. */
export async function setOfferNoticeChoice(userId: string, choice: 'on' | 'off'): Promise<boolean> {
  if (choice === 'off') {
    refused.add(userId);
    await dropOfferNotice();
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await AsyncStorage.setItem(key(userId), choice);
      refused.delete(userId);
      return true;
    } catch {
      /* once more, then say so */
    }
  }
  return false;
}

/**
 * Set the notification for an account whose offer has not opened yet. Safe to
 * call on every visit: it lands at the same time and replaces itself. Resolves
 * to whether one is set. With no yes, or past its time, it clears one that is
 * still there (another account's, on a shared phone).
 */
export function planOfferNotice(userId: string, sinceFirstSeenMs: number, startedAt = turn): Promise<boolean> {
  return afterLast(() => setNote(userId, sinceFirstSeenMs, startedAt));
}

async function setNote(userId: string, sinceFirstSeenMs: number, startedAt: number): Promise<boolean> {
  const agreed = (await offerNoticeChoice(userId)) === 'on';
  if (startedAt !== turn) return false;
  const seconds = agreed ? offerNoticeSeconds(sinceFirstSeenMs, new Date()) : null;
  if (seconds === null) {
    await cancelOfferNotice();
    return false;
  }
  const set = await scheduleOfferNotice(OFFER_NOTICE, seconds);
  if (startedAt === turn) return set;
  await cancelOfferNotice();
  return false;
}
