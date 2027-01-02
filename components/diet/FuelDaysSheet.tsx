/**
 * FuelDaysSheet: pick the weekdays that get more food, and how much more.
 *
 * A Sunday long run or a Saturday heavy leg day burns far more than a desk
 * day. Each picked day gets extra calories on top of the daily goal (as carbs,
 * see lib/fuelDays), with an optional reason in the user's words so the day
 * reads as "Long run" wherever it shows. Opened from Goal & Plan and from the
 * nutrition screen. Portal sheet, matching NutritionGoalSheet.
 */
import { useEffect, useRef, useState } from 'react';
import { keyboardCover } from '@/hooks/keyboardCover';
import { View, Text, TextInput, ScrollView, Pressable, TouchableOpacity, StyleSheet, BackHandler, Keyboard, Platform, useWindowDimensions } from 'react-native';
import Animated, { FadeIn, FadeOut, FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '@/components/ui/Icon';
import { Colors, Spacing, Radius, FontSize, FontWeight } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { track } from '@/lib/analytics';
import { Portal } from '@/components/ui/Portal';
import { SheetTextInput } from '@/components/ui/SheetTextInput';
import { useSheetSlide } from '@/hooks/useSheetSlide';
import { SheetView } from '@/components/ui/SheetView';
import { haptics } from '@/lib/haptics';
import { saveFuelDays, savePlannedFuelDays } from '@/lib/dietData';
import { loadActiveProgram } from '@/lib/programData';
import { useSupabaseClient } from '@/lib/supabase';
import { useClerkUser } from '@/hooks/useClerkUser';
import {
  DAY_NAMES, FUEL_DEFAULT, FUEL_LABEL_MAX, FUEL_MAX, FUEL_MIN, FUEL_STEP, WEEK_ORDER,
  normalizeFuelDays, weekKcal, type FuelDay,
} from '@/lib/fuelDays';
import { SheetHandle } from '@/components/ui/SheetHandle';
import { locale, tr } from '@/lib/i18n';

interface Props {
  open: boolean;
  initial: FuelDay[];
  /** The ordinary day's calories, so the sheet can show what a fuel day becomes. */
  baseKcal: number;
  /** Where it was opened from, for analytics. */
  source: 'goal_plan' | 'nutrition';
  /**
   * The program phase running now; its plan is saved too, so a later "Adjust
   * with Drona" does not read stale days back. Goal & Plan passes it (null =
   * no phase running). Left undefined (the nutrition screen), the sheet looks
   * the current phase up itself at save time.
   */
  phaseId?: string | null;
  /**
   * The phase has not started: save only its planned fuel days
   * (savePlannedFuelDays), never the live ones. Needs `phaseId`.
   */
  planOnly?: boolean;
  onClose: () => void;
  onSaved: (saved: FuelDay[]) => void;
}

const fmt = (n: number) => Math.round(n).toLocaleString(locale('en-US'));

/** "Saturday and Sunday", "Tuesday, Thursday and Sunday". */
function joinDays(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return tr('{join} and {x}', { join: names.slice(0, -1).join(', '), x: names[names.length - 1] });
}

export function FuelDaysSheet({ open, initial, baseKcal, source, phaseId, planOnly, onClose, onSaved }: Props) {
  const { C } = useTheme();
  const insets = useSafeAreaInsets();
  const { height: winH } = useWindowDimensions();
  const supabase = useSupabaseClient();
  const { user } = useClerkUser();

  // Keyed by weekday so toggling a day off and on again keeps what was typed.
  const [days, setDays] = useState<Record<number, FuelDay>>({});
  const [picked, setPicked] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const { mounted, slide } = useSheetSlide(open);
  const [kbHeight, setKbHeight] = useState(0);

  useEffect(() => {
    if (!open) { setKbHeight(0); return; }
    const showEvt = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvt = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvt, (e) => setKbHeight(keyboardCover(e)));
    const hideSub = Keyboard.addListener(hideEvt, () => setKbHeight(0));
    return () => { showSub.remove(); hideSub.remove(); };
  }, [open]);

  // Seed on the closed -> open edge only, like NutritionGoalSheet: a focus
  // refetch must not overwrite a half-typed label.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open && !wasOpen.current) {
      const seed = normalizeFuelDays(initial);
      setDays(Object.fromEntries(seed.map((d) => [d.dow, d])));
      setPicked(seed.map((d) => d.dow));
      setBusy(false);
      setFailed(false);
      track('fuel_days_opened', { source, count: seed.length });
    }
    wasOpen.current = open;
  }, [open, initial, source]);

  useEffect(() => {
    if (!open) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { onClose(); return true; });
    return () => sub.remove();
  }, [open, onClose]);

  if (!mounted) return <Portal>{null}</Portal>;

  const toggle = (dow: number) => {
    haptics.selection();
    if (picked.includes(dow)) {
      setPicked(picked.filter((d) => d !== dow));
      return;
    }
    if (!days[dow]) setDays({ ...days, [dow]: { dow, kcal: FUEL_DEFAULT } });
    setPicked([...picked, dow]);
  };
  const step = (dow: number, dir: 1 | -1) => {
    const cur = days[dow]?.kcal ?? FUEL_DEFAULT;
    const next = Math.min(FUEL_MAX, Math.max(FUEL_MIN, cur + dir * FUEL_STEP));
    if (next === cur) return;
    haptics.selection();
    setDays({ ...days, [dow]: { ...days[dow], dow, kcal: next } });
  };
  const setLabel = (dow: number, label: string) => {
    setDays({ ...days, [dow]: { ...days[dow], dow, kcal: days[dow]?.kcal ?? FUEL_DEFAULT, label } });
  };

  const chosen = normalizeFuelDays(WEEK_ORDER.filter((d) => picked.includes(d)).map((d) => days[d]));
  const base = Math.round(baseKcal);
  const perDay = base > 0 ? Math.round(weekKcal(base, chosen) / 7) : null;

  // One sentence the user can check against their week.
  const summary = chosen.length === 0
    ? tr('Every day gets the same goal. Pick the days you train hardest and they get more.')
    : (() => {
        const amounts = new Set(chosen.map((d) => d.kcal));
        const names = joinDays(chosen.map((d) => tr(DAY_NAMES[d.dow])));
        const lift = amounts.size === 1 && base > 0
          ? (chosen.length === 1 ? tr('{names} goes up to {base}.', { names, base: fmt(base + chosen[0].kcal) }) : tr('{names} go up to {base}.', { names, base: fmt(base + chosen[0].kcal) }))
          : tr('{names} get more.', { names });
        return tr('{lift} The rest stay at {base}. The extra comes as carbs, the fuel for long and heavy work.', { lift, base: fmt(base) });
      })();

  const onSave = async () => {
    const clerkId = user?.id;
    if (!supabase || !clerkId || busy) { onClose(); return; }
    setBusy(true);
    setFailed(false);
    haptics.selection();
    // Find the phase running today when the caller did not say. A failed
    // lookup fails the save: writing only the live days is exactly how the
    // plan and the live days drifted apart.
    let targetPhase = phaseId;
    if (targetPhase === undefined) {
      try {
        const program = await loadActiveProgram(supabase, clerkId);
        targetPhase = program && program.currentPhaseSeq != null
          ? program.phases.find((ph) => ph.seq === program.currentPhaseSeq)?.id ?? null
          : null;
      } catch {
        setBusy(false);
        haptics.warning();
        setFailed(true);
        return;
      }
    }
    const { error } = planOnly && targetPhase
      ? await savePlannedFuelDays(supabase, clerkId, targetPhase, chosen)
      : await saveFuelDays(supabase, clerkId, chosen, targetPhase);
    setBusy(false);
    if (error) { haptics.warning(); setFailed(true); return; }
    track('fuel_days_saved', {
      source,
      count: chosen.length,
      extra_kcal_week: chosen.reduce((s, d) => s + d.kcal, 0),
      labelled: chosen.filter((d) => d.label).length,
    });
    onSaved(chosen);
  };

  return (
    <Portal>
      <View collapsable={false} style={s.backdrop} pointerEvents={open ? 'auto' : 'none'}>
        {open && (
          <Animated.View
            entering={FadeIn.duration(200)}
            exiting={FadeOut.duration(150)}
            style={[StyleSheet.absoluteFill, { backgroundColor: C.overlay }]}
          >
            <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
          </Animated.View>
        )}
        <SheetView
          slide={slide}
          style={[s.sheet, {
            backgroundColor: C.elevated,
            paddingBottom: kbHeight > 0 ? Spacing.md : insets.bottom + Spacing.md,
            marginBottom: kbHeight,
            maxHeight: (winH - kbHeight) * 0.9,
          }]}
        >
          <SheetHandle style={[s.handle, { backgroundColor: C.handle }]} onClose={onClose} />

          <View style={s.header}>
            <View style={{ flex: 1 }}>
              <Text style={[s.title, { color: C.foreground }]}>{tr('Fuel days')}</Text>
              <Text style={[s.subtitle, { color: C.mutedFg }]}>{tr('Eat more on the days you work hardest')}</Text>
            </View>
            <TouchableOpacity onPress={onClose} style={[s.closeBtn, { backgroundColor: C.closeBtn }]} accessibilityLabel={tr('Close')}>
              <Icon name="x" size={15} color={C.foreground} />
            </TouchableOpacity>
          </View>

          {/* The week, Monday first. A picked day wears the accent. */}
          <View style={s.week}>
            {WEEK_ORDER.map((dow) => {
              const on = picked.includes(dow);
              return (
                <Pressable
                  key={dow}
                  onPress={() => toggle(dow)}
                  style={[
                    s.dayPill,
                    on
                      ? { backgroundColor: C.primary, borderColor: C.primary }
                      : { backgroundColor: 'transparent', borderColor: C.border },
                  ]}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: on }}
                  accessibilityLabel={tr('{x} fuel day', { x: tr(DAY_NAMES[dow]) })}
                >
                  <Text style={[s.dayPillTxt, { color: on ? C.primaryFg : C.mutedFg }]}>
                    {tr(DAY_NAMES[dow]).slice(0, 1)}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} style={{ flexShrink: 1 }}>
            {WEEK_ORDER.filter((d) => picked.includes(d)).map((dow) => {
              const d = days[dow] ?? { dow, kcal: FUEL_DEFAULT };
              return (
                <Animated.View key={dow} entering={FadeInDown.duration(180)} style={[s.row, { borderColor: C.borderSubtle }]}>
                  <View style={{ flex: 1, gap: 4 }}>
                    <Text style={[s.dayName, { color: C.foreground }]}>{tr(DAY_NAMES[dow])}</Text>
                    <SheetTextInput
                      // SheetTextInput: a plain input fed from this sheet's state
                      // drops keystrokes on Android through the Portal.
                      defaultValue={d.label ?? ''}
                      onChangeText={(t) => setLabel(dow, t)}
                      placeholder={tr("What's on? Long run, leg day...")}
                      placeholderTextColor={C.textMuted}
                      autoCorrect={false}
                      autoCapitalize="sentences"
                      maxLength={FUEL_LABEL_MAX}
                      returnKeyType="done"
                      style={[s.labelInput, { color: C.foreground }]}
                      accessibilityLabel={tr('What {x} is for', { x: tr(DAY_NAMES[dow]) })}
                    />
                  </View>
                  <View style={s.stepper}>
                    <TouchableOpacity
                      onPress={() => step(dow, -1)}
                      disabled={d.kcal <= FUEL_MIN}
                      style={[s.stepBtn, { backgroundColor: C.muted, opacity: d.kcal <= FUEL_MIN ? 0.4 : 1 }]}
                      accessibilityLabel={tr('Less on {x}', { x: tr(DAY_NAMES[dow]) })}
                    >
                      <Icon name="minus" size={14} color={C.foreground} />
                    </TouchableOpacity>
                    <Text style={[s.amount, { color: C.accentText }]}>+{d.kcal}</Text>
                    <TouchableOpacity
                      onPress={() => step(dow, 1)}
                      disabled={d.kcal >= FUEL_MAX}
                      style={[s.stepBtn, { backgroundColor: C.muted, opacity: d.kcal >= FUEL_MAX ? 0.4 : 1 }]}
                      accessibilityLabel={tr('More on {x}', { x: tr(DAY_NAMES[dow]) })}
                    >
                      <Icon name="plus" size={14} color={C.foreground} />
                    </TouchableOpacity>
                  </View>
                </Animated.View>
              );
            })}

            <View style={[s.summary, { borderColor: C.borderSubtle }]}>
              <Text style={[s.summaryTxt, { color: C.mutedFg }]}>{summary}</Text>
              {chosen.length > 0 && perDay != null && (
                <Text style={[s.summaryWeek, { color: C.textMuted }]}>
                  {tr('{base} kcal across the week, {perDay} a day on average.', { base: fmt(weekKcal(base, chosen)), perDay: fmt(perDay) })}
                </Text>
              )}
              {failed && (
                <Text style={[s.summaryTxt, { color: C.dangerText, marginTop: 6 }]}>
                  {tr('That did not save. Check your connection and try again.')}
                </Text>
              )}
            </View>
          </ScrollView>

          <Pressable onPress={onSave} disabled={busy} style={[[s.saveBtn, { backgroundColor: C.accent }], { opacity: busy ? 0.5 : 1 }]}>
            <Text style={[s.saveTxt, { color: C.primaryFg }]}>{busy ? tr('Saving...') : tr('Save fuel days')}</Text>
          </Pressable>
        </SheetView>
      </View>
    </Portal>
  );
}

