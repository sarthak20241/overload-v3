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
import { locale, tr } from './i18n.ts';
export type PaywallPlan = 'annual' | 'monthly' | 'connect_annual' | 'connect_monthly' | 'connect_lifetime';

export type PaywallSide = 'drona' | 'own_ai';
export type PaywallPeriod = 'annual' | 'monthly' | 'lifetime';

/** Sent as `paywall_layout` with every paywall event, so PostHog can compare
 *  this layout with the older 'tiles' one. Change it when the layout changes. */
export const PAYWALL_LAYOUT = 'own_plan';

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
  annual: tr('Yearly'),
  monthly: tr('Monthly'),
  lifetime: tr('Lifetime'),
};

export const SIDE_TITLE: Record<PaywallSide, string> = {
  drona: tr('A coach for your food and workouts'),
  own_ai: tr('Your food and workouts, in your own AI'),
};

/** The quiet link under the features that opens the other side. It was a
 *  switch at the top until 2026-12-12: 6 in 10 people flipped it, many back
 *  and forth, before they had read what either plan gives. */
export const SIDE_LINK: Record<PaywallSide, string> = {
  drona: tr('Already use ChatGPT or Claude? See that plan'),
  own_ai: tr('Want a coach in the app? See Drona AI'),
};

export type FeatureIcon = 'mic' | 'message-circle' | 'refresh-cw' | 'dumbbell' | 'link' | 'utensils' | 'trending-up';

export interface Feature {
  icon: FeatureIcon;
  label: string;
  /** Included on this side. A locked feature shows a lock. */
  included: boolean;
}

/** AI food logs a day in Connect. The server's AI_LIMITS.freeFood (pinned by the test). */
export const CONNECT_FOOD_LOGS = 9;

/** Four rows per side, the included ones first. */
export function sideFeatures(side: PaywallSide): Feature[] {
  if (side === 'drona') {
    return [
      { icon: 'refresh-cw', label: tr('A plan that changes with your week'), included: true },
      { icon: 'mic', label: tr('Say what you ate and it is logged'), included: true },
      { icon: 'message-circle', label: tr('Ask your coach any time'), included: true },
      { icon: 'dumbbell', label: tr('Every set, meal and result in one place'), included: true },
    ];
  }
  return [
    { icon: 'link', label: tr('Log and ask in ChatGPT, Claude, and more'), included: true },
    { icon: 'utensils', label: tr('Type a meal here and AI logs it, {CONNECT_FOOD_LOGS} a day', { CONNECT_FOOD_LOGS }), included: true },
    { icon: 'dumbbell', label: tr('Workout tracker, food diary and charts'), included: true },
    { icon: 'message-circle', label: tr('No Drona AI coach in this plan'), included: false },
  ];
}

/**
 * The button. A trial is claimed only when the store says this product has
 * one for this buyer (`trialDays` from freeTrialDays), never from the plan
 * name, so a returning buyer is never promised a free week they won't get.
 */
export function ctaLabel(side: PaywallSide, period: PaywallPeriod, trialDays: number): string {
  if (period === 'lifetime') return tr('Buy once');
  if (trialDays > 0) return side === 'drona' ? tr('Try Drona AI free for {trialDays} days', { trialDays }) : tr('Try free for {trialDays} days', { trialDays });
  return tr('Continue');
}

/** Under "No payment today", on a plan with a free trial and no discount
 *  offer: the price after the trial and the day it starts, so the store's
 *  sheet holds no surprise. */
export function trialLine(period: 'annual' | 'monthly', price: string, trialDays: number, now: Date): string {
  return (period === 'annual' ? tr('{price} a year from {now}. Cancel any time.', { price, now: shortDay(addDays(now, trialDays)) }) : tr('{price} a month from {now}. Cancel any time.', { price, now: shortDay(addDays(now, trialDays)) }));
}

/** The one line under the button. `price` is the store's localized string.
 *  With a store discount offer it says what is paid now and what after. */
