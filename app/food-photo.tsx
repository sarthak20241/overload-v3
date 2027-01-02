/**
 * Meal photo, full screen (photo food logging, lib/foodPhoto).
 *
 * Two steps. Camera: frame the plate and take it, with short tips that move
 * accuracy most (from above, the whole plate, something for scale). Review:
 * the photo, an optional second angle, and a note for what the camera cannot
 * see (oil, ghee, how much was eaten). The note is the biggest single lever on
 * accuracy, so the review step asks for it without making it required.
 *
 * A photo already on the phone works too: the gallery button beside the
 * shutter opens the phone's own picker (no permission), and the chosen photo
 * lands on the same review step. It shows only on a binary with the picker.
 *
 * Send leaves the photos for /nutrition (setPendingPhoto) and goes back; the
 * food box runs the parse there, so the wait, the card and corrections are the
 * ones typed food already has.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Image,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { StatusBar } from 'expo-status-bar';
import { GatedCamera, useCameraGate } from '@/components/ui/GatedCamera';
import { Icon } from '@/components/ui/Icon';
import { PAGE_SHEET_RADIUS, PageSheet } from '@/components/ui/PageSheet';
import { router, useLocalSearchParams } from 'expo-router';
import { useCameraDevice, useCameraPermission, usePhotoOutput } from 'react-native-vision-camera';

import { useReturnToDrona } from '@/hooks/useReturnToDrona';
import { useTheme } from '@/hooks/useTheme';
import { Colors, FontSize, FontWeight, Radius, Spacing } from '@/constants/theme';
import { useKeyboardAwareScroll } from '@/hooks/useKeyboardAwareScroll';
import { haptics } from '@/lib/haptics';
import * as Application from 'expo-application';
import { crashStep, getFlagVariant, track } from '@/lib/analytics';
import {
  FOOD_PHOTO_FLAG, PHOTO_MAX_IMAGES, PHOTO_KEPT_NOTICE,
  PHOTO_NOTE_CHIPS, PHOTO_NOTE_MAX, noteHasChip, photoFrameAspect, photoLoggingAllowed,
  setPendingPhoto, toggleNoteChip, type PendingPhotoMeal, type PhotoShot,
} from '@/lib/foodPhoto';
import { canPickPhoto, discardShots, pickPhoto, preparePhoto } from '@/lib/foodPhotoCapture';
import { tr } from '@/lib/i18n';

type Step = 'camera' | 'review';

/** How far the review sheet laps over the photo: its corner radius. */
const SHEET_LAP = PAGE_SHEET_RADIUS;

const isMeal = (v: unknown): v is PendingPhotoMeal => v === 'breakfast' || v === 'lunch' || v === 'dinner' || v === 'snack';

