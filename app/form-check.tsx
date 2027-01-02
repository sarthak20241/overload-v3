/**
 * Form check — full screen.
 *
 * Prop the phone, do a set, get one thing to fix. Pose estimation runs on the
 * device; only per-rep angles ever leave it.
 *
 * The screen is a small state machine because each step has a genuinely
 * different job: work out the rules, place the camera, watch the set, then hand
 * back one note. Mixing those into one view is what makes camera screens feel
 * chaotic.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '@/components/ui/Icon';
import { router, useLocalSearchParams } from 'expo-router';
import { Camera, useCameraDevice, useCameraPermission } from 'react-native-vision-camera';

import { HeroWash } from '@/components/ui/HeroWash';
import { useReturnToDrona } from '@/hooks/useReturnToDrona';
import { useTheme } from '@/hooks/useTheme';
import { Colors, FontSize, FontWeight, LetterSpacing, Radius, Spacing } from '@/constants/theme';
import { haptics } from '@/lib/haptics';
import { useSupabaseClient } from '@/lib/supabase';
import { PoseOverlay } from '@/components/form/PoseOverlay';
import { useFormSession } from '@/components/form/useFormSession';
import {
  isCapError,
  requestAuthoredRules,
  requestFormNote,
  type FormNote,
  type FormNoteResult,
} from '@/lib/form/api';
import { isPersistableId, resolveFormRules, type RuleResolution } from '@/lib/form/resolve';
import { summarize, unusableMessage, type FormSummary } from '@/lib/form/summarize';
import { OrbLoader } from '@/components/ui/OrbLoader';
import { tr } from '@/lib/i18n';

type Phase = 'resolving' | 'unsupported' | 'setup' | 'recording' | 'analyzing' | 'result';

export default function FormCheckScreen() {
  const { C } = useTheme();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const client = useSupabaseClient();

  const params = useLocalSearchParams<{ exerciseId?: string; name?: string; dronaSession?: string }>();
  useReturnToDrona(params.dronaSession);
  const exerciseId = typeof params.exerciseId === 'string' ? params.exerciseId : null;
  const exerciseName = typeof params.name === 'string' ? params.name : tr('this lift');

  const { hasPermission, requestPermission } = useCameraPermission();
  const cameraDevice = useCameraDevice('back');
  const [phase, setPhase] = useState<Phase>('resolving');
  const [rules, setRules] = useState<RuleResolution | null>(null);
  const [note, setNote] = useState<FormNote | null>(null);
  const [summary, setSummary] = useState<FormSummary | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  /**
   * One finish per set. The Done button sits under the user's thumb at the end
   * of a hard set, so a double tap is likely rather than exotic, and each call
   * spends one of a metered daily allowance.
   */
  const finishingRef = useRef(false);
  /** False once the screen is gone, so a late response cannot set state. */
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const session = useFormSession({
    spec: rules?.spec ?? null,
    paused: phase !== 'recording',
  });

  // ── resolve the rules for this exercise ───────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!exerciseId) {
        setProblem(tr('I do not know which lift to watch.'));
        setPhase('unsupported');
        return;
      }
      try {
        const resolution = await resolveFormRules({
          client,
          exercise: { id: exerciseId, name: exerciseName },
          authorSpec: (name) => requestAuthoredRules(client, name),
        });
        if (cancelled) return;
        setRules(resolution);
        if (!resolution.spec) {
          setProblem(
            resolution.unsupported
              ? tr('I cannot judge {exerciseName} from a phone camera. Pick a big compound lift and I will watch that instead.', { exerciseName })
              : tr('I do not have rules for {exerciseName} yet.', { exerciseName })
          );
          setPhase('unsupported');
          return;
        }
        setPhase('setup');
      } catch (e) {
        if (cancelled) return;
        // Working out the rules for a new lift costs a check. Running out
        // there is a "come back tomorrow", not a "this lift cannot be judged".
        setProblem(
          isCapError(e)
            ? capMessage(e.result)
            : tr('Something went wrong setting that up. Try again in a moment.')
        );
        setPhase('unsupported');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [client, exerciseId, exerciseName]);

  /**
   * True once asking again cannot help.
   *
   * iOS and Android only ever show the permission sheet once. After that
   * `requestPermission()` resolves false immediately, so a button wired
   * straight to it looks broken: the user taps, nothing happens, and there is
   * nothing on screen telling them the only way out is Settings.
   */
  const [permissionBlocked, setPermissionBlocked] = useState(false);

  const askForCamera = useCallback(async () => {
    const granted = await requestPermission();
    if (!granted && aliveRef.current) setPermissionBlocked(true);
  }, [requestPermission]);

  useEffect(() => {
    if (!hasPermission) void askForCamera();
  }, [hasPermission, askForCamera]);

  /** The camera itself failed: no device, hardware in use, config rejected. */
  const handleCameraError = useCallback((e: { message?: string }) => {
    console.warn('[form] camera error', e?.message);
    if (!aliveRef.current) return;
    setProblem(tr('I could not start the camera. {message}', { message: e?.message ?? 'Try again in a moment.' }));
    setPhase('unsupported');
  }, []);

  // ── finish the set and get the note ───────────────────────────────────────
  const handleFinish = useCallback(async () => {
    const spec = rules?.spec;
    if (!spec) return;
    // A second tap while the first is still in flight would spend another
    // check and race a second response into the same state.
    if (finishingRef.current) return;
    finishingRef.current = true;
    haptics.medium();

    try {
      const analysis = session.finish();
      if (!analysis) {
        // Returning here without moving the phase would leave the screen in
        // `recording` with a Done button that visibly does nothing.
        setNote(null);
        setSummary(null);
        setProblem(tr('I did not get a usable read on that set. Try another one.'));
        setPhase('result');
        return;
      }

      const built = summarize({
        analysis,
        spec,
        exerciseName,
        pattern: rules?.pattern ?? null,
        source: 'live',
      });
      setSummary(built);
      setPhase('analyzing');

      if (built.unusableReason) {
        setNote(null);
        setProblem(unusableMessage(built.unusableReason, spec));
        setPhase('result');
        return;
      }

      // Bundled library rows and guest customs have no database row to attach
      // the check to; the coaching still works, it just is not filed by id.
      const res = await requestFormNote({
        client,
        summary: built,
        exerciseId: exerciseId && isPersistableId(exerciseId) ? exerciseId : null,
      });
      // Backing out mid-analysis unmounts the screen; a response landing after
      // that must not set state on it.
      if (!aliveRef.current) return;
      if (res.kind === 'ok') {
        setNote(res.note);
        setProblem(null);
      } else if (res.kind === 'unusable') {
        setProblem(unusableMessage(res.reason, spec));
      } else if (res.kind === 'cap' || res.kind === 'no_access') {
        setProblem(capMessage(res));
      } else {
        setProblem(res.message);
      }
      setPhase('result');
    } catch (e) {
      // The request itself threw. Say so rather than stranding the screen in
      // `analyzing` with a spinner that never resolves.
      if (!aliveRef.current) return;
      setNote(null);
      // Not every throw is an Error; a bare string or object would otherwise
      // render as "That did not go through. undefined".
      const why = e instanceof Error && e.message ? e.message : tr('Try again in a moment.');
      setProblem(tr('That did not go through. {why}', { why }));
      setPhase('result');
    } finally {
      // Released on every path, including the early returns above: otherwise
      // "Check another set" would lead to a Done button that never works again.
      finishingRef.current = false;
    }
  }, [client, exerciseId, exerciseName, rules, session]);

  const startRecording = useCallback(() => {
    haptics.medium();
    session.reset();
    setNote(null);
    setProblem(null);
    setPhase('recording');
  }, [session]);

  const goAgain = useCallback(() => {
    setNote(null);
    setSummary(null);
    setProblem(null);
    session.reset();
    setPhase('setup');
  }, [session]);

  const close = useCallback(() => router.back(), []);

  // ── render ────────────────────────────────────────────────────────────────

  const showCamera = phase === 'setup' || phase === 'recording';

  return (
    <View style={[styles.root, { backgroundColor: C.background }]}>
      {!showCamera && <HeroWash />}
      {showCamera && hasPermission && cameraDevice && session.frameOutput && (
        <>
          <Camera
            style={StyleSheet.absoluteFill}
            isActive
            device={cameraDevice}
            outputs={[session.frameOutput]}
            onError={handleCameraError}
          />
          <PoseOverlay
            pose={session.pose}
            width={width}
            height={height}
            frameAspect={session.frameAspect}
            muted={session.live.wrongView || session.live.lowConfidence}
          />
        </>
      )}
      {showCamera && hasPermission && !cameraDevice && (
        <Centered>
          <Icon name="camera-off" size={28} color={C.textMuted} />
          <Text style={[styles.body, { color: C.textSecondary }]}>
            {tr('No back camera found. This needs a real device.')}
          </Text>
          <PrimaryButton label={tr('Back')} onPress={close} />
        </Centered>
      )}

      <View style={[styles.header, { paddingTop: insets.top + Spacing.sm }]}>
        <Pressable onPress={close} hitSlop={12} style={styles.closeBtn}>
          <Icon name="x" size={20} color={showCamera ? '#fff' : C.foreground} />
        </Pressable>
        <Text
          style={[styles.title, { color: showCamera ? '#fff' : C.foreground }]}
          numberOfLines={1}
        >
          {exerciseName}
        </Text>
        <View style={styles.closeBtn} />
      </View>

      {phase === 'resolving' && <Centered><OrbLoader size="large" state="searching" /></Centered>}

      {phase === 'unsupported' && (
        <Centered>
          <Icon name="eye-off" size={28} color={C.textMuted} />
          <Text style={[styles.body, { color: C.textSecondary }]}>{problem}</Text>
          <PrimaryButton label={tr('Back')} onPress={close} />
        </Centered>
      )}

      {phase === 'setup' && (
        <SetupPanel
          bottomInset={insets.bottom}
          setup={rules?.spec?.setup ?? ''}
          status={session.status}
          error={session.error}
          hasPermission={hasPermission}
          permissionBlocked={permissionBlocked}
          onRequestPermission={askForCamera}
          onOpenSettings={openAppSettings}
          onStart={startRecording}
        />
      )}

      {phase === 'recording' && (
        <RecordingPanel
          bottomInset={insets.bottom}
          live={session.live}
          onDone={handleFinish}
        />
      )}

      {phase === 'analyzing' && (
        <Centered>
          <OrbLoader size="large" />
          <Text style={[styles.body, { color: C.textSecondary }]}>
            {tr("Give me a second, I'm looking at that.")}
          </Text>
        </Centered>
      )}

      {phase === 'result' && (
        <ResultPanel
          bottomInset={insets.bottom}
          note={note}
          summary={summary}
          problem={problem}
          onAgain={goAgain}
          onClose={close}
        />
      )}
    </View>
  );
}

