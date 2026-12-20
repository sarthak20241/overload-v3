/** The sheet itself, for a drawer that uses hooks/useSheetSlide (see there). */
import type { ReactNode } from 'react';
import { Animated, type StyleProp, type ViewStyle } from 'react-native';
import type { SheetSlideProps } from '@/hooks/useSheetSlide';

export function SheetView({ slide, style, children }: { slide: SheetSlideProps; style: StyleProp<ViewStyle>; children: ReactNode }) {
  return <Animated.View onLayout={slide.onLayout} style={[style, slide.style]}>{children}</Animated.View>;
}
