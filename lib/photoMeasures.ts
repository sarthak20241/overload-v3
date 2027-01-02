/**
 * Tape measurements with a progress photo.
 *
 * They are not kept with the photo. They go into the person's one measurement
 * log (lib/bodyLog measurementLog, the same as Analytics) on the photo's day, so
 * nothing is typed twice. Between two photos the screen shows what changed.
 *
 * All values here are cm. Pure; tested in photoMeasures.test.ts.
 */
import { CM_PER_IN, fromCm, toCm, type LengthUnit, type MeasurementDayOut, type MeasurementKey, type MeasurementLog, type SiteValues } from './bodyLog.ts';
import { tr } from './i18n.ts';

/** What the photo sheet asks for, the most used first. Analytics has the rest. */
export const PHOTO_SITES: readonly { key: MeasurementKey; label: string }[] = [
  { key: 'waist', label: tr('Waist') },
  { key: 'chest', label: tr('Chest') },
  { key: 'hips', label: tr('Hips') },
  { key: 'shoulders', label: tr('Shoulders') },
  { key: 'bicepL', label: tr('Left arm') },
  { key: 'bicepR', label: tr('Right arm') },
  { key: 'thighL', label: tr('Left thigh') },
  { key: 'thighR', label: tr('Right thigh') },
];

/** A box the person changed, in the unit it was typed in. */
export type TapeTyped = Partial<Record<MeasurementKey, { text: string; unit: LengthUnit }>>;
/** What to save: cm, or null for a box that was emptied. */
export type TapeEdit = Partial<Record<MeasurementKey, number | null>>;

const num = (text: string) => { const n = Number(text.trim().replace(',', '.')); return Number.isFinite(n) ? n : 0; };

export const dayTape = (log: MeasurementDayOut[], day: string): SiteValues => {
  const d = log.find((x) => x.id === day);
  const out: SiteValues = {};
  if (d) for (const k of Object.keys(d) as (keyof MeasurementDayOut)[]) if (k !== 'id' && k !== 'date' && d[k] != null) out[k] = d[k];
  return out;
};

/** The text of a box: what was typed, else that day's logged value. */
export function boxText(typed: TapeTyped, logged: SiteValues, key: MeasurementKey, unit: LengthUnit): string {
  const t = typed[key];
  if (t) {
    if (t.unit === unit) return t.text;
    const n = num(t.text);
    return n > 0 ? String(fromCm(t.unit === 'in' ? n * CM_PER_IN : n, unit)) : t.text;
  }
  const cm = logged[key];
  return cm == null ? '' : String(fromCm(cm, unit));
}

/** What the typed boxes mean. `bad`: a number no tape would show. */
export function readTape(typed: TapeTyped): { edit: TapeEdit; bad: boolean } {
  const edit: TapeEdit = {};
  let bad = false;
  for (const [key, t] of Object.entries(typed) as [MeasurementKey, { text: string; unit: LengthUnit }][]) {
    if (t.text.trim() === '') { edit[key] = null; continue; }
    const cm = toCm(num(t.text), t.unit);
    if (cm === null) bad = true; else edit[key] = cm;
  }
  return { edit, bad };
}

/** Writes the edit into the log (one made in cm). Null when nothing changed. */
export async function saveTape(log: Pick<MeasurementLog, 'save' | 'remove'>, now: SiteValues, day: string, edit: TapeEdit): Promise<MeasurementDayOut[] | null> {
  const set: SiteValues = {};
  const gone: MeasurementKey[] = [];
  for (const [key, cm] of Object.entries(edit) as [MeasurementKey, number | null][]) {
    if (cm !== null) set[key] = cm; else if (now[key] != null) gone.push(key);
  }
  if (gone.length === 0) return log.save(day, set);
  // The log only adds to a day, so an emptied box is: clear the day, write the rest.
  const rest = { ...now, ...set };
  for (const key of gone) delete rest[key];
  const cleared = await log.remove(day);
  return (await log.save(day, rest)) ?? cleared;
}

const at = (day: string) => Date.parse(`${day}T00:00:00Z`) / 86_400_000;
export const TAPE_NEAR_DAYS = 14;

/** What changed between two photos: per site, the log nearest to each photo's day, two weeks at most. */
export function tapeChanges(log: MeasurementDayOut[], before: string, after: string): { key: MeasurementKey; label: string; from: number; to: number }[] {
  const near = (key: MeasurementKey, day: string) => {
    let best: { day: string; cm: number; gap: number } | null = null;
    for (const d of log) {
      const cm = d[key];
      const gap = Math.abs(at(d.id) - at(day));
      if (cm != null && gap <= TAPE_NEAR_DAYS && (!best || gap < best.gap)) best = { day: d.id, cm, gap };
    }
    return best;
  };
  return PHOTO_SITES.flatMap(({ key, label }) => {
    const a = near(key, before);
    const b = near(key, after);
    return a && b && a.day < b.day ? [{ key, label, from: a.cm, to: b.cm }] : [];
  });
}
