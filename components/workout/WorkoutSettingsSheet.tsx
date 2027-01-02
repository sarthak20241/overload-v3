import { ReactNode, useEffect } from 'react';
import {
  View,
  Text,
  Pressable,
  ScrollView,
  Switch,
  TouchableOpacity,
  StyleSheet,
  BackHandler,
  Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '@/components/ui/Icon';
import { Colors, Spacing, Radius, FontSize, FontWeight } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { usePreferences } from '@/hooks/usePreferences';
import { Portal } from '@/components/ui/Portal';
import { glanceAvailable } from '@/lib/glance';
import { haptics } from '@/lib/haptics';
import { MUSIC_APPS } from '@/lib/musicLinks';
import { SheetHandle } from '@/components/ui/SheetHandle';
import { SheetSlide } from '@/components/ui/SheetSlide';
import { tr } from '@/lib/i18n';

// Workout settings live here. This is the home for "complexity on tap" — the
// table stays clean by default, and anything a power user wants to switch on
// lives behind this sheet. Phase 0 ships the foundation + the keep-awake toggle;
// Phase A adds the inline-timer row, Phase B adds the intensity (RPE/RIR) rows,
// then the rest-ending cue + music shortcut rows; remaining backlog toggles
// (plate calculator, PR alerts, …) each become a single <ToggleRow> here. The
// Portal pattern matches ExercisePickerSheet so the sheet renders flush to the
// bottom on Android edge-to-edge.

interface Props {
  visible: boolean;
  onClose: () => void;
}

export function WorkoutSettingsSheet({ visible, onClose }: Props) {
  const { C } = useTheme();
  const insets = useSafeAreaInsets();
  const { prefs, setPreference } = usePreferences();

  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [visible, onClose]);

  return (
    <Portal>
      {visible && (
      <Pressable style={[s.backdrop, { backgroundColor: C.overlay }]} onPress={onClose}>
      <SheetSlide outMs={200}>
        <View
          style={[s.sheet, { backgroundColor: C.elevated, paddingBottom: insets.bottom + Spacing.md }]}
        >
          {/* Stop backdrop taps inside the sheet from closing it. */}
          <Pressable style={{ flexShrink: 1 }}>
            <SheetHandle style={[s.handle, { backgroundColor: C.handle }]} onClose={onClose} />

            <View style={s.header}>
              <View style={{ flex: 1 }}>
                <Text style={[s.title, { color: C.foreground }]}>{tr('Workout settings')}</Text>
                <Text style={[s.subtitle, { color: C.mutedFg }]}>{tr('Tune how logging works for you')}</Text>
              </View>
              <TouchableOpacity onPress={onClose} style={[s.closeBtn, { backgroundColor: C.closeBtn }]} hitSlop={8} accessibilityRole="button" accessibilityLabel={tr('Close')}>
                <Icon name="x" size={15} color={C.foreground} />
              </TouchableOpacity>
            </View>

            <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" canCancelContentTouches={false}>
              <SectionLabel color={C.textMuted}>{tr('During workout')}</SectionLabel>

              <ToggleRow
                icon={<Icon name="flame" size={15} color={C.foreground} />}
                tint={C.muted}
                title={tr('Warm-up first')}
                subtitle={tr('Open each workout with about 5 easy minutes.')}
                value={prefs.warmupBlock}
                onValueChange={(v) => setPreference('warmupBlock', v)}
              />

              <ToggleRow
                icon={<Icon name="sun" size={15} color={C.foreground} />}
                tint={C.muted}
                title={tr('Keep screen awake')}
                subtitle={tr('Stops your phone sleeping between sets.')}
                value={prefs.keepAwake}
                onValueChange={(v) => setPreference('keepAwake', v)}
              />

              <ToggleRow
                icon={<Icon name="clock" size={15} color={C.foreground} />}
                tint={C.muted}
                title={tr('Stopwatch for timed exercises')}
                subtitle={tr('Tap to time planks, holds & cardio. Off = type the time.')}
                value={prefs.inlineTimerForDuration}
                onValueChange={(v) => setPreference('inlineTimerForDuration', v)}
              />

              <ToggleRow
                icon={<Icon name="repeat" size={15} color={C.foreground} />}
                tint={C.muted}
                title={tr('Rest between sides')}
                subtitle={tr('A short breather between left and right on unilateral sets.')}
                value={prefs.restBetweenSides}
                onValueChange={(v) => setPreference('restBetweenSides', v)}
              />

              <ToggleRow
                icon={<Icon name="bell" size={15} color={C.foreground} />}
                tint={C.muted}
                title={tr('Rest ending heads-up')}
                subtitle={(glanceAvailable() ? tr('Your music dips and the phone buzzes just before the next set. With the phone locked, you get a notification.') : tr('Your music dips and the phone buzzes just before the next set.'))}
                value={prefs.restEndCue}
                onValueChange={(v) => setPreference('restEndCue', v)}
              />

              <SectionLabel color={C.textMuted}>{tr('Music')}</SectionLabel>

              <ToggleRow
                icon={<Icon name="music" size={15} color={C.foreground} />}
                tint={C.muted}
                title={tr('Music shortcut')}
                subtitle={tr('A quiet button up top that jumps to your music app.')}
                value={prefs.musicApp !== 'off'}
                onValueChange={(v) => setPreference('musicApp', v ? prefs.musicAppLast : 'off')}
              />

              {prefs.musicApp !== 'off' && (
                <View style={s.chipsRow}>
                  {MUSIC_APPS.map((app) => {
                    const active = prefs.musicApp === app.key;
                    return (
                      <TouchableOpacity
                        key={app.key}
                        onPress={() => { haptics.selection(); setPreference('musicApp', app.key); setPreference('musicAppLast', app.key); }}
                        activeOpacity={0.85}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        accessibilityLabel={app.label}
                        style={[
                          s.chip,
                          { borderColor: active ? C.primary : C.border, backgroundColor: active ? C.primary : C.muted },
                        ]}
                      >
                        <Text style={[s.chipText, { color: active ? C.primaryFg : C.textMuted }]}>{app.label}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}

              <SectionLabel color={C.textMuted}>{tr('Intensity')}</SectionLabel>

              <ToggleRow
                icon={<Icon name="activity" size={15} color={C.foreground} />}
                tint={C.muted}
                title={tr('Track intensity')}
                subtitle={tr('Adds an RPE / RIR column to every set.')}
                value={prefs.intensityTrackingEnabled}
                onValueChange={(v) => setPreference('intensityTrackingEnabled', v)}
              />

              {prefs.intensityTrackingEnabled && (
                <ChoiceRow
                  icon={<Icon name="sliders" size={15} color={C.foreground} />}
                  tint={C.muted}
                  title={tr('Scale')}
                  subtitle={tr('RIR counts reps left in the tank; RPE rates effort out of 10.')}
                  options={[{ value: 'rir', label: 'RIR' }, { value: 'rpe', label: 'RPE' }]}
                  value={prefs.intensityScale}
                  onChange={(v) => setPreference('intensityScale', v)}
                />
              )}
            </ScrollView>
          </Pressable>
        </View>
      </SheetSlide>
      </Pressable>
      )}
    </Portal>
  );
}

function SectionLabel({ children, color }: { children: ReactNode; color: string }) {
  return <Text style={[s.sectionLabel, { color }]}>{children}</Text>;
}

interface ToggleRowProps {
  icon: ReactNode;
  tint: string;
  title: string;
  subtitle?: string;
  value: boolean;
  onValueChange: (v: boolean) => void;
}

function ToggleRow({ icon, tint, title, subtitle, value, onValueChange }: ToggleRowProps) {
  const { C } = useTheme();
  return (
    <View style={[s.row, { borderColor: C.borderSubtle }]}>
      <View style={[s.rowIcon, { backgroundColor: tint }]}>{icon}</View>
      <View style={{ flex: 1 }}>
        <Text style={[s.rowTitle, { color: C.foreground }]}>{title}</Text>
        {subtitle ? <Text style={[s.rowSub, { color: C.textMuted }]}>{subtitle}</Text> : null}
      </View>
      <Switch
        value={value}
        onValueChange={(v) => { haptics.selection(); onValueChange(v); }}
        trackColor={{ true: C.primary, false: C.border }}
        thumbColor={Platform.OS === 'android' ? (value ? C.primaryFg : '#f4f4f5') : undefined}
        ios_backgroundColor={C.border}
      />
    </View>
  );
}

interface ChoiceRowProps<T extends string> {
  icon: ReactNode;
  tint: string;
  title: string;
  subtitle?: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}

function ChoiceRow<T extends string>({ icon, tint, title, subtitle, options, value, onChange }: ChoiceRowProps<T>) {
  const { C } = useTheme();
  return (
    <View style={[s.row, { borderColor: C.borderSubtle }]}>
      <View style={[s.rowIcon, { backgroundColor: tint }]}>{icon}</View>
      <View style={{ flex: 1 }}>
        <Text style={[s.rowTitle, { color: C.foreground }]}>{title}</Text>
        {subtitle ? <Text style={[s.rowSub, { color: C.textMuted }]}>{subtitle}</Text> : null}
      </View>
      <View style={[s.seg, { borderColor: C.border, backgroundColor: C.muted }]}>
        {options.map((opt) => {
          const active = opt.value === value;
          return (
            <TouchableOpacity
              key={opt.value}
              onPress={() => { haptics.selection(); onChange(opt.value); }}
              activeOpacity={0.85}
              style={[s.segOption, active && { backgroundColor: C.primary }]}
            >
              <Text style={[s.segText, { color: active ? C.primaryFg : C.textMuted }]}>{opt.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'flex-end',
  },
  seg: { flexDirection: 'row', borderWidth: 1, borderRadius: Radius.md, overflow: 'hidden' },
  segOption: { paddingHorizontal: 14, paddingVertical: 6, alignItems: 'center', justifyContent: 'center' },
  segText: { fontSize: FontSize.sm, fontWeight: FontWeight.bold },
  sheet: {
    borderTopLeftRadius: Radius.xxl,
    borderTopRightRadius: Radius.xxl,
    paddingHorizontal: Spacing.xl,
    paddingTop: Spacing.sm,
    maxHeight: '90%',
  },
  handle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: Spacing.md,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: Spacing.lg,
  },
  title: { fontSize: FontSize.xl, fontWeight: FontWeight.black },
  subtitle: { fontSize: FontSize.sm, marginTop: 2 },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionLabel: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.bold,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginBottom: Spacing.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    paddingVertical: Spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  rowIcon: {
    width: 30,
    height: 30,
    borderRadius: Radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowTitle: { fontSize: FontSize.base, fontWeight: FontWeight.semibold },
  rowSub: { fontSize: FontSize.sm, marginTop: 1 },
  chipsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingBottom: Spacing.md },
  chip: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: Radius.full, borderWidth: 1 },
  chipText: { fontSize: FontSize.sm, fontWeight: FontWeight.bold },
});