/** Take the user to this app's settings page, where camera access lives. */
function openAppSettings(): void {
  void Linking.openSettings().catch(() => {
    // Nothing sensible to do if the OS refuses; the copy already says where.
  });
}

/**
 * One wording for a spent allowance, wherever it is hit.
 *
 * Both the rule-authoring step and the analysis step are metered, so the same
 * user can meet this from two different places in the flow and must hear the
 * same thing.
 */
function capMessage(res: FormNoteResult): string {
  if (res.kind === 'no_access') {
    return tr('Form checks come with Drona AI. Start a plan to have me watch your sets.');
  }
  if (res.kind === 'cap' && res.scope === 'free') {
    return tr('That is your form checks for today. Come back tomorrow, or go Pro for more.');
  }
  return tr("You have used all of today's form checks. They reset in a day.");
}

// ── panels ──────────────────────────────────────────────────────────────────

function SetupPanel({
  bottomInset,
  setup,
  status,
  error,
  hasPermission,
  permissionBlocked,
  onRequestPermission,
  onOpenSettings,
  onStart,
}: {
  bottomInset: number;
  setup: string;
  status: string;
  error: string | null;
  hasPermission: boolean;
  permissionBlocked: boolean;
  onRequestPermission: () => void;
  onOpenSettings: () => void;
  onStart: () => void;
}) {
  if (!hasPermission) {
    // Once the OS has been answered, it will not ask again. Sending the user to
    // Settings is the only route back, so say that instead of offering a button
    // that silently does nothing.
    return (
      <Sheet bottomInset={bottomInset}>
        <Text style={styles.sheetLead}>{tr('I need the camera to watch your set.')}</Text>
        <Text style={styles.sheetSub}>
          {permissionBlocked
            ? tr('Camera access is turned off for Overload. Open Settings to switch it on, then come back.')
            : tr('Everything is worked out on your phone. Your video is never uploaded.')}
        </Text>
        <PrimaryButton
          label={permissionBlocked ? tr('Open Settings') : tr('Allow camera')}
          onPress={permissionBlocked ? onOpenSettings : onRequestPermission}
        />
      </Sheet>
    );
  }

  return (
    <Sheet bottomInset={bottomInset}>
      <Text style={styles.sheetLead}>{setup}</Text>
      {status === 'error' ? (
        <Text style={styles.sheetError}>{error}</Text>
      ) : status === 'loading' ? (
        <Text style={styles.sheetSub}>{tr('Warming up.')}</Text>
      ) : (
        <Text style={styles.sheetSub}>
          {tr('When you are set, start your work set. I will count and watch.')}
        </Text>
      )}
      <PrimaryButton label={tr("I'm ready")} onPress={onStart} disabled={status !== 'ready'} />
    </Sheet>
  );
}

