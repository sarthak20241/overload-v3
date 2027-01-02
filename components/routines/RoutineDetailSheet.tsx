import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { useBodyPause } from '@/hooks/useBodyPause';
import { useSpotlightComplete, useSpotlightTarget, useSpotlightTour } from '@/components/spotlight/SpotlightProvider';
import {
  Animated,
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  StyleSheet,
  BackHandler,
  Pressable,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useUser } from '@clerk/clerk-expo';
import { Icon } from '@/components/ui/Icon';
import { Portal } from '@/components/ui/Portal';
import { Colors, Spacing, Radius, FontSize, FontWeight } from '@/constants/theme';
import { ActivityTodayRow } from '@/components/workout/ActivityTodayRow';
import type { ActivityToday } from '@/lib/activityView';
import { useTheme } from '@/hooks/useTheme';
import { usesReps } from '@/lib/exercises';
import { readRoutineTargets, slotTargetLabel } from '@/lib/routineTargets';
import { useUnits } from '@/hooks/useBasicInfo';
import type { DistanceUnit } from '@/lib/unitPrefs';
import { track } from '@/lib/analytics';
import { ExerciseClipLoop, ExerciseClipThumb, FormLinkMark, openExerciseDetails } from '@/components/exercises/ExerciseClip';
import { exerciseClipId, useClipManifestVersion } from '@/lib/exerciseClips';
import { todayLocalISO } from '@/lib/programDates';
import { newWarmup, warmupMinutes, type WarmupMove } from '@/lib/warmup';
import { useYogaOffer } from '@/lib/warmupStore';
import { yogaOn } from '@/lib/yogaOffer';
import { slotKey, type SessionSwaps } from '@/lib/sessionSwaps';
import { useSwapCatalog } from '@/hooks/useSwapCatalog';
import { breaks } from '@/lib/ruledOut';
import { ExerciseSwapList } from '@/components/routines/ExerciseSwapList';
import { SheetHandle } from '@/components/ui/SheetHandle';
import { SheetLayer, type SheetLayerHandle } from '@/components/ui/SheetLayer';
import { useNativeSheet } from '@/hooks/useNativeSheet';
import { tr } from '@/lib/i18n';

// Shared routine-detail / session-preview sheet. Used by the Routines screen
// (tap a routine) and by the dashboard's "today" card (tap the suggestion).
// It only shows the actions the caller wires: pass onEdit to show Edit, pass
// onAskCoach to show "Ask Drona". Start Workout is always present. Pass
// allowSwap to let the person swap an exercise for this session only: the
// swaps go to onStartWorkout, and the routine itself is not changed.
//
// Rendered via the root <Portal> (NOT RN <Modal>) so it behaves on Android
// edge-to-edge — a <Modal> is a separate Dialog window inset by the system nav
// bar, leaving a gap under the sheet (see components/ui/Portal.tsx).

export interface RoutineExerciseRaw {
  exercise_id: string;
  sets: number;
  reps_min: number;
  reps_max: number;
  rest_seconds: number;
  order: number;
  note?: string | null;
  // Superset grouping ordinal (migration 0060). Members share a value and are
  // contiguous by `order`; null = solo. Drives the bracket/accent below.
  superset_group?: number | null;
  // Time / distance target (lib/routineTargets.ts); absent before its migration.
  target_duration_seconds?: number | null;
  target_distance_m?: number | null;
  exercises: {
    id: string;
    name: string;
    muscle_group: string;
    category: string;
    // Selected by every routines query (exercises(*)). Optional for rows
    // cached before the column existed and for guest rows.
    metric_type?: string | null;
  };
}

export interface RoutineRaw {
  id: string;
  user_id: string;
  name: string;
  description?: string;
  color?: string;
  created_at: string;
  routine_exercises: RoutineExerciseRaw[];
}

