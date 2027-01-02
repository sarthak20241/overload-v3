/**
 * NutritionGoalSheet — set your daily calorie + macro targets.
 *
 * The nutrition hero (calorie ring + protein/carb/fat bars) draws against these;
 * until they're set the app falls back to sensible defaults, so this is how a
 * user makes the framing theirs. Portal sheet, matching EntryEditSheet.
 *
 * Where a change lands (asked once a goal exists, "<day> only" first):
 *   - Today only         -> user_day_targets for today; the plan is untouched
 *     (on a future day: "Wed 15 only", a row for that day instead)
 *   - Rest of this phase -> the profile AND the current program phase, so the
 *                           plan and the ring agree (with a program)
 *   - From today on      -> the profile (no program)
 * A first goal skips the question: there is nothing to go back to. A bigger
 * change to the plan is Drona's job, through the "whole plan" link.
 */
import { useEffect, useRef, useState } from 'react';
import { keyboardCover } from '@/hooks/keyboardCover';
import { View, Text, TextInput, ScrollView, Pressable, TouchableOpacity, StyleSheet, BackHandler, Keyboard, Platform, useWindowDimensions } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '@/components/ui/Icon';
import { useSpotlightTarget } from '@/components/spotlight/SpotlightProvider';
import { Colors, Spacing, Radius, FontSize, FontWeight } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { track } from '@/lib/analytics';
import { Portal } from '@/components/ui/Portal';
import { SheetTextInput } from '@/components/ui/SheetTextInput';
import { useSheetSlide } from '@/hooks/useSheetSlide';
import { SheetView } from '@/components/ui/SheetView';
import { haptics } from '@/lib/haptics';
import {
  saveNutritionTargets, saveDayTarget, clearDayTarget, energySplit, macrosForKcal, macroKcal, ymd,
  type NutritionTargets, type EnergySplit,
} from '@/lib/dietData';
import { invalidateProgram, loadActiveProgram } from '@/lib/programData';
import { useSupabaseClient } from '@/lib/supabase';
import { useClerkUser } from '@/hooks/useClerkUser';
import { fuelDayText, type FuelDay } from '@/lib/fuelDays';
import { goalDayFor } from '@/lib/logDay';
import { SheetHandle } from '@/components/ui/SheetHandle';
import { locale, tr } from '@/lib/i18n';

interface Field { key: keyof NutritionTargets; label: string; unit: string; color: (c: any) => string; min: number; max: number }
const FIELDS: Field[] = [
  { key: 'kcal', label: tr('Calories'), unit: 'kcal', color: (c) => c.macro.calories, min: 800, max: 8000 },
  { key: 'protein', label: tr('Protein'), unit: 'g', color: (c) => c.macro.protein, min: 0, max: 500 },
  { key: 'carb', label: tr('Carbs'), unit: 'g', color: (c) => c.macro.carbs, min: 0, max: 1000 },
  { key: 'fat', label: tr('Fat'), unit: 'g', color: (c) => c.macro.fat, min: 0, max: 400 },
];

export type GoalScope = 'day' | 'lasting';

interface Props {
  open: boolean;
  /** The day's goal: its one-day goal when it has one, else the lasting goal. */
  initial: NutritionTargets;
  /**
   * The day on screen. A future day gets its own one-day goal. Today or a past
   * day edits today: a past day keeps the goal it had. Defaults to today.
   */
  day?: Date;
  /**
   * The lasting goal. Switching to the lasting choice before typing reseeds the
   * fields from it, so a one-day number is never saved to the whole phase just
   * because it was on screen. Defaults to `initial`.
   */
  lasting?: NutritionTargets;
  onClose: () => void;
  /**
   * `day`: a goal for `dayISO` only; `lasting`: from today on (and the phase,
   * with a program). `clearedDays`: the one-day goals a lasting save removed
   * (today's, and the day on screen), so the caller can drop them locally. A
   * day whose delete failed is left out: its row is still there.
   */
  onSaved: (saved: NutritionTargets, scope: GoalScope, dayISO: string, clearedDays: string[]) => void;
  /** No goal set yet: save it as the lasting goal without asking. */
  firstGoal?: boolean;
  /** With a program: hand the new calories to Drona to rework the whole plan. */
  onOpenDronaPlan?: (kcal: number) => void;
  /** The weekdays that get more on top of this goal. Shown as a door to FuelDaysSheet. */
  fuelDays?: FuelDay[];
  onOpenFuelDays?: () => void;
}

