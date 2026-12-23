/**
 * The question: only on this phone, or also in the Overload cloud? The phone is
 * the default, and the sheet says so first. Nothing goes up without a tap on the
 * main button; closing the sheet is not a yes (lib/progressPhotos askForCloud).
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ProgressSheet } from '@/components/progress/ProgressSheet';
import { Icon, type IconName } from '@/components/ui/Icon';
import { PressableScale } from '@/components/ui/PressableScale';
import { FontSize, FontWeight, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';

/** What the cloud gives. `short` is for the card on the photo screen. */
export const CLOUD_GAINS: { icon: IconName; short: string; title: string; text: string }[] = [
  { icon: 'shield', short: 'Never lose them', title: 'Never lose them', text: 'Delete the app or change phones. Your photos come back.' },
  { icon: 'smartphone', short: 'All your devices', title: 'See them on all your devices', text: 'Sign in, and they are there.' },
  { icon: 'message-circle', short: 'Ask your AI', title: 'Ask your own AI what changed', text: 'Connect ChatGPT or Claude and let it compare your photos. Off until you switch it on.' },
];

export function CloudSheet({ visible, busy, onYes, onPhone, onClose }: {
  visible: boolean; busy: boolean; onYes: () => void; onPhone: () => void; onClose: () => void;
}) {
  const { C } = useTheme();
  return (
    <ProgressSheet visible={visible} onClose={onClose}>
      <View style={[s.now, { backgroundColor: C.muted }]}>
        <Icon name="lock" size={14} color={C.textSecondary} />
        <Text style={[s.nowText, { color: C.textSecondary }]}>Now: saved only on this phone</Text>
      </View>
      <Text style={[s.title, { color: C.foreground }]} accessibilityRole="header">Sync to the Overload cloud?</Text>
      <Text style={[s.body, { color: C.textSecondary }]}>Your choice. Here is what you get.</Text>
      {CLOUD_GAINS.map((g) => (
        <View key={g.title} style={s.gain}>
          <View style={[s.tile, { backgroundColor: C.muted }]}><Icon name={g.icon} size={20} color={C.foreground} /></View>
          <View style={s.words}>
            <Text style={[s.gainTitle, { color: C.foreground }]}>{g.title}</Text>
            <Text style={[s.gainText, { color: C.textMuted }]}>{g.text}</Text>
          </View>
        </View>
      ))}
      <PressableScale onPress={onYes} disabled={busy} accessibilityRole="button" style={[s.yes, { backgroundColor: C.accent, opacity: busy ? 0.5 : 1 }]}>
        <Icon name="cloud" size={18} color={C.primaryFg} />
        <Text style={[s.yesText, { color: C.primaryFg }]}>{busy ? 'Syncing' : 'Sync my photos'}</Text>
      </PressableScale>
      <Pressable onPress={onPhone} disabled={busy} accessibilityRole="button" style={s.no}>
        <Text style={[s.noText, { color: C.textSecondary }]}>Keep them only on this phone</Text>
      </Pressable>
      <Text style={[s.foot, { color: C.textMuted }]}>Private to your account. Turn it off any time, and we delete the cloud copies.</Text>
    </ProgressSheet>
  );
}

const s = StyleSheet.create({
  now: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 6, borderRadius: Radius.full, paddingHorizontal: 12, paddingVertical: 6 },
  nowText: { flexShrink: 1, fontSize: FontSize.sm, fontWeight: FontWeight.medium },
  title: { fontSize: FontSize.xxl, fontWeight: FontWeight.semibold, marginTop: Spacing.md },
  body: { fontSize: FontSize.base, lineHeight: 20, marginTop: 4, marginBottom: Spacing.lg },
  gain: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, marginBottom: Spacing.lg },
  tile: { width: 44, height: 44, borderRadius: Radius.md, alignItems: 'center', justifyContent: 'center' },
  words: { flex: 1 },
  gainTitle: { fontSize: FontSize.lg, fontWeight: FontWeight.semibold },
  gainText: { fontSize: FontSize.base, lineHeight: 19, marginTop: 1 },
  yes: { flexDirection: 'row', justifyContent: 'center', gap: Spacing.sm, borderRadius: Radius.md, alignItems: 'center', paddingVertical: 15, marginTop: Spacing.sm },
  yesText: { fontSize: FontSize.lg, fontWeight: FontWeight.semibold },
  no: { alignItems: 'center', paddingVertical: Spacing.lg },
  noText: { fontSize: FontSize.base, fontWeight: FontWeight.medium },
  foot: { fontSize: FontSize.sm, lineHeight: 17, textAlign: 'center', marginBottom: Spacing.sm },
});
