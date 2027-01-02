/**
 * The spotlight tours: the screen goes dark and a lit hole opens around one
 * real control, with a short tip beside it (components/spotlight/ draws it).
 *
 * Onboarding tours, for accounts made on or after SPOTLIGHT_FROM, for their
 * first 14 days (existing users never get them), each shown once:
 *  - the intro: the ONE guide of the dashboard (owner, 2026-12-20: never a
 *    second one there). Five stops the first time the user lands there. A tap
 *    anywhere moves on, and the dashboard's popups wait until it ends.
 *  - hints: one stop, the first time the user reaches that screen for real
 *    (the first set of a workout, the food box, the Goal screen's phase). The
 *    lit control stays live, so the user does the real thing. Hints do not
 *    wait for the intro (it may never get a clear dashboard).
 *
 * Once in the life of the account: a guide is seen the moment it shows, and
 * that is saved on the account (user_profiles.guides_seen), so a new sign-in,
 * a reinstall or a second phone never shows it again. Until the account's list
 * is read, no guide starts.
 *
 * Release tours ("what's new"), for an OTA that adds or moves something: one
 * or more stops on the screen where it lives, shown once to accounts made
 * before the release, within `release.days` of it. To add one:
 *  1. lib/spotlight.ts: add its id to ReleaseTourId, any new control to
 *     SpotlightTargetId, and the tour to RELEASE_TOURS with
 *     `release: { on: '<ship date, YYYY-MM-DD>' }`, its steps and copy.
 *  2. The screen: `const ref = useSpotlightTarget('<target>')` on a plain
 *     View around the control, and `useSpotlightTour('<id>', ready)`. If the
 *     lit control opens another screen, call the returned done() first.
 *  3. Dev: EXPO_PUBLIC_SPOTLIGHT_DEMO=1 shows it on any account.
 *
 * Guides for everyone (owner, 2026-11-29: users did not find the main flows):
 * a tour with `release` and `newAccounts` goes to accounts from before the
 * release once, inside its window, AND to newer accounts under the beginner
 * rules (their first 14 days only; like every hint, no wait for the intro).
 * They teach the food example (box, send, card, Add), the blank workout,
 * both swaps, and fuel days.
 *
 * Pure on purpose (no imports) so `deno test` reaches it.
 *
 * Copy rules (tested): curly apostrophes, no em dashes, a title fits one line
 * and a body fits two.
 */

import { tr } from './i18n.ts';
export type OnboardingTourId = 'intro' | 'workout_set' | 'food_box' | 'goal_plan' | 'set_types';
/** One per "what's new" tour, and the guides that go to everyone (GUIDE_RELEASE). */
export type ReleaseTourId =
  | 'food_log' | 'meal_check' | 'blank_workout' | 'today_swap' | 'workout_swap' | 'fuel_days';
export type SpotlightTourId = OnboardingTourId | ReleaseTourId;
/** A guide we wrote on the server (lib/spotlightServer.ts): `server:<request id>`. */
export type ServerTourId = `server:${string}`;
export type AnyTourId = SpotlightTourId | ServerTourId;
export type SpotlightTargetId =
  | 'today_card' | 'log_food' | 'goal_button' | 'active_set' | 'food_box' | 'phase_card'
  | 'set_type' | 'log_mode'
  | 'food_send' | 'meal_lines' | 'meal_add'
  | 'start_button' | 'blank_workout' | 'preview_swap' | 'preview_start' | 'live_swap'
  | 'fuel_tile' | 'readiness_tile' | 'fuel_days_row';
/** How the lit hole hugs the control. */
export type SpotlightShape = 'card' | 'pill' | 'circle';

export interface SpotlightStep {
  target: SpotlightTargetId;
  shape: SpotlightShape;
  title: string;
  body: string;
  /**
   * The tip's button does something on the screen instead of moving on:
   * 'example' puts FOOD_EXAMPLE in the food box (the button reads "Try it").
   * The screen passes the handler to useSpotlightTour.
   */
  action?: 'example';
}

