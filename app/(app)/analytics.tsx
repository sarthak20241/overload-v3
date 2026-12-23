import { useRenderCost } from '@/hooks/useRenderCost';
import { keyboardCover } from '@/hooks/keyboardCover';
import { useState, useEffect, useCallback, useMemo, useRef, memo } from 'react';
import { router } from 'expo-router';
import { RouteParam } from '@/components/ui/RouteParam';
import { useFocusDay, useFocusEffect } from '@/hooks/useFocusEffect';
import {
  View, Text, ScrollView, TouchableOpacity, StyleSheet, BackHandler, Pressable, TextInput, useWindowDimensions,
  Platform, Keyboard, AppState,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, type IconName } from '@/components/ui/Icon';
import Animated, {
  FadeInDown,
  useSharedValue, useAnimatedStyle, withTiming, withDelay,
} from 'react-native-reanimated';
import { Colors, Spacing, Radius, FontSize, FontWeight, Shadow } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { HeroWash } from '@/components/ui/HeroWash';
import { PageSheet } from '@/components/ui/PageSheet';
import { DronaMark } from '@/components/coach/DronaMark';
import { track } from '@/lib/analytics';
import { announceReady } from '@/lib/readyNotice';
import { readyInbox } from '@/lib/readyInbox';
import { holdBackgroundTime, NOTICE_GRACE_MS } from '@/lib/backgroundTime';
import { Portal } from '@/components/ui/Portal';
import { SheetTextInput } from '@/components/ui/SheetTextInput';
import { useSheetSlide } from '@/hooks/useSheetSlide';
import { SheetView } from '@/components/ui/SheetView';
import { useBasicInfo, useUnits } from '@/hooks/useBasicInfo';
import { UnitSwitch } from '@/components/ui/UnitSwitch';
import { liftTextIn, tapeUnit, typedNumber, weightIn, weightText, type UnitKind } from '@/lib/unitPrefs';
import { fromKg, onBodyLogEvent, weightLogInUnit, type WeightUnit } from '@/lib/bodyLog';
import { useSupabaseClient } from '@/lib/supabase';
import { useToast } from '@/components/ui/Toast';
import { useWeighInPhoto } from '@/hooks/useWeighInPhoto';
import { bodyFatLog as serverBodyFatLog, legacyDayOf, localDayISO, measurementLog as serverMeasurementLog, weightLog as serverWeightLog } from '@/lib/bodyLogSync';
import { roundVolume, abbreviateNumber } from '@/lib/format';
import { setVolumeKg } from '@/lib/sets';
import { metricTypeOf, type MetricType } from '@/lib/exercises';
import { setBestValue, isWeightPrimary, formatPrimaryValue, type DisplaySet } from '@/lib/setDisplay';
import { getGuestWorkoutsDetailed, getGuestProfile } from '@/lib/guestStore';
import { MiniAreaChart } from '@/components/ui/MiniAreaChart';
import { WeightTrendChart } from '@/components/ui/WeightTrendChart';
import { weightTrend, goalDirection, paceTone, inPeriod, periodChange, periodRate, dayIndex, msToNextLocalDay, PERIODS, type Period } from '@/lib/weightTrend';
import { GoalMetricsCard } from '@/components/program/GoalMetricsCard';
import { BodyHeatmap } from '@/components/ui/BodyHeatmap';
import { ShareSheet } from '@/components/share/ShareSheet';
import { BodyShareCard } from '@/components/share/BodyShareCard';
import { isShareAvailable } from '@/lib/share/captureAndShare';
import { NutritionTrendsCard } from '@/components/diet/NutritionTrendsCard';
import { ProgressPhotosCard } from '@/components/progress/ProgressPhotosCard';
import { SampleChart } from '@/components/ui/SampleChart';
import { openStartSheet } from '@/lib/startSheet';
import {
  sectionView, sampleWeight, SAMPLE_BODY_FAT, SAMPLE_DURATION, SAMPLE_LIFT, SAMPLE_MEASURE, SAMPLE_MUSCLES, SAMPLE_RECORDS, SAMPLE_VOLUME,
} from '@/lib/sampleCharts';
import { AnimatedNumber } from '@/components/ui/AnimatedNumber';
import { useClerkUser } from '@/hooks/useClerkUser';
import { useIsGuestSession } from '@/lib/guestMode';
import { hydrateCache, readCache, writeCache } from '@/lib/localCache';
import { loadOlderWorkouts, loadRecentWorkouts } from '@/lib/recentWorkouts';
import { mergeWorkoutWindows } from '@/lib/workoutWindows';
import { getPendingWorkouts } from '@/lib/syncQueue';
import { pendingToDashboardWorkout } from '@/lib/pendingAdapters';
import { applyEditsToDashboardRows } from '@/lib/editQueue';
import { useSync } from '@/components/SyncProvider';
import {
  loadWeightLog, saveWeightLog, loadBodyFatLog, saveBodyFatLog,
  loadMeasurements, loadMeasurementsIn, measurementIn, saveMeasurements,
  type WeightEntry, type BodyFatEntry, type MeasurementEntry, type MeasurementsData,
} from '@/lib/bodyStats';
import { OrbLoader } from '@/components/ui/OrbLoader';
import { OrbRefreshControl, RefreshOrb, usePullRefresh } from '@/components/ui/OrbRefresh';
import { loadProfileRow } from '@/lib/profileReads';

const ROUTINE_COLORS = Colors.routineColors;

/** How long the first workouts read may hold the screen before it counts as failed. */
const READ_WAIT_MS = 8000;

interface WorkoutRaw {
  id: string;
  name: string;
  started_at: string;
  duration_seconds?: number;
  total_volume_kg?: number;
  workout_sets?: WorkoutSetRaw[];
}

interface WorkoutSetRaw {
  id: string;
  weight_kg: number;
  reps: number;
  exercise_id: string;
  duration_seconds?: number | null;
  distance_m?: number | null;
  resistance?: number | null;
  set_type?: string | null;
  is_unilateral?: boolean | null;
  reps_right?: number | null;
  weight_kg_right?: number | null;
  exercises?: { id: string; name: string; muscle_group: string; metric_type?: string | null };
}

/** Metric type of the most recent session that logged `name` (defaults weight_reps).
 * Pins one unit per exercise so a series/PR never mixes kg with seconds/metres. */
function metricTypeForName(sessionsAsc: { workout_sets?: WorkoutSetRaw[] }[], name: string): MetricType {
  for (let i = sessionsAsc.length - 1; i >= 0; i--) {
    const s = (sessionsAsc[i].workout_sets || []).find((x) => x.exercises?.name === name);
    if (s) return metricTypeOf({ metric_type: s.exercises?.metric_type });
  }
  return 'weight_reps';
}

