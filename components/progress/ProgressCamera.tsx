/**
 * Our camera for a progress photo. The frame has the shape every progress photo
 * has (3:4), and the last photo of the same pose lies faint over it, so the new
 * one is taken from the same spot. With no photo yet, a drawn body stands there.
 *
 * A Portal, not a route: the share sheet after a workout opens it too, and a
 * screen would open under that sheet. Mount it before a sheet that must come
 * over it. The photo goes to the app's own folder only, never to the gallery.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, BackHandler, Linking, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { PostHogMaskView } from 'posthog-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCameraDevice, useCameraPermission, usePhotoOutput } from 'react-native-vision-camera';
import { PhotoPane } from '@/components/progress/PhotoPane';
import { Corners, Figure } from '@/components/progress/Viewfinder';
import { GatedCamera, useCameraGate } from '@/components/ui/GatedCamera';
import { Icon, type IconName } from '@/components/ui/Icon';
import { OrbLoader } from '@/components/ui/OrbLoader';
import { Portal } from '@/components/ui/Portal';
import { FontSize, FontWeight, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { crashStep, track } from '@/lib/analytics';
import { discardShots } from '@/lib/foodPhotoCapture';
import { haptics } from '@/lib/haptics';
import { lastOfPose, nextTimer, POSE_LABEL, POSES, type Pose, type ProgressPhoto } from '@/lib/progressPhotos';
import { cameraShot, canPickPhoto, photoUri, pickProgressPhoto, type PickedShot } from '@/lib/progressPhotoStore';
import { tr } from '@/lib/i18n';

interface Props {
  userId: string | null;
  photos: ProgressPhoto[];
  pose: Pose;
  /** A sheet is over the camera: it rests until the sheet goes. */
  paused?: boolean;
  onShot: (shot: PickedShot, pose: Pose) => void;
  onClose: () => void;
}

export function ProgressCamera({ open, ...props }: Props & { open: boolean }) {
  return <Portal>{open && <CameraScreen {...props} />}</Portal>;
}

// Kept while the app runs: the second and third pose are taken the same way.
let lastSide: 'back' | 'front' = 'back';
let lastTimer = 0;

