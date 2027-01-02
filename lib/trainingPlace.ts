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
import { tr } from './i18n.ts';
export type TrainingPlace = 'gym' | 'home' | 'bodyweight';

export const PLACE_OPTIONS: { value: TrainingPlace; icon: 'grid' | 'home' | 'user'; title: string; sub: string }[] = [
  { value: 'gym', icon: 'grid', title: tr('Full gym'), sub: tr('Machines, cables, barbells') },
  { value: 'home', icon: 'home', title: tr('Some weights at home'), sub: tr('Dumbbells or similar') },
  { value: 'bodyweight', icon: 'user', title: tr('No equipment'), sub: tr('Just my body and the floor') },
];

/** The sentence Drona reads. Short: the no-account build keeps 200 characters. */
const PLACE_LINE: Record<TrainingPlace, string> = {
  gym: 'Equipment: full gym.',
  home: 'Equipment: at home, with some weights.',
  bodyweight: 'Equipment: none, bodyweight only.',
};

const LINES = Object.values(PLACE_LINE);

/**
 * The most the kit line plus a full 200 character answer can take. The
 * no-account build cuts its preferences here (sanitizeAnonIntake in
 * supabase/functions/ai-coach/anonOnboarding.ts holds the same number).
 */
export const PREFS_WITH_PLACE_MAX = 240;

/**
 * The preferences text with the kit answer in front. null when there is
 * neither. An old kit line, wherever it sits, is replaced, never doubled.
 */
export function prefsWithPlace(place: TrainingPlace | null | undefined, prefs: string | null | undefined): string | null {
  let text = (prefs ?? '').trim();
  const old = LINES.find((l) => text.includes(l));
  for (const l of LINES) text = text.split(l).join(' ');
  text = text.replace(/\s+/g, ' ').trim();
  const line = place ? PLACE_LINE[place] : (old ?? '');
  const out = [line, text].filter(Boolean).join(' ');
  return out || null;
}

/** The most typed preference text a profile save keeps. */
export const TYPED_PREFS_MAX = 500;

/** A kit answer with an empty box: the save must read the saved notes first. */
export function needsSavedPrefs(place: TrainingPlace | null | undefined, typed: string | null | undefined): boolean {
  return !!place && !(typed ?? '').trim();
}

/**
 * What a profile save writes. Typed words replace the saved ones. A kit answer
 * with an empty box changes only the kit line and keeps the saved notes. null
 * (write nothing) when neither was answered.
 *
 * saved: null = the read worked and nothing was saved. undefined = the read
 * failed, so the saved notes are unknown: write nothing, never replace them
 * with the kit line alone.
 */
export function prefsForSave(
  place: TrainingPlace | null | undefined,
  typed: string | null | undefined,
  saved: string | null | undefined,
): string | null {
  // Typed words keep the 500 character cut the save always had, so a long
  // paste is shortened, not thrown away with the kit line.
  const words = (typed ?? '').trim();
  if (words) return prefsWithPlace(place, words.slice(0, TYPED_PREFS_MAX));
  if (!place || saved === undefined) return null;
  return prefsWithPlace(place, saved);
}

/**
 * The most the training_preferences column holds (the length check in
 * migration 0097). A save never cuts saved notes to fit the kit line: when the
 * two together do not fit, nothing is written.
 */
export const PREFS_SAVE_MAX = 1000;

/**
 * The training_preferences value a profile save writes, or null to leave the
 * column alone. Reads the saved notes only when it must (a kit answer with an
 * empty box). A read that errors or throws writes nothing.
 */
export async function prefsColumnForSave(
  place: TrainingPlace | null | undefined,
  typed: string | null | undefined,
  readSaved: () => PromiseLike<{ data: { training_preferences?: string | null } | null; error: unknown }>,
): Promise<string | null> {
  let saved: string | null | undefined = null;
  if (needsSavedPrefs(place, typed)) {
    saved = undefined;
    try {
      const { data, error } = await readSaved();
      if (!error) saved = data?.training_preferences ?? null;
    } catch {
      /* unknown: write nothing */
    }
  }
  const out = prefsForSave(place, typed, saved);
  return out && out.length <= PREFS_SAVE_MAX ? out : null;
}
