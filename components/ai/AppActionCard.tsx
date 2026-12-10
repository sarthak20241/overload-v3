import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Colors, FontSize, FontWeight, Radius, Spacing } from '@/constants/theme';
import { useBasicInfo } from '@/hooks/useBasicInfo';
import { useTheme } from '@/hooks/useTheme';
import { DronaMark } from '@/components/coach/DronaMark';
import { useSync } from '@/components/SyncProvider';
import { getPendingRoutines } from '@/lib/routineQueue';
import { getPendingEdit } from '@/lib/editQueue';
import { OrbLoader } from '@/components/ui/OrbLoader';
import { describeCoachAppAction, type CoachAppAction } from '@/lib/coachAppAction';
import { applyCoachAppAction, coachAppActionRoute, loadAppActionTarget, type AppActionTarget } from '@/lib/coachAppActionApply';

type ActionRoute = NonNullable<ReturnType<typeof coachAppActionRoute>>;
type Preview = { status: 'loading' } | { status: 'ready'; target: AppActionTarget | null } | { status: 'error'; message: string };

export function AppActionCard({ action, db, userId, onOpen }: {
  action: CoachAppAction;
  db: SupabaseClient;
  userId: string;
  onOpen: (route: ActionRoute) => void;
}) {
  const { C, setTheme } = useTheme();
  const { setWeightUnit, setGoalWeight } = useBasicInfo();
  const { flushNow, syncedTick } = useSync();
  const [preview, setPreview] = useState<Preview>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<'pending' | 'saving' | 'done' | 'queued' | 'dismissed' | 'error'>('pending');
  const [applyMessage, setApplyMessage] = useState('');
  const inFlight = useRef(false);
  useEffect(() => {
    if (status !== 'queued' || preview.status !== 'ready') return;
    const pending = action.kind === 'update_finished_workout'
      ? getPendingEdit(userId, action.edit.id)
      : getPendingRoutines(userId).some((entry) => entry.routineId === preview.target?.id);
    if (!pending) setStatus('done');
  }, [syncedTick, status, action, userId, preview]);
  useEffect(() => {
    let current = true;
    setPreview({ status: 'loading' });
    loadAppActionTarget(db, userId, action).then(
      (target) => { if (current) setPreview({ status: 'ready', target }); },
      (error: unknown) => { if (current) setPreview({ status: 'error',
        message: error instanceof Error ? error.message : 'Couldn’t find this item in your account.' }); },
    );
    return () => { current = false; };
  }, [db, userId, action, attempt]);

  const description = describeCoachAppAction(action, preview.status === 'ready' ? preview.target?.label : undefined);
  const apply = async () => {
    if (inFlight.current || preview.status !== 'ready' || status !== 'pending') return;
    inFlight.current = true;
    try {
      const route = coachAppActionRoute(action, preview.target);
      if (route) {
        setStatus('done');
        onOpen(route);
        return;
      }
      setStatus('saving');
      if (action.kind === 'set_theme' || action.kind === 'set_weight_unit') {
        if (action.kind === 'set_theme') setTheme(action.theme);
        else setWeightUnit(action.unit);
        setStatus('done');
        return;
      }
      const result = await applyCoachAppAction(db, userId, action, preview.target);
      if (action.kind === 'set_goal_weight') setGoalWeight(action.kg);
      setStatus(result === 'queued' ? 'queued' : 'done');
      if (result === 'queued') void flushNow();
    } catch (error) {
      setApplyMessage(error instanceof Error ? error.message : 'Couldn’t confirm the change. Check Overload before trying again.');
      setStatus('error');
    } finally {
      inFlight.current = false;
    }
  };

  return (
    <View style={[styles.card, { backgroundColor: C.card, borderColor: C.primaryBorder }]}>
      <View style={styles.header}>
        <DronaMark state="static" size={14} color={C.accentText} />
        <Text style={[styles.title, { color: C.accentText }]}>{description.title}</Text>
      </View>
      {preview.status === 'ready' && <Text style={[styles.detail, { color: C.foreground }]}>{description.detail}</Text>}
      {preview.status === 'loading' && <Text style={{ color: C.textMuted }}>Checking the details…</Text>}
      {preview.status === 'error' && (
        <>
          <Text accessibilityLiveRegion="polite" style={{ color: C.textMuted }}>{preview.message}</Text>
          <TouchableOpacity accessibilityRole="button" onPress={() => setAttempt((n) => n + 1)} style={styles.secondary}>
            <Text style={{ color: C.foreground }}>Check again</Text>
          </TouchableOpacity>
        </>
      )}
      {status === 'done' && <Text accessibilityLiveRegion="polite" style={{ color: C.accentText }}>{coachAppActionRoute(action, preview.status === 'ready' ? preview.target : null) ? 'Opened' : 'Applied'}</Text>}
      {status === 'queued' && <Text accessibilityLiveRegion="polite" style={{ color: C.textMuted }}>Saved on this device · Syncing</Text>}
      {status === 'dismissed' && <Text accessibilityLiveRegion="polite" style={{ color: C.textMuted }}>Dismissed</Text>}
      {status === 'error' && <Text accessibilityLiveRegion="polite" style={{ color: C.textMuted }}>{applyMessage}</Text>}
      {preview.status === 'ready' && (status === 'pending' || status === 'saving') && (
        <View style={styles.buttons}>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityState={{ disabled: status === 'saving', busy: status === 'saving' }}
            disabled={status === 'saving'}
            style={[styles.primary, { backgroundColor: description.destructive ? C.foreground : Colors.primary }]}
            onPress={() => void apply()}
          >
            {status === 'saving' && <OrbLoader size="small" color={Colors.primaryFg} />}
            <Text style={[styles.buttonText, { color: description.destructive ? C.card : Colors.primaryFg }]}>{description.button}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityRole="button"
            disabled={status === 'saving'}
            style={styles.secondary}
            onPress={() => setStatus('dismissed')}
          >
            <Text style={{ color: C.textMuted }}>Dismiss</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: Spacing.lg, borderRadius: Radius.lg, borderWidth: 1, gap: 10,
    alignSelf: 'flex-start', maxWidth: '96%', marginTop: 8, marginBottom: 4,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  title: { flexShrink: 1, fontSize: FontSize.sm, fontWeight: FontWeight.bold },
  detail: { fontSize: FontSize.sm, lineHeight: 20 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  primary: {
    minHeight: 44, paddingHorizontal: 12, paddingVertical: 8, borderRadius: Radius.md,
    flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', flexShrink: 1,
  },
  secondary: { minHeight: 44, paddingHorizontal: 12, justifyContent: 'center', alignSelf: 'flex-start' },
  buttonText: { flexShrink: 1, fontWeight: FontWeight.bold, fontSize: FontSize.sm },
});