export function priceLine(
  period: PaywallPeriod,
  price: string,
  trialDays: number,
  offer?: StoreOffer | null,
): string {
  if (period === 'lifetime') return tr('{price} one time. Yours forever.', { price });
  const unit = period === 'annual' ? tr('a year') : tr('a month');
  if (offer) {
    const now = offer.each ? tr('{price} a {each} for the {span}', { price: offer.price, each: tr(offer.each), span: offer.span }) : tr('{price} for the {span}', { price: offer.price, span: offer.span });
    return tr('{now}, then {price} {unit}. Cancel any time.', { now, price, unit });
  }
  return trialDays > 0 ? tr('Then {price} {unit}. Cancel any time.', { price, unit }) : tr('{price} {unit}. Cancel any time.', { price, unit });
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
  /** The regular price this one replaces, during the day 2 offer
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
 * A free trial (price 0) goes only on a clear no (status 1): the iPhone
 * product names its trial to everyone, so a returning buyer would be told
 * "No payment today" and then charged. Unknown keeps it: nearly every buyer
 * is new, and Apple's sheet shows the real terms.
 */
export function introForBuyer<T extends StorePrice>(p: T, status: number | null | undefined, platform: 'ios' | 'android'): T {
  const i = p.introPrice;
  if (!i || platform !== 'ios' || status === 2) return p;
  if (!(i.price > 0) && status !== 1) return p;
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
  const span = months === 12 ? tr('first year') : months === 1 ? tr('first month') : tr('first {months} months', { months });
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
    const note = offer.each ? tr('a {each}, {span}', { each: tr(offer.each), span: offer.span }) : offer.span;
    return { main: offer.price, struck: p.priceString, note, tag: tr('LIMITED TIME') };
  }
  // The day 2 offer: the regular price struck, the quiet line above the
  // boxes says it is limited. Yearly still shows why it is the cheap one.
  const struck = p.was && p.was.price > p.price ? p.was.priceString : null;
  if (period === 'monthly') return { main: p.priceString, struck, note: null, tag: null };
  const note = `${money(p.price / 12, p.currencyCode, locale)}${tr('/mo')}`;
  const m = prices.monthly;
  const save = m && m.currencyCode === p.currencyCode && m.price > 0
    ? Math.floor((1 - p.price / (12 * m.price)) * 100)
    : 0;
  return { main: p.priceString, struck, note, tag: save >= 5 ? tr('SAVE {save}%', { save }) : null };
}

// ── The free trial, day by day ──────────────────────────────────────────────

/** The reminder comes this many days before the trial ends. The words below
 *  say "two days": change both together. */
export const REMIND_DAYS_BEFORE = 2;
/** The usual trial, when the store's length could not be read. */
const USUAL_TRIAL_DAYS = 7;

function addDays(d: Date, days: number): Date {
  const out = new Date(d.getTime());
  out.setDate(out.getDate() + days);
  return out;
}

/** "Dec 19". */
export function shortDay(d: Date): string {
  return d.toLocaleDateString(locale('en-US'), { month: 'short', day: 'numeric' });
}

/** Days from the start of the trial to the reminder; null when the trial is
 *  too short for one. 0 trial days = length unknown = the usual trial. */
export function reminderAfterDays(trialDays: number): number | null {
  const n = (trialDays > 0 ? trialDays : USUAL_TRIAL_DAYS) - REMIND_DAYS_BEFORE;
  return n > 0 ? n : null;
}

/** The day the reminder comes, or null when the trial is too short for one. */
export function reminderDay(trialDays: number, start: Date): Date | null {
  const n = reminderAfterDays(trialDays);
  return n === null ? null : addDays(start, n);
}

/** Seconds from `now` to the reminder, or null when there is none to send (the
 *  trial is too short, or that time has passed). Same clock time on the day
 *  the screens name, also when the clocks change in between. */
export function reminderSeconds(trialDays: number, start: Date, now: Date): number | null {
  const day = reminderDay(trialDays, start);
  if (!day) return null;
  const seconds = Math.round((day.getTime() - now.getTime()) / 1000);
  return seconds > 0 ? seconds : null;
}

export interface TrialStep {
  icon: 'dumbbell' | 'bell' | 'calendar' | 'star';
  when: string;
  title: string;
  detail: string;
}

/**
 * The trial as dated steps (the reminder screen). Real dates, because "two
 * days before" asks the reader to count. "Cancel then" names the reminder day
 * on purpose: Apple wants a cancel at least 24 hours before the trial ends,
 * so "cancel before the last day" could still be charged. `canNotify` false
 * (notifications already refused, and the phone will not ask again): the day
 * stays, the promise to send something goes.
 */
export function trialSteps(trialDays: number, start: Date, canNotify = true): TrialStep[] {
  const remind = reminderDay(trialDays, start);
  return [
    { icon: 'dumbbell', when: tr('Today'), title: tr('You start your plan'), detail: tr('Everything is open. You pay nothing.') },
    ...(remind
      ? [{
          icon: canNotify ? 'bell' as const : 'calendar' as const,
          when: shortDay(remind),
          title: canNotify ? tr('I send you a reminder') : tr('A good day to decide'),
          detail: tr('Not for you? Cancel then and pay nothing.'),
        }]
      : []),
    { icon: 'star', when: shortDay(addDays(start, trialDays)), title: tr('Your free days end'), detail: tr('If you stayed, this is your first payment.') },
  ];
}

