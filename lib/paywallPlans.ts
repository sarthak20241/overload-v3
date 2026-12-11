/**
 * What the two-sided paywall shows, as plain rules (app/upgrade.tsx renders
 * them). Plan: .planning/connect-plan-paywall.md section 3.
 *
 *   Drona coach   Pro: Drona in the app, plus everything Connect has.
 *   Your own AI   Connect: the tracker plus ChatGPT / Claude through the
 *                 connector, no Drona.
 *
 * Kept pure so the words and the plan order are unit-tested
 * (lib/paywallPlans.test.ts) and the screen holds no copy logic.
 */
/** The PlanKey values (lib/revenuecat.ts) the paywall sells. Spelled out
 *  here so this file has no import and its test type-checks alone. */
export type PaywallPlan = 'annual' | 'monthly' | 'connect_annual' | 'connect_monthly' | 'connect_lifetime';

export type PaywallSide = 'drona' | 'own_ai';
export type PaywallPeriod = 'annual' | 'monthly' | 'lifetime';
/** The A/B test (PostHog flag `paywall-layout`): A = tiles, B = icon list. */
export type PaywallLayout = 'tiles' | 'list';

export const PAYWALL_LAYOUT_FLAG = 'paywall-layout';

export function layoutFromFlag(variant: string | null | undefined): PaywallLayout {
  return variant === 'list' ? 'list' : 'tiles';
}

/** Periods a side sells, in display order. Lifetime is Connect only. */
export const SIDE_PERIODS: Record<PaywallSide, readonly PaywallPeriod[]> = {
  drona: ['annual', 'monthly'],
  own_ai: ['annual', 'monthly', 'lifetime'],
};

export function planFor(side: PaywallSide, period: PaywallPeriod): PaywallPlan | null {
  if (side === 'drona') {
    if (period === 'annual') return 'annual';
    if (period === 'monthly') return 'monthly';
    return null;
  }
  if (period === 'annual') return 'connect_annual';
  if (period === 'monthly') return 'connect_monthly';
  return 'connect_lifetime';
}

export const PERIOD_LABEL: Record<PaywallPeriod, string> = {
  annual: 'Yearly',
  monthly: 'Monthly',
  lifetime: 'Lifetime',
};

export const SIDE_LABEL: Record<PaywallSide, string> = {
  drona: 'Drona AI',
  own_ai: 'Your own AI',
};

export const SIDE_TITLE: Record<PaywallSide, string> = {
  drona: 'A coach for your food and workouts',
  own_ai: 'Your food and workouts, in your own AI',
};

export const SIDE_SUB: Record<PaywallSide, string> = {
  drona: 'The coach inside the app',
  own_ai: 'Log and analyze in ChatGPT, Claude, and more',
};

export type FeatureIcon =
  | 'mic'
  | 'message-circle'
  | 'refresh-cw'
  | 'bar-chart-2'
  | 'dumbbell'
  | 'link'
  | 'trending-up';

export interface Feature {
  icon: FeatureIcon;
  label: string;
  /** Included on this side. A locked feature shows a lock. */
  included: boolean;
}

/** Six features per side, the included ones first. Feather icon names. */
export function sideFeatures(side: PaywallSide): Feature[] {
  if (side === 'drona') {
    return [
      { icon: 'mic', label: 'Say a meal, it is logged', included: true },
      { icon: 'message-circle', label: 'Ask your coach', included: true },
      { icon: 'refresh-cw', label: 'A plan that adapts to you', included: true },
      { icon: 'bar-chart-2', label: 'Weekly insights', included: true },
      { icon: 'dumbbell', label: 'Food and workout tracker', included: true },
      { icon: 'link', label: 'Log in ChatGPT, Claude, more', included: true },
    ];
  }
  return [
    { icon: 'dumbbell', label: 'Food and workout tracker', included: true },
    { icon: 'link', label: 'Log in ChatGPT, Claude, more', included: true },
    { icon: 'trending-up', label: 'Charts and history', included: true },
    { icon: 'message-circle', label: 'Coach in the app', included: false },
    { icon: 'refresh-cw', label: 'A plan that adapts to you', included: false },
    { icon: 'bar-chart-2', label: 'Weekly insights', included: false },
  ];
}

/**
 * The button. A trial is claimed only when the store says this product has
 * one for this buyer (`trialDays` from freeTrialDays), never from the plan
 * name, so a returning buyer is never promised a free week they won't get.
 */
