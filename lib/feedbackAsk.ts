/**
 * When the app asks for feedback on its own (components/feedback/FeedbackAsk):
 * first on the third day of the account, which is day 3 of the trial for a new
 * one, then once every 30 days at most. Profile > Feedback is always open, and
 * something sent from there counts as that month's answer.
 *
 * Pure, so lib/feedbackAsk.test.ts runs it.
 */
export const FIRST_ASK_DAY = 3;
export const ASK_GAP_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Calendar day of the account on this phone: the sign-up day is day 1. */
export function accountDay(createdAt: Date, now: Date): number {
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS;
  return day(now) - day(createdAt) + 1;
}

export function shouldAskFeedback(opts: {
  createdAt: Date | null | undefined;
  /** Last time we asked, or they sent something. */
  lastAt: number | null;
  now: Date;
}): boolean {
  const { createdAt, lastAt, now } = opts;
  if (!createdAt || Number.isNaN(createdAt.getTime())) return false;
  if (accountDay(createdAt, now) < FIRST_ASK_DAY) return false;
  return lastAt == null || now.getTime() - lastAt >= ASK_GAP_DAYS * DAY_MS;
}

/** The table's title column: the first line of what they wrote. */
export function feedbackTitle(words: string): string {
  return words.trim().split('\n')[0].slice(0, 100).trim();
}
