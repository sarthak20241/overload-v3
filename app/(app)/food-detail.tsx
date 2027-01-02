/**
 * Food detail / "Add Food" — full screen (MyFitnessPal model).
 *
 * The considered log path: pick a serving + quantity, see the food's full
 * composition (calorie donut + carb/fat/protein split by calorie share + a real
 * Nutrition Facts panel with fiber / sugar / saturated fat / sodium), retarget the
 * meal, then commit with the one lime action. Everything scales live with the
 * serving × quantity. Reached from food-search; the food is passed as a JSON param
 * so this screen is stateless and deep-linkable. Calm/mature system throughout.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, TextInput, Pressable, ScrollView, StyleSheet, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, type IconName } from '@/components/ui/Icon';
import { router, useLocalSearchParams } from 'expo-router';
import { useFocusEffect } from '@/hooks/useFocusEffect';
import { useTheme } from '@/hooks/useTheme';
import { useUnits } from '@/hooks/useBasicInfo';
import { UnitSwitch } from '@/components/ui/UnitSwitch';
import { HeroWash } from '@/components/ui/HeroWash';
import { PageSheet } from '@/components/ui/PageSheet';
import { Colors, Spacing, Radius, FontSize, FontWeight, LetterSpacing, Shadow } from '@/constants/theme';
import { FoodCompositionCard, NutritionFactsPanel } from '@/components/diet/FoodFacts';
import { useSupabaseClient } from '@/lib/supabase';
import { loadServings, logFood, logParsedMeal, getLogMeal, setLogMeal, type PickerFood, type ParsedMealItem } from '@/lib/dietData';
import {
  defaultServing, formatServing, nutrientsForAmount, resolveBaseAmount,
  type FoodServing, type MealType,
} from '@/lib/foods';
import { servingChoices, servingLabelIn } from '@/lib/unitPrefs';
import { usePickedPortion } from '@/hooks/usePickedPortion';
import { haptics } from '@/lib/haptics';
import { OrbLoader } from '@/components/ui/OrbLoader';
import { BackSwipeScroll, EdgeBackStrip } from '@/components/coach/EdgeSwipeBack';
import { useKeyboardAwareScroll } from '@/hooks/useKeyboardAwareScroll';
import { tr } from '@/lib/i18n';

const MEALS: { type: MealType; label: string; icon: IconName }[] = [
  { type: 'breakfast', label: tr('Breakfast'), icon: 'sunrise' },
  { type: 'lunch', label: tr('Lunch'), icon: 'sun' },
  { type: 'dinner', label: tr('Dinner'), icon: 'sunset' },
  { type: 'snack', label: tr('Snacks'), icon: 'apple' },
];
const labelOf = (m: MealType) => MEALS.find((x) => x.type === m)?.label ?? tr('Meal');
const r0 = (n: number) => Math.round(n);
const r1 = (n: number) => Math.round(n * 10) / 10;

export default function FoodDetailScreen() {
  const { C } = useTheme();
  const { food: foodUnit } = useUnits();
  const insets = useSafeAreaInsets();
  // Android edge-to-edge never shrinks the window for the keyboard: pad the
  // scroll and lift the focused field above it (see useKeyboardAwareScroll).
  const { kbHeight, scrollRef, scrollFocusedIntoView, scrollProps } = useKeyboardAwareScroll();
  const supabase = useSupabaseClient();
  const params = useLocalSearchParams<{ meal?: string; food?: string; source?: string; assumption?: string; qty?: string; unit?: string }>();

  const food = useMemo<PickerFood | null>(() => {
    try { return params.food ? JSON.parse(decodeURIComponent(params.food)) : null; } catch { return null; }
  }, [params.food]);

  // Set when the food came from Drona's fallback (off/web/estimate) rather than a
  // catalog tap — logs the entry as AI-found and shows a reassuring "saved" note.
  // No accuracy caveat in the UI (the exact source is still recorded internally,
  // migration 0076); once logged it appears in Recents for one-tap re-logging.
  const aiSource = (params.source as 'off' | 'web' | 'estimate' | undefined) || null;
  const savedNote = aiSource ? tr('Saved for easy logging next time') : null;

  const [meal, setMeal] = useState<MealType>(getLogMeal());
  // Sync the target meal from the store on focus (params go stale on this retained
  // screen). setMeal stays the source of truth for what the chips show + what logs.
  useFocusEffect(useCallback(() => { setMeal(getLogMeal()); }, []));
  const [servings, setServings] = useState<FoodServing[]>(food?.servings ?? []);
  const [servingLabel, setServingLabel] = useState<string>('');
  const [qty, setQty] = useState('1');
  const [busy, setBusy] = useState(false);
  const [loadingServ, setLoadingServ] = useState(true);

  useEffect(() => {
    if (!food) { setLoadingServ(false); return; }
    let on = true;
    (async () => {
      try {
        const s = await loadServings(supabase, food);
        if (!on) return;
        setServings(s);
        // A food the user logged before opens at last time's portion (qty x
        // unit, lib/yourFoods). A unit this food cannot weigh falls back to its
        // default serving. Set on every new food: this screen is retained, so
        // the last food's count would otherwise carry over.
        // The count only belongs to its own unit: 2 x "roti" must not open as
        // 2 x the default serving. A named unit always resolves (yourFoods
        // sends it as the food's own serving, which loadServings keeps); a
        // measurement unit resolves through the unit tables.
        const withServings = { ...food, servings: s };
        const resolves = !!params.unit && resolveBaseAmount(withServings, params.unit, 1) != null;
        setServingLabel(resolves ? params.unit! : defaultServing(withServings).label);
        setQty(resolves && params.qty && parseFloat(params.qty) > 0 ? params.qty : '1');
      } finally {
        // Always drop the spinner, even if loadServings rejects — otherwise the
        // serving chips stay in a permanent loading state for this screen.
        if (on) setLoadingServ(false);
      }
    })();
    return () => { on = false; };
  }, [food, supabase, params.qty, params.unit]);

  const qtyNum = Math.max(parseFloat(qty) || 0, 0);
  const portion = usePickedPortion({
    food: food && `${food.id ?? ''}|${food.name}`, unit: foodUnit,
    label: servingLabel, qty, setLabel: setServingLabel, setQty,
  });

  const nutr = useMemo(() => {
    if (!food) return null;
    const grams = resolveBaseAmount({ ...food, servings }, portion.label, portion.quantity) ?? 100 * portion.quantity;
    return { grams, n: nutrientsForAmount(food, grams) };
  }, [food, servings, portion.label, portion.quantity]);

  if (!food) {
    return (
      <View style={{ flex: 1, backgroundColor: C.background, paddingTop: insets.top }}>
        <Pressable onPress={() => router.navigate('/food-search')} style={{ padding: Spacing.xl }}>
          <Icon name="chevron-left" size={24} color={C.foreground} />
        </Pressable>
        <Text style={{ color: C.textMuted, textAlign: 'center', marginTop: 40 }}>{tr('Food not found.')}</Text>
      </View>
    );
  }

  const n = nutr!.n;

  function step(delta: number) {
    const next = Math.min(Math.max(r1((qtyNum || 0) + delta), 0.1), 999);
    setQty(String(next));
    haptics.tick();
  }

  async function add() {
    if (busy || !supabase || qtyNum <= 0) return;
    setBusy(true);
    try {
      let error: string | undefined;
      if (aiSource) {
        // AI-found food: log through the parse path so the entry is marked
        // logged_via='ai' and its source (off/web/estimate) is persisted on the
        // meal_entries snapshot (migration 0076). assumption is carried on the
        // item only for shape parity with the parser; it isn't stored.
        const item: ParsedMealItem = {
          food_id: food!.id ?? null, food_name: food!.name, quantity: portion.quantity,
          serving_label: portion.label, grams: nutr!.grams,
          kcal: n.kcal, protein_g: n.protein_g, carb_g: n.carb_g, fat_g: n.fat_g, fiber_g: n.fiber_g ?? null,
          source: aiSource, assumption: params.assumption || null,
          confidence: aiSource === 'estimate' ? 'low' : aiSource === 'web' ? 'medium' : 'high',
          meal_type: meal,
        };
        ({ error } = logParsedMeal(supabase, { meal_type: meal, items: [item], drona_line: '' }, undefined, 'drona_search'));
      } else {
        ({ error } = await logFood(supabase, {
          mealType: meal,
          food: { ...food!, servings },
          servingLabel: portion.label,
          quantity: portion.quantity,
        }));
      }
      if (error) { haptics.warning(); return; }
      haptics.success();
      // Return to the day view (MFP: logging a food returns you to the diary). The
      // (app) group is a Tabs navigator, so navigate() jumps back to the nutrition
      // tab (dismissTo is Stack-only and no-ops here); it refetches on focus.
      router.navigate('/nutrition');
    } catch {
      haptics.warning();
    } finally {
      // Re-enable the button whether the write succeeded, errored, or threw.
      setBusy(false);
    }
  }

  const s = makeStyles(C);

  return (
    <View style={[s.root, { backgroundColor: C.background, paddingTop: insets.top }]}>
      <HeroWash />
      {/* iOS has no swipe back on a tab route: this strip gives one. */}
      <EdgeBackStrip onBack={() => router.navigate('/food-search')} />
      <View style={s.header}>
        <Pressable onPress={() => router.navigate('/food-search')} hitSlop={12} style={s.back}>
          <Icon name="chevron-left" size={24} color={C.foreground} />
        </Pressable>
        <Text style={s.headerTitle}>{tr('Add Food')}</Text>
        <View style={s.back} />
      </View>
      <PageSheet style={{ flex: 1, paddingTop: Spacing.sm, marginTop: 6 }}>

      <BackSwipeScroll onBack={() => router.navigate('/food-search')}>
      <ScrollView
        ref={scrollRef}
        {...scrollProps}
        contentContainerStyle={[
          { paddingBottom: insets.bottom + 110 },
          Platform.OS === 'android' && kbHeight > 0 && { paddingBottom: kbHeight + 120 },
        ]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={s.title}>{food.name}</Text>

        {savedNote && (
          <View style={[s.provenance, { backgroundColor: C.primarySubtle, borderColor: C.primaryBorder }]}>
            <Icon name="bookmark" size={12} color={C.accentText} />
            <Text style={[s.provenanceTxt, { color: C.accentText }]}>{savedNote}</Text>
          </View>
        )}

        {/* Composition: donut + macro split */}
        <FoodCompositionCard n={n} C={C} />

        {/* Serving size */}
        <View style={s.labelRow}>
          <Text style={s.eyebrow}>{tr('Serving size')}</Text>
          <UnitSwitch kind="food" surface="food_detail" style={s.labelSwitch} />
        </View>
        {loadingServ ? (
          <OrbLoader color={C.textMuted} style={{ alignSelf: 'flex-start', marginLeft: Spacing.xl }} />
        ) : (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chipRow} keyboardShouldPersistTaps="handled">
            {servingChoices(servings, food.base_unit, foodUnit, servingLabel).map((sv) => {
              const active = sv.label.toLowerCase() === servingLabel.toLowerCase();
              return (
                <Pressable
                  key={sv.label}
                  onPress={() => { setServingLabel(sv.label); haptics.tick(); }}
                  style={[s.chip, { borderColor: active ? C.primary : C.border, backgroundColor: active ? C.primary : 'transparent' }]}
                >
                  <Text style={[s.chipTxt, { color: active ? C.primaryFg : C.textSecondary }]}>{servingLabelIn(sv.label, foodUnit)}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
        )}

        {/* Number of servings */}
        <Text style={[s.eyebrow, { marginTop: Spacing.lg }]}>{tr('Number of servings')}</Text>
        <View style={s.qtyRow}>
          <Pressable onPress={() => step(-0.5)} style={[s.stepBtn, { borderColor: C.border }]} hitSlop={6}>
            <Icon name="minus" size={18} color={C.textSecondary} />
          </Pressable>
          <TextInput
            value={qty}
            onChangeText={(t) => setQty(t.replace(/,/g, '.').replace(/[^0-9.]/g, ''))}
            keyboardType="decimal-pad"
            style={[s.qtyInput, { borderColor: C.border, color: C.foreground }]}
            selectTextOnFocus
            onFocus={scrollFocusedIntoView}
          />
          <Pressable onPress={() => step(0.5)} style={[s.stepBtn, { borderColor: C.border }]} hitSlop={6}>
            <Icon name="plus" size={18} color={C.textSecondary} />
          </Pressable>
          <Text style={s.qtyHint}>× {servingLabelIn(servingLabel, foodUnit)}{nutr!.grams > 0 ? `  ·  ${formatServing(foodUnit === 'oz' ? nutr!.grams : r0(nutr!.grams), food.base_unit, foodUnit)}` : ''}</Text>
        </View>

        {/* Meal */}
        <Text style={[s.eyebrow, { marginTop: Spacing.lg }]}>{tr('Meal')}</Text>
        <View style={s.mealChips}>
          {MEALS.map((m) => {
            const active = m.type === meal;
            return (
              <Pressable
                key={m.type}
                onPress={() => { setMeal(m.type); setLogMeal(m.type); haptics.tick(); }}
                style={[s.mealChip, { borderColor: active ? C.primary : C.border, backgroundColor: active ? C.primary : 'transparent' }]}
              >
                <Icon name={m.icon} size={12} color={active ? C.primaryFg : C.textSecondary} />
                <Text style={[s.mealChipTxt, { color: active ? C.primaryFg : C.textSecondary }]}>{m.label}</Text>
              </Pressable>
            );
          })}
        </View>

        {/* Nutrition facts */}
        <Text style={[s.eyebrow, { marginTop: Spacing.xl }]}>{tr('Nutrition facts')}</Text>
        <NutritionFactsPanel n={n} C={C} />
      </ScrollView>
      </BackSwipeScroll>

      {/* Commit */}
      <View style={[s.footer, { paddingBottom: insets.bottom + 12, backgroundColor: C.background, borderTopColor: C.borderSubtle }]}>
        <Pressable onPress={add} disabled={busy || qtyNum <= 0} style={[s.addBtn, { opacity: busy || qtyNum <= 0 ? 0.5 : 1 }]}>
          <Text style={s.addBtnTxt}>{busy ? tr('Adding…') : tr('Add to {meal}', { meal: labelOf(meal) })}</Text>
        </Pressable>
      </View>
      </PageSheet>
    </View>
  );
}

function makeStyles(C: ReturnType<typeof useTheme>['C']) {
  return StyleSheet.create({
    root: { flex: 1 },
    header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: Spacing.md, height: 48 },
    back: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
    headerTitle: { fontSize: FontSize.lg, fontWeight: FontWeight.bold, color: C.foreground },

    title: { fontSize: FontSize.xxl, fontWeight: FontWeight.black, letterSpacing: LetterSpacing.tight, color: C.foreground, paddingHorizontal: Spacing.xl, marginTop: Spacing.sm },
    provenance: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', marginHorizontal: Spacing.xl, marginTop: Spacing.sm, paddingHorizontal: 10, paddingVertical: 5, borderRadius: Radius.full, borderWidth: 1 },
    provenanceTxt: { fontSize: FontSize.sm, fontWeight: FontWeight.medium },

    eyebrow: { fontSize: FontSize.xs, fontWeight: FontWeight.semibold, letterSpacing: LetterSpacing.eyebrow, textTransform: 'uppercase', color: C.textDim, paddingHorizontal: Spacing.xl, marginTop: Spacing.xl, marginBottom: Spacing.sm },

    labelRow: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' },
    labelSwitch: { marginRight: Spacing.xl, marginBottom: Spacing.sm },
    chipRow: { paddingHorizontal: Spacing.xl, gap: 8 },
    chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: Radius.full, borderWidth: 1 },
    chipTxt: { fontSize: 13, fontWeight: FontWeight.semibold },

    qtyRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: Spacing.xl },
    stepBtn: { width: 40, height: 40, borderRadius: Radius.md, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
    qtyInput: { width: 72, height: 40, borderWidth: 1, borderRadius: Radius.md, textAlign: 'center', fontSize: FontSize.lg, fontWeight: FontWeight.bold, fontVariant: ['tabular-nums'] },
    qtyHint: { flex: 1, fontSize: FontSize.sm, color: C.textMuted, fontVariant: ['tabular-nums'] },

    mealChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: Spacing.xl },
    mealChip: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, paddingVertical: 8, borderRadius: Radius.full, borderWidth: 1 },
    mealChipTxt: { fontSize: 12, fontWeight: FontWeight.semibold },

    facts: { marginHorizontal: Spacing.xl, backgroundColor: C.card, borderRadius: Radius.lg, borderWidth: 1, borderColor: C.borderSubtle, ...Shadow.card },

    footer: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: Spacing.xl, paddingTop: Spacing.md, borderTopWidth: 1 },
    addBtn: { height: 52, borderRadius: Radius.xl, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' },
    addBtnTxt: { fontSize: FontSize.lg, fontWeight: FontWeight.bold, color: C.primaryFg },
  });
}
