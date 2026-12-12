/**
 * The example data behind the faded charts a new user sees on Analytics.
 *
 * Shapes only: nothing here is the user's, so the screen draws it faded, with
 * an "Example" tag and with no numbers beside a line (components/ui/SampleChart).
 * Pure, so `deno test --allow-all lib/sampleCharts.test.ts` covers it.
 */

/** Where a read stands: an example may show only once we KNOW nothing is logged. */
export type ReadState = 'reading' | 'done' | 'failed';

/**
 * What a section shows. `example` needs a finished read that found nothing: a
 * user with history must never see an example in its place while the read runs
 * or after it failed (offline on a new phone).
 */
export function sectionView(count: number, read: ReadState): 'data' | 'example' | 'wait' | 'failed' {
  if (count > 0) return 'data';
  if (read === 'done') return 'example';
  return read === 'failed' ? 'failed' : 'wait';
}

export const SAMPLE_VOLUME = [3200, 4100, 3900, 5200, 5600, 6400];
export const SAMPLE_DURATION = [42, 18, 50, 24, 56, 30, 60];
export const SAMPLE_LIFT = [40, 42.5, 42.5, 45, 47.5, 47.5, 50, 52.5];
export const SAMPLE_BODY_FAT = [24, 23.6, 23.7, 23.1, 22.6, 22.7, 22];
export const SAMPLE_MEASURE = [96, 96.4, 96.3, 97, 97.6, 97.5, 98.2];

const WEIGHT_DROP = [0, -0.3, -0.2, -0.7, -1.1, -1, -1.5, -1.9];

/** Goes the way the user's goal goes; with no goal it goes down. */
export function sampleWeight(dir: 'lose' | 'gain' | 'hold' | null): number[] {
  if (dir === 'gain') return WEIGHT_DROP.map((v) => -v);
  if (dir === 'hold') return [0, 0.2, -0.1, 0.1, -0.2, 0.1, 0, 0.1];
  return WEIGHT_DROP;
}

/** Sets per muscle group for the body picture. Names are the catalog's own groups. */
export const SAMPLE_MUSCLES: Record<string, number> = {
  Chest: 16, Back: 14, Quads: 15, Shoulders: 9, Hamstrings: 8, Glutes: 8, Biceps: 6, Triceps: 6, Core: 4, Calves: 3,
};

export const SAMPLE_RECORDS: { name: string; label: string }[] = [
  { name: 'Barbell Squat', label: '80kg' },
  { name: 'Barbell Bench Press', label: '60kg' },
  { name: 'Lat Pulldown', label: '50kg' },
];

// Shares of the day's goal: most days in range, two under, one over.
const CALORIE_SHARES = [0.97, 1.04, 0.82, 1.01, 0.95, 1.18, 1.0, 0.93, 1.06, 0.78, 0.99, 1.03, 0.96, 1.02];

/** Two weeks of days ending `today`, each a share of that day's goal (2,000 when there is none). */
export function sampleCalorieDays(
  today: Date,
  goalFor: (dayIso: string) => number,
): { days: { dayIso: string; kcal: number }[]; goal: (dayIso: string) => number } {
  const goal = (iso: string) => {
    const g = goalFor(iso);
    return Number.isFinite(g) && g > 0 ? g : 2000;
  };
  const n = CALORIE_SHARES.length;
  const days = CALORIE_SHARES.map((share, i) => {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (n - 1 - i));
    const dayIso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return { dayIso, kcal: Math.round(goal(dayIso) * share) };
  });
  return { days, goal };
}
