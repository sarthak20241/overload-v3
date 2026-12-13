import { createContext, useContext, useState, useCallback, useEffect, useMemo, useRef, ReactNode } from 'react';
import { loadBasicInfo, saveBasicInfo } from '@/lib/bodyStats';
import { loadUnits, saveUnits } from '@/lib/unitStore';
import { METRIC, sameUnits, type UnitKind, type Units, type WeightUnit } from '@/lib/unitPrefs';
import { track } from '@/lib/analytics';

interface BasicInfoContextType {
  /** Kilograms, like user_profiles.goal_weight_kg. Convert with lib/bodyLog fromKg to show it. */
  goalWeight: number | null;
  /** What the person reads and types (lib/unitPrefs.ts). Storage stays metric. */
  units: Units;
  /** `units.body`, the body weight unit. */
  weightUnit: WeightUnit;
  ready: boolean;
  setGoalWeight: (v: number | null) => void;
  /** One choice, changed by the person. `surface` is where they tapped it. */
  setUnit: <K extends UnitKind>(kind: K, value: Units[K], surface: string) => void;
  /** The account's saved choices, from another phone (components/UnitsSync.tsx). */
  adoptUnits: (units: Units) => void;
}

const BasicInfoContext = createContext<BasicInfoContextType>({
  goalWeight: null,
  units: METRIC,
  weightUnit: 'kg',
  ready: false,
  setGoalWeight: () => {},
  setUnit: () => {},
  adoptUnits: () => {},
});

export function BasicInfoProvider({ children }: { children: ReactNode }) {
  const [goalWeight, setGoalWeightState] = useState<number | null>(null);
  const [units, setUnits] = useState<Units>(METRIC);
  const [ready, setReady] = useState(false);
  const unitsRef = useRef(units);
  // A tap that lands before the saved choices were read must not be undone by them.
  const touched = useRef(false);

  const apply = useCallback((next: Units) => {
    unitsRef.current = next;
    setUnits(next);
  }, []);

  useEffect(() => {
    Promise.all([loadBasicInfo(), loadUnits()])
      .then(([info, saved]) => {
        if (typeof info.goalWeight === 'number') setGoalWeightState(info.goalWeight);
        if (!touched.current) apply(saved.units);
      })
      .finally(() => setReady(true));
  }, [apply]);

  const setGoalWeight = useCallback((v: number | null) => {
    setGoalWeightState(v);
    // Persist clears too (v === null) so removing a goal sticks across reloads
    // — load ignores non-number values, so null effectively clears it.
    saveBasicInfo({ goalWeight: v });
  }, []);

  const setUnit = useCallback<BasicInfoContextType['setUnit']>((kind, value, surface) => {
    if (unitsRef.current[kind] === value) return;
    touched.current = true;
    const next = { ...unitsRef.current, [kind]: value };
    apply(next);
    track('units_changed', { kind, unit: value, surface });
    void saveUnits(next, { pending: true });
  }, [apply]);

  const adoptUnits = useCallback((next: Units) => {
    if (!sameUnits(unitsRef.current, next)) apply(next);
    void saveUnits(next, { pending: false });
  }, [apply]);

  const value = useMemo(
    () => ({ goalWeight, units, weightUnit: units.body, ready, setGoalWeight, setUnit, adoptUnits }),
    [goalWeight, units, ready, setGoalWeight, setUnit, adoptUnits],
  );
  return <BasicInfoContext.Provider value={value}>{children}</BasicInfoContext.Provider>;
}

export function useBasicInfo() {
  return useContext(BasicInfoContext);
}

/** The person's units, for a screen that only shows numbers. */
export function useUnits(): Units {
  return useContext(BasicInfoContext).units;
}
