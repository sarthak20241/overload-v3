/**
 * The picture that says "take a photo here": a 3:4 frame with camera corners
 * and a drawn body in it. Used by the ask on the dashboard and the empty card;
 * the camera uses its parts.
 */
import { StyleSheet, View } from 'react-native';
import Body, { type Slug } from 'react-native-body-highlighter';
import { useProgressPhotos } from '@/hooks/useProgressPhotos';
import { getGuestProfile } from '@/lib/guestStore';
import { readCache } from '@/lib/localCache';
import type { Pose } from '@/lib/progressPhotos';

// Every part of the drawing: a part that is not named keeps the library's own dark grey.
const PARTS: Slug[] = [
  'abs', 'adductors', 'ankles', 'biceps', 'calves', 'chest', 'deltoids', 'feet', 'forearm', 'gluteal', 'hair',
  'hamstring', 'hands', 'head', 'knees', 'lower-back', 'neck', 'obliques', 'quadriceps', 'tibialis', 'trapezius',
  'triceps', 'upper-back',
];

/** A plain body to stand in, all in one colour. There is no body seen from the side. */
export function Figure({ height, pose, fill }: { height: number; pose: Pose; fill: string }) {
  const { userId } = useProgressPhotos();
  const gender = userId
    ? readCache<{ profile: { gender?: string | null } | null }>('profile', userId)?.profile?.gender
    : getGuestProfile().gender;
  return (
    <Body data={PARTS.map((slug) => ({ slug, color: fill }))} side={pose === 'back' ? 'back' : 'front'} gender={gender === 'F' ? 'female' : 'male'} scale={height / 400} border="none" defaultFill={fill} />
  );
}

export function Corners({ color, size = 22, inset = 10 }: { color: string; size?: number; inset?: number }) {
  const base = { position: 'absolute' as const, width: size, height: size, borderColor: color };
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <View style={[base, { top: inset, left: inset, borderTopWidth: 2, borderLeftWidth: 2, borderTopLeftRadius: 8 }]} />
      <View style={[base, { top: inset, right: inset, borderTopWidth: 2, borderRightWidth: 2, borderTopRightRadius: 8 }]} />
      <View style={[base, { bottom: inset, left: inset, borderBottomWidth: 2, borderLeftWidth: 2, borderBottomLeftRadius: 8 }]} />
      <View style={[base, { bottom: inset, right: inset, borderBottomWidth: 2, borderRightWidth: 2, borderBottomRightRadius: 8 }]} />
    </View>
  );
}

export function Viewfinder({ width, background, line, figure }: {
  width: number;
  background: string;
  line: string;
  figure: string;
}) {
  const height = (width * 4) / 3;
  const small = width < 100;
  return (
    <View style={[s.frame, { width, height, backgroundColor: background, borderRadius: small ? 12 : 20 }]} accessible={false} importantForAccessibility="no-hide-descendants">
      <Figure height={height * 0.78} pose="front" fill={figure} />
      <Corners color={line} size={small ? 12 : 24} inset={small ? 6 : 12} />
    </View>
  );
}

const s = StyleSheet.create({
  frame: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
});
