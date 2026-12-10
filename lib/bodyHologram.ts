// The spinning body on the dashboard's Today hero: which clip to play.
//
// One clip per body (scripts/body-hologram/render-all.sh makes them). The clip
// holds the plain body and a map of each area, so a session lights EVERY area
// it trains: the area with the most exercises at full strength, the others a
// little softer. No exercises, or only groups we do not draw (Neck, Cardio),
// plays the body with nothing lit.

/** The areas we can light, in the order of the clip's map cells (cell 1 to 8). */
export const HOLOGRAM_AREAS = ['chest', 'back', 'shoulders', 'arms', 'core', 'glutes', 'legs', 'calves'] as const;

export type HologramArea = (typeof HOLOGRAM_AREAS)[number];

/** How strong each area glows, 0 (dark) to 1, in HOLOGRAM_AREAS order. */
export type HologramGlow = number[];

/** Nothing lit: the plain body. */
export const NO_GLOW: HologramGlow = HOLOGRAM_AREAS.map(() => 0);

// A trained area never glows weaker than this, so one exercise still shows.
const SOFT = 0.55;

export type HologramBody = 'm' | 'f';

// Order matters: 'Lower Back' must reach "back" before a looser word could.
const AREA_WORDS: Array<[HologramArea, RegExp]> = [
  ['chest', /chest|\bpecs?\b|pectoral/],
  ['back', /\bback\b|\blats?\b|latissimus|\btrap|rhomboid/],
  ['shoulders', /shoulder|delt/],
  ['arms', /bicep|tricep|brachi|forearm|wrist|grip|\barms?\b/],
  ['core', /\bcore\b|\babs\b|abdom|oblique/],
  ['glutes', /glute/],
  ['calves', /cal(f|ves)|gastroc|soleus|tibialis/],
  ['legs', /quad|hamstring|hip flexor|adductor|abductor|\blegs?\b/],
];

/** One `exercises.muscle_group` name -> the body area it lights, or null. */
export function areaOfGroup(group: string | null | undefined): HologramArea | null {
  const g = (group ?? '').trim().toLowerCase();
  if (!g) return null;
  for (const [area, words] of AREA_WORDS) if (words.test(g)) return area;
  return null;
}

/** The glow of each area for a session: the most trained is 1, the others softer. */
export function hologramGlow(groups: Array<string | null | undefined>): HologramGlow {
  const counts = HOLOGRAM_AREAS.map(() => 0);
  for (const g of groups) {
    const area = areaOfGroup(g);
    if (area) counts[HOLOGRAM_AREAS.indexOf(area)] += 1;
  }
  const most = Math.max(...counts);
  if (most === 0) return NO_GLOW;
  return counts.map((n) => (n === 0 ? 0 : SOFT + (1 - SOFT) * (n / most)));
}

/** `user_profiles.gender`: a value that starts with F ('F', 'female') switches the body, the same rule as MuscleThumb. */
export function hologramBody(gender: string | null | undefined): HologramBody {
  return (gender ?? '').trim().toUpperCase().startsWith('F') ? 'f' : 'm';
}
