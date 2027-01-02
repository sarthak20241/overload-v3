import { useState, useCallback, useMemo, useRef } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet,
} from 'react-native';
import { Icon } from '@/components/ui/Icon';
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { Colors, Spacing, Radius, FontSize, FontWeight } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { useUnits } from '@/hooks/useBasicInfo';
import { track, trackError } from '@/lib/analytics';
import { useToast } from '@/components/ui/Toast';
import { useSync } from '@/components/SyncProvider';
import { enqueueWorkout, getPendingWorkouts } from '@/lib/syncQueue';
import { buildHevyImport, type ImportUnit, type HevyImportSummary } from '@/lib/hevyImport';
import { OrbLoader } from '@/components/ui/OrbLoader';
import { locale, tr } from '@/lib/i18n';

type Phase = 'idle' | 'picking' | 'parsed' | 'importing' | 'done';

interface ImportOutcome {
  synced: number;
  queued: number;   // enqueued but not yet on the server (offline / mid-flush)
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
// How long to keep nudging the sync queue before calling the rest "will finish
// later". Generous — a big import is many inserts over gym wifi.
const SYNC_WAIT_MS = 60_000;

// Sources we can import from. Only Hevy is wired up today; the list keeps the
// screen ready for CSV exports from other apps later.
const SOURCES = [
  { key: 'hevy', name: 'Hevy', blurb: tr('Export Workouts → CSV, then pick the file here.'), enabled: true },
] as const;

function fmtDate(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleDateString(locale(), { month: 'short', day: 'numeric', year: 'numeric' });
}

export function HevyImportFlow({ userId, onHistory, compact = false }: {
  userId: string;
  onHistory?: () => void;
  compact?: boolean;
}) {
  const { C } = useTheme();
  const toast = useToast();
  const { flushNow } = useSync();
  const inFlight = useRef(false);
  const [csvText, setCsvText] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string>('');
  // Hevy writes the file in the unit the person lifts in, so start on theirs.
  const { lift } = useUnits();
  const [unit, setUnit] = useState<ImportUnit>(lift);
  const [phase, setPhase] = useState<Phase>('idle');
  const [parseError, setParseError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<ImportOutcome | null>(null);
  const [syncedSoFar, setSyncedSoFar] = useState(0);

  // Re-map whenever the file or unit changes. Cheap (a few thousand rows), pure.
  const built = useMemo(() => {
    if (!csvText || !userId) return null;
    try {
      return buildHevyImport({ csvText, userId, unit });
    } catch {
      return null;
    }
  }, [csvText, userId, unit]);

  const summary: HevyImportSummary | null = built?.summary ?? null;

  const pickFile = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setPhase('picking');
    setParseError(null);
    setOutcome(null);
    try {
      const res = await DocumentPicker.getDocumentAsync({
        // Broad set: iOS/Android surface CSVs under several MIME/UTI names.
        type: ['text/csv', 'text/comma-separated-values', 'application/csv', 'application/vnd.ms-excel', 'text/plain', '*/*'],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (res.canceled || !res.assets?.[0]) return;
      const asset = res.assets[0];
      const cachedFile = new File(asset.uri);
      let text: string;
      try {
        text = await cachedFile.text();
      } finally {
        try { cachedFile.delete(); } catch { /* cache cleanup is best effort */ }
      }

      // Guard: make sure this actually looks like a Hevy export before previewing.
      const head = text.slice(0, 500).toLowerCase();
      if (!head.includes('exercise_title') || !head.includes('start_time')) {
        track('import_file_rejected', { source: 'hevy', reason: 'not_hevy_format' });
        setCsvText(null);
        setPhase('idle');
        setParseError(tr("That file doesn't look like a Hevy export. In Hevy: Settings → Export & Import Data → Export Workouts."));
        return;
      }
      setFileName(asset.name ?? 'workouts.csv');
      setCsvText(text);
      setPhase('parsed');
      track('import_file_picked', { source: 'hevy', bytes: text.length });
    } catch (err: any) {
      track('import_file_rejected', { source: 'hevy', reason: 'read_error' });
      setParseError(tr("Couldn't read that file: {message}", { message: String(err?.message ?? err) }));
    } finally {
      inFlight.current = false;
      setPhase((current) => current === 'picking' ? 'idle' : current);
    }
  }, []);

  const runImport = useCallback(async () => {
    if (!built || inFlight.current) return;
    const { workouts } = built;
    if (workouts.length === 0) {
      toast.error(tr('Nothing to import from that file.'));
      return;
    }
    inFlight.current = true;
    setPhase('importing');
    setSyncedSoFar(0);
    const importStartedAt = Date.now();
    track('import_started', { source: 'hevy', workout_count: workouts.length });
    try {
      // Skip any workout already queued this session (deterministic clientId
      // means re-importing is also DB-safe; the unique index dedupes server-side).
      for (const workout of workouts) {
        // Check just before enqueueing because a second card can be importing.
        if (!getPendingWorkouts(userId).some((item) => item.clientId === workout.clientId)) {
          await enqueueWorkout(userId, workout);
        }
      }

      const importedIds = new Set(workouts.map((w) => w.clientId));
      const total = workouts.length;
      const remaining = () => getPendingWorkouts(userId).filter((w) => importedIds.has(w.clientId)).length;

      // Drive the flush and poll actual queue state. flushNow() is single-in-
      // flight (a background retry may already be flushing), so we can't trust one
      // call to have flushed *our* entries — poll until they clear (or time out),
      // nudging another flush whenever the queue goes idle with work left.
      const flushP = flushNow();
      const deadline = Date.now() + SYNC_WAIT_MS;
      let left = remaining();
      while (left > 0 && Date.now() < deadline) {
        setSyncedSoFar(total - left);
        await sleep(600);
        void flushNow(); // no-op while a flush is in flight; resumes it once idle
        left = remaining();
      }
      await flushP.catch(() => {});
      left = remaining();
      const synced = total - left;
      setSyncedSoFar(synced);
      setOutcome({ synced, queued: left });
      setPhase('done');
      track('import_completed', { source: 'hevy', requested: total, synced, queued: left, duration_ms: Date.now() - importStartedAt });
      if (left === 0) toast.success((synced === 1 ? tr('Imported {synced} workout.', { synced }) : tr('Imported {synced} workouts.', { synced })));
      else toast.info(tr("{synced} imported, {left} will finish syncing when you're online.", { synced, left }));
    } catch (err: any) {
      trackError(err, { where: 'hevy_import' });
      track('import_failed', { source: 'hevy', workout_count: workouts.length });
      setPhase('parsed');
      toast.error(tr('Import failed: {message}', { message: String(err?.message ?? err) }));
    } finally {
      inFlight.current = false;
    }
  }, [built, userId, flushNow, toast]);

  const reset = useCallback(() => {
    setCsvText(null);
    setFileName('');
    setParseError(null);
    setOutcome(null);
    setPhase('idle');
  }, []);

  return (
    <>
    {/* Source card — Hevy */}
    {!compact && SOURCES.map((src) => (
      <View key={src.key} style={[styles.card, { backgroundColor: C.card, borderColor: C.borderSubtle }]}>
        <View style={styles.srcRow}>
          <View style={[styles.srcBadge, { backgroundColor: `${C.primary}22` }]}>
            <Icon name="download-cloud" size={16} color={C.accentText} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.srcName, { color: C.foreground }]}>{src.name}</Text>
            <Text style={[styles.srcBlurb, { color: C.mutedFg }]}>{src.blurb}</Text>
          </View>
        </View>
      </View>
    ))}

    {parseError && (
      <Animated.View entering={FadeIn} style={[styles.errorCard, { borderColor: 'rgba(212,87,78,0.25)', backgroundColor: 'rgba(212,87,78,0.08)' }]}>
        <Icon name="alert-triangle" size={13} color={Colors.danger} />
        <Text style={[styles.errorText, { color: C.foreground }]}>{parseError}</Text>
      </Animated.View>
    )}

    {/* Pick / preview */}
    {(phase === 'idle' || phase === 'picking') && (
      <TouchableOpacity
        accessibilityRole="button"
        disabled={phase === 'picking'}
        onPress={pickFile}
        activeOpacity={0.85}
        style={[styles.pickBtn, { borderColor: C.border, backgroundColor: C.muted }]}
      >
        <Icon name="upload" size={16} color={C.accentText} />
        <Text style={[styles.pickBtnText, { color: C.foreground }]}>{tr('Choose Hevy CSV file')}</Text>
      </TouchableOpacity>
    )}

    {(phase === 'parsed' || phase === 'importing') && summary && (
      <Animated.View entering={FadeInDown}>
        {/* File chip */}
        <View style={[styles.fileChip, { backgroundColor: C.muted, borderColor: C.border }]}>
          <Icon name="file-text" size={13} color={C.mutedFg} />
          <Text style={[styles.fileName, { color: C.foreground }]} numberOfLines={1}>{fileName}</Text>
          {phase === 'parsed' && (
            <TouchableOpacity onPress={reset} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Icon name="x" size={14} color={C.textMuted} />
            </TouchableOpacity>
          )}
        </View>

        {/* Unit toggle */}
        <Text style={[styles.sectionLabel, { color: C.textMuted }]}>{tr('WEIGHT UNIT IN HEVY')}</Text>
        <View style={[styles.unitRow, { backgroundColor: C.muted, borderColor: C.border }]}>
          {(['kg', 'lbs'] as ImportUnit[]).map((u) => {
            const active = unit === u;
            return (
              <TouchableOpacity
                key={u}
                accessibilityRole="button"
                accessibilityLabel={u === 'kg' ? tr('Kilograms') : tr('Pounds')}
                accessibilityState={{ selected: active }}
                onPress={() => setUnit(u)}
                disabled={phase === 'importing'}
                activeOpacity={0.85}
                style={[styles.unitBtn, active && { backgroundColor: C.primary }]}
              >
                <Text style={[styles.unitBtnText, { color: active ? C.primaryFg : C.mutedFg }]}>{u}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
        <Text style={[styles.hint, { color: C.textMuted }]}>
          {tr('Hevy exports weights in whichever unit your account uses. Pick the same one so the numbers land right.')}
        </Text>

        {/* Preview stats */}
        <View style={[styles.statsCard, { backgroundColor: C.card, borderColor: C.borderSubtle }]}>
          <Stat C={C} label={tr('Workouts')} value={String(summary.workoutCount)} />
          <View style={[styles.statDiv, { backgroundColor: C.borderSubtle }]} />
          <Stat C={C} label={tr('Sets')} value={summary.setCount.toLocaleString(locale())} />
          <View style={[styles.statDiv, { backgroundColor: C.borderSubtle }]} />
          <Stat C={C} label={tr('Exercises')} value={String(summary.exerciseCount)} />
        </View>
        {(summary.earliest || summary.newExerciseCount > 0 || summary.skippedWorkoutCount > 0) && (
          <View style={{ marginTop: 8, gap: 4 }}>
            {summary.earliest && (
              <Note C={C} icon="calendar" text={`${fmtDate(summary.earliest)} – ${fmtDate(summary.latest)}`} />
            )}
            {summary.newExerciseCount > 0 && (
              <Note C={C} icon="plus-circle" text={(summary.newExerciseCount === 1 ? tr('{newExerciseCount} new exercise added to your library', { newExerciseCount: summary.newExerciseCount }) : tr('{newExerciseCount} new exercises added to your library', { newExerciseCount: summary.newExerciseCount }))} />
            )}
            {summary.skippedWorkoutCount > 0 && (
              <Note C={C} icon="alert-circle" text={(summary.skippedWorkoutCount === 1 ? tr('{skippedWorkoutCount} workout skipped (unreadable date)', { skippedWorkoutCount: summary.skippedWorkoutCount }) : tr('{skippedWorkoutCount} workouts skipped (unreadable date)', { skippedWorkoutCount: summary.skippedWorkoutCount }))} />
            )}
          </View>
        )}

        <TouchableOpacity
          accessibilityRole="button"
          onPress={runImport}
          disabled={phase === 'importing' || summary.workoutCount === 0}
          activeOpacity={0.85}
          style={[styles.primaryBtn, { backgroundColor: C.accent, marginTop: Spacing.xl, opacity: phase === 'importing' ? 0.7 : 1 }]}
        >
          {phase === 'importing' ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <OrbLoader size="small" color={C.primaryFg} />
              <Text style={[styles.primaryBtnText, { color: C.primaryFg }]}>
                {tr('Importing… {syncedSoFar}/{workoutCount}', { syncedSoFar, workoutCount: summary.workoutCount })}
              </Text>
            </View>
          ) : (
            <Text style={[styles.primaryBtnText, { color: C.primaryFg }]}>
              {summary.workoutCount === 1 ? tr('Import {workoutCount} workout', { workoutCount: summary.workoutCount }) : tr('Import {workoutCount} workouts', { workoutCount: summary.workoutCount })}
            </Text>
          )}
        </TouchableOpacity>
      </Animated.View>
    )}

    {/* Result */}
    {phase === 'done' && outcome && (
      <Animated.View entering={FadeInDown} style={[styles.doneCard, { backgroundColor: C.card, borderColor: C.borderSubtle }]}>
        <View style={[styles.doneIcon, { backgroundColor: `${C.primary}22` }]}>
          <Icon name="check" size={22} color={C.accentText} />
        </View>
        <Text style={[styles.doneTitle, { color: C.foreground }]}>
          {outcome.synced === 1 ? tr('Imported {synced} workout', { synced: outcome.synced }) : tr('Imported {synced} workouts', { synced: outcome.synced })}
        </Text>
        {outcome.queued > 0 && (
          <Text style={[styles.doneBody, { color: C.mutedFg }]}>
            {tr("{queued} more will finish syncing when you're back online.", { queued: outcome.queued })}
          </Text>
        )}
        <View style={{ flexDirection: 'row', gap: 8, marginTop: Spacing.lg }}>
          {onHistory && <TouchableOpacity
            onPress={onHistory}
            activeOpacity={0.85}
            style={[styles.primaryBtn, { backgroundColor: C.accent, flex: 1 }]}
          >
            <Text style={[styles.primaryBtnText, { color: C.primaryFg }]}>{tr('View History')}</Text>
          </TouchableOpacity>}
          <TouchableOpacity
            onPress={reset}
            activeOpacity={0.85}
            style={[styles.secondaryBtn, { borderColor: C.border, backgroundColor: C.muted }]}
          >
            <Text style={[styles.secondaryBtnText, { color: C.foreground }]}>{tr('Import another')}</Text>
          </TouchableOpacity>
        </View>
      </Animated.View>
    )}
    </>
  );
}

function Stat({ C, label, value }: { C: any; label: string; value: string }) {
  return (
    <View style={{ flex: 1, alignItems: 'center' }}>
      <Text style={[styles.statValue, { color: C.foreground }]}>{value}</Text>
      <Text style={[styles.statLabel, { color: C.textMuted }]}>{label}</Text>
    </View>
  );
}

function Note({ C, icon, text }: { C: any; icon: any; text: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <Icon name={icon} size={12} color={C.textMuted} />
      <Text style={{ fontSize: FontSize.xs, color: C.mutedFg }}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: Radius.lg, padding: Spacing.lg, marginBottom: Spacing.lg },
  srcRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  srcBadge: { width: 40, height: 40, borderRadius: Radius.md, alignItems: 'center', justifyContent: 'center' },
  srcName: { fontSize: FontSize.base, fontWeight: FontWeight.bold },
  srcBlurb: { fontSize: FontSize.xs, marginTop: 2 },

  pickBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    borderWidth: 1, borderRadius: Radius.lg, paddingVertical: 16, borderStyle: 'dashed',
  },
  pickBtnText: { fontSize: FontSize.base, fontWeight: FontWeight.semibold },

  fileChip: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    borderWidth: 1, borderRadius: Radius.md, paddingHorizontal: 12, paddingVertical: 10, marginBottom: Spacing.lg,
  },
  fileName: { flex: 1, fontSize: FontSize.sm, fontWeight: FontWeight.medium },

  sectionLabel: { fontSize: 10, fontWeight: FontWeight.semibold, letterSpacing: 0.6, marginBottom: 6 },
  unitRow: { flexDirection: 'row', borderWidth: 1, borderRadius: Radius.md, padding: 3, gap: 3 },
  unitBtn: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: Radius.sm },
  unitBtnText: { fontSize: FontSize.sm, fontWeight: FontWeight.bold, textTransform: 'uppercase' },
  hint: { fontSize: FontSize.xs, marginTop: 6, lineHeight: 16 },

