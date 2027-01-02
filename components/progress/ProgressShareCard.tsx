/** The share picture: two photos, the time between them, and the weights only when the person shows them. */
import { StyleSheet, View } from 'react-native';
import { ShareCanvas } from '@/components/share/ShareCanvas';
import { PhotoPane, type Cover } from '@/components/progress/PhotoPane';
import { dayText, gapText, type ProgressPhoto } from '@/lib/progressPhotos';
import { weightText, type WeightUnit } from '@/lib/unitPrefs';
import { tr } from '@/lib/i18n';

export function ProgressShareCard({ before, after, covers, showWeight, unit }: {
  before: { photo: ProgressPhoto; uri: string };
  after: { photo: ProgressPhoto; uri: string };
  covers: Record<string, Cover> | null;
  showWeight: boolean;
  unit: WeightUnit;
}) {
  const both = [before, after];
  return (
    <ShareCanvas
      eyebrow={tr('MY PROGRESS')}
      headline={gapText(before.photo.day, after.photo.day)}
      footer=""
      statRow={both.map(({ photo }, i) => {
        const side = i === 0 ? tr('Before') : tr('After');
        return showWeight && photo.weightKg !== null
          ? { label: `${side}, ${dayText(photo.day)}`, value: weightText(photo.weightKg, unit, ' ') }
          : { label: side, value: dayText(photo.day) };
      })}
    >
      <View style={s.row}>
        {both.map(({ photo, uri }) => (
          <View key={photo.id} style={s.pane}>
            <PhotoPane photo={photo} uri={uri} width={448} cover={covers?.[photo.id]} />
          </View>
        ))}
      </View>
    </ShareCanvas>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', gap: 24 },
  pane: { borderRadius: 28, overflow: 'hidden' },
});
