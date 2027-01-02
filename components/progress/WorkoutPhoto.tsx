/**
 * The photo after a workout: it goes into the share picture, and the person can
 * keep it as a progress photo. Nothing is kept without that tap.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ProgressCamera } from '@/components/progress/ProgressCamera';
import { PhotoSheet, type PhotoDetails, type PhotoDraft } from '@/components/progress/PhotoSheet';
import { Icon } from '@/components/ui/Icon';
import { OrbLoader } from '@/components/ui/OrbLoader';
import { useToast } from '@/components/ui/Toast';
import { FontSize, FontWeight, Radius, Spacing } from '@/constants/theme';
import { usePhotoTape } from '@/hooks/usePhotoTape';
import { useProgressPhotos } from '@/hooks/useProgressPhotos';
import { useTheme } from '@/hooks/useTheme';
import { track } from '@/lib/analytics';
import { discardShots } from '@/lib/foodPhotoCapture';
import { haptics } from '@/lib/haptics';
import { openPose } from '@/lib/progressPhotos';
import { bookFor, canAddPhoto, canUseCamera, pickProgressPhoto, weighIns, type PickedShot } from '@/lib/progressPhotoStore';
import { useSupabaseClient } from '@/lib/supabase';
import { tr } from '@/lib/i18n';

/** The row under the share picture. `onShot`: the photo the picture shows, null = none. */
export function WorkoutPhotoRow({ onShot }: { onShot: (shot: PickedShot | null) => void }) {
  const { C } = useTheme();
  const toast = useToast();
  const supabase = useSupabaseClient();
  const { userId, photos } = useProgressPhotos();
  const [shot, setShot] = useState<PickedShot | null>(null);
  const [kept, setKept] = useState(false);
  const [draft, setDraft] = useState<PhotoDraft | null>(null);
  const [weights, setWeights] = useState<{ day: string; kg: number }[]>([]);
  const tape = usePhotoTape(userId, draft !== null);
  const [busy, setBusy] = useState<'pick' | 'save' | null>(null);
  const [camera, setCamera] = useState(false);
  const closeCamera = useCallback(() => setCamera(false), []);
  // The share picture reads this file, so it goes only with the row or the photo.
  const file = useRef<PickedShot | null>(null);
  useEffect(() => () => { if (file.current) discardShots([file.current]); }, []);

  const show = (next: PickedShot | null) => {
    const old = file.current;
    file.current = next;
    setShot(next); setKept(false); onShot(next);
    if (old) discardShots([old]);
  };
  const fromCamera = (next: PickedShot) => { setCamera(false); show(next); track('workout_photo_added', { from: next.from }); };
  const pick = async () => {
    if (busy) return;
    if (canUseCamera()) { setCamera(true); return; }
    setBusy('pick');
    try {
      const next = await pickProgressPhoto();
      if (next) fromCamera(next);
    } catch {
      track('progress_photo_failed', { step: 'pick' });
      toast.error(tr("That photo couldn't be opened. Try another one."));
    } finally { setBusy(null); }
  };
  const keep = () => {
    if (!shot || !userId) return;
    haptics.tap();
    weighIns(supabase, userId).then(setWeights, () => {});
    setDraft({ ...shot, pose: openPose(photos) });
  };
  const save = async ({ tape: measures, ...d }: PhotoDetails) => {
    if (!shot || !userId || busy) return;
    setBusy('save');
    try {
      await bookFor(userId).add({ ...d, width: shot.width, height: shot.height }, shot.uri);
      track('progress_photo_added', { pose: d.pose, count: photos.length + 1, day_in_file: shot.day !== null, has_weight: d.weightKg !== null, from: 'workout' });
      await tape.save(d.day, measures);
      setKept(true); setDraft(null);
      haptics.success();
    } catch {
      track('progress_photo_failed', { step: 'save' });
      toast.error(tr("The photo wasn't saved. Try again."));
    } finally { setBusy(null); }
  };

  if (!canAddPhoto()) return null;
  return (
    <>
      <View style={s.row}>
        {!shot ? (
          <Pressable onPress={pick} disabled={!!busy} accessibilityRole="button" style={[s.btn, { borderColor: C.border }]}>
            {busy ? <OrbLoader size="small" color={C.textMuted} /> : <Icon name="camera" size={16} color={C.foreground} />}
            <Text style={[s.text, { color: C.foreground }]} maxFontSizeMultiplier={1.2}>{tr('Add your photo')}</Text>
          </Pressable>
        ) : (
          <>
            {userId && (
              <Pressable
                onPress={keep}
                disabled={kept}
                accessibilityRole="button"
                accessibilityState={{ disabled: kept }}
                style={[s.btn, { borderColor: kept ? 'transparent' : C.border }]}
              >
                <Icon name={kept ? 'check' : 'plus'} size={16} color={C.foreground} />
                <Text style={[s.text, { color: C.foreground }]} maxFontSizeMultiplier={1.2}>{kept ? tr('Progress photo saved') : tr('Save as progress photo')}</Text>
              </Pressable>
            )}
            <Pressable onPress={() => show(null)} hitSlop={6} accessibilityRole="button" accessibilityLabel={tr('Take the photo out of the picture')} style={[s.out, !userId && s.btn, { borderColor: C.border }]}>
              <Icon name="x" size={16} color={C.textSecondary} />
            </Pressable>
          </>
        )}
      </View>
      <ProgressCamera open={camera} userId={userId} photos={photos} pose={openPose(photos)} onShot={fromCamera} onClose={closeCamera} />
      <PhotoSheet draft={draft} weights={weights} tape={tape.days} saving={busy === 'save'} onClose={() => setDraft(null)} onSave={save} onDelete={() => {}} />
    </>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', gap: Spacing.sm, marginBottom: Spacing.md },
  btn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: Spacing.sm, minHeight: 46, borderRadius: Radius.md, borderWidth: 1 },
  out: { width: 46, minHeight: 46, alignItems: 'center', justifyContent: 'center', borderRadius: Radius.md, borderWidth: 1 },
  text: { fontSize: FontSize.md, fontWeight: FontWeight.medium },
});