function CameraScreen({ userId, photos, pose: first, paused = false, onShot, onClose }: Props) {
  const { C } = useTheme();
  const insets = useSafeAreaInsets();
  const { width: win, height: winH } = useWindowDimensions();
  const [pose, setPose] = useState<Pose>(first);
  const [side, setSide] = useState(lastSide);
  const [timer, setTimer] = useState(lastTimer);
  const [ghost, setGhost] = useState(true);
  const [counting, setCounting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);

  const { hasPermission, requestPermission } = useCameraPermission();
  const device = useCameraDevice(side);
  const output = usePhotoOutput({ qualityPrioritization: 'balanced' });
  const gate = useCameraGate();

  const ask = useCallback(async () => { if (!(await requestPermission())) setBlocked(true); }, [requestPermission]);
  useEffect(() => { if (!hasPermission && !blocked) void ask(); }, [hasPermission, blocked, ask]);

  const [front, setFront] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => { setFront(st === 'active'); if (st !== 'active') setCounting(false); });
    return () => sub.remove();
  }, []);
  useEffect(() => {
    if (paused) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { onClose(); return true; });
    return () => sub.remove();
  }, [paused, onClose]);

  // A photo that is ready after the camera was closed has no owner.
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const give = (shot: PickedShot) => { if (mounted.current) onShot(shot, pose); else discardShots([shot]); };

  const take = async () => {
    setCounting(false);
    if (busy) return;
    setBusy(true); setProblem(null);
    try {
      if (!(await gate.whenReady())) throw new Error('camera not running');
      if (!mounted.current) return;
      crashStep('Camera: taking a photo');
      give(await cameraShot(await output.capturePhoto({ flashMode: 'off' }, {})));
      haptics.success();
    } catch {
      track('progress_photo_failed', { step: 'camera' });
      setProblem(tr("That one didn't come through. Try again."));
    } finally { setBusy(false); }
  };
  const press = () => {
    if (counting) { setCounting(false); return; }
    haptics.tap();
    if (timer > 0) setCounting(true); else void take();
  };
  const gallery = async () => {
    if (busy || counting) return;
    setBusy(true); setProblem(null);
    try {
      const shot = await pickProgressPhoto();
      if (shot) give(shot);
    } catch {
      track('progress_photo_failed', { step: 'pick' });
      setProblem(tr("That photo couldn't be opened. Try another one."));
    } finally { setBusy(false); }
  };

  // The frame is what is kept, so it is shown whole on a short phone too.
  const top = insets.top + 60;
  const foot = insets.bottom + 168;
  const width = Math.floor(Math.min(win, ((winH - top - foot) * 3) / 4));
  const height = (width * 4) / 3;
  const ready = hasPermission && !!device;
  const last = userId ? lastOfPose(photos, pose) : null;

  const small = (icon: IconName, label: string, onPress: () => void, o: { on?: boolean; text?: string } = {}) => (
    <Pressable
      onPress={() => { haptics.selection(); onPress(); }}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={o.on === undefined ? undefined : { selected: o.on }}
      style={[s.round, { backgroundColor: o.on ? '#fff' : 'rgba(255,255,255,0.18)' }]}
    >
      {o.text ? <Text style={[s.roundText, { color: o.on ? '#000' : '#fff' }]} allowFontScaling={false}>{o.text}</Text> : <Icon name={icon} size={20} color={o.on ? '#000' : '#fff'} />}
    </Pressable>
  );

  return (
    <View style={s.root} accessibilityViewIsModal>
      <StatusBar style="light" />
      <View style={[s.top, { paddingTop: insets.top + Spacing.sm }]}>
        <Pressable onPress={onClose} hitSlop={12} style={s.close} accessibilityRole="button" accessibilityLabel={tr('Close')}><Icon name="x" size={20} color="#fff" /></Pressable>
        <View style={s.poses}>
          {POSES.map((p) => (
            <Pressable key={p} onPress={() => { haptics.selection(); setPose(p); }} hitSlop={6} accessibilityRole="button" accessibilityState={{ selected: p === pose }} style={[s.pose, p === pose && s.poseOn]}>
              <Text style={[s.poseText, { color: p === pose ? '#000' : '#fff' }]} maxFontSizeMultiplier={1.2}>{POSE_LABEL[p]}</Text>
            </Pressable>
          ))}
        </View>
        <View style={s.close} />
      </View>

      <View style={s.middle}>
        <PostHogMaskView style={[s.frame, { width, height }]}>
          {ready && <GatedCamera gate={gate} style={StyleSheet.absoluteFill} isActive={front && !paused} device={device} outputs={[output]} resizeMode="cover" onError={() => setProblem(tr('The camera stopped. Close this and try again.'))} />}
          {ready && ghost && (
            <View style={[StyleSheet.absoluteFill, s.ghost, { opacity: last ? 0.35 : 0.22 }]} pointerEvents="none">
              {last && userId
                ? <PhotoPane photo={last} uri={photoUri(userId, last.id)} width={width} />
                : pose !== 'side' && <Figure height={height * 0.86} pose={pose} fill="#fff" />}
            </View>
          )}
          {!ready && (
            <View style={s.none}>
              <Icon name={hasPermission || blocked ? 'camera-off' : 'camera'} size={28} color="#fff" />
              <Text style={s.noneText}>
                {hasPermission ? tr('No camera on this device.') : blocked ? tr('The camera is off for Overload.') : tr('Allow the camera to take your photo.')}
              </Text>
              {blocked && !hasPermission && (
                <Pressable onPress={() => { void Linking.openSettings(); }} accessibilityRole="button" style={[s.settings, { backgroundColor: C.accent }]}>
                  <Text style={[s.settingsText, { color: C.primaryFg }]}>{tr('Open Settings')}</Text>
                </Pressable>
              )}
            </View>
          )}
          <Corners color="rgba(255,255,255,0.8)" size={26} inset={14} />
          {counting && <Countdown from={timer} onEnd={take} />}
        </PostHogMaskView>
      </View>

      <View style={[s.foot, { paddingBottom: insets.bottom + Spacing.lg }]}>
        <Text style={[s.tip, problem && s.problem]} maxFontSizeMultiplier={1.2} numberOfLines={2}>
          {problem ?? (!ready ? ' ' : last && ghost ? tr('Match your last photo') : tr('Fit your whole body in'))}
        </Text>
        <View style={s.controls}>
          {canPickPhoto() ? small('image', tr('Choose a photo from your gallery'), () => { void gallery(); }) : <View style={s.round} />}
          {small('timer', timer ? tr('Timer: {timer} seconds', { timer }) : tr('Timer off'), () => { setCounting(false); setTimer((t) => (lastTimer = nextTimer(t))); }, { on: timer > 0, text: timer ? `${timer}s` : undefined })}
          <Pressable onPress={press} disabled={!ready || busy} accessibilityRole="button" accessibilityLabel={counting ? tr('Stop the timer') : tr('Take the photo')} style={({ pressed }) => [s.shutter, { opacity: !ready ? 0.3 : pressed ? 0.7 : 1 }]}>
            {busy ? <OrbLoader size="small" color="#fff" /> : <View style={[s.shutterIn, counting && s.stop]} />}
          </Pressable>
          {small('user', last ? tr('Show my last photo over the camera') : tr('Show a body over the camera'), () => setGhost((g) => !g), { on: ghost })}
          {small('switch-camera', side === 'back' ? tr('Use the front camera') : tr('Use the back camera'), () => { setCounting(false); setSide((x) => (lastSide = x === 'back' ? 'front' : 'back')); })}
        </View>
      </View>
    </View>
  );
}