export interface SpotlightTour {
  id: AnyTourId;
  /** 'intro': taps anywhere move on. 'hint': the lit control stays live. */
  kind: 'intro' | 'hint';
  steps: SpotlightStep[];
  /**
   * A follow-up hint: waits until this tour has ended, so the user learns one
   * thing at a time (set types after the first set).
   */
  after?: SpotlightTourId;
  /**
   * Set on a "what's new" tour: the OTA's ship date (YYYY-MM-DD, UTC) and how
   * many days after it the tour may still show (default 30). Only accounts
   * made before that date get it: to everyone newer it is not new.
   */
  release?: { on: string; days?: number };
  /**
   * With `release`: accounts made after the release get it too, under the
   * beginner rules (their first 14 days). A guide for everyone.
   */
  newAccounts?: boolean;
  /**
   * Other tours this one teaches too: reading it to the end marks them seen
   * as well. Skipping it does not: they were not taught.
   */
  covers?: SpotlightTourId[];
}

// Kept in sync with guide_custom_ok() in
// supabase/migrations/20261130140000_guide_requests.sql (28 / 64 there too).
export const SPOTLIGHT_TITLE_MAX = 28;
export const SPOTLIGHT_BODY_MAX = 64;
/** Onboarding tours: accounts older than this skip them. */
export const SPOTLIGHT_MAX_ACCOUNT_DAYS = 14;
/**
 * Onboarding tours reach only accounts made on or after this date, so people
 * who already use the app never get the beginner tour (owner, 2026-11-18).
 */
export const SPOTLIGHT_FROM = '2026-11-18';
export const SPOTLIGHT_FROM_MS = Date.parse(`${SPOTLIGHT_FROM}T00:00:00Z`);
/** How long a release tour may still show after its OTA, unless it says. */
export const RELEASE_TOUR_DAYS = 30;

const DAY_MS = 86_400_000;

/**
 * The day the guides for everyone ship (the OTA's date). Accounts from before
 * it see each one once in the 30 days after; newer accounts as beginners.
 */
export const GUIDE_RELEASE = '2026-11-30';
const FOR_ALL = { release: { on: GUIDE_RELEASE }, newAccounts: true } as const;

/** The meal the food guide puts in the box. */
export const FOOD_EXAMPLE = '2 eggs, toast and a coffee';

/**
 * Whether these words are the guide's example, untouched. The screen never
 * saves that meal: Add on it closes the card and says so.
 */
export function isGuideExample(text: string | null | undefined): boolean {
  if (!text) return false;
  return text.trim().toLowerCase().replace(/\s+/g, ' ') === FOOD_EXAMPLE;
}

/** "What's new" tours and the guides for everyone (see the header). */
export const RELEASE_TOURS: Record<ReleaseTourId, SpotlightTour> = {
  // The food example, part 1: the box, then send. "Try it" fills the box.
  food_log: {
    id: 'food_log',
    kind: 'hint',
    ...FOR_ALL,
    steps: [
      { target: 'food_box', shape: 'pill', title: tr('Log a meal with me'), body: tr('Tap Try it. I put an example meal in the box.'), action: 'example' },
      { target: 'food_send', shape: 'circle', title: tr('Now send it'), body: tr('I read the meal and work out calories and protein.') },
    ],
  },
  // Part 2, on the first meal read after it: the lines, then Add.
  meal_check: {
    id: 'meal_check',
    kind: 'hint',
    after: 'food_log',
    ...FOR_ALL,
    steps: [
      { target: 'meal_lines', shape: 'card', title: tr('Check the meal'), body: tr('Each line has its calories. Tap a line to change it.') },
      { target: 'meal_add', shape: 'pill', title: tr('Add it to your diary'), body: tr('Nothing is saved until you tap Add.') },
    ],
  },
  // In the Start Workout sheet.
  blank_workout: {
    id: 'blank_workout',
    kind: 'hint',
    ...FOR_ALL,
    steps: [
      // Owner, 2026-12-01: for people who want their own way, not a missing plan.
      { target: 'blank_workout', shape: 'card', title: tr('Training your own way?'), body: tr('Start blank, or build a routine. I learn how you train.') },
    ],
  },
  // Today's session preview: swap for this session only, then start.
  today_swap: {
    id: 'today_swap',
    kind: 'hint',
    ...FOR_ALL,
    steps: [
      { target: 'preview_swap', shape: 'circle', title: tr('Swap an exercise'), body: tr('Machine taken? Tap here. Only today’s session changes.') },
      { target: 'preview_start', shape: 'pill', title: tr('Then start'), body: tr('Your swaps go with you. The plan stays as it is.') },
    ],
  },
  // In the workout, before the exercise starts (first-set hint comes after).
  workout_swap: {
    id: 'workout_swap',
    kind: 'hint',
    ...FOR_ALL,
    steps: [
      { target: 'live_swap', shape: 'circle', title: tr('Swap this exercise'), body: tr('Tap here for another one. It works until your first set.') },
    ],
  },
  // The Fuel days row on the Nutrition goal sheet.
  fuel_days: {
    id: 'fuel_days',
    kind: 'hint',
    ...FOR_ALL,
    steps: [
      { target: 'fuel_days_row', shape: 'card', title: tr('Fuel days'), body: tr('More calories on your hardest training days. Set them here.') },
    ],
  },
};