  statsCard: {
    flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: Radius.lg,
    paddingVertical: Spacing.lg, marginTop: Spacing.xl,
  },
  statDiv: { width: 1, alignSelf: 'stretch', marginVertical: 4 },
  statValue: { fontSize: FontSize.xl, fontWeight: FontWeight.black, letterSpacing: -0.5 },
  statLabel: { fontSize: 10, fontWeight: FontWeight.semibold, letterSpacing: 0.6, marginTop: 2, textTransform: 'uppercase' },

  primaryBtn: { alignItems: 'center', justifyContent: 'center', borderRadius: Radius.lg, paddingVertical: 15 },
  primaryBtnText: { fontSize: FontSize.base, fontWeight: FontWeight.bold },
  secondaryBtn: { alignItems: 'center', justifyContent: 'center', borderRadius: Radius.lg, paddingVertical: 15, paddingHorizontal: 18, borderWidth: 1 },
  secondaryBtnText: { fontSize: FontSize.base, fontWeight: FontWeight.semibold },

  errorCard: {
    flexDirection: 'row', alignItems: 'flex-start', gap: 8,
    borderWidth: 1, borderRadius: Radius.md, padding: 12, marginBottom: Spacing.lg,
  },
  errorText: { flex: 1, fontSize: FontSize.sm, lineHeight: 18 },

  doneCard: { borderWidth: 1, borderRadius: Radius.lg, padding: Spacing.xl, alignItems: 'center' },
  doneIcon: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', marginBottom: Spacing.md },
  doneTitle: { fontSize: FontSize.lg, fontWeight: FontWeight.black, letterSpacing: -0.4 },
  doneBody: { fontSize: FontSize.sm, textAlign: 'center', marginTop: 6, lineHeight: 18 },

});