export default function FoodPhotoScreen() {
  const { C } = useTheme();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ meal?: string; day?: string; from?: string; dronaSession?: string }>();
  const fromDrona = params.from === 'drona';
  const skipDronaReturn = useReturnToDrona(params.dronaSession);
  const meal: PendingPhotoMeal = isMeal(params.meal) ? params.meal : 'snack';
  // A link's day that is not a real date ("2026-99-99", "2026-02-31") falls
  // back to today: the parsed date must read back as the same day.
  const day = useMemo(() => {
    const m = typeof params.day === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(params.day) : null;
    if (!m) return new Date();
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12);
    return d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]) ? d : new Date();
  }, [params.day]);

  // The same check as the food box's button (lib/foodPhoto), so a deep link
  // cannot open the camera on a build or account the button is hidden for:
  // an older binary's camera prompt still says nothing is uploaded.
  const [allowed, setAllowed] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    void getFlagVariant(FOOD_PHOTO_FLAG, 'off').then((r) => {
      if (alive) setAllowed(photoLoggingAllowed({ flag: r.variant, os: Platform.OS, version: Application.nativeApplicationVersion, dev: __DEV__ }));
    });
    return () => { alive = false; };
  }, []);

  const { hasPermission, requestPermission } = useCameraPermission();
  // The back camera that includes a LiDAR depth sensor when the phone has one
  // (iPhone Pro), else the plain wide camera. With depth, the photo carries a
  // measured distance, which sizes the food far better than a visual guess.
  // The plain back camera is the fallback, so a phone is never left with no
  // camera because of the depth preference.
  const depthDevice = useCameraDevice('back', { physicalDevices: ['wide-angle', 'lidar-depth'] });
  const plainDevice = useCameraDevice('back');
  const device = depthDevice ?? plainDevice;
  // About 12 MP: plenty for a 1568 px upload, and quick to take.
  const photoOutput = usePhotoOutput({ qualityPrioritization: 'balanced' });
  const gate = useCameraGate();

  const [step, setStep] = useState<Step>('camera');
  const [shots, setShots] = useState<PhotoShot[]>([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [permissionBlocked, setPermissionBlocked] = useState(false);
  // Shots not handed to Nutrition are removed on the way out.
  const sentRef = useRef(false);
  const shotsRef = useRef<PhotoShot[]>([]);
  shotsRef.current = shots;
  // A shot that finishes after the screen has closed is deleted, not added.
  const mountedRef = useRef(true);
  useEffect(() => {
    // Set here too, so a remount that keeps the ref starts open again.
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (!sentRef.current) discardShots(shotsRef.current);
    };
  }, []);

  const askForCamera = useCallback(async () => {
    const granted = await requestPermission();
    if (!granted) setPermissionBlocked(true);
  }, [requestPermission]);
  // Asked once on open, and only when photo logging is allowed here. After a
  // no, only the Settings button can change it.
  useEffect(() => {
    if (allowed === true && !hasPermission && !permissionBlocked) void askForCamera();
  }, [allowed, hasPermission, permissionBlocked, askForCamera]);

  const takePhoto = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    haptics.tap();
    try {
      // The camera of the second angle is a new one: a quick tap waits for it.
      if (!(await gate.whenReady())) throw new Error('camera not running');
      if (!mountedRef.current) return;
      // Depth rides along when this camera can deliver it. If that capture
      // fails for any reason, the photo is taken again without it.
      let withDepth = false;
      try { withDepth = photoOutput.supportsDepthDataDelivery === true; } catch { withDepth = false; }
      crashStep('Camera: taking a photo', { angle: shotsRef.current.length + 1, depth: withDepth });
      const photo = withDepth
        ? await photoOutput.capturePhoto({ flashMode: 'off', enableDepthData: true }, {})
          .catch(() => photoOutput.capturePhoto({ flashMode: 'off' }, {}))
        : await photoOutput.capturePhoto({ flashMode: 'off' }, {});
      const shot = await preparePhoto(photo);
      // The live list (shotsRef), not this render's copy.
      // Closed, or already sent: this shot has no owner, so it goes.
      if (!mountedRef.current || sentRef.current || shotsRef.current.length >= PHOTO_MAX_IMAGES) {
        discardShots([shot]);
        return;
      }
      setShots((prev) => [...prev, shot]);
      setStep('review');
    } catch {
      setProblem(tr('That one did not come through. Try again.'));
    } finally {
      setBusy(false);
    }
  }, [busy, photoOutput, gate]);

  // When a build lacks the gallery picker, pickPhoto uses the system file picker.
  // Both select only the photo the user chooses, even when camera access is off.
  const pickPhotoLabel = useMemo(() => canPickPhoto()
    ? tr('Choose a photo from your gallery') : tr('Choose a photo file'), []);
  const choosePhoto = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const shot = await pickPhoto();
      // Closed without choosing: nothing happened.
      if (!shot) return;
      if (!mountedRef.current || sentRef.current || shotsRef.current.length >= PHOTO_MAX_IMAGES) {
        discardShots([shot]);
        return;
      }
      setShots((prev) => [...prev, shot]);
      setStep('review');
    } catch {
      setProblem(tr('I could not open that photo. Try another one, or take it now.'));
    } finally {
      setBusy(false);
    }
  }, [busy]);

  // By the photo's own file, from the live list (shotsRef): a second tap on
  // the same X finds nothing, and never removes the photo beside it.
  const retake = useCallback((uri: string) => {
    const gone = shotsRef.current.find((s) => s.uri === uri);
    if (!gone) return;
    discardShots([gone]);
    const next = shotsRef.current.filter((s) => s.uri !== gone.uri);
    shotsRef.current = next;
    setShots(next);
    if (next.length === 0) setStep('camera');
  }, []);

  const send = useCallback(() => {
    // Once: a second tap would hand the same photos off again.
    if (!shots.length || sentRef.current) return;
    haptics.tap();
    track('meal_photo_sent', {
      images: shots.length, has_note: note.trim().length > 0, note_chars: note.trim().length,
      // How often a phone really measures the scale (LiDAR).
      with_scale: shots.filter((x) => !!x.scale).length,
      // How many came from the gallery, not the camera.
      picked: shots.filter((x) => !!x.picked).length,
    });
    setPendingPhoto({ images: shots, note, meal, day }, Date.now(), discardShots);
    sentRef.current = true;
    if (fromDrona) {
      skipDronaReturn.current = true;
      router.dismissTo('/(app)/nutrition');
    } else {
      router.back();
    }
  }, [shots, note, meal, day, fromDrona, skipDronaReturn]);

  const close = useCallback(() => router.back(), []);

  // One tap on a quick note writes it into the box; a second tap takes it out.
  const tapChip = useCallback((chip: string) => {
    haptics.tap();
    setNote((prev) => toggleNoteChip(prev, chip));
  }, []);
  // The note sits under a tall photo: bring it above the keyboard on focus.
  // Android does not resize the window for the keyboard (edge-to-edge), so the
  // shared hook makes the room and scrolls. On iOS the screen shrinks by
  // itself, and the note is the last thing on the page.
  const { kbHeight, scrollRef: reviewScroll, scrollFocusedIntoView, scrollProps } = useKeyboardAwareScroll();
  const { width: screenW, height: screenH } = useWindowDimensions();
  const showNote = useCallback(() => {
    if (Platform.OS === 'android') scrollFocusedIntoView();
    else setTimeout(() => reviewScroll.current?.scrollToEnd({ animated: true }), 250);
  }, [scrollFocusedIntoView, reviewScroll]);

  // The camera runs only while the app is in front.
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => setAppActive(st === 'active'));
    return () => sub.remove();
  }, []);

  // ── not here ───────────────────────────────────────────────────────────────

  if (allowed !== true) {
    return (
      <View style={[styles.root, { backgroundColor: '#000' }]}>
        {allowed === null && (
          <View style={styles.centered}>
            <ActivityIndicator color="#fff" />
          </View>
        )}
        {allowed === false && (
          <View style={styles.centered}>
            <Icon name="camera-off" size={28} color="#fff" />
            <Text style={styles.centerLead}>{tr("Meal photos aren't on in this version yet.")}</Text>
            <Text style={styles.centerSub}>{tr("Type what you ate in the food box and I'll log it.")}</Text>
            <Pressable onPress={close} style={({ pressed }) => [[styles.primaryBtn, { backgroundColor: C.accent }], pressed && { opacity: 0.85 }]}>
              <Text style={[styles.primaryLabel, { color: C.primaryFg }]}>{tr('Back')}</Text>
            </Pressable>
          </View>
        )}
      </View>
    );
  }

  // ── camera ─────────────────────────────────────────────────────────────────

  if (step === 'camera') {
    return (
      <View style={[styles.root, { backgroundColor: '#000' }]}>
        <StatusBar style="light" />
        {hasPermission && device ? (
          <GatedCamera gate={gate} style={StyleSheet.absoluteFill} isActive={appActive} device={device} outputs={[photoOutput]} onError={() => setProblem(tr('The camera stopped. Close this and try again.'))} />
        ) : (
          <View style={styles.centered}>
            <Icon name={hasPermission ? 'camera-off' : 'camera'} size={28} color="#fff" />
            <Text style={styles.centerLead}>
              {!hasPermission
                ? tr('I need the camera to see your meal.')
                : tr('Camera unavailable on this device.')}
            </Text>
            <Text style={styles.centerSub}>
              {!hasPermission
                ? permissionBlocked
                  ? tr('Camera access is off for Overload. Open Settings to switch it on, then come back.')
                  : tr('The photo goes to Drona AI to read the food. I keep it to check and improve my reading. Nothing is saved to your gallery.')
                : tr('Choose an existing photo to log your meal.')}
            </Text>
            {!hasPermission && (
              <Pressable
                onPress={permissionBlocked ? () => void Linking.openSettings() : () => void askForCamera()}
                style={({ pressed }) => [[styles.primaryBtn, { backgroundColor: C.accent }], pressed && { opacity: 0.85 }]}
              >
                <Text style={[styles.primaryLabel, { color: C.primaryFg }]}>{permissionBlocked ? tr('Open Settings') : tr('Allow camera')}</Text>
              </Pressable>
            )}
            {/* With no camera, a photo already on the phone still works. */}
            <Pressable onPress={() => void choosePhoto()} disabled={busy} hitSlop={8} accessibilityRole="button">
              <Text style={styles.link}>{pickPhotoLabel}</Text>
            </Pressable>
            {problem && <Text style={styles.problem}>{problem}</Text>}
          </View>
        )}

        {hasPermission && device && (
          <LinearGradient pointerEvents="none" colors={[tr('rgba(0,0,0,0.6)'), tr('rgba(0,0,0,0)')]} style={[styles.photoShade, { height: insets.top + 96 }]} />
        )}
        <View style={[styles.header, { paddingTop: insets.top + Spacing.sm }]}>
          <Pressable onPress={close} hitSlop={12} style={styles.closeBtn} accessibilityRole="button" accessibilityLabel={tr('Close')}>
            <Icon name="x" size={20} color="#fff" />
          </Pressable>
          <Text style={styles.title}>{shots.length ? tr('Second angle') : tr('Snap your meal')}</Text>
          <View style={styles.closeBtn} />
        </View>

        {hasPermission && device && (
          <View style={[styles.cameraFoot, { paddingBottom: insets.bottom + Spacing.xl }]}>
            {/* A soft shade, not a band: the food stays the picture. */}
            <LinearGradient pointerEvents="none" colors={[tr('rgba(0,0,0,0)'), tr('rgba(0,0,0,0.65)'), tr('rgba(0,0,0,0.85)')]} locations={[0, 0.4, 1]} style={StyleSheet.absoluteFill} />
            <View style={styles.tipBox}>
              <Text style={styles.tip}>
                {shots.length ? tr('Now from the side') : tr('From above, whole plate in frame')}
              </Text>
              <Text style={styles.tipSub}>
                {shots.length ? tr('So I can see how deep it is.') : tr('A fork or your hand beside it shows me the size.')}
              </Text>
            </View>
            {problem && <Text style={styles.problem}>{problem}</Text>}
            {/* The gallery sits beside the shutter, as in a phone's own
                camera. The empty box on the right keeps the shutter centred. */}
            <View style={styles.shutterRow}>
              <Pressable
                onPress={() => void choosePhoto()}
                disabled={busy}
                hitSlop={8}
                style={({ pressed }) => [styles.sideBtn, styles.galleryBtn, (pressed || busy) && { opacity: 0.6 }]}
                accessibilityRole="button"
                accessibilityLabel={pickPhotoLabel}
              >
                <Icon name="image" size={20} color="#fff" />
              </Pressable>
              <Pressable
                onPress={() => void takePhoto()}
                disabled={busy}
                style={({ pressed }) => [styles.shutter, (pressed || busy) && { opacity: 0.7 }]}
                accessibilityRole="button"
                accessibilityLabel={tr('Take the photo')}
              >
                {busy ? <ActivityIndicator color="#000" /> : <View style={styles.shutterInner} />}
              </Pressable>
              <View style={styles.sideBtn} />
            </View>
            {shots.length > 0 && (
              <Pressable onPress={() => setStep('review')} disabled={busy} hitSlop={8}>
                <Text style={styles.link}>{tr('Skip the second angle')}</Text>
              </Pressable>
            )}
          </View>
        )}
      </View>
    );
  }

  // ── review ─────────────────────────────────────────────────────────────────

  // One photo keeps its own shape; the cap leaves room for the question, the
  // chips and the button with no scroll.
  const first = shots[0];
  const photoH = Math.min(
    shots.length > 1 || !first ? screenW : Math.round(screenW / photoFrameAspect(first.width, first.height)),
    Math.round(screenH * 0.54),
  );

  return (
    <KeyboardAvoidingView
      style={[styles.root, { backgroundColor: C.background }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <StatusBar style="light" />
      <ScrollView
        ref={reviewScroll}
        {...scrollProps}
        contentContainerStyle={Platform.OS === 'android' && kbHeight > 0 ? { paddingBottom: kbHeight + 120 } : undefined}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        bounces={false}
      >
        {/* The meal is the sky of this page: edge to edge, the sheet laps over
            its foot. Two photos share the width. */}
        <View style={[styles.photos, { height: photoH, backgroundColor: C.card }]}>
          {shots.map((s, i) => (
            <View key={s.uri} style={styles.photo}>
              <Image source={{ uri: s.uri }} style={styles.photoImg} resizeMode="cover" />
              <View style={styles.photoTools}>
                <Pressable
                  onPress={() => retake(s.uri)}
                  hitSlop={8}
                  style={({ pressed }) => [styles.photoPill, pressed && { opacity: 0.7 }]}
                  accessibilityRole="button"
                  accessibilityLabel={shots.length > 1 ? tr('Remove photo {i}', { i: i + 1 }) : tr('Retake the photo')}
                >
                  <Icon name={shots.length > 1 ? 'x' : 'rotate-ccw'} size={14} color="#fff" />
                  <Text style={styles.photoPillText}>{shots.length > 1 ? tr('Remove') : tr('Retake')}</Text>
                </Pressable>
                {shots.length < PHOTO_MAX_IMAGES && (
                  <Pressable
                    onPress={() => setStep('camera')}
                    hitSlop={8}
                    style={({ pressed }) => [styles.photoPill, pressed && { opacity: 0.7 }]}
                    accessibilityRole="button"
                    accessibilityLabel={tr('Add a side angle')}
                  >
                    <Icon name="plus" size={14} color="#fff" />
                    <Text style={styles.photoPillText}>{tr('Side angle')}</Text>
                  </Pressable>
                )}
              </View>
            </View>
          ))}
        </View>

        <PageSheet style={styles.sheet}>
        <Text style={[styles.noteLabel, { color: C.foreground }]}>{tr("Anything I can't see?")}</Text>
        <View style={styles.chips}>
          {PHOTO_NOTE_CHIPS.map((chip) => {
            const on = noteHasChip(note, chip);
            return (
              <Pressable
                key={chip}
                onPress={() => tapChip(chip)}
                style={({ pressed }) => [
                  styles.chip,
                  { backgroundColor: on ? C.primary : C.card },
                  pressed && { opacity: 0.7 },
                ]}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                accessibilityLabel={chip}
              >
                <Text style={[styles.chipText, { color: on ? C.primaryFg : C.foreground }]}>{chip}</Text>
              </Pressable>
            );
          })}
        </View>
        <TextInput
          style={[styles.noteInput, { color: C.foreground, backgroundColor: C.card }]}
          value={note}
          onChangeText={setNote}
          onFocus={showNote}
          placeholder={tr("Or tell me: a weight, a count, what's inside")}
          placeholderTextColor={C.textDim}
          multiline
          maxLength={PHOTO_NOTE_MAX}
        />
        </PageSheet>
      </ScrollView>

      {/* Keeps the clock and the close button readable on a bright photo. Fixed:
          the page scrolls under it when the keyboard is up. */}
      <LinearGradient
        pointerEvents="none"
        colors={[tr('rgba(0,0,0,0.5)'), tr('rgba(0,0,0,0)')]}
        style={[styles.photoShade, { height: insets.top + 72 }]}
      />
      <View style={[styles.header, { paddingTop: insets.top + Spacing.sm }]} pointerEvents="box-none">
        <Pressable onPress={close} hitSlop={12} style={styles.closeOnPhoto} accessibilityRole="button" accessibilityLabel={tr('Close')}>
          <Icon name="x" size={18} color="#fff" />
        </Pressable>
      </View>

      <View style={[styles.reviewFoot, { paddingBottom: insets.bottom + Spacing.lg }]}>
        {/* Must stay while the server keeps photos: PHOTO_KEPT_CAPABILITY says it is here. */}
        <Text style={[styles.keptNote, { color: C.mutedFg }]}>{PHOTO_KEPT_NOTICE}</Text>
        <Pressable
          onPress={send}
          style={({ pressed }) => [styles.primaryBtn, styles.sendBtn, { backgroundColor: C.accent }, pressed && { opacity: 0.85 }]}
          accessibilityRole="button"
          accessibilityLabel={tr('Send to Drona AI')}
        >
          <Text style={[styles.primaryLabel, styles.sendLabel, { color: C.primaryFg }]}>{tr('Send to Drona AI')}</Text>
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.lg,
    zIndex: 2,
  },
  closeBtn: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  title: { color: '#fff', fontSize: FontSize.lg, fontWeight: FontWeight.semibold },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: Spacing.md, paddingHorizontal: Spacing.xl },
  centerLead: { color: '#fff', fontSize: FontSize.lg, fontWeight: FontWeight.semibold, textAlign: 'center' },
  keptNote: { fontSize: FontSize.sm, textAlign: 'center', marginBottom: Spacing.sm },
  centerSub: { color: 'rgba(255,255,255,0.75)', fontSize: FontSize.base, textAlign: 'center', lineHeight: 20 },
  cameraFoot: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    gap: Spacing.md,
    paddingHorizontal: Spacing.xl,
    paddingTop: 64,
  },
  tipBox: { alignItems: 'center', gap: 4, marginBottom: Spacing.sm },
  tip: { color: '#fff', fontSize: FontSize.lg, fontWeight: FontWeight.semibold, textAlign: 'center' },
  tipSub: { color: 'rgba(255,255,255,0.75)', fontSize: FontSize.base, textAlign: 'center', lineHeight: 20 },
  problem: { color: '#ffb4a8', fontSize: FontSize.sm, textAlign: 'center' },
  shutter: {
    width: 72,
    height: 72,
    borderRadius: 36,
    borderWidth: 4,
    borderColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutterInner: { width: 56, height: 56, borderRadius: 28, backgroundColor: '#fff' },
  shutterRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: Spacing.xl },
  sideBtn: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  galleryBtn: { backgroundColor: 'rgba(255,255,255,0.18)' },
  link: { color: '#fff', fontSize: FontSize.sm, textDecorationLine: 'underline' },
  photos: { flexDirection: 'row', gap: 2 },
  photo: { flex: 1, overflow: 'hidden' },
  photoImg: { width: '100%', height: '100%' },
  photoShade: { position: 'absolute', top: 0, left: 0, right: 0 },
  closeOnPhoto: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  // On the photo itself, above the part of it the sheet covers.
  photoTools: {
    position: 'absolute',
    left: Spacing.lg,
    right: Spacing.lg,
    bottom: SHEET_LAP + Spacing.lg,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  photoPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 36,
    paddingHorizontal: 14,
    borderRadius: Radius.full,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  photoPillText: { color: '#fff', fontSize: FontSize.md, fontWeight: FontWeight.semibold },
  sheet: { marginTop: -SHEET_LAP, paddingTop: Spacing.xl, paddingHorizontal: Spacing.xl, paddingBottom: Spacing.lg, gap: Spacing.lg },
  noteLabel: { fontSize: FontSize.xl, fontWeight: FontWeight.semibold, letterSpacing: -0.2 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  chip: { height: 38, paddingHorizontal: 16, borderRadius: Radius.full, justifyContent: 'center' },
  chipText: { fontSize: FontSize.md, fontWeight: FontWeight.medium },
  noteInput: {
    minHeight: 48,
    borderRadius: Radius.lg,
    paddingHorizontal: Spacing.lg,
    paddingTop: 14,
    paddingBottom: 14,
    fontSize: FontSize.base,
    textAlignVertical: 'top',
  },
  reviewFoot: { paddingHorizontal: Spacing.xl, paddingTop: Spacing.sm },
  sendBtn: { borderRadius: Radius.full, paddingVertical: 16 },
  sendLabel: { fontSize: FontSize.lg },
  primaryBtn: {
    backgroundColor: Colors.primary,
    borderRadius: Radius.lg,
    paddingVertical: Spacing.md,
    paddingHorizontal: Spacing.xl,
    alignItems: 'center',
    alignSelf: 'stretch',
  },
  primaryLabel: { color: Colors.primaryFg, fontSize: FontSize.base, fontWeight: FontWeight.semibold },
});
