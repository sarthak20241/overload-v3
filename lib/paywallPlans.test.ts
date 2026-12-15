// deno test --allow-all lib/paywallPlans.test.ts
import { assertEquals } from 'jsr:@std/assert';
import {
  accessHasPlan,
  connectFirstNext,
  connectFirstPaywallParams,
  ctaLabel,
  initialSide,
  planFor,
  introForBuyer,
  priceBox,
  paywallTitle,
  type PaywallProgram,
  planCard,
  planCardLine,
  priceLine,
  reminderAfterDays,
  reminderDay,
  reminderSeconds,
  shortDay,
  trialLine,
  trialReminderCopy,
  trialSteps,
  storeOffer,
  SIDE_PERIODS,
  sideFeatures,
  CONNECT_FOOD_LOGS,
} from './paywallPlans.ts';
import { AI_LIMITS } from '../supabase/functions/_shared/aiLimits.ts';

Deno.test('Drona sells only Pro plans, and no lifetime', () => {
  assertEquals(SIDE_PERIODS.drona, ['annual', 'monthly']);
  assertEquals(planFor('drona', 'annual'), 'annual');
  assertEquals(planFor('drona', 'monthly'), 'monthly');
  assertEquals(planFor('drona', 'lifetime'), null);
});

Deno.test('Your own AI sells only Connect plans', () => {
  for (const p of SIDE_PERIODS.own_ai) {
    assertEquals(String(planFor('own_ai', p)).startsWith('connect_'), true, p);
  }
});

Deno.test('a trial is promised only when the store gives one', () => {
  assertEquals(ctaLabel('drona', 'annual', 7), 'Try Drona AI free for 7 days');
  assertEquals(ctaLabel('drona', 'annual', 0), 'Continue');
  assertEquals(ctaLabel('own_ai', 'monthly', 7), 'Try free for 7 days');
  assertEquals(ctaLabel('own_ai', 'lifetime', 7), 'Buy once');
  assertEquals(priceLine('annual', '$49.99', 7), 'Then $49.99 a year. Cancel any time.');
  assertEquals(priceLine('monthly', '$2.99', 0), '$2.99 a month. Cancel any time.');
  assertEquals(priceLine('lifetime', '$49.99', 0), '$49.99 one time. Yours forever.');
});

Deno.test('four features per side; Drona has all, Connect names its AI food log limit and says it has no coach', () => {
  assertEquals(sideFeatures('drona').length, 4);
  assertEquals(sideFeatures('drona').every((f) => f.included), true);
  const own = sideFeatures('own_ai');
  assertEquals(own.map((f) => f.included), [true, true, true, false]);
  // The 9 is the server's: AI_LIMITS.freeFood, the meter Connect logs on.
  assertEquals(CONNECT_FOOD_LOGS, AI_LIMITS.freeFood);
  assertEquals(own[1].label, `Type a meal here and AI logs it, ${AI_LIMITS.freeFood} a day`);
  assertEquals(own[3].label, 'No Drona AI coach in this plan');
});

Deno.test('opens on Drona unless the own-AI plan is asked for', () => {
  assertEquals(initialSide('connect'), 'own_ai');
  assertEquals(initialSide(null), 'drona');
  assertEquals(initialSide('cap_chat'), 'drona');
});

Deno.test('a purchase waits for the plan it bought; Restore takes either', () => {
  const proOnly = { state: 'paid', connect: false };
  const connectOnly = { state: 'free', connect: true };
  const both = { state: 'paid', connect: true };
  // A Pro subscriber buying Connect is not done until Connect is on.
  assertEquals(accessHasPlan(proOnly, 'connect'), false);
  assertEquals(accessHasPlan(both, 'connect'), true);
  // A Connect buyer adding Pro is not done until Pro is on.
  assertEquals(accessHasPlan(connectOnly, 'pro'), false);
  assertEquals(accessHasPlan({ state: 'trialing' }, 'pro'), true);
  assertEquals(accessHasPlan(connectOnly, 'either'), true);
  // The lock-out case: a free account with Connect has bought something.
  assertEquals(accessHasPlan({ state: 'free', connect: true }, 'connect'), true);
  assertEquals(accessHasPlan(proOnly, 'either'), true);
  assertEquals(accessHasPlan({ state: 'free' }, 'either'), false);
  assertEquals(accessHasPlan(null, 'either'), false);
});

