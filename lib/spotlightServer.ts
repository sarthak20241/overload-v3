/**
 * Guides we start from the server, for one person (table guide_requests,
 * supabase/migrations/20261130140000_guide_requests.sql). Two kinds:
 *  - a guide the app already has (`tour_id`, any id in lib/spotlight.ts
 *    TOURS): it shows again, even if seen, even on an old account.
 *  - our own guide (`custom`): our words on one screen's real controls.
 *      {"screen":"home","steps":[{"target":"today_card","title":"…","body":"…"}]}
 *    The screen is home, nutrition, workout or goal_plan; SCREEN_TARGETS lists
 *    each screen's controls. A step's shape is optional. A tap anywhere moves
 *    on (kind 'intro'), because the screen knows nothing of our guide and
 *    could not end a hint.
 * Each request shows once: when the user answers it (Next to the end, Skip,
 * a tap on the dark area) the app calls finish_guide_request. Leaving the
 * screen or a popup cutting it short keeps it for the next visit.
 *
 * Pure: no app imports. Tested in lib/spotlightServer.test.ts. The wiring is
 * components/spotlight/ServerGuides.tsx and SpotlightProvider.tsx.
 */
import {
  SPOTLIGHT_BODY_MAX,
  SPOTLIGHT_TITLE_MAX,
  TOURS,
  type ServerTourId,
  type SpotlightShape,
  type SpotlightStep,
  type SpotlightTargetId,
  type SpotlightTour,
  type SpotlightTourId,
} from './spotlight';

export type GuideScreen = 'home' | 'nutrition' | 'workout' | 'goal_plan';

/**
 * The controls a custom guide may light on each screen: the ones always
 * drawn there. (A control that shows only sometimes, like a meal's Add, would
 * leave the guide with nothing to light.) Kept in sync by hand with
 * guide_custom_ok() in supabase/migrations/20261130140000_guide_requests.sql
 * (lib/spotlightServer.test.ts fails when the two lists differ).
 */
export const SCREEN_TARGETS: Record<GuideScreen, readonly SpotlightTargetId[]> = {
  home: ['today_card', 'log_food', 'goal_button', 'fuel_tile', 'readiness_tile', 'start_button'],
  // Not the tab bar's Start: the tab bar is hidden here.
  nutrition: ['food_box', 'food_send', 'log_mode'],
  // Not the set row or set number: they appear only after Start Exercise.
  workout: ['live_swap'],
  goal_plan: ['phase_card'],
};

export const SERVER_GUIDE_MAX_STEPS = 5;

const SHAPES: readonly SpotlightShape[] = ['card', 'pill', 'circle'];

/** The shape the app's own guides use for each control. */
const DEFAULT_SHAPE: Partial<Record<SpotlightTargetId, SpotlightShape>> = (() => {
  const m: Partial<Record<SpotlightTargetId, SpotlightShape>> = {};
  for (const t of Object.values(TOURS)) for (const s of t.steps) m[s.target] ??= s.shape;
  return m;
})();

export interface ServerGuideRow {
  id: string;
  tour_id: string | null;
  custom: unknown;
}

export type ServerGuide =
  | { requestId: string; kind: 'builtin'; tourId: SpotlightTourId }
  | { requestId: string; kind: 'custom'; tourId: ServerTourId; screen: GuideScreen; tour: SpotlightTour };

const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