interface Props {
  routine: RoutineRaw | null;
  onClose: () => void;
  /** Called with this session's swaps (empty when none, or when swapping is off). */
  onStartWorkout: (swaps: SessionSwaps) => void;
  onEdit?: () => void;
  onAskCoach?: () => void;
  /** Show a swap button on each exercise (signed-in only; guests have no catalog to rank). */
  allowSwap?: boolean;
  /** True as the sheet starts to slide up, false once it is down. */
  onUpChange?: (up: boolean) => void;
  /** Built below the screen while nothing is open, so opening this routine only
   *  has to move the sheet (hooks/useNativeSheet `warm`). Call `begin` in the tap. */
  warm?: RoutineRaw | null;
  /** Today's walks and runs, above the buttons (the TODAY card's preview). Null hides the row. */
  activityToday?: ActivityToday | null;
  onActivityPress?: () => void;
}

/** `begin(id)`: start the slide of the sheet that is kept built, before React draws.
 *  `undoBegin`: closed again before `routine` was set. */
export type RoutineDetailSheetHandle = { begin: (routineId: string) => boolean; undoBegin: () => void };

/** "0:45 · " for a timed slot with a target, "8-12 reps · " for a rep slot, and
 *  nothing for a timed slot without one (its stored 8-12 reps is only the
 *  table default, not a prescription). */
function routineSlotLabel(re: RoutineExerciseRaw, unit: DistanceUnit): string {
  const target = slotTargetLabel(re.exercises?.metric_type, readRoutineTargets(re), unit);
  if (target) return `${target} · `;
  if (!usesReps(re.exercises?.metric_type)) return '';
  return tr('{x} reps · ', { x: re.reps_min === re.reps_max ? re.reps_min : `${re.reps_min}-${re.reps_max}` });
}

// The row clips start one after the other once the sheet is up. Each one builds
// a video player: six of them during the slide held the phone for up to 0.1 s
// (trace on a OnePlus, 2026-12-20). Until then a row shows the clip's still.
const CLIP_STEP_MS = 70;

/** Same object when there is nothing to clear, so no redraw. */
const noSwaps = (prev: SessionSwaps): SessionSwaps => (Object.keys(prev).length ? {} : prev);

/** How many of the yoga poses show their clip, each over the edge of the one before. */
const YOGA_CLIPS = 4;
const NO_POSES: WarmupMove[] = [];

/** The yoga warm-up this session opens with when it starts today (app/workout/[id].tsx). Empty = none. */
function useYogaWarmup(routine: RoutineRaw | null): WarmupMove[] {
  const { user } = useUser();
  const offer = useYogaOffer(user?.id);
  const today = todayLocalISO();
  return useMemo(() => {
    if (!routine || !offer || !yogaOn(offer, today)) return NO_POSES;
    return newWarmup(routine.routine_exercises.map((re) => re.exercises ?? {}), { on: true, yoga: true })?.moves ?? NO_POSES;
  }, [routine, offer, today]);
}

