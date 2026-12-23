/**
 * Progress photos (lib/progressPhotos): two photos of the same pose next to
 * each other or one over the other, each with its day and weight.
 *
 * The photos are on this phone. The cloud copy is offered only behind the
 * progress-photos-cloud flag, and made only after a yes.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, FlatList, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Chip } from '@/components/progress/Chip';
import { CloudSheet } from '@/components/progress/CloudSheet';
import { CompareSlider } from '@/components/progress/CompareSlider';
import { PhotoPane, type Cover } from '@/components/progress/PhotoPane';
import { ProgressCamera } from '@/components/progress/ProgressCamera';
import { Viewfinder } from '@/components/progress/Viewfinder';
import { PhotoSheet, type PhotoDetails, type PhotoDraft } from '@/components/progress/PhotoSheet';
import { ProgressShareCard } from '@/components/progress/ProgressShareCard';
import { ShareSheet } from '@/components/share/ShareSheet';
import { HeroWash } from '@/components/ui/HeroWash';
import { Icon } from '@/components/ui/Icon';
import { OrbLoader } from '@/components/ui/OrbLoader';
import { PageSheet } from '@/components/ui/PageSheet';
import { PressableScale } from '@/components/ui/PressableScale';
import { Toggle } from '@/components/ui/Toggle';
import { useToast } from '@/components/ui/Toast';
import { FontSize, FontWeight, Radius, Spacing } from '@/constants/theme';
import { useUnits } from '@/hooks/useBasicInfo';
import { useProgressCloud, useProgressPhotos } from '@/hooks/useProgressPhotos';
import { useTheme } from '@/hooks/useTheme';
import { track } from '@/lib/analytics';
import { discardShots } from '@/lib/foodPhotoCapture';
import { haptics } from '@/lib/haptics';
import { PRIVATE_LINE } from '@/lib/progressAsk';
import {
  askForCloud, dayText, gapText, keepPair, ofPose, openPose, POSE_LABEL, POSES,
  type Frame, type Pose, type ProgressPhoto,
} from '@/lib/progressPhotos';
import { bookFor, canAddPhoto, canUseCamera, photoUri, pickProgressPhoto, weighIns, type PickedShot } from '@/lib/progressPhotoStore';
import { isShareAvailable } from '@/lib/share/captureAndShare';
import { useSupabaseClient } from '@/lib/supabase';
import { weightText } from '@/lib/unitPrefs';

const FACE: Cover = { x: 0.5, y: 0.13 };
type Pair = [string | null, string | null];

export default function ProgressPhotosScreen() {
  const { C } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width: win } = useWindowDimensions();
  const toast = useToast();
  const supabase = useSupabaseClient();
  const unit = useUnits().body;
  const { userId, photos, ready, failed } = useProgressPhotos();
  const cloud = useProgressCloud(userId, photos);

  const [chosenPose, setPose] = useState<Pose | null>(null);
  const [chosen, setChosen] = useState<Pair>([null, null]);
  const [slot, setSlot] = useState<0 | 1>(1);
  const [mode, setMode] = useState<'side' | 'slider'>('side');
  const [lineUp, setLineUp] = useState(false);
  const [covers, setCovers] = useState<Record<string, Cover> | null>(null);
  const [draft, setDraft] = useState<PhotoDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [picking, setPicking] = useState(false);
  // The camera is open, for this pose. It stays under the details sheet, so
  // closing the sheet is "take it again".
  const [camera, setCamera] = useState<Pose | null>(null);
  const [weights, setWeights] = useState<{ day: string; kg: number }[]>([]);
  const [askCloud, setAskCloud] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [showWeight, setShowWeight] = useState(false);

  // Opened by "Add a photo" elsewhere: the camera comes up by itself, once.
  const { add: asked } = useLocalSearchParams<{ add?: string }>();
  useEffect(() => { track('progress_photos_opened', { from: asked ?? null }); }, [asked]);
  useEffect(() => {
    if (!userId) return;
    let live = true;
    // No weigh-ins (or no internet): the box is empty and can be typed in.
    weighIns(supabase, userId).then((w) => { if (live) setWeights(w); }, () => {});
    return () => { live = false; };
  }, [supabase, userId]);

  const pose = chosenPose ?? openPose(photos);
  const list = useMemo(() => ofPose(photos, pose), [photos, pose]);
  const pair = useMemo(() => keepPair(photos, pose, chosen), [photos, pose, chosen]);
  const two = pair.map((id) => list.find((p) => p.id === id) ?? null) as [ProgressPhoto | null, ProgressPhoto | null];
  const [before, after] = two;
  const ready2 = !!before && !!after;
  const view = ready2 && !lineUp ? mode : 'side';

  const inner = win - Spacing.xl * 2;
  const half = (inner - Spacing.sm) / 2;
  const uri = (p: ProgressPhoto) => photoUri(userId ?? '', p.id);

  const add = async (p: Pose) => {
    if (picking || !userId) return;
    if (!canAddPhoto()) { toast.error('Update the app to add photos.'); return; }
    if (canUseCamera()) { setCamera(p); return; }
    setPicking(true);
    try {
      const shot = await pickProgressPhoto();
      if (shot) setDraft({ ...shot, pose: p });
    } catch {
      track('progress_photo_failed', { step: 'pick' });
      toast.error("That photo couldn't be opened. Try another one.");
    } finally {
      setPicking(false);
    }
  };

  const addRef = useRef(add);
  addRef.current = add;
  const opened = useRef(false);
  const canOpen = !!asked && !!userId && ready && !failed;
  useEffect(() => {
    if (!canOpen || opened.current) return;
    // The gallery only after the screen has slid in: iOS drops a picker opened during the slide.
    const t = setTimeout(() => { opened.current = true; void addRef.current(openPose(photos)); }, canUseCamera() ? 0 : 600);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the photos at that moment are enough
  }, [canOpen]);

  const closeCamera = useCallback(() => setCamera(null), []);
  const fromCamera = (shot: PickedShot, p: Pose) => setDraft({ ...shot, pose: p });
  const edit = (p: ProgressPhoto) => setDraft({ uri: uri(p), width: p.width, height: p.height, day: p.day, pose: p.pose, editing: p });

  const closeDraft = useCallback(() => {
    if (draft && !draft.editing) discardShots([draft]);
    setDraft(null);
  }, [draft]);

  const save = async (d: PhotoDetails) => {
    if (!draft || !userId || saving) return;
    setSaving(true);
    try {
      const book = bookFor(userId);
      if (draft.editing) {
        await book.update(draft.editing.id, d);
      } else {
        const made = await book.add({ ...d, width: draft.width, height: draft.height }, draft.uri);
        discardShots([draft]);
        track('progress_photo_added', { pose: d.pose, count: photos.length + 1, day_in_file: draft.day !== null, has_weight: d.weightKg !== null, from: draft.from ?? null });
        // Shown at once, next to the photo already there.
        const others = ofPose(photos, d.pose);
        if (others.length) setChosen([others[0].id, made.id]);
        void maybeAsk(photos.length + 1);
      }
      setPose(d.pose);
      setDraft(null);
      setCamera(null);
      haptics.success();
    } catch {
      track('progress_photo_failed', { step: 'save' });
      toast.error("The photo wasn't saved. Try again.");
    } finally {
      setSaving(false);
    }
  };

  const remove = () => {
    const p = draft?.editing;
    if (!p || !userId) return;
    Alert.alert('Delete this photo?', cloud.on ? 'It goes from this phone, your other devices and the cloud.' : 'It goes from Overload. A copy in your gallery stays.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete', style: 'destructive',
        onPress: () => {
          setDraft(null);
          bookFor(userId).remove(p.id).then(() => track('progress_photo_deleted'), () => toast.error("The photo wasn't deleted. Try again."));
        },
      },
    ]);
  };

  // ── The cloud ──
  const maybeAsk = async (count: number) => {
    if (!userId || !cloud.known) return;
    const answer = await bookFor(userId).answer();
    if (askForCloud({ available: cloud.offered, on: cloud.on, answer, count })) {
      track('progress_cloud_asked', { time: answer.asked + 1 });
      setAskCloud(true);
    }
  };
  const answerCloud = useCallback(async (said: 'phone' | null) => {
    setAskCloud(false);
    if (!userId) return;
    const book = bookFor(userId);
    const a = await book.answer();
    await book.setAnswer({ said: said ?? a.said, asked: a.asked + 1 });
    if (said) track('progress_cloud_changed', { on: false, from: 'question' });
  }, [userId]);
  const closeCloud = useCallback(() => { void answerCloud(null); }, [answerCloud]);
  const cloudOn = async () => {
    const ok = await cloud.turnOn();
    setAskCloud(false);
    if (ok) { track('progress_cloud_changed', { on: true }); toast.success('Your photos are backed up.'); }
    else toast.error("The backup didn't start. Try again.");
  };
  const cloudOff = () => Alert.alert('Turn off the backup?', 'Your photos stay on this phone. We delete the cloud copies.', [
    { text: 'Cancel', style: 'cancel' },
    {
      text: 'Turn off', style: 'destructive',
      onPress: async () => {
        if (await cloud.turnOff()) { track('progress_cloud_changed', { on: false, from: 'switch' }); toast.success('The backup is off.'); }
        else toast.error("The backup isn't fully off yet. Check your internet and try again.");
      },
    },
  ]);

  // ── Compare ──
  const compared = useRef('');
  useEffect(() => {
    const key = `${pair[0]}${pair[1]}${mode}`;
    if (!ready2 || compared.current === key) return;
    compared.current = key;
    track('progress_compared', { mode });
  }, [pair, mode, ready2]);

  const show = (p: ProgressPhoto) => {
    haptics.selection();
    if (p.id === pair[0]) { setSlot(0); return; }
    if (p.id === pair[1]) { setSlot(1); return; }
    const next: Pair = slot === 0 ? [p.id, pair[1]] : [pair[0], p.id];
    const sorted = keepPair(photos, pose, next);
    setChosen(sorted);
    setSlot(sorted[0] === p.id ? 0 : 1);
  };
  const setFrame = (id: string) => (frame: Frame) => {
    if (userId) bookFor(userId).update(id, { frame }).catch(() => toast.error("That change wasn't saved."));
  };
  const coverFaces = () => {
    if (covers) { setCovers(null); return; }
    setCovers(Object.fromEntries(photos.map((p) => [p.id, FACE])));
    if (mode === 'slider') setMode('side'); // the covers are moved in this view
  };
  const coverOf = (id: string) => (covers ? covers[id] ?? FACE : null);

  const kgChange = before?.weightKg != null && after?.weightKg != null
    ? `${weightText(before.weightKg, unit, ' ')} to ${weightText(after.weightKg, unit, ' ')}` : null;

  const label = (p: ProgressPhoto | null, i: 0 | 1) => p && (
    <View style={[s.label, { width: half, backgroundColor: C.card, borderColor: slot === i && list.length > 2 ? C.primary : C.borderSubtle }]}>
      <Pressable
        onPress={() => { haptics.selection(); setSlot(i); }}
        style={s.labelText}
        accessibilityRole="button"
        accessibilityLabel={`${i === 0 ? 'Before' : 'After'}: ${dayText(p.day)}. Tap, then pick another photo below.`}
      >
        <Text style={[s.day, { color: C.foreground }]} maxFontSizeMultiplier={1.2}>{dayText(p.day)}</Text>
        <Text style={[s.kg, { color: C.textMuted }]} maxFontSizeMultiplier={1.2}>{p.weightKg !== null ? weightText(p.weightKg, unit, ' ') : 'No weight'}</Text>
      </Pressable>
      <Pressable onPress={() => edit(p)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Change day, weight or pose">
        <Icon name="more-horizontal" size={18} color={C.textMuted} />
      </Pressable>
    </View>
  );

  const pane = (p: ProgressPhoto | null) => p ? (
    <View style={s.pane}>
      <PhotoPane
        photo={p} uri={uri(p)} width={half} lineUp={lineUp} onFrame={setFrame(p.id)}
        cover={coverOf(p.id)} onCover={(c) => setCovers((m) => ({ ...m, [p.id]: c }))}
      />
    </View>
  ) : (
    <Pressable onPress={() => add(pose)} accessibilityRole="button" style={[s.pane, s.empty, { width: half, height: (half * 4) / 3, borderColor: C.border }]}>
      <Icon name="plus" size={24} color={C.textSecondary} />
      <Text style={[s.emptyText, { color: C.textSecondary }]}>Next one in a few weeks, or an old photo now</Text>
    </Pressable>
  );

  return (
    <View style={[s.root, { backgroundColor: C.background }]}>
      <HeroWash />
      <ScrollView scrollEnabled={!lineUp} contentContainerStyle={{ paddingTop: insets.top + Spacing.sm, flexGrow: 1 }} showsVerticalScrollIndicator={false}>
        <View style={s.top}>
          <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace('/(app)/analytics'))} hitSlop={10} accessibilityRole="button" accessibilityLabel="Back" style={[s.round, { backgroundColor: C.card }]}>
            <Icon name="chevron-left" size={20} color={C.foreground} />
          </Pressable>
          <Text style={[s.title, { color: C.foreground }]} numberOfLines={1} maxFontSizeMultiplier={1.2}>Progress photos</Text>
          {photos.length > 0 ? (
            <Pressable onPress={() => add(pose)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Add a photo" style={[s.round, { backgroundColor: C.accent }]}>
              {picking ? <OrbLoader size="small" color={C.primaryFg} /> : <Icon name="plus" size={20} color={C.primaryFg} />}
            </Pressable>
          ) : <View style={s.round} />}
        </View>

        <View style={s.hero}>
          {failed && <Text style={[s.intro, { color: C.dangerText }]}>Your photos couldn't be read. Close the app and open it again.</Text>}
          {!ready ? <View style={s.wait}><OrbLoader size="small" color={C.textMuted} /></View>
            : photos.length === 0 ? (
              !failed && (
                <>
                  <View style={s.row}>
                    {['Today', 'In a few weeks'].map((t) => (
                      <View key={t} style={s.soon}>
                        <Viewfinder width={half} background={C.card} line={C.textMuted} figure={C.handle} />
                        <Text style={[s.emptyText, { color: C.textSecondary }]}>{t}</Text>
                      </View>
                    ))}
                  </View>
                  <Text style={[s.intro, { color: C.textSecondary }]}>
                    {PRIVATE_LINE}
                  </Text>
                  <PressableScale onPress={() => add('front')} disabled={picking || !userId} accessibilityRole="button" style={[s.main, { backgroundColor: C.accent, opacity: picking ? 0.5 : 1 }]}>
                    <Icon name="camera" size={20} color={C.primaryFg} />
                    <Text style={[s.mainText, { color: C.primaryFg }]}>Take your first photo</Text>
                  </PressableScale>
                </>
              )
            ) : (
              <>
                <View style={s.poses}>
                  {POSES.map((p) => <Chip key={p} label={POSE_LABEL[p]} on={p === pose} onPress={() => { setPose(p); setLineUp(false); }} />)}
                </View>
                {list.length === 0 ? (
                  <Pressable onPress={() => add(pose)} accessibilityRole="button" style={[s.empty, s.pane, s.noPose, { borderColor: C.border }]}>
                    <Icon name="plus" size={24} color={C.textSecondary} />
                    <Text style={[s.emptyText, { color: C.textSecondary }]}>Add a {POSE_LABEL[pose].toLowerCase()} photo</Text>
                  </Pressable>
                ) : (
                  <>
                    {view === 'slider' && before && after
                      ? <View style={s.pane}><CompareSlider before={{ photo: before, uri: uri(before) }} after={{ photo: after, uri: uri(after) }} width={inner} covers={covers} /></View>
                      : <View style={s.row}>{pane(before)}{pane(after)}</View>}
                    <View style={s.row}>{label(before, 0)}{label(after, 1)}</View>
                    {lineUp && <Text style={[s.intro, { color: C.textSecondary }]}>Zoom with two fingers and move with one, until both bodies are the same size.</Text>}
                  </>
                )}
              </>
            )}
        </View>

        <PageSheet style={[s.sheet, { paddingBottom: insets.bottom + Spacing.xxl }]}>
          {ready2 && (
            <>
              <Text style={[s.gap, { color: C.foreground }]}>{gapText(before.day, after.day)}</Text>
              {kgChange && <Text style={[s.change, { color: C.textSecondary }]}>{kgChange}</Text>}
              <View style={s.tools}>
                <Chip icon="chevrons-left-right" label="Slider" on={view === 'slider'} onPress={() => { setLineUp(false); setMode(view === 'slider' ? 'side' : 'slider'); }} />
                <Chip icon="move" label={lineUp ? 'Done' : 'Line up'} on={lineUp} onPress={() => setLineUp((v) => !v)} />
                <Chip icon="eye-off" label="Cover faces" on={!!covers} onPress={coverFaces} />
                {isShareAvailable() && <Chip icon="share" label="Share" on={false} onPress={() => { setLineUp(false); setSharing(true); }} />}
              </View>
              {covers && <Text style={[s.hint, { color: C.textMuted }]}>Drag each cover over the face. The share picture has them too.</Text>}
            </>
          )}

          {list.length > 2 && (
            <>
              <Text style={[s.section, { color: C.textMuted }]}>All {POSE_LABEL[pose].toLowerCase()} photos</Text>
              <FlatList
                horizontal
                data={list}
                keyExtractor={(p) => p.id}
                showsHorizontalScrollIndicator={false}
                style={s.strip}
                contentContainerStyle={s.stripIn}
                initialNumToRender={6}
                windowSize={3}
                renderItem={({ item: p }) => {
                  const on = p.id === pair[0] || p.id === pair[1];
                  return (
                    <Pressable onPress={() => show(p)} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={`Show ${dayText(p.day)}`}>
                      <View style={[s.thumb, { borderColor: on ? C.primary : 'transparent' }]}><PhotoPane photo={p} uri={uri(p)} width={72} cover={coverOf(p.id)} /></View>
                      <Text style={[s.thumbDay, { color: on ? C.foreground : C.textMuted }]} maxFontSizeMultiplier={1.1} numberOfLines={1}>{dayText(p.day).replace(/ (\d\d)(\d\d)$/, " '$2")}</Text>
                    </Pressable>
                  );
                }}
              />
            </>
          )}

          <View style={[s.safe, { backgroundColor: C.card, borderColor: C.borderSubtle }]}>
            <Icon name={cloud.on ? 'cloud' : 'lock'} size={16} color={C.textSecondary} />
            <View style={{ flex: 1 }}>
              <Text style={[s.safeTitle, { color: C.foreground }]}>{cloud.on ? 'Private cloud backup' : 'Saved on this phone'}</Text>
              <Text style={[s.safeText, { color: C.textMuted }]}>
                {cloud.on
                  ? cloud.failed > 0 ? 'Some photos are not backed up yet. We will try again.' : 'Your photos are on this phone and in your account.'
                  : 'To keep them private, your photos are not on our servers and no AI sees them. If you delete the app, they go too.'}
              </Text>
            </View>
            {cloud.offered && cloud.known && (cloud.busy
              ? <OrbLoader size="small" color={C.textMuted} />
              : <Toggle value={cloud.on} onChange={(v) => (v ? setAskCloud(true) : cloudOff())} label="Private cloud backup" />)}
          </View>
        </PageSheet>
      </ScrollView>

      {/* Before the sheet, so the sheet opens over it. */}
      <ProgressCamera open={camera !== null} userId={userId} photos={photos} pose={camera ?? 'front'} paused={!!draft} onShot={fromCamera} onClose={closeCamera} />
      <PhotoSheet draft={draft} weights={weights} saving={saving} onClose={closeDraft} onSave={save} onDelete={remove} />
      <CloudSheet visible={askCloud} busy={cloud.busy} onYes={cloudOn} onPhone={() => { void answerCloud('phone'); }} onClose={closeCloud} />
      {before && after && (
        <ShareSheet
          source="progress_photos"
          visible={sharing}
          onClose={() => setSharing(false)}
          card={<ProgressShareCard before={{ photo: before, uri: uri(before) }} after={{ photo: after, uri: uri(after) }} covers={covers} showWeight={showWeight} unit={unit} />}
          options={kgChange ? (
            <View style={s.option}>
              <Text style={[s.safeTitle, { color: C.foreground, flex: 1 }]}>Show my weight</Text>
              <Toggle value={showWeight} onChange={setShowWeight} label="Show my weight in the picture" />
            </View>
          ) : undefined}
        />
      )}
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1 },
  top: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, paddingHorizontal: Spacing.xl },
  round: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, textAlign: 'center', fontSize: FontSize.xl, fontWeight: FontWeight.semibold },
  hero: { padding: Spacing.xl, gap: Spacing.md },
  wait: { height: 260, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', gap: Spacing.sm },
  poses: { flexDirection: 'row', justifyContent: 'center', gap: Spacing.sm },
  pane: { borderRadius: Radius.lg, overflow: 'hidden' },
  empty: { borderWidth: 1.5, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center', gap: Spacing.sm, padding: Spacing.md },
  noPose: { height: 220 },
  emptyText: { fontSize: FontSize.md, lineHeight: 18, textAlign: 'center' },
  intro: { fontSize: FontSize.base, lineHeight: 20, textAlign: 'center' },
  soon: { gap: Spacing.sm },
  main: { flexDirection: 'row', justifyContent: 'center', gap: Spacing.sm, borderRadius: Radius.md, alignItems: 'center', paddingVertical: 15 },
  mainText: { fontSize: FontSize.lg, fontWeight: FontWeight.semibold },
  label: { flexDirection: 'row', alignItems: 'center', borderRadius: Radius.md, borderWidth: 1.5, paddingRight: Spacing.md },
  labelText: { flex: 1, paddingVertical: 9, paddingLeft: Spacing.md },
  day: { fontSize: FontSize.base, fontWeight: FontWeight.semibold },
  kg: { fontSize: FontSize.sm, marginTop: 2 },
  sheet: { flexGrow: 1, paddingHorizontal: Spacing.xl },
  gap: { fontSize: FontSize.xxxl, fontWeight: FontWeight.semibold, textAlign: 'center' },
  change: { fontSize: FontSize.lg, textAlign: 'center', marginTop: 2 },
  tools: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: Spacing.sm, marginTop: Spacing.lg },
  hint: { fontSize: FontSize.sm, textAlign: 'center', marginTop: Spacing.sm },
  section: { fontSize: FontSize.sm, marginTop: Spacing.xl, marginBottom: Spacing.sm },
  strip: { marginHorizontal: -Spacing.xl },
  stripIn: { paddingHorizontal: Spacing.xl, gap: Spacing.sm },
  thumb: { borderRadius: Radius.md, borderWidth: 2, overflow: 'hidden' },
  thumbDay: { width: 76, fontSize: 11, textAlign: 'center', marginTop: 4 },
  safe: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, borderRadius: Radius.lg, borderWidth: 1, padding: Spacing.lg, marginTop: Spacing.xl },
  safeTitle: { fontSize: FontSize.base, fontWeight: FontWeight.medium },
  safeText: { fontSize: FontSize.sm, lineHeight: 17, marginTop: 2 },
  option: { flexDirection: 'row', alignItems: 'center', marginBottom: Spacing.lg },
});
