import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import type { Href } from 'expo-router';
import type { SupabaseClient } from '@supabase/supabase-js';
import { FontSize, FontWeight, Radius, Spacing } from '@/constants/theme';
import { useBasicInfo } from '@/hooks/useBasicInfo';
import { useCoachDeviceAction } from '@/hooks/useCoachDeviceAction';
import { HevyImportFlow } from '@/components/workout/HevyImportFlow';
import { useTheme } from '@/hooks/useTheme';
import { DronaMark } from '@/components/coach/DronaMark';
import { useSync } from '@/components/SyncProvider';
import { getPendingRoutines } from '@/lib/routineQueue';
import { getPendingEdit } from '@/lib/editQueue';
import { OrbLoader } from '@/components/ui/OrbLoader';
import { describeCoachAppAction, type CoachAppAction } from '@/lib/coachAppAction';
import { applyCoachAppAction, coachAppActionRoute, loadAppActionTarget, type AppActionTarget } from '@/lib/coachAppActionApply';
import { tr } from '@/lib/i18n';

type Preview = { status: 'loading' } | { status: 'ready'; target: AppActionTarget | null } | { status: 'error'; message: string };

export function AppActionCard({ action, db, userId, onOpen, claimAutomatic, initialStatus, initialAutomatic, onSettled }: {
  action: CoachAppAction;
  db: SupabaseClient;
  userId: string;
  onOpen: (route: Href, resumeChat?: boolean) => void;
  claimAutomatic?: () => boolean;
  /** A card brought back from a stored chat that was already used or
   *  dismissed (lib/chatCards): it comes back that way, with no button. */
  initialStatus?: 'done' | 'dismissed';
  /** The card was used or dismissed, so the chat can keep it that way. `said`
   *  is the phone's own answer to a device action: it can be a no
   *  ("Notifications are off"), and the card still counts as used. */
  onSettled?: (status: 'done' | 'dismissed', automatic: boolean, said?: string) => void;
  initialAutomatic?: boolean;
}) {
  const runDeviceAction = useCoachDeviceAction(db, userId);
  const importHevy = action.kind === 'device_action' && action.device.operation === 'import_hevy';
  const { C, setTheme } = useTheme();
  const { setUnit, setGoalWeight } = useBasicInfo();
  const { flushNow, syncedTick } = useSync();
  const [preview, setPreview] = useState<Preview>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [automatic, setAutomatic] = useState(initialAutomatic ?? false);
  const [status, setStatus] = useState<'pending' | 'saving' | 'done' | 'queued' | 'dismissed' | 'error'>(initialStatus ?? 'pending');
  const [applyMessage, setApplyMessage] = useState('');
  // Saved on this device and waiting to sync counts as used.
  const settledAs = status === 'queued' ? 'done' : status === 'done' || status === 'dismissed' ? status : null;
  const reported = useRef<'done' | 'dismissed' | null>(initialStatus ?? null);
  const onSettledRef = useRef(onSettled);
  onSettledRef.current = onSettled;
  useEffect(() => {
    if (!settledAs || reported.current === settledAs) return;
    reported.current = settledAs;
    onSettledRef.current?.(settledAs, automatic, action.kind === 'device_action' && applyMessage ? applyMessage : undefined);
  }, [settledAs, automatic, action.kind, applyMessage]);
  const [showSettings, setShowSettings] = useState(false);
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
        message: error instanceof Error ? error.message : tr('Couldn’t find this item in your account.') }); },
    );
    return () => { current = false; };
  }, [db, userId, action, attempt]);

  const description = describeCoachAppAction(action, preview.status === 'ready' ? preview.target?.label : undefined);
  const apply = useCallback(async (automatically = false) => {
    if (inFlight.current || preview.status !== 'ready' || status !== 'pending') return;
    inFlight.current = true;
    setAutomatic(automatically);
    setApplyMessage('');
    try {
      const route = coachAppActionRoute(action, preview.target);
      if (route) {
        setStatus('done');
        onOpen(route);
        return;
      }
      setStatus('saving');
      if (action.kind === 'device_action') {
        setShowSettings(false);
        const device = action.device.operation === 'form_camera' && preview.target
          ? { ...action.device, exerciseName: preview.target.label } : action.device;
        const result = await runDeviceAction(device);
        if ('cancelled' in result) {
          setStatus('pending');
        } else if ('route' in result) {
          setStatus('pending');
          onOpen(result.route, true);
        } else {
          setApplyMessage(result.message);
          setShowSettings(result.settings ?? false);
          setStatus('done');
        }
        return;
      }
      if (action.kind === 'set_theme' || action.kind === 'set_weight_unit') {
        if (action.kind === 'set_theme') setTheme(action.theme);
        else {
          // "Use pounds" means everywhere: the gym and the scale.
          setUnit('lift', action.unit, 'drona');
          setUnit('body', action.unit, 'drona');
        }
        setStatus('done');
        return;
      }
      const result = await applyCoachAppAction(db, userId, action, preview.target);
      if (action.kind === 'set_goal_weight') setGoalWeight(action.kg);
      setStatus(result === 'queued' ? 'queued' : 'done');
      if (result === 'queued') void flushNow();
    } catch (error) {
      setApplyMessage(error instanceof Error ? error.message : tr('Couldn’t confirm the change. Check Overload before trying again.'));
      setStatus('error');
    } finally {
      inFlight.current = false;
    }
  }, [action, db, flushNow, onOpen, preview, runDeviceAction, setGoalWeight, setTheme, setUnit, status, userId]);

  useEffect(() => {
    if (attempt || inFlight.current || preview.status !== 'ready' || status !== 'pending') return;
    if (preview.target?.needsReview) return;
    if (claimAutomatic?.()) void apply(true);
  }, [apply, attempt, claimAutomatic, preview, status]);

  return (
    <View style={[styles.card, { backgroundColor: C.card, borderColor: C.primaryBorder }]}>
      <View style={styles.header}>
        <DronaMark state="static" size={14} color={C.accentText} />
        <Text style={[styles.title, { color: C.accentText }]}>{description.title}</Text>
      </View>
      {preview.status === 'ready' && <Text style={[styles.detail, { color: C.foreground }]}>{description.detail}</Text>}
      {preview.status === 'loading' && <Text style={{ color: C.textMuted }}>{tr('Checking the details…')}</Text>}
      {preview.status === 'error' && (
        <>
          <Text accessibilityLiveRegion="polite" style={{ color: C.textMuted }}>{preview.message}</Text>
          <TouchableOpacity accessibilityRole="button" onPress={() => setAttempt((n) => n + 1)} style={styles.secondary}>
            <Text style={{ color: C.foreground }}>{tr('Check again')}</Text>
          </TouchableOpacity>
        </>
      )}
      {status === 'done' && <Text accessibilityLiveRegion="polite" style={{ color: C.accentText }}>{applyMessage || (coachAppActionRoute(action, preview.status === 'ready' ? preview.target : null) ? tr('Opened') : automatic ? tr('Applied automatically') : tr('Applied'))}</Text>}
      {status === 'queued' && <Text accessibilityLiveRegion="polite" style={{ color: C.textMuted }}>{automatic ? tr('Applied automatically · Syncing') : tr('Saved on this device · Syncing')}</Text>}
      {status === 'dismissed' && <Text accessibilityLiveRegion="polite" style={{ color: C.textMuted }}>{tr('Dismissed')}</Text>}
      {status === 'error' && <Text accessibilityLiveRegion="polite" style={{ color: C.textMuted }}>{applyMessage}</Text>}
      {showSettings && (
        <TouchableOpacity accessibilityRole="button" style={styles.secondary} onPress={() => {
          void Linking.openSettings().catch(() => setApplyMessage(tr('Open Settings on your device to change access.')));
        }}>
          <Text style={{ color: C.accentText }}>{tr('Open Settings')}</Text>
        </TouchableOpacity>
      )}
      {importHevy && preview.status === 'ready' && <HevyImportFlow userId={userId} compact />}
      {action.kind === 'device_action' && status === 'error' && (
        <TouchableOpacity accessibilityRole="button" style={styles.secondary} onPress={() => setStatus('pending')}>
          <Text style={{ color: C.accentText }}>{tr('Try again')}</Text>
        </TouchableOpacity>
      )}
      {!importHevy && preview.status === 'ready' && (status === 'pending' || status === 'saving') && (
        <View style={styles.buttons}>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityState={{ disabled: status === 'saving', busy: status === 'saving' }}
            disabled={status === 'saving'}
            style={[styles.primary, { backgroundColor: description.destructive ? C.foreground : C.accent }]}
            onPress={() => void apply()}
          >
            {status === 'saving' && <OrbLoader size="small" color={description.destructive ? C.card : C.accentFg} />}
            <Text style={[styles.buttonText, { color: description.destructive ? C.card : C.accentFg }]}>{description.button}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityRole="button"
            disabled={status === 'saving'}
            style={styles.secondary}
            onPress={() => setStatus('dismissed')}
          >
            <Text style={{ color: C.textMuted }}>{tr('Dismiss')}</Text>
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
