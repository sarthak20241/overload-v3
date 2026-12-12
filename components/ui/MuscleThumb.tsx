/**
 * MuscleThumb: a small body with the trained muscles lit. It stands where a
 * workout or routine row had a coloured dot, so the row shows what it trains.
 * One body only: the side with more of the trained muscles (lib/muscleThumb).
 */
import { renderCounted } from '@/lib/renderCost';
import { memo, useMemo } from 'react';
import { View } from 'react-native';
import Body from 'react-native-body-highlighter';
import { useTheme } from '@/hooks/useTheme';
import { GROUP_SLUGS } from '@/components/ui/BodyHeatmap';
import { groupsToCounts, thumbSide } from '@/lib/muscleThumb';

interface Props {
  /** `muscle_group` of each exercise (or each set). Repeats and blanks are fine. */
  groups: Array<string | null | undefined>;
  /** From `user_profiles.gender`. Only 'F' switches the silhouette. */
  gender?: string | null;
  /** Height of the body in px. The tile is a little taller and wider. */
  height?: number;
}

// Memoised on what it shows. A list screen redraws on every tab switch, and
// each body is a few dozen SVG paths: on a list of cards that was most of the
// work of a switch. `groups` is a new array on each render, so compare its
// contents.
export const MuscleThumb = memo(MuscleThumbInner, (a, b) =>
  a.gender === b.gender && a.height === b.height && a.groups.join('|') === b.groups.join('|'));

function MuscleThumbInner({ groups, gender, height = 62 }: Props) {
  renderCounted('MuscleThumb');
  const { C, mode } = useTheme();
  const lit = C.foreground;
  const rest = mode === 'dark' ? '#3d3d44' : '#d4d3cd';

  const { data, side } = useMemo(() => {
    const counts = groupsToCounts(groups);
    const slugs = Object.keys(counts).flatMap((g) => GROUP_SLUGS[g] || []);
    const unique = [...new Set(slugs)];
    return {
      data: unique.map((slug) => ({ slug, color: lit })),
      side: thumbSide(slugs),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the contents
  }, [groups.join('|'), lit]);

  // The library draws a body at 200 x 400 per unit scale.
  const scale = height / 400;
  return (
    <View
      style={{
        width: Math.round(height * 0.5) + 20,
        height: height + 10,
        borderRadius: 12,
        backgroundColor: C.muted,
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
      }}
      accessible={false}
      importantForAccessibility="no-hide-descendants"
    >
      <Body
        data={data as any}
        side={side}
        gender={gender === 'F' ? 'female' : 'male'}
        scale={scale}
        border="none"
        defaultFill={rest}
      />
    </View>
  );
}