export function ctaLabel(side: PaywallSide, period: PaywallPeriod, trialDays: number): string {
  if (period === 'lifetime') return 'Buy once';
  if (trialDays > 0) return side === 'drona' ? `Try Drona AI free for ${trialDays} days` : `Try free for ${trialDays} days`;
  return 'Continue';
}

/** A plan with a free trial and no discount offer: the one line under the
 *  button. It keeps the price after the trial in view, in few words. */
export function trialLine(period: 'annual' | 'monthly', price: string): string {
  return `No payment today, then ${price} ${period === 'annual' ? 'a year' : 'a month'}`;
}

/** The one line under the button. `price` is the store's localized string.
 *  With a store discount offer it says what is paid now and what after. */
export function priceLine(
  period: PaywallPeriod,
  price: string,
  trialDays: number,
  offer?: StoreOffer | null,
): string {
  if (period === 'lifetime') return `${price} one time. Yours forever.`;
  const unit = period === 'annual' ? 'a year' : 'a month';
  if (offer) {
    const now = offer.each ? `${offer.price} a ${offer.each} for the ${offer.span}` : `${offer.price} for the ${offer.span}`;
    return `${now}, then ${price} ${unit}. Cancel any time.`;
  }
  return trialDays > 0 ? `Then ${price} ${unit}. Cancel any time.` : `${price} ${unit}. Cancel any time.`;
}

/**
 * The side the paywall opens on. A Connect buyer who reaches it (from a
 * locked Drona feature) is shown Drona; so is everyone else, Drona being the
 * default sell. `own_ai` only when asked for (the connector setup screen).
 */
export function initialSide(context: string | null | undefined): PaywallSide {
  return context === 'connect' ? 'own_ai' : 'drona';
}

/**
 * Has the access answer (get_coach_access_status) turned on what a purchase
 * bought? A Connect purchase never makes the state 'paid' (no Drona): it lands
 * as `connect: true`, which the server sets whether or not the buyer also has
 * Pro. 'either' is for Restore only, which carries no plan.
 */
export function accessHasPlan(
  row: { state?: string; connect?: boolean } | null | undefined,
  want: 'pro' | 'connect' | 'either',
): boolean {
  const pro = row?.state === 'paid' || row?.state === 'trialing';
  const connect = row?.connect === true;
  return want === 'pro' ? pro : want === 'connect' ? connect : pro || connect;
}

/**
 * After sign-up, does the short "Use my own AI" path open the paywall, and
 * how? Only for a signed-in account on a phone: guests and web have nothing
 * to buy. `flow: 'locked'` skips the Drona warm-up screens and locks a new
 * account; `context: 'connect'` opens the Your own AI side (initialSide).
 */
export function connectFirstPaywallParams(o: {
  connectFirst: boolean;
  isSignedIn: boolean;
  os: string;
}): { flow: 'locked'; context: 'connect' } | null {
  if (!o.connectFirst || !o.isSignedIn) return null;
  if (o.os !== 'ios' && o.os !== 'android') return null;
  return { flow: 'locked', context: 'connect' };
}

/**
 * Where the short "Use my own AI" path goes once the account is known.
 * An account that already has the connector (Pro, a trial or Connect) skips
 * the sale and sets the connector up. `hasConnector` is only true on a known
 * answer; an unknown one gets the paywall, which is closable for a payer.
 */
export function connectFirstNext(o: {
  connectFirst: boolean;
  isSignedIn: boolean;
  os: string;
  hasConnector: boolean;
}): { to: 'paywall'; params: { flow: 'locked'; context: 'connect' } } | { to: 'connect-ai' } | null {
  const params = connectFirstPaywallParams(o);
  if (!params) return null;
  return o.hasConnector ? { to: 'connect-ai' } : { to: 'paywall', params };
}

// ── Price boxes ─────────────────────────────────────────────────────────────

/** One product's price as the store gives it (RevenueCat product fields). */
export interface StorePrice {
  price: number;
  priceString: string;
  currencyCode: string;
  /** The regular price this one replaces, during the 30-minute offer
   *  (lib/quickOffer.ts). Struck only when it is higher. */
  was?: { price: number; priceString: string } | null;
  /** The store's introductory offer (RevenueCat's field name, so a store
   *  product passes in as is). A price of 0 is a free trial. */
  introPrice?: {
    price: number;
    priceString: string;
    periodUnit: string;
    periodNumberOfUnits: number;
    cycles: number;
  } | null;
}