function RecordingPanel({
  bottomInset,
  live,
  onDone,
}: {
  bottomInset: number;
  live: ReturnType<typeof useFormSession>['live'];
  onDone: () => void;
}) {
  const { C } = useTheme();
  // Haptic tick per rep, so the lifter gets confirmation without looking.
  const lastRep = useRef(0);
  useEffect(() => {
    if (live.reps > lastRep.current) {
      lastRep.current = live.reps;
      haptics.tick();
    }
  }, [live.reps]);

  return (
    <>
      <View style={styles.repBadge}>
        <Text style={styles.repCount}>{live.reps}</Text>
        <Text style={styles.repLabel}>{live.reps === 1 ? tr('rep') : tr('reps')}</Text>
      </View>

      {live.wrongView && <Banner text={tr('Turn the phone. I need your side.')} tone="warn" />}
      {!live.wrongView && live.lowConfidence && (
        <Banner text={tr('Step back so I can see all of you.')} tone="warn" />
      )}
      {!live.wrongView && !live.lowConfidence && live.cues.length > 0 && (
        <Banner text={live.cues[0].live} tone={live.cues[0].severity === 'bad' ? 'bad' : 'warn'} />
      )}

      <Sheet bottomInset={bottomInset} transparent>
        <View style={styles.depthTrack}>
          <View style={[[styles.depthFill, { backgroundColor: C.primary }], { width: `${Math.round(live.depth * 100)}%` }]} />
        </View>
        <PrimaryButton label={tr('Done')} onPress={onDone} />
      </Sheet>
    </>
  );
}

