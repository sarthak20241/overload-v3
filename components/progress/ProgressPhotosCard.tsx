/** Progress photos on Goal & Plan and Analytics: the oldest and the newest, and the way in. */
import { router } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { PhotoPane } from '@/components/progress/PhotoPane';
import { Icon } from '@/components/ui/Icon';
import { PressableScale } from '@/components/ui/PressableScale';
import { FontSize, FontWeight, Radius, Spacing } from '@/constants/theme';
import { useProgressPhotos } from '@/hooks/useProgressPhotos';
import { useTheme } from '@/hooks/useTheme';
import { PRIVATE_LINE } from '@/lib/progressAsk';
import { dayText, firstPair, gapText, openPose } from '@/lib/progressPhotos';
import { photoUri } from '@/lib/progressPhotoStore';

export function ProgressPhotosCard({ chartWidth }: { chartWidth: number }) {
  const { C } = useTheme();
  const { userId, photos, ready } = useProgressPhotos();
  if (!userId || !ready) return null;
  const pair = firstPair(photos, openPose(photos)).map((id) => photos.find((p) => p.id === id)).filter((p) => p !== undefined);
  const width = (chartWidth - Spacing.sm) / 2;
  return (
    <PressableScale
      onPress={() => router.push('/progress-photos')}
      accessibilityRole="button"
      accessibilityLabel="Progress photos"
      style={[s.card, { backgroundColor: C.card, borderColor: C.borderSubtle }]}
    >
      <View style={s.head}>
        <Icon name="image" size={14} color={C.textSecondary} />
        <Text style={[s.title, { color: C.foreground }]}>Progress photos</Text>
        {pair.length === 2 && <Text style={[s.gap, { color: C.textMuted }]}>{gapText(pair[0].day, pair[1].day)}</Text>}
        <Icon name="chevron-right" size={16} color={C.textMuted} />
      </View>
      {pair.length === 0 ? (
        <Text style={[s.text, { color: C.textMuted }]}>Take a before photo. You will want it later. {PRIVATE_LINE}</Text>
      ) : (
        <View style={s.row}>
          {pair.map((p) => (
            <View key={p.id} style={{ width }}>
              <View style={s.photo}><PhotoPane photo={p} uri={photoUri(userId, p.id)} width={width} /></View>
              <Text style={[s.day, { color: C.textMuted }]}>{dayText(p.day)}</Text>
            </View>
          ))}
          {pair.length === 1 && (
            <Text style={[s.text, s.next, { color: C.textMuted }]}>Add the next one in a few weeks, in the same place and light.</Text>
          )}
        </View>
      )}
    </PressableScale>
  );
}

const s = StyleSheet.create({
  card: { borderRadius: Radius.xl, borderWidth: 1, padding: Spacing.lg },
  head: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  title: { flex: 1, fontSize: FontSize.base, fontWeight: FontWeight.semibold },
  gap: { fontSize: FontSize.sm },
  text: { fontSize: FontSize.sm, lineHeight: 18, marginTop: Spacing.sm },
  next: { flex: 1, alignSelf: 'center' },
  row: { flexDirection: 'row', gap: Spacing.sm, marginTop: Spacing.md },
  photo: { borderRadius: Radius.md, overflow: 'hidden' },
  day: { fontSize: FontSize.sm, textAlign: 'center', marginTop: 6 },
});
