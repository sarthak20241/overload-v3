// Big solid glyphs for the dashboard's main tiles (Workouts, Nutrition,
// Recovery). Line icons from components/ui/Icon read thin at this size, so
// these three use filled shapes. Nothing else should use this: rows, buttons
// and tabs keep <Icon />.
import Ionicons from '@expo/vector-icons/Ionicons';

const GLYPHS = {
  workouts: 'barbell',
  nutrition: 'nutrition',
  recovery: 'moon',
} as const;

export type SolidGlyphName = keyof typeof GLYPHS;

export function SolidGlyph({ name, size = 22, color }: { name: SolidGlyphName; size?: number; color: string }) {
  return <Ionicons name={GLYPHS[name]} size={size} color={color} />;
}
