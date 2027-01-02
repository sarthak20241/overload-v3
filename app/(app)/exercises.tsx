/**
 * Exercise Library — browse and manage every exercise the user can train with.
 *
 * Library rows (created_by null in the DB, mirrored by lib/exercises.ts) are
 * read-only. The user's custom rows can be renamed, re-tagged, or deleted.
 * For guests, customs live in the local guest store (lib/guestStore.ts)
 * instead of Supabase. Hidden tab route (like admin/research) — reached from
 * the Routines header book icon and Profile > My Exercises.
 */
import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { keyboardCover } from '@/hooks/keyboardCover';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  FlatList,
  StyleSheet,
  BackHandler,
  Pressable,
  Keyboard,
  Platform,
  useWindowDimensions,
} from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '@/components/ui/Icon';
import { HeroWash } from '@/components/ui/HeroWash';
import { PageSheet } from '@/components/ui/PageSheet';
import { Colors, Spacing, Radius, FontSize, FontWeight } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { useSupabaseClient } from '@/lib/supabase';
import { useIsGuestSession } from '@/lib/guestMode';
import { useClerkUser } from '@/hooks/useClerkUser';
import { hydrateCache, readCache, writeCache } from '@/lib/localCache';
import { mergeLocalCustoms } from '@/lib/exerciseResolve';
import { getGuestExercises, updateGuestExercise, removeGuestExercise } from '@/lib/guestStore';
import { invalidateCustomExercisesCache } from '@/components/routines/ExercisePickerSheet';
import { EXERCISE_LIBRARY, MUSCLE_GROUPS, CATEGORIES, METRIC_TYPES, metricTypeOf, metricTypeDef, DEFAULT_METRIC_TYPE } from '@/lib/exercises';
import { MuscleGroupPicker } from '@/components/exercises/MuscleGroupPicker';
import type { MetricType } from '@/lib/exercises';
import {
  EQUIPMENT_FILTERS, prepareSearch, searchExercises, trainsGroup, usesEquipment, type EquipmentFilter,
} from '@/lib/exerciseSearch';
import { getLocalLastDone } from '@/lib/previousPerformance';
import { ExerciseFilters } from '@/components/exercises/ExerciseFilters';
import { Portal } from '@/components/ui/Portal';
import { SheetTextInput } from '@/components/ui/SheetTextInput';
import { useSheetSlide } from '@/hooks/useSheetSlide';
import { SheetView } from '@/components/ui/SheetView';
import { ThemedAlert } from '@/components/ui/ThemedAlert';
import { useToast } from '@/components/ui/Toast';
import { OrbLoader } from '@/components/ui/OrbLoader';
import { ExerciseClipThumb, FormLinkMark } from '@/components/exercises/ExerciseClip';
import { exerciseClipId, useClipManifestVersion } from '@/lib/exerciseClips';
import { BackSwipeScroll, EdgeBackStrip } from '@/components/coach/EdgeSwipeBack';
import { SheetHandle } from '@/components/ui/SheetHandle';
import { tr, trMuscle } from '@/lib/i18n';

/** Most library tiles that play their loop at the same time. */
const MAX_LIVE_CLIPS = 8;

interface DbExercise {
  id: string;
  name: string;
  muscle_group: string;
  category: string;
  created_by: string | null;
  metric_type?: MetricType;
  /** Form-check movement family (migration 0101). Absent on bundled library rows. */
  movement_pattern?: string | null;
  /** What the search and the filters read. Catalog rows only. */
  target_muscle?: string | null;
  equipment?: string[] | null;
}

