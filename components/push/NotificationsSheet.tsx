/**
 * The notification switches. Two ways in: the row in Profile (every switch),
 * and `ask`, which the dashboard opens once to ask when to send the reminder
 * (components/push/WorkoutReminderAsk). `ask` comes only after the phone
 * allowed notifications, so its "No thanks" never stands before the phone's ask.
 */
import { useBodyPause } from '@/hooks/useBodyPause';
import { useCallback, useEffect, useState } from 'react';
import { AppState, BackHandler, Linking, Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '@/components/ui/Icon';
import { OrbLoader } from '@/components/ui/OrbLoader';
import { Portal } from '@/components/ui/Portal';
import { SheetHandle } from '@/components/ui/SheetHandle';
import { SheetSlide } from '@/components/ui/SheetSlide';
import { useToast } from '@/components/ui/Toast';
import { Toggle } from '@/components/ui/Toggle';
import { FontSize, FontWeight, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { track } from '@/lib/analytics';
import { haptics } from '@/lib/haptics';
import { getPushPermission } from '@/lib/notifications';
import { DEFAULT_AT, reminderOn, stepTime, TIME_CHIPS, timeLabel, usualReminder, type PushPrefs } from '@/lib/pushPrefs';
import { getPushPrefs, savePushPrefs } from '@/lib/pushPrefsApi';
import { requestPushPermission } from '@/lib/pushRegistration';
import { tr } from '@/lib/i18n';

export function NotificationsSheet({ visible, ask, onClose }: {
  visible: boolean;
  /** What the dashboard already read. Absent: opened from Profile. */
  ask?: PushPrefs | null;
  onClose: () => void;
}) {
  useBodyPause(visible);
  return (
    <Portal>
      {visible ? (
        <View style={StyleSheet.absoluteFill} accessibilityViewIsModal>
          <Sheet ask={ask ?? null} onClose={onClose} />
        </View>
      ) : null}
    </Portal>
  );
}

function Sheet({ ask, onClose }: { ask: PushPrefs | null; onClose: () => void }) {
  const { C } = useTheme();
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const [prefs, setPrefs] = useState<PushPrefs | null>(ask);
  const [failed, setFailed] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [saving, setSaving] = useState(false);
  const usual = prefs ? usualReminder(prefs.starts) : null;
  const [picked, setPicked] = useState<string | null>(null);
  const at = picked ?? (ask && ask.workout === null ? usual : null) ?? prefs?.workoutAt ?? DEFAULT_AT;

  const look = useCallback(() => { void getPushPermission().then((p) => setBlocked(p === 'denied')); }, []);
  useEffect(() => {
    look();
    // Back from the phone's Settings.
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') look(); });
    return () => sub.remove();
  }, [look]);
  useEffect(() => {
    if (ask) return;
    let gone = false;
    void getPushPrefs().then((p) => { if (!gone) { if (p) setPrefs(p); else setFailed(true); } });
    return () => { gone = true; };
  }, [ask]);
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { onClose(); return true; });
    return () => sub.remove();
  }, [onClose]);

  const save = async (change: Parameters<typeof savePushPrefs>[0]): Promise<boolean> => {
    setSaving(true);
    const ok = await savePushPrefs(change);
    setSaving(false);
    if (!ok) { toast.error(tr('Could not save that. Try again.')); return false; }
    track('push_prefs_changed', { ...change, from: ask ? 'ask' : 'profile' });
    return true;
  };
  /** One switch, shown at once and put back when it did not save. */
  const flip = async (key: 'workout' | 'food' | 'news', on: boolean) => {
    if (!prefs || saving) return;
    haptics.selection();
    const before = prefs;
    setPrefs({ ...prefs, [key]: on, ...(key === 'workout' && on ? { workoutAt: at } : {}) });
    if (!(await save(key === 'workout' && on ? { workout: true, workoutAt: at } : { [key]: on }))) { setPrefs(before); return; }
    if (on) void requestPushPermission().then(look);
  };
  /** Profile saves a new time when the sheet closes, not on each tap of + and -. */
  const close = () => {
    if (!ask && prefs && reminderOn(prefs) && picked && picked !== prefs.workoutAt) void save({ workout: true, workoutAt: picked });
    onClose();
  };
  const answer = async (on: boolean) => {
    if (saving) return;
    if (!(await save(on ? { workout: true, workoutAt: at } : { workout: false }))) return;
    track('workout_reminder_ask_answered', { answer: on ? 'yes' : 'no', at: on ? at : null, usual: !!usual });
    if (on) toast.success(tr("Set. I'll remind you at {at} on training days.", { at: timeLabel(at) }));
    onClose();
  };

  return (
    <>
      <Animated.View entering={FadeIn.duration(200)} exiting={FadeOut.duration(150)} style={[StyleSheet.absoluteFill, { backgroundColor: C.overlay }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityLabel={tr('Close')} />
      </Animated.View>
      <SheetSlide>
        <View style={[s.sheet, { backgroundColor: C.elevated, borderTopColor: C.borderSubtle, paddingBottom: insets.bottom + Spacing.lg }]}>
          <SheetHandle style={[s.bar, { backgroundColor: C.handle }]} onClose={close} />
          <ScrollView bounces={false} showsVerticalScrollIndicator={false}>
            <Text accessibilityRole="header" style={[s.title, { color: C.foreground }]}>
              {ask ? tr('When should I nudge you?') : tr('Notifications')}
            </Text>
            <Text style={[s.sub, { color: C.textMuted }]}>
              {ask
                // Only while the time on screen is still the one we worked out.
                ? (usual && at === usual ? tr('This is about an hour before you usually train. Nothing on rest days, and nothing once you have trained.')
                  : tr('I tell you what is up today. Nothing on rest days, and nothing once you have trained.'))
                : tr('Pick what I may send you.')}
            </Text>

            {failed ? <Text style={[s.note, { color: C.textSecondary }]}>{tr('Could not load your settings. Try again later.')}</Text>
              : !prefs ? <View style={s.loading}><OrbLoader /></View>
              : ask ? (
                <>
                  <TimePick at={at} onPick={setPicked} />
                  <TouchableOpacity onPress={() => void answer(true)} disabled={saving} accessibilityRole="button" style={[s.main, { backgroundColor: C.accent, opacity: saving ? 0.5 : 1 }]}>
                    <Text maxFontSizeMultiplier={1.3} style={[s.mainText, { color: C.primaryFg }]}>{tr('Remind me')}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => void answer(false)} disabled={saving} accessibilityRole="button" style={s.quiet}>
                    <Text maxFontSizeMultiplier={1.3} style={[s.quietText, { color: C.textSecondary }]}>{tr('No thanks')}</Text>
                  </TouchableOpacity>
                </>
              ) : (
                <>
                  {blocked ? (
                    <TouchableOpacity onPress={() => void Linking.openSettings()} accessibilityRole="button" style={[s.blocked, { backgroundColor: C.muted }]}>
                      <Text style={[s.blockedText, { color: C.foreground }]}>{tr('Notifications are off for Overload on this phone. Tap to open Settings.')}</Text>
                      <Icon name="chevron-right" size={16} color={C.textMuted} />
                    </TouchableOpacity>
                  ) : null}
                  {prefs.workoutAvailable ? (
                    <>
                      <Row title={tr('Workout reminder')} sub={tr('On training days, at your time')} value={reminderOn(prefs)} onChange={(v) => void flip('workout', v)} />
                      {reminderOn(prefs) ? <TimePick at={at} onPick={setPicked} /> : null}
                    </>
                  ) : null}
                  <Row title={tr('Food check-in')} sub={tr('In the evening when nothing is logged, and when your log goes quiet')} value={prefs.food} onChange={(v) => void flip('food', v)} />
                  <Row title={tr('News from Drona')} sub={tr('New things in the app, now and then')} value={prefs.news} onChange={(v) => void flip('news', v)} />
                </>
              )}
          </ScrollView>
        </View>
      </SheetSlide>
    </>
  );
}