const ONBOARDING_TOURS: Record<OnboardingTourId, SpotlightTour> = {
  intro: {
    id: 'intro',
    kind: 'intro',
    steps: [
      // The order is the owner's (2026-12-20): what to do today, then food,
      // the goal, recovery, and last the play button with its promise.
      { target: 'today_card', shape: 'card', title: tr('Today’s workout'), body: tr('Your plan for today, always up top. Tap it to start.') },
      { target: 'log_food', shape: 'circle', title: tr('Log what you eat'), body: tr('Just say it. I work out the calories and protein.') },
      { target: 'goal_button', shape: 'pill', title: tr('Your goal and plan'), body: tr('The road to your goal, one phase at a time.') },
      { target: 'readiness_tile', shape: 'card', title: tr('Recovery'), body: tr('How recovered you are today. Low score? Train lighter.') },
      { target: 'start_button', shape: 'circle', title: tr('Want to go your own way?'), body: tr('Start blank. I learn how you train and suggest what comes next.') },
    ],
    // Its last stop says what the Blank Workout tip says.
    covers: ['blank_workout'],
  },
  workout_set: {
    id: 'workout_set',
    kind: 'hint',
    steps: [
      // The tip ends when the keyboard opens, so it says everything up front:
      // the tick first, then the optional edit.
      { target: 'active_set', shape: 'card', title: tr('Log your first set'), body: tr('Tap the tick to log it. Tap a number first to change it.') },
    ],
  },
  food_box: {
    id: 'food_box',
    kind: 'hint',
    // The two log modes, so every new user learns both exist (owner,
    // 2026-11-18). The box itself is taught by food_log, which comes first.
    after: 'food_log',
    steps: [
      { target: 'log_mode', shape: 'pill', title: tr('Quick or Precise'), body: tr('Quick is a fast estimate. Precise reads labels on packaged food.') },
    ],
  },
  goal_plan: {
    id: 'goal_plan',
    kind: 'hint',
    steps: [
      { target: 'phase_card', shape: 'card', title: tr('Your plan, in phases'), body: tr('Tap the phase to see what this week asks of you.') },
    ],
  },
  // Shows once a set is logged in the exercise. It does not wait for the
  // first-set hint: a user who logs before that hint shows still learns set types.
  set_types: {
    id: 'set_types',
    kind: 'hint',
    steps: [
      { target: 'set_type', shape: 'pill', title: tr('Warm-ups and drop sets'), body: tr('Tap the set number to mark it a warm-up, drop set or failure.') },
    ],
  },
};

export const TOURS: Record<SpotlightTourId, SpotlightTour> = { ...ONBOARDING_TOURS, ...RELEASE_TOURS };

/** One of the app's own guides (not a server guide, not an Object.prototype name). */
export function isBuiltIn(id: string): id is SpotlightTourId {
  return Object.prototype.hasOwnProperty.call(TOURS, id);
}

/**
 * Whether a tour may start now. Always: one at a time, each once. Then
 * onboarding tours: new accounts only (see SPOTLIGHT_FROM), a follow-up after
 * its hint. Release tours: accounts from before the release, in its window.
 * `demo` (dev only) skips the date rules but keeps the order.
 */
