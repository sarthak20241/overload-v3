/**
 * Dumbbells and kettlebells: what a person logs, and how many they hold.
 *
 * The rule everywhere: log the weight of ONE. Curls with 5 kg in each hand are
 * logged as 5 kg. `weightsHeld` says whether the lift uses one or two, so the
 * volume can count both. Pure, shared by the app and the edge functions.
 */
export interface HandExercise {
  name: string;
  category?: string | null;
}

const KETTLEBELL = /kettle ?bell|\bkbs?\b/i;
const DUMBBELL = /dumb-?bell|\bdbs?\b/i;

/** "Dumbell", "dumbble", "dumb-bell": people's own lifts are spelled many ways. */
const spelled = (name: string) => name.replace(/dumb-?b?(ell?|le)/gi, 'dumbbell');

/** The weight held in the hand, or null for a bar, a machine or the body. */
export function handWeight(ex: HandExercise): 'dumbbell' | 'kettlebell' | null {
  if (KETTLEBELL.test(ex.name)) return 'kettlebell';
  if (DUMBBELL.test(spelled(ex.name)) || /goblet/i.test(ex.name)) return 'dumbbell';
  return (ex.category ?? '').trim().toLowerCase() === 'dumbbell' ? 'dumbbell' : null;
}

// The name itself says two.
const TWO = /\b(two|double|2)[- ](dumb-?bells?|kettle ?bells?|dbs?|kbs?|arm)\b|with (dumb-?bells|kettle ?bells)\b/i;
// One weight: one side at a time, or one weight in both hands.
const ONE = /\bunilateral\b|\b(one|single|1)[- ](arm|hand|dumb-?bell|kettle ?bell|db|kb|leg|legged)|goblet|pullover|concentration|side bend|windmill|swing|get-?up|halo|russian twist|\bpass\b|suitcase|waiter|bottoms-?up|^dumb-?bell preacher|sumo|plie|bent press|leg-over|on a dumbbell|off of a|box jump|close-grip|calf raise on|(overhead|standing|seated) (dumbbell )?triceps? (extension|press)/i;
// One leg at a time, a dumbbell in each hand: as its clip and its steps show it.
const ONE_LEG_PAIR = /^single[- ]leg romanian deadlift$/i;
const PAIR_MOVE = /press|fly|flye|curl|raise|lateral|delt|shrug|lunge|split squat|step[- ]?up|squat|deadlift|\brdl\b|clean|thruster|kickback|renegade|scaption|skull|around the world|iron cross|power partial|spell caster|farmer/i;

/** How many of them the person lifts on each rep. Unsure = 1, so volume is never made up. */
export function weightsHeld(ex: HandExercise): 1 | 2 {
  const kind = handWeight(ex);
  if (!kind) return 1;
  const name = spelled(ex.name);
  // "Two-arm overhead extension" is two hands on one dumbbell.
  if (TWO.test(name)) return /\b(two|2)[- ]arm\b.*overhead.*extension/i.test(name) ? 1 : 2;
  if (kind === 'dumbbell' && ONE_LEG_PAIR.test(name.trim())) return 2;
  if (ONE.test(name)) return 1;
  if (kind === 'kettlebell') return /alternating|see-?saw/i.test(name) ? 2 : 1;
  if (/(lying|decline).*triceps? extension|triceps? extension.*pronated|palms facing in/i.test(name)) return 2;
  if (/\brow\b/i.test(name)) return /incline|bent|chest|seal|renegade|upright/i.test(name) ? 2 : 1;
  return PAIR_MOVE.test(name) ? 2 : 1;
}

/** The line under the set table's head, or null when the weight needs no words. */
export function handWeightHint(ex: HandExercise): string | null {
  const kind = handWeight(ex);
  return kind ? `Log the weight of one ${kind}` : null;
}
