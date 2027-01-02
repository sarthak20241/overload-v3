/**
 * Edit a food line before or after it is logged.
 *
 * The parser is good but not psychic: it may read "a samosa" as the 100 g
 * regular when you ate the 65 g medium, or land on a near-miss food. Rather
 * than force a discard-and-retype, this sheet fixes the line in place.
 *
 * Two modes, decided by whether the line resolved to a real food row:
 *   - CATALOG line (food_id set): pick from that food's REAL servings and the
 *     macros recompute from its per-100 basis — the same math the parser used,
 *     so a corrected line stays as trustworthy as a parsed one.
 *   - ESTIMATE/web line (food_id null): no serving list exists, so the user
 *     edits the serving and macros directly.
 * The portion is two boxes, AMOUNT and UNIT ("150 g", "2 roti"), the same two
 * the line stores. It was three (size, unit, quantity: 100 g x 1.5), and
 * before that "Quantity" beside "Amount"; both left the user doing sums.
 * The name is editable too: a rename is a label fix, so it keeps the numbers
 * and does not mark the line 'manual' on its own.
 * Macro fields are always editable; touching one stops the auto-derive so the
 * user's numbers are never silently overwritten, and marks the line 'manual'
 * (migration 0084) so the card stops calling it "Drona's estimate".
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { keyboardCover } from '@/hooks/keyboardCover';
import {
  View, Text, Pressable, TextInput, ScrollView, Modal, StyleSheet,
  Keyboard, Platform, useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '@/components/ui/Icon';
import { useTheme } from '@/hooks/useTheme';
import { useUnits } from '@/hooks/useBasicInfo';
import { UnitSwitch } from '@/components/ui/UnitSwitch';
import { Spacing, Radius, FontSize, FontWeight, LetterSpacing } from '@/constants/theme';
import { loadFoodForEdit, macroKcal, type ParsedMealItem, type Per100Macros } from '@/lib/dietData';
import { haptics } from '@/lib/haptics';
import { useSupabaseClient } from '@/lib/supabase';
import type { FoodServing, MealType } from '@/lib/foods';
import { isMassUnit, isMeasurementUnit, massToGrams } from '@/lib/units';
import { foodAmountIn, gramsText, servingLabelIn, type FoodUnit } from '@/lib/unitPrefs';
import { fromPortion, toPortion, sizeForUnitChange, scaleServingNutrition } from '@/lib/servingSize';
import { numbersTyped } from '@/lib/loggedEntryEdit';
import { tr } from '@/lib/i18n';

const MEAL_OPTIONS: { value: MealType; label: string }[] = [
  { value: 'breakfast', label: tr('Breakfast') },
  { value: 'lunch', label: tr('Lunch') },
  { value: 'dinner', label: tr('Dinner') },
  { value: 'snack', label: tr('Snacks') },
];

interface Props {
  item: ParsedMealItem | null;   // null = closed
  onCancel: () => void;
  onSave: (patch: ParsedMealItem) => void;
  busy?: boolean;
  error?: string | null;
  onDelete?: () => void;
  /** Saved entries scale their logged snapshot, including manual corrections. */
  preserveSnapshot?: boolean;
}