export const RoutineDetailSheet = forwardRef<RoutineDetailSheetHandle, Props>(function RoutineDetailSheet({ routine: openRoutine, onClose, onStartWorkout, onEdit, onAskCoach, allowSwap, onUpChange, warm = null, activityToday = null, onActivityPress }, handle) {
  const { C } = useTheme();
  // The routine stays on the sheet until the sheet is down.
  const { mounted, slid, onSheetLayout, begin, undoBegin, slideStyle, dimStyle } = useNativeSheet(!!openRoutine, { warm: !!warm, onSlideIn: () => onUpChange?.(true) });
  const layer = useRef<SheetLayerHandle>(null);
  useImperativeHandle(handle, () => ({
    begin: (id) => {
      const started = begin(id);
      if (started) layer.current?.wake();
      return started;
    },
    undoBegin: () => { layer.current?.rest(); undoBegin(); },
  }), [begin, undoBegin]);
  const lastRoutine = useRef(openRoutine);
  if (openRoutine) lastRoutine.current = openRoutine;
  const routine = openRoutine ?? (mounted ? lastRoutine.current : warm);
  // The owner drops onAskCoach together with the routine: keep its button in
  // place while the sheet goes down (nothing can be tapped by then).
  const lastAsk = useRef(onAskCoach);
  if (openRoutine) lastAsk.current = onAskCoach;
  const askCoach = onAskCoach ?? (openRoutine ? undefined : lastAsk.current);
  const rowCount = routine?.routine_exercises.length ?? 0;
  const poses = useYogaWarmup(routine);
  const clipCount = rowCount + Math.min(poses.length, YOGA_CLIPS);
  const [clipsOn, setClipsOn] = useState(0);
  useEffect(() => { if (!slid) setClipsOn(0); }, [slid]);
  useEffect(() => {
    // None starts while the sheet goes down. The ones that play go on: taking
    // them all away would cost the close its first picture.
    if (!openRoutine || !slid || clipsOn >= clipCount) return;
    const timer = setTimeout(() => setClipsOn((n) => n + 1), CLIP_STEP_MS);
    return () => clearTimeout(timer);
  }, [openRoutine, slid, clipsOn, clipCount]);
  const inUse = !!openRoutine || mounted;
  useBodyPause(inUse);
  const tellUp = useRef(onUpChange);
  tellUp.current = onUpChange;
  useEffect(() => { if (!mounted) tellUp.current?.(false); }, [mounted]);
  const units = useUnits();
  const insets = useSafeAreaInsets();
  // This session's swaps (slot key -> exercise), and the slot whose swap list is open.
  const [swaps, setSwaps] = useState<SessionSwaps>({});
  const [swapping, setSwapping] = useState<string | null>(null);
  // No phase passed: a swap here is for today's session, so today's limits count.
  const swapCatalog = useSwapCatalog(!!routine && !!allowSwap, !!swapping, openRoutine?.id, inUse && !!allowSwap);
  const canSwap = !!allowSwap && swapCatalog.available;
  // Rows decide still vs step number by exerciseClipId, which can change when the R2 manifest loads.
  useClipManifestVersion();
  // Only rows on screen play their clip (a long routine would otherwise run a
  // player per row); the rest show the still. Window kept in 40 px steps.
  const rowTops = useRef(new Map<number, number>());
  const [clipWin, setClipWin] = useState({ top: 0, height: 600 });
  const onListScroll = useCallback((y: number, h: number) => {
    const top = Math.max(0, Math.floor(y / 40) * 40);
    setClipWin((w) => (w.top === top && w.height === h ? w : { top, height: h }));
  }, []);
  const rowOnScreen = (i: number) => {
    const y = rowTops.current.get(i);
    return y != null && y + 80 > clipWin.top - 40 && y < clipWin.top + clipWin.height + 40;
  };
  // The exercise list remounts at the top when another routine opens or the
  // swap list closes, and a fresh ScrollView sends no onScroll: start the clip
  // window (and the row positions it reads) over, so the rows on screen play.
  useEffect(() => {
    rowTops.current.clear();
    setClipWin((w) => (w.top === 0 ? w : { ...w, top: 0 }));
  }, [routine?.id, swapping]);
  // Each opening starts from the routine's own plan, also the same routine
  // opened again before the sheet was down.
  const openId = openRoutine?.id;
  useEffect(() => {
    if (!openId) return;
    setSwaps(noSwaps);
    setSwapping(null);
  }, [openId]);
  // A sheet that stays built goes back to the plan and to its top once it is down.
  useEffect(() => {
    if (inUse) return;
    setSwaps(noSwaps);
    setSwapping(null);
    listRef.current?.scrollTo({ y: 0, animated: false });
  }, [inUse]);
  const catalogById = useMemo(() => new Map(swapCatalog.exercises.map((e) => [e.id, e])), [swapCatalog.exercises]);
  // The swap guide (lib/spotlight today_swap): the first exercise's swap
  // button, then Start. It waits while the swap list is open.
  // The first row scrolls with the list: back to the top before it is measured.
  const listRef = useRef<ScrollView>(null);
  const swapTarget = useSpotlightTarget('preview_swap', undefined, () => listRef.current?.scrollTo({ y: 0, animated: false }));
  const startTarget = useSpotlightTarget('preview_start');
  const swapTipUsed = useSpotlightTour('today_swap', !!openRoutine && slid && canSwap && !swapping);
  // Start ends the guide for good, on either step: no "Then start" on the
  // next preview for someone who has already started. Only once it showed.
  const swapGuideDone = useSpotlightComplete('today_swap', { onlyIfShown: true });

  // <Portal> has no onRequestClose (unlike RN <Modal>), so wire the Android
  // hardware back button to dismiss the sheet while it's open. On the swap
  // list it goes back to the session first.
  useEffect(() => {
    if (!openRoutine) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (swapping) setSwapping(null);
      else onClose();
      return true;
    });
    return () => sub.remove();
  }, [openRoutine, onClose, swapping]);

  if (!routine) return null;

  const sortedExercises = [...routine.routine_exercises].sort((a, b) => a.order - b.order);
  // Superset members are contiguous once sorted; flag the first of each run so we
  // can label it once and run a left accent down the whole group (a bracket).
  // What each slot holds now: its swap for this session, or the plan's exercise.
  const shownOf = (re: RoutineExerciseRaw) => swaps[slotKey(re)] ?? re.exercises;
  const swapCount = sortedExercises.filter((re) => swaps[slotKey(re)]).length;
  const swapSlot = swapping ? sortedExercises.find((re) => slotKey(re) === swapping) ?? null : null;
  const openSwap = (re: RoutineExerciseRaw) => {
    swapTipUsed();
    track('today_swap_opened', { routine_id: routine.id, swapped_already: !!swaps[slotKey(re)] });
    setSwapping(slotKey(re));
  };
  const supersetRows = sortedExercises.map((re, i) => {
    const g = re.superset_group ?? null;
    const prevG = i > 0 ? (sortedExercises[i - 1].superset_group ?? null) : null;
    return { grouped: g != null, isFirstInGroup: g != null && g !== prevG };
  });

  return (
    <Portal>
      <SheetLayer key={routine.id} ref={layer} open={!!openRoutine}>
        <Animated.View style={[StyleSheet.absoluteFill, dimStyle]}>
          <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: C.overlay }]} onPress={onClose} />
        </Animated.View>
        {/* The empty part above the sheet lets a tap through to the dim. */}
        <Animated.View style={[s.slide, slideStyle]} pointerEvents="box-none">
          <View
            onLayout={(e) => onSheetLayout(e, routine.id)}
            style={[s.detailSheet, swapSlot ? s.detailSheetTall : null, {
              backgroundColor: C.card,
              borderColor: C.border,
              paddingBottom: insets.bottom + Spacing.md,
            }]}
          >
            <SheetHandle style={[s.handle, { backgroundColor: C.handle }]} onClose={onClose} />

            {swapSlot ? (
              <ExerciseSwapList
                from={catalogById.get(shownOf(swapSlot).id) ?? shownOf(swapSlot)}
                original={swaps[slotKey(swapSlot)] ? (catalogById.get(swapSlot.exercise_id) ?? swapSlot.exercises) : null}
                exercises={swapCatalog.exercises}
                doneIds={swapCatalog.doneIds}
                kit={swapCatalog.kit}
                ruledOut={swapCatalog.ruledOut}
                excludeIds={new Set(sortedExercises.flatMap((re) => [shownOf(re).id, re.exercise_id]))}
                onPick={(row, tier) => {
                  const key = slotKey(swapSlot);
                  track('today_exercise_swapped', {
                    routine_id: routine.id,
                    tier,
                    done_before: swapCatalog.doneIds.has(row.id),
                    tagged: !!row.swap_pattern,
                    ruled_out: !!breaks(row, swapCatalog.ruledOut),
                  });
                  setSwaps((prev) => ({
                    ...prev,
                    [key]: { id: row.id, name: row.name, muscle_group: row.muscle_group, category: row.category, metric_type: row.metric_type ?? null },
                  }));
                  setSwapping(null);
                }}
                onRestore={() => {
                  track('today_swap_undone', { routine_id: routine.id });
                  setSwaps((prev) => {
                    const next = { ...prev };
                    delete next[slotKey(swapSlot)];
                    return next;
                  });
                  setSwapping(null);
                }}
                onBack={() => setSwapping(null)}
              />
            ) : (<>
            {/* Header */}
            <View style={s.detailHeader}>
              <View style={{ flex: 1 }}>
                <Text style={[s.detailTitle, { color: C.foreground }]} numberOfLines={3}>
                  {routine.name}
                </Text>
              </View>
              <TouchableOpacity onPress={onClose} style={[s.sheetCloseBtn, { backgroundColor: C.closeBtn }]}>
                <Icon name="x" size={15} color={C.foreground} />
              </TouchableOpacity>
            </View>

            {/* Exercises list */}
            <View style={s.detailExercisesLabel}>
              <Text style={[s.exercisesLabel, { color: C.textMuted }]}>
                {tr('EXERCISES ({n})', { n: sortedExercises.length })}
              </Text>
              {swapCount > 0 ? (
                <Text style={[s.swapCount, { color: C.accentText }]}>
                  {tr('{swapCount} swapped for today', { swapCount })}
                </Text>
              ) : null}
            </View>

            <ScrollView
              ref={listRef}
              style={{ flexShrink: 1, flexGrow: 0 }}
              contentContainerStyle={{ paddingHorizontal: Spacing.xl, paddingBottom: Spacing.md }}
              showsVerticalScrollIndicator
              scrollEventThrottle={100}
              onScroll={(e) => onListScroll(e.nativeEvent.contentOffset.y, e.nativeEvent.layoutMeasurement.height)}
              onLayout={(e) => { const h = e.nativeEvent.layout.height; setClipWin((w) => (w.height === h ? w : { ...w, height: h })); }}
            >
              {poses.length > 0 ? (
                <View style={[s.detailExRow, { borderBottomColor: C.borderSubtle }]} accessible>
                  <View style={s.yogaClips}>
                    {poses.slice(0, YOGA_CLIPS).map((m, i) => {
                      const clipId = exerciseClipId({ name: m.name });
                      return clipId ? (
                        <View key={m.name} style={[s.yogaClip, { borderColor: C.card }, i > 0 && s.yogaClipNext]}>
                          {/* They start after the exercises' own clips. */}
                          <ExerciseClipLoop clipId={clipId} live={clipsOn > rowCount + i && clipWin.top < 80} />
                        </View>
                      ) : null;
                    })}
                  </View>
                  <View style={s.detailExMain}>
                    <Text style={[s.detailExName, { color: C.foreground }]}>{tr('{poses} min yoga warm-up', { poses: warmupMinutes(poses) })}</Text>
                    <Text style={[s.detailExMeta, { color: C.textMuted }]}>{tr('{n} easy poses', { n: poses.length })}</Text>
                  </View>
                </View>
              ) : null}
              {sortedExercises.map((re, i) => {
                const { grouped, isFirstInGroup } = supersetRows[i];
                const shown = shownOf(re);
                const swapped = shown !== re.exercises;
                // What the drawer shows; the row itself stays a name and a target.
                const details = { muscleGroup: shown?.muscle_group, cue: swapped ? null : re.note, from: 'today' as const };
                return (
                  <View
                    key={`${re.exercise_id}-${i}`}
                    onLayout={(e) => {
                      const y = e.nativeEvent.layout.y;
                      if (rowTops.current.get(i) !== y) {
                        rowTops.current.set(i, y);
                        // No clip plays before the sheet is up, so a redraw
                        // then would only take time from the slide.
                        if (slid) setClipWin((w) => ({ ...w }));
                      }
                    }}
                  >
                    {isFirstInGroup ? (
                      <View style={s.supersetLabelRow}>
                        <Icon name="link" size={10} color={C.accentText} />
                        <Text style={[s.supersetLabel, { color: C.accentText }]}>{tr('SUPERSET')}</Text>
                      </View>
                    ) : null}
                    <View
                      style={[
                        s.detailExRow,
                        { borderBottomColor: C.borderSubtle },
                        grouped ? { borderLeftWidth: 3, borderLeftColor: C.primary, paddingLeft: 10 } : null,
                      ]}
                    >
                      {/* The form clip's still where there is one (a tap opens the
                          loop), else the step number (a tap opens the form links). */}
                      <ExerciseClipThumb
                        exercise={shown}
                        subject={details}
                        size={40}
                        live={i < clipsOn && rowOnScreen(i)}
                        fallback={
                          // As wide as a still, so every name starts on the same
                          // line. A tap opens the YouTube and Google form links.
                          <View style={[s.detailExDotSlot, s.detailExDotTap]}>
                            <View style={[s.detailExDot, { backgroundColor: C.primaryMuted }]}>
                              <Text style={[s.detailExIdx, { color: C.accentText }]}>{i + 1}</Text>
                            </View>
                            <FormLinkMark />
                          </View>
                        }
                      />
                      <Pressable
                        onPress={() => openExerciseDetails(shown, details)}
                        style={({ pressed }) => [s.detailExMain, { opacity: pressed ? 0.6 : 1 }]}
                        accessibilityRole="button"
                        accessibilityHint={tr("Opens how to do it and the coach's tip")}
                      >
                        <Text style={[s.detailExName, { color: C.foreground }]}>
                          {shown?.name || tr('Unknown')}
                        </Text>
                        {swapped ? (
                          <Text style={[s.detailExSwapped, { color: C.accentText }]}>
                            {tr('Swapped from {name}', { name: re.exercises?.name || tr('the plan') })}
                          </Text>
                        ) : null}
                        <Text style={[s.detailExMeta, { color: C.textMuted }]}>
                          {re.sets === 1 ? tr('{sets} set · {re}{rest_seconds}s rest', { sets: re.sets, re: routineSlotLabel(re, units.distance), rest_seconds: re.rest_seconds }) : tr('{sets} sets · {re}{rest_seconds}s rest', { sets: re.sets, re: routineSlotLabel(re, units.distance), rest_seconds: re.rest_seconds })}
                        </Text>
                      </Pressable>
                      {canSwap ? (
                        <TouchableOpacity
                          ref={re === sortedExercises[0] ? swapTarget : undefined}
                          onPress={() => openSwap(re)}
                          style={[s.swapBtn, { backgroundColor: swapped ? C.primaryMuted : C.closeBtn }]}
                          hitSlop={8}
                          accessibilityLabel={tr('Swap {name}', { name: shown?.name ?? tr('this exercise') })}
                        >
                          <Icon name="shuffle" size={12} color={swapped ? C.accentText : C.foreground} />
                        </TouchableOpacity>
                      ) : null}
                    </View>
                  </View>
                );
              })}
            </ScrollView>

            {activityToday && onActivityPress ? (
              <View style={s.activityToday}>
                <ActivityTodayRow line={activityToday} onPress={onActivityPress} />
              </View>
            ) : null}

            {/* Footer Actions */}
            <View style={s.detailFooter}>
              {onEdit ? (
                <TouchableOpacity
                  onPress={onEdit}
                  style={[s.secondaryBtn, { backgroundColor: C.muted, borderColor: C.border }]}
                  activeOpacity={0.8}
                >
                  <Icon name="edit-2" size={14} color={C.foreground} />
                  <Text style={[s.secondaryBtnText, { color: C.foreground }]} maxFontSizeMultiplier={1.15}>{tr('Edit')}</Text>
                </TouchableOpacity>
              ) : null}
              {askCoach ? (
                <TouchableOpacity
                  onPress={askCoach}
                  style={[s.secondaryBtn, { backgroundColor: C.muted, borderColor: C.border }]}
                  activeOpacity={0.8}
                >
                  <Icon name="message-circle" size={14} color={C.accentText} />
                  <Text style={[s.secondaryBtnText, { color: C.foreground }]} maxFontSizeMultiplier={1.15}>{tr('Ask Drona AI')}</Text>
                </TouchableOpacity>
              ) : null}
              <TouchableOpacity
                ref={startTarget}
                onPress={() => { swapGuideDone(); onStartWorkout(canSwap ? swaps : {}); }}
                style={[s.startWorkoutBtn, { backgroundColor: C.accent }]}
                activeOpacity={0.8}
              >
                <Icon name="play" size={16} color={C.primaryFg} />
                {/* The buttons share one row. On a 360 px phone, big text ran
                    to the edges of this one, so it grows only a little. */}
                <Text style={[s.startWorkoutBtnText, { color: C.primaryFg }]} maxFontSizeMultiplier={1.15} numberOfLines={1}>
                  {tr('Start Workout')}
                </Text>
              </TouchableOpacity>
            </View>
            </>)}
          </View>
        </Animated.View>
      </SheetLayer>
    </Portal>
  );
});

