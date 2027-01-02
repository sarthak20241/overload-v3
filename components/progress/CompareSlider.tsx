/** Two photos in one frame, one over the other. Drag the line to see more of either. */
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { Icon } from '@/components/ui/Icon';
import { PhotoPane, type Cover } from '@/components/progress/PhotoPane';
import type { ProgressPhoto } from '@/lib/progressPhotos';
import { tr } from '@/lib/i18n';

export function CompareSlider({ before, after, width, covers }: {
  before: { photo: ProgressPhoto; uri: string };
  after: { photo: ProgressPhoto; uri: string };
  width: number;
  covers: Record<string, Cover> | null;
}) {
  const at = useSharedValue(0.5);
  // Sideways only, so the page still scrolls up and down from here.
  const drag = Gesture.Pan().activeOffsetX([-4, 4]).failOffsetY([-14, 14])
    .onChange((e) => { at.value = Math.min(1, Math.max(0, at.value + e.changeX / width)); });
  const left = useAnimatedStyle(() => ({ width: at.value * width }), [width]);
  const line = useAnimatedStyle(() => ({ transform: [{ translateX: at.value * width - 22 }] }), [width]);
  return (
    <GestureDetector gesture={drag}>
      <View
        collapsable={false}
        style={{ width, height: (width * 4) / 3 }}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={tr('Compare slider')}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) => { at.value = Math.min(1, Math.max(0, at.value + (e.nativeEvent.actionName === 'increment' ? 0.1 : -0.1))); }}
      >
        <PhotoPane {...after} width={width} cover={covers?.[after.photo.id]} />
        <Animated.View style={[s.left, left]}>
          <PhotoPane {...before} width={width} cover={covers?.[before.photo.id]} />
        </Animated.View>
        <Animated.View style={[s.line, line]} pointerEvents="none">
          <View style={s.bar} />
          <View style={s.knob}><Icon name="chevrons-left-right" size={18} color="#111112" /></View>
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

const s = StyleSheet.create({
  left: { position: 'absolute', left: 0, top: 0, bottom: 0, overflow: 'hidden' },
  line: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 44, alignItems: 'center', justifyContent: 'center' },
  bar: { ...StyleSheet.absoluteFillObject, left: 21, right: 21, backgroundColor: '#ffffff' },
  knob: { width: 36, height: 36, borderRadius: 18, backgroundColor: '#ffffff', alignItems: 'center', justifyContent: 'center' },
});
