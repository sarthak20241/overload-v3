/**
 * Which form clip an exercise shows, and from where. Pure: no React, no
 * network, no assets, so the rules are tested on their own
 * (lib/exerciseClips.test.ts).
 *
 * Two homes for a clip:
 * - Bundled in the app at 400 px (assets/exercise-clips/<exercise id>.mp4).
 *   Plays at once and offline. Every clip that exists at build time is here.
 *   The warm-up's moves (lib/warmup.ts) are here at 720 px: their timer fills the screen.
 * - Cloudflare R2, behind CLIP_BASE_URL: `400/<id>.mp4` and `720/<id>.mp4`,
 *   plus `manifest.json` = { v: 1, clips: { <id>: <revision> },
 *   info: { <id>: [<catalog name>, 'w' | 'd'] } }. R2 holds the
 *   sharp 720 px copy of every clip and any clip added after the build. The
 *   revision goes in the URL (?r=), and the Worker stores each revision under
 *   its own key, so a re-cut clip never comes from an old cache.
 *
 * Order: the big view (hd) wants R2's 720 px first and keeps the bundled clip
 * behind it for offline; a list wants the bundled clip, and only falls back to
 * R2's 400 px for a clip the build does not have.
 */

export type ClipManifest = {
  /** exercise id -> revision (whole number, starts at 1, bumped on a re-cut) */
  clips: Record<string, number>;
  /**
   * id -> [catalog name, 'w' white stage | 'd' dark stage], for clips the build
   * does not have: rows find them by name and draw the right background.
   */
  info: Record<string, [string, 'w' | 'd']>;
  /** ms epoch when this copy was fetched */
  fetchedAt: number;
};

export type ClipSource =
  | { kind: 'bundled'; asset: number }
  | { kind: 'remote'; uri: string };

export const MANIFEST_MAX_AGE_MS = 12 * 60 * 60 * 1000;

export function clipUrl(base: string, id: string, size: 400 | 720, rev: number): string {
  return `${base.replace(/\/+$/, '')}/${size}/${encodeURIComponent(id)}.mp4?r=${rev}`;
}

export function clipSources(
  id: string,
  opts: {
    bundled: (id: string) => number | null;
    manifest: ClipManifest | null;
    base: string;
    hd: boolean;
  },
): ClipSource[] {
  const out: ClipSource[] = [];
  const local = opts.bundled(id);
  const rev = opts.base && opts.manifest ? opts.manifest.clips[id] : undefined;
  if (rev && opts.hd) out.push({ kind: 'remote', uri: clipUrl(opts.base, id, 720, rev) });
  if (local != null) out.push({ kind: 'bundled', asset: local });
  else if (rev && !opts.hd) out.push({ kind: 'remote', uri: clipUrl(opts.base, id, 400, rev) });
  return out;
}

/** Accepts the fetched JSON (object or string); null when it is not a manifest. */
export function parseClipManifest(raw: unknown, now: number): ClipManifest | null {
  let v: unknown = raw;
  if (typeof v === 'string') {
    try { v = JSON.parse(v); } catch { return null; }
  }
  const clips = (v as { clips?: unknown } | null)?.clips;
  if (!clips || typeof clips !== 'object' || Array.isArray(clips)) return null;
  const keep: Record<string, number> = {};
  for (const [id, rev] of Object.entries(clips as Record<string, unknown>)) {
    if (typeof rev === 'number' && Number.isInteger(rev) && rev > 0) keep[id] = rev;
  }
  const info: Record<string, [string, 'w' | 'd']> = {};
  const rawInfo = (v as { info?: unknown }).info;
  if (rawInfo && typeof rawInfo === 'object' && !Array.isArray(rawInfo)) {
    for (const [id, entry] of Object.entries(rawInfo as Record<string, unknown>)) {
      if (!(id in keep) || !Array.isArray(entry)) continue;
      const [name, stage] = entry as unknown[];
      if (typeof name === 'string' && name.trim() && (stage === 'w' || stage === 'd')) info[id] = [name, stage];
    }
  }
  return { clips: keep, info, fetchedAt: now };
}

export function manifestIsStale(m: ClipManifest | null, now: number): boolean {
  return !m || now - m.fetchedAt >= MANIFEST_MAX_AGE_MS;
}

/**
 * A name as it is compared: lower case, punctuation to spaces, and a plural
 * "s" dropped per word ("Pull-Ups" = "pull up"). A word ending in "ss" keeps
 * its letters ("press"). Both sides of a comparison go through this.
 */
export function normClipName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .map((w) => (w.length > 2 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w))
    .join(' ');
}

/** The whole name with only case and outer spaces ignored. "=" keeps it apart from a normalized name. */
const exactKey = (name: string) => `=${name.trim().toLowerCase()}`;