export function canStart(
  tour: SpotlightTour,
  o: {
    seen: ReadonlySet<string>;
    /**
     * Guides that stopped after a step the user did and still owe the next
     * one. They are seen (they showed), but may go on; a follow-up waits.
     */
    paused?: ReadonlySet<string>;
    active: AnyTourId | null;
    createdAtMs: number | null | undefined;
    nowMs: number;
    demo?: boolean;
    /**
     * We asked for it from the server (guide_requests): it shows even if seen,
     * for any account, without waiting for the tour before it. Still one at a time.
     */
    forced?: boolean;
  },
): boolean {
  if (o.active) return false;
  if (o.forced) return true;
  if (o.seen.has(tour.id) && !o.paused?.has(tour.id)) return false;
  // A follow-up waits until the tour before it has ended, for every account.
  if (tour.after && (!o.seen.has(tour.after) || o.paused?.has(tour.after))) return false;

  if (tour.release) {
    if (o.demo) return true;
    const on = Date.parse(`${tour.release.on}T00:00:00Z`);
    if (!Number.isFinite(on) || o.createdAtMs == null || !Number.isFinite(o.createdAtMs)) return false;
    if (o.createdAtMs < on) {
      // Inside the window only: never before the release (an early dismiss
      // would use it up), never after it closes.
      return o.nowMs >= on && o.nowMs <= on + (tour.release.days ?? RELEASE_TOUR_DAYS) * DAY_MS;
    }
    // Made after the release: not new to them, unless it is a guide for
    // everyone, which they get as a beginner (the rules below).
    if (!tour.newAccounts) return false;
  }

  // A hint does NOT wait for the dashboard intro: it lives on its own
  // screen, and an intro a popup or the build prompt kept off the dashboard
  // used to cost every hint (only 2 of 23 sign-ups in late November saw
  // any). `active` above still keeps them one at a time, and `after` (at the
  // top) keeps a follow-up behind the tour before it.
  if (o.demo) return true;
  // Unknown date: the account is not loaded yet, so wait.
  if (o.createdAtMs == null || !Number.isFinite(o.createdAtMs)) return false;
  if (o.createdAtMs < SPOTLIGHT_FROM_MS) return false;
  const age = accountAgeDays(o.createdAtMs, o.nowMs);
  return age != null && age <= SPOTLIGHT_MAX_ACCOUNT_DAYS;
}

/**
 * Whether a screen may try its tour yet: this account's seen list is read
 * (from the phone AND the server, so a new phone never repeats a guide) and
 * the account's date is known (the dev demo needs no date). Screens re-try
 * when this turns true, so a slow cold start never loses the intro.
 */
export function dataLoaded(o: { seenLoaded: boolean; createdAtMs: number | null | undefined; demo: boolean }): boolean {
  if (!o.seenLoaded) return false;
  return o.demo || (o.createdAtMs != null && Number.isFinite(o.createdAtMs));
}

/** Whole days since the account was made, or null when unknown. */
export function accountAgeDays(createdAtMs: number | null | undefined, nowMs: number): number | null {
  if (createdAtMs == null || !Number.isFinite(createdAtMs) || createdAtMs <= 0) return null;
  return Math.max(0, (nowMs - createdAtMs) / DAY_MS);
}

export interface Rect { x: number; y: number; width: number; height: number }
export interface Hole extends Rect { r: number }

/** Room between the control and the lit edge. */
export const HOLE_PAD = 8;

/** The lit hole around a measured control. */
export function holeFor(rect: Rect, shape: SpotlightShape, pad = HOLE_PAD): Hole {
  if (shape === 'circle') {
    const d = Math.max(rect.width, rect.height) + pad * 2;
    return {
      x: rect.x + rect.width / 2 - d / 2,
      y: rect.y + rect.height / 2 - d / 2,
      width: d,
      height: d,
      r: d / 2,
    };
  }
  const width = rect.width + pad * 2;
  const height = rect.height + pad * 2;
  const r = shape === 'pill' ? height / 2 : Math.min(22, height / 2);
  return { x: rect.x - pad, y: rect.y - pad, width, height, r };
}

/**
 * A control's window position, moved into the overlay's own space. They match
 * on iOS; on Android edge-to-edge or a status bar can shift the overlay, and
 * the hole would sit off by that much.
 */
export function toOverlay(rect: Rect, origin: { x: number; y: number }): Rect {
  return { x: rect.x - origin.x, y: rect.y - origin.y, width: rect.width, height: rect.height };
}

/** The control is measured, has a size, and sits fully inside the screen. */
export function onScreen(rect: Rect | null, screenW: number, screenH: number): boolean {
  if (!rect) return false;
  if (!(rect.width > 0 && rect.height > 0)) return false;
  return rect.x >= -1 && rect.y >= -1 && rect.x + rect.width <= screenW + 1 && rect.y + rect.height <= screenH + 1;
}

/** Put the tip on the side of the hole with more room. */
export function tipSide(hole: Rect, screenH: number): 'above' | 'below' {
  const above = hole.y;
  const below = screenH - (hole.y + hole.height);
  return below >= above ? 'below' : 'above';
}

