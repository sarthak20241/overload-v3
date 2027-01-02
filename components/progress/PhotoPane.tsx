/**
 * One progress photo in its frame (3:4, or `aspect` on the share picture). With `lineUp` on, two fingers zoom it
 * and one finger moves it, so the bodies in two photos match in size.
 *
 * PostHogMaskView: these are photos of a person's body, and our session replay
 * records pictures. Every place that draws one goes through here.
 */
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { PostHogMaskView } from 'posthog-react-native';
import { clampFrame, coverSize, PANE_ASPECT, type Frame, type ProgressPhoto } from '@/lib/progressPhotos';
import { tr } from '@/lib/i18n';

export interface Cover { x: number; y: number }
/** The face cover's size, in parts of the frame's width. */
const COVER = 0.24;

interface Props {
  photo: Pick<ProgressPhoto, 'width' | 'height' | 'frame' | 'pose' | 'day'>;
  uri: string;
  width: number;
  /** The frame's shape, width by height. Not with `lineUp`, whose limits are for 3:4. */
  aspect?: number;
  lineUp?: boolean;
  onFrame?: (f: Frame) => void;
  /** The face cover's middle, in parts of the frame. */
  cover?: Cover | null;
  onCover?: (c: Cover) => void;
}

export function PhotoPane({ photo, uri, width, aspect = PANE_ASPECT, lineUp = false, onFrame, cover, onCover }: Props) {
  const height = width / aspect;
  const size = coverSize(photo.width, photo.height, aspect);
  const { width: pw, height: ph } = photo;
  const at = useSharedValue<Frame>(photo.frame);
  const from = useSharedValue<Frame>(photo.frame);
  useEffect(() => { at.value = photo.frame; }, [at, photo.frame]);

  const save = (f: Frame) => onFrame?.(f);
  const pan = Gesture.Pan().enabled(lineUp).averageTouches(true)
    .onStart(() => { from.value = at.value; })
    .onChange((e) => { at.value = clampFrame({ scale: at.value.scale, x: at.value.x + e.changeX / width, y: at.value.y + e.changeY / height }, pw, ph); })
    .onEnd(() => { runOnJS(save)(at.value); });
  const pinch = Gesture.Pinch().enabled(lineUp)
    .onChange((e) => { at.value = clampFrame({ ...at.value, scale: at.value.scale * e.scaleChange }, pw, ph); })
    .onEnd(() => { runOnJS(save)(at.value); });
  const look = useAnimatedStyle(() => ({
    transform: [{ translateX: at.value.x * width }, { translateY: at.value.y * height }, { scale: at.value.scale }],
  }), [width, height]);

  return (
    <PostHogMaskView style={{ width, height, overflow: 'hidden' }}>
      <GestureDetector gesture={Gesture.Simultaneous(pan, pinch)}>
        <View style={[StyleSheet.absoluteFill, s.middle]} collapsable={false}>
          <Animated.Image
            source={{ uri }}
            resizeMode="cover"
            style={[{ width: size.w * width, height: size.h * height }, look]}
            accessibilityLabel={photo.day ? tr('{pose} photo, {day}', { pose: tr(`${photo.pose}||side`), day: photo.day }) : tr('Your photo')}
          />
        </View>
      </GestureDetector>
      {cover && <FaceCover width={width} height={height} cover={cover} onCover={onCover} />}
    </PostHogMaskView>
  );
}

/** A solid disc over the face. Solid, not a blur: a blur can be undone and does not reach a saved picture on every phone. */
function FaceCover({ width, height, cover, onCover }: { width: number; height: number; cover: Cover; onCover?: (c: Cover) => void }) {
  const d = width * COVER;
  const at = useSharedValue(cover);
  useEffect(() => { at.value = cover; }, [at, cover]);
  const save = (c: Cover) => onCover?.(c);
  const drag = Gesture.Pan().enabled(!!onCover).minDistance(0).hitSlop(12)
    .onChange((e) => {
      at.value = {
        x: Math.min(1, Math.max(0, at.value.x + e.changeX / width)),
        y: Math.min(1, Math.max(0, at.value.y + e.changeY / height)),
      };
    })
    .onEnd(() => { runOnJS(save)(at.value); });
  const look = useAnimatedStyle(() => ({
    // A circle made taller: a round corner on a tall box is a pill, not a face.
    transform: [{ translateX: at.value.x * width - d / 2 }, { translateY: at.value.y * height - d / 2 }, { scaleY: 1.3 }],
  }), [width, height, d]);
  return (
    <GestureDetector gesture={drag}>
      <Animated.View
        accessibilityLabel={tr('Face cover. Drag it over the face.')}
        style={[s.cover, { width: d, height: d, borderRadius: d / 2 }, look]}
      />
    </GestureDetector>
  );
}

const s = StyleSheet.create({
  middle: { alignItems: 'center', justifyContent: 'center' },
  cover: { position: 'absolute', left: 0, top: 0, backgroundColor: '#26262b' },
});