const s = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: Radius.xxl, borderTopRightRadius: Radius.xxl, paddingHorizontal: Spacing.xl, paddingTop: Spacing.sm },
  handle: { width: 40, height: 4, borderRadius: 2, alignSelf: 'center', marginBottom: Spacing.md },
  header: { flexDirection: 'row', alignItems: 'center', marginBottom: Spacing.lg },
  title: { fontSize: FontSize.xl, fontWeight: FontWeight.black },
  subtitle: { fontSize: FontSize.sm, marginTop: 2 },
  closeBtn: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },

  week: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: Spacing.md },
  dayPill: { width: 38, height: 38, borderRadius: 19, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  dayPillTxt: { fontSize: FontSize.sm, fontWeight: FontWeight.bold },

  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, paddingVertical: Spacing.md, borderTopWidth: StyleSheet.hairlineWidth },
  dayName: { fontSize: FontSize.base, fontWeight: FontWeight.semibold },
  labelInput: { fontSize: FontSize.sm, paddingVertical: 2, paddingHorizontal: 0 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  stepBtn: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  amount: { minWidth: 44, textAlign: 'center', fontSize: FontSize.base, fontWeight: FontWeight.bold, fontVariant: ['tabular-nums'] },

  summary: { paddingTop: Spacing.md, borderTopWidth: StyleSheet.hairlineWidth },
  summaryTxt: { fontSize: FontSize.sm, lineHeight: 19 },
  summaryWeek: { fontSize: FontSize.xs, marginTop: 6, fontVariant: ['tabular-nums'] },

  saveBtn: { alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.primary, borderRadius: Radius.md, paddingVertical: 14, marginTop: Spacing.lg },
  saveTxt: { fontSize: FontSize.base, color: Colors.primaryFg, fontWeight: FontWeight.bold },
});
