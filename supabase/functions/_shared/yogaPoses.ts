/**
 * The yoga poses the app has a clip and how-to steps for. One list for three
 * readers: the app's 5 minute flows (lib/warmup.ts), Drona's exercise search,
 * and the catalog rows (migrations 20261221120000 and 20261222120000; a test keeps them in step).
 * Pure: no imports.
 */
export const YOGA_POSES = [
  'Mountain Pose', 'Cat-Cow', 'Thread the Needle', 'Downward-Facing Dog', 'Low Lunge', 'Cobra Pose',
  'Standing Forward Fold', "Child's Pose", 'Warrior II', 'Triangle Pose', 'Chair Pose', 'Seated Twist',
  'Puppy Pose', 'Camel Pose', 'Boat Pose', 'Seated Forward Fold', 'Supine Twist',
  'Warrior I', 'Tree Pose', 'Pigeon Pose', 'Butterfly Pose', 'Wide-Leg Seated Fold', 'Knee to Chest', 'Upward-Facing Dog',
] as const;

/** Held on one side, then on the other. */
export const TWO_SIDED_POSES: readonly (typeof YOGA_POSES)[number][] = [
  'Thread the Needle', 'Low Lunge', 'Warrior II', 'Triangle Pose', 'Seated Twist', 'Supine Twist',
  'Warrior I', 'Tree Pose', 'Pigeon Pose', 'Wide-Leg Seated Fold', 'Knee to Chest',
];

const POSES = new Set<string>(YOGA_POSES.map((p) => p.toLowerCase()));

/** Is this exercise yoga? A pose from the list, or a name that says so. */
export const isYoga = (name: string | null | undefined): boolean =>
  !!name && (POSES.has(name.trim().toLowerCase()) || /\byoga\b/i.test(name));

/** A catalog search for yoga. Most pose names do not hold the word, so a name match alone finds one row. */
export const isYogaSearch = (query: string): boolean => /\byog(?:a|i)\b/i.test(query);

/** The same search as a PostgREST `or` filter: the poses, and every name with "yoga" in it. */
export const YOGA_SEARCH_FILTER =
  `name.ilike.*yoga*,name.in.(${YOGA_POSES.map((p) => `"${p}"`).join(',')})`;

/** Goes back with the search result, so every way to build a workout gets it. */
export const YOGA_SEARCH_NOTE =
  'For a yoga session, list the poses one by one: each has a clip and steps in the app. "Yoga Flow" is one timer with no poses, ' +
  'for logging a class or when they ask for a single block. Each pose is timed: 30 to 60 seconds a set, longer for slow or deep yoga, ' +
  'rest 15 seconds, 1 or 2 sets. These are held on each side, so give them 2 sets and the note "One side each set": ' +
  `${TWO_SIDED_POSES.join(', ')}. Pick 8 to 14 poses that fit what they ask and the time they have, and raise the sets or seconds ` +
  'to fill a longer session. Order them as one practice: warm up the spine, standing poses, floor poses, then end on a calm one ' +
  "(Child's Pose or Supine Twist).";