function ResultPanel({
  bottomInset,
  note,
  summary,
  problem,
  onAgain,
  onClose,
}: {
  bottomInset: number;
  note: FormNote | null;
  summary: FormSummary | null;
  problem: string | null;
  onAgain: () => void;
  onClose: () => void;
}) {
  const { C } = useTheme();

  return (
    <ScrollView
      contentContainerStyle={[styles.resultScroll, { paddingBottom: bottomInset + Spacing.xl }]}
    >
      {note ? (
        <>
          <View style={styles.scoreRing}>
            <Text style={[styles.scoreValue, { color: C.primary }]}>{note.score}</Text>
            <Text style={styles.scoreOutOf}>{tr('out of 100')}</Text>
          </View>
          {note.headline && (
            <Text style={[styles.resultHeadline, { color: C.foreground }]}>{note.headline}</Text>
          )}
          <Text style={[styles.resultNote, { color: C.textSecondary }]}>{note.note}</Text>

          {summary && summary.cues.length > 0 && (
            <View style={styles.cueList}>
              {summary.cues.slice(0, 3).map((cue) => (
                <View key={cue.id} style={[styles.cueRow, { borderColor: C.borderSubtle }]}>
                  <View
                    style={[
                      styles.cueDot,
                      { backgroundColor: cue.severity === 'bad' ? C.dangerText : C.warningText },
                    ]}
                  />
                  <View style={styles.cueText}>
                    <Text style={[styles.cueTitle, { color: C.foreground }]}>{cue.live}</Text>
                    <Text style={[styles.cueDetail, { color: C.textMuted }]}>{cue.detail}</Text>
                  </View>
                  <Text style={[styles.cueCount, { color: C.textDim }]}>
                    {cue.count} {cue.count === 1 ? tr('rep') : tr('reps')}
                  </Text>
                </View>
              ))}
            </View>
          )}

          {summary && (
            <Text style={[styles.resultMeta, { color: C.textDim }]}>
              {summary.repCount === 1 ? tr('{repCount} rep counted', { repCount: summary.repCount }) : tr('{repCount} reps counted', { repCount: summary.repCount })}
            </Text>
          )}
        </>
      ) : (
        <View style={styles.problemBox}>
          <Icon name="eye-off" size={24} color={C.textMuted} />
          <Text style={[styles.resultNote, { color: C.textSecondary }]}>{problem}</Text>
        </View>
      )}

      <PrimaryButton label={tr('Check another set')} onPress={onAgain} />
      <Pressable onPress={onClose} style={styles.secondaryBtn}>
        <Text style={[styles.secondaryLabel, { color: C.textMuted }]}>{tr('Done for now')}</Text>
      </Pressable>
    </ScrollView>
  );
}