/**
 * How a tour ended. 'interrupted': something else took the screen (a popup).
 * 'used_step': the user did a non-last step of a hint (the guide resumes at
 * the next one).
 */
export type SpotlightEnd = 'finished' | 'skipped' | 'used' | 'used_step' | 'outside' | 'left' | 'interrupted';

/**
 * Whether an end answers a guide we asked for from the server
 * (guide_requests): Next to the end, Skip, Got it, a tap on the dark area, or
 * using the lit control. One cut short by a popup, or left behind, shows again
 * next visit. The app's own guides do not use this: they are seen once shown.
 */
export function countsAsSeen(how: SpotlightEnd): boolean {
  return how !== 'interrupted' && how !== 'left' && how !== 'used_step';
}

/**
 * The tip card's footer: the step count is always shown ("1/3", "1/1"), so
 * the user knows how much is left. Skip closes this guide only; it shows on
 * every step except a multi-step tour's last (Got it does the same job there). A page
 * guide is one step, but it still gets Skip (owner, 2026-11-18).
 */
export function tipControls(tour: SpotlightTour, index: number): { progress: string; showSkip: boolean; cta: 'Next' | 'Got it' | 'Try it' } {
  const count = tour.steps.length;
  const last = index >= count - 1;
  return {
    progress: `${Math.min(index + 1, count)}/${count}`,
    showSkip: !(last && count > 1),
    cta: tour.steps[index]?.action === 'example' ? 'Try it' : last ? 'Got it' : 'Next',
  };
}

/** Tours this end uses up besides the tour itself: the ones it covers, once read to the end. */
export function coveredBy(tour: SpotlightTour, how: SpotlightEnd): SpotlightTourId[] {
  return how === 'finished' ? [...(tour.covers ?? [])] : [];
}

/** The step after `index`, or 'done' past the last. */
export function nextStep(index: number, count: number): number | 'done' {
  return index + 1 >= count ? 'done' : index + 1;
}

/** Ids seen on this phone that the account does not have yet: to be sent. */
export function toSend(account: readonly string[], phone: ReadonlySet<string>): SpotlightTourId[] {
  return [...phone].filter((id): id is SpotlightTourId => isBuiltIn(id) && !account.includes(id));
}

/** Where the seen tours are kept on the phone, per account. */
export function seenKey(userId: string): string {
  return `overload.spotlight.v1.${userId}`;
}

/** The stored list, read defensively: anything odd reads as nothing seen. */
export function parseSeen(raw: string | null | undefined): Set<SpotlightTourId> {
  if (!raw) return new Set();
  try {
    const v = JSON.parse(raw);
    if (!Array.isArray(v)) return new Set();
    return new Set(v.filter((x): x is SpotlightTourId => typeof x === 'string' && isBuiltIn(x)));
  } catch {
    return new Set();
  }
}

/**
 * What to store: the stored list plus this session's. Saving the union means
 * a failed or stale read can never wipe tours seen before.
 */
export function mergeSeen(storedRaw: string | null | undefined, mine: ReadonlySet<string>): SpotlightTourId[] {
  const all = parseSeen(storedRaw);
  for (const id of mine) if (isBuiltIn(id)) all.add(id);
  return [...all];
}

/**
 * Whether the dashboard is clear for the intro. It waits while anything sits
 * on top (Drona's popup, the build prompt, the coach sheet, the done sheet)
 * and tries again when that goes. A minimized workout does not count: its
 * mini bar only hides the log button, and the intro skips a stop whose
 * control is not on screen. It used to wait, and a user who left a workout
 * open never got the intro at all.
 */
export function dashboardIntroReady(s: {
  /** A signed-in user (the intro's log stop and the tours need one). */
  canLog: boolean;
  /** Today's card is still loading: its stop has nothing to light yet. */
  todayPreparing: boolean;
  popup: boolean;
  buildPrompt: boolean;
  coachOpen: boolean;
  doneSheetOpen: boolean;
  /** A workout running in the mini bar. Allowed (see above). */
  workoutMinimized: boolean;
  /**
   * The intro is up right now. A refresh of today's card must not close it:
   * it shows only once, so it would be lost.
   */
  introUp?: boolean;
}): boolean {
  return s.canLog && (!s.todayPreparing || !!s.introUp) && !s.popup && !s.buildPrompt && !s.coachOpen && !s.doneSheetOpen;
}
