/**
 * Muscle groups compared at the parent group, so a day of Lats and a day of
 * Back are the same work. Shared by the TODAY pick (todayPick.ts) and the
 * reading of a person's own pattern (ownPattern.ts, historySplit.ts).
 *
 * Pure: no imports.
 */

// Heads follow lib/exercises MUSCLE_GROUP_REFINEMENTS (Adductors, listed under
// three legs groups, goes to the first). An unknown name is its own group.
const PARENT_OF: Record<string, string> = {};
for (const [parent, heads] of Object.entries({
  chest: ['upper chest', 'mid chest', 'lower chest'],
  back: ['lats', 'upper back', 'lower back', 'traps'],
  shoulders: ['front delts', 'side delts', 'rear delts', 'neck'],
  biceps: ['biceps long head', 'biceps short head', 'brachialis'],
  triceps: ['triceps long head', 'triceps lateral head', 'triceps medial head'],
  forearms: ['wrist flexors', 'wrist extensors', 'brachioradialis', 'grip'],
  core: ['abs', 'lower abs', 'obliques'],
  quads: ['outer quads', 'inner quads', 'hip flexors', 'adductors'],
  glutes: ['glute max', 'glute medius'],
  calves: ['gastrocnemius', 'soleus', 'tibialis'],
})) {
  PARENT_OF[parent] = parent;
  for (const head of heads) PARENT_OF[head] ??= parent;
}

/** The parent group of a muscle, lower case. "Other" and blanks say nothing.
 *  Kept in step with lib/exercises by a test in todayPick.test.ts. */
export function muscleParent(group: string | null | undefined): string | null {
  const g = (group ?? '').trim().toLowerCase();
  if (!g || g === 'other') return null;
  return PARENT_OF[g] ?? g;
}

/**
 * The parent group an exercise trains. Imported and custom exercises arrive
 * with muscle_group "Other", but most of them have the exact muscle in
 * `target_muscle` (exercise_swap_tags), so that is read when the group says
 * nothing. Null when neither does.
 */
export function exerciseMuscle(
  e: { muscle_group?: string | null; target_muscle?: string | null } | null | undefined,
): string | null {
  return muscleParent(e?.muscle_group) ?? muscleParent(e?.target_muscle);
}
