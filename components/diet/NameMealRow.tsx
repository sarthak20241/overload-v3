/**
 * The row over the food box after "Just log it" put a meal in the diary: "Name
 * this meal". A tap opens SaveMealSheet for it. When it shows: lib/nameMeal.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Icon } from '@/components/ui/Icon';
import { FontSize, FontWeight, Radius, Shadow, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { mealGist } from '@/lib/nameMeal';
import { tr } from '@/lib/i18n';

const KEY = 'name_meal_closes_v1';
let closes = 0;
void AsyncStorage.getItem(KEY).then((v) => { closes = Math.max(closes, Number(v) || 0); }).catch(() => {});

/** Times the row was closed on this phone since a meal was last named. */
export const nameMealCloses = () => closes;
export function setNameMealCloses(n: number) {
  closes = n;
  void AsyncStorage.setItem(KEY, String(n)).catch(() => {});
}

export function NameMealRow({ items, onName, onClose }: {
  items: readonly { food_name: string }[];
  onName: () => void;
  onClose: () => void;
}) {
  const { C } = useTheme();
  return (
    <View style={[s.row, { backgroundColor: C.card, borderColor: C.borderSubtle }]}>
      <Pressable
        onPress={onName}
        style={s.main}
        accessibilityRole="button"
        accessibilityLabel={tr('Name this meal: {items}', { items: mealGist(items) })}
        accessibilityHint={tr('Next time, say the name to log it')}
      >
        <Icon name="bookmark" size={16} color={C.accentText} />
        <View style={s.words}>
          <Text style={[s.title, { color: C.foreground }]}>{tr('Name this meal')}</Text>
          <Text style={[s.sub, { color: C.textMuted }]} numberOfLines={1}>{mealGist(items)}</Text>
        </View>
      </Pressable>
      <Pressable onPress={onClose} hitSlop={12} accessibilityRole="button" accessibilityLabel={tr('Not now')}>
        <Icon name="x" size={14} color={C.textMuted} />
      </Pressable>
    </View>
  );
}

const s = StyleSheet.create({
  row: {
    flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, borderRadius: Radius.lg, borderWidth: 1,
    paddingVertical: 10, paddingHorizontal: Spacing.md, ...Shadow.card,
  },
  main: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  words: { flex: 1 },
  title: { fontSize: FontSize.sm, fontWeight: FontWeight.medium },
  sub: { fontSize: FontSize.xs, marginTop: 1 },
});