Deno.test('the own-AI sign-up path opens the paywall on the Your own AI side', () => {
  const p = connectFirstPaywallParams({ connectFirst: true, isSignedIn: true, os: 'ios' });
  assertEquals(p, { flow: 'locked', context: 'connect' });
  // The context it sends is the one that opens the Your own AI side.
  assertEquals(initialSide(p!.context), 'own_ai');
  assertEquals(connectFirstPaywallParams({ connectFirst: true, isSignedIn: true, os: 'android' }) !== null, true);
  // The coach path, a guest and the web never get it.
  assertEquals(connectFirstPaywallParams({ connectFirst: false, isSignedIn: true, os: 'ios' }), null);
  assertEquals(connectFirstPaywallParams({ connectFirst: true, isSignedIn: false, os: 'ios' }), null);
  assertEquals(connectFirstPaywallParams({ connectFirst: true, isSignedIn: true, os: 'web' }), null);
});

Deno.test('an account that already pays skips the sale on the own-AI path', () => {
  const base = { connectFirst: true, isSignedIn: true, os: 'ios' };
  assertEquals(connectFirstNext({ ...base, hasConnector: true }), { to: 'connect-ai' });
  assertEquals(connectFirstNext({ ...base, hasConnector: false }), {
    to: 'paywall',
    params: { flow: 'locked', context: 'connect' },
  });
  // Still nothing for a guest, the web, or the coach path.
  assertEquals(connectFirstNext({ ...base, isSignedIn: false, hasConnector: true }), null);
  assertEquals(connectFirstNext({ ...base, os: 'web', hasConnector: true }), null);
  assertEquals(connectFirstNext({ ...base, connectFirst: false, hasConnector: true }), null);
});

// ── Price boxes: per-month, save tag, struck price from a real store offer ──
const monthly = { price: 9.99, priceString: '$9.99', currencyCode: 'USD' };
const annual = { price: 49.99, priceString: '$49.99', currencyCode: 'USD' };

Deno.test('yearly shows its per-month price and how much it saves on monthly', () => {
  assertEquals(priceBox('annual', { annual, monthly }, 'en-US'), {
    main: '$49.99',
    struck: null,
    note: '$4.17/mo',
    tag: 'SAVE 58%',
  });
  // Monthly not loaded: no save claim, the per-month price still shows.
  assertEquals(priceBox('annual', { annual }, 'en-US')?.tag, null);
  assertEquals(priceBox('annual', { annual }, 'en-US')?.note, '$4.17/mo');
  assertEquals(priceBox('monthly', { annual, monthly }, 'en-US'), {
    main: '$9.99',
    struck: null,
    note: null,
    tag: null,
  });
  assertEquals(priceBox('lifetime', {}, 'en-US'), null);
});

Deno.test('a price is struck only when the store has a real discount offer', () => {
  const monthlyOffer = {
    ...monthly,
    introPrice: { price: 4.99, priceString: '$4.99', periodUnit: 'MONTH', periodNumberOfUnits: 1, cycles: 1 },
  };
  assertEquals(priceBox('monthly', { monthly: monthlyOffer }, 'en-US'), {
    main: '$4.99',
    struck: '$9.99',
    note: 'first month',
    tag: 'LIMITED TIME',
  });
  const annualOffer = {
    ...annual,
    introPrice: { price: 39.99, priceString: '$39.99', periodUnit: 'YEAR', periodNumberOfUnits: 1, cycles: 1 },
  };
  assertEquals(priceBox('annual', { annual: annualOffer, monthly }, 'en-US'), {
    main: '$39.99',
    struck: '$49.99',
    note: 'first year',
    tag: 'LIMITED TIME',
  });
  // A free trial is not a discount: nothing struck.
  const trial = {
    ...annual,
    introPrice: { price: 0, priceString: '$0.00', periodUnit: 'DAY', periodNumberOfUnits: 7, cycles: 1 },
  };
  assertEquals(priceBox('annual', { annual: trial, monthly }, 'en-US')?.struck, null);
  assertEquals(storeOffer(trial), null);
  assertEquals(storeOffer(monthlyOffer), { price: '$4.99', span: 'first month' });
  // The line under the button says what is paid now and after.
  assertEquals(
    priceLine('monthly', '$9.99', 0, { price: '$4.99', span: 'first month' }),
    '$4.99 for the first month, then $9.99 a month. Cancel any time.',
  );
});