const s = StyleSheet.create({
  yogaClips: { flexDirection: 'row' },
  // The border is the card's own colour: it cuts each clip free from the one under it.
  yogaClip: { width: 44, height: 44, borderRadius: 13, borderWidth: 2, overflow: 'hidden' },
  yogaClipNext: { marginLeft: -18 },
  slide: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  handle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    alignSelf: 'center',
    marginTop: 12,
    marginBottom: 4,
    flexShrink: 0,
  },
  detailSheet: {
    borderTopLeftRadius: Radius.xxl,
    borderTopRightRadius: Radius.xxl,
    borderTopWidth: 1,
    paddingBottom: Spacing.xxl,
    // As tall as its exercises, up to this; past it the list scrolls.
    maxHeight: '80%',
  },
  // The swap list fills the sheet.
  detailSheetTall: {
    height: '80%',
  },
  detailHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.xl,
    paddingTop: Spacing.md,
    paddingBottom: Spacing.lg,
    gap: 12,
    flexShrink: 0,
  },
  detailTitle: {
    fontSize: FontSize.xl,
    fontWeight: FontWeight.bold,
    letterSpacing: -0.3,
  },
  sheetCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  detailExercisesLabel: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.xl,
    marginBottom: Spacing.sm,
    flexShrink: 0,
  },
  swapCount: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.semibold,
  },
  detailExSwapped: {
    fontSize: FontSize.xs,
    marginTop: 2,
  },
  swapBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  exercisesLabel: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.semibold,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  detailExDotSlot: { width: 40, alignItems: 'center' },
  // As tall as a still, so the play mark sits on the dot's corner.
  detailExDotTap: { height: 40, justifyContent: 'center' },
  // Fills the row's height, so the whole of it between tile and swap is a tap.
  detailExMain: { flex: 1, minHeight: 40, justifyContent: 'center' },
  detailExRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  // "SUPERSET" caption above the first member of a group; the rows below it carry
  // a lime left accent so the group reads as one bracketed block.
  supersetLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 8,
    marginBottom: 2,
    paddingLeft: 2,
  },
  supersetLabel: {
    fontSize: 9,
    fontWeight: FontWeight.bold,
    letterSpacing: 0.6,
  },
  detailExDot: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  detailExIdx: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
  },
  detailExName: {
    fontSize: FontSize.base,
    fontWeight: FontWeight.semibold,
  },
  detailExMeta: {
    fontSize: FontSize.xs,
    marginTop: 2,
  },
  activityToday: { paddingHorizontal: Spacing.xl, paddingTop: Spacing.md, flexShrink: 0 },
  detailFooter: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 10,
    paddingHorizontal: Spacing.xl,
    paddingTop: Spacing.lg,
    flexShrink: 0,
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: Spacing.lg,
    paddingVertical: 14,
    borderRadius: Radius.xl,
    borderWidth: 1,
    flexShrink: 0,
  },
  secondaryBtnText: {
    fontSize: FontSize.base,
    fontWeight: FontWeight.semibold,
  },
  startWorkoutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    borderRadius: Radius.xl,
    backgroundColor: Colors.primary,
    flex: 1,
  },
  startWorkoutBtnText: {
    fontSize: FontSize.base,
    fontWeight: FontWeight.black,
    color: Colors.primaryFg,
  },
});