export default function ExerciseLibraryScreen() {
  const router = useRouter();
  const { C } = useTheme();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const supabase = useSupabaseClient();
  const isGuest = useIsGuestSession();
  const { user } = useClerkUser();
  const toast = useToast();

  const [rows, setRows] = useState<DbExercise[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [muscleFilter, setMuscleFilter] = useState<string | null>(null);
  const [toolFilter, setToolFilter] = useState<EquipmentFilter | null>(null);
  const listRef = useRef<FlatList>(null);
  // A new search starts at its best match, not where the old list was scrolled to.
  useEffect(() => {
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, [search, muscleFilter, toolFilter]);

  // Edit sheet state (only ever opens for the user's own rows)
  const [editTarget, setEditTarget] = useState<DbExercise | null>(null);
  const [editName, setEditName] = useState('');
  const [editMuscle, setEditMuscle] = useState('Other');
  const [editCategory, setEditCategory] = useState('Other');
  const [editType, setEditType] = useState<MetricType>(DEFAULT_METRIC_TYPE);
  const [saving, setSaving] = useState(false);

  // Delete confirmation (with usage counts so the warning is concrete)
  const [deleteTarget, setDeleteTarget] = useState<DbExercise | null>(null);
  const [deleteUsage, setDeleteUsage] = useState<{ routines: number; sets: number } | null>(null);

  // Transform-driven slide — Reanimated's entering/exiting would pin the sheet's
  // frame and swallow the keyboard lift below. See useSheetSlide.
  const { mounted: sheetMounted, slide } = useSheetSlide(!!editTarget);
  // The sheet outlives `editTarget` by one slide-out, so keep the row it was
  // opened for around to render (and to hand to the delete action) until then.
  const [sheetTarget, setSheetTarget] = useState<DbExercise | null>(null);
  useEffect(() => { if (editTarget) setSheetTarget(editTarget); }, [editTarget]);

  // Keyboard lift for the edit sheet — same pattern as ExercisePickerSheet.
  const [kbHeight, setKbHeight] = useState(0);
  useEffect(() => {
    if (!editTarget) { setKbHeight(0); return; }
    const showEvt = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvt = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvt, (e) => setKbHeight(keyboardCover(e)));
    const hideSub = Keyboard.addListener(hideEvt, () => setKbHeight(0));
    return () => { showSub.remove(); hideSub.remove(); };
  }, [editTarget]);

  const fetchExercises = useCallback(async () => {
    if (isGuest) {
      // Guest mode: customs come from the local guest store, then the static
      // library. created_by 'guest' marks them editable — library rows stay null.
      const guestCustoms: DbExercise[] = [...getGuestExercises()]
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .map(e => ({
          id: e.id,
          name: e.name,
          muscle_group: e.muscle_group,
          category: e.category,
          created_by: 'guest',
          metric_type: metricTypeOf(e),
        }));
      setRows([
        ...guestCustoms,
        ...EXERCISE_LIBRARY.map((e, i) => ({
          id: `lib-${i}`,
          name: e.name,
          muscle_group: e.muscle_group,
          category: e.category,
          created_by: null,
          metric_type: metricTypeOf(e),
        })),
      ]);
      setLoading(false);
      return;
    }
    // Cache-first: the user's custom exercises render offline (the static
    // EXERCISE_LIBRARY already does). Keep the cache on a failed revalidate.
    await hydrateCache(user?.id);
    const cached = readCache<DbExercise[]>('exercises', user?.id);
    if (cached) setRows(cached);
    // Local-first: clear the spinner after the cache read and revalidate in the
    // background, so the screen never waits on the network to render.
    setLoading(false);
    try {
      const { data, error } = await supabase
        .from('exercises')
        .select('id, name, muscle_group, category, created_by, metric_type, movement_pattern, target_muscle, equipment')
        .order('created_at', { ascending: false });
      if (error) throw error;
      if (data) {
        // Preserve offline-created customs that haven't synced yet, so this
        // wholesale revalidate doesn't clobber them out of the cache.
        const merged = mergeLocalCustoms(data as DbExercise[], user?.id) as DbExercise[];
        writeCache('exercises', user?.id, merged);
        setRows(merged);
      }
    } catch {
      // Offline — keep the cached customs.
    }
  }, [supabase, isGuest, user?.id]);

  useEffect(() => { fetchExercises(); }, [fetchExercises]);

  // Customs are the user's own rows (created_by set); keep newest-first.
  const customs = useMemo(() => rows.filter(r => r.created_by !== null), [rows]);
  // The library section is the full catalog (the ~800 rows with created_by
  // null) once the read above lands; the cache shows it offline after the
  // first load. Before that, or for a guest, it is the bundled EXERCISE_LIBRARY
  // (46 rows), so the screen never opens empty. Deduped against the user's
  // customs and against itself by name (the catalog holds a few repeats); A→Z.
  const library = useMemo(() => {
    const seen = new Set(customs.map((c) => c.name.toLowerCase()));
    const catalog = rows.filter((r) => r.created_by === null);
    const base: DbExercise[] = catalog.length > 0
      ? catalog
      : EXERCISE_LIBRARY.map((e, i) => ({
          id: `lib-${i}`,
          name: e.name,
          muscle_group: e.muscle_group,
          category: e.category,
          created_by: null as string | null,
          metric_type: metricTypeOf(e),
        }));
    // Of two rows with one name, keep the one with a clip (clips are keyed by
    // catalog id), then the lower id, so the pick never depends on read order.
    const withClip = (e: DbExercise) => (exerciseClipId({ id: e.id, name: e.name }) != null ? 0 : 1);
    const ordered = [...base].sort((a, b) => withClip(a) - withClip(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const out: DbExercise[] = [];
    for (const e of ordered) {
      const k = e.name.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ ...e, metric_type: metricTypeOf(e) });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }, [customs, rows]);

  const query = search.trim();
  const all = useMemo(() => [...customs, ...library], [customs, library]);
  useEffect(() => prepareSearch(all), [all]);
  const searching = query.length > 0;
  const lastDone = useMemo(
    () => (searching ? getLocalLastDone(user?.id, isGuest) : undefined),
    [searching, user?.id, isGuest],
  );
  const ownNames = useMemo(() => new Set(customs.map((c) => c.name.toLowerCase())), [customs]);
  const found = useMemo(() => searchExercises(query, all, { lastDone, ownNames }), [query, all, lastDone, ownNames]);
  const filtered = useMemo(
    () => found.results.filter((e) =>
      (!muscleFilter || trainsGroup(e, muscleFilter)) && (!toolFilter || usesEquipment(e, toolFilter))),
    [found, muscleFilter, toolFilter],
  );
  const filteredCustoms = useMemo(() => filtered.filter((e) => e.created_by !== null), [filtered]);
  const filteredLibrary = useMemo(() => filtered.filter((e) => e.created_by === null), [filtered]);

  // The list as one flat array for the FlatList: section labels, the empty
  // card and the rows, in the order the screen always showed them.
  type ListItem =
    | { kind: 'label'; key: string; text: string; gap: boolean }
    | { kind: 'emptyCustoms'; key: string }
    | { kind: 'none'; key: string }
    | { kind: 'row'; key: string; ex: DbExercise; custom: boolean };
  const listItems = useMemo<ListItem[]>(() => {
    const out: ListItem[] = [];
    // A search is one list, best match first. The two sections are for browsing.
    if (query && filtered.length > 0) {
      out.push({ kind: 'label', key: 'label:found', text: `${found.closest ? tr('CLOSEST MATCHES') : 'RESULTS'} (${filtered.length})`, gap: false });
      for (const ex of filtered) out.push({ kind: 'row', key: `row:${ex.id}`, ex, custom: ex.created_by !== null });
      return out;
    }
    if (filteredCustoms.length > 0) {
      out.push({ kind: 'label', key: 'label:own', text: tr('YOUR EXERCISES ({n})', { n: filteredCustoms.length }), gap: false });
      for (const ex of filteredCustoms) out.push({ kind: 'row', key: `row:${ex.id}`, ex, custom: true });
    }
    if (customs.length === 0 && !query && !muscleFilter && !toolFilter) out.push({ kind: 'emptyCustoms', key: 'empty-own' });
    if (filteredLibrary.length > 0) {
      out.push({ kind: 'label', key: 'label:lib', text: tr('LIBRARY ({n})', { n: filteredLibrary.length }), gap: filteredCustoms.length > 0 });
      for (const ex of filteredLibrary) out.push({ kind: 'row', key: `row:${ex.id}`, ex, custom: false });
    }
    if (filteredCustoms.length === 0 && filteredLibrary.length === 0) out.push({ kind: 'none', key: 'none' });
    return out;
  }, [filtered, filteredCustoms, filteredLibrary, found.closest, customs.length, query, muscleFilter, toolFilter]);

  const muscleOptions = useMemo(() => {
    const extras = [...new Set(customs.map(e => e.muscle_group))]
      .filter(mg => !(MUSCLE_GROUPS as readonly string[]).includes(mg));
    return [...MUSCLE_GROUPS, ...extras];
  }, [customs]);
  const equipmentOptions = useMemo(() => EQUIPMENT_FILTERS.filter((f) => all.some((e) => usesEquipment(e, f))), [all]);

  const openEdit = (ex: DbExercise) => {
    setEditTarget(ex);
    setEditName(ex.name);
    setEditMuscle(ex.muscle_group);
    setEditCategory(ex.category);
    setEditType(metricTypeOf(ex));
  };

  const closeEdit = () => {
    setEditTarget(null);
    Keyboard.dismiss();
  };

  // <Portal> has no onRequestClose, so wire the Android hardware back button
  // to dismiss the edit sheet — same pattern as ExercisePickerSheet. The
  // delete ThemedAlert registers its own handler while open, which runs first.
  useEffect(() => {
    if (!editTarget) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      closeEdit();
      return true;
    });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editTarget]);

  const handleSave = async () => {
    if (!editTarget || saving) return;
    const trimmed = editName.trim();
    if (!trimmed) return;
    const clash = rows.find(
      r => r.id !== editTarget.id && r.name.toLowerCase() === trimmed.toLowerCase()
    );
    if (clash) {
      // Library rows clash too — tell the user which kind they hit.
      toast.error(
        clash.created_by === null
          ? tr('“{name}” is already in the exercise library', { name: clash.name })
          : tr('You already have an exercise with that name')
      );
      return;
    }
    // Every read surface derives its axes from exercises.metric_type, so
    // switching the type re-labels history logged under the old one (a 60s
    // hold would read back as 60kg). Once server rows reference this
    // exercise, the type is locked. Guest + unsynced-local history embeds
    // its values, so those paths can't re-render old logs and stay editable.
    if (
      !isGuest &&
      !editTarget.id.startsWith('local-ex-') &&
      editType !== metricTypeOf(editTarget)
    ) {
      setSaving(true);
      const [re, ws] = await Promise.all([
        supabase.from('routine_exercises').select('id', { count: 'exact', head: true }).eq('exercise_id', editTarget.id),
        supabase.from('workout_sets').select('id', { count: 'exact', head: true }).eq('exercise_id', editTarget.id),
      ]);
      setSaving(false);
      if (re.error || ws.error || re.count == null || ws.count == null) {
        // Can't verify usage (offline / RLS / 5xx) — don't risk relabeling
        // history on a blind save.
        toast.error(tr("Couldn't check this exercise's history, try again"));
        return;
      }
      if (re.count > 0 || ws.count > 0) {
        toast.error(
          ws.count > 0
            ? tr("You've logged sets with this measurement. Create a new exercise to track it differently.")
            : tr('A routine already uses this measurement. Create a new exercise to track it differently.')
        );
        return;
      }
    }
    setSaving(true);
    if (isGuest) {
      // Guest customs live on-device — patch the guest store directly.
      const ok = updateGuestExercise(editTarget.id, {
        name: trimmed,
        muscle_group: editMuscle,
        category: editCategory,
        metric_type: editType,
      });
      setSaving(false);
      if (!ok) {
        toast.error(tr("Couldn't save those changes, try again"));
        return;
      }
    } else if (editTarget.id.startsWith('local-ex-')) {
      // Unsynced local custom (not on the server yet): a supabase update would
      // match nothing and the rename would resurrect from cache on next
      // hydration. Mutate the durable 'exercises' cache in place instead.
      const cached = readCache<DbExercise[]>('exercises', user?.id) ?? [];
      writeCache('exercises', user?.id, cached.map(r =>
        r.id === editTarget.id
          ? { ...r, name: trimmed, muscle_group: editMuscle, category: editCategory, metric_type: editType }
          : r
      ));
      setSaving(false);
    } else {
      const { error } = await supabase
        .from('exercises')
        .update({ name: trimmed, muscle_group: editMuscle, category: editCategory, metric_type: editType })
        .eq('id', editTarget.id);
      setSaving(false);
      if (error) {
        // 23505: the clash check above raced — another session took this name
        // first and the unique index (migration 0037) rejected the rename.
        // Retrying won't help, so say what's actually wrong.
        toast.error(error.code === '23505'
          ? tr('You already have an exercise with that name')
          : tr("Couldn't save those changes, try again"));
        return;
      }
    }
    setRows(prev => prev.map(r =>
      r.id === editTarget.id
        ? { ...r, name: trimmed, muscle_group: editMuscle, category: editCategory, metric_type: editType }
        : r
    ));
    // The picker caches the signed-in customs list for a short TTL — drop it
    // so the renamed exercise can't show under its old name there.
    invalidateCustomExercisesCache();
    toast.success(tr('Updated “{trimmed}”', { trimmed }));
    closeEdit();
  };

  // Look up how much history rides on this exercise before asking to confirm —
  // workout_sets.exercise_id cascades on delete, so the warning must be honest.
  const askDelete = async (ex: DbExercise) => {
    setDeleteUsage(null);
    setDeleteTarget(ex);
    if (isGuest) {
      // Guest routines and workouts embed exercises by value, so deleting the
      // catalog entry doesn't cascade into anything — no usage to count.
      setDeleteUsage({ routines: 0, sets: 0 });
      return;
    }
    try {
      const [re, ws] = await Promise.all([
        supabase.from('routine_exercises').select('id', { count: 'exact', head: true }).eq('exercise_id', ex.id),
        supabase.from('workout_sets').select('id', { count: 'exact', head: true }).eq('exercise_id', ex.id),
      ]);
      if (re.error || ws.error || re.count == null || ws.count == null) {
        // Round-tripped but the count failed (RLS / 5xx) — don't claim "nothing
        // logged"; use the same can't-verify sentinel as the offline branch.
        setDeleteUsage({ routines: -1, sets: -1 });
      } else {
        setDeleteUsage({ routines: re.count, sets: ws.count });
      }
    } catch {
      // Offline — we can't count usage. Use a sentinel so the dialog doesn't
      // hang on "Checking..." with a permanently disabled Delete button.
      setDeleteUsage({ routines: -1, sets: -1 });
    }
  };

  // Parameterized worker so the error toast's Retry doesn't depend on the
  // already-dismissed dialog state — same pattern as history's performDelete.
  const performDelete = async (target: DbExercise) => {
    if (isGuest) {
      if (!removeGuestExercise(target.id)) {
        toast.error(tr("Couldn't delete “{name}”, try again", { name: target.name }));
        return;
      }
    } else if (target.id.startsWith('local-ex-')) {
      // Unsynced local custom: remove it from the durable cache (a supabase
      // delete would match nothing and it would resurrect on next hydration).
      const cached = readCache<DbExercise[]>('exercises', user?.id) ?? [];
      writeCache('exercises', user?.id, cached.filter(r => r.id !== target.id));
    } else {
      const { error } = await supabase.from('exercises').delete().eq('id', target.id);
      if (error) {
        toast.error(tr("Couldn't delete “{name}”", { name: target.name }), {
          action: { label: tr('Retry'), onPress: () => performDelete(target) },
        });
        return;
      }
    }
    setRows(prev => prev.filter(r => r.id !== target.id));
    // Mirror the optimistic-add path: the picker's cached customs list must
    // not keep serving the deleted exercise for the rest of its TTL.
    invalidateCustomExercisesCache();
    toast.success(tr('Deleted “{name}”', { name: target.name }));
  };

  const handleDelete = () => {
    const target = deleteTarget;
    if (!target) return;
    setDeleteTarget(null);
    closeEdit();
    void performDelete(target);
  };

  // Which rows have a clip can grow when the R2 manifest loads.
  useClipManifestVersion();
  // Rows on screen play their clip (FlatList viewability); the rest show the still.
  // Each playing tile is its own native player, so at most MAX_LIVE_CLIPS play
  // at once (the top ones on screen): a tall phone shows ~14 rows, and a
  // low-end Android struggles with that many decoders.
  const [onScreen, setOnScreen] = useState<ReadonlySet<string>>(new Set());
  const viewability = useRef({ itemVisiblePercentThreshold: 50 }).current;
  const onViewable = useRef(({ viewableItems }: { viewableItems: { key: string }[] }) => {
    const rowKeys = viewableItems.map((v) => v.key).filter((k) => k.startsWith('row:'));
    setOnScreen(new Set(rowKeys.slice(0, MAX_LIVE_CLIPS)));
  }).current;

  const renderRow = (ex: DbExercise, isCustom: boolean) => (
    <TouchableOpacity
      key={ex.id}
      onPress={isCustom ? () => openEdit(ex) : undefined}
      activeOpacity={isCustom ? 0.7 : 1}
      style={[styles.row, { borderColor: C.borderSubtle }]}
    >
      {/* The form clip, playing while the row is on screen; a tap opens the big
          view. An exercise with no clip gets a plain tile that opens it too. */}
      <ExerciseClipThumb
        exercise={{ id: ex.id, name: ex.name }}
        subject={{ muscleGroup: ex.muscle_group, from: 'library' }}
        size={44}
        live={onScreen.has(`row:${ex.id}`)}
        fallback={
          // Same size as a clip tile, so every name starts on one line. A tap
          // opens the big view with the YouTube and Google form links.
          <View style={[styles.noClip, { backgroundColor: C.muted }]}>
            <Icon name={metricTypeDef(ex.metric_type).icon} size={16} color={C.textMuted} />
            <FormLinkMark />
          </View>
        }
      />
      <View style={{ flex: 1 }}>
        <View style={styles.rowNameLine}>
          <Text style={[styles.rowName, { color: C.foreground }]}>{ex.name}</Text>
          {isCustom && (
            <View style={[styles.customTag, { backgroundColor: C.primarySubtle, borderColor: C.primaryBorder }]}>
              <Text style={[styles.customTagText, { color: C.accentText }]}>{tr('Custom')}</Text>
            </View>
          )}
        </View>
        <Text style={[styles.rowMeta, { color: C.textMuted }]}>
          {trMuscle(ex.muscle_group)} · {tr(ex.category)}
        </Text>
      </View>
      {/* Form check entry point is switched off until the feature works end to
          end on device. The screen and lib/form/* stay in place; only the way in
          is removed, so re-enabling is putting this button back. */}
      {isCustom && <Icon name="edit-2" size={14} color={C.textMuted} />}
    </TouchableOpacity>
  );

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: C.background }]} edges={['top']}>
      <HeroWash />
      {/* Header */}
      {/* iOS has no swipe back on a tab route: this strip gives one. Off while the edit sheet is up. */}
      <EdgeBackStrip onBack={() => router.back()} enabled={!editTarget} />
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => router.back()}
          style={[styles.backBtn, { backgroundColor: C.muted, borderColor: C.border }]}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Icon name="chevron-left" size={18} color={C.foreground} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, { color: C.foreground }]}>{tr('Exercise Library')}</Text>
          <Text style={[styles.subtitle, { color: C.mutedFg }]}>
            {customs.length > 0
              ? tr('{n} of your own, {n2} in the library', { n: customs.length, n2: library.length })
              : tr('{n} exercises ready to go', { n: library.length })}
          </Text>
        </View>
      </View>

      {/* Search */}
      <View style={{ paddingHorizontal: Spacing.xl, marginBottom: 10 }}>
        <View style={[styles.searchBox, { backgroundColor: C.inputBg, borderColor: C.border }]}>
          <Icon name="search" size={14} color={C.textMuted} />
          <TextInput
            value={search}
            onChangeText={setSearch}
            // Gym words ("rdl", "zercher") are not in the dictionary.
            autoCorrect={false}
            spellCheck={false}
            autoCapitalize="none"
            placeholder={tr('Search exercises...')}
            placeholderTextColor={C.textMuted}
            style={[styles.searchInput, { color: C.foreground }]}
          />
          {search.length > 0 && (
            <TouchableOpacity onPress={() => setSearch('')}>
              <Icon name="x" size={14} color={C.textMuted} />
            </TouchableOpacity>
          )}
        </View>
      </View>

      <PageSheet style={{ flex: 1, paddingTop: Spacing.md, marginTop: 6 }}>
      <ExerciseFilters
        muscles={muscleOptions}
        muscle={muscleFilter}
        onMuscle={setMuscleFilter}
        equipment={equipmentOptions}
        tool={toolFilter}
        onTool={setToolFilter}
      />

      {/* List: virtualized, so ~800 catalog rows never mount at once. */}
      {loading ? (
        <OrbLoader size="large" state="searching" style={{ marginTop: 40 }} />
      ) : (
        <BackSwipeScroll onBack={() => router.back()} enabled={!editTarget}>
        <FlatList
          ref={listRef}
          keyboardDismissMode="on-drag"
          data={listItems}
          keyExtractor={(item) => item.key}
          renderItem={({ item }) => {
            switch (item.kind) {
              case 'label':
                return (
                  <Text style={[styles.sectionLabel, { color: C.textDim, marginTop: item.gap ? Spacing.xl : 0 }]}>
                    {item.text}
                  </Text>
                );
              case 'emptyCustoms':
                return (
                  <View style={[styles.emptyCustomCard, { backgroundColor: C.card, borderColor: C.borderSubtle }]}>
                    <Icon name="edit-3" size={16} color={C.textMuted} />
                    <Text style={[styles.emptyCustomText, { color: C.textMuted }]}>
                      {tr('Exercises you create show up here. Make one from the picker when building a routine or mid-workout.')}
                    </Text>
                  </View>
                );
              case 'none':
                return (
                  <View style={{ alignItems: 'center', paddingVertical: 40 }}>
                    <Text style={{ color: C.textMuted, fontSize: FontSize.sm, textAlign: 'center' }}>
                      {found.results.length > 0 ? tr('Nothing fits these filters.') : tr('Nothing called “{query}” yet.', { query })}
                    </Text>
                  </View>
                );
              default:
                return renderRow(item.ex, item.custom);
            }
          }}
          extraData={onScreen}
          viewabilityConfig={viewability}
          onViewableItemsChanged={onViewable}
          initialNumToRender={14}
          windowSize={7}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: Spacing.xl, paddingBottom: 120 }}
          keyboardShouldPersistTaps="handled"
        />
        </BackSwipeScroll>
      )}
      </PageSheet>

      {/* ── Edit sheet (own exercises only) ── */}
      <Portal>
        {sheetMounted && sheetTarget && (
          <View collapsable={false} style={styles.backdrop} pointerEvents={editTarget ? 'auto' : 'none'}>
            {/* Backdrop tracks the open state, so the dim clears the moment the
                sheet is dismissed instead of lingering through the slide-out. */}
            {editTarget && (
              <Pressable
                style={[StyleSheet.absoluteFill, { backgroundColor: C.overlay }]}
                onPress={closeEdit}
              />
            )}
            <SheetView
              slide={slide}
              style={[
                styles.sheet,
                {
                  backgroundColor: C.elevated,
                  marginBottom: kbHeight,
                  maxHeight: (windowHeight - kbHeight) * 0.9,
                  paddingBottom: insets.bottom + Spacing.lg,
                },
              ]}
            >
              <Pressable>
                <SheetHandle style={[styles.handle, { backgroundColor: C.handle }]} onClose={closeEdit} />
                <View style={styles.sheetHeader}>
                  <Text style={[styles.sheetTitle, { color: C.foreground }]}>{tr('Edit Exercise')}</Text>
                  <TouchableOpacity onPress={closeEdit} style={[styles.closeBtn, { backgroundColor: C.closeBtn }]}>
                    <Icon name="x" size={15} color={C.foreground} />
                  </TouchableOpacity>
                </View>

                <ScrollView
                  keyboardDismissMode="on-drag"
                  style={{ flexGrow: 0 }}
                  contentContainerStyle={{ paddingHorizontal: Spacing.xl, paddingBottom: Spacing.lg }}
                  keyboardShouldPersistTaps="handled"
                >
                  {/* SheetTextInput + autocorrect off, same reasoning as the
                      custom-exercise field in ExercisePickerSheet. Keyed on the
                      row being edited because useSheetSlide holds `mounted` true
                      through the ~200ms slide-out: closing and reopening on a
                      different exercise inside that window would not remount
                      this input, so defaultValue would not reapply and the field
                      would still show the previous exercise's name. */}
                  <Text style={[styles.formLabel, { color: C.textDim }]}>{tr('EXERCISE NAME')}</Text>
                  <SheetTextInput
                    key={editTarget?.id ?? 'none'}
                    defaultValue={editName}
                    onChangeText={setEditName}
                    autoCorrect={false}
                    spellCheck={false}
                    autoCapitalize="words"
                    placeholderTextColor={C.textMuted}
                    style={[styles.formInput, { backgroundColor: C.muted, color: C.foreground, borderColor: C.border }]}
                  />

                  <Text style={[styles.formLabel, { color: C.textDim, marginTop: Spacing.lg }]}>{tr('MUSCLE GROUP')}</Text>
                  <MuscleGroupPicker value={editMuscle} onChange={setEditMuscle} />

                  <Text style={[styles.formLabel, { color: C.textDim, marginTop: Spacing.lg }]}>{tr('CATEGORY')}</Text>
                  <View style={styles.chipRow}>
                    {CATEGORIES.map(cat => {
                      const active = editCategory === cat;
                      return (
                        <TouchableOpacity
                          key={cat}
                          onPress={() => setEditCategory(cat)}
                          style={[styles.chip, {
                            backgroundColor: active ? C.primary : C.muted,
                            borderColor: active ? C.primary : C.border,
                          }]}
                        >
                          <Text style={[styles.chipText, { color: active ? C.primaryFg : C.textMuted }]}>{tr(cat)}</Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>

                  <Text style={[styles.formLabel, { color: C.textDim, marginTop: Spacing.lg }]}>{tr('TYPE')}</Text>
                  <Text style={[styles.formHint, { color: C.textMuted }]}>{metricTypeDef(editType).sublabel}</Text>
                  <View style={styles.chipRow}>
                    {METRIC_TYPES.map(mt => {
                      const active = editType === mt.value;
                      return (
                        <TouchableOpacity
                          key={mt.value}
                          onPress={() => setEditType(mt.value)}
                          style={[styles.typeChip, {
                            backgroundColor: active ? C.primary : C.muted,
                            borderColor: active ? C.primary : C.border,
                          }]}
                        >
                          <Icon name={mt.icon} size={13} color={active ? C.primaryFg : C.textMuted} />
                          <Text style={[styles.chipText, { color: active ? C.primaryFg : C.textMuted }]}>{tr(mt.label)}</Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </ScrollView>

                <View style={{ paddingHorizontal: Spacing.xl, gap: 8 }}>
                  <TouchableOpacity
                    onPress={handleSave}
                    disabled={!editName.trim() || saving}
                    style={[styles.saveBtn, { backgroundColor: C.accent, opacity: editName.trim() && !saving ? 1 : 0.4 }]}
                  >
                    <Icon name="check" size={15} color={C.primaryFg} />
                    <Text style={[styles.saveBtnText, { color: C.primaryFg }]}>{tr('Save Changes')}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => askDelete(sheetTarget)}
                    style={[styles.deleteBtn, { borderColor: 'rgba(212,87,78,0.3)', backgroundColor: 'rgba(212,87,78,0.08)' }]}
                  >
                    <Icon name="trash-2" size={14} color={Colors.danger} />
                    <Text style={styles.deleteBtnText}>{tr('Delete Exercise')}</Text>
                  </TouchableOpacity>
                </View>
              </Pressable>
            </SheetView>
          </View>
        )}
      </Portal>

      {/* ── Delete confirmation ── */}
      <ThemedAlert
        visible={deleteTarget !== null}
        icon="trash-2"
        iconColor={Colors.danger}
        title={tr('Delete “{name}”?', { name: deleteTarget?.name })}
        message={
          deleteUsage
            ? isGuest
              ? tr('Your routines and logged workouts keep their own copy, so nothing else changes.')
              : deleteUsage.routines === -1
              ? tr("Can't check where this is used right now. You may be offline.")
              : deleteUsage.routines === 0 && deleteUsage.sets === 0
              ? tr("You haven't logged anything with this exercise yet, so it goes quietly.")
              : (deleteUsage.routines === 1 ? deleteUsage.sets === 1 ? tr('It comes out of {routines} routine and erases {sets} logged set. That history is gone for good.', { routines: deleteUsage.routines, sets: deleteUsage.sets }) : tr('It comes out of {routines} routine and erases {sets} logged sets. That history is gone for good.', { routines: deleteUsage.routines, sets: deleteUsage.sets }) : deleteUsage.sets === 1 ? tr('It comes out of {routines} routines and erases {sets} logged set. That history is gone for good.', { routines: deleteUsage.routines, sets: deleteUsage.sets }) : tr('It comes out of {routines} routines and erases {sets} logged sets. That history is gone for good.', { routines: deleteUsage.routines, sets: deleteUsage.sets }))
            : tr('Checking where this exercise is used...')
        }
        buttons={[
          { text: tr('Keep It'), style: 'default' },
          {
            text: tr('Delete'),
            style: 'destructive',
            onPress: handleDelete,
            // Hold the destructive action until the usage counts are in, so
            // the user can't skip past the concrete "erases N sets" warning.
            disabled: deleteUsage === null,
          },
        ]}
        onClose={() => setDeleteTarget(null)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: Spacing.xl,
    paddingTop: Spacing.lg,
    paddingBottom: Spacing.md,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontSize: FontSize.xl, fontWeight: FontWeight.black, letterSpacing: -0.5 },
  subtitle: { fontSize: FontSize.sm, marginTop: 2 },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: Radius.lg,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  searchInput: { flex: 1, fontSize: FontSize.base, padding: 0 },
  sectionLabel: {
    fontSize: 10,
    fontWeight: FontWeight.semibold,
    letterSpacing: 0.6,
    marginBottom: 4,
    marginTop: Spacing.md,
  },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, borderBottomWidth: 1, gap: 10 },
  noClip: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  rowNameLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  rowName: { fontSize: FontSize.base, fontWeight: FontWeight.medium, flexShrink: 1 },
  rowMeta: { fontSize: FontSize.sm, marginTop: 2 },
  customTag: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: Radius.full, borderWidth: 1 },
  customTagText: { fontSize: 10, fontWeight: FontWeight.semibold },
  emptyCustomCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: Spacing.lg,
    borderRadius: Radius.xl,
    borderWidth: 1,
    marginTop: Spacing.md,
    marginBottom: Spacing.md,
  },
  emptyCustomText: { flex: 1, fontSize: FontSize.sm, lineHeight: 18 },
  // Edit sheet
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24 },
  handle: { width: 40, height: 4, borderRadius: 2, alignSelf: 'center', marginTop: 12, marginBottom: 4 },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.xl,
    paddingVertical: Spacing.lg,
  },
  sheetTitle: { fontSize: FontSize.lg, fontWeight: FontWeight.bold },
  closeBtn: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  formLabel: { fontSize: 10, fontWeight: FontWeight.semibold, textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 6 },
  formHint: { fontSize: FontSize.sm, marginTop: -2, marginBottom: 8 },
  typeChip: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, paddingVertical: 7, borderRadius: Radius.full, borderWidth: 1 },
  formInput: { height: 44, paddingHorizontal: Spacing.md, borderRadius: Radius.lg, borderWidth: 1, fontSize: FontSize.base, fontWeight: FontWeight.semibold },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: Radius.full, borderWidth: 1 },
  chipText: { fontSize: 11, fontWeight: FontWeight.semibold },
  saveBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, height: 48, borderRadius: Radius.xl },
  saveBtnText: { fontSize: FontSize.base, fontWeight: FontWeight.bold, color: Colors.primaryFg },
  deleteBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, height: 44, borderRadius: Radius.xl, borderWidth: 1 },
  deleteBtnText: { fontSize: FontSize.sm, fontWeight: FontWeight.semibold, color: Colors.danger },
});
