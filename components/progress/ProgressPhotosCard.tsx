/** Progress photos on Goal & Plan and Analytics: the oldest and the newest, and the way in. */
import { router } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { PhotoPane } from '@/components/progress/PhotoPane';
import { Viewfinder } from '@/components/progress/Viewfinder';
import { Icon } from '@/components/ui/Icon';
import { PressableScale } from '@/components/ui/PressableScale';
import { FontSize, FontWeight, Radius, Spacing } from '@/constants/theme';
import { useProgressPhotos } from '@/hooks/useProgressPhotos';
import { useTheme } from '@/hooks/useTheme';
import { PRIVATE_LINE } from '@/lib/progressAsk';
import { dayText, firstPair, gapText, openPose } from '@/lib/progressPhotos';
import { photoUri } from '@/lib/progressPhotoStore';
import { tr } from '@/lib/i18n';

export function ProgressPhotosCard({ chartWidth }: { chartWidth: number }) {
  const { C } = useTheme();
  const { userId, photos, ready } = useProgressPhotos();
  if (!userId || !ready) return null;
  const pair = firstPair(photos, openPose(photos)).map((id) => photos.find((p) => p.id === id)).filter((p) => p !== undefined);
  const width = (chartWidth - Spacing.sm) / 2;
  return (
    <PressableScale
      onPress={() => router.push(pair.length === 0 ? { pathname: '/progress-photos', params: { add: 'card' } } : '/progress-photos')}
      accessibilityRole="button"
      accessibilityLabel={tr('Progress photos')}
      style={[s.card, { backgroundColor: C.card, borderColor: C.borderSubtle }]}
    >
      <View style={s.head}>
        <Icon name="image" size={14} color={C.textSecondary} />
        <Text style={[s.title, { color: C.foreground }]}>{tr('Progress photos')}</Text>
        {pair.length === 2 && <Text style={[s.gap, { color: C.textMuted }]}>{gapText(pair[0].day, pair[1].day)}</Text>}
        <Icon name="chevron-right" size={16} color={C.textMuted} />
      </View>
      {pair.length === 0 ? (
        <View style={[s.row, s.first]}>
          <Viewfinder width={66} background={C.muted} line={C.textSecondary} figure={C.handle} />
          <View style={s.firstText}>
            <Text style={[s.title, s.firstTitle, { color: C.foreground }]}>{tr('Your before photo')}</Text>
            <Text style={[s.small, { color: C.textSecondary }]}>{tr("You'll want it later.")}</Text>
            <Text style={[s.small, { color: C.textMuted }]}><Icon name="lock" size={12} color={C.textMuted} />{'\u00A0'}{PRIVATE_LINE}</Text>
          </View>
          <View style={[s.shoot, { backgroundColor: C.accent }]}><Icon name="camera" size={20} color={C.primaryFg} /></View>
        </View>
      ) : (
        <View style={s.row}>
          {pair.map((p) => (
            <View key={p.id} style={{ width }}>
              <View style={s.photo}><PhotoPane photo={p} uri={photoUri(userId, p.id)} width={width} /></View>
              <Text style={[s.day, { color: C.textMuted }]}>{dayText(p.day)}</Text>
            </View>
          ))}
          {pair.length === 1 && (
            <Text style={[s.text, s.next, { color: C.textMuted }]}>{tr('Add the next one in a few weeks, in the same place and light.')}</Text>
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
  first: { alignItems: 'center', gap: Spacing.md },
  firstText: { flex: 1, gap: 3 },
  firstTitle: { flex: 0 },
  small: { fontSize: FontSize.sm, lineHeight: 17 },
  shoot: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  photo: { borderRadius: Radius.md, overflow: 'hidden' },
  day: { fontSize: FontSize.sm, textAlign: 'center', marginTop: 6 },
});