Deno.test('the 30-minute offer strikes the regular price and still shows yearly as the cheap one', () => {
  const quickMonthly = { price: 6.99, priceString: '$6.99', currencyCode: 'USD', was: { price: 9.99, priceString: '$9.99' } };
  const quickAnnual = { price: 39, priceString: '$39.00', currencyCode: 'USD', was: { price: 49.99, priceString: '$49.99' } };
  const prices = { monthly: quickMonthly, annual: quickAnnual };
  assertEquals(priceBox('annual', prices, 'en-US'), {
    main: '$39.00',
    struck: '$49.99',
    note: '$3.25/mo',
    tag: 'SAVE 53%',
  });
  assertEquals(priceBox('monthly', prices, 'en-US'), {
    main: '$6.99',
    struck: '$9.99',
    note: null,
    tag: null,
  });
  // A "was" price that is not higher is never struck.
  assertEquals(priceBox('monthly', { monthly: { ...quickMonthly, was: { price: 6.99, priceString: '$6.99' } } }, 'en-US')?.struck, null);
  // Rupees: the same rules on the store's own strings.
  const inr = {
    monthly: { price: 449, priceString: '₹449.00', currencyCode: 'INR', was: { price: 649, priceString: '₹649.00' } },
    annual: { price: 2499, priceString: '₹2,499.00', currencyCode: 'INR', was: { price: 3299, priceString: '₹3,299.00' } },
  };
  assertEquals(priceBox('annual', inr, 'en-IN'), {
    main: '₹2,499.00',
    struck: '₹3,299.00',
    note: '₹208.25/mo',
    tag: 'SAVE 53%',
  });
});

Deno.test('a real RevenueCat product (introPrice field) reaches the offer rules', () => {
  // The shape lib/revenuecat.ts RevenueCatPackage.product has, as the app passes it.
  const product = {
    identifier: 'overload_monthly',
    priceString: '$9.99',
    price: 9.99,
    currencyCode: 'USD',
    introPrice: { price: 4.99, priceString: '$4.99', cycles: 1, period: 'P1M', periodUnit: 'MONTH', periodNumberOfUnits: 1 },
  };
  assertEquals(storeOffer(product), { price: '$4.99', span: 'first month' });
  assertEquals(priceBox('monthly', { monthly: product }, 'en-US')?.struck, '$9.99');
});

Deno.test('a discount paid over several months says the price is per month', () => {
  const threeMonths = {
    price: 9.99, priceString: '$9.99', currencyCode: 'USD',
    introPrice: { price: 4.99, priceString: '$4.99', periodUnit: 'MONTH', periodNumberOfUnits: 1, cycles: 3 },
  };
  const offer = storeOffer(threeMonths);
  assertEquals(offer, { price: '$4.99', span: 'first 3 months', each: 'month' });
  assertEquals(priceLine('monthly', '$9.99', 0, offer), '$4.99 a month for the first 3 months, then $9.99 a month. Cancel any time.');
  assertEquals(priceBox('monthly', { monthly: threeMonths }, 'en-US')?.note, 'a month, first 3 months');
  // One payment: the wording stays as it was.
  assertEquals(storeOffer({ ...threeMonths, introPrice: { ...threeMonths.introPrice, cycles: 1, periodNumberOfUnits: 3 } }), { price: '$4.99', span: 'first 3 months' });
});