export function NutritionGoalSheet({
  open, initial, lasting, day, onClose, onSaved, fuelDays, onOpenFuelDays, firstGoal, onOpenDronaPlan,
}: Props) {
  // The Fuel days row is the last thing in the list, under the fold on most
  // phones. Its guide (lib/spotlight fuel_days) scrolls it into view first.
  const listRef = useRef<ScrollView>(null);
  const fuelRowRef = useSpotlightTarget('fuel_days_row', undefined, () => listRef.current?.scrollToEnd({ animated: false }));
  const { C } = useTheme();
  const insets = useSafeAreaInsets();
  const { height: winH } = useWindowDimensions();
  const supabase = useSupabaseClient();
  const { user } = useClerkUser();

  // Local string state per field so mid-typing ("2" on the way to "2200") is fine.
  const [vals, setVals] = useState<Record<keyof NutritionTargets, string>>({
    kcal: '', protein: '', carb: '', fat: '',
  });
  const [busy, setBusy] = useState(false);
  const [scope, setScope] = useState<GoalScope>('day');
  // A lasting goal saved, but a one-day goal it should have ended is still
  // there. The sheet stays open to say so and to try the clear again; closing
  // it still reports the save, so the screen shows the new goal.
  const [stuck, setStuck] = useState<{ saved: NutritionTargets; cleared: string[]; failed: string[] } | null>(null);
  // The day a one-day goal lands on. Only a future day moves it off today.
  const now = new Date();
  const todayISO = ymd(now);
  const viewISO = day ? ymd(day) : todayISO;
  const dayISO = ymd(goalDayFor(day ?? now, now));
  const future = dayISO !== todayISO;
  const past = viewISO < todayISO;
  const dayShort = future && day
    ? day.toLocaleDateString(locale(), { weekday: 'short', day: 'numeric' })
    : tr('Today');
  const dayLong = future && day
    ? day.toLocaleDateString(locale(), { weekday: 'long', month: 'short', day: 'numeric' })
    : tr('today');
  // The program phase running today, if any: "Rest of this phase" writes it too.
  // `before` keeps the phase's own values, nulls included, so an undo restores
  // exactly what was there.
  type PhaseDiet = { kcal: number | null; protein: number | null; carb: number | null; fat: number | null };
  const [phase, setPhase] = useState<{ id: string; name: string; before: PhaseDiet } | null>(null);
  // True once the user types: from then on switching the choice keeps their numbers.
  const [dirty, setDirty] = useState(false);
  // Until the program lookup answers, the choice is unknown: showing "From
  // today on" and flipping to "Rest of this phase" read as a glitch, and a
  // lasting save before it answered would skip the phase.
  const [phaseReady, setPhaseReady] = useState(false);
  const [failed, setFailed] = useState(false);
  // The split the calorie field scales against. Seeded from the saved goal and
  // re-read whenever the user edits a macro by hand, so their own ratio sticks.
  const splitRef = useRef<EnergySplit>(energySplit(initial));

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

  // Seed the form on the closed -> open edge only. Re-seeding whenever `initial`
  // changes would let a background target refresh (the hook refetches on focus)
  // overwrite whatever the user is halfway through typing, so we gate on the
  // transition rather than dropping `initial` out of the dependency list.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open && !wasOpen.current) {
      setVals({
        kcal: String(Math.round(initial.kcal)),
        protein: String(Math.round(initial.protein)),
        carb: String(Math.round(initial.carb)),
        fat: String(Math.round(initial.fat)),
      });
      splitRef.current = energySplit(initial);
      setBusy(false);
      setFailed(false);
      setStuck(null);
      setDirty(false);
      setScope(firstGoal ? 'lasting' : 'day');
      setPhase(null);
      setPhaseReady(false);
      const clerkId = user?.id;
      if (supabase && clerkId) {
        loadActiveProgram(supabase, clerkId)
          .then((p) => {
            const ph = p && p.currentPhaseSeq != null ? p.phases.find((x) => x.seq === p.currentPhaseSeq) ?? null : null;
            setPhase(ph
              ? {
                  id: ph.id,
                  name: ph.name,
                  // What the phase held, so a failed profile write can put it back.
                  before: {
                    kcal: ph.diet_calorie_target,
                    protein: ph.diet_protein_g,
                    carb: ph.diet_carb_g,
                    fat: ph.diet_fat_g,
                  },
                }
              : null);
          })
          .catch(() => setPhase(null))
          .finally(() => setPhaseReady(true));
      } else {
        setPhaseReady(true);
      }
    }
    wasOpen.current = open;
  }, [open, initial, firstGoal, supabase, user?.id]);

  const close = () => {
    if (stuck) onSaved(stuck.saved, 'lasting', dayISO, stuck.cleared);
    else onClose();
  };
  const closeRef = useRef(close);
  closeRef.current = close;

  useEffect(() => {
    if (!open) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { closeRef.current(); return true; });
    return () => sub.remove();
  }, [open]);

  // Editing calories re-derives the macros at the same split; editing a macro
  // re-reads the split so the next calorie change respects it.
  //
  // The next state is computed here rather than inside a setVals updater: React
  // may replay or discard an updater, and a discarded one that had written
  // splitRef would leave the split describing values that never committed.
  // Updaters stay pure; the ref is written from the handler, which runs once.
  const seed = (t: NutritionTargets) => {
    setVals({
      kcal: String(Math.round(t.kcal)),
      protein: String(Math.round(t.protein)),
      carb: String(Math.round(t.carb)),
      fat: String(Math.round(t.fat)),
    });
    splitRef.current = energySplit(t);
  };
  // Untouched fields follow the choice: the day's goal for "<day> only", the
  // lasting goal otherwise. Typed numbers stay whatever the choice.
  const pickScope = (k: GoalScope) => {
    haptics.selection();
    setScope(k);
    if (!dirty) seed(k === 'day' ? initial : (lasting ?? initial));
  };

  const onChangeField = (key: keyof NutritionTargets, raw: string) => {
    setDirty(true);
    const txt = raw.replace(/[^0-9]/g, '').slice(0, 5);
    if (key === 'kcal') {
      const n = parseInt(txt, 10);
      // Ignore half-typed numbers below the floor ("1" on the way to "1600");
      // scaling those would round the macros to junk. onSave re-derives from the
      // clamped value, so a number left out of range still saves consistently.
      if (!Number.isFinite(n) || n < FIELDS[0].min) {
        setVals({ ...vals, kcal: txt });
        return;
      }
      const m = macrosForKcal(Math.min(n, FIELDS[0].max), splitRef.current);
      setVals({ kcal: txt, protein: String(m.protein), carb: String(m.carb), fat: String(m.fat) });
      return;
    }
    const next = { ...vals, [key]: txt };
    splitRef.current = energySplit({
      protein: parseInt(next.protein, 10) || 0,
      carb: parseInt(next.carb, 10) || 0,
      fat: parseInt(next.fat, 10) || 0,
    });
    setVals(next);
  };

  // Live read-out so the split is visible, and so a hand-edited macro that no
  // longer matches the calorie goal says so instead of hiding.
  const parsed = {
    protein: parseInt(vals.protein, 10) || 0,
    carb: parseInt(vals.carb, 10) || 0,
    fat: parseInt(vals.fat, 10) || 0,
  };
  const sumKcal = macroKcal(parsed);
  const goalKcal = parseInt(vals.kcal, 10);
  const drift = Number.isFinite(goalKcal) ? sumKcal - goalKcal : 0;
  const onGoal = Math.abs(drift) <= 5;
  const driftNote = onGoal
    ? tr('That matches your goal.')
    : (drift > 0 ? tr('That is {abs} over your goal.', { abs: Math.abs(drift) }) : tr('That is {abs} under your goal.', { abs: Math.abs(drift) }));

  if (!mounted) return <Portal>{null}</Portal>;

  const onSave = async () => {
    const clerkId = user?.id;
    if (!supabase || !clerkId || busy) { close(); return; }
    // The goal is already saved: only the one-day goals it should end are left.
    if (stuck) {
      setBusy(true);
      const cleared = [...stuck.cleared];
      const failedDays: string[] = [];
      for (const d of stuck.failed) {
        const { error: clearErr } = await clearDayTarget(supabase, clerkId, d);
        if (clearErr) failedDays.push(d);
        else cleared.push(d);
      }
      setBusy(false);
      if (failedDays.length > 0) { haptics.warning(); setStuck({ ...stuck, cleared, failed: failedDays }); return; }
      onSaved(stuck.saved, 'lasting', dayISO, cleared);
      return;
    }
    // Every save waits for the program lookup: a lasting save made before it
    // answers would skip the phase, even a first goal's.
    if (!phaseReady) return;
    setBusy(true);
    haptics.selection();
    // Clamp each field into its sane range; blank/garbage falls back to the
    // initial value so a half-cleared field never writes a 0-calorie goal.
    const clamp = (raw: string, f: Field, fallback: number) => {
      const n = parseInt(raw, 10);
      if (!Number.isFinite(n)) return fallback;
      return Math.min(Math.max(n, f.min), f.max);
    };
    const kcal = clamp(vals.kcal, FIELDS[0], initial.kcal);
    const next: NutritionTargets = {
      kcal,
      protein: clamp(vals.protein, FIELDS[1], initial.protein),
      carb: clamp(vals.carb, FIELDS[2], initial.carb),
      fat: clamp(vals.fat, FIELDS[3], initial.fat),
    };
    // A calorie value the field never rescaled against (blank, or outside
    // 800..8000) would otherwise save the CLAMPED number next to macros still
    // sized for the old goal: typing 700 over a 2200 goal saved 800 kcal with
    // ~2200 kcal of macros. Re-derive at the split whenever what we are about
    // to persist is not what the user typed.
    if (kcal !== parseInt(vals.kcal, 10)) {
      const m = macrosForKcal(kcal, splitRef.current);
      next.protein = m.protein;
      next.carb = m.carb;
      next.fat = m.fat;
    }
    let error: string | undefined;
    const clearedDays: string[] = [];
    const failedClears: string[] = [];
    if (scope === 'day') {
      ({ error } = await saveDayTarget(supabase, clerkId, dayISO, next));
    } else {
      // With a program, the phase moves too, so Goal & Plan, the next phase
      // change and Drona all read the same number as the ring. Phase first,
      // and it must really match a row: an RLS or stale-id miss returns no
      // error, and the profile alone would leave the ring and plan apart.
      const writePhase = async (t: NutritionTargets | PhaseDiet) => {
        if (!phase) return undefined;
        const { data, error: phaseErr } = await supabase
          .from('coach_program_phases')
          .update({ diet_calorie_target: t.kcal, diet_protein_g: t.protein, diet_carb_g: t.carb, diet_fat_g: t.fat })
          .eq('id', phase.id)
          .select('id');
        // The phase's targets are part of the cached program (Goal & Plan).
        invalidateProgram(clerkId);
        if (phaseErr) return phaseErr.message;
        return (data?.length ?? 0) === 0 ? 'phase not updated' : undefined;
      };
      error = await writePhase(next);
      if (!error) {
        ({ error } = await saveNutritionTargets(supabase, clerkId, next));
        // The profile write failed after the phase moved: put the phase back,
        // so "did not save" is true of both.
        if (error && phase) await writePhase(phase.before);
      }
      // A lasting goal ends today's one-day goal, and the one on the day the
      // user is looking at, or those days would still show the old number.
      // Other future one-day goals stay: the user set them on purpose. A
      // failed clear is not "did not save" (the goal is saved), so it gets its
      // own message and a retry below.
      if (!error) {
        for (const d of dayISO === todayISO ? [todayISO] : [todayISO, dayISO]) {
          const { error: clearErr } = await clearDayTarget(supabase, clerkId, d);
          if (clearErr) { console.warn('[goal] could not clear a one-day goal', d, clearErr); failedClears.push(d); }
          else clearedDays.push(d);
        }
      }
    }
    setBusy(false);
    if (error) { haptics.warning(); setFailed(true); return; }
    track('nutrition_targets_edited', {
      kcal: next.kcal,
      kcal_delta: next.kcal - initial.kcal,
      protein_delta: next.protein - initial.protein,
      clamped: kcal !== parseInt(vals.kcal, 10),
      scope: scope === 'day' ? (future ? 'future_day' : 'today') : phase ? 'phase' : 'from_today',
    });
    if (failedClears.length > 0) {
      haptics.warning();
      setStuck({ saved: next, cleared: clearedDays, failed: failedClears });
      return;
    }
    onSaved(next, scope, dayISO, clearedDays);
  };

  const lastingLabel = phase ? tr('Rest of this phase') : tr('From today on');
  const scopeNote = scope === 'day'
    ? (future
        ? (phase ? tr('Just for {dayLong}. The other days stay on your plan.', { dayLong }) : tr('Just for {dayLong}. The other days keep your usual goal.', { dayLong }))
        : (phase ? tr('Just for today. Tomorrow you are back on your plan.') : tr('Just for today. Tomorrow goes back to your usual goal.')))
    : (phase ? tr('Every day until {name} ends. Your plan changes to match.', { name: phase.name }) : tr('Every day from today on.'));
  // Every day still holding its own goal, so the message never names fewer.
  const stuckDays = (stuck?.failed ?? []).map((d) => (d === todayISO ? tr('today') : dayLong)).join(tr(' and '));
  const stuckHas = (stuck?.failed.length ?? 0) > 1 ? tr('still have their own goals') : tr('still has its own goal');
  const saveLabel = busy
    ? tr('Saving...')
    : stuck ? tr('Try again')
    : firstGoal ? tr('Save goal') : scope === 'day' ? tr('Save for {x}', { x: future ? dayShort : tr('today') }) : phase ? tr('Save for this phase') : tr('Save goal');

  return (
    <Portal>
      <View collapsable={false} style={s.backdrop} pointerEvents={open ? 'auto' : 'none'}>
        {open && (
          <Animated.View
            entering={FadeIn.duration(200)}
            exiting={FadeOut.duration(150)}
            style={[StyleSheet.absoluteFill, { backgroundColor: C.overlay }]}
          >
            <Pressable style={StyleSheet.absoluteFill} onPress={close} />
          </Animated.View>
        )}
        <SheetView
          slide={slide}
          style={[s.sheet, {
            backgroundColor: C.elevated,
            // The keyboard covers the home indicator, so reserving its inset
            // while the keyboard is up just leaves dead space under the button.
            paddingBottom: kbHeight > 0 ? Spacing.md : insets.bottom + Spacing.md,
            marginBottom: kbHeight,
            maxHeight: (winH - kbHeight) * 0.9,
          }]}
        >
          <SheetHandle style={[s.handle, { backgroundColor: C.handle }]} onClose={close} />

          <View style={s.header}>
            <View style={{ flex: 1 }}>
              <Text style={[s.title, { color: C.foreground }]}>{tr('Daily goal')}</Text>
              <Text style={[s.subtitle, { color: C.mutedFg }]}>
                {past ? tr("This sets today's goal. Past days keep the goal they had.") : tr('Past days keep the goal they had.')}
              </Text>
            </View>
            <TouchableOpacity onPress={close} style={[s.closeBtn, { backgroundColor: C.closeBtn }]} accessibilityLabel={tr('Close')}>
              <Icon name="x" size={15} color={C.foreground} />
            </TouchableOpacity>
          </View>

          <ScrollView ref={listRef} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} style={{ flexShrink: 1 }}>
            {FIELDS.map((f) => (
              <View key={f.key} style={[s.row, { borderColor: C.borderSubtle }]}>
                <View style={[s.dot, { backgroundColor: f.color(C) }]} />
                <Text style={[s.rowLabel, { color: C.foreground }]}>{f.label}</Text>
                <SheetTextInput
                  style={[s.input, { color: C.foreground, backgroundColor: C.muted }]}
                  value={vals[f.key]}
                  onChangeText={(t) => onChangeField(f.key, t)}
                  keyboardType="number-pad"
                  // Saved already: "Try again" only retries the clear, so an
                  // edit here would be silently dropped. Lock the fields.
                  editable={!stuck}
                  returnKeyType="done"
                  selectTextOnFocus
                  maxLength={5}
                  accessibilityLabel={tr('{label} target', { label: f.label })}
                />
                <Text style={[s.unit, { color: C.textMuted }]}>{f.unit}</Text>
              </View>
            ))}

            <View style={[s.summary, { borderColor: C.borderSubtle }]}>
              <Text style={[s.summaryTxt, { color: onGoal ? C.mutedFg : C.macro.calories }]}>
                {tr('Macros add up to {sumKcal} kcal. {driftNote}', { sumKcal, driftNote })}
              </Text>
            </View>

            {/* This is the ordinary day. Harder days get more on top. */}
            {onOpenFuelDays && (
              <Pressable
                ref={fuelRowRef}
                onPress={onOpenFuelDays}
                style={[s.fuelRow, { borderColor: C.borderSubtle }]}
                accessibilityRole="button"
                accessibilityLabel={tr('Fuel days')}
              >
                <Icon name="zap" size={13} color={C.accentText} />
                <View style={{ flex: 1 }}>
                  <Text style={[s.fuelTitle, { color: C.foreground }]}>{tr('Fuel days')}</Text>
                  <Text style={[s.fuelSub, { color: C.mutedFg }]} numberOfLines={1}>
                    {fuelDays && fuelDays.length > 0
                      ? fuelDays.map(fuelDayText).join(', ')
                      : tr('More food on long-run or leg days')}
                  </Text>
                </View>
                <Icon name="chevron-right" size={15} color={C.textMuted} />
              </Pressable>
            )}
          </ScrollView>

          {/* Where the change lands. Asked once a goal exists; "<day> only" first,
              so a one-off day never quietly rewrites the plan. */}
          {!firstGoal && phaseReady && !stuck && (
            <View style={s.scopeWrap}>
              <View style={[s.scopeTrack, { backgroundColor: C.muted }]}>
                {(['day', 'lasting'] as const).map((k) => {
                  const on = scope === k;
                  return (
                    <Pressable
                      key={k}
                      onPress={() => pickScope(k)}
                      style={[s.scopeOpt, on && { backgroundColor: C.elevated }]}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: on }}
                    >
                      <Text style={[s.scopeTxt, { color: on ? C.foreground : C.mutedFg }]}>
                        {k === 'day' ? tr('{dayShort} only', { dayShort }) : lastingLabel}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <Text style={[s.scopeNote, { color: C.mutedFg }]}>{scopeNote}</Text>
              {phase && onOpenDronaPlan && (
                <Pressable
                  onPress={() => {
                    const n = parseInt(vals.kcal, 10);
                    // Same bounds Save uses: never hand the chat a number the sheet would refuse.
                    const kcal = Number.isFinite(n) ? Math.min(Math.max(n, FIELDS[0].min), FIELDS[0].max) : initial.kcal;
                    onOpenDronaPlan(kcal);
                  }}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel={tr('Change my whole plan with Drona AI')}
                >
                  <Text style={[s.dronaLink, { color: C.accentText }]}>{tr('Change my whole plan with Drona AI ›')}</Text>
                </Pressable>
              )}
            </View>
          )}

          {stuck && (
            <Text style={[s.scopeNote, { color: C.dangerText, marginTop: Spacing.sm }]}>
              {tr('Your new goal is saved, but {stuckDays} {stuckHas}. Check your connection and try again.', { stuckDays, stuckHas })}
            </Text>
          )}

          {failed && (
            <Text style={[s.scopeNote, { color: C.dangerText, marginTop: Spacing.sm }]}>
              {tr('That did not save. Check your connection and try again.')}
            </Text>
          )}

          <Pressable
            onPress={onSave}
            disabled={busy || !phaseReady}
            style={[[s.saveBtn, { backgroundColor: C.accent }], { opacity: busy || !phaseReady ? 0.5 : 1 }]}
          >
            <Text style={[s.saveTxt, { color: C.primaryFg }]}>{saveLabel}</Text>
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
  header: { flexDirection: 'row', alignItems: 'center', marginBottom: Spacing.md },
  title: { fontSize: FontSize.xl, fontWeight: FontWeight.black },
  subtitle: { fontSize: FontSize.sm, marginTop: 2 },
  closeBtn: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },

  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, paddingVertical: Spacing.md, borderTopWidth: StyleSheet.hairlineWidth },
  dot: { width: 8, height: 8, borderRadius: 4 },
  rowLabel: { flex: 1, fontSize: FontSize.base, fontWeight: FontWeight.medium },
  input: {
    minWidth: 76, borderRadius: Radius.sm, paddingVertical: 8, paddingHorizontal: 12,
    fontSize: FontSize.base, fontWeight: FontWeight.semibold, textAlign: 'right', fontVariant: ['tabular-nums'],
  },
  unit: { fontSize: FontSize.sm, width: 28 },

  summary: { paddingTop: Spacing.md, borderTopWidth: StyleSheet.hairlineWidth },
  summaryTxt: { fontSize: FontSize.sm, lineHeight: 18 },

  fuelRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, marginTop: Spacing.md, paddingTop: Spacing.md, borderTopWidth: StyleSheet.hairlineWidth },
  fuelTitle: { fontSize: FontSize.sm, fontWeight: FontWeight.semibold },
  fuelSub: { fontSize: FontSize.xs, marginTop: 1 },

  scopeWrap: { marginTop: Spacing.md, gap: 6 },
  scopeTrack: { flexDirection: 'row', borderRadius: Radius.md, padding: 3 },
  scopeOpt: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: Radius.sm },
  scopeTxt: { fontSize: FontSize.sm, fontWeight: FontWeight.semibold },
  scopeNote: { fontSize: FontSize.xs, lineHeight: 17 },
  dronaLink: { fontSize: FontSize.xs, fontWeight: FontWeight.semibold, marginTop: 2 },

  saveBtn: { alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.primary, borderRadius: Radius.md, paddingVertical: 14, marginTop: Spacing.lg },
  saveTxt: { fontSize: FontSize.base, color: Colors.primaryFg, fontWeight: FontWeight.bold },
});
