/**
 * The units a person reads, for Drona (user_profiles.unit_prefs, migration
 * 20261213120000). Every number in user_context and in the tools is metric, so
 * without this Drona tells someone in Texas to bench "83.9 kg", and reads
 * their "185" as kilograms.
 *
 * unitsForContext() is what goes in user_context.units: null for a person on
 * plain metric, so nothing changes for them. The rule travels with the units
 * and names only the units that differ, so the shared prompt stays as it is.
 *
 * The app's side is lib/unitPrefs.ts. Keep the stored words the same in both.
 */

const WORDS: Record<string, Record<string, string>> = {
  lift: { kg: "kg", lbs: "lbs" },
  body: { kg: "kg", lbs: "lbs" },
  length: { cm: "cm", ft: "feet and inches" },
  distance: { km: "km", mi: "miles" },
  food: { g: "g", oz: "oz" },
};
const METRIC: Record<string, string> = { lift: "kg", body: "kg", length: "cm", distance: "km", food: "g" };
const SAYS: Record<string, string> = {
  length: "1 in = 2.54 cm",
  distance: "1 mile = 1.609 km",
  food: "1 oz = 28.35 g",
};

export interface ContextUnits {
  lifted_weights: string;
  body_weight: string;
  height_and_tape: string;
  distance: string;
  food_amounts: string;
  rule: string;
}

/** What to put in user_context.units, or null when there is nothing to say. */
export function unitsForContext(raw: unknown): ContextUnits | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const pick = (k: string): string => {
    const v = o[k];
    return typeof v === "string" && Object.hasOwn(WORDS[k], v) ? v : METRIC[k];
  };
  const units = Object.fromEntries(Object.keys(WORDS).map((k) => [k, pick(k)]));
  const differs = Object.keys(WORDS).filter((k) => units[k] !== METRIC[k]);
  if (differs.length === 0) return null;

  const pounds = units.lift === "lbs" || units.body === "lbs";
  const factors = [
    ...(pounds ? ["1 kg = 2.205 lbs"] : []),
    ...differs.filter((k) => Object.hasOwn(SAYS, k)).map((k) => SAYS[k]),
  ];
  return {
    lifted_weights: WORDS.lift[units.lift],
    body_weight: WORDS.body[units.body],
    height_and_tape: WORDS.length[units.length],
    distance: WORDS.distance[units.distance],
    food_amounts: WORDS.food[units.food],
    rule: [
      `This person reads and types in these units. The numbers in this data and in the tools are metric: convert them (${factors.join(", ")}) and say only the converted number.`,
      "A bare number from them is in these units.",
      ...(units.lift === "lbs"
        ? ["A weight you tell them to lift is a round number of lbs they can load (steps of 5, or 2.5 for small lifts)."]
        : []),
      "Tool arguments keep the unit their schema names, so convert back before a call. Macros stay in grams.",
    ].join(" "),
  };
}