/**
 * id -> catalog name, turned into name -> id: the exact name, and the normalized
 * one. The first id wins a tie. The exact name keeps "Squats - With Bands" and
 * "Squat with Bands" apart, two moves that normalize alike.
 */
export function clipNameIndex(names: Record<string, string>): Map<string, string> {
  const index = new Map<string, string>();
  for (const id of Object.keys(names).sort()) {
    const key = normClipName(names[id]);
    if (!key) continue;
    if (!index.has(key)) index.set(key, id);
    const exact = exactKey(names[id]);
    if (!index.has(exact)) index.set(exact, id);
  }
  return index;
}

/**
 * Catalog name -> what people and Drona also call that same exercise. The
 * catalog says "Bench Press"; a reply says "Barbell Bench Press". Only true
 * synonyms, each checked against its clip: the same equipment and the same
 * movement. A near match (a dumbbell version, another angle) is not one.
 */
export const CLIP_OTHER_NAMES: Record<string, string[]> = {
  'Bench Press': ['Barbell Bench Press', 'Flat Barbell Bench Press', 'Flat Bench Press', 'Bench Press (Barbell)'],
  'Incline Bench Press': ['Incline Barbell Bench Press', 'Barbell Incline Bench Press', 'Incline Bench Press (Barbell)'],
  'Dumbbell Bench Press': ['Flat Dumbbell Bench Press', 'Flat Dumbbell Press', 'Bench Press (Dumbbell)'],
  'Incline Dumbbell Press': ['Incline Dumbbell Bench Press', 'Dumbbell Incline Bench Press', 'Incline Bench Press (Dumbbell)'],
  'Chest Press': ['Machine Chest Press', 'Chest Press Machine', 'Seated Chest Press', 'Seated Machine Chest Press'],
  'Butterfly': ['Pec Deck', 'Pec Deck Fly', 'Machine Fly', 'Machine Chest Fly', 'Butterfly (Pec Deck)', 'Chest Fly (Machine)'],
  'Squat': ['Back Squat', 'Barbell Squat', 'Barbell Back Squat', 'Squat (Barbell)'],
  'Front Barbell Squat': ['Front Squat', 'Barbell Front Squat'],
  'Goblet Squat': ['Dumbbell Goblet Squat'],
  'Deadlift': ['Barbell Deadlift', 'Conventional Deadlift', 'Deadlift (Barbell)'],
  'Romanian Deadlift': ['Barbell Romanian Deadlift', 'RDL', 'Romanian Deadlift (Barbell)'],
  'Hip Thrust': ['Barbell Hip Thrust', 'Hip Thrust (Barbell)'],
  'Overhead Press': ['Barbell Overhead Press', 'Standing Barbell Overhead Press'],
  'Standing Military Press': ['Military Press', 'Barbell Military Press'],
  'Lateral Raise': ['Dumbbell Lateral Raise', 'Lateral Raise (Dumbbell)'],
  'Rear Delt Fly': ['Dumbbell Rear Delt Fly', 'Bent-Over Rear Delt Fly', 'Rear Delt Reverse Fly (Dumbbell)'],
  'Reverse Machine Flyes': ['Reverse Pec Deck', 'Machine Rear Delt Fly', 'Reverse Pec Deck Fly', 'Rear Delt Reverse Fly (Machine)', 'Rear Delt Machine', 'Rear Delt Fly Machine'],
  'Face Pull': ['Cable Face Pull', 'Rope Face Pull'],
  'Bent Over Barbell Row': ['Barbell Bent-Over Row', 'Bent-Over Row', 'Bent Over Row (Barbell)'],
  'One-Arm Dumbbell Row': ['Single-Arm Dumbbell Row'],
  'Dumbbell Incline Row': ['Chest-Supported Dumbbell Row', 'Incline Dumbbell Row', 'Chest Supported Incline Row (Dumbbell)'],
  'Hammer Curl': ['Dumbbell Hammer Curl', 'Hammer Curl (Dumbbell)'],
  'Triceps Pushdown - Rope Attachment': ['Rope Pushdown', 'Rope Triceps Pushdown', 'Triceps Rope Pushdown', 'Cable Rope Pushdown', 'Triceps Rope Push Down'],
  'Cable Rope Overhead Triceps Extension': ['Overhead Cable Triceps Extension', 'Cable Overhead Triceps Extension', 'Rope Overhead Triceps Extension', 'Overhead Triceps Extension (Cable)'],
  'Hyperextensions (Back Extensions)': ['Back Extension', 'Back Extension (Hyperextension)'],
  'Ab Roller': ['Ab Wheel Rollout', 'Ab Wheel', 'Ab Rollout'],
  'Standing Cable Wood Chop': ['Cable Twist (Up to down)', 'Cable Woodchop', 'Cable Wood Chop', 'Cable Woodchopper'],
  'Thigh Abductor': ['Hip Abduction Machine', 'Machine Hip Abduction'],
  'Thigh Adductor': ['Hip Adduction Machine', 'Machine Hip Adduction'],
  'Cat-Cow Stretch': ['Cat-Cow'],
  'Single Leg Romanian Deadlift': ['Single-Leg RDL', 'Dumbbell Single-Leg Romanian Deadlift', 'Single-Leg Dumbbell RDL'],
  'Chest Supported Lateral Raise': ['Dumbell Lateral Raises on Incline', 'Incline Dumbbell Lateral Raise', 'Chest-Supported Dumbbell Lateral Raise'],
  'Neutral Grip Pull-up': ['Hammer Grip Pull-Up'],
  'Hip Flexor Stretch': ['Kneeling Hip Flexor Stretch', 'Half-Kneeling Hip Flexor Stretch'],
  'Bayesian Curl': ['Bayesian Cable Curl', 'Cable Bayesian Curl', 'Behind the Back Curl (Cable)', 'Behind-the-Back Cable Curl'],
  'Dumbbell Romanian Deadlift': ['Romanian Deadlift (Dumbbell)', 'Dumbbell RDL', 'RDL (Dumbbell)'],
  'Chest Supported Row': ['Chest Supported Machine Row', 'Chest-Supported T-Bar Row'],
  'Cable Hip Abduction': ['Cable Glute Abduction', 'Standing Cable Hip Abduction', 'Hip Abduction (Cable)'],
  'Heel Taps': ['Alternate Heel Touchers', 'Heel Touches', 'Lying Heel Taps'],
  'Back Extension (Machine)': ['Seated Back Extension'],
  'Dead Hang': ['Bar Hang'],
  'Wall Slide': ['Scapular Wall Slide'],
  'Bulgarian Split Squat (Dumbbell)': ['Dumbbell Bulgarian Split Squat'],
  'Kneeling Push Up': ['Knee Push Up'],
  'Leg Press Horizontal (Machine)': ['Horizontal Leg Press'],
  'Cable Triceps Kickback': ['Triceps Kickback (Cable)'],
  'Weighted Hyperextension': ['Back Extension (Weighted Hyperextension)', 'Hyperextension Weighted', 'Weighted Back Extension'],
  'Wide Grip Seated Row': ['Seated Cable Row - Bar Wide Grip', 'Wide Grip Seated Cable Row'],
  'Single Leg Press': ['Single Leg Leg Press'],
  'Pull Up (Assisted)': ['Assisted Pull Up (Machine)', 'Machine Assisted Pull Up'],
  'Bodyweight Split Squat': ['Split Squat (Bodyweight)'],
  'Weighted Dips': ['Dips (Weighted)', 'Chest Dip (Weighted)', 'Triceps Dip (Weighted)'],
  'Single Leg Hip Thrust (Dumbbell)': ['Dumbbell Single Leg Hip Thrust'],
  'Weighted Hanging Leg Raise': ['Hanging Leg Raise (Weighted)'],
  'Smith Single-Leg Split Squat': ['Bulgarian Split Squat (Smith Machine)'],
  'Smith Machine Overhead Shoulder Press': ['Smith Machine Shoulder Press', 'Shoulder Press (Smith Machine)'],
  'Standing Cable Lift': ['Cable Twist (Down to up)'],
  'Side Bridge': ['Side Plank'],
  'Hyperextension': ['Hyper Extension'],
  'Upright Cable Row': ['Upright Row (Cable)'],
  'Preacher Curl (Barbell)': ['Barbell Preacher Curl'],
  'Seated Knee Raise': ['Seated Knee Tuck'],
  'Nordic Curl': ['Nordic Hamstring Curl'],
  'Seal Row': ['Dumbbell Seal Row', 'Seal Row (Dumbbell)'],
  'Wide Pull Up': ['Wide-Grip Pull-Up', 'Pull Up (Wide Grip)'],
  'One Arm Cable Lateral Raise': ['Single Arm Lateral Raise (Cable)', 'Single-Arm Cable Lateral Raise'],
  'Dragon Flag': ['Dragon Fly'],
  'Two-Arm Dumbbell Preacher Curl': ['Preacher Curl (Dumbbell)', 'Dumbbell Preacher Curl'],
  'Seated Palm-Up Barbell Wrist Curl': ['Seated Palms Up Wrist Curl'],
  'Seated Dumbbell Palms-Down Wrist Curl': ['Reverse Wrist Curl (Dumbbell)'],
  'Knee/Hip Raise On Parallel Bars': ['Knee Raise Parallel Bars'],
  'Landmine Press': ['Landmine Shoulder Press', 'Standing Landmine Press'],
  'Hip Thrust (Smith Machine)': ['Smith Machine Hip Thrust'],
  'Smith Machine Lunge': ['Lunge (Smith Machine)'],
  'Spider Curl (Dumbbell)': ['Dumbbell Spider Curl'],
  'Reverse Lunge': ['Bodyweight Reverse Lunge', 'Reverse Lunge (Bodyweight)'],
  'Hip Thrust (Machine)': ['Machine Hip Thrust'],
  'Russian Twist (Weighted)': ['Weighted Russian Twist'],
  'Shrug (Smith Machine)': ['Smith Machine Shrug'],
  'Sumo Squat (Dumbbell)': ['Dumbbell Sumo Squat'],
  'Toes to Bar': ['Hanging Toes to Bar'],
  'Z Press': ['Barbell Z Press'],
  'Weighted Push-Up': ['Push-Up (Weighted)', 'Weighted Pushup'],
  'Kettlebell Swing': ['Two-Arm Kettlebell Swing', 'Two-Hand Kettlebell Swing', 'Russian Kettlebell Swing'],
  'Dumbbell Thruster': ['Thruster (Dumbbell)'],
  'Barbell Floor Press': ['Floor Press', 'Floor Press (Barbell)'],
  'Kettlebell Deadlift': ['Deadlift (Kettlebell)'],
  'Clamshell': ['Clam Shell', 'Side-Lying Clamshell'],
  'Landmine Squat': ['Landmine Goblet Squat'],
  'Lateral Band Walk': ['Banded Lateral Walk', 'Band Lateral Walk', 'Resistance Band Lateral Walk'],
  'Dumbbell Front Squat': ['Front Squat (Dumbbell)'],
  'Tibialis Raise': ['Wall Tibialis Raise', 'Tib Raise'],
  'Archer Push-Up': ['Archer Pushup'],
  'Medicine Ball Thruster': ['Medicine Ball Squat Press', 'Med Ball Thruster'],
  'Single-Leg Calf Raise': ['Bodyweight Single-Leg Calf Raise', 'One-Leg Calf Raise'],
  'Copenhagen Plank': ['Copenhagen Side Plank', 'Copenhagen Adduction'],
  'V-Up': ['Jackknife V-Up', 'Vup'],
  'Donkey Kick': ['Glute Donkey Kick', 'Quadruped Donkey Kick'],
  'Pendlay Row': ['Barbell Pendlay Row', 'Pendlay Row (Barbell)'],
  'Diamond Push-Up': ['Diamond Pushup', 'Triangle Push-Up'],
  'Renegade Row': ['Dumbbell Renegade Row', 'Plank Row', 'Dumbbell Plank Row'],
  'Jefferson Curl': ['Dumbbell Jefferson Curl', 'Weighted Jefferson Curl'],
  'Waiter Curl': ["Waiter's Curl", 'Dumbbell Waiter Curl'],
  'Step-Down': ['Forward Step-Down', 'Box Step-Down', 'Heel Tap Step-Down'],
  'Suitcase Deadlift': ['Kettlebell Suitcase Deadlift'],
  'Hollow Hold': ['Hollow Body Hold', 'Hollow Body'],
  'Shrimp Squat': ['Bodyweight Shrimp Squat'],
  'Squeeze Press': ['Dumbbell Squeeze Press', 'Hex Press', 'Dumbbell Hex Press'],
  'Reverse Nordic Curl': ['Reverse Nordic'],
  'Pistol Squat': ['Bodyweight Pistol Squat', 'One-Leg Squat'],
  'Heel-Elevated Goblet Squat': ['Cyclist Squat', 'Goblet Cyclist Squat'],
  'Wall Sit': ['Wall Squat Hold', 'Wall Squat Isometric'],
  'Cable Front Raise': ['Front Raise (Cable)', 'Cable Bar Front Raise'],
  'Lateral Step-Up': ['Side Step-Up'],
  'Single-Leg Hip Thrust': ['Bodyweight Single-Leg Hip Thrust', 'One-Leg Hip Thrust'],
  'Straight-Arm Dumbbell Pullover': ['Dumbbell Pullover', 'Pullover (Dumbbell)'],
  'Box Jump (Multiple Response)': ['Box Jump'],
  'Freehand Jump Squat': ['Jump Squat', 'Bodyweight Jump Squat'],
  'One-Arm Kettlebell Row': ['Kettlebell Row'],
  'One-Arm Kettlebell Clean': ['Kettlebell Clean'],
  'Front Plate Raise': ['Plate Front Raise'],
  'Smith Machine Bent Over Row': ['Smith Machine Row'],
  'Palms-Up Dumbbell Wrist Curl Over A Bench': ['Wrist Curl', 'Dumbbell Wrist Curl'],
  'Palms-Down Dumbbell Wrist Curl Over A Bench': ['Reverse Wrist Curl', 'Dumbbell Reverse Wrist Curl'],
  'Seated Row (Machine)': ['Machine Row', 'Machine Seated Row'],
  'Decline Sit-Up': ['Decline Bench Sit-Up'],
  'B-Stance Romanian Deadlift': ['B-Stance RDL', 'Kickstand RDL', 'Kickstand Romanian Deadlift', 'B-Stance Deadlift'],
  'Belt Squat': ['Belt Squat (Machine)'],
  'Push-Up Wide': ['Wide Push-Up', 'Wide-Grip Push-Up'],
  'Floor Y Raise': ['Prone Y Raise'],
  'Bent Over Two-Arm Long Bar Row': ['Landmine Row'],
  'One-Arm Long Bar Row': ['Single-Arm Landmine Row', 'One-Arm Landmine Row'],
  'Alternating Kettlebell Row': ['Gorilla Row', 'Kettlebell Gorilla Row'],
  'Leverage Iso Row': ['Iso-Lateral Row (Machine)', 'Iso-Lateral Row'],
  'One-Arm Kettlebell Swings': ['Single-Arm Kettlebell Swing'],
  'Body Tricep Press': ['Bodyweight Triceps Extension'],
  'Power Snatch': ['Barbell Power Snatch'],
  'Kettlebell Windmill': ['Windmill (Kettlebell)'],
  'Two-Arm Kettlebell Row': ['Kettlebell Bent Over Row', 'Double Kettlebell Row'],
  'Cocoons': ['Cocoon Crunch'],
  'Hyperextensions With No Hyperextension Bench': ['Bench Back Extension'],
  'Deficit Deadlift': ['Barbell Deficit Deadlift'],
  'Dumbbell One-Arm Shoulder Press': ['Single-Arm Dumbbell Shoulder Press', 'One-Arm Dumbbell Shoulder Press'],
  'Alternating Renegade Row': ['Kettlebell Renegade Row'],
  'Pallof Press With Rotation': ['Pallof Press with Twist'],
  'Floor Glute-Ham Raise': ['Partner Glute-Ham Raise'],
  'Standing Towel Triceps Extension': ['Towel Triceps Extension'],
  'Monster Walk': ['Banded Monster Walk'],
  'Cable Russian Twists': ['Stability Ball Cable Russian Twist'],
  'Isometric Chest Squeezes': ['Standing Palm Press'],
  'Barbell Shrug Behind The Back': ['Behind The Back Barbell Shrug'],
  'Standing Palms-In Dumbbell Press': ['Neutral Grip Dumbbell Shoulder Press'],
  'Mixed Grip Chin': ['Mixed Grip Chin-Up'],
  'Seated Palms-Down Barbell Wrist Curl': ['Seated Barbell Reverse Wrist Curl'],
  'Weighted Jump Squat': ['Barbell Jump Squat'],
  'Clean Pull': ['Barbell Clean Pull'],
  'Romanian Deadlift from Deficit': ['Deficit Romanian Deadlift'],
  'Barbell Side Split Squat': ['Side Split Squat'],
  'Upright Row - With Bands': ['Band Upright Row', 'Resistance Band Upright Row'],
  'Push Press - Behind the Neck': ['Behind the Neck Push Press'],
  'Snatch Pull': ['Barbell Snatch Pull'],
  'Clean Deadlift': ['Barbell Clean Deadlift'],
  'Kneeling Squat': ['Barbell Kneeling Squat'],
  'Alternating Kettlebell Press': ['Kettlebell Alternating Press'],
  'Frankenstein Squat': ['Zombie Squat', 'Zombie Front Squat'],
  'Power Snatch from Blocks': ['Block Power Snatch'],
  'One Arm Floor Press': ['One Arm Barbell Floor Press'],
  'Single Dumbbell Raise': ['Two Hand Dumbbell Front Raise'],
  'Jerk Dip Squat': ['Jerk Dip'],
  'Reverse Triceps Bench Press': ['Reverse Grip Bench Press', 'Reverse Grip Triceps Bench Press'],
  'Seated Barbell Twist': ['Barbell Seated Twist'],
  'Elevated Back Lunge': ['Deficit Reverse Lunge', 'Barbell Deficit Reverse Lunge'],
  'Double Kettlebell Jerk': ['Kettlebell Double Jerk'],
  'Standing Palm-In One-Arm Dumbbell Press': ['Standing Neutral Grip One Arm Dumbbell Press'],
  'Snatch Deadlift': ['Snatch Grip Deadlift', 'Barbell Snatch Grip Deadlift'],
  'Standing Bradford Press': ['Bradford Press', 'Barbell Bradford Press'],
  'Side Laterals to Front Raise': ['Front Raise to Lateral Raise'],
  'Middle Back Shrug': ['Incline Dumbbell Middle Back Shrug'],
  'Two-Arm Kettlebell Jerk': ['Double Kettlebell Push Jerk'],
  'Lying One-Arm Lateral Raise': ['Prone One Arm Lateral Raise'],
  'Weighted Ball Side Bend': ['Weighted Stability Ball Side Bend', 'Weighted Swiss Ball Side Bend'],
  'Bent Over One-Arm Long Bar Row': ['Bent Over One Arm Landmine Row'],
  'Oblique Crunches': ['Feet Up Oblique Crunch'],
  'Double Kettlebell Windmill': ['Two Kettlebell Windmill'],
  'Kneeling Cable Triceps Extension': ['Kneeling Cable Overhead Triceps Extension'],
  'Weighted Ball Hyperextension': ['Weighted Stability Ball Back Extension'],
  'One-Arm Kettlebell Military Press To The Side': ['One Arm Kettlebell Side Press'],
  'Low Pulley Row To Neck': ['Seated Low Cable Row to Neck'],
  'Bent Over Low-Pulley Side Lateral': ['Bent Over Low Cable Lateral Raise'],
  'Standing Inner-Biceps Curl': ['Dumbbell Inner Biceps Curl'],
  'Close-Grip Standing Barbell Curl': ['Close Grip Barbell Curl'],
  'One-Arm Overhead Kettlebell Squats': ['One Arm Kettlebell Overhead Squat'],
  'Smith Machine One-Arm Upright Row': ['One Arm Smith Machine Upright Row'],
  'One-Arm Kettlebell Para Press': ['Kettlebell Para Press'],
  'Oblique Crunches - On The Floor': ['Side Lying Oblique Crunch'],
  'Standing One-Arm Dumbbell Curl Over Incline Bench': ['One Arm Dumbbell Curl Over Incline Bench'],
  'Leverage Decline Chest Press': ['Plate Loaded Decline Chest Press'],
  'Lying Machine Squat': ['Lying Squat Machine'],
  'One-Arm Side Deadlift': ['Barbell Suitcase Deadlift'],
  'See-Saw Press (Alternating Side Press)': ['See Saw Press'],
  'Straight Raises on Incline Bench': ['Prone Incline Barbell Front Raise'],
  'Kettlebell Seesaw Press': ['Double Kettlebell Seesaw Press'],
  'Side Jackknife': ['Lying Side Jackknife'],
  'Wide-Grip Decline Barbell Pullover': ['Decline Barbell Pullover'],
  'Palms-Up Barbell Wrist Curl Over A Bench': ['Barbell Wrist Curl Over Bench'],
  'Snatch Shrug': ['Snatch Grip Shrug'],
  'One-Arm Kettlebell Jerk': ['Single Arm Kettlebell Jerk'],
  'Clean Shrug': ['Clean Grip Shrug'],
  'Seated Close-Grip Concentration Barbell Curl': ['Barbell Concentration Curl'],
  'Lying High Bench Barbell Curl': ['Prone High Bench Barbell Curl'],
  'Seated One-Arm Dumbbell Palms-Up Wrist Curl': ['One Arm Dumbbell Wrist Curl'],
  'Barbell Incline Shoulder Raise': ['Incline Barbell Shoulder Raise'],
  'Calf-Machine Shoulder Shrug': ['Calf Machine Shrug'],
  'Dumbbell Incline Shoulder Raise': ['Incline Dumbbell Shoulder Raise'],
  'Sled Row': ['Standing Sled Row'],
  'Natural Glute Ham Raise': ['Bodyweight Glute Ham Raise'],
  'Leverage Deadlift': ['Leverage Machine Deadlift'],
  'Smith Incline Shoulder Raise': ['Smith Machine Incline Shoulder Raise'],
  'Rocking Standing Calf Raise': ['Rocking Calf Raise'],
  'Seated Two-Arm Palms-Up Low-Pulley Wrist Curl': ['Seated Low-Pulley Wrist Curl'],
  'Hip Flexion with Band': ['Banded Hip Flexion'],
  'Front Raise And Pullover': ['Barbell Front Raise And Pullover'],
  'Lying Close-Grip Bar Curl On High Pulley': ['Lying High Pulley Curl'],
  'Press Sit-Up': ['Barbell Press Sit-Up'],
  'Good Morning off Pins': ['Pin Good Morning'],
  'Squat with Chains': ['Chain Squat'],
  'Gironda Sternum Chins': ['Sternum Chin-Up'],
  'Floor Press with Chains': ['Chain Floor Press'],
  'Finger Curls': ['Barbell Finger Curl'],
  'Seated Head Harness Neck Resistance': ['Neck Harness Extension'],
  'External Rotation': ['Side-Lying External Rotation'],
  'Axle Deadlift': ['Axle Bar Deadlift'],
  'Side To Side Chins': ['Side To Side Chin-Up'],
  'Close-Grip EZ-Bar Curl with Band': ['EZ-Bar Curl with Band'],
  'Landmine Linear Jammer': ['Landmine Jammer'],
  'Muscle Snatch': ['Barbell Muscle Snatch'],
  'Two-Arm Kettlebell Clean': ['Double Kettlebell Clean'],
  'Rack Pull with Bands': ['Banded Rack Pull'],
  'Sumo Deadlift with Bands': ['Banded Sumo Deadlift'],
  'Bradford/Rocky Presses': ['Seated Bradford Press'],
  'Hang Snatch': ['Barbell Hang Snatch'],
  'Deadlift with Bands': ['Banded Deadlift'],
  'Clean from Blocks': ['Block Clean'],
  'Cuban Press': ['Dumbbell Cuban Press'],
  'Clean': ['Barbell Clean'],
  'Power Jerk': ['Barbell Power Jerk'],
  'Single-Arm Linear Jammer': ['Single-Arm Landmine Jammer'],
  'Squat Jerk': ['Barbell Squat Jerk'],
  'Split Jerk': ['Barbell Split Jerk'],
  'Gorilla Chin/Crunch': ['Gorilla Chin'],
  'Car Drivers': ['Plate Car Drivers'],
  'Snatch Balance': ['Barbell Snatch Balance'],
  'Vertical Swing': ['Dumbbell Vertical Swing'],
  'Split Clean': ['Barbell Split Clean'],
  'Split Snatch': ['Barbell Split Snatch'],
  'Kneeling Jump Squat': ['Barbell Kneeling Jump Squat'],
  'Log Lift': ['Strongman Log Lift'],
  'Standing Long Jump': ['Broad Jump'],
  "Farmer's Walk": ["Farmer's Carry", 'Farmer Carry', 'Farmers Walk'],
  // The names Strong and Hevy write, which come in with an import: "Lateral Raise (Dumbbell)".
  'Lat Pulldown': ['Lat Pulldown (Cable)'],
  'Close-Grip Front Lat Pulldown': ['Close Grip Lat Pulldown'],
  'Hanging Raises': ['Hanging Knee Raise'],
  'Crunches': ['Crunch'],
  'Triceps Pushdown': ['Triceps Pressdown'],
  'Elliptical': ['Elliptical Trainer'],
  'V-Bar Pulldown': ['Lat Pulldown - Close Grip (Cable)'],
  'Underhand Cable Pulldowns': ['Reverse Grip Lat Pulldown (Cable)', 'Reverse Grip Lat Pulldown'],
  'One Arm Lat Pulldown': ['Single Arm Lat Pulldown'],
  'Straight-Arm Pulldown': ['Straight Arm Lat Pulldown (Cable)', 'Straight Arm Lat Pulldown'],
  'Seated Cable Row': ['Seated Cable Row - V Grip (Cable)'],
  'Seated One-arm Cable Pulley Rows': ['Single Arm Cable Row'],
  'Dumbbell Shoulder Press': ['Shoulder Press (Dumbbell)', 'Seated Dumbbell Shoulder Press', 'Seated Overhead Press (Dumbbell)'],
  'Seated Barbell Military Press': ['Seated Overhead Press (Barbell)'],
  'Arnold Dumbbell Press': ['Arnold Press (Dumbbell)'],
  'Front Dumbbell Raise': ['Front Raise (Dumbbell)'],
  'Upright Barbell Row': ['Upright Row (Barbell)'],
  'Cable Crossover': ['Cable Fly Crossovers'],
  'Low Cable Crossover': ['Low Cable Fly Crossovers'],
  'Incline Cable Flye': ['Incline Cable Fly'],
  'Incline Dumbbell Flyes': ['Incline Chest Fly (Dumbbell)'],
  'Smith Machine Incline Bench Press': ['Incline Smith Machine Press'],
  'Dumbbell Curl': ['Bicep Curl (Dumbbell)'],
  'Barbell Curl': ['Bicep Curl (Barbell)'],
  'EZ-Bar Curl': ['EZ Bar Biceps Curl'],
  'Reverse Barbell Curl': ['Reverse Curl (Barbell)', 'Reverse Curl'],
  'Seated Incline Curl (Dumbbell)': ['Incline Dumbbell Curl', 'Seated Incline Bicep Curl'],
  'Cable Hammer Curls - Rope Attachment': ['Hammer Curl (Cable)', 'Rope Hammer Curl'],
  'Standing Palms-Up Barbell Behind The Back Wrist Curl': ['Behind the Back Wrist Curl (Barbell)', 'Behind the Back Bicep Wrist Curl (Barbell)'],
  'Triceps Pushdown - V-Bar Attachment': ['V Bar Pushdown'],
  'Dumbbell One-Arm Triceps Extension': ['Single Arm Tricep Extension (Dumbbell)'],
  'Cable One Arm Tricep Extension': ['Single Arm Triceps Pushdown (Cable)', 'Single Arm Triceps Pushdown'],
  'Skull Crusher': ['Skullcrusher'],
  'Leg Extension': ['Leg Extension (Machine)'],
  'Single-Leg Leg Extension': ['Single Leg Extensions'],
  'Seated Leg Curl': ['Seated Leg Curl (Machine)'],
  'Lying Leg Curls': ['Lying Leg Curl (Machine)'],
  'Leg Press': ['Leg Press (Machine)'],
  'Smith Machine Squat': ['Squat (Smith Machine)'],
  'Dumbbell Lunges': ['Lunge (Dumbbell)'],
  'Smith Machine Calf Raise': ['Standing Calf Raise (Smith)'],
  'Bodyweight Squat': ['Squat (Bodyweight)'],
  'Dumbbell Side Bend': ['Side Bend (Dumbbell)'],
  'Ab Crunch Machine': ['Crunch (Machine)'],
  'Weighted Crunches': ['Weighted Ab Crunch', 'Crunch (Weighted)'],
  'Russian Twist': ['Russian Twist (Bodyweight)'],
  'Dumbbell Shrug': ['Shrug (Dumbbell)'],
  'Cable Lateral Raise': ['Lateral Raise (Cable)'],
  'Machine Lateral Raise': ['Lateral Raise (Machine)', 'Lateral Raise Machine', 'Seated Machine Lateral Raise'],
  'Assisted Dip (Machine)': ['Assisted Dip', 'Machine Assisted Dip', 'Assisted Dip Machine', 'Dip (Assisted)', 'Triceps Dip (Assisted)', 'Chest Dip (Assisted)'],
  'Pendulum Squat': ['Pendulum Squat (Machine)', 'Pendulum Squat Machine'],
  'Smith Machine Romanian Deadlift': ['Romanian Deadlift (Smith Machine)', 'Smith Machine RDL', 'Smith RDL'],
  'Barbell Reverse Lunge': ['Reverse Lunge (Barbell)'],
  'Dumbbell Hip Thrust': ['Hip Thrust (Dumbbell)'],
  'Cable Y Raise': ['Y Raise (Cable)', 'Cable Y-Raise'],
  'Band Row': ['Seated Band Row', 'Resistance Band Row', 'Banded Row', 'Banded Seated Row'],
  'Band Biceps Curl': ['Band Curl', 'Banded Biceps Curl', 'Resistance Band Curl', 'Resistance Band Biceps Curl', 'Bicep Curl (Band)'],
  'Band Lat Pulldown': ['Banded Lat Pulldown', 'Resistance Band Lat Pulldown', 'Lat Pulldown (Band)', 'Kneeling Band Lat Pulldown'],
  'Band Triceps Pushdown': ['Band Pushdown', 'Banded Triceps Pushdown', 'Resistance Band Triceps Pushdown', 'Triceps Pushdown (Band)'],
  'Cossack Squat': ['Bodyweight Cossack Squat'],
  'Wall Ball': ['Wall Ball Shot', 'Medicine Ball Wall Ball'],
  'Deficit Push-Up': ['Deep Push-Up'],
};

const OTHER_NAMES = new Map(
  Object.entries(CLIP_OTHER_NAMES).flatMap(([catalog, others]) =>
    others.map((n) => [normClipName(n), normClipName(catalog)] as const)),
);

/**
 * The clip for an exercise: by catalog id when the caller has one, else by its
 * whole name, else by another name of the same exercise (CLIP_OTHER_NAMES).
 * Never a partial match, so no exercise shows another one's form.
 */
export function findClipId(
  ex: { id?: string | null; name?: string | null },
  has: (id: string) => boolean,
  index: Map<string, string>,
): string | null {
  if (ex.id && has(ex.id)) return ex.id;
  const key = ex.name ? normClipName(ex.name) : '';
  if (!key) return null;
  const exact = index.get(exactKey(ex.name!));
  if (exact) return exact;
  const same = OTHER_NAMES.get(key);
  return index.get(key) ?? (same && index.get(same)) ?? null;
}
