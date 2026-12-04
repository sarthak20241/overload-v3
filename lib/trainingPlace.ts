/**
 * What the user can train with: the "place" step of sign-up
 * (app/onboarding.tsx). Before this step the only signal was the free-text
 * preferences box, where "Home" could mean a full rack or a bare floor, and
 * Drona guessed dumbbells.
 *
 * The answer is not a new column. It is written as the first sentence of the
 * training preferences (user_profiles.training_preferences), which every plan
 * build and every chat already reads. The server holds any equipment named
 * there as a hard limit (EQUIPMENT_RULE in supabase/functions/ai-coach/
 * generatePlan.ts).
 *
 * Same three values as the goal intake's place step (lib/goalIntake.ts).
 * Pure: no React, no storage. Covered by lib/trainingPlace.test.ts.
 */
export type TrainingPlace = 'gym' | 'home' | 'bodyweight';

export const PLACE_OPTIONS: { value: TrainingPlace; icon: 'grid' | 'home' | 'user'; title: string; sub: string }[] = [
  { value: 'gym', icon: 'grid', title: 'Full gym', sub: 'Machines, cables, barbells' },
  { value: 'home', icon: 'home', title: 'Some weights at home', sub: 'Dumbbells or similar' },
  { value: 'bodyweight', icon: 'user', title: 'No equipment', sub: 'Just my body and the floor' },
];

/** The sentence Drona reads. Short: the no-account build keeps 200 characters. */
const PLACE_LINE: Record<TrainingPlace, string> = {
  gym: 'Equipment: full gym.',
  home: 'Equipment: at home, with some weights.',
  bodyweight: 'Equipment: none, bodyweight only.',
};

const LINES = Object.values(PLACE_LINE);

/**
 * The preferences text with the kit answer in front. null when there is
 * neither. An old kit line at the start is replaced, never doubled.
 */
export function prefsWithPlace(place: TrainingPlace | null | undefined, prefs: string | null | undefined): string | null {
  let text = (prefs ?? '').trim();
  const old = LINES.find((l) => text.startsWith(l));
  if (old) text = text.slice(old.length).trim();
  const line = place ? PLACE_LINE[place] : (old ?? '');
  const out = [line, text].filter(Boolean).join(' ');
  return out || null;
}