function formatDateShort(iso: string) {
  const d = new Date(iso);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function formatDateLong(iso: string) {
  const d = new Date(iso);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

// ─── Progress bar ─────────────────────────────────────────────────────────────
function AnimatedBar({ progress, color, bg, delay = 0 }: { progress: number; color: string; bg: string; delay?: number }) {
  const width = useSharedValue(0);
  useEffect(() => {
    width.value = withDelay(delay, withTiming(Math.min(progress, 1), { duration: 700 }));
  }, [progress, delay]);
  const animStyle = useAnimatedStyle(() => ({ width: `${width.value * 100}%` as any }));
  return (
    <View style={[styles.barTrack, { backgroundColor: bg }]}>
      <Animated.View style={[styles.barFill, { backgroundColor: color }, animStyle]} />
    </View>
  );
}

// ─── Mini area card (Volume / Duration) ───────────────────────────────────────
function MiniAreaCard({
  icon, label, value, format, suffix, color, data, labels, valueSuffix, sample,
}: {
  icon: IconName;
  label: string;
  value: number;
  format: (n: number) => string;
  suffix: string;
  color: string;
  data: number[];
  labels: string[];
  valueSuffix?: string;
  /** Example data, drawn faded: pass it only when the user has no workout at all. */
  sample?: number[];
}) {
  const { C } = useTheme();
  const hasData = data.some((v) => v > 0);
  return (
    <View style={[styles.miniCard, { backgroundColor: C.card, borderColor: C.borderSubtle }]}>
      <View style={styles.miniHeader}>
        <Icon name={icon} size={12} color={color} />
        <Text style={[styles.miniLabel, { color }]}>{label}</Text>
      </View>
      <View style={styles.miniValueRow}>
        <AnimatedNumber value={value} format={format} style={[styles.miniValue, { color: C.foreground }]} />
        <Text style={[styles.miniSuffix, { color: C.textMuted }]}> {suffix}</Text>
      </View>
      {hasData ? (
        <View style={{ marginTop: 4, marginHorizontal: -2 }}>
          <MiniAreaChart
            data={data}
            labels={labels}
            width={140}
            height={68}
            color={color}
            valueSuffix={valueSuffix}
            tooltipBgColor={C.elevated}
            tooltipTextColor={C.foreground}
          />
        </View>
      ) : sample ? (
        <View style={{ marginTop: 4, marginHorizontal: -2 }}>
          <SampleChart>
            <MiniAreaChart data={sample} width={140} height={68} color={color} />
          </SampleChart>
        </View>
      ) : (
        <View style={styles.noDataMini}>
          <Text style={[styles.noDataText, { color: C.textDim }]}>No data</Text>
        </View>
      )}
    </View>
  );
}

// ─── Stat mini card (Sets / Reps) ─────────────────────────────────────────────
function StatMiniCard({
  icon, label, value, suffix, color, progress, target, format = (n: number) => String(Math.round(n)),
}: {
  icon: IconName;
  label: string;
  value: number;
  suffix: string;
  color: string;
  progress: number;
  target: string;
  format?: (n: number) => string;
}) {
  const { C } = useTheme();
  return (
    <View style={[styles.miniCard, { backgroundColor: C.card, borderColor: C.borderSubtle }]}>
      <View style={styles.miniHeader}>
        <Icon name={icon} size={12} color={color} />
        <Text style={[styles.miniLabel, { color }]}>{label}</Text>
      </View>
      <View style={styles.miniValueRow}>
        <AnimatedNumber value={value} format={format} style={[styles.miniValue, { color: C.foreground }]} />
        <Text style={[styles.miniSuffix, { color: C.textMuted }]}> {suffix}</Text>
      </View>
      <View style={{ marginTop: 6 }}>
        <AnimatedBar progress={progress} color={color} bg={`${color}26`} />
      </View>
      <Text style={[styles.targetText, { color: C.textDim }]}>{target}</Text>
    </View>
  );
}

// ─── Exercise Dropdown ────────────────────────────────────────────────────────
// The open list renders in the root <Portal>, anchored to the button's measured
// window position — NOT as an absolutely-positioned child of the button. On
// Android a child drawn outside its parent's bounds gets no touches at all, so
// the old absolute panel swallowed nothing and every drag went to the page
// ScrollView underneath (the list looked frozen). In the portal the list is a
// top-level view, so its own ScrollView owns the gesture.
function ExerciseDropdown({
  exercises, selected, onSelect,
}: { exercises: string[]; selected: string; onSelect: (n: string) => void }) {
  const { C } = useTheme();
  const { height: winH, width: winW } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const btnRef = useRef<View>(null);

  const openList = useCallback(() => {
    btnRef.current?.measureInWindow((x, y, w, h) => {
      setAnchor({ x, y, w, h });
      setOpen(true);
    });
  }, []);

  // <Portal> has no onRequestClose, so wire the Android hardware back button.
  useEffect(() => {
    if (!open) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setOpen(false);
      return true;
    });
    return () => sub.remove();
  }, [open]);

  // `anchor` is measured once, at open. If the window resizes underneath it
  // (Android split-screen, a foldable unfolding, a resizable desktop window)
  // the stored rect is stale and the list would float away from its button.
  // The app is portrait-locked, so rotation can't cause this, but resize can.
  // Close rather than re-measure: the button may have moved or been laid out
  // off-screen entirely, and reopening re-measures for free.
  useEffect(() => {
    if (open) setOpen(false);
    // Intentionally keyed on the window size alone. Including `open` would
    // slam it shut on the same render that opened it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [winW, winH]);

  // Flip above the button when there isn't room below it.
  const gap = 4;
  const spaceBelow = anchor ? winH - insets.bottom - (anchor.y + anchor.h) - gap : 0;
  const spaceAbove = anchor ? anchor.y - insets.top - gap : 0;
  const dropUp = anchor != null && spaceBelow < 160 && spaceAbove > spaceBelow;
  const listMaxH = Math.min(280, Math.max(0, dropUp ? spaceAbove : spaceBelow));

  return (
    // The ref lives on the wrapper View, not the TouchableOpacity: only a host
    // view is guaranteed to expose measureInWindow.
    <View ref={btnRef} style={styles.dropdownWrap} collapsable={false}>
      <TouchableOpacity
        onPress={() => (open ? setOpen(false) : openList())}
        style={[styles.dropdownBtn, { backgroundColor: C.muted, borderColor: C.border }]}
      >
        <Text style={[styles.dropdownText, { color: C.foreground }]} numberOfLines={1}>
          {selected || 'Select exercise...'}
        </Text>
        <Icon name={open ? 'chevron-up' : 'chevron-down'} size={14} color={C.textMuted} />
      </TouchableOpacity>

      <Portal>
        {open && anchor && (
          <>
            {/* Tap-outside backdrop. Transparent, but it must catch the touch
                so a tap elsewhere closes the list instead of hitting the page. */}
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={() => setOpen(false)}
            />
            <View
              style={[
                styles.dropdownList,
                {
                  backgroundColor: C.elevated,
                  borderColor: C.border,
                  left: Math.max(Spacing.md, Math.min(anchor.x, winW - anchor.w - Spacing.md)),
                  width: anchor.w,
                  maxHeight: listMaxH,
                  ...(dropUp
                    ? { bottom: winH - anchor.y + gap }
                    : { top: anchor.y + anchor.h + gap }),
                },
                Shadow.elevated,
              ]}
            >
              {exercises.length === 0 ? (
                <Text style={[styles.dropdownEmpty, { color: C.textMuted }]}>No exercises found</Text>
              ) : (
                <ScrollView nestedScrollEnabled bounces={false}>
                  {exercises.map((ex) => (
                    <TouchableOpacity
                      key={ex}
                      onPress={() => { onSelect(ex); setOpen(false); }}
                      style={[styles.dropdownItem, { borderBottomColor: C.border }, ex === selected && { backgroundColor: C.primarySubtle }]}
                    >
                      <Text style={[styles.dropdownItemText, { color: ex === selected ? C.accentText : C.foreground, fontWeight: ex === selected ? FontWeight.semibold : FontWeight.regular }]}>
                        {ex}
                      </Text>
                      {ex === selected && <Icon name="check" size={14} color={C.accentText} />}
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              )}
            </View>
          </>
        )}
      </Portal>
    </View>
  );
}

// ─── Segmented Toggle ─────────────────────────────────────────────────────────
function SegmentedToggle({
  options, selected, onSelect,
}: { options: { key: string; label: string }[]; selected: string; onSelect: (v: string) => void }) {
  const { C } = useTheme();
  return (
    <View style={[styles.segWrap, { backgroundColor: C.muted }]}>
      {options.map((opt) => (
        <TouchableOpacity
          key={opt.key}
          onPress={() => onSelect(opt.key)}
          style={[styles.segPill, selected === opt.key && { backgroundColor: C.primary }]}
        >
          <Text style={[
            styles.segText,
            { color: selected === opt.key ? C.primaryFg : C.textSecondary },
          ]}>
            {opt.label}
          </Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

// ─── Bottom drawer (reusable) ─────────────────────────────────────────────────
function BottomDrawer({
  visible, onClose, children,
}: { visible: boolean; onClose: () => void; children: React.ReactNode }) {
  const { C } = useTheme();
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [kbHeight, setKbHeight] = useState(0);

  // Transform-driven slide — see useSheetSlide for why this can't be
  // Reanimated's entering/exiting (they would pin the keyboard lift below).
  const { mounted, slide } = useSheetSlide(visible);

  // <Portal> has no onRequestClose, so wire the Android hardware back button.
  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [visible, onClose]);

  // Track keyboard height on both platforms. On iOS the Modal does not resize,
  // so we lift the sheet via marginBottom. On Android the Activity's adjustResize
  // shifts the Save button above the keyboard, but useWindowDimensions().height
  // does NOT shrink inside a Modal — so without subtracting kbHeight from
  // maxHeight, the drawer renders at its full (unshrunk) maxHeight and its top
  // overflows above the visible window.
  useEffect(() => {
    if (!visible) { setKbHeight(0); return; }
    const showEvt = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvt = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvt, (e) => {
      setKbHeight(keyboardCover(e));
    });
    const hideSub = Keyboard.addListener(hideEvt, () => setKbHeight(0));
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [visible]);

  const sheetMaxHeight = (height - kbHeight) * 0.9;

  return (
    <Portal>
      {mounted && (
      <View collapsable={false} style={{ flex: 1, justifyContent: 'flex-end' }} pointerEvents={visible ? 'auto' : 'none'}>
        {/* Backdrop tracks `visible`, so it clears the moment the sheet is
            dismissed instead of lingering through the slide-out. */}
        {visible && (
          <Pressable style={[StyleSheet.absoluteFillObject, { backgroundColor: C.overlay }]} onPress={onClose} />
        )}
        <SheetView
          slide={slide}
          style={[
            styles.drawerSheet,
            {
              // Lift above the keyboard: this sheet renders in the app's own
              // window via <Portal>, which is not resized for the keyboard.
              marginBottom: kbHeight,
              maxHeight: sheetMaxHeight,
              backgroundColor: C.elevated,
              borderColor: C.border,
              // Flush to the screen bottom now (Portal), so clear the gesture bar.
              paddingBottom: insets.bottom,
            },
          ]}
        >
          {/* Plain View — a Pressable here would steal pan gestures from any
              ScrollView in {children}, breaking scroll inside the drawer. */}
          <View style={{ flexShrink: 1 }}>
            <View style={[styles.drawerHandle, { backgroundColor: C.handle }]} />
            {children}
          </View>
        </SheetView>
      </View>
      )}
    </Portal>
  );
}

// ─── Add Entry Modal ──────────────────────────────────────────────────────────
function AddEntryModal({
  visible, onClose, title, label, unit, unitKind, initial, color, icon, onSave,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  label: string;
  unit: string;
  /** Set for a number with a unit choice: the unit in the box can be switched. */
  unitKind?: UnitKind;
  initial: string;
  color: string;
  icon: IconName;
  onSave: (value: number) => void;
}) {
  const { C } = useTheme();
  const [value, setValue] = useState(initial);
  // Seeded from `initial` when the drawer opens, and again if `initial` lands
  // later (the log can still be loading when a weigh-in link opens it), but
  // never over a number the user has started typing.
  const edited = useRef(false);
  useEffect(() => {
    if (visible) { edited.current = false; setValue(initial); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);
  useEffect(() => {
    if (visible && !edited.current) setValue(initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial]);
  const onChange = (v: string) => { edited.current = true; setValue(v); };
  // A unit switched with the box open: a typed number follows it (one that was
  // only prefilled comes back through `initial`).
  const boxUnit = useRef(unit);
  useEffect(() => {
    const from = boxUnit.current;
    boxUnit.current = unit;
    if (from !== unit && edited.current && unitKind === 'body') setValue((v) => liftTextIn(v, from as WeightUnit, unit as WeightUnit));
  }, [unit, unitKind]);

  const submit = () => {
    const num = typedNumber(value);
    if (isNaN(num) || num <= 0) return;
    onSave(num);
    onClose();
  };

  return (
    <BottomDrawer visible={visible} onClose={onClose}>
      <View style={styles.addHeader}>
        <View style={[styles.addIcon, { backgroundColor: `${color}26` }]}>
          <Icon name={icon} size={16} color={color} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[styles.addTitle, { color: C.foreground }]}>{title}</Text>
          <Text style={[styles.addSub, { color: C.textMuted }]}>{formatDateLong(new Date().toISOString())}</Text>
        </View>
        <TouchableOpacity onPress={onClose} style={[styles.closeBtn, { backgroundColor: C.closeBtn }]}>
          <Icon name="x" size={15} color={C.foreground} />
        </TouchableOpacity>
      </View>
      <View style={{ paddingHorizontal: Spacing.xl, paddingBottom: Spacing.xl }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={[styles.fieldLabel, { color: C.textMuted }]}>{label} ({unit})</Text>
          {unitKind && <UnitSwitch kind={unitKind} surface="log_weight" />}
        </View>
        <SheetTextInput
          value={value}
          onChangeText={onChange}
          keyboardType="decimal-pad"
          placeholder={`0 ${unit}`}
          placeholderTextColor={C.textDim}
          autoFocus={Platform.OS === 'ios'}
          style={[styles.textInput, { backgroundColor: C.muted, borderColor: C.border, color: C.foreground }]}
        />
        <TouchableOpacity
          onPress={submit}
          style={[styles.saveBtn, { backgroundColor: C.accent }]}
          activeOpacity={0.8}
        >
          <Icon name="check" size={14} color={C.primaryFg} />
          <Text style={[styles.saveBtnText, { color: C.primaryFg }]}>Save Entry</Text>
        </TouchableOpacity>
      </View>
    </BottomDrawer>
  );
}

// ─── History Drawer ───────────────────────────────────────────────────────────
function HistoryDrawer({
  visible, onClose, title, entries, unit, color, icon, onDelete,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  entries: { date: string; value: number }[];
  unit: string;
  color: string;
  icon: IconName;
  onDelete: (date: string) => void;
}) {
  const { C } = useTheme();
  const reversed = [...entries].reverse();
  return (
    <BottomDrawer visible={visible} onClose={onClose}>
      <View style={styles.addHeader}>
        <View style={[styles.addIcon, { backgroundColor: `${color}26` }]}>
          <Icon name={icon} size={16} color={color} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[styles.addTitle, { color: C.foreground }]}>{title}</Text>
          <Text style={[styles.addSub, { color: C.textMuted }]}>{entries.length} entries logged</Text>
        </View>
        <TouchableOpacity onPress={onClose} style={[styles.closeBtn, { backgroundColor: C.closeBtn }]}>
          <Icon name="x" size={15} color={C.foreground} />
        </TouchableOpacity>
      </View>
      <ScrollView
        style={{ maxHeight: 400 }}
        contentContainerStyle={{ paddingHorizontal: Spacing.xl, paddingBottom: 32, gap: 8 }}
        showsVerticalScrollIndicator={false}
      >
        {reversed.map((entry, i) => {
          const prev = i < reversed.length - 1 ? reversed[i + 1] : null;
          const diff = prev ? entry.value - prev.value : 0;
          return (
            <View key={entry.date} style={[styles.historyRow, { backgroundColor: C.muted, borderColor: C.borderSubtle }]}>
              <Text style={[styles.historyDate, { color: C.textSecondary }]}>
                {formatDateLong(entry.date)}
              </Text>
              <View style={styles.historyRight}>
                {diff !== 0 && (
                  <View style={[styles.diffBadge, { backgroundColor: diff > 0 ? 'rgba(212,87,78,0.15)' : 'rgba(16,185,129,0.15)' }]}>
                    <Text style={[styles.diffText, { color: diff > 0 ? C.dangerText : C.successText }]}>
                      {diff > 0 ? '+' : ''}{diff.toFixed(1)}
                    </Text>
                  </View>
                )}
                <Text style={[styles.historyValue, { color: C.foreground }]}>
                  {entry.value}<Text style={[styles.historyUnit, { color: C.textMuted }]}> {unit}</Text>
                </Text>
                <TouchableOpacity onPress={() => onDelete(entry.date)} style={[styles.deleteBtn, { backgroundColor: C.closeBtn }]}>
                  <Icon name="minus" size={10} color={C.textMuted} />
                </TouchableOpacity>
              </View>
            </View>
          );
        })}
      </ScrollView>
    </BottomDrawer>
  );
}

// ─── Trend Card (Weight / Body Fat) ───────────────────────────────────────────
function TrendCard({
  title, icon, color, unit, log, ready, goal, chartWidth, onAdd, onDelete, onRefreshLog,
}: {
  title: string;
  icon: IconName;
  color: string;
  unit: string;
  log: { date: string; value: number }[];
  /** The log was read: until then an empty one shows no example. */
  ready: boolean;
  goal?: number | null;
  chartWidth: number;
  onAdd: () => void;
  onDelete: (date: string) => void;
  onRefreshLog: () => void;
}) {
  const { C } = useTheme();
  const [historyOpen, setHistoryOpen] = useState(false);
  const sorted = useMemo(() => [...log].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()), [log]);
  const latest = sorted[sorted.length - 1];
  const first = sorted[0];
  const diff = sorted.length >= 2 ? latest.value - first.value : 0;
  const hasChart = sorted.length >= 2;
  const data = sorted.map((e) => e.value);
  const labels = sorted.map((e) => formatDateShort(e.date));

  return (
    <>
      <View style={[styles.bigCard, { backgroundColor: C.card, borderColor: C.borderSubtle }]}>
        <View style={styles.trendHeader}>
          <View style={styles.trendHeaderLeft}>
            <Icon name={icon} size={14} color={color} />
            <Text style={[styles.trendTitle, { color: C.foreground }]}>{title}</Text>
          </View>
          <View style={styles.trendHeaderRight}>
            {sorted.length === 0 ? null : (
              <>
                {diff !== 0 && (
                  <Text style={[styles.diffText, { color: diff > 0 ? C.dangerText : C.successText, fontWeight: FontWeight.medium }]}>
                    {diff > 0 ? '+' : ''}{diff.toFixed(1)} {unit}
                  </Text>
                )}
                <Text style={[styles.trendLatest, { color: C.foreground }]}>
                  {latest.value}<Text style={[styles.trendUnit, { color: C.textMuted }]}> {unit}</Text>
                </Text>
              </>
            )}
            <TouchableOpacity onPress={onAdd} style={[styles.plusBtn, { backgroundColor: `${color}26` }]}>
              <Icon name="plus" size={14} color={color} />
            </TouchableOpacity>
          </View>
        </View>

        {sorted.length === 0 ? (
          <View style={styles.sampleWrap}>
            <SampleChart pending={!ready} hint="Tap + now and then to see your line.">
              <MiniAreaChart data={SAMPLE_BODY_FAT} width={chartWidth} height={120} color={color} />
            </SampleChart>
          </View>
        ) : hasChart ? (
          <View style={{ marginTop: 8 }}>
            <MiniAreaChart
              data={data}
              labels={labels}
              width={chartWidth}
              height={120}
              color={color}
              valueSuffix={unit}
              tooltipBgColor={C.elevated}
              tooltipTextColor={C.foreground}
            />
            {goal != null && (
              <Text style={[styles.goalLabel, { color: C.warningText }]}>Goal: {goal} {unit}</Text>
            )}
          </View>
        ) : (
          <View style={styles.sampleWrap}>
            <SampleChart hint="Log another day to see your line.">
              <MiniAreaChart data={SAMPLE_BODY_FAT} width={chartWidth} height={120} color={color} />
            </SampleChart>
          </View>
        )}

        {sorted.length > 0 && (
          <TouchableOpacity
            onPress={() => setHistoryOpen(true)}
            style={[styles.showHistoryBtn, { borderTopColor: C.borderSubtle }]}
          >
            <Icon name="calendar" size={10} color={C.accentText} />
            <Text style={[styles.showHistoryText, { color: C.accentText }]}>
              Show history ({sorted.length})
            </Text>
          </TouchableOpacity>
        )}
      </View>

      <HistoryDrawer
        visible={historyOpen}
        onClose={() => setHistoryOpen(false)}
        title={`${title} History`}
        entries={sorted}
        unit={unit}
        color={color}
        icon={icon}
        onDelete={(date) => { onDelete(date); onRefreshLog(); }}
      />
    </>
  );
}

// ─── Weight Trend Card ────────────────────────────────────────────────────────

/**
 * Today's local day as a dayIndex. Moves at local midnight (by the calendar,
 * not 24 h) and again when the app comes back, so an open screen never keeps
 * yesterday.
 */
function useLocalDayIndex(): number {
  const read = () => dayIndex(`${localDayISO()}T00:00:00.000Z`); // a date-only day, read as itself
  const [day, setDay] = useState(read);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { setDay(read()); arm(); }, msToNextLocalDay() + 1000);
    };
    arm();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') { setDay(read()); arm(); }
    });
    return () => { clearTimeout(timer); sub.remove(); };
  }, []);
  return day;
}

// The 7-day average, the weekly pace in the goal's colors, and the gap to the
// goal (numbers: lib/weightTrend.ts, chart: components/ui/WeightTrendChart.tsx).
function WeightTrendCard({
  unit, log, ready, goal, chartWidth, onAdd, onDelete,
}: {
  unit: WeightUnit;
  log: { date: string; value: number }[];
  /** The log was read: until then an empty one shows no example. */
  ready: boolean;
  goal: number | null;
  chartWidth: number;
  onAdd: () => void;
  onDelete: (date: string) => void;
}) {
  const { C } = useTheme();
  // The same colour as the other graphs: white on dark, near-black on light.
  // Green or red is kept for the pace pill, where it means good or bad.
  const color = C.primary;
  const [historyOpen, setHistoryOpen] = useState(false);
  // Same day rule as the chart (dayIndex), then time, so the header value is the last chart point.
  const sorted = useMemo(
    // Unreadable dates and values drop out here, so the header, history and chart use the same rows.
    () => log.filter((e) => Number.isFinite(e.value) && Number.isFinite(dayIndex(e.date))).sort((a, b) => dayIndex(a.date) - dayIndex(b.date) || new Date(a.date).getTime() - new Date(b.date).getTime()),
    [log],
  );
  const trend = useMemo(() => weightTrend(sorted), [sorted]);
  const latest = sorted[sorted.length - 1];
  const today = useLocalDayIndex();
  const daysSince = trend.points.length > 0 ? today - trend.points[trend.points.length - 1].day : 0;
  const stale = daysSince >= 7;
  // A pace from weigh-ins a week or more old is not "now": hide it until the next weigh-in.
  const pace = stale ? null : trend.weeklyRate;
  const paceRounded = pace == null ? 0 : Math.sign(pace) * (Math.round(Math.abs(pace) * 10) / 10); // the arrow follows the number shown
  const dir = goalDirection(goal, trend.latestAvg, unit);
  const gap = goal != null && trend.latestAvg != null ? goal - trend.latestAvg : null;
  const tone = paceTone(pace, dir, unit, gap);
  const toneColor = tone === 'good' ? C.successText : tone === 'bad' ? C.dangerText : C.textMuted;
  const one = (v: number) => (Math.round(v * 10) / 10).toFixed(1);
  // Sign from the rounded number, so -0.04 reads "0.0", not "−0.0".
  const signed = (v: number) => {
    const r = one(Math.abs(v));
    return (r === '0.0' ? '' : v > 0 ? '+' : '−') + r;
  };
  const toGo = goal != null && trend.latestAvg != null ? Math.abs(goal - trend.latestAvg) : null;
  // The chart's period (the numbers above it always use all the weigh-ins).
  const [period, setPeriod] = useState<Period>('3M');
  const shown = useMemo(() => inPeriod(trend.points, period, today), [trend.points, period, today]);
  const change = periodChange(shown);
  const changeTone = paceTone(periodRate(shown), dir, unit, gap);
  const changeColor = changeTone === 'good' ? C.successText : changeTone === 'bad' ? C.dangerText : C.textMuted;

  return (
    <>
      <View style={[styles.bigCard, { backgroundColor: C.card, borderColor: C.borderSubtle }]}>
        <View style={styles.trendHeader}>
          <View style={styles.trendHeaderLeft}>
            <Icon name="trending-up" size={14} color={color} />
            <Text style={[styles.trendTitle, { color: C.foreground }]}>Weight</Text>
            <UnitSwitch kind="body" surface="analytics_weight" />
          </View>
          <TouchableOpacity onPress={onAdd} style={[styles.plusBtn, { backgroundColor: `${color}26` }]} accessibilityLabel="Log weight">
            <Icon name="plus" size={14} color={color} />
          </TouchableOpacity>
        </View>

        {trend.latestAvg == null ? (
          <View style={styles.sampleWrap}>
            <SampleChart pending={!ready} hint="Tap + to weigh in and start your line.">
              <MiniAreaChart data={sampleWeight(null)} width={chartWidth} height={120} color={color} />
            </SampleChart>
          </View>
        ) : (
          <>
            {/* One big number (the 7-day average), one colored pill (pace, or how old the data is). */}
            <View style={styles.wHero}>
              <View>
                <Text style={[styles.wHeroValue, { color: C.foreground }]}>
                  {one(trend.latestAvg!)}<Text style={[styles.wHeroUnit, { color: C.textMuted }]}> {unit}</Text>
                </Text>
                <Text style={[styles.wHeroLabel, { color: C.textDim }]}>7-day average</Text>
              </View>
              {stale ? (
                <View style={[styles.wPill, { backgroundColor: `${C.warningText}1f` }]}>
                  <Icon name="clock" size={11} color={C.warningText} />
                  <Text style={[styles.wPillText, { color: C.warningText }]}>{daysSince}d ago</Text>
                </View>
              ) : pace != null ? (
                <View style={[styles.wPill, { backgroundColor: tone === 'neutral' ? C.elevated : `${toneColor}1f` }]}>
                  <Icon
                    name={paceRounded < 0 ? 'arrow-down-right' : paceRounded > 0 ? 'arrow-up-right' : 'minus'}
                    size={11}
                    color={toneColor}
                  />
                  <Text style={[styles.wPillText, { color: toneColor }]}>{one(Math.abs(pace))} {unit}/wk</Text>
                </View>
              ) : null}
            </View>

            {goal != null && toGo != null && (
              <View style={styles.wGoalRow}>
                <Icon name="flag" size={10} color={C.warningText} />
                <Text style={[styles.wGoalText, { color: C.textMuted }]}>
                  {dir === 'hold' ? `At your ${one(goal)} ${unit} goal` : `${one(toGo)} ${unit} to ${one(goal)}`}
                </Text>
              </View>
            )}

            {trend.points.length >= 2 && (
              <View style={styles.wPeriodRow}>
                <SegmentedToggle
                  options={PERIODS.map((p) => ({ key: p, label: p === 'ALL' ? 'All' : p }))}
                  selected={period}
                  onSelect={(p) => setPeriod(p as Period)}
                />
                {change != null && (
                  <Text style={[styles.wPeriodChange, { color: changeColor }]}>{signed(change)} {unit}</Text>
                )}
              </View>
            )}

            {trend.points.length >= 2 && shown.length < 2 ? (
              <Text style={[styles.emptyHint, { color: C.textDim, marginVertical: 28 }]}>
                Not enough weigh-ins here
              </Text>
            ) : trend.points.length >= 2 ? (
              <View style={{ marginTop: 8 }}>
                <WeightTrendChart
                  points={shown}
                  endDay={today}
                  width={chartWidth}
                  unit={unit}
                  goal={goal}
                  color={color}
                  goalColor={C.warningText}
                  gridColor={C.borderSubtle}
                  labelColor={C.textDim}
                  tooltipBg={C.elevated}
                  tooltipText={C.foreground}
                />
              </View>
            ) : (
              <View style={styles.sampleWrap}>
                <SampleChart hint="Log another day to see your line.">
                  <MiniAreaChart data={sampleWeight(dir)} width={chartWidth} height={120} color={color} />
                </SampleChart>
              </View>
            )}
          </>
        )}

        {sorted.length > 0 && (
          <TouchableOpacity
            onPress={() => setHistoryOpen(true)}
            style={[styles.showHistoryBtn, { borderTopColor: C.borderSubtle }]}
          >
            <Icon name="calendar" size={10} color={C.accentText} />
            <Text style={[styles.showHistoryText, { color: C.accentText }]}>
              Show history ({sorted.length})
            </Text>
          </TouchableOpacity>
        )}
      </View>

      <HistoryDrawer
        visible={historyOpen}
        onClose={() => setHistoryOpen(false)}
        title="Weight Trend History"
        entries={sorted}
        unit={unit}
        color={color}
        icon="trending-up"
        onDelete={onDelete}
      />
    </>
  );
}

// ─── Body Measurements Card ───────────────────────────────────────────────────
type MeasurementKey = keyof Omit<MeasurementEntry, 'id' | 'date'>;

interface MeasurementField {
  key: MeasurementKey;
  label: string;
  shortLabel: string;
  color: string;
  group: 'Upper Body' | 'Arms' | 'Core' | 'Legs';
}

const MEASUREMENT_FIELDS: MeasurementField[] = [
  { key: 'chest', label: 'Chest', shortLabel: 'Chest', color: Colors.danger, group: 'Upper Body' },
  { key: 'shoulders', label: 'Shoulders', shortLabel: 'Shoulders', color: '#f97316', group: 'Upper Body' },
  { key: 'neck', label: 'Neck', shortLabel: 'Neck', color: '#64748b', group: 'Upper Body' },
  { key: 'bicepL', label: 'Bicep (L)', shortLabel: 'Bicep L', color: '#06b6d4', group: 'Arms' },
  { key: 'bicepR', label: 'Bicep (R)', shortLabel: 'Bicep R', color: '#0ea5e9', group: 'Arms' },
  { key: 'forearmL', label: 'Forearm (L)', shortLabel: 'Forearm L', color: '#8b5cf6', group: 'Arms' },
  { key: 'forearmR', label: 'Forearm (R)', shortLabel: 'Forearm R', color: '#a855f7', group: 'Arms' },
  { key: 'waist', label: 'Waist', shortLabel: 'Waist', color: '#f59e0b', group: 'Core' },
  { key: 'hips', label: 'Hips', shortLabel: 'Hips', color: '#eab308', group: 'Core' },
  { key: 'thighL', label: 'Thigh (L)', shortLabel: 'Thigh L', color: '#10b981', group: 'Legs' },
  { key: 'thighR', label: 'Thigh (R)', shortLabel: 'Thigh R', color: '#34d399', group: 'Legs' },
  { key: 'calfL', label: 'Calf (L)', shortLabel: 'Calf L', color: '#84cc16', group: 'Legs' },
  { key: 'calfR', label: 'Calf (R)', shortLabel: 'Calf R', color: '#a3e635', group: 'Legs' },
];

const MEASUREMENT_GROUPS: MeasurementField['group'][] = ['Upper Body', 'Arms', 'Core', 'Legs'];

function makeId() {
  return `${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function MeasurementHistoryDrawer({
  visible, onClose, data, onDelete,
}: {
  visible: boolean;
  onClose: () => void;
  data: MeasurementsData;
  onDelete: (id: string) => void;
}) {
  const { C } = useTheme();
  const [confirmId, setConfirmId] = useState<string | null>(null);
  useEffect(() => { if (!visible) setConfirmId(null); }, [visible]);

  return (
    <BottomDrawer visible={visible} onClose={onClose}>
      <View style={styles.addHeader}>
        <View style={[styles.addIcon, { backgroundColor: C.muted }]}>
          <Icon name="calendar" size={16} color={C.textSecondary} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[styles.addTitle, { color: C.foreground }]}>Measurement History</Text>
          <Text style={[styles.addSub, { color: C.textMuted }]}>{data.entries.length} entries logged</Text>
        </View>
        <TouchableOpacity onPress={onClose} style={[styles.closeBtn, { backgroundColor: C.closeBtn }]}>
          <Icon name="x" size={15} color={C.foreground} />
        </TouchableOpacity>
      </View>
      <ScrollView
        style={{ flexGrow: 0, flexShrink: 1, maxHeight: 480 }}
        contentContainerStyle={{ paddingHorizontal: Spacing.xl, paddingBottom: 32, gap: 10 }}
        showsVerticalScrollIndicator={true}
        nestedScrollEnabled
      >
        {data.entries.map((entry) => {
          const filled = MEASUREMENT_FIELDS.filter((f) => entry[f.key] !== undefined);
          return (
            <View key={entry.id} style={[styles.mEntryCard, { backgroundColor: C.muted, borderColor: C.borderSubtle }]}>
              <View style={styles.mEntryHead}>
                <Text style={[styles.mEntryDate, { color: C.foreground }]}>
                  {formatDateLong(entry.date)}
                </Text>
                {confirmId === entry.id ? (
                  <View style={{ flexDirection: 'row', gap: 6 }}>
                    <TouchableOpacity
                      onPress={() => setConfirmId(null)}
                      style={[styles.mConfirmBtn, { backgroundColor: C.closeBtn }]}
                      hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                      accessibilityRole="button"
                      accessibilityLabel="Cancel delete"
                    >
                      <Icon name="x" size={12} color={C.foreground} />
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => { onDelete(entry.id); setConfirmId(null); }}
                      style={[styles.mConfirmBtn, { backgroundColor: 'rgba(212,87,78,0.20)' }]}
                      hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                      accessibilityRole="button"
                      accessibilityLabel="Confirm delete measurement"
                    >
                      <Icon name="trash-2" size={12} color={Colors.danger} />
                    </TouchableOpacity>
                  </View>
                ) : (
                  <TouchableOpacity
                    onPress={() => setConfirmId(entry.id)}
                    style={[styles.mConfirmBtn, { backgroundColor: 'transparent' }]}
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                    accessibilityRole="button"
                    accessibilityLabel="Delete measurement"
                  >
                    <Icon name="trash-2" size={12} color={C.textDim} />
                  </TouchableOpacity>
                )}
              </View>
              <View style={styles.mEntryGrid}>
                {filled.map((f) => (
                  <View key={f.key} style={styles.mEntryCell}>
                    <View style={[styles.mDot, { backgroundColor: f.color }]} />
                    <Text style={[styles.mCellLabel, { color: C.textMuted }]} numberOfLines={1}>{f.shortLabel}</Text>
                    <Text style={[styles.mCellValue, { color: C.foreground }]}>
                      {entry[f.key]}
                      <Text style={[styles.mCellUnit, { color: C.textDim }]}> {data.unit}</Text>
                    </Text>
                  </View>
                ))}
              </View>
            </View>
          );
        })}
      </ScrollView>
    </BottomDrawer>
  );
}

function LogMeasurementsDrawer({
  visible, onClose, unit, lastEntry, onSave,
}: {
  visible: boolean;
  onClose: () => void;
  unit: 'cm' | 'in';
  lastEntry?: MeasurementEntry;
  onSave: (entry: MeasurementEntry) => void;
}) {
  const { C } = useTheme();
  const { height: winH } = useWindowDimensions();
  const [date, setDate] = useState(localDayISO());
  const [values, setValues] = useState<Record<string, string>>({});

  useEffect(() => {
    if (visible) {
      const prefill: Record<string, string> = {};
      if (lastEntry) {
        MEASUREMENT_FIELDS.forEach((f) => {
          const v = lastEntry[f.key];
          if (v !== undefined) prefill[f.key] = String(v);
        });
      }
      setValues(prefill);
      setDate(localDayISO());
    }
  }, [visible, lastEntry]);

  const canSave = Object.values(values).some((v) => typedNumber(v) > 0);

  const submit = () => {
    if (!canSave) return;
    const entry: MeasurementEntry = {
      id: makeId(),
      date: new Date(date).toISOString(),
    };
    MEASUREMENT_FIELDS.forEach((f) => {
      const v = typedNumber(values[f.key]);
      if (v > 0) (entry as any)[f.key] = v;
    });
    onSave(entry);
    onClose();
  };

  return (
    <BottomDrawer visible={visible} onClose={onClose}>
      <View style={styles.addHeader}>
        <View style={[styles.addIcon, { backgroundColor: C.muted }]}>
          <Icon name="maximize-2" size={16} color={C.textSecondary} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[styles.addTitle, { color: C.foreground }]}>Log Measurements</Text>
          <Text style={[styles.addSub, { color: C.textMuted }]}>Fill in what you measured ({unit})</Text>
        </View>
        <TouchableOpacity onPress={onClose} style={[styles.closeBtn, { backgroundColor: C.closeBtn }]}>
          <Icon name="x" size={15} color={C.foreground} />
        </TouchableOpacity>
      </View>
      <ScrollView
        style={{ flexGrow: 0, flexShrink: 1, maxHeight: winH * 0.65 }}
        contentContainerStyle={{ paddingHorizontal: Spacing.xl, paddingBottom: 16 }}
        showsVerticalScrollIndicator={true}
        nestedScrollEnabled
        keyboardShouldPersistTaps="handled"
      >
        <Text style={[styles.mGroupLabel, { color: C.textMuted, marginBottom: 6 }]}>Date</Text>
        <SheetTextInput
          value={date}
          onChangeText={setDate}
          placeholder="YYYY-MM-DD"
          placeholderTextColor={C.textDim}
          style={[styles.mDateInput, { backgroundColor: C.muted, borderColor: C.border, color: C.foreground }]}
        />

        {MEASUREMENT_GROUPS.map((group) => (
          <View key={group} style={{ marginTop: Spacing.lg }}>
            <Text style={[styles.mGroupLabel, { color: C.textDim }]}>{group}</Text>
            <View style={{ gap: 8, marginTop: 8 }}>
              {MEASUREMENT_FIELDS.filter((f) => f.group === group).map((f) => (
                <View key={f.key} style={styles.mInputRow}>
                  <View style={[styles.mDot, { backgroundColor: f.color }]} />
                  <Text style={[styles.mInputLabel, { color: C.foreground }]} numberOfLines={1}>{f.label}</Text>
                  <View style={{ flex: 1 }}>
                    <SheetTextInput
                      value={values[f.key] || ''}
                      onChangeText={(t) => setValues((p) => ({ ...p, [f.key]: t }))}
                      keyboardType="decimal-pad"
                      placeholder="—"
                      placeholderTextColor={C.textDim}
                      style={[
                        styles.mInput,
                        {
                          backgroundColor: C.muted,
                          borderColor: values[f.key] ? `${f.color}66` : C.border,
                          color: C.foreground,
                        },
                      ]}
                    />
                    <Text style={[styles.mInputUnit, { color: C.textDim }]}>{unit}</Text>
                  </View>
                </View>
              ))}
            </View>
          </View>
        ))}
      </ScrollView>
      <View style={{ paddingHorizontal: Spacing.xl, paddingTop: Spacing.md, paddingBottom: Spacing.xl, borderTopWidth: 1, borderTopColor: C.borderSubtle }}>
        <TouchableOpacity
          onPress={submit}
          disabled={!canSave}
          style={[styles.saveBtn, { backgroundColor: C.accent, opacity: canSave ? 1 : 0.4 }]}
          activeOpacity={0.8}
        >
          <Icon name="check" size={14} color={C.primaryFg} />
          <Text style={[styles.saveBtnText, { color: C.primaryFg }]}>Save Measurements</Text>
        </TouchableOpacity>
      </View>
    </BottomDrawer>
  );
}

function BodyMeasurementsCard({ chartWidth }: { chartWidth: number }) {
  const { C } = useTheme();
  const supabase = useSupabaseClient();
  const { user, isLoaded: clerkLoaded } = useClerkUser();
  const isGuestSession = useIsGuestSession();
  const signedIn = !isGuestSession && !!user?.id;
  const [data, setData] = useState<MeasurementsData>({ entries: [], unit: 'cm' });
  // Set once the entries were read, so the example never flashes before them.
  const [ready, setReady] = useState(false);
  const [selectedKey, setSelectedKey] = useState<MeasurementKey>('chest');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);

  // Signed in: entries live in body_measurements (cm) and are shown in the
  // person's cm/in choice. Guests keep the device list, in the unit it was
  // typed in. The first signed-in load uploads that list.
  const serverLog = (unit: 'cm' | 'in') => serverMeasurementLog(supabase, user!.id, unit);
  const unit = tapeUnit(useUnits().length);
  const load = useCallback(async () => {
    const entries = signedIn ? await serverLog(unit).load() : await loadMeasurementsIn(unit);
    setData({ entries: entries as MeasurementEntry[], unit });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn, supabase, user?.id, unit]);

  useEffect(() => {
    if (!clerkLoaded) return;
    load().catch(() => {}).finally(() => setReady(true));
    // Also saved with a progress photo: this tab stays built, so it reads again.
    return onBodyLogEvent((e) => { if (e.type === 'edit' && e.name === 'measurements') load().catch(() => {}); });
  }, [clerkLoaded, load]);

  /** Guests: change the stored list (in its own unit), then show it again. */
  const updateStored = async (change: (stored: MeasurementsData) => MeasurementEntry[]) => {
    const stored = await loadMeasurements();
    await saveMeasurements({ ...stored, entries: change(stored) });
    await load();
  };

  const addEntry = async (entry: MeasurementEntry) => {
    if (signedIn) {
      // The drawer's date is the picked calendar day.
      const day = legacyDayOf(entry.date) ?? localDayISO();
      const entries = await serverLog(data.unit).save(day, entry as unknown as Record<string, unknown>);
      if (!entries) return;
      track('measurements_logged', {
        field_count: Object.values(entry).filter((v) => typeof v === 'number').length,
        unit: data.unit,
        entry_count_after: entries.length,
      });
      setData({ ...data, entries: entries as MeasurementEntry[] });
      return;
    }
    track('measurements_logged', {
      field_count: Object.values(entry).filter((v) => typeof v === 'number').length,
      unit: data.unit,
      entry_count_after: data.entries.length + 1,
    });
    await updateStored((stored) => [measurementIn(entry, data.unit, stored.unit), ...stored.entries].sort(
      (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
    ));
  };

  const deleteEntry = async (id: string) => {
    if (signedIn) {
      // A server entry's id is its day.
      const entries = await serverLog(data.unit).remove(id);
      setData({ ...data, entries: entries as MeasurementEntry[] });
      return;
    }
    await updateStored((stored) => stored.entries.filter((e) => e.id !== id));
  };

  const latestValues = useMemo(() => {
    const result: Record<string, { current: number; change?: number; totalChange?: number }> = {};
    MEASUREMENT_FIELDS.forEach((f) => {
      const withVal = data.entries.filter((e) => e[f.key] !== undefined);
      if (withVal.length > 0) {
        const current = withVal[0][f.key] as number;
        const previous = withVal.length > 1 ? (withVal[1][f.key] as number) : undefined;
        const first = withVal.length > 1 ? (withVal[withVal.length - 1][f.key] as number) : undefined;
        result[f.key] = {
          current,
          change: previous !== undefined ? Number((current - previous).toFixed(1)) : undefined,
          totalChange: first !== undefined ? Number((current - first).toFixed(1)) : undefined,
        };
      }
    });
    return result;
  }, [data.entries]);

  const selectedField = MEASUREMENT_FIELDS.find((f) => f.key === selectedKey)!;
  const selectedVal = latestValues[selectedKey];

  const chartSeries = useMemo(() => {
    const points = data.entries
      .slice()
      .reverse()
      .filter((e) => e[selectedKey] !== undefined)
      .map((e) => ({ date: e.date, value: e[selectedKey] as number }));
    return {
      data: points.map((p) => p.value),
      labels: points.map((p) => formatDateShort(p.date)),
    };
  }, [data.entries, selectedKey]);

  const hasEntries = data.entries.length > 0;
  const lastEntry = data.entries[0];

  return (
    <View>
      {/* Header: unit toggle + Log button */}
      <View style={styles.mHeaderRow}>
        <UnitSwitch kind="length" label={unit} surface="analytics_measurements" />
        <TouchableOpacity
          onPress={() => setLogOpen(true)}
          style={[styles.mLogBtn, { backgroundColor: C.accent }]}
          activeOpacity={0.8}
        >
          <Icon name="plus" size={12} color={C.primaryFg} />
          <Text style={[styles.mLogBtnText, { color: C.primaryFg }]}>Log</Text>
        </TouchableOpacity>
      </View>

      {!hasEntries ? (
        <View style={[styles.mMainCard, { backgroundColor: C.card, borderColor: C.borderSubtle }]}>
          <SampleChart pending={!ready} hint="Log your chest, waist or arms and see them change.">
            <MiniAreaChart data={SAMPLE_MEASURE} width={chartWidth} height={120} color={C.foreground} />
          </SampleChart>
        </View>
      ) : (
        <View style={[styles.mMainCard, { backgroundColor: C.card, borderColor: C.borderSubtle }]}>
          {/* Dropdown selector */}
          <TouchableOpacity
            onPress={() => setDropdownOpen((v) => !v)}
            style={styles.mSelectorRow}
            activeOpacity={0.7}
          >
            <View style={[styles.mSelectorDot, { backgroundColor: selectedField.color }]} />
            <Text style={[styles.mSelectorLabel, { color: C.foreground }]}>{selectedField.label}</Text>
            {selectedVal && (
              <Text style={[styles.mSelectorValue, { color: C.foreground }]}>
                {selectedVal.current}
                <Text style={[styles.mSelectorUnit, { color: C.textDim }]}> {data.unit}</Text>
              </Text>
            )}
            <Icon name={dropdownOpen ? 'chevron-up' : 'chevron-down'} size={16} color={C.textMuted} />
          </TouchableOpacity>

          {dropdownOpen && (
            <View style={[styles.mDropdownPanel, { backgroundColor: C.muted, borderColor: C.borderSubtle }]}>
              <ScrollView style={{ maxHeight: 240 }} nestedScrollEnabled showsVerticalScrollIndicator={false}>
                {MEASUREMENT_GROUPS.map((group) => {
                  const fields = MEASUREMENT_FIELDS.filter((f) => f.group === group && latestValues[f.key]);
                  if (fields.length === 0) return null;
                  return (
                    <View key={group}>
                      <Text style={[styles.mGroupHeader, { color: C.textDim, borderBottomColor: C.borderSubtle }]}>
                        {group}
                      </Text>
                      {fields.map((f) => {
                        const v = latestValues[f.key];
                        const active = selectedKey === f.key;
                        return (
                          <TouchableOpacity
                            key={f.key}
                            onPress={() => { setSelectedKey(f.key); setDropdownOpen(false); }}
                            style={[
                              styles.mDropdownItem,
                              { borderLeftColor: active ? f.color : 'transparent', backgroundColor: active ? `${f.color}12` : 'transparent' },
                            ]}
                          >
                            <View style={[styles.mDot, { backgroundColor: f.color }]} />
                            <Text style={[styles.mDropdownItemLabel, { color: C.foreground }]} numberOfLines={1}>{f.label}</Text>
                            <Text style={[styles.mDropdownItemValue, { color: C.foreground }]}>{v.current}</Text>
                            {v.change !== undefined && v.change !== 0 && (
                              <Text style={[styles.mDropdownItemChange, { color: v.change > 0 ? C.successText : C.dangerText }]}>
                                {v.change > 0 ? '+' : ''}{v.change}
                              </Text>
                            )}
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  );
                })}
              </ScrollView>
            </View>
          )}

          {/* Stats row */}
          {selectedVal && (
            <View style={styles.mStatsRow}>
              {selectedVal.change !== undefined && selectedVal.change !== 0 && (
                <View style={[styles.mStatBadge, { backgroundColor: selectedVal.change > 0 ? 'rgba(16,185,129,0.12)' : 'rgba(212,87,78,0.12)' }]}>
                  <Icon name={selectedVal.change > 0 ? 'trending-up' : 'trending-down'} size={10} color={selectedVal.change > 0 ? C.successText : C.dangerText} />
                  <Text style={[styles.mStatBadgeText, { color: selectedVal.change > 0 ? C.successText : C.dangerText }]}>
                    {selectedVal.change > 0 ? '+' : ''}{selectedVal.change} last
                  </Text>
                </View>
              )}
              {selectedVal.totalChange !== undefined && selectedVal.totalChange !== 0 && (
                <View style={[styles.mStatBadge, { backgroundColor: selectedVal.totalChange > 0 ? 'rgba(16,185,129,0.12)' : 'rgba(212,87,78,0.12)' }]}>
                  <Icon name={selectedVal.totalChange > 0 ? 'trending-up' : 'trending-down'} size={10} color={selectedVal.totalChange > 0 ? C.successText : C.dangerText} />
                  <Text style={[styles.mStatBadgeText, { color: selectedVal.totalChange > 0 ? C.successText : C.dangerText }]}>
                    {selectedVal.totalChange > 0 ? '+' : ''}{selectedVal.totalChange} total
                  </Text>
                </View>
              )}
              <Text style={[styles.mEntryCount, { color: C.textDim, marginLeft: 'auto' }]}>
                {chartSeries.data.length} {chartSeries.data.length === 1 ? 'entry' : 'entries'}
              </Text>
            </View>
          )}

          {/* Chart */}
          {chartSeries.data.length >= 2 ? (
            <View style={{ marginTop: Spacing.md, marginHorizontal: -4 }}>
              <MiniAreaChart
                data={chartSeries.data}
                labels={chartSeries.labels}
                width={chartWidth}
                height={130}
                color={selectedField.color}
                valueSuffix={data.unit}
                tooltipBgColor={C.elevated}
                tooltipTextColor={C.foreground}
              />
            </View>
          ) : (
            <View style={styles.sampleWrap}>
              <SampleChart hint="Log another day to see your line.">
                <MiniAreaChart data={SAMPLE_MEASURE} width={chartWidth} height={120} color={selectedField.color} />
              </SampleChart>
            </View>
          )}

          {/* Show history */}
          <TouchableOpacity
            onPress={() => setHistoryOpen(true)}
            style={[styles.showHistoryBtn, { borderTopColor: C.borderSubtle }]}
          >
            <Icon name="calendar" size={10} color={C.accentText} />
            <Text style={[styles.showHistoryText, { color: C.accentText }]}>
              Show history ({data.entries.length})
            </Text>
          </TouchableOpacity>
        </View>
      )}

      <LogMeasurementsDrawer
        visible={logOpen}
        onClose={() => setLogOpen(false)}
        unit={data.unit}
        lastEntry={lastEntry}
        onSave={addEntry}
      />
      <MeasurementHistoryDrawer
        visible={historyOpen}
        onClose={() => setHistoryOpen(false)}
        data={data}
        onDelete={deleteEntry}
      />
    </View>
  );
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
function getWeekStart() {
  const now = new Date();
  const day = now.getDay();
  const diff = (day + 6) % 7;
  const start = new Date(now);
  start.setDate(now.getDate() - diff);
  start.setHours(0, 0, 0, 0);
  return start;
}

function get6WeekVolume(workouts: WorkoutRaw[]): { data: number[]; labels: string[] } {
  const weeks: number[] = [];
  const labels: string[] = [];
  for (let i = 5; i >= 0; i--) {
    const start = new Date();
    start.setDate(start.getDate() - start.getDay() + 1 - i * 7);
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setDate(end.getDate() + 7);
    const vol = workouts
      .filter((w) => {
        const t = new Date(w.started_at).getTime();
        return t >= start.getTime() && t < end.getTime();
      })
      .reduce((s, w) => s + (w.total_volume_kg || 0), 0);
    weeks.push(vol);
    labels.push(`W${6 - i}`);
  }
  return { data: weeks, labels };
}

function get7DayDuration(workouts: WorkoutRaw[]): { data: number[]; labels: string[] } {
  const data: number[] = [];
  const labels: string[] = [];
  const today = new Date();
  for (let i = 6; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    const ds = d.toDateString();
    const minutes = workouts
      .filter((w) => new Date(w.started_at).toDateString() === ds)
      .reduce((s, w) => s + (w.duration_seconds || 0), 0) / 60;
    data.push(Math.round(minutes));
    labels.push(['S', 'M', 'T', 'W', 'T', 'F', 'S'][d.getDay()]);
  }
  return { data, labels };
}

// ─── Main Screen ──────────────────────────────────────────────────────────────
function AnalyticsScreen() {
  useRenderCost('analytics');
  useFocusDay(); // the charts count back from today
  const { C } = useTheme();
  // Read from the hook: it is right on the first frame. SafeAreaView's own
  // inset comes one frame late, so a tab's first open drew the title under the clock.
  const safeTop = useSafeAreaInsets().top;
  const { user, isLoaded: clerkLoaded } = useClerkUser();
  const toast = useToast();
  const offerPhoto = useWeighInPhoto();
  const isGuestSession = useIsGuestSession();
  const supabase = useSupabaseClient();
  const { pendingCount, syncedTick } = useSync();
  const { width: winWidth } = useWindowDimensions();
  const bigChartWidth = winWidth - Spacing.xl * 2 - Spacing.lg * 2;
  const [workouts, setWorkouts] = useState<WorkoutRaw[]>([]);
  const [loading, setLoading] = useState(true);
  // Which account's workouts were read, and how it went. The example charts
  // wait for it: "nothing yet" and "not read yet" look the same in `workouts`,
  // and a user with history must never see examples in its place.
  const readFor = isGuestSession ? 'guest' : user?.id ?? '';
  const [workoutsRead, setWorkoutsRead] = useState<{ who: string; state: 'done' | 'failed' } | null>(null);
  const readState = workoutsRead?.who === readFor ? workoutsRead.state : 'reading';
  const markRead = useCallback((who: string, state: 'done' | 'failed') => {
    // A failed re-read does not undo a good one.
    setWorkoutsRead((prev) => (prev?.who === who && (prev.state === state || prev.state === 'done') ? prev : { who, state }));
  }, []);

  const [selectedExercise, setSelectedExercise] = useState('');
  const [chartMode, setChartMode] = useState<'weight' | 'volume'>('weight');

  // AI Insights
  const [insightsOpen, setInsightsOpen] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [insights, setInsights] = useState<string[]>([]);
  // True only when `insights` came from a successful real coach call (not the
  // local fallback). We cache a real read to avoid re-billing, but a fallback
  // stays retryable.
  const [insightsFromCoach, setInsightsFromCoach] = useState(false);

  // Body stats
  const [weightLog, setWeightLog] = useState<WeightEntry[]>([]);
  const [bodyFatLog, setBodyFatLog] = useState<BodyFatEntry[]>([]);
  // Whose weight and body fat were read (see readFor): an example waits for it.
  const [weightReadFor, setWeightReadFor] = useState<string | null>(null);
  const [bodyFatReadFor, setBodyFatReadFor] = useState<string | null>(null);
  const { goalWeight: ctxGoal, weightUnit, units, ready: basicInfoReady } = useBasicInfo();
  // The goal is stored in kg; the chart draws in the chosen unit.
  const goalWeight = ctxGoal != null && ctxGoal > 0 ? fromKg(ctxGoal, weightUnit) : null;
  const [addWeightOpen, setAddWeightOpen] = useState(false);
  // The Nutrition screen's maintenance row sends people here to weigh in
  // (?logWeight=<stamp>): open the weight log once per stamp, then clear the
  // param so a remount cannot open it again (the stamp ref covers the moment
  // before the cleared param lands). Only once loaded and focused, so the
  // drawer slides up where the user can see it.
  const [logWeight, setLogWeight] = useState<string | undefined>(undefined); // <RouteParam> below
  const weighInAsked = useRef<string | undefined>(undefined);
  const [addBfOpen, setAddBfOpen] = useState(false);
  // Picks the body silhouette in the distribution card. Null just means "not
  // known yet" and falls back to the male drawing — never blocks the card.
  const [profileGender, setProfileGender] = useState<string | null>(null);
  const [shareBodyOpen, setShareBodyOpen] = useState(false);

  // `network: false` repaints from the cache with the queue merged on (a local
  // save); `fresh` skips the shared reads' freshness window (pull to refresh).
  const fetchData = useCallback(async ({ network = true, fresh = false }: { network?: boolean; fresh?: boolean } = {}) => {
    const apply = (list: WorkoutRaw[]) => {
      setWorkouts(list);
      const all = [...new Set(
        list.flatMap((w) => w.workout_sets || []).map((s) => s.exercises?.name).filter(Boolean) as string[]
      )];
      setSelectedExercise((prev) => prev || all[0] || '');
    };

    if (isGuestSession) {
      apply(getGuestWorkoutsDetailed() as any[]);
      setProfileGender(getGuestProfile().gender ?? null);
      markRead('guest', 'done');
      return;
    }

    const clerkId = user?.id;
    // Prepend not-yet-synced workouts so charts include a just-finished offline
    // session, deduped against server rows by client_id.
    const withPending = (base: WorkoutRaw[]): WorkoutRaw[] => {
      const ids = new Set(base.map((w: any) => w?.client_id).filter(Boolean));
      const pending = clerkId
        ? getPendingWorkouts(clerkId).filter((e) => !ids.has(e.clientId))
        : [];
      // Overlay not-yet-synced edits so charts reflect an edited synced workout
      // even after a background revalidate of the server rows.
      return applyEditsToDashboardRows(clerkId, [
        ...pending.map(pendingToDashboardWorkout),
        ...base,
      ]) as WorkoutRaw[];
    };

    await hydrateCache(clerkId, ['profile', 'analyticsWorkouts']);
    // The profile screen already caches the whole row, so on most launches the
    // silhouette picks itself with no request at all.
    const cachedProfile = readCache<{ profile: { gender?: string | null } | null }>('profile', clerkId);
    if (cachedProfile?.profile?.gender) setProfileGender(cachedProfile.profile.gender);
    const cached = readCache<WorkoutRaw[]>('analyticsWorkouts', clerkId);
    // Apply pending even with no cache yet (fresh login), so a just-finished
    // offline workout appears in the charts immediately.
    const mergedCached = withPending(cached ?? []);
    if (cached || mergedCached.length > 0) apply(mergedCached);
    if (cached) markRead(clerkId ?? '', 'done');
    // Clear the spinner after the cache read; the network revalidation below
    // runs in the background and must not hold the spinner (offline it hangs).
    setLoading(false);
    if (!network) return;

    // Only when the profile cache had nothing: one indexed single-column read,
    // fired alongside the workouts query so it costs no extra wall time. A
    // failure here is silent — the card still renders on the default body.
    if (clerkId && !cachedProfile?.profile?.gender) {
      void (async () => {
        try {
          // The profile row the app shares (lib/profileReads).
          const data = (await loadProfileRow(supabase, clerkId)) as { gender?: string | null } | null;
          if (data?.gender) setProfileGender(data.gender as any);
        } catch {
          // Offline or unauthenticated — the default silhouette is fine.
        }
      })();
    }
    try {
      // 180 days: the newest 90 are the read the dashboard and History share,
      // so usually only the older half is read here (lib/workoutWindows).
      const [recent, older] = await Promise.all([
        loadRecentWorkouts(supabase, clerkId, { fresh }),
        loadOlderWorkouts(supabase, clerkId, { fresh }),
      ]);
      const rows = mergeWorkoutWindows(recent as WorkoutRaw[], older as WorkoutRaw[]);
      writeCache('analyticsWorkouts', clerkId, rows);
      apply(withPending(rows));
      markRead(clerkId ?? '', 'done');
    } catch {
      markRead(clerkId ?? '', 'failed');
      // Offline — keep the cache-first + pending view.
    }
  }, [user?.id, isGuestSession]);

  useEffect(() => {
    // Mid-hydration Clerk has no user yet, so isGuestSession reads true and a
    // signed-in user would flash empty guest analytics on cold launch.
    // Hold the spinner until Clerk settles; the effect re-runs when it does.
    if (!clerkLoaded) return;
    fetchData().finally(() => setLoading(false));
  }, [fetchData, clerkLoaded, syncedTick]);

  // A read that hangs (a dead connection) must not hold the screen on the orb.
  useEffect(() => {
    if (loading || readState !== 'reading') return;
    const t = setTimeout(() => markRead(readFor, 'failed'), READ_WAIT_MS);
    return () => clearTimeout(t);
  }, [loading, readState, readFor, markRead]);

  // A local save (the queue grew): merge it on with no read. A drop is a flush
  // landing, which bumps syncedTick and re-reads above.
  const lastPending = useRef(pendingCount);
  useEffect(() => {
    const rose = pendingCount > lastPending.current;
    lastPending.current = pendingCount;
    if (rose && clerkLoaded) fetchData({ network: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingCount]);

  // A signed-in user's weight and body fat live in daily_metrics, shown in the
  // saved unit; guests keep the device logs. Waits for the saved unit, which
  // the first load also uses to upload the old device log.
  const signedIn = !isGuestSession && !!user?.id;
  const loadWeightSeries = useCallback(
    () => (signedIn ? serverWeightLog(supabase, user!.id, weightUnit).load() : loadWeightLog()),
    [signedIn, supabase, user?.id, weightUnit],
  );
  const loadBodyFatSeries = useCallback(
    () => (signedIn ? serverBodyFatLog(supabase, user!.id).load() : loadBodyFatLog()),
    [signedIn, supabase, user?.id],
  );
  // A load that finishes after the session changed must not paint the previous
  // account's entries.
  useEffect(() => {
    if (!clerkLoaded || !basicInfoReady) return;
    let live = true;
    loadWeightSeries().then((wl) => { if (live) { setWeightLog(wl); setWeightReadFor(readFor); } }).catch(() => {});
    loadBodyFatSeries().then((bfl) => { if (live) { setBodyFatLog(bfl); setBodyFatReadFor(readFor); } }).catch(() => {});
    return () => { live = false; };
  }, [loadWeightSeries, loadBodyFatSeries, clerkLoaded, basicInfoReady, syncedTick, readFor]);

  // The hook ends the orb even when a read throws.
  const { refreshing, onRefresh: handleRefresh } = usePullRefresh(useCallback(async () => {
    await fetchData({ fresh: true });
    const [wl, bfl] = await Promise.all([
      loadWeightSeries().catch(() => weightLog),
      loadBodyFatSeries().catch(() => bodyFatLog),
    ]);
    setWeightLog(wl);
    setBodyFatLog(bfl);
  }, [fetchData, loadWeightSeries, loadBodyFatSeries, weightLog, bodyFatLog]));

  // ── Stats ──
  const weekStart = getWeekStart();
  const weekWorkouts = workouts.filter((w) => new Date(w.started_at) >= weekStart);
  const weekVolume = roundVolume(weightIn(weekWorkouts.reduce((s, w) => s + (w.total_volume_kg || 0), 0), units.lift));
  const avgDurationMin = workouts.length > 0
    ? Math.round(workouts.reduce((s, w) => s + (w.duration_seconds || 0), 0) / workouts.length / 60)
    : 0;
  const weekSets = weekWorkouts.reduce((s, w) => s + (w.workout_sets?.length || 0), 0);
  const weekReps = weekWorkouts.reduce(
    // Unilateral sets count both sides' reps (weight is shared); one row still = one set.
    (s, w) => s + (w.workout_sets?.reduce((r, set) => r + (set.reps || 0)
      + ((set as any).is_unilateral ? ((set as any).reps_right || 0) : 0), 0) || 0), 0
  );

  const volumeSeries = useMemo(() => {
    const { data, labels } = get6WeekVolume(workouts);
    return { data: data.map((kg) => roundVolume(weightIn(kg, units.lift))), labels };
  }, [workouts, units.lift]);
  const durationSeries = useMemo(() => get7DayDuration(workouts), [workouts]);

  const allExerciseNames = useMemo(() => [...new Set(
    workouts.flatMap((w) => w.workout_sets || []).map((s) => s.exercises?.name).filter(Boolean) as string[]
  )].sort(), [workouts]);

  const exerciseSessionData = useMemo(() => {
    const empty = { data: [] as number[], labels: [] as string[], primaries: [] as number[], metricType: 'weight_reps' as MetricType, isWeight: true };
    if (!selectedExercise) return empty;
    const sessions = workouts.slice().reverse();
    // One metric type for the whole series — taken from the most recent session that
    // logged this name — so every point and the PR are computed + formatted in the same
    // unit even if a custom exercise shadows a library name with a different metric type.
    const metricType = metricTypeForName(sessions, selectedExercise);
    const byDate: { date: string; primary: number; volume: number }[] = [];
    sessions.forEach((w) => {
      const sets = (w.workout_sets || []).filter((s) => s.exercises?.name === selectedExercise && s.set_type !== 'warmup');
      if (sets.length === 0) return;
      // Primary = the exercise's headline magnitude (heaviest / most reps / longest /
      // farthest), in its native unit. Counts both sides of a unilateral set.
      const primary = setBestValue(metricType, sets as DisplaySet[]);
      // Volume (kg) only means something for loaded lifts; warmups already filtered.
      const volume = sets.reduce((v, s) => v + setVolumeKg(s as any), 0);
      byDate.push({ date: w.started_at, primary, volume });
    });
    const recent = byDate.slice(-10);
    const isWeight = isWeightPrimary(metricType);
    // Non-weight exercises have no meaningful kg volume, so always plot the primary.
    const useVolume = isWeight && chartMode === 'volume';
    return {
      // Volume is drawn in the person's unit; `primary` stays stored (formatChartValue converts it).
      data: recent.map((p) => useVolume ? weightIn(p.volume, units.lift) : p.primary),
      labels: recent.map((p) => formatDateShort(p.date)),
      primaries: recent.map((p) => p.primary),
      metricType,
      isWeight,
    };
  }, [workouts, selectedExercise, chartMode, units.lift]);

  const prMetricType = exerciseSessionData.metricType;
  const pr = exerciseSessionData.primaries.length > 0 ? Math.max(...exerciseSessionData.primaries) : null;
  const prLabel = pr != null ? formatPrimaryValue(prMetricType, pr, units) : null;
  // What the chart's current series should read as: kg volume when in volume mode,
  // otherwise the metric's primary unit (kg / reps / mm:ss / km).
  const showingVolume = exerciseSessionData.isWeight && chartMode === 'volume';
  const formatChartValue = (v: number) =>
    showingVolume ? `${abbreviateNumber(v)} ${units.lift}` : formatPrimaryValue(prMetricType, v, units);

  // ── Personal records ──
  const personalRecords = useMemo(() => {
    const prMap: Record<string, { label: string; max: number; trend: number; isWeight: boolean }> = {};
    const asc = workouts.slice().reverse();
    allExerciseNames.forEach((name) => {
      // One metric type per exercise (most recent session), so a session's "best" is
      // always measured + formatted in the same unit (see exerciseSessionData).
      const metricType = metricTypeForName(asc, name);
      const sessions: { date: string; value: number }[] = [];
      asc.forEach((w) => {
        const sets = (w.workout_sets || []).filter((s) => s.exercises?.name === name && s.set_type !== 'warmup');
        if (sets.length > 0) {
          sessions.push({ date: w.started_at, value: setBestValue(metricType, sets as DisplaySet[]) });
        }
      });
      if (sessions.length > 0) {
        const max = Math.max(...sessions.map((s) => s.value));
        const isWeight = isWeightPrimary(metricType);
        // The trend arrow (last vs previous session) only reads cleanly in kg; suppress
        // it for non-weight metrics rather than print "+2kg" on a reps/time PR.
        const trend = isWeight && sessions.length >= 2
          ? sessions[sessions.length - 1].value - sessions[sessions.length - 2].value
          : 0;
        prMap[name] = { label: formatPrimaryValue(metricType, max, units), max, trend, isWeight };
      }
    });
    // Weight PRs first (ranked by kg), then non-weight (ranked within their own unit) —
    // a mixed magnitude sort would rank a 300s plank above a 100kg squat.
    return Object.entries(prMap)
      .sort((a, b) => (Number(b[1].isWeight) - Number(a[1].isWeight)) || (b[1].max - a[1].max))
      .slice(0, 6);
  }, [workouts, allExerciseNames, units]);

  // ── Handlers ──
  const addWeight = async (v: number) => {
    const today = localDayISO();
    const filtered = weightLog.filter((e) => localDayISO(new Date(e.date)) !== today);
    if (signedIn) {
      const next = await serverWeightLog(supabase, user!.id, weightUnit).log(v);
      if (!next) {
        toast.error('That weight looks off. Check the number.');
        return;
      }
      track('weight_logged', { source: 'analytics', replaced_today: filtered.length !== weightLog.length, entry_count_after: next.length });
      setWeightLog(next);
      void offerPhoto();
      return;
    }
    track('weight_logged', { source: 'analytics', replaced_today: filtered.length !== weightLog.length, entry_count_after: filtered.length + 1 });
    const next = [...filtered, { date: new Date().toISOString(), weight: v, unit: weightUnit }].sort(
      (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
    );
    setWeightLog(next);
    await saveWeightLog(next);
  };

  const deleteWeight = async (date: string) => {
    if (signedIn) {
      setWeightLog(await serverWeightLog(supabase, user!.id, weightUnit).remove(localDayISO(new Date(date))));
      return;
    }
    const next = weightLog.filter((e) => e.date !== date);
    setWeightLog(next);
    await saveWeightLog(next);
  };

  const addBodyFat = async (v: number) => {
    const today = localDayISO();
    const filtered = bodyFatLog.filter((e) => localDayISO(new Date(e.date)) !== today);
    if (signedIn) {
      const next = await serverBodyFatLog(supabase, user!.id).log(v);
      if (!next) {
        toast.error('Body fat logs between 2 and 70 percent.');
        return;
      }
      track('body_fat_logged', { source: 'analytics', replaced_today: filtered.length !== bodyFatLog.length, entry_count_after: next.length });
      setBodyFatLog(next);
      return;
    }
    track('body_fat_logged', { source: 'analytics', replaced_today: filtered.length !== bodyFatLog.length, entry_count_after: filtered.length + 1 });
    const next = [...filtered, { date: new Date().toISOString(), bodyFat: v }].sort(
      (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
    );
    setBodyFatLog(next);
    await saveBodyFatLog(next);
  };

  const deleteBodyFat = async (date: string) => {
    if (signedIn) {
      setBodyFatLog(await serverBodyFatLog(supabase, user!.id).remove(localDayISO(new Date(date))));
      return;
    }
    const next = bodyFatLog.filter((e) => e.date !== date);
    setBodyFatLog(next);
    await saveBodyFatLog(next);
  };

  // A quick local read in Coach Drona's voice. Used for guests (the coach is
  // account-gated) and as a fallback if the real call fails. No em dashes.
  const localInsights = (): string[] => {
    const out: string[] = [];
    if (weekWorkouts.length > 0) out.push(`${weekWorkouts.length} sessions in the bag this week. That consistency is what moves the needle.`);
    if (weekVolume > 0) out.push(`You moved ${abbreviateNumber(weekVolume)}${units.lift} this week. Add a set somewhere next week and we keep climbing.`);
    if (pr != null) out.push(exerciseSessionData.isWeight
      ? `Your ${selectedExercise} top set sits at ${prLabel}. Next time, chase a clean ${units.lift === 'lbs' ? '5lbs' : '2.5kg'} jump.`
      : `Your ${selectedExercise} best is ${prLabel}. Aim to edge past it next time.`);
    if (avgDurationMin > 0) out.push(`Sessions average ${avgDurationMin} min. That is a solid window for volume and recovery both.`);
    if (out.length === 0) out.push('Log a few sessions and I will start reading your training for you.');
    return out;
  };

  // Strip list markers and normalize dashes from a coach line. A dash BETWEEN
  // digits is a range ("8–10 reps") and stays a hyphen; a dash used as
  // punctuation becomes a comma. No em dashes survive.
  const cleanLine = (raw: string): string =>
    raw
      .replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '')
      .replace(/(\d)\s*[—–]\s*(\d)/g, '$1-$2')
      .replace(/\s*[—–]\s*/g, ', ')
      .trim();

  // The edge function returns these as a 200 with body text when it can't
  // answer; treat them as a failure so we never show an apology as an "insight".
  const isServerFallback = (t: string): boolean =>
    /sorry, i couldn't generate/i.test(t) || /hit the tool-call limit/i.test(t);

  // Insights from the real Coach Drona edge function (it injects the user's
  // training history server-side). A successful real read is cached per session
  // so re-opening does not re-bill; a fallback stays retryable. Guests (no
  // coach access) always get the local read.
  // The read takes up to 25 s. One that lands after the user left the tab (or
  // the app) says so; the tab stays mounted, so the sheet is still open here.
  const insightsFocusedRef = useRef(true);
  useFocusEffect(useCallback(() => {
    insightsFocusedRef.current = true;
    readyInbox.remove('insights');
    return () => { insightsFocusedRef.current = false; };
  }, []));
  // Back in the app on this tab: the read is on screen, so its bell entry
  // (filed while the app was away) is done.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active' && insightsFocusedRef.current) readyInbox.remove('insights');
    });
    return () => sub.remove();
  }, []);

  const runAnalyze = async () => {
    setInsightsOpen(true);
    // Skip re-billing only when we already have a REAL coach read this session.
    if (insights.length > 0 && insightsFromCoach) return;
    setAiLoading(true);
    setInsights([]);

    if (isGuestSession || !user) {
      await new Promise((r) => setTimeout(r, 400));
      setInsightsFromCoach(false);
      setInsights(localInsights());
      setAiLoading(false);
      return;
    }

    const release = holdBackgroundTime();
    // Only a real coach read is news; the local fallback is not "ready".
    let fromCoach = false;
    try {
      const summary = `This week: ${weekWorkouts.length} sessions, ${weekVolume}${units.lift} volume, about ${avgDurationMin} min per session${pr != null ? `, ${selectedExercise} best ${prLabel}` : ''}.`;
      const messages = [{
        role: 'user',
        content: `${summary} Give me 3 short, specific insights on where my training is right now and what to focus on next. One line each, no intro, no bullets, no dashes.`,
      }];
      // Bound the call so a stalled connection can't spin the card forever.
      const { data, error } = await Promise.race([
        supabase.functions.invoke('ai-coach', { body: { messages } }),
        new Promise<{ data: any; error: any }>((_, reject) =>
          setTimeout(() => reject(new Error('coach timeout')), 25000)),
      ]);
      const text = (!error && data?.response) ? String(data.response) : '';
      const lines = isServerFallback(text)
        ? []
        : text.split('\n').map(cleanLine).filter((l) => l.length > 0).slice(0, 4);
      if (lines.length > 0) {
        fromCoach = true;
        setInsightsFromCoach(true);
        setInsights(lines);
      } else {
        setInsightsFromCoach(false);
        setInsights(localInsights());
      }
    } catch {
      setInsightsFromCoach(false);
      setInsights(localInsights());
    } finally {
      setAiLoading(false);
      setTimeout(release, NOTICE_GRACE_MS);
      if (fromCoach && (!insightsFocusedRef.current || AppState.currentState !== 'active')) {
        announceReady({ title: 'Your training read is ready.', body: 'Tap to read it.', target: { route: '/analytics' }, inbox: 'insights' });
      }
    }
  };

  // Re-enable a fresh coach read when the week's data materially changes, so
  // the card never shows insights that no longer match the numbers below it.
  useEffect(() => {
    setInsights([]);
    setInsightsFromCoach(false);
  }, [weekWorkouts.length, weekVolume, avgDurationMin, selectedExercise, pr]);

  // Entries keep the unit they were typed in; the chart draws them all in the chosen one.
  const shownWeightLog = weightLogInUnit(weightLog, weightUnit);
  const weightEntries = shownWeightLog.map((e) => ({ date: e.date, value: e.weight }));
  const bfEntries = bodyFatLog.map((e) => ({ date: e.date, value: e.bodyFat }));

  // Body distribution — moved here from the dashboard (the readiness card took
  // that slot). Raw per-group set counts; BodyHeatmap does the shading and the
  // legend so the picture and the list stay on one colour scale.
  const muscleCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    workouts.forEach((w) => {
      (w.workout_sets || []).forEach((s) => {
        const mg = s.exercises?.muscle_group;
        if (mg) counts[mg] = (counts[mg] || 0) + 1;
      });
    });
    return counts;
  }, [workouts]);

  const workoutsView = sectionView(workouts.length, readState);
  const muscleView = sectionView(Object.keys(muscleCounts).length, readState);
  const exerciseView = sectionView(allExerciseNames.length, readState);
  const isSample = workoutsView === 'example';

  // A focus effect, not a `focused` state: a state redraws this whole screen
  // on every visit and every leave.
  useFocusEffect(useCallback(() => {
    if (!logWeight || loading || weighInAsked.current === logWeight) return;
    weighInAsked.current = logWeight;
    router.setParams({ logWeight: undefined });
    setAddWeightOpen(true);
  }, [logWeight, loading]));

  if (loading) {
    return (
      <SafeAreaView style={[styles.safe, { backgroundColor: C.background, paddingTop: safeTop }]} edges={[]}>
        <HeroWash fade />
        <OrbLoader size="large" state="searching" style={{ marginTop: 60 }} />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: C.background, paddingTop: safeTop }]} edges={[]}>
      <HeroWash />
      <RouteParam name="logWeight" onValue={setLogWeight} />
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 0 }}
        refreshControl={<OrbRefreshControl refreshing={refreshing} onRefresh={handleRefresh} />}
      >
        <RefreshOrb refreshing={refreshing} />
        {/* Header */}
        <View style={styles.header}>
          <Text style={[styles.screenTitle, { color: C.foreground }]}>Analytics</Text>
          <Text style={[styles.screenSub, { color: C.mutedFg }]}>Track your progress over time</Text>
        </View>

        <PageSheet fill style={{ paddingBottom: 120 }}>
        {workoutsView === 'wait' ? (
          <OrbLoader size="large" state="searching" style={{ marginTop: 60 }} />
        ) : (
          <View style={{ paddingHorizontal: Spacing.xl, gap: Spacing.md }}>
            {workoutsView === 'failed' && (
              <Text style={[styles.emptyHint, { color: C.textMuted, marginVertical: Spacing.md }]}>
                Couldn't load your workouts. Pull down to try again.
              </Text>
            )}

            {/* 0. Nothing trained yet: say the faded charts are examples, and how to start. */}
            {isSample && (
              <View style={[styles.bigCard, { backgroundColor: C.card, borderColor: C.borderSubtle }]}>
                <View style={styles.startRow}>
                  <View style={[styles.aiIcon, { backgroundColor: C.primaryMuted }]}>
                    <DronaMark size={18} state="idle" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.aiTitle, { color: C.foreground }]}>Your progress shows up here</Text>
                    <Text style={[styles.startSub, { color: C.textMuted }]}>
                      The faded charts are examples. Yours take their place as you log.
                    </Text>
                  </View>
                </View>
                <TouchableOpacity
                  onPress={openStartSheet}
                  style={[styles.startBtn, { backgroundColor: C.accent }]}
                  activeOpacity={0.8}
                  accessibilityRole="button"
                >
                  <Text style={[styles.startBtnText, { color: C.primaryFg }]} maxFontSizeMultiplier={1.3}>Start a workout</Text>
                </TouchableOpacity>
              </View>
            )}

            {/* 1. AI Coaching Insights */}
            {workouts.length > 0 && (
              <Animated.View
                entering={FadeInDown.duration(350)}
                style={[styles.aiCard, { backgroundColor: C.card, borderColor: C.borderSubtle }]}
              >
                <TouchableOpacity
                  onPress={insightsOpen ? () => setInsightsOpen(false) : runAnalyze}
                  disabled={aiLoading}
                  style={styles.aiRow}
                  activeOpacity={0.7}
                >
                  <View style={[styles.aiIcon, { backgroundColor: C.primaryMuted }]}>
                    <DronaMark size={18} state="idle" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.aiTitle, { color: C.foreground }]}>Insights from Drona AI</Text>
                  </View>
                  {aiLoading ? (
                    <OrbLoader color={C.accentText} size="small" />
                  ) : (
                    <Text style={[styles.aiAction, { color: C.accentText }]}>
                      {insightsOpen ? 'Hide' : 'Analyze'}
                    </Text>
                  )}
                </TouchableOpacity>
                {insightsOpen && !aiLoading && insights.length > 0 && (
                  <Animated.View entering={FadeInDown.duration(200)} style={[styles.aiInsights, { borderTopColor: C.borderSubtle }]}>
                    {insights.map((line, i) => (
                      <View key={i} style={styles.insightRow}>
                        <View style={[styles.insightDot, { backgroundColor: C.primaryMuted }]}>
                          <View style={[styles.insightDotInner, { backgroundColor: C.primary }]} />
                        </View>
                        <Text style={[styles.insightText, { color: C.foreground }]}>{line}</Text>
                      </View>
                    ))}
                  </Animated.View>
                )}
                {insightsOpen && aiLoading && (
                  <View style={[styles.aiInsights, { borderTopColor: C.borderSubtle }]}>
                    {[0, 1, 2, 3].map((i) => (
                      <View key={i} style={[styles.skeleton, { backgroundColor: C.muted, width: `${70 + i * 6}%` }]} />
                    ))}
                  </View>
                )}
              </Animated.View>
            )}

            {/* 2. Volume + Duration */}
            {workoutsView !== 'failed' && (
              <View style={styles.row2}>
                <MiniAreaCard
                  icon="trending-up"
                  label="Volume"
                  value={weekVolume}
                  format={abbreviateNumber}
                  suffix={units.lift}
                  color={C.foreground}
                  data={volumeSeries.data}
                  labels={volumeSeries.labels}
                  valueSuffix={units.lift}
                  sample={isSample ? SAMPLE_VOLUME : undefined}
                />
                <MiniAreaCard
                  icon="clock"
                  label="Duration"
                  value={avgDurationMin}
                  format={(n) => String(Math.round(n))}
                  suffix="min avg"
                  color={C.foreground}
                  data={durationSeries.data}
                  labels={durationSeries.labels}
                  valueSuffix="min"
                  sample={isSample ? SAMPLE_DURATION : undefined}
                />
              </View>
            )}

            {/* 3. Sets + Reps */}
            {workoutsView !== 'failed' && (
              <View style={styles.row2}>
                <StatMiniCard
                  icon="target"
                  label="Sets"
                  value={weekSets}
                  suffix="this week"
                  color={C.foreground}
                  progress={weekSets / 50}
                  target="Target: 50/week"
                />
                <StatMiniCard
                  icon="zap"
                  label="Reps"
                  value={weekReps}
                  suffix="this week"
                  color={C.foreground}
                  progress={weekReps / 500}
                  target="Target: 500/week"
                />
              </View>
            )}

            {/* 3.5 Body Distribution (moved here from the dashboard). */}
            {muscleView !== 'failed' && (
              <View style={[styles.bigCard, { backgroundColor: C.card, borderColor: C.borderSubtle }]}>
                <View style={styles.trendHeader}>
                  <View style={styles.trendHeaderLeft}>
                    <Icon name="activity" size={14} color={C.textSecondary} />
                    <Text style={[styles.trendTitle, { color: C.foreground }]}>Body Distribution</Text>
                  </View>
                  {muscleView === 'data' && isShareAvailable() && (
                    <TouchableOpacity
                      onPress={() => setShareBodyOpen(true)}
                      hitSlop={12}
                      accessibilityRole="button"
                      accessibilityLabel="Share body distribution"
                    >
                      <Icon name="share" size={14} color={C.textMuted} />
                    </TouchableOpacity>
                  )}
                </View>
                {muscleView === 'data' ? (
                  <BodyHeatmap counts={muscleCounts} gender={profileGender} width={bigChartWidth} />
                ) : (
                  <View style={styles.sampleWrap}>
                    <SampleChart hint="Train and the muscles you work light up.">
                      <BodyHeatmap counts={SAMPLE_MUSCLES} gender={profileGender} width={bigChartWidth} legendLimit={0} />
                    </SampleChart>
                  </View>
                )}
              </View>
            )}

            {/* 3.6 Nutrition trends, below the body chart (an example until food is logged). */}
            <NutritionTrendsCard />

            {/* 4. Exercise Progress */}
            {exerciseView === 'example' && (
              <View style={[styles.bigCard, { backgroundColor: C.card, borderColor: C.borderSubtle }]}>
                <View style={styles.trendHeaderLeft}>
                  <Icon name="trending-up" size={14} color={C.primary} />
                  <Text style={[styles.trendTitle, { color: C.foreground }]}>Exercise Progress</Text>
                </View>
                <View style={styles.sampleWrap}>
                  <SampleChart hint="Log a lift twice and watch it climb.">
                    <MiniAreaChart data={SAMPLE_LIFT} width={bigChartWidth} height={120} color={C.primary} />
                  </SampleChart>
                </View>
              </View>
            )}
            {exerciseView === 'data' && (
              <View style={[styles.bigCard, { backgroundColor: C.card, borderColor: C.borderSubtle }]}>
                <View style={styles.trendHeader}>
                  <View style={styles.trendHeaderLeft}>
                    <Icon name="trending-up" size={14} color={C.primary} />
                    <Text style={[styles.trendTitle, { color: C.foreground }]}>Exercise Progress</Text>
                  </View>
                  {pr != null && (
                    <View style={[styles.prBadge, { backgroundColor: C.primaryMuted }]}>
                      <Icon name="award" size={11} color={C.accentText} />
                      <Text style={[styles.prText, { color: C.accentText }]}>PR: {prLabel}</Text>
                    </View>
                  )}
                </View>

                <View style={{ marginTop: Spacing.md, marginBottom: Spacing.md }}>
                  <ExerciseDropdown
                    exercises={allExerciseNames}
                    selected={selectedExercise}
                    onSelect={setSelectedExercise}
                  />
                </View>

                {exerciseSessionData.isWeight && (
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: Spacing.md }}>
                    <SegmentedToggle
                      options={[{ key: 'weight', label: 'Max Weight' }, { key: 'volume', label: 'Volume' }]}
                      selected={chartMode}
                      onSelect={(v) => setChartMode(v as any)}
                    />
                    <UnitSwitch kind="lift" surface="analytics_exercise" />
                  </View>
                )}

                {exerciseSessionData.data.length === 0 ? (
                  <View style={styles.emptyTrend}>
                    <Icon name="bar-chart-2" size={28} color={C.textDim} />
                    <Text style={[styles.emptyText, { color: C.textMuted }]}>
                      No data for {selectedExercise}
                    </Text>
                  </View>
                ) : exerciseSessionData.data.length === 1 ? (
                  <View>
                    <Text style={[styles.singleValue, { color: C.accentText }]}>
                      {formatChartValue(exerciseSessionData.data[0])}
                    </Text>
                    <View style={styles.sampleWrap}>
                      <SampleChart hint="Log it once more to see your line.">
                        <MiniAreaChart data={SAMPLE_LIFT} width={bigChartWidth} height={120} color={C.primary} />
                      </SampleChart>
                    </View>
                  </View>
                ) : (
                  <View>
                    <MiniAreaChart
                      data={exerciseSessionData.data}
                      labels={exerciseSessionData.labels}
                      width={bigChartWidth}
                      height={140}
                      color={C.primary}
                      formatValue={formatChartValue}
                      tooltipBgColor={C.elevated}
                      tooltipTextColor={C.foreground}
                    />
                  </View>
                )}
              </View>
            )}

            {/* 4b. Goal metrics: the program's hero metric and any custom metric. */}
            {signedIn && <GoalMetricsCard chartWidth={bigChartWidth} />}

            {/* 5. Weight Trend */}
            <WeightTrendCard
              unit={weightUnit}
              log={weightEntries}
              ready={weightReadFor === readFor}
              goal={goalWeight}
              chartWidth={bigChartWidth}
              onAdd={() => setAddWeightOpen(true)}
              onDelete={deleteWeight}
            />

            {/* 5b. Progress photos: beside the weight they explain. */}
            <ProgressPhotosCard chartWidth={bigChartWidth} />

            {/* 6. Body Fat Trend */}
            <TrendCard
              title="Body Fat %"
              icon="activity"
              color={C.foreground}
              unit="%"
              log={bfEntries}
              ready={bodyFatReadFor === readFor}
              chartWidth={bigChartWidth}
              onAdd={() => setAddBfOpen(true)}
              onDelete={deleteBodyFat}
              onRefreshLog={() => {}}
            />

            {/* 7. Body Measurements */}
            <View style={styles.sectionLabel}>
              <Icon name="maximize-2" size={12} color={C.textMuted} />
              <Text style={[styles.sectionLabelText, { color: C.textMuted }]}>Body measurements</Text>
            </View>
            <BodyMeasurementsCard chartWidth={bigChartWidth} />

            {/* 8. Personal Records */}
            {exerciseView === 'example' && (
              <View style={[styles.bigCard, { backgroundColor: C.card, borderColor: C.borderSubtle }]}>
                <View style={styles.trendHeaderLeft}>
                  <Icon name="award" size={14} color={C.textSecondary} />
                  <Text style={[styles.trendTitle, { color: C.foreground }]}>Personal Records</Text>
                </View>
                <View style={styles.sampleWrap}>
                  <SampleChart hint="Your best lifts land here after your first workout.">
                    <View style={{ paddingTop: 22 }}>
                      {SAMPLE_RECORDS.map(({ name, label }, i) => (
                        <View
                          key={name}
                          style={[
                            styles.prRow,
                            { borderBottomColor: C.borderSubtle, borderBottomWidth: i === SAMPLE_RECORDS.length - 1 ? 0 : 1 },
                          ]}
                        >
                          <Text style={[styles.prName, { color: C.foreground }]}>{name}</Text>
                          <Text style={[styles.prMax, { color: C.accentText }]}>{label}</Text>
                        </View>
                      ))}
                    </View>
                  </SampleChart>
                </View>
              </View>
            )}
            {personalRecords.length > 0 && (
              <View style={[styles.bigCard, { backgroundColor: C.card, borderColor: C.borderSubtle }]}>
                <View style={styles.trendHeader}>
                  <View style={styles.trendHeaderLeft}>
                    <Icon name="award" size={14} color={C.textSecondary} />
                    <Text style={[styles.trendTitle, { color: C.foreground }]}>Personal Records</Text>
                  </View>
                </View>
                <View style={{ marginTop: Spacing.sm }}>
                  {personalRecords.map(([name, { label, trend, isWeight }], i) => (
                    <View
                      key={name}
                      style={[
                        styles.prRow,
                        { borderBottomColor: C.borderSubtle, borderBottomWidth: i === personalRecords.length - 1 ? 0 : 1 },
                      ]}
                    >
                      <Text style={[styles.prName, { color: C.foreground }]}>{name}</Text>
                      <View style={styles.prRight}>
                        {isWeight && trend !== 0 && (
                          <Text style={[styles.prTrend, { color: trend > 0 ? C.successText : C.dangerText }]}>
                            {trend > 0 ? '+' : '-'}{weightText(Math.abs(trend), units.lift)}
                          </Text>
                        )}
                        <Text style={[styles.prMax, { color: C.accentText }]}>{label}</Text>
                      </View>
                    </View>
                  ))}
                </View>
              </View>
            )}
          </View>
        )}
        </PageSheet>
      </ScrollView>

      {/* Add Entry modals */}
      <AddEntryModal
        visible={addWeightOpen}
        onClose={() => setAddWeightOpen(false)}
        title="Log Weight"
        label="Weight"
        unit={weightUnit}
        unitKind="body"
        color={C.foreground}
        icon="trending-up"
        initial={shownWeightLog.length > 0 ? String(shownWeightLog[shownWeightLog.length - 1].weight) : ''}
        onSave={addWeight}
      />
      <AddEntryModal
        visible={addBfOpen}
        onClose={() => setAddBfOpen(false)}
        title="Log Body Fat"
        label="Body Fat"
        unit="%"
        color={C.foreground}
        icon="activity"
        initial={bodyFatLog.length > 0 ? String(bodyFatLog[bodyFatLog.length - 1].bodyFat) : ''}
        onSave={addBodyFat}
      />
      <ShareSheet
        source="body_heatmap"
        visible={shareBodyOpen}
        onClose={() => setShareBodyOpen(false)}
        card={
          <BodyShareCard
            counts={muscleCounts}
            gender={profileGender}
            windowLabel="Last 6 months"
          />
        }
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },

  header: {
    paddingHorizontal: Spacing.xl,
    paddingTop: Spacing.lg,
    paddingBottom: Spacing.lg,
  },
  screenTitle: { fontSize: FontSize.xxl, fontWeight: FontWeight.regular },
  screenSub: { fontSize: FontSize.sm, marginTop: 3 },

  sampleWrap: { marginTop: Spacing.md },
  startRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  startSub: { fontSize: FontSize.sm, lineHeight: 18, marginTop: 2 },
  startBtn: { alignItems: 'center', justifyContent: 'center', borderRadius: Radius.md, paddingVertical: 12, marginTop: Spacing.md },
  startBtnText: { fontSize: FontSize.base, fontWeight: FontWeight.semibold },
  emptyHint: { fontSize: FontSize.xs, marginTop: 4, textAlign: 'center' },

  // Rows
  row2: { flexDirection: 'row', gap: 10 },

  // Mini card
  miniCard: {
    flex: 1,
    borderRadius: Radius.xl,
    borderWidth: 0,
    padding: Spacing.md,
    position: 'relative',
    overflow: 'hidden',
  },
  cardGlow: {
    position: 'absolute',
    top: -30, right: -30,
    width: 100, height: 100,
    borderRadius: 50,
  },
  miniHeader: { flexDirection: 'row', alignItems: 'center', gap: 5, marginBottom: 4 },
  miniLabel: { fontSize: 10, fontWeight: FontWeight.medium, letterSpacing: 0 },
  miniValueRow: { flexDirection: 'row', alignItems: 'baseline', marginBottom: 4 },
  miniValue: { fontSize: 22, fontWeight: FontWeight.medium, letterSpacing: -0.5 },
  miniSuffix: { fontSize: 10, fontWeight: FontWeight.medium, marginLeft: 2 },
  noDataMini: { height: 68, alignItems: 'center', justifyContent: 'center' },
  noDataText: { fontSize: 10 },

  targetText: { fontSize: 9, marginTop: 3 },
  barTrack: { height: 6, borderRadius: 3, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: 3 },

  // Big card (trend, exercise progress, PRs, measurements)
  bigCard: {
    borderRadius: Radius.xl,
    borderWidth: 0,
    padding: Spacing.lg,
    position: 'relative',
    overflow: 'hidden',
  },

  // AI card
  aiCard: {
    borderRadius: Radius.xl,
    borderWidth: 0,
    overflow: 'hidden',
  },
  aiRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    paddingHorizontal: Spacing.lg,
    paddingVertical: 14,
  },
  aiIcon: { width: 36, height: 36, borderRadius: Radius.md, alignItems: 'center', justifyContent: 'center' },
  aiTitle: { fontSize: FontSize.base, fontWeight: FontWeight.medium },
  aiSub: { fontSize: 10, marginTop: 2 },
  aiAction: { fontSize: FontSize.sm, fontWeight: FontWeight.regular },
  aiInsights: { borderTopWidth: 1, padding: Spacing.lg, gap: 12 },
  insightRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  insightDot: { width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center', marginTop: 2 },
  insightDotInner: { width: 6, height: 6, borderRadius: 3 },
  insightText: { flex: 1, fontSize: FontSize.sm, lineHeight: 20 },
  skeleton: { height: 14, borderRadius: 4, marginBottom: 8 },

  // Trend
  trendHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  trendHeaderLeft: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  trendHeaderRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  trendTitle: { fontSize: FontSize.base, fontWeight: FontWeight.medium },
  trendLatest: { fontSize: FontSize.base, fontWeight: FontWeight.medium },
  trendUnit: { fontSize: 10, fontWeight: FontWeight.medium },
  diffText: { fontSize: 10, fontWeight: FontWeight.medium },
  plusBtn: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },

  emptyTrend: { paddingVertical: 24, alignItems: 'center', gap: 6 },
  emptyText: { fontSize: FontSize.sm },
  singleValue: { fontSize: 26, fontWeight: FontWeight.medium },
  goalLabel: { fontSize: 9, marginTop: 4, fontWeight: FontWeight.medium },
  wPeriodRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 14, gap: 8 },
  wPeriodChange: { fontSize: FontSize.sm, fontWeight: FontWeight.bold, fontVariant: ['tabular-nums'] },
  wHero: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 12 },
  wHeroValue: { fontSize: 30, fontWeight: FontWeight.black, fontVariant: ['tabular-nums'], letterSpacing: -0.5 },
  wHeroUnit: { fontSize: FontSize.sm, fontWeight: FontWeight.semibold },
  wHeroLabel: { fontSize: 10, fontWeight: FontWeight.medium, marginTop: -2 },
  wPill: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999 },
  wPillText: { fontSize: FontSize.xs, fontWeight: FontWeight.bold, fontVariant: ['tabular-nums'] },
  wGoalRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 8 },
  wGoalText: { fontSize: 11, fontWeight: FontWeight.medium },

  showHistoryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderTopWidth: 1,
    marginTop: Spacing.md,
    marginHorizontal: -Spacing.lg,
    marginBottom: -Spacing.lg,
  },
  showHistoryText: { fontSize: 10, fontWeight: FontWeight.regular },

  // Exercise Progress
  dropdownWrap: { position: 'relative' },
  dropdownBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: 42,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.md,
    borderWidth: 1,
  },
  dropdownText: { fontSize: FontSize.sm, flex: 1 },
  dropdownList: {
    // Positioned by ExerciseDropdown from the button's measured window rect
    // (top/bottom/left/width are set inline); this holds the look only.
    position: 'absolute',
    borderRadius: Radius.lg,
    borderWidth: 1,
    overflow: 'hidden',
  },
  dropdownEmpty: { padding: Spacing.lg, textAlign: 'center', fontSize: FontSize.sm },
  dropdownItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.lg,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  dropdownItemText: { fontSize: FontSize.sm },

  segWrap: { flexDirection: 'row', borderRadius: Radius.md, padding: 3 },
  segPill: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: Radius.sm },
  segText: { fontSize: FontSize.xs, fontWeight: FontWeight.regular },

  prBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: Radius.full,
  },
  prText: { fontSize: 10, fontWeight: FontWeight.medium },

  // Drawer
  drawerBackdrop: { flex: 1, justifyContent: 'flex-end' },
  drawerSheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
  },
  drawerHandle: {
    width: 40, height: 4, borderRadius: 2, alignSelf: 'center',
    marginTop: 10, marginBottom: 4,
  },

  addHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: Spacing.xl,
    paddingVertical: Spacing.lg,
  },
  addIcon: { width: 36, height: 36, borderRadius: Radius.md, alignItems: 'center', justifyContent: 'center' },
  addTitle: { fontSize: FontSize.lg, fontWeight: FontWeight.medium },
  addSub: { fontSize: 10, marginTop: 2 },
  closeBtn: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },

  fieldLabel: { fontSize: 11, fontWeight: FontWeight.regular, marginBottom: 6, letterSpacing: 0 },
  textInput: {
    height: 52,
    borderRadius: Radius.md,
    borderWidth: 1,
    paddingHorizontal: Spacing.lg,
    fontSize: FontSize.lg,
    fontWeight: FontWeight.regular,
    marginBottom: Spacing.md,
  },
  saveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 48,
    borderRadius: Radius.md,
  },
  saveBtnText: { fontSize: FontSize.base, fontWeight: FontWeight.medium },

  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    paddingHorizontal: Spacing.lg,
    borderRadius: Radius.lg,
    borderWidth: 1,
  },
  historyDate: { fontSize: FontSize.sm, fontWeight: FontWeight.medium },
  historyRight: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  diffBadge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: Radius.full },
  historyValue: { fontSize: FontSize.base, fontWeight: FontWeight.medium },
  historyUnit: { fontSize: 10, fontWeight: FontWeight.medium },
  deleteBtn: { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },

  // Measurements — new Figma-matching card
  mHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: Spacing.sm },
  mUnitToggle: { flexDirection: 'row', borderRadius: Radius.full, borderWidth: 1, overflow: 'hidden', height: 28 },
  mUnitPill: { paddingHorizontal: 12, height: '100%', alignItems: 'center', justifyContent: 'center' },
  mUnitText: { fontSize: 10, fontWeight: FontWeight.medium, letterSpacing: 0 },
  mLogBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 12, paddingVertical: 6, borderRadius: Radius.md },
  mLogBtnText: { fontSize: 12, fontWeight: FontWeight.medium },


  mMainCard: { borderRadius: Radius.xl, borderWidth: 0, padding: Spacing.lg, overflow: 'hidden' },
  mSelectorRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  mSelectorDot: { width: 12, height: 12, borderRadius: 6 },
  mSelectorLabel: { flex: 1, fontSize: FontSize.sm, fontWeight: FontWeight.medium },
  mSelectorValue: { fontSize: FontSize.lg, fontWeight: FontWeight.medium, marginRight: 4 },
  mSelectorUnit: { fontSize: 10, fontWeight: FontWeight.medium },

  mDropdownPanel: { marginTop: Spacing.md, borderRadius: Radius.md, borderWidth: 1, overflow: 'hidden' },
  mGroupHeader: { fontSize: 9, fontWeight: FontWeight.medium, letterSpacing: 0, paddingHorizontal: Spacing.md, paddingVertical: 6, borderBottomWidth: 1 },
  mDropdownItem: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: Spacing.md, paddingVertical: 10, borderLeftWidth: 3 },
  mDropdownItemLabel: { flex: 1, fontSize: FontSize.xs, fontWeight: FontWeight.medium },
  mDropdownItemValue: { fontSize: FontSize.xs, fontWeight: FontWeight.medium },
  mDropdownItemChange: { fontSize: 10, fontWeight: FontWeight.medium, minWidth: 30, textAlign: 'right' },

  mStatsRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: Spacing.md },
  mStatBadge: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: Radius.full },
  mStatBadgeText: { fontSize: 11, fontWeight: FontWeight.medium },
  mEntryCount: { fontSize: 10, fontWeight: FontWeight.medium },


  mDot: { width: 8, height: 8, borderRadius: 4 },

  // History drawer entries
  mEntryCard: { borderRadius: Radius.lg, borderWidth: 0, padding: Spacing.md },
  mEntryHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: Spacing.sm },
  mEntryDate: { fontSize: FontSize.sm, fontWeight: FontWeight.medium },
  mConfirmBtn: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  mEntryGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  mEntryCell: { flexDirection: 'row', alignItems: 'center', gap: 6, width: '50%', paddingVertical: 3 },
  mCellLabel: { flex: 1, fontSize: FontSize.xs },
  mCellValue: { fontSize: FontSize.xs, fontWeight: FontWeight.medium },
  mCellUnit: { fontSize: 9, fontWeight: FontWeight.regular },

  // Log drawer inputs
  mGroupLabel: { fontSize: 9, fontWeight: FontWeight.medium, letterSpacing: 0 },
  mDateInput: {
    height: 46,
    borderRadius: Radius.md,
    borderWidth: 1,
    paddingHorizontal: Spacing.md,
    fontSize: FontSize.base,
    fontWeight: FontWeight.medium,
  },
  mInputRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  mInputLabel: { width: 96, fontSize: FontSize.xs, fontWeight: FontWeight.medium },
  mInput: {
    height: 42,
    borderRadius: Radius.md,
    borderWidth: 1,
    paddingHorizontal: Spacing.md,
    paddingRight: 32,
    fontSize: FontSize.sm,
    fontWeight: FontWeight.regular,
    textAlign: 'right',
  },
  mInputUnit: { position: 'absolute', right: 10, top: 0, bottom: 0, fontSize: 10, textAlignVertical: 'center', lineHeight: 42 },

  // Section label
  sectionLabel: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
  sectionLabelText: { fontSize: 10, fontWeight: FontWeight.regular, letterSpacing: 0 },

  // Personal Records
  prRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
  },
  prName: { flex: 1, fontSize: FontSize.sm, marginRight: 12 },
  prRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  prTrend: { fontSize: 10, fontWeight: FontWeight.regular },
  prMax: { fontSize: FontSize.base, fontWeight: FontWeight.medium },
});

// Memoised: the router redraws every tab screen on each switch (its route
// wrapper re-renders when the focused path changes). The screen takes no
// props that change, so that redraw is skipped; its own state still redraws it.
export default memo(AnalyticsScreen);
