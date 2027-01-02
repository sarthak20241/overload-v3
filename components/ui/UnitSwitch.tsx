/**
 * The unit beside a number, as a small button: tap it and the whole app reads
 * in the other unit (lib/unitPrefs.ts). Put one on every screen where a weight,
 * a distance, a height or a food amount is typed or is the main number. The
 * little arrows say it can be tapped.
 *
 * `plain` is for a column header: the label keeps the header's own style.
 */
import { Pressable, StyleSheet, Text, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { Icon } from '@/components/ui/Icon';
import { FontSize, FontWeight, Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { useBasicInfo } from '@/hooks/useBasicInfo';
import { haptics } from '@/lib/haptics';
import { UNIT_OPTIONS, type UnitKind, type Units } from '@/lib/unitPrefs';
import { tr } from '@/lib/i18n';

const SPOKEN: Record<string, string> = {
  kg: tr('kilograms'), lbs: tr('pounds'), cm: tr('centimeters'), ft: tr('feet and inches'), km: tr('kilometers'), mi: tr('miles'),
  g: tr('grams'), oz: tr('ounces'),
};

interface Props {
  kind: UnitKind;
  /** Where it sits, for the units_changed event. */
  surface: string;
  plain?: boolean;
  /** Shown in place of the unit: "+KG" on a weighted pull-up, "in" for a tape in feet and inches. */
  label?: string;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
}

export function UnitSwitch({ kind, surface, plain = false, label, style, textStyle }: Props) {
  const { C } = useTheme();
  const { units, setUnit } = useBasicInfo();
  const now = units[kind];
  const other = (UNIT_OPTIONS[kind] as readonly string[]).find((u) => u !== now)!;
  return (
    // Not TouchableOpacity: the tap redraws the whole app in the middle of its
    // fade back, and the switch then stays faded as if it were off.
    <Pressable
      onPress={() => { haptics.selection(); setUnit(kind, other as Units[typeof kind], surface); }}
      hitSlop={12}
      accessibilityRole="button"
      accessibilityLabel={tr('Unit: {x}. Change to {x2}', { x: SPOKEN[now], x2: SPOKEN[other] })}
      style={({ pressed }) => [s.row, !plain && [s.pill, { backgroundColor: C.muted }], style, pressed && s.pressed]}
    >
      <Text
        style={[!plain && [s.text, { color: C.foreground }], textStyle]}
        numberOfLines={1}
        maxFontSizeMultiplier={1.2}
      >
        {label ?? now}
      </Text>
      <Icon name="repeat" size={10} color={C.textMuted} />
    </Pressable>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 3 },
  pill: { borderRadius: Radius.full, paddingHorizontal: 8, paddingVertical: 3 },
  text: { fontSize: FontSize.xs, fontWeight: FontWeight.bold },
  pressed: { opacity: 0.4 },
});
