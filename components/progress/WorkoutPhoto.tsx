/**
 * The photo of a workout. The finish sheet asks for it (FinishPhotoRow), the
 * share picture shows it, and under that picture the person can keep it as a
 * progress photo (KeepPhotoRow). Nothing is kept without that tap.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { PhotoPane } from '@/components/progress/PhotoPane';
import { ProgressCamera } from '@/components/progress/ProgressCamera';
import { PhotoSheet, type PhotoDetails, type PhotoDraft } from '@/components/progress/PhotoSheet';
import { Icon } from '@/components/ui/Icon';
import { OrbLoader } from '@/components/ui/OrbLoader';
import { FinishRow, finishRow } from '@/components/workout/FinishSheetParts';
import { useToast } from '@/components/ui/Toast';
import { FontSize, FontWeight, Radius, Spacing } from '@/constants/theme';
import { usePhotoTape } from '@/hooks/usePhotoTape';
import { useProgressPhotos } from '@/hooks/useProgressPhotos';
import { useTheme } from '@/hooks/useTheme';
import { track } from '@/lib/analytics';
import { discardShots } from '@/lib/foodPhotoCapture';
import { haptics } from '@/lib/haptics';
import { FULL_FRAME, openPose } from '@/lib/progressPhotos';
import { bookFor, canAddPhoto, canUseCamera, pickProgressPhoto, weighIns, type PickedShot } from '@/lib/progressPhotoStore';
import { useSupabaseClient } from '@/lib/supabase';
import { isShareAvailable } from '@/lib/share/captureAndShare';
import { tr } from '@/lib/i18n';

/** The photo of this workout. The file is ours: it goes with the photo, or with the screen. */
export function useWorkoutPhoto() {
  const [shot, setShot] = useState<PickedShot | null>(null);
  const file = useRef<PickedShot | null>(null);
  useEffect(() => () => { if (file.current) discardShots([file.current]); }, []);
  const show = useCallback((next: PickedShot | null) => {
    const old = file.current;
    file.current = next;
    setShot(next);
    if (old && old !== next) discardShots([old]);
  }, []);
  return [shot, show] as const;
}

/** Ask only where a photo can be added and the share picture can be made. */
export const canAskWorkoutPhoto = (): boolean => canAddPhoto() && isShareAvailable();

interface RowProps { shot: PickedShot | null; onShot: (shot: PickedShot | null) => void }

/** One optional row of the finish sheet. Saving the workout never waits for it. */
export function FinishPhotoRow({ shot, onShot }: RowProps) {
  const { C } = useTheme();
  const toast = useToast();
  const { userId, photos } = useProgressPhotos();
  const [busy, setBusy] = useState(false);
  const [camera, setCamera] = useState(false);
  const closeCamera = useCallback(() => setCamera(false), []);

  const add = (next: PickedShot) => { setCamera(false); onShot(next); track('workout_photo_added', { from: next.from }); };
  const pick = async () => {
    if (busy) return;
    Keyboard.dismiss();
    if (canUseCamera()) { setCamera(true); return; }
    setBusy(true);
    try {
      const next = await pickProgressPhoto();
      if (next) add(next);
    } catch {
      track('progress_photo_failed', { step: 'pick' });
      toast.error(tr("That photo couldn't be opened. Try another one."));
    } finally { setBusy(false); }
  };

  return (
    <>
      <FinishRow label={tr('Photo')}>
        <TouchableOpacity
          onPress={pick}
          disabled={busy}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel={shot ? tr('Change the photo') : tr('Add a photo, optional')}
          style={s.ask}
        >
          {shot && (
            <View style={s.thumb}>
              <PhotoPane photo={{ width: shot.width, height: shot.height, frame: FULL_FRAME, pose: 'front', day: '' }} uri={shot.uri} width={33} />
            </View>
          )}
          <Text style={[finishRow.value, s.askText, { color: shot ? C.foreground : C.textMuted }]}>
            {shot ? tr('Ready to share') : tr('Add one to share')}
          </Text>
          {!shot && (busy ? <OrbLoader size="small" color={C.textMuted} /> : <Icon name="camera" size={18} color={C.textMuted} />)}
        </TouchableOpacity>
        {shot && (
          <TouchableOpacity onPress={() => onShot(null)} hitSlop={14} accessibilityRole="button" accessibilityLabel={tr('Remove the photo')}>
            <Icon name="x" size={18} color={C.textMuted} />
          </TouchableOpacity>
        )}
      </FinishRow>
      <ProgressCamera open={camera} userId={userId} photos={photos} pose={openPose(photos)} onShot={add} onClose={closeCamera} />
    </>
  );
}

/** Under a share picture that shows a photo: keep it as a progress photo, or take it out. */
export function KeepPhotoRow({ shot, onShot }: { shot: PickedShot; onShot: RowProps['onShot'] }) {
  const { C } = useTheme();
  const toast = useToast();
  const supabase = useSupabaseClient();
  const { userId, photos } = useProgressPhotos();
  const [kept, setKept] = useState(false);
  const [draft, setDraft] = useState<PhotoDraft | null>(null);
  const [weights, setWeights] = useState<{ day: string; kg: number }[]>([]);
  const tape = usePhotoTape(userId, draft !== null);
  const [saving, setSaving] = useState(false);

  const keep = () => {
    if (!userId) return;
    haptics.tap();
    weighIns(supabase, userId).then(setWeights, () => {});
    setDraft({ ...shot, pose: openPose(photos) });
  };
  const save = async ({ tape: measures, ...d }: PhotoDetails) => {
    if (!userId || saving) return;
    setSaving(true);
    try {
      await bookFor(userId).add({ ...d, width: shot.width, height: shot.height }, shot.uri);
      track('progress_photo_added', { pose: d.pose, count: photos.length + 1, day_in_file: shot.day !== null, has_weight: d.weightKg !== null, from: 'workout' });
      await tape.save(d.day, measures);
      setKept(true); setDraft(null);
      haptics.success();
    } catch {
      track('progress_photo_failed', { step: 'save' });
      toast.error(tr("The photo wasn't saved. Try again."));
    } finally { setSaving(false); }
  };

  return (
    <>
      <View style={s.row}>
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
        <Pressable onPress={() => onShot(null)} hitSlop={6} accessibilityRole="button" accessibilityLabel={tr('Take the photo out of the picture')} style={[s.out, !userId && s.btn, { borderColor: C.border }]}>
          <Icon name="x" size={16} color={C.textSecondary} />
          {!userId && <Text style={[s.text, { color: C.textSecondary }]} maxFontSizeMultiplier={1.2}>{tr('Take the photo out of the picture')}</Text>}
        </Pressable>
      </View>
      <PhotoSheet draft={draft} weights={weights} tape={tape.days} saving={saving} onClose={() => setDraft(null)} onSave={save} onDelete={() => {}} />
    </>
  );
}

const s = StyleSheet.create({
  ask: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: Spacing.md, minHeight: 50, paddingVertical: 3 },
  askText: { flex: 1 },
  thumb: { borderRadius: 7, overflow: 'hidden' },
  row: { flexDirection: 'row', gap: Spacing.sm, marginBottom: Spacing.md },
  btn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: Spacing.sm, minHeight: 46, borderRadius: Radius.md, borderWidth: 1 },
  out: { width: 46, minHeight: 46, alignItems: 'center', justifyContent: 'center', borderRadius: Radius.md, borderWidth: 1 },
  text: { fontSize: FontSize.md, fontWeight: FontWeight.medium },
});