/** Its own part, so a second redraws one number and not the camera. */
function Countdown({ from, onEnd }: { from: number; onEnd: () => void }) {
  const [left, setLeft] = useState(from);
  const end = useRef(onEnd);
  end.current = onEnd;
  useEffect(() => {
    const t = setTimeout(() => {
      if (left <= 1) { end.current(); return; }
      haptics.tick();
      setLeft(left - 1);
    }, 1000);
    return () => clearTimeout(t);
  }, [left]);
  return <View style={[StyleSheet.absoluteFill, s.ghost]} pointerEvents="none"><Text style={s.count} allowFontScaling={false}>{left}</Text></View>;
}

const s = StyleSheet.create({
  root: { ...StyleSheet.absoluteFillObject, backgroundColor: '#000' },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: Spacing.lg },
  close: { width: 36, height: 44, alignItems: 'center', justifyContent: 'center' },
  poses: { flexDirection: 'row', gap: 4 },
  pose: { borderRadius: Radius.full, paddingHorizontal: 14, paddingVertical: 8 },
  poseOn: { backgroundColor: '#fff' },
  poseText: { fontSize: FontSize.md, fontWeight: FontWeight.semibold },
  middle: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  frame: { overflow: 'hidden', borderRadius: Radius.xl, backgroundColor: '#151517' },
  ghost: { alignItems: 'center', justifyContent: 'center' },
  none: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: Spacing.md, padding: Spacing.xxl },
  noneText: { color: '#fff', fontSize: FontSize.lg, textAlign: 'center' },
  settings: { borderRadius: Radius.md, paddingHorizontal: Spacing.xl, paddingVertical: 12 },
  settingsText: { fontSize: FontSize.base, fontWeight: FontWeight.semibold },
  count: { color: '#fff', fontSize: 120, fontWeight: FontWeight.bold, textShadowColor: 'rgba(0,0,0,0.5)', textShadowRadius: 12 },
  foot: { alignItems: 'center', gap: Spacing.md, paddingTop: Spacing.md },
  tip: { color: 'rgba(255,255,255,0.8)', fontSize: FontSize.base, textAlign: 'center', paddingHorizontal: Spacing.xl },
  problem: { color: '#ffb4a8' },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-evenly', alignSelf: 'stretch', paddingHorizontal: Spacing.md },
  round: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  roundText: { fontSize: FontSize.base, fontWeight: FontWeight.bold },
  shutter: { width: 76, height: 76, borderRadius: 38, borderWidth: 4, borderColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  shutterIn: { width: 60, height: 60, borderRadius: 30, backgroundColor: '#fff' },
  stop: { width: 28, height: 28, borderRadius: 6 },
});
