/**
 * The title of the card under the pace slider: "Goal in about 6 months". The
 * exact date goes on the line below it. At a steady pace the time is plain
 * text. At a fast pace it takes the warning's color (amber, or red for a very
 * fast or floored pace), so the title and the box under it read as one
 * message.
 */
import { StyleSheet, Text, View, type StyleProp, type TextStyle } from 'react-native';
import { useTheme } from '@/hooks/useTheme';
import type { PaceFacts } from '@/lib/paceFacts';

export function PaceDate({
  lead,
  date,
  tone,
  textStyle,
}: {
  /** The words before the time, e.g. "Goal in about" or "72 kg in about". */
  lead: string;
  date: string;
  tone: PaceFacts['tone'] | undefined;
  textStyle: StyleProp<TextStyle>;
}) {
  const { C } = useTheme();
  const color = tone === 'danger' ? C.dangerText : tone === 'caution' ? C.warningText : C.foreground;
  return (
    <View style={st.row} accessible accessibilityLabel={`${lead} ${date}`}>
      <Text style={[textStyle, { color: C.foreground }]}>{lead}</Text>
      <Text style={[textStyle, { color }]}>{date}</Text>
    </View>
  );
}

const st = StyleSheet.create({
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    columnGap: 6,
    rowGap: 4,
  },
});