const r0 = (n: number) => Math.round(n);
const r1 = (n: number) => Math.round(n * 10) / 10;
const numOr = (s: string, fallback: number) => {
  const n = parseFloat(String(s).replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};
// Three decimals: a gram amount in kg or lb (130 g = 0.065 kg) must survive.
const fmt = (n: number) => String(Math.round(n * 1000) / 1000);

/** Grams a unit converts to on its own. Only mass, ml/l and fl oz: a cup of rice is
 *  not 237 g, so every other unit scales from the line's own grams instead. */
function gramsOf(total: number, unit: string): number | null {
  const u = unit.trim().toLowerCase();
  if (isMassUnit(u)) return massToGrams(total, u);
  if (u === 'ml') return total;
  if (u === 'l') return total * 1000;
  if (u === 'fl oz') return total * 29.5735;
  return null;
}

/** The two boxes in the person's food unit: 150 g -> 5.3 oz. A named portion
 *  ("2 slice") reads the same in both. */
function portionIn(amount: number, unit: string, food: FoodUnit): { amount: number; unit: string } {
  const a = foodAmountIn(amount, unit, food);
  return { amount: a.quantity, unit: a.label };
}

/** What the numbers are scaled FROM: the line as it opened, or as a serving
 *  chip or a unit change last left it. Scaling from here, not from the screen,
 *  means clearing a box mid-edit and retyping it never drifts the macros. */
interface Base { total: number; grams: number; kcal: number; protein: number; carb: number; fat: number }

export function ParsedItemEditor({ item, onCancel, onSave, busy = false, error, onDelete, preserveSnapshot = false }: Props) {
  const { C } = useTheme();
  const { food: foodUnit } = useUnits();
  const foodUnitRef = useRef(foodUnit);
  const s = makeStyles(C);
  const supabase = useSupabaseClient();

  const [name, setName] = useState('');
  const [servings, setServings] = useState<FoodServing[]>([]);
  const [per100, setPer100] = useState<Per100Macros | null>(null);
  const [unit, setUnit] = useState('');
  const committedUnit = useRef('');
  // What the two boxes say for the line as stored, in the person's unit. A 150 g
  // line opens as 5.3 oz; saved untouched it must stay 150 g, not 5.3 oz.
  const untouched = useRef({ amount: '', unit: '' });
  const derivedFromCatalog = useRef(false);
  const [amount, setAmount] = useState('1');
  const [grams, setGrams] = useState(0);
  const base = useRef<Base>({ total: 1, grams: 0, kcal: 0, protein: 0, carb: 0, fat: 0 });
  const [kcal, setKcal] = useState('0');
  const [protein, setProtein] = useState('0');
  const [carb, setCarb] = useState('0');
  const [fat, setFat] = useState('0');
  // Once the user types in a macro field we stop auto-deriving macros.
  const [macrosTouched, setMacrosTouched] = useState(false);
  // Which diary section this one line goes to. A full-day message ("eggs for
  // breakfast, dal at lunch") is the only time it differs line to line, and
  // this is where a single line gets re-homed without moving its group.
  const [section, setSection] = useState<MealType>('snack');

  // The sheet lifts itself above the keyboard, as EntryEditSheet does. Without
  // it the number pad covered every field under the meal chips, so the user
  // typed a quantity they could not see.
  const [kbHeight, setKbHeight] = useState(0);
  const { height: winH } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  useEffect(() => {
    if (!item) { setKbHeight(0); return; }
    const showEvt = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvt = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvt, (e) => setKbHeight(keyboardCover(e)));
    const hideSub = Keyboard.addListener(hideEvt, () => setKbHeight(0));
    return () => { showSub.remove(); hideSub.remove(); };
  }, [item]);

  // Seed from the item each time the sheet opens, then load the food's real
  // servings + per-100 basis (only for catalog-backed lines).
  useEffect(() => {
    if (!item) return;
    setName(item.food_name);
    const was = toPortion(item.quantity, item.serving_label, isMeasurementUnit);
    const p = portionIn(was.amount, was.unit, foodUnitRef.current);
    setAmount(fmt(p.amount));
    setUnit(p.unit);
    committedUnit.current = p.unit;
    untouched.current = { amount: fmt(p.amount), unit: p.unit };
    setGrams(item.grams);
    base.current = {
      total: p.amount, grams: item.grams,
      kcal: item.kcal, protein: item.protein_g, carb: item.carb_g, fat: item.fat_g,
    };
    setKcal(String(r0(item.kcal)));
    setProtein(String(r1(item.protein_g)));
    setCarb(String(r1(item.carb_g)));
    setFat(String(r1(item.fat_g)));
    setMacrosTouched(false);
    derivedFromCatalog.current = false;
    setSection(item.meal_type);
    setServings([]);
    setPer100(null);
    let alive = true;
    void loadFoodForEdit(supabase, item.food_id).then((res) => {
      if (!alive || !res) return;
      setServings(res.servings);
      setPer100(res.per100);
    });
    return () => { alive = false; };
  }, [item, supabase]);

  // The g / oz switch was tapped with the sheet open: the same food, read in
  // the other unit. Nothing about the amount eaten moves.
  useEffect(() => {
    if (foodUnitRef.current === foodUnit) return;
    foodUnitRef.current = foodUnit;
    if (!item) return;
    const now = numOr(amount, 0);
    const typed = unit.trim();
    const asOpened = amount === untouched.current.amount && typed === untouched.current.unit;
    // From the stored line or the real grams, not from the rounded box: 100 g
    // reads 3.5 oz, and 3.5 oz worked back would read 99 g.
    const was = toPortion(item.quantity, item.serving_label, isMeasurementUnit);
    const p = asOpened ? portionIn(was.amount, was.unit, foodUnit)
      : isMassUnit(typed.toLowerCase()) && now > 0 && grams > 0
        ? (foodUnit === 'g' ? { amount: r0(grams), unit: 'g' } : portionIn(grams, 'g', 'oz'))
      : portionIn(now, typed, foodUnit);
    if (p.unit === typed) return;
    const k = now > 0 ? p.amount / now : 1;
    base.current = { ...base.current, total: base.current.total * k };
    setAmount(fmt(p.amount));
    setUnit(p.unit);
    committedUnit.current = p.unit;
    if (asOpened) untouched.current = { amount: fmt(p.amount), unit: p.unit };
  }, [foodUnit, item, amount, unit, grams]);

  const amountNum = useMemo(() => numOr(amount, 0), [amount]);

  // The same advisory cross-check as Quick Add. A label may differ from 4/4/9;
  // the user's calories remain authoritative, even when the numbers disagree.
  const anyMacro = [protein, carb, fat].some((v) => v.trim().length > 0);
  const fromMacros = macroKcal({
    protein: numOr(protein, 0), carb: numOr(carb, 0), fat: numOr(fat, 0),
  });
  const kcalNum = numOr(kcal, 0);
  const mismatch = anyMacro && kcalNum > 0
    && Math.abs(fromMacros - kcalNum) > Math.max(50, kcalNum * 0.2);

  function deriveMacros(g: number, basis: Per100Macros | null) {
    if (!basis) return;
    derivedFromCatalog.current = true;
    const f = g / 100;
    setKcal(String(r0(basis.kcal * f)));
    setProtein(String(r1(basis.protein_g * f)));
    setCarb(String(r1(basis.carb_g * f)));
    setFat(String(r1(basis.fat_g * f)));
  }

  /** The amount moved: grams and (unless the user owns them) macros follow.
   *  Before this, estimate lines had no serving rows to recompute from, and
   *  "1 samosa" edited to 3 saved as 3 carrying one samosa's macros. */
  function recompute(nextAmount: string, u = unit) {
    const total = numOr(nextAmount, 0);
    if (!(total > 0)) return;              // a box mid-edit; wait for a number
    const b = base.current;
    const g = gramsOf(total, u) ?? (b.total > 0 ? b.grams * (total / b.total) : b.grams);
    setGrams(g);
    if (macrosTouched) return;
    if (!preserveSnapshot && per100 && g > 0) { deriveMacros(g, per100); return; }
    const ratio = b.grams > 0 && g > 0 ? g / b.grams : (b.total > 0 ? total / b.total : 1);
    setKcal(String(r0(b.kcal * ratio)));
    setProtein(String(r1(b.protein * ratio)));
    setCarb(String(r1(b.carb * ratio)));
    setFat(String(r1(b.fat * ratio)));
  }

  function onAmountChange(next: string) { setAmount(next); recompute(next); }

  /** Convert only the completed label. Transient text ("glass" -> "g" -> "")
   * must not change the amount while the user is deleting or typing.
   * 150 g moved to kg reads 0.15 kg; moved to "slice" it reads 1 slice. */
  function commitUnit(next = unit): number {
    const nextAmount = sizeForUnitChange(amountNum, 1, grams,
      committedUnit.current, next, u => gramsOf(1, u));
    if (next !== committedUnit.current) {
      committedUnit.current = next;
      if (nextAmount !== amountNum) setAmount(fmt(nextAmount));
      if (nextAmount > 0) {
        const b = base.current;
        const nutrition = macrosTouched
          ? { kcal: numOr(kcal, 0), protein: numOr(protein, 0), carb: numOr(carb, 0), fat: numOr(fat, 0) }
          : scaleServingNutrition(b, b.grams > 0 ? grams / b.grams : (b.total > 0 ? amountNum / b.total : 1));
        base.current = { total: nextAmount, grams, ...nutrition };
      }
    }
    return nextAmount;
  }

  const servingPortion = (sv: FoodServing) => {
    const p = toPortion(1, sv.label, isMeasurementUnit);
    return portionIn(p.amount, p.unit, foodUnit);
  };

  /** Pick a catalog serving: one of it, at its real grams. */
  function applyServing(sv: FoodServing) {
    const p = servingPortion(sv);
    setAmount(fmt(p.amount));
    setUnit(p.unit);
    committedUnit.current = p.unit;
    const g = sv.grams;
    const b = base.current;
    const ratio = b.grams > 0 ? g / b.grams : 1;
    let next = {
      kcal: numOr(kcal, 0), protein: numOr(protein, 0), carb: numOr(carb, 0), fat: numOr(fat, 0),
    };
    if (!macrosTouched) {
      if (preserveSnapshot) {
        next = scaleServingNutrition(b, ratio);
      } else if (per100) {
        derivedFromCatalog.current = true;
        next = scaleServingNutrition({ kcal: per100.kcal, protein: per100.protein_g,
          carb: per100.carb_g, fat: per100.fat_g }, g / 100);
      }
      setKcal(String(r0(next.kcal))); setProtein(String(r1(next.protein)));
      setCarb(String(r1(next.carb))); setFat(String(r1(next.fat)));
    }
    setGrams(g);
    base.current = { total: p.amount, grams: g, ...next };
  }

  const servingOn = (sv: FoodServing) => {
    const p = servingPortion(sv);
    return p.amount === amountNum && p.unit.toLowerCase() === unit.trim().toLowerCase();
  };

  // "About 40 g" under "2 slice". Mass and ml/l already say their grams.
  const aboutLine = useMemo(() => {
    const u = unit.trim();
    if (!(amountNum > 0) || !u || gramsOf(1, u) !== null || !(grams > 0)) return '';
    return tr('About {grams}', { grams: gramsText(grams, foodUnit) });
  }, [amountNum, unit, grams, foodUnit]);

  const touch = (setter: (v: string) => void) => (v: string) => {
    setMacrosTouched(true);
    setter(v);
  };

  // An empty or zero box has no amount to save. Save used to fall back to 1
  // and keep the grams of the last real number, so the two disagreed.
  const canSave = !busy && name.trim().length > 0 && amountNum > 0 && unit.trim().length > 0;

  const close = () => { if (!busy) { Keyboard.dismiss(); onCancel(); } };

  function save() {
    if (!item || !canSave) return;
    const finalAmount = commitUnit();
    const asOpened = fmt(finalAmount) === untouched.current.amount && unit.trim() === untouched.current.unit;
    const stored = asOpened
      ? { quantity: item.quantity, serving_label: item.serving_label }
      : fromPortion({ amount: finalAmount, unit: unit.trim() || 'serving' }, item, isMeasurementUnit);
    const changed =
      macrosTouched ||
      stored.serving_label !== item.serving_label ||
      stored.quantity !== item.quantity ||
      Math.abs(grams - item.grams) > 0.5;
    const b = base.current;
    const ratio = b.grams > 0 && grams > 0 ? grams / b.grams
      : (b.total > 0 ? finalAmount / b.total : 1);
    const scaled = derivedFromCatalog.current && !preserveSnapshot && per100 && grams > 0
      ? scaleServingNutrition({ kcal: per100.kcal, protein: per100.protein_g,
        carb: per100.carb_g, fat: per100.fat_g }, grams / 100)
      : scaleServingNutrition(b, ratio);
    // Typed numbers are the user's own (step 4), by the same rule as the edit
    // sheet and the database: touching a box and leaving the numbers as they
    // were, or changing only the amount, keeps where they came from.
    const typed = macrosTouched && numbersTyped(
      { grams_logged: item.grams > 0 ? item.grams : null, kcal: item.kcal, protein_g: item.protein_g, carb_g: item.carb_g, fat_g: item.fat_g },
      { grams, kcal: numOr(kcal, 0), protein_g: numOr(protein, 0), carb_g: numOr(carb, 0), fat_g: numOr(fat, 0) },
    );
    onSave({
      ...item,
      food_name: name.trim(),
      meal_type: section,
      quantity: stored.quantity,
      serving_label: stored.serving_label,
      grams: changed ? grams : item.grams,
      kcal: !changed ? item.kcal : macrosTouched ? numOr(kcal, 0) : scaled.kcal,
      protein_g: !changed ? item.protein_g : macrosTouched ? numOr(protein, 0) : scaled.protein,
      carb_g: !changed ? item.carb_g : macrosTouched ? numOr(carb, 0) : scaled.carb,
      fat_g: !changed ? item.fat_g : macrosTouched ? numOr(fat, 0) : scaled.fat,
      // Fiber has no box, so it moves with the weight like everything else did.
      // Kept as it was, 3 roti cut to 1 still carried three rotis of fiber.
      // Only a weight change moves it: a calories-only edit keeps it unrounded.
      fiber_g: !changed || item.fiber_g == null || grams === item.grams || !(grams > 0 && item.grams > 0)
        ? item.fiber_g
        : Math.round(item.fiber_g * (grams / item.grams) * 10) / 10,
      // A corrected line carries the user's numbers, not the parser's.
      source: changed ? 'manual' : item.source,
      origin: typed ? 'user_typed' : item.origin,
      copied_from: typed ? undefined : item.copied_from,
      confidence: changed ? 'high' : item.confidence,
      assumption: changed ? null : item.assumption,
      // And it stops being ours to vouch for. `verified` is a claim that two
      // INDEPENDENT sources agreed on this line's numbers; the moment the user
      // edits them it is a claim about numbers nobody checked. It rode through
      // on the spread above while source, confidence and assumption were all
      // being reset around it - the same stale-field shape that put a Breakfast
      // line into Snacks on the correction path.
      //
      // Cleared on any `changed`, including a pure rescale where the per-100
      // basis really is still the verified one. That slightly under-claims, and
      // it is the right direction: this file already calls a rescale 'manual',
      // so a line marked as the user's own must not also carry our badge.
      verified: changed ? false : item.verified,
    });
  }

  return (
    <Modal visible={!!item} transparent animationType="slide" onRequestClose={close}>
      <Pressable style={s.backdrop} onPress={close} accessibilityLabel={tr('Close editor')} />
      <View
        style={[
          s.sheet,
          kbHeight > 0 && {
            marginBottom: kbHeight, paddingBottom: Spacing.md,
            maxHeight: winH - kbHeight - insets.top - Spacing.md,
          },
        ]}
      >
        <ScrollView pointerEvents={busy ? 'none' : 'auto'} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <View style={s.nameRow}>
            <TextInput
              value={name} onChangeText={setName} placeholder={tr('Food name')}
              // 80 is what the double check sends of a name, so a longer one
              // would be cut there anyway.
              maxLength={80} autoCorrect={false} returnKeyType="done"
              style={s.nameInput} placeholderTextColor={C.textDim}
              accessibilityLabel={tr('Food name')}
            />
            <Icon name="edit-2" size={13} color={C.textMuted} />
          </View>

          <Text style={s.eyebrow}>{tr('Meal')}</Text>
          <View style={s.chipWrap}>
            {MEAL_OPTIONS.map((o) => {
              const on = o.value === section;
              return (
                <Pressable
                  key={o.value}
                  onPress={() => setSection(o.value)}
                  hitSlop={4}
                  style={[s.chip, on ? s.chipOn : s.chipOff]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={tr('Log to {label}', { label: o.label })}
                >
                  <Text style={[s.chipTxt, { color: on ? C.background : C.textSecondary }]}>
                    {o.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {servings.length > 0 && (
            <>
              <Text style={s.eyebrow}>{tr('Pick a serving')}</Text>
              <View style={s.chipWrap}>
                {servings.map((sv) => {
                  const on = servingOn(sv);
                  return (
                    <Pressable
                      key={sv.label}
                      onPress={() => applyServing(sv)}
                      hitSlop={4}
                      style={[s.chip, on ? s.chipOn : s.chipOff]}
                      accessibilityLabel={tr('Serving {label}, {grams}', { label: servingLabelIn(sv.label, foodUnit), grams: gramsText(sv.grams, foodUnit) })}
                    >
                      <Text style={[s.chipTxt, { color: on ? C.background : C.textSecondary }]}>
                        {servingLabelIn(sv.label, foodUnit)}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </>
          )}

          {/* Two boxes, the two the line stores: [amount] [unit], "150 g". */}
          <View style={s.row}>
            <View style={s.amountCol}>
              <Text style={s.eyebrow}>{tr('Amount')}</Text>
              <TextInput
                value={amount} onChangeText={onAmountChange} keyboardType="decimal-pad"
                style={s.input} placeholderTextColor={C.textDim} accessibilityLabel={tr('Amount')}
              />
            </View>
            <View style={s.unitCol}>
              <View style={s.unitHead}>
                <Text style={s.eyebrow}>{tr('Unit')}</Text>
                <UnitSwitch kind="food" surface="food_editor" plain style={s.unitSwitch} textStyle={s.unitSwitchTxt} />
              </View>
              <TextInput
                value={unit} onChangeText={setUnit} onBlur={() => { commitUnit(); }} placeholder={tr('{foodUnit}, slice', { foodUnit })}
                autoCapitalize="none" autoCorrect={false}
                style={s.input} placeholderTextColor={C.textDim} accessibilityLabel={tr('Unit')}
              />
            </View>
          </View>
          {!!aboutLine && <Text style={s.totalTxt} numberOfLines={1}>{aboutLine}</Text>}

          <Text style={[s.eyebrow, { marginTop: Spacing.sm }]}>
            {!preserveSnapshot && !macrosTouched && per100 ? tr('Macros, auto from serving') : tr('Macros')}
          </Text>
          <View style={s.row}>
            <View style={s.field}>
              <Text style={s.macroLbl}>{tr('Calories')}</Text>
              <TextInput value={kcal} onChangeText={touch(setKcal)} keyboardType="decimal-pad" style={s.input} accessibilityLabel={tr('Calories')} />
            </View>
            <View style={s.field}>
              <Text style={[s.macroLbl, { color: C.macro.protein }]}>{tr('Protein g')}</Text>
              <TextInput value={protein} onChangeText={touch(setProtein)} keyboardType="decimal-pad" style={s.input} accessibilityLabel={tr('Protein grams')} />
            </View>
          </View>
          <View style={s.row}>
            <View style={s.field}>
              <Text style={[s.macroLbl, { color: C.macro.carbs }]}>{tr('Carbs g')}</Text>
              <TextInput value={carb} onChangeText={touch(setCarb)} keyboardType="decimal-pad" style={s.input} accessibilityLabel={tr('Carb grams')} />
            </View>
            <View style={s.field}>
              <Text style={[s.macroLbl, { color: C.macro.fat }]}>{tr('Fat g')}</Text>
              <TextInput value={fat} onChangeText={touch(setFat)} keyboardType="decimal-pad" style={s.input} accessibilityLabel={tr('Fat grams')} />
            </View>
          </View>

        </ScrollView>

        {anyMacro && (
          <View style={s.macroSumRow}>
            <Text selectable accessibilityLiveRegion="polite" style={s.macroSum}>
              {(mismatch
                ? tr('Those macros come to {fromMacros} cal — you entered {kcal}. Yours is what gets logged.', { fromMacros: r1(fromMacros), kcal: r0(kcalNum) })
                : tr('Those macros come to {fromMacros} cal.', { fromMacros: r1(fromMacros) }))}
            </Text>
            {kcalNum <= 0 && fromMacros > 0 && (
              <Pressable
                onPress={() => { setMacrosTouched(true); setKcal(String(r0(fromMacros))); haptics.tick(); }}
                disabled={busy} hitSlop={10} accessibilityRole="button" accessibilityLabel={tr('Use calories from macros')}
              >
                <Text style={s.macroSumUse}>{tr('Use it')}</Text>
              </Pressable>
            )}
          </View>
        )}

        {error ? <Text accessibilityRole="alert" style={[s.macroSum, { flex: undefined, color: C.dangerText, marginTop: Spacing.sm }]}>{error}</Text> : null}
        <View style={s.actions}>
          {onDelete && <Pressable onPress={onDelete} disabled={busy} hitSlop={8} style={{ marginRight: 'auto' }} accessibilityRole="button" accessibilityLabel={tr('Delete food')}>
            <Text style={[s.cancelTxt, { color: C.dangerText }]}>{tr('Delete')}</Text>
          </Pressable>}
          <Pressable onPress={close} style={s.cancel} hitSlop={8}>
            <Text style={s.cancelTxt}>{tr('Cancel')}</Text>
          </Pressable>
          <Pressable
            onPress={save} disabled={!canSave} hitSlop={8}
            style={[s.saveBtn, !canSave && { opacity: 0.4 }]}
            accessibilityRole="button" accessibilityState={{ disabled: !canSave }}
          >
            <Text style={s.saveTxt}>{busy ? tr('Saving…') : tr('Save')}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

function makeStyles(C: ReturnType<typeof useTheme>['C']) {
  return StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)' },
    sheet: {
      backgroundColor: C.card, borderTopLeftRadius: Radius.lg, borderTopRightRadius: Radius.lg,
      borderTopWidth: 1, borderColor: C.borderSubtle,
      padding: Spacing.lg, paddingBottom: Spacing.xl, maxHeight: '80%',
    },
    nameRow: {
      flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, marginBottom: Spacing.md,
      borderBottomWidth: 1, borderColor: C.borderSubtle,
    },
    nameInput: {
      flex: 1, paddingVertical: 6, paddingHorizontal: 0,
      fontSize: FontSize.lg, fontWeight: FontWeight.semibold, color: C.foreground,
    },
    eyebrow: {
      fontSize: 10, color: C.textMuted, fontWeight: FontWeight.medium,
      letterSpacing: LetterSpacing.eyebrow, textTransform: 'uppercase', marginBottom: 6,
    },
    chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: Spacing.md },
    chip: { paddingHorizontal: Spacing.md, paddingVertical: 7, borderRadius: Radius.md, borderWidth: 1 },
    chipOn: { backgroundColor: C.accentText, borderColor: C.accentText },
    chipOff: { backgroundColor: 'transparent', borderColor: C.border },
    chipTxt: { fontSize: FontSize.sm, fontWeight: FontWeight.medium },
    row: { flexDirection: 'row', gap: Spacing.md },
    field: { flex: 1, marginBottom: Spacing.sm },
    amountCol: { flex: 2, marginBottom: Spacing.sm },
    unitCol: { flex: 3, marginBottom: Spacing.sm },
    unitHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
    unitSwitch: { marginBottom: 4 },
    unitSwitchTxt: { fontSize: FontSize.sm, fontWeight: FontWeight.semibold, color: C.textSecondary },
    totalTxt: {
      fontSize: FontSize.sm, color: C.textSecondary, fontVariant: ['tabular-nums'],
      marginTop: -2, marginBottom: Spacing.sm,
    },
    macroLbl: { fontSize: FontSize.sm, color: C.textSecondary, marginBottom: 6 },
    input: {
      borderWidth: 1, borderColor: C.border, borderRadius: Radius.md,
      paddingHorizontal: Spacing.md, paddingVertical: 9,
      color: C.foreground, fontSize: FontSize.base, fontVariant: ['tabular-nums'],
    },
    macroSumRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, marginTop: Spacing.sm },
    macroSum: { flex: 1, fontSize: FontSize.sm, color: C.textMuted, lineHeight: 18, fontVariant: ['tabular-nums'] },
    macroSumUse: { fontSize: FontSize.sm, fontWeight: FontWeight.bold, color: C.accentText },
    actions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: Spacing.md, marginTop: Spacing.md },
    cancel: { paddingVertical: 8, paddingHorizontal: 12 },
    cancelTxt: { fontSize: FontSize.base, color: C.textSecondary, fontWeight: FontWeight.medium },
    saveBtn: { backgroundColor: C.accentText, borderRadius: Radius.md, paddingVertical: 11, paddingHorizontal: Spacing.xl },
    saveTxt: { fontSize: FontSize.base, color: C.background, fontWeight: FontWeight.semibold },
  });
}
