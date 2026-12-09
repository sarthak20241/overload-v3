// The rounded sheet every main page shares with the dashboard: the page's sky
// (HeroWash) stays on top with the one main thing on it, and the rest of the
// page sits on this sheet in the plain screen colour, with solid cards.
import type { ReactNode } from 'react';
import { View, useWindowDimensions, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '@/hooks/useTheme';

/** `fill`: a sheet inside a scroll view reaches the screen foot even when its content is short. */
export function PageSheet({ children, style, fill }: { children: ReactNode; style?: StyleProp<ViewStyle>; fill?: boolean }) {
  const { C } = useTheme();
  const { height } = useWindowDimensions();
  return (
    <View
      style={[
        {
          backgroundColor: C.background,
          borderTopLeftRadius: 36,
          borderTopRightRadius: 36,
          paddingTop: 20,
          overflow: 'hidden',
        },
        fill && { minHeight: height },
        style,
      ]}
    >
      {children}
    </View>
  );
}