/** Our copy rules: curly apostrophes, no em dashes, one line of title, two of body. */
function copy(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  // Trimmed and counted as the database's guide_custom_ok() does: spaces,
  // no-break spaces, tabs and line breaks, and characters, not UTF-16 units.
  const s = v.replace(/^[ \u00a0\t\n\r]+|[ \u00a0\t\n\r]+$/g, '').replace(/'/g, '’');
  if (!s || [...s].length > max || s.includes('—')) return null;
  return s;
}

/** One row from pending_guide_requests(), checked. An error names what is wrong. */
export function parseServerGuide(row: ServerGuideRow): { guide: ServerGuide } | { error: string } {
  const hasTour = typeof row.tour_id === 'string' && row.tour_id !== '';
  const hasCustom = row.custom != null;
  if (hasTour && hasCustom) return { error: 'both' };
  if (hasTour) {
    const id = row.tour_id as string;
    if (!has(TOURS, id)) return { error: 'unknown_tour' };
    return { guide: { requestId: row.id, kind: 'builtin', tourId: id as SpotlightTourId } };
  }
  if (!hasCustom) return { error: 'empty' };
  const c = row.custom;
  if (typeof c !== 'object' || Array.isArray(c)) return { error: 'bad_custom' };
  const { screen, steps } = c as { screen?: unknown; steps?: unknown };
  if (typeof screen !== 'string' || !has(SCREEN_TARGETS, screen)) return { error: 'bad_screen' };
  if (!Array.isArray(steps) || steps.length === 0) return { error: 'no_steps' };
  if (steps.length > SERVER_GUIDE_MAX_STEPS) return { error: 'too_many_steps' };
  const allowed = SCREEN_TARGETS[screen as GuideScreen];
  const out: SpotlightStep[] = [];
  for (let i = 0; i < steps.length; i++) {
    const n = i + 1;
    const s = steps[i] as { target?: unknown; shape?: unknown; title?: unknown; body?: unknown } | null;
    if (!s || typeof s !== 'object') return { error: `step_${n}` };
    if (typeof s.target !== 'string' || !(allowed as readonly string[]).includes(s.target)) return { error: `step_${n}_target` };
    const target = s.target as SpotlightTargetId;
    if (s.shape != null && !(typeof s.shape === 'string' && (SHAPES as readonly string[]).includes(s.shape))) {
      return { error: `step_${n}_shape` };
    }
    const title = copy(s.title, SPOTLIGHT_TITLE_MAX);
    if (!title) return { error: `step_${n}_title` };
    const body = copy(s.body, SPOTLIGHT_BODY_MAX);
    if (!body) return { error: `step_${n}_body` };
    out.push({ target, shape: (s.shape as SpotlightShape | undefined) ?? DEFAULT_SHAPE[target] ?? 'card', title, body });
  }
  const tourId: ServerTourId = `server:${row.id}`;
  return {
    guide: { requestId: row.id, kind: 'custom', tourId, screen: screen as GuideScreen, tour: { id: tourId, kind: 'intro', steps: out } },
  };
}

/** The custom guide this screen should try now: the oldest not yet ended here. */
export function pendingFor(guides: readonly ServerGuide[], screen: GuideScreen, ended: ReadonlySet<string>): ServerTourId | null {
  for (const g of guides) {
    if (g.kind === 'custom' && g.screen === screen && !ended.has(g.tourId)) return g.tourId;
  }
  return null;
}

/**
 * The screen a guide lives on, from its first step's control; null for a
 * sheet. A control on two screens (the tab bar's Start) reads as the first
 * listed, home: a food-screen guide must not start on it.
 */
export function screenOfTour(tour: SpotlightTour): GuideScreen | null {
  const first = tour.steps[0]?.target;
  if (!first) return null;
  for (const [screen, targets] of Object.entries(SCREEN_TARGETS)) {
    if ((targets as readonly string[]).includes(first)) return screen as GuideScreen;
  }
  return null;
}

/**
 * The server guide holding this normal guide back, or null: a guide we asked
 * for goes first on its own screen (only there; a home guide never holds back
 * the food screen's).
 */
export function blockingGuide(guides: readonly ServerGuide[], ended: ReadonlySet<string>, tour: SpotlightTour): string | null {
  const mine = screenOfTour(tour);
  if (!mine) return null;
  for (const g of guides) {
    if (ended.has(g.tourId) || g.tourId === tour.id) continue;
    const screen = g.kind === 'custom' ? g.screen : screenOfTour(TOURS[g.tourId]);
    if (screen === mine) return g.tourId;
  }
  return null;
}

/**
 * Every pending request for this guide. Two rows can name the same built-in
 * guide; it shows once, so answering it must end them all, or the second
 * would replay on the next open.
 */
export function requestIdsFor(guides: readonly ServerGuide[], tourId: string): string[] {
  return guides.filter((g) => g.tourId === tourId).map((g) => g.requestId);
}
