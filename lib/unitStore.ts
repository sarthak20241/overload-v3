/**
 * Where the unit choices are kept (lib/unitPrefs.ts): on the phone, and in
 * user_profiles.unit_prefs for a signed-in account, so a new phone opens in
 * the same units and Drona answers in them.
 *
 * `pending` = changed here and not on the account yet. While it is set the
 * phone wins; otherwise the account does. `owner` = the account that made the
 * change, so it is never sent to the next account on this phone.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getCalendars, getLocales } from 'expo-localization';
import { loadBasicInfo, loadMeasurements, saveBasicInfo } from './bodyStats';
import { homeCountry, readUnits, unitsBefore, unitsForCountry, type Units } from './unitPrefs';

const KEY = 'overload_units_v1';

export interface SavedUnits { units: Units; pending: boolean; owner?: string | null }

/** The country this phone is in, by its time zone first ("IN"), or null. */
export function phoneCountry(): string | null {
  try {
    return homeCountry({
      timeZone: getCalendars()[0]?.timeZone ?? null,
      region: getLocales()[0]?.regionCode ?? null,
    });
  } catch {
    return null;
  }
}

/** The units this phone's country uses. */
export function countryUnits(): Units {
  return unitsForCountry(phoneCountry());
}

let first: Promise<SavedUnits> | null = null;

/** The saved choices; on the first run, the ones to start from (kept, so a trip abroad changes nothing). */
export async function loadUnits(): Promise<SavedUnits> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    const saved = raw ? JSON.parse(raw) : null;
    const units = readUnits(saved?.units);
    if (units) return { units, pending: saved.pending === true, owner: typeof saved.owner === 'string' ? saved.owner : null };
  } catch { /* unreadable: start again below */ }
  first ??= (async () => {
    const info = await loadBasicInfo();
    // A saved kg/lbs pick means the app was in use here before this existed.
    const units = info.weightUnit
      ? unitsBefore({ weightUnit: info.weightUnit, tape: (await loadMeasurements()).unit })
      : countryUnits();
    await saveUnits(units, { pending: false });
    return { units, pending: false };
  })().finally(() => { first = null; });
  return first;
}

export async function saveUnits(units: Units, opts: { pending: boolean; owner?: string }): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify({ units, pending: opts.pending, owner: opts.owner }));
    // lib/bodyLogSync.ts and the paywall read the body unit from here.
    await saveBasicInfo({ weightUnit: units.body });
  } catch { /* the choice still holds until the app closes */ }
}