// ── small pieces ────────────────────────────────────────────────────────────

function Centered({ children }: { children: React.ReactNode }) {
  return <View style={styles.centered}>{children}</View>;
}

function Sheet({
  children,
  bottomInset,
  transparent,
}: {
  children: React.ReactNode;
  bottomInset: number;
  transparent?: boolean;
}) {
  return (
    <View
      style={[
        styles.sheet,
        { paddingBottom: bottomInset + Spacing.lg },
        transparent && styles.sheetTransparent,
      ]}
    >
      {children}
    </View>
  );
}

function Banner({ text, tone }: { text: string; tone: 'warn' | 'bad' }) {
  return (
    <View style={[styles.banner, tone === 'bad' ? styles.bannerBad : styles.bannerWarn]}>
      <Text style={styles.bannerText}>{text}</Text>
    </View>
  );
}

function PrimaryButton({
  label,
  onPress,
  disabled,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  const { C } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        [styles.primaryBtn, { backgroundColor: C.accent }],
        disabled && styles.primaryBtnDisabled,
        pressed && !disabled && styles.primaryBtnPressed,
      ]}
    >
      <Text style={[styles.primaryLabel, { color: C.primaryFg }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.lg,
    paddingBottom: Spacing.sm,
  },
  closeBtn: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  title: {
    flex: 1,
    textAlign: 'center',
    fontSize: FontSize.base,
    fontWeight: FontWeight.semibold,
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.md,
    paddingHorizontal: Spacing.xl,
  },
  body: { fontSize: FontSize.base, textAlign: 'center', lineHeight: 22 },

  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    padding: Spacing.lg,
    gap: Spacing.md,
    backgroundColor: 'rgba(10,10,10,0.82)',
  },
  sheetTransparent: { backgroundColor: 'transparent' },
  sheetLead: {
    color: '#fff',
    fontSize: FontSize.lg,
    fontWeight: FontWeight.semibold,
    lineHeight: 26,
  },
  sheetSub: { color: 'rgba(255,255,255,0.7)', fontSize: FontSize.sm, lineHeight: 20 },
  sheetError: { color: Colors.danger, fontSize: FontSize.sm, lineHeight: 20 },

  repBadge: { position: 'absolute', top: '18%', alignSelf: 'center', alignItems: 'center' },
  repCount: { color: '#fff', fontSize: 72, fontWeight: FontWeight.bold, lineHeight: 78 },
  repLabel: {
    color: 'rgba(255,255,255,0.65)',
    fontSize: FontSize.sm,
    letterSpacing: LetterSpacing.eyebrow,
    textTransform: 'uppercase',
  },

  banner: {
    position: 'absolute',
    top: '42%',
    alignSelf: 'center',
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.sm,
    borderRadius: Radius.full,
  },
  bannerWarn: { backgroundColor: 'rgba(245,158,11,0.92)' },
  bannerBad: { backgroundColor: 'rgba(212,87,78,0.92)' },
  bannerText: { color: '#0a0a0a', fontSize: FontSize.base, fontWeight: FontWeight.semibold },

  depthTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.2)',
    overflow: 'hidden',
  },
  depthFill: { height: '100%', backgroundColor: Colors.primary },

  resultScroll: { padding: Spacing.lg, gap: Spacing.md },
  scoreRing: { alignItems: 'center', paddingVertical: Spacing.lg },
  scoreValue: { color: Colors.primary, fontSize: 56, fontWeight: FontWeight.bold, lineHeight: 60 },
  scoreOutOf: {
    color: 'rgba(255,255,255,0.5)',
    fontSize: FontSize.xs,
    letterSpacing: LetterSpacing.eyebrow,
    textTransform: 'uppercase',
  },
  resultHeadline: { fontSize: FontSize.xl, fontWeight: FontWeight.semibold, textAlign: 'center' },
  resultNote: { fontSize: FontSize.base, lineHeight: 24, textAlign: 'center' },
  resultMeta: { fontSize: FontSize.sm, textAlign: 'center' },

  cueList: { gap: Spacing.sm, marginTop: Spacing.md },
  cueRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.sm,
    padding: Spacing.md,
    borderWidth: 1,
    borderRadius: Radius.lg,
  },
  cueDot: { width: 8, height: 8, borderRadius: 4, marginTop: 5 },
  cueText: { flex: 1, gap: 2 },
  cueTitle: { fontSize: FontSize.base, fontWeight: FontWeight.semibold },
  cueDetail: { fontSize: FontSize.sm, lineHeight: 19 },
  cueCount: { fontSize: FontSize.xs },

  problemBox: { alignItems: 'center', gap: Spacing.md, paddingVertical: Spacing.xl },

  primaryBtn: {
    backgroundColor: Colors.primary,
    borderRadius: Radius.lg,
    paddingVertical: Spacing.md,
    alignItems: 'center',
  },
  primaryBtnPressed: { opacity: 0.85 },
  primaryBtnDisabled: { opacity: 0.4 },
  primaryLabel: {
    color: Colors.primaryFg,
    fontSize: FontSize.base,
    fontWeight: FontWeight.semibold,
  },
  secondaryBtn: { alignItems: 'center', paddingVertical: Spacing.md },
  secondaryLabel: { fontSize: FontSize.sm },
});
