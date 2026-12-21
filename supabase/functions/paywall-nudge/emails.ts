// The two emails, as plain text in Sarthak's own words (the 7-day trial email
// is the one he sent by hand from Dec 14; the coupon email is the one sent to
// the first two people who got the 20% codes on Dec 20). Plain text only: it
// reads like a person wrote it, and Apple's relay passes it through unchanged.

export interface Codes {
  appId: string;
  monthly: string;
  yearly: string;
  /** Last day the codes work at Apple, YYYY-MM-DD. The email shows it as "Jan 31". */
  lastDay: string;
}

export const DEFAULT_CODES: Codes = {
  appId: "6773063775",
  monthly: "OVERLOAD20M",
  yearly: "OVERLOAD20Y",
  lastDay: "2027-01-31",
};

export interface Email {
  subject: string;
  text: string;
}

function greeting(firstName: string | null): string {
  const name = (firstName ?? "").trim().split(/\s+/)[0];
  // A Clerk first name can be anything a person typed; keep it to a plain word.
  if (name && name.length <= 40 && /^[\p{L}\p{M}'’.-]+$/u.test(name)) return `Hi ${name},`;
  return "Hi there,";
}

function isZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** "Dec 27" in the reader's own zone, or UTC when the zone is missing or bad. */
export function shortDate(at: Date, timeZone: string | null): string {
  const fmt = (tz: string) =>
    new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: tz }).format(at);
  if (timeZone) {
    try {
      return fmt(timeZone);
    } catch {
      // fall through
    }
  }
  return fmt("UTC");
}

function closing(canReply: boolean): string {
  return canReply ? "If anything feels off, reply here and I'll sort it out.\n\n" : "";
}

const FOOTER = "\n\n--\nYou're getting this one-time email because you signed up for Overload.";

export function trialEmail(opts: {
  firstName: string | null;
  proUntil: Date;
  timeZone: string | null;
  canReply: boolean;
}): Email {
  // A date only when the reader's zone is known: most brand-new accounts have
  // none saved yet, and a UTC date can be a day off for them.
  const when = opts.timeZone && isZone(opts.timeZone)
    ? `until ${shortDate(opts.proUntil, opts.timeZone)}`
    : "for the next 7 days";
  return {
    subject: "Your free 7 days of Overload Pro",
    text: `${greeting(opts.firstName)}\n\n` +
      `Thanks for signing up for Overload. We'd love for you to see what it can really do, ` +
      `so we've turned on a free 7-day Pro trial for you, no payment needed.\n\n` +
      `It's already active on your account ${when}. Just open the app and Drona, ` +
      `food logging and your full plan are unlocked.\n\n` +
      closing(opts.canReply) +
      `Sarthak` + FOOTER,
  };
}

export function redeemLink(appId: string, code: string): string {
  return `https://apps.apple.com/redeem?ctx=offercodes&id=${encodeURIComponent(appId)}&code=${encodeURIComponent(code)}`;
}

export function couponEmail(opts: { firstName: string | null; codes: Codes; canReply: boolean }): Email {
  const c = opts.codes;
  return {
    subject: "20% off Overload Pro, your pick",
    text: `${greeting(opts.firstName)}\n\n` +
      `Thanks for signing up for Overload. Here are two 20% off codes for Pro, ` +
      `so you can pick whichever suits you.\n\n` +
      `Monthly: 20% off your first month.\n${redeemLink(c.appId, c.monthly)}\n\n` +
      `Yearly: 20% off your first year.\n${redeemLink(c.appId, c.yearly)}\n\n` +
      `Tap either link on your iPhone and the App Store fills in the code and shows your price. ` +
      `Both work until ${shortDate(new Date(`${c.lastDay}T12:00:00Z`), "UTC")}.\n\n` +
      closing(opts.canReply) +
      `Sarthak` + FOOTER,
  };
}
