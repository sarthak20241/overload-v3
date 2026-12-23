/**
 * The question about a cloud copy. Nothing goes up without a tap on the main
 * button; closing the sheet is not a yes (lib/progressPhotos askForCloud).
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ProgressSheet } from '@/components/progress/ProgressSheet';
import { Icon, type IconName } from '@/components/ui/Icon';
import { PressableScale } from '@/components/ui/PressableScale';
import { FontSize, FontWeight, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';

const POINTS: [IconName, string][] = [
  ['smartphone', 'Get them back on a new phone, and see them on your other devices.'],
  ['lock', 'Private to your account. No AI sees them.'],
  ['x', 'Turn it off any time. We then delete the cloud copies.'],
];

export function CloudSheet({ visible, busy, onYes, onPhone, onClose }: {
  visible: boolean; busy: boolean; onYes: () => void; onPhone: () => void; onClose: () => void;
}) {
  const { C } = useTheme();
  return (
    <ProgressSheet visible={visible} onClose={onClose}>
      <Text style={[s.title, { color: C.foreground }]}>Keep your photos safe?</Text>
      <Text style={[s.body, { color: C.textSecondary }]}>
        Your photos are saved on this phone, to keep them private. If you want, we also keep a private copy in the cloud.
      </Text>
      {POINTS.map(([icon, text]) => (
        <View key={text} style={s.point}>
          <Icon name={icon} size={16} color={C.textSecondary} />
          <Text style={[s.pointText, { color: C.foreground }]}>{text}</Text>
        </View>
      ))}
      <PressableScale onPress={onYes} disabled={busy} accessibilityRole="button" style={[s.yes, { backgroundColor: C.accent, opacity: busy ? 0.5 : 1 }]}>
        <Text style={[s.yesText, { color: C.primaryFg }]}>{busy ? 'Backing up' : 'Back up privately'}</Text>
      </PressableScale>
      <Pressable onPress={onPhone} disabled={busy} accessibilityRole="button" style={s.no}>
        <Text style={[s.noText, { color: C.textSecondary }]}>Only on this phone</Text>
      </Pressable>
    </ProgressSheet>
  );
}

const s = StyleSheet.create({
  title: { fontSize: FontSize.xxl, fontWeight: FontWeight.semibold },
  body: { fontSize: FontSize.base, lineHeight: 20, marginTop: Spacing.sm, marginBottom: Spacing.lg },
  point: { flexDirection: 'row', gap: Spacing.md, marginBottom: Spacing.md },
  pointText: { flex: 1, fontSize: FontSize.base, lineHeight: 19 },
  yes: { borderRadius: Radius.md, alignItems: 'center', paddingVertical: 15, marginTop: Spacing.md },
  yesText: { fontSize: FontSize.lg, fontWeight: FontWeight.semibold },
  no: { alignItems: 'center', paddingVertical: Spacing.lg },
  noText: { fontSize: FontSize.base, fontWeight: FontWeight.medium },
});