Deno.test('a paid store discount shows on iPhone only for a buyer Apple says can get it', () => {
  const paid = {
    price: 9.99, priceString: '$9.99', currencyCode: 'USD',
    introPrice: { price: 4.99, priceString: '$4.99', periodUnit: 'MONTH', periodNumberOfUnits: 1, cycles: 1 },
  };
  // RevenueCat INTRO_ELIGIBILITY_STATUS: 0 unknown, 1 ineligible, 2 eligible.
  assertEquals(introForBuyer(paid, 2, 'ios').introPrice?.price, 4.99);
  assertEquals(introForBuyer(paid, 1, 'ios').introPrice, null);
  assertEquals(introForBuyer(paid, 0, 'ios').introPrice, null);
  assertEquals(introForBuyer(paid, undefined, 'ios').introPrice, null);
  assertEquals(storeOffer(introForBuyer(paid, 0, 'ios')), null);
  // Android always answers "unknown"; Play itself lists only offers the buyer can get.
  assertEquals(introForBuyer(paid, 0, 'android').introPrice?.price, 4.99);
  // A free trial goes only on a clear no: a returning buyer is charged at once.
  const trial = { ...paid, introPrice: { ...paid.introPrice, price: 0, priceString: '$0.00' } };
  assertEquals(introForBuyer(trial, 1, 'ios').introPrice, null);
  assertEquals(introForBuyer(trial, 0, 'ios').introPrice?.price, 0);
  assertEquals(introForBuyer(trial, undefined, 'ios').introPrice?.price, 0);
  assertEquals(introForBuyer(trial, 2, 'ios').introPrice?.price, 0);
  assertEquals(introForBuyer(trial, 1, 'android').introPrice?.price, 0);
  assertEquals(introForBuyer(trial, undefined, 'android').introPrice?.price, 0);
});

const DEC_12 = new Date(2026, 11, 12, 18, 30);

Deno.test('under "No payment today": the price and the day it starts', () => {
  assertEquals(trialLine('annual', '$49.99', 7, DEC_12), '$49.99 a year from Dec 19. Cancel any time.');
  assertEquals(trialLine('monthly', '₹799.00', 7, DEC_12), '₹799.00 a month from Dec 19. Cancel any time.');
  // Over the year end.
  assertEquals(trialLine('monthly', '$9.99', 7, new Date(2026, 11, 28)), '$9.99 a month from Jan 4. Cancel any time.');
});

Deno.test('the reminder screen names today, the reminder day and the last free day', () => {
  const steps = trialSteps(7, DEC_12);
  assertEquals(steps.map((x) => x.when), ['Today', 'Dec 17', 'Dec 19']);
  // The cancel words stay on the reminder day, two days before the end:
  // Apple wants a cancel at least 24 hours before the trial ends.
  assertEquals(steps.filter((x) => /cancel/i.test(x.detail)).map((x) => x.when), ['Dec 17']);
  // Notifications refused for good: the day stays, no reminder is promised.
  const quiet = trialSteps(7, DEC_12, false);
  assertEquals(quiet.map((x) => x.when), ['Today', 'Dec 17', 'Dec 19']);
  assertEquals(quiet.some((x) => /remind/i.test(x.title + x.detail)), false);
  // Too short for a reminder: none is promised.
  assertEquals(trialSteps(2, DEC_12).map((x) => x.when), ['Today', 'Dec 14']);
  assertEquals(reminderDay(2, DEC_12), null);
  assertEquals(reminderAfterDays(3), 1);
});

Deno.test('the reminder comes on the day the screen named, and says the price', () => {
  assertEquals(shortDay(reminderDay(7, DEC_12)!), trialSteps(7, DEC_12)[1].when);
  const copy = trialReminderCopy({ trialDays: 7, start: DEC_12, price: '$49.99', period: 'annual', store: 'App Store' });
  assertEquals(copy.title, 'Two days left in your free trial');
  assertEquals(copy.body, 'It ends Dec 19. Then it is $49.99 a year. To stay, do nothing. To stop, cancel today in your App Store subscriptions.');
  // Trial length unknown (0): the usual 7 days.
  assertEquals(reminderAfterDays(0), 5);
  assertEquals(trialReminderCopy({ trialDays: 0, start: DEC_12, price: '$9.99', period: 'monthly', store: 'Google Play' }).body.includes('Dec 19'), true);
});

