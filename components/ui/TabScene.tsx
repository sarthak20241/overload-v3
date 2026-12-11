import { useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { useTheme } from '@/hooks/useTheme';
import { getShownTab, sceneVisible, subscribeShownTab, tabFocused, tabSceneBuilt } from '@/lib/tabShown';

/**
 * Wraps each main tab screen (app/(app)/_layout.tsx). The tab is seen when it
 * is the one the tap named (lib/tabShown.ts), or the focused one when no tap
 * is waiting. Showing a tab is then this small view changing its opacity,
 * which does not wait for the tab library's render.
 *
 * The fill is here and not on the library's scene: the scene of the tab you
 * leave stays on top until the library catches up, so it must be see-through.
 */
export function TabScene({ name, children }: { name: string; children: ReactNode }) {
  const { C } = useTheme();
  const focused = useIsFocused();
  const shown = useSyncExternalStore(subscribeShownTab, getShownTab, getShownTab);
  useEffect(() => tabSceneBuilt(name), [name]);
  useEffect(() => {
    if (focused) tabFocused(name);
  }, [focused, shown, name]);
  const visible = sceneVisible(name, focused, shown);
  return (
    <View
      style={{ flex: 1, backgroundColor: C.background, opacity: visible ? 1 : 0 }}
      // A hidden tab takes no touches. Without this, the tab you left (still
      // on top for a moment) would be pressed through the new one.
      pointerEvents={visible ? 'auto' : 'none'}
    >
      {children}
    </View>
  );
}