/**
 * The product as this buyer may see it. A paid store discount shows on
 * iPhone only when Apple says this buyer can get it (RevenueCat
 * INTRO_ELIGIBILITY_STATUS 2); unknown or not eligible shows the regular
 * price, as RevenueCat advises. Android always answers "unknown", and Play
 * lists only offers the buyer can get, so there the store's offer stands.
 * A free trial (price 0) is left as it is: the trial words have their own
 * rule (lib/revenuecat.ts freeTrialDays).
 */
export function introForBuyer<T extends StorePrice>(p: T, status: number | null | undefined, platform: 'ios' | 'android'): T {
  const i = p.introPrice;
  if (!i || !(i.price > 0) || platform !== 'ios' || status === 2) return p;
  return { ...p, introPrice: null };
}

/** A paid discount the store gives on the first period(s). */
export interface StoreOffer {
  /** What is paid now, the store's string. */
  price: string;
  /** "first month", "first 3 months", "first year". */
  span: string;
  /** Set when the discount is paid more than once ("a month" for 3 months):
   *  the price is per this period. Absent for a single payment. */
  each?: 'month' | 'year';
}

/**
 * A real discount offer set in App Store Connect / Play (an introductory
 * offer with a price above 0 and below the regular price). Only this may
 * strike the regular price: a struck price nobody was ever charged is a fake
 * reference price (App Review and consumer law). A free trial is not a
 * discount, and a day or week offer is not shown as one.
 */
export function storeOffer(p: StorePrice | null | undefined): StoreOffer | null {
  const i = p?.introPrice;
  if (!p || !i || !(i.price > 0) || !(i.price < p.price)) return null;
  const unit = String(i.periodUnit).toUpperCase();
  const perCycle = unit === 'YEAR' ? 12 * i.periodNumberOfUnits : unit === 'MONTH' ? i.periodNumberOfUnits : 0;
  const months = perCycle * Math.max(1, i.cycles || 1);
  if (months <= 0) return null;
  const span = months === 12 ? 'first year' : months === 1 ? 'first month' : `first ${months} months`;
  if ((i.cycles || 1) > 1) {
    // Paid once per cycle: say how often. A cycle of one month or one year
    // has a word; any other length is not shown as an offer.
    const each = perCycle === 1 ? 'month' : perCycle === 12 ? 'year' : null;
    if (!each) return null;
    return { price: i.priceString, span, each };
  }
  return { price: i.priceString, span };
}

/** What one price box shows. */
export interface PriceBox {
  /** The price paid now. */
  main: string;
  /** The regular price, struck through. Only from a real store offer. */
  struck: string | null;
  /** Small line under the price: "$4.17/mo" or "first month". */
  note: string | null;
  /** Small tag on the box: "SAVE 58%" or "LIMITED TIME". */
  tag: string | null;
}

function money(amount: number, currency: string, locale?: string): string {
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(2)}`;
  }
}

/**
 * The price box for one period. Yearly with no offer shows its price per
 * month and what it saves on 12 months of monthly (rounded down, so never
 * more than the real saving). `locale` is for tests; the app uses the phone's.
 */
export function priceBox(
  period: PaywallPeriod,
  prices: Partial<Record<PaywallPeriod, StorePrice>>,
  locale?: string,
): PriceBox | null {
  const p = prices[period];
  if (!p) return null;
  if (period === 'lifetime') return { main: p.priceString, struck: null, note: null, tag: null };
  const offer = storeOffer(p);
  if (offer) {
    const note = offer.each ? `a ${offer.each}, ${offer.span}` : offer.span;
    return { main: offer.price, struck: p.priceString, note, tag: 'LIMITED TIME' };
  }
  // The 30-minute offer: the regular price struck, the countdown above the
  // boxes says it is limited. Yearly still shows why it is the cheap one.
  const struck = p.was && p.was.price > p.price ? p.was.priceString : null;
  if (period === 'monthly') return { main: p.priceString, struck, note: null, tag: null };
  const note = `${money(p.price / 12, p.currencyCode, locale)}/mo`;
  const m = prices.monthly;
  const save = m && m.currencyCode === p.currencyCode && m.price > 0
    ? Math.floor((1 - p.price / (12 * m.price)) * 100)
    : 0;
  return { main: p.priceString, struck, note, tag: save >= 5 ? `SAVE ${save}%` : null };
}
