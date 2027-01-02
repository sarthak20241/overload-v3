/**
 * The sign-up tour: five full-screen film scenes that play right after a new
 * account is made, on top of the Goal screen while phase 1 builds underneath
 * (components/onboarding/SignupTour.tsx draws it). Pure on purpose (no
 * imports) so `deno test` reaches it.
 *
 * Copy rules (tested): curly apostrophes, since the headline face draws a
 * straight one as a tick; no em dashes; a headline fits two lines, the grey line
 * under it fits two more. The last scene makes no promise that the plan is
 * done, because the build may still be running when it shows.
 */

import { tr } from './i18n.ts';
export type TourSceneId = 'welcome' | 'train' | 'eat' | 'adapt' | 'plan';

export interface TourScene {
  id: TourSceneId;
  /** White line. */
  title: string;
  /** Grey line under it, same size. */
  sub: string;
}

export const TOUR_TITLE_MAX = 32;
export const TOUR_SUB_MAX = 44;
/** How long a scene shows before the next one, unless the user taps. */
export const TOUR_SCENE_MS = 4500;

/** The five scenes, for a user called `firstName` (null when unknown). */
export function tourScenes(firstName: string | null, phaseLine: string | null): TourScene[] {
  const name = firstName?.trim().split(/\s+/)[0] ?? '';
  return [
    { id: 'welcome', title: name ? tr('You’re in, {name}.', { name }) : tr('You’re in.'), sub: tr('I’m building your first week now.') },
    { id: 'train', title: tr('Every set counts.'), sub: tr('Log weight and reps in one tap.') },
    { id: 'eat', title: tr('Just say what you ate.'), sub: tr('I work out the calories and protein.') },
    { id: 'adapt', title: tr('I adjust as you go.'), sub: tr('Your plan changes when you do.') },
    { id: 'plan', title: tr('Here is your first plan.'), sub: phaseLine?.trim() || tr('Built from your answers.') },
  ];
}

/** The grey line on the last scene: "Build the base. 4 weeks." */
export function phaseLineFor(name: string | null | undefined, weeks: number | null | undefined): string | null {
  // The phase name comes from the coach, so it may carry a straight
  // apostrophe; the headline face draws that as a tick.
  const n = name?.trim().replace(/'/g, '’');
  if (!n) return null;
  const w = weeks != null && Number.isFinite(weeks) && weeks > 0 ? Math.round(weeks) : null;
  const head = /[.!?]$/.test(n) ? n : `${n}.`;
  // A no-break space keeps "4 weeks" on one line when the phrase wraps.
  return w ? `${head} ${w}\u00a0${w === 1 ? 'week' : 'weeks'}.` : head;
}

/** Where a tap lands: the left third goes back, the rest goes on. */
export function tapStep(x: number, width: number): -1 | 1 {
  return width > 0 && x < width / 3 ? -1 : 1;
}

/** The scene after a step, or 'done' past the last one. Back stops at the first. */
export function nextScene(index: number, step: -1 | 1, count: number): number | 'done' {
  const to = index + step;
  if (to < 0) return 0;
  if (to >= count) return 'done';
  return to;
}

/** Where the phase 1 build under the tour stands (lib/signupBuild.ts reports it). */
export type TourBuildState = 'building' | 'ready' | 'failed' | null;

/**
 * The small line above the headline: what is happening under the tour. True
 * at every moment: "ready" shows only once the plan has landed, and a failed
 * build says nothing (the sheet under the tour explains it).
 */
export function buildStatusLine(state: TourBuildState): string | null {
  if (state === 'building') return tr('Building your Phase 1 workouts');
  if (state === 'ready') return tr('Your Phase 1 workouts are ready');
  return null;
}

/** The wait screen's title while a phase's workouts are built. */
export function buildWaitTitle(phaseNumber: number | null | undefined): string {
  return phaseNumber ? tr('Phase {phaseNumber} workouts', { phaseNumber }) : tr('Your workouts');
}

/** The line under the orb on that screen, in Drona's voice. */
export function buildWaitDetail(phaseNumber: number | null | undefined): string {
  return phaseNumber ? tr('I am building your Phase {phaseNumber} workouts now.', { phaseNumber }) : tr('I am building your workouts now.');
}
