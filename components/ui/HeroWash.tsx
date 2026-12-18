// The soft lighter surface behind the top of a main screen. It fades into the
// screen colour, so the header sits in open space and the cards below sit on
// the plain background. The dashboard draws its own (taller) one.
import { StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useTheme } from '@/hooks/useTheme';

/**
 * `height` is kept for old callers; the wash fills the whole screen.
 * `fade`: for a screen with no PageSheet. The wash then ends in the plain
 * screen colour, so the foot of the screen is not grey.
 */
export function HeroWash({ fade }: { height?: number; fade?: boolean } = {}) {
  const { C } = useTheme();
  return (
    <LinearGradient
      pointerEvents="none"
      colors={fade ? [C.heroWash[0], C.heroWash[1], C.background] : C.heroWash}
      locations={fade ? [0, 0.4, 1] : [0, 0.5, 1]}
      style={StyleSheet.absoluteFill}
    />
  );
}
