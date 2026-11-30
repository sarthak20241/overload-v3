/**
 * Where the coach sheet's Back goes (the on-screen arrow and Android back).
 *
 * Why this exists. Page buttons open the sheet straight on one screen: the
 * Goal screen's "Adjust with Drona AI" on program, the Today card on workout,
 * the dashboard chips on chat / workout / plan. Back used to go to the coach
 * menu from every screen, so these users met a menu they never opened and had
 * to close it again. In 14 days, 14 of 17 Goal screen "Adjust" opens ended on
 * that menu. Now Back returns to the menu only when the sheet opened on it.
 *
 * Pure on purpose (no imports), so `deno test lib/coachBack.test.ts` reaches it.
 */

// A copy of AICoachModal's Screen union (this file has no imports, so the
// Deno test reaches it). Keep the two in step.
export type CoachBackScreen = 'menu' | 'chat' | 'plan' | 'workout' | 'program';

export function coachBackAction(input: {
  /** The screen the sheet opened on (its initialScreen). */
  openedOn: CoachBackScreen;
  /** The screen showing now. */
  screen: CoachBackScreen;
  /** Drona is working: leaving the screen would abort it, so the sheet closes and the store keeps it. */
  busy: boolean;
  /** Chat opened from a live workout: there is no menu mid-workout. */
  workoutChat: boolean;
}): 'close' | 'menu' {
  if (input.busy || input.workoutChat || input.screen === 'menu') return 'close';
  // Still on the screen a page button opened: the menu was never part of the
  // trip, so Back goes back to the page. Anywhere else (reached from the menu,
  // or a later in-sheet jump) steps back to the menu.
  return input.screen === input.openedOn ? 'close' : 'menu';
}
