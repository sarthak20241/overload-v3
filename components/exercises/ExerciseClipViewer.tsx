/**
 * The big clip view: one exercise, its loop at full width, and how to do it.
 * Opened from any screen with openExerciseClip() (lib/exerciseClipViewer.ts);
 * mounted once at the root (app/_layout.tsx), above every other sheet, so a
 * clip in Drona's chat or in a workout opens over what the person was doing
 * and closes back to it.
 *
 * It is also the one home for everything there is to read about an exercise:
 * the coach's tip, the person's own note, the how-to steps. The Today preview
 * and the live workout show none of that text; a tap on the tile or on the name
 * opens this.
 *
 * It is a picture that moves, not a player: no scrubber, no sound, no pause.
 * The one control is Slow, because half speed is how a movement is studied.
 *
 * Every exercise also gets "More visual help": a YouTube search and a Google
 * image search for its form (lib/exerciseFormSearch.ts). An exercise with no
 * clip (custom, or invented by Drona) opens this view too, without the stage.
 *
 * Rendered via the root <Portal>, not RN <Modal> (Android edge-to-edge, see
 * components/ui/Portal.tsx).
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { BackHandler, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '@/components/ui/Icon';
import { Portal } from '@/components/ui/Portal';
import { Colors, FontSize, FontWeight, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { useSupabaseClient } from '@/lib/supabase';
import { haptics } from '@/lib/haptics';
import { track } from '@/lib/analytics';
import { closeExerciseClip, currentExerciseClip, subscribeExerciseClip } from '@/lib/exerciseClipViewer';
import { exerciseClipName, loadClipManifest } from '@/lib/exerciseClips';
import { everydaySteps } from '@/lib/exerciseSteps';
import { formVideosUrl } from '@/lib/exerciseFormSearch';
import { openFormImages, openFormVideos } from './openFormSearch';
import { ExerciseClipLoop, clipStageColor } from './ExerciseClip';
import { MiniAreaChart } from '@/components/ui/MiniAreaChart';
import { useExerciseNotes } from '@/hooks/useExerciseNotes';
import { useClerkUser } from '@/hooks/useClerkUser';
import { useIsGuestSession } from '@/lib/guestMode';
import { getGuestWorkoutsDetailed } from '@/lib/guestStore';
import { loadRecentWorkouts } from '@/lib/recentWorkouts';
import { exerciseProgress, type ExerciseProgress, type WorkoutRow } from '@/lib/exerciseProgress';
import { useUnits } from '@/hooks/useBasicInfo';
import { weightNum } from '@/lib/unitPrefs';
import { SheetHandle } from '@/components/ui/SheetHandle';
import { SheetSlide } from '@/components/ui/SheetSlide';
import { dec, locale, tr, trMuscle } from '@/lib/i18n';

// Above the coach sheets and every screen's own sheet (layer 0); below the
// spotlight guides (90) and the sign-up tour (100).
const VIEWER_LAYER = 50;
const STAGE_MAX = 440;

// How-to steps per catalog exercise, read once per app run. A row with no steps
// is kept as an empty list, so it is not asked for again; a missing row or a
// failed read is not kept, so the next open tries again.
const stepsCache = new Map<string, string[]>();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function useSteps(clipId: string | null): string[] {
  const supabase = useSupabaseClient();
  const [, bump] = useState(0);
  useEffect(() => {
    // Only a database row has steps: a local id (an offline custom exercise)
    // would fail on every open, since a failed read is not cached.
    if (!clipId || stepsCache.has(clipId) || !UUID.test(clipId)) return;
    let alive = true;
    (async () => {
      try {
        // A clip's id is its catalog exercise's id; with no clip, the caller's id.
        const { data, error } = await supabase
          .from('exercises')
          .select('instructions')
          .eq('id', clipId)
          .maybeSingle();
        // A failed read, or no row yet (a catalog row added later), is not
        // stored: the next open asks again instead of showing nothing all run.
        if (error || !data) return;
        const steps = Array.isArray(data?.instructions)
          ? (data!.instructions as unknown[]).filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
          : [];
        stepsCache.set(clipId, steps);
        if (alive) bump((n) => n + 1);
      } catch {
        // Offline: the clip still plays; the steps come next time.
      }
    })();
    return () => { alive = false; };
  }, [clipId, supabase]);
  return clipId ? stepsCache.get(clipId) ?? [] : [];
}

// Your own line for this exercise: the best set of each session in the last 90
// days. It reads the workouts the dashboard already shares (lib/recentWorkouts),
// so an open rarely costs a request. A failed read shows nothing.
function useProgress(openKey: string | null, ex: { id?: string | null; name?: string | null }): ExerciseProgress | null {
  const supabase = useSupabaseClient();
  const { user } = useClerkUser();
  const guest = useIsGuestSession();
  const [progress, setProgress] = useState<ExerciseProgress | null>(null);
  const userId = user?.id ?? null;
  useEffect(() => {
    setProgress(null);
    if (!openKey) return;
    let alive = true;
    (async () => {
      try {
        const workouts = guest || !userId ? getGuestWorkoutsDetailed() : await loadRecentWorkouts(supabase, userId);
        if (alive) setProgress(exerciseProgress(workouts as WorkoutRow[], ex));
      } catch {
        // Offline: the clip and the steps still show.
      }
    })();
    return () => { alive = false; };
    // Keyed on the open: `ex` is a new object each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openKey, guest, userId, supabase]);
  return progress;
}


function shortDay(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(locale(), { day: 'numeric', month: 'short' });
}

function ProgressBlock({ progress, width }: { progress: ExerciseProgress; width: number }) {
  const { C } = useTheme();
  const { lift } = useUnits();
  const { points, unit, latest, best, change } = progress;
  if (latest == null) {
    return (
      <View style={[s.progress, { backgroundColor: C.muted }]}>
        <Text style={[s.helpTitle, { color: C.foreground }]}>{tr('Your progress')}</Text>
        <Text style={[s.helpBody, { color: C.textMuted }]}>{tr('Log this once and your line starts here.')}</Text>
      </View>
    );
  }
  // Stored in kg; drawn and said in the person's unit.
  const show = (v: number) => (unit === 'kg' ? dec(weightNum(v, lift)) : String(Math.round(v)));
  const word = unit === 'kg' ? lift : unit;
  return (
    <View style={[s.progress, { backgroundColor: C.muted }]}>
      <Text style={[s.helpTitle, { color: C.foreground }]}>{tr('Your progress')}</Text>
      <View style={s.progressTop}>
        <Text style={[s.progressValue, { color: C.accent }]}>
          {show(latest)}<Text style={s.progressUnit}> {word}</Text>
        </Text>
        <View style={{ alignItems: 'flex-end' }}>
          {change != null && change !== 0 ? (
            <Text style={[s.progressDelta, { color: change > 0 ? C.successText : C.textMuted }]}>
              {change > 0 ? '+' : ''}{show(change)} {word}
            </Text>
          ) : null}
          <Text style={[s.helpBody, { color: C.textMuted }]}>
            {points.length === 1 ? tr('1 session') : tr('Best {best} {word} · {n} sessions', { best: show(best ?? latest), word, n: points.length })}
          </Text>
        </View>
      </View>
      {points.length > 1 ? (
        <MiniAreaChart
          data={points.map((p) => p.value)}
          labels={points.map((p) => shortDay(p.at))}
          width={width}
          height={110}
          color={C.accent}
          valueSuffix={` ${word}`}
          formatValue={show}
          lastPointColor={C.accent}
          tooltipBgColor={C.card}
          tooltipTextColor={C.foreground}
          accessibilityLabel={tr('Your best set per session, {n} sessions, latest {latest} {word}', { n: points.length, latest: show(latest), word })}
        />
      ) : null}
      <Text style={[s.helpBody, { color: C.textDim }]}>{tr('The best set of each session, last 90 days.')}</Text>
    </View>
  );
}

export function ExerciseClipViewer() {
  const subject = useSyncExternalStore(subscribeExerciseClip, currentExerciseClip, currentExerciseClip);
  const { C } = useTheme();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [slow, setSlow] = useState(false);
  const clipId = subject?.clipId ?? null;
  // The catalog row's own steps, else ours: the everyday lifts have none there.
  const rowSteps = useSteps(clipId ?? subject?.exerciseId ?? null);
  const ownSteps = everydaySteps(subject?.name);
  const steps = rowSteps.length > 0 ? rowSteps : ownSteps.length > 0 ? ownSteps : everydaySteps(clipId ? exerciseClipName(clipId) : null);
  // One key per open, with or without a clip.
  const openKey = subject ? clipId ?? `name:${subject.name}` : null;

  // The person's own sticky note. Rows no longer print it, so it is read here.
  const { noteFor } = useExerciseNotes(!!subject);
  const ownNote = noteFor(subject?.name);

  // The R2 manifest (clips added after this build, sharp copies): read once at
  // start-up and again on each open once it is 12 h old. A no-op while
  // CLIP_BASE_URL is empty. Mounted once at the root, so this is the one caller.
  useEffect(() => { loadClipManifest(); }, [openKey]);
  // A warm-up move is never logged, so it has no line to show.
  const progress = useProgress(subject?.from === 'warmup' ? null : openKey, { id: subject?.exerciseId ?? clipId, name: subject?.name });

  useEffect(() => {
    if (!subject) return;
    setSlow(false);
    track('exercise_clip_opened', { exercise: subject.name, from: subject.from ?? 'unknown', has_clip: clipId != null });
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      closeExerciseClip();
      return true;
    });
    return () => sub.remove();
    // One open = one event: keyed on the open, not on the subject object.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openKey]);

  if (!subject) return <Portal layer={VIEWER_LAYER}>{null}</Portal>;

  const stage = Math.min(width - Spacing.lg * 2, STAGE_MAX, Math.round(height * 0.5));
  const dark = clipId ? clipStageColor(clipId) !== '#ffffff' : false;
  const opened = { from: subject.from ?? 'unknown', hasClip: clipId != null };

  return (
    <Portal layer={VIEWER_LAYER}>
      <View style={s.root}>
        <Animated.View entering={FadeIn.duration(180)} exiting={FadeOut.duration(160)} style={StyleSheet.absoluteFill}>
          <Pressable
            style={[StyleSheet.absoluteFill, { backgroundColor: C.overlay }]}
            onPress={closeExerciseClip}
            accessibilityRole="button"
            accessibilityLabel={tr('Close')}
          />
        </Animated.View>
        <SheetSlide outMs={200}>
          <View
            style={[s.sheet, { backgroundColor: C.card, borderColor: C.border, maxHeight: height - insets.top - Spacing.xl }]}
          >
            <SheetHandle style={[s.handle, { backgroundColor: C.handle }]} onClose={closeExerciseClip} />
            <ScrollView
              showsVerticalScrollIndicator={false}
              bounces={false}
              contentContainerStyle={{ paddingHorizontal: Spacing.lg, paddingBottom: insets.bottom + Spacing.xl }}
            >
              {clipId ? (
              <View style={[s.stage, { width: stage, height: stage, backgroundColor: clipStageColor(clipId), borderColor: C.borderSubtle }]}>
                <ExerciseClipLoop clipId={clipId} hd slow={slow} />
                <Pressable
                  onPress={() => { haptics.selection(); setSlow((v) => !v); }}
                  hitSlop={8}
                  accessibilityRole="switch"
                  accessibilityState={{ checked: slow }}
                  accessibilityLabel={tr('Slow motion')}
                  style={[
                    s.slow,
                    slow
                      ? { backgroundColor: C.primary }
                      : { backgroundColor: dark ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.07)' },
                  ]}
                >
                  <Icon name="clock" size={11} color={slow ? C.primaryFg : dark ? '#ffffff' : '#333333'} />
                  <Text style={[s.slowText, { color: slow ? C.primaryFg : dark ? '#ffffff' : '#333333' }]}>{tr('Slow')}</Text>
                </Pressable>
              </View>
              ) : null}

              <View style={[s.titleRow, !clipId && { marginTop: 0 }]}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  {subject.muscleGroup && subject.muscleGroup !== 'Other' ? (
                    <Text style={[s.eyebrow, { color: C.textDim }]}>{trMuscle(subject.muscleGroup).toUpperCase()}</Text>
                  ) : null}
                  <Text style={[s.name, { color: C.foreground }]}>{subject.name}</Text>
                </View>
                <Pressable
                  onPress={closeExerciseClip}
                  hitSlop={10}
                  style={[s.close, { backgroundColor: C.closeBtn }]}
                  accessibilityRole="button"
                  accessibilityLabel={tr('Close')}
                >
                  <Icon name="x" size={14} color={C.foreground} />
                </Pressable>
              </View>

              {subject.cue ? (
                <View style={[s.cue, { backgroundColor: C.primaryMuted }]}>
                  <Text style={[s.cueLabel, { color: C.accentText }]}>{tr("COACH'S TIP")}</Text>
                  <Text style={[s.cueText, { color: C.foreground }]}>{subject.cue}</Text>
                </View>
              ) : null}

              {ownNote ? (
                <View style={[s.cue, { backgroundColor: C.muted }]}>
                  <Text style={[s.cueLabel, { color: C.textDim }]}>{tr('YOUR NOTE')}</Text>
                  <Text style={[s.cueText, { color: C.foreground }]}>{ownNote}</Text>
                </View>
              ) : null}

              {steps.length > 0 ? (
                <View style={s.steps}>
                  <Text style={[s.eyebrow, { color: C.textDim }]}>{tr('HOW TO DO IT')}</Text>
                  {steps.map((step, i) => (
                    <View key={i} style={s.step}>
                      <View style={[s.stepDot, { backgroundColor: C.muted }]}>
                        <Text style={[s.stepNum, { color: C.textSecondary }]}>{i + 1}</Text>
                      </View>
                      <Text style={[s.stepText, { color: C.textSecondary }]}>{step}</Text>
                    </View>
                  ))}
                </View>
              ) : null}

              {progress ? (
                <ProgressBlock progress={progress} width={Math.min(width, 520) - Spacing.lg * 2 - Spacing.md * 2} />
              ) : null}

              {formVideosUrl(subject.name) ? (
                <View style={[s.help, { backgroundColor: C.muted }]}>
                  <Text style={[s.helpTitle, { color: C.foreground }]}>
                    {clipId ? tr('More visual help') : tr('See how it is done')}
                  </Text>
                  <Text style={[s.helpBody, { color: C.textMuted }]}>
                    {tr('Videos and pictures open outside Overload.')}
                  </Text>
                  <View style={s.helpRow}>
                    <Pressable
                      onPress={() => openFormVideos(subject.name, opened)}
                      accessibilityRole="link"
                      accessibilityLabel={tr('Find videos of {name} on YouTube', { name: subject.name })}
                      style={({ pressed }) => [s.helpBtn, { borderColor: C.border, opacity: pressed ? 0.7 : 1 }]}
                    >
                      <Icon name="play-circle" size={13} color={C.foreground} />
                      <Text style={[s.helpBtnText, { color: C.foreground }]}>{tr('Find videos')}</Text>
                      <Icon name="arrow-up-right" size={11} color={C.textMuted} />
                    </Pressable>
                    <Pressable
                      onPress={() => openFormImages(subject.name, opened)}
                      accessibilityRole="link"
                      accessibilityLabel={tr('Find pictures of {name}', { name: subject.name })}
                      style={({ pressed }) => [s.helpBtn, { borderColor: C.border, opacity: pressed ? 0.7 : 1 }]}
                    >
                      <Icon name="image" size={13} color={C.foreground} />
                      <Text style={[s.helpBtnText, { color: C.foreground }]}>{tr('Find images')}</Text>
                      <Icon name="arrow-up-right" size={11} color={C.textMuted} />
                    </Pressable>
                  </View>
                </View>
              ) : null}
            </ScrollView>
          </View>
        </SheetSlide>
      </View>
    </Portal>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    borderTopLeftRadius: Radius.xxl,
    borderTopRightRadius: Radius.xxl,
    borderTopWidth: 1,
  },
  handle: { width: 40, height: 4, borderRadius: 2, alignSelf: 'center', marginTop: 12, marginBottom: Spacing.md },
  stage: {
    alignSelf: 'center',
    borderRadius: Radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  slow: {
    position: 'absolute',
    right: 10,
    bottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    height: 26,
    borderRadius: 13,
  },
  slowText: { fontSize: FontSize.sm, fontWeight: FontWeight.semibold },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.md, marginTop: Spacing.lg },
  eyebrow: { fontSize: FontSize.xs, fontWeight: FontWeight.bold, letterSpacing: 0.6 },
  name: { fontSize: FontSize.xxl, fontWeight: FontWeight.black, letterSpacing: -0.5, marginTop: 2 },
  close: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  cue: { borderRadius: Radius.md, padding: Spacing.md, marginTop: Spacing.lg, gap: 4 },
  cueLabel: { fontSize: FontSize.xs, fontWeight: FontWeight.bold, letterSpacing: 0.6 },
  cueText: { fontSize: FontSize.base, lineHeight: 20 },
  steps: { marginTop: Spacing.xl, gap: Spacing.md },
  step: { flexDirection: 'row', gap: Spacing.md, alignItems: 'flex-start' },
  stepDot: { width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  stepNum: { fontSize: FontSize.xs, fontWeight: FontWeight.bold },
  stepText: { flex: 1, fontSize: FontSize.base, lineHeight: 21 },
  progress: { borderRadius: Radius.lg, padding: Spacing.md, marginTop: Spacing.lg, gap: 6 },
  progressTop: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' },
  progressValue: { fontSize: FontSize.display, fontWeight: FontWeight.bold, letterSpacing: -0.5 },
  progressUnit: { fontSize: FontSize.lg, fontWeight: FontWeight.semibold },
  progressDelta: { fontSize: FontSize.base, fontWeight: FontWeight.bold },
  help: { borderRadius: Radius.lg, padding: Spacing.md, marginTop: Spacing.lg, gap: 4 },
  helpTitle: { fontSize: FontSize.base, fontWeight: FontWeight.bold },
  helpBody: { fontSize: FontSize.sm, lineHeight: 18 },
  helpRow: { flexDirection: 'row', gap: Spacing.sm, marginTop: Spacing.sm },
  helpBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
  },
  helpBtnText: { fontSize: FontSize.sm, fontWeight: FontWeight.semibold },
});
