import { forwardRef, useMemo } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Body from 'react-native-body-highlighter';
import { ShareCanvas } from './ShareCanvas';
import { PhotoPane } from '@/components/progress/PhotoPane';
import { FULL_FRAME } from '@/lib/progressPhotos';
import { RAMP_DARK, buildBodyData } from '@/components/ui/BodyHeatmap';
import { recapCoachLine, formatDate } from '@/lib/share/shareCopy';
import { useUnits } from '@/hooks/useBasicInfo';
import { abbreviateNumber } from '@/lib/format';
import { weightIn } from '@/lib/unitPrefs';
import { dec, tr } from '@/lib/i18n';

const UNTRAINED = '#2c2c31';
const OUTLINE = 'rgba(255,255,255,0.16)';
const FG = '#ffffff';
const MUTED = '#8a8a93';
const FONT_BOLD = 'SpaceGrotesk_700Bold';
const FONT_MEDIUM = 'SpaceGrotesk_500Medium';

interface Props {
  name: string;
  startedAt: Date | string;
  durationSeconds: number;
  totalVolumeKg: number;
  setCount: number;
  exerciseCount: number;
  counts: Record<string, number>;
  gender?: string | null;
  prCount?: number;
  /** The person's own photo, in the place of the muscle map. */
  photo?: { uri: string; width: number; height: number } | null;
}

export const RecapShareCard = forwardRef<View, Props>(function RecapShareCard(
  { name, startedAt, durationSeconds, totalVolumeKg, setCount, exerciseCount, counts, gender, prCount = 0, photo },
  ref,
) {
  const { lift } = useUnits();
  const data = useMemo(() => buildBodyData(counts, RAMP_DARK, UNTRAINED), [counts]);
  const hasMuscle = Object.values(counts).some((v) => v > 0);
  const libGender = gender === 'F' ? 'female' : 'male';

  const statRow = useMemo(() => {
    const vol = lift === 'lbs'
      ? `${abbreviateNumber(weightIn(totalVolumeKg, 'lbs'))} lbs`
      : totalVolumeKg >= 1000
      ? `${dec((totalVolumeKg / 1000).toFixed(1))}t`
      : `${Math.round(totalVolumeKg)}kg`;

    const stats: { label: string; value: string; dotColor?: string }[] = [
      { label: tr('Volume'), value: vol },
    ];

    if (prCount > 0) {
      stats.push({ label: 'PRs', value: String(prCount), dotColor: '#c8ff00' });
    } else {
      stats.push({ label: tr('Sets'), value: String(setCount) });
    }

    stats.push({ label: tr('Time'), value: `${Math.floor(durationSeconds / 60)}m` });
    return stats;
  }, [totalVolumeKg, setCount, durationSeconds, prCount, lift]);

  const d = typeof startedAt === 'string' ? new Date(startedAt) : startedAt;
  const subline = (exerciseCount !== 1 ? tr('{exerciseCount} exercises · {d}', { exerciseCount, d: formatDate(d) }) : tr('{exerciseCount} exercise · {d}', { exerciseCount, d: formatDate(d) }));

  return (
    <ShareCanvas
      ref={ref}
      eyebrow={tr('WORKOUT RECAP')}
      headline={name || tr('Workout done.')}
      subline={subline}
      footer={formatDate(d)}
      statRow={statRow}
      coachLine={recapCoachLine(prCount, durationSeconds)}
    >
      {photo ? (
        <View style={styles.photo}>
          <PhotoPane photo={{ width: photo.width, height: photo.height, frame: FULL_FRAME, pose: 'front', day: '' }} uri={photo.uri} width={600} />
        </View>
      ) : hasMuscle ? (
        // Both sides, like the Body Distribution card. Front-only used to hide
        // the whole session for anything pull- or leg-biased: a back day lit
        // nothing but the tips of the traps.
        <View style={styles.bodies}>
          {(['front', 'back'] as const).map((side) => (
            <View key={side} style={styles.bodyCol}>
              <Body
                data={data}
                side={side}
                gender={libGender}
                scale={1.7}
                border={OUTLINE}
                defaultFill={UNTRAINED}
              />
              <Text allowFontScaling={false} style={styles.sideLabel}>
                {side === 'front' ? tr('Front') : tr('Back||side')}
              </Text>
            </View>
          ))}
        </View>
      ) : (
        <View style={styles.bigStat}>
          <Text allowFontScaling={false} style={styles.bigNumber}>{Math.round(weightIn(totalVolumeKg, lift))}</Text>
          <Text allowFontScaling={false} style={styles.bigUnit}>{lift}</Text>
        </View>
      )}
    </ShareCanvas>
  );
});

const styles = StyleSheet.create({
  photo: { borderRadius: 36, overflow: 'hidden' },
  bodies: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'flex-start',
    gap: 60,
  },
  bodyCol: {
    alignItems: 'center',
    gap: 12,
  },
  sideLabel: {
    fontFamily: FONT_MEDIUM,
    fontSize: 28,
    color: MUTED,
    letterSpacing: 1,
  },
  bigStat: {
    alignItems: 'center',
  },
  bigNumber: {
    fontFamily: FONT_BOLD,
    fontSize: 200,
    color: FG,
    lineHeight: 220,
  },
  bigUnit: {
    fontFamily: FONT_BOLD,
    fontSize: 60,
    color: '#8a8a93',
    marginTop: -20,
  },
});