/** The reminder itself. It names the day and the price, and how to stop. */
export function trialReminderCopy(o: {
  trialDays: number;
  start: Date;
  price: string;
  period: PaywallPeriod;
  store: string;
}): { title: string; body: string } {
  const end = shortDay(addDays(o.start, o.trialDays > 0 ? o.trialDays : USUAL_TRIAL_DAYS));
  const unit = o.period === 'monthly' ? tr('a month') : tr('a year');
  return {
    title: tr('Two days left in your free trial'),
    body: tr('It ends {end}. Then it is {price} {unit}. To stay, do nothing. To stop, cancel today in your {store} subscriptions.', { end, price: o.price, unit, store: o.store }),
  };
}

// ── The buyer's own plan ────────────────────────────────────────────────────

/** The active program, as far as the paywall reads it (lib/programData.ts). */
export interface PaywallProgram {
  target_weight_kg: number | null;
  target_date: string | null;
  start_date: string;
  currentPhaseSeq: number | null;
  phases: { seq: number; name: string; duration_weeks: number }[];
}

export interface PlanCard {
  /** "68 kg" in the buyer's unit, or null for a plan with no weight goal. */
  goal: string | null;
  /** Right side of the card: "68 kg by Mar 14", "68 kg" or "12 weeks". */
  headline: string;
  /** One bar segment per phase, as wide as its weeks. */
  phases: { weeks: number; on: boolean }[];
  /** "Phase 1 of 4: Deficit block, 5 weeks". */
  phaseLine: string;
  /** Started today or yesterday, or starts later: the plan is new to them. */
  fresh: boolean;
}

const localDay = (iso: string): Date => {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d);
};

/**
 * The buyer's own plan for the paywall card, or null (no plan, or one that
 * has ended), and then the card shows an example and says so. Until
 * 2026-12-12 everyone saw "Your goal: 72 kg by Mar 3", which was nobody's.
 */
export function planCard(
  program: PaywallProgram | null | undefined,
  unit: 'kg' | 'lbs',
  now: Date,
): PlanCard | null {
  if (!program || program.phases.length === 0) return null;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const age = Math.round((today.getTime() - localDay(program.start_date).getTime()) / 86_400_000);
  if (!Number.isFinite(age)) return null;
  const phases = [...program.phases].sort((a, b) => a.seq - b.seq);
  // No current phase: not started yet (show the first) or over (no card).
  const at = program.currentPhaseSeq === null
    ? (age < 0 ? 0 : -1)
    : phases.findIndex((p) => p.seq === program.currentPhaseSeq);
  if (at < 0) return null;
  const kg = program.target_weight_kg;
  const shown = kg === null ? null : unit === 'lbs' ? Math.round(kg * 2.20462) : Math.round(kg * 10) / 10;
  const goal = shown === null ? null : `${shown} ${unit}`;
  const weeks = phases.reduce((n, p) => n + p.duration_weeks, 0);
  const by = program.target_date ? shortDay(localDay(program.target_date)) : null;
  const now1 = phases[at];
  const w = now1.duration_weeks;
  return {
    goal,
    headline: goal ? (by ? tr('{goal} by {by}', { goal, by }) : goal) : tr('{weeks} weeks', { weeks }),
    phases: phases.map((p, i) => ({ weeks: Math.max(1, p.duration_weeks), on: i <= at })),
    phaseLine: (w === 1 ? tr('Phase {at} of {n}: {name}, {w} week', { at: at + 1, n: phases.length, name: now1.name, w }) : tr('Phase {at} of {n}: {name}, {w} weeks', { at: at + 1, n: phases.length, name: now1.name, w })),
    fresh: age <= 1,
  };
}

/** The paywall's title: the buyer's own plan when there is one. */
export function paywallTitle(side: PaywallSide, plan: PlanCard | null): string {
  if (side !== 'drona' || !plan) return SIDE_TITLE[side];
  if (plan.fresh) return plan.goal ? tr('Your plan to {goal} is ready', { goal: plan.goal }) : tr('Your plan is ready');
  return plan.goal ? tr('Keep going to {goal}', { goal: plan.goal }) : tr('Keep your plan going');
}

/** Drona's line on the plan card. */
export function planCardLine(plan: PlanCard): string {
  const goal = plan.goal ? tr(' to get you to {goal}', { goal: plan.goal }) : '';
  return tr('We’ve got a plan{goal}. I’ll check in along the way, and if life gets busy, we’ll figure out what fits your week.', { goal });
}