function Row({ title, sub, value, onChange }: { title: string; sub: string; value: boolean; onChange: (v: boolean) => void }) {
  const { C } = useTheme();
  return (
    <View style={[s.row, { borderColor: C.borderSubtle }]}>
      <View style={s.flex}>
        <Text style={[s.rowTitle, { color: C.foreground }]}>{title}</Text>
        <Text style={[s.rowSub, { color: C.textMuted }]}>{sub}</Text>
      </View>
      <Toggle value={value} onChange={onChange} label={title} />
    </View>
  );
}

function TimePick({ at, onPick }: { at: string; onPick: (at: string) => void }) {
  const { C } = useTheme();
  const pick = (next: string) => { haptics.selection(); onPick(next); };
  const step = (dir: 1 | -1) => (
    <TouchableOpacity
      onPress={() => pick(stepTime(at, dir))} hitSlop={8}
      accessibilityRole="button" accessibilityLabel={dir > 0 ? tr('Half an hour later') : tr('Half an hour earlier')}
      style={[s.step, { backgroundColor: C.muted }]}
    >
      <Icon name={dir > 0 ? 'plus' : 'minus'} size={18} color={C.foreground} />
    </TouchableOpacity>
  );
  return (
    <View style={s.pick}>
      <View style={s.clock}>
        {step(-1)}
        <Text accessibilityLiveRegion="polite" maxFontSizeMultiplier={1.2} numberOfLines={1} style={[s.time, { color: C.foreground }]}>{timeLabel(at)}</Text>
        {step(1)}
      </View>
      <View style={s.chips}>
        {TIME_CHIPS.map((c) => {
          const on = c.at === at;
          return (
            <TouchableOpacity
              key={c.at} onPress={() => pick(c.at)}
              accessibilityRole="button" accessibilityState={{ selected: on }}
              style={[s.chip, { backgroundColor: on ? C.primary : 'transparent', borderColor: on ? C.primary : C.borderLight }]}
            >
              <Text maxFontSizeMultiplier={1.2} numberOfLines={1} style={[s.chipText, { color: on ? C.primaryFg : C.textSecondary }]}>{c.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, borderTopWidth: 1, paddingTop: Spacing.md, paddingHorizontal: Spacing.xl, maxHeight: '88%' },
  bar: { width: 40, height: 4, borderRadius: 2, alignSelf: 'center', marginBottom: Spacing.md },
  title: { fontSize: FontSize.xl, fontWeight: FontWeight.bold, marginTop: Spacing.xs },
  sub: { fontSize: FontSize.sm, lineHeight: 20, marginTop: 4, marginBottom: Spacing.md },
  note: { fontSize: FontSize.base, paddingVertical: Spacing.xl },
  loading: { paddingVertical: Spacing.xl, alignItems: 'center' },
  blocked: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, borderRadius: Radius.lg, padding: Spacing.md, marginBottom: Spacing.sm },
  blockedText: { flex: 1, fontSize: FontSize.sm, lineHeight: 20 },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, paddingVertical: Spacing.md, borderTopWidth: StyleSheet.hairlineWidth },
  rowTitle: { fontSize: FontSize.base, fontWeight: FontWeight.semibold },
  rowSub: { fontSize: FontSize.sm, marginTop: 1 },
  pick: { paddingBottom: Spacing.lg, gap: Spacing.md },
  clock: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: Spacing.lg, paddingTop: Spacing.sm },
  time: { minWidth: 130, textAlign: 'center', fontSize: 28, fontWeight: FontWeight.bold, fontVariant: ['tabular-nums'] },
  step: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  chips: { flexDirection: 'row', justifyContent: 'center', gap: 8 },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: Radius.full, borderWidth: 1 },
  chipText: { fontSize: FontSize.sm, fontWeight: FontWeight.semibold },
  main: { alignItems: 'center', paddingVertical: 15, borderRadius: 12 },
  mainText: { fontSize: FontSize.base, fontWeight: FontWeight.bold },
  quiet: { alignItems: 'center', paddingVertical: 14 },
  quietText: { fontSize: FontSize.base, fontWeight: FontWeight.semibold },
});