Deno.test('the reminder is timed from the start of the trial, and never in the past', () => {
  const day = 24 * 60 * 60;
  assertEquals(reminderSeconds(7, DEC_12, DEC_12), 5 * day);
  // Turned on three days after buying: the same moment, less to wait.
  assertEquals(reminderSeconds(7, DEC_12, new Date(2026, 11, 15, 18, 30)), 2 * day);
  // That time has passed, or the trial is too short: none.
  assertEquals(reminderSeconds(7, DEC_12, new Date(2026, 11, 17, 18, 31)), null);
  assertEquals(reminderSeconds(2, DEC_12, DEC_12), null);
  // It lands on the day and clock time the screen named, over a clock change
  // too (early November in the US; run with TZ=America/New_York to see it).
  const oct30 = new Date(2026, 9, 30, 23, 45);
  const at = new Date(oct30.getTime() + reminderSeconds(7, oct30, oct30)! * 1000);
  assertEquals([at.getMonth(), at.getDate(), at.getHours(), at.getMinutes()], [10, 4, 23, 45]);
});

const program: PaywallProgram = {
  target_weight_kg: 68,
  target_date: '2027-03-14',
  start_date: '2026-12-12',
  currentPhaseSeq: 1,
  phases: [
    { seq: 2, name: 'Build', duration_weeks: 4 },
    { seq: 1, name: 'Deficit block', duration_weeks: 5 },
  ],
};

Deno.test("the card and the title show the buyer's own plan", () => {
  const card = planCard(program, 'kg', DEC_12)!;
  assertEquals(card.headline, '68 kg by Mar 14');
  assertEquals(card.phaseLine, 'Phase 1 of 2: Deficit block, 5 weeks');
  assertEquals(card.phases, [{ weeks: 5, on: true }, { weeks: 4, on: false }]);
  assertEquals(paywallTitle('drona', card), 'Your plan to 68 kg is ready');
  assertEquals(
    planCardLine(card),
    'We’ve got a plan to get you to 68 kg. I’ll check in along the way, and if life gets busy, we’ll figure out what fits your week.',
  );
  const pounds = planCard(program, 'lbs', DEC_12)!;
  assertEquals(pounds.goal, '150 lbs');
  assertEquals(planCardLine(pounds).startsWith('We’ve got a plan to get you to 150 lbs.'), true);
  // Weeks into the plan it is not "ready" any more.
  const later = planCard({ ...program, currentPhaseSeq: 2 }, 'kg', new Date(2027, 0, 20))!;
  assertEquals(paywallTitle('drona', later), 'Keep going to 68 kg');
  assertEquals(later.phases.every((p) => p.on), true);
});

Deno.test('no plan, or one that is over: the plain title, never a made-up goal', () => {
  assertEquals(planCard(null, 'kg', DEC_12), null);
  assertEquals(planCard({ ...program, phases: [] }, 'kg', DEC_12), null);
  assertEquals(planCard({ ...program, currentPhaseSeq: null }, 'kg', new Date(2027, 5, 1)), null);
  assertEquals(paywallTitle('drona', null), 'A coach for your food and workouts');
  // A plan that starts later still shows.
  assertEquals(planCard({ ...program, currentPhaseSeq: null, start_date: '2026-12-15' }, 'kg', DEC_12)!.phaseLine.startsWith('Phase 1'), true);
  // No weight goal: the length instead.
  const strength = planCard({ ...program, target_weight_kg: null, target_date: null }, 'kg', DEC_12)!;
  assertEquals(strength.headline, '9 weeks');
  assertEquals(paywallTitle('drona', strength), 'Your plan is ready');
  assertEquals(planCardLine(strength).startsWith('We’ve got a plan. I’ll check in along the way'), true);
  // The Connect side never claims Drona's plan.
  assertEquals(paywallTitle('own_ai', strength), 'Your food and workouts, in your own AI');
});
