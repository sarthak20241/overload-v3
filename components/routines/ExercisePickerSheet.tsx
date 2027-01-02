/**
 * Bottom-sheet exercise picker with search, muscle group tabs,
 * and custom exercise creation. Matches Figma design.
 */
import React, { useState, useMemo, useEffect, useRef } from 'react';
import { keyboardCover } from '@/hooks/keyboardCover';
import {
  View, Text, TextInput, TouchableOpacity, FlatList,
  StyleSheet, BackHandler, Pressable, ScrollView, Keyboard, Platform, Animated,
  useWindowDimensions, Image,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '@/components/ui/Icon';
import { Portal } from '@/components/ui/Portal';
import { SheetTextInput } from '@/components/ui/SheetTextInput';
import { useNativeSheet } from '@/hooks/useNativeSheet';
import { Colors, Spacing, Radius, FontSize, FontWeight } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { track } from '@/lib/analytics';
import {
  EXERCISE_LIBRARY, MUSCLE_GROUPS, CATEGORIES,
  METRIC_TYPES, metricTypeDef, metricTypeOf, DEFAULT_METRIC_TYPE,
} from '@/lib/exercises';
import type { ExerciseDef, MetricType } from '@/lib/exercises';
import {
  EQUIPMENT_FILTERS, prepareSearch, searchExercises, trainsGroup, usesEquipment, type EquipmentFilter,
} from '@/lib/exerciseSearch';
import { getLocalLastDone } from '@/lib/previousPerformance';
import { useSupabaseClient, isSupabaseConfigured } from '@/lib/supabase';
import { useClerkUser } from '@/hooks/useClerkUser';
import { useIsGuestSession } from '@/lib/guestMode';
import { addGuestExercise, getGuestExercises } from '@/lib/guestStore';
import { hydrateCache, readCache, writeCache } from '@/lib/localCache';
import { saveLocalCustomExercise, type CachedExercise } from '@/lib/exerciseResolve';
import { useExerciseNotes } from '@/hooks/useExerciseNotes';
import { MuscleGroupPicker } from '@/components/exercises/MuscleGroupPicker';
import { ExerciseFilters } from '@/components/exercises/ExerciseFilters';
import { ExerciseClipThumb, FormLinkMark } from '@/components/exercises/ExerciseClip';
import { useClipManifestVersion } from '@/lib/exerciseClips';
import { SheetHandle } from '@/components/ui/SheetHandle';
import { tr, trMuscle } from '@/lib/i18n';

/** How many exercises done lately stand on top before a search. */
const MAX_RECENT = 8;

type ListItem =
  | { key: string; label: string }
  | { key: string; ex: ExerciseDef; recent: boolean };

// Generous ceiling on per-exercise set targets (10x10 GVT still fits).
const MAX_CUSTOM_SETS = 20;

// Module-level cache of the user's custom exercises so reopening the picker
// shows them instantly and rapid open/close cycles don't refire the query.
// A fetch still runs in the background when the cache is older than the TTL.
// Keyed by Clerk user id: the module outlives sign-out, so without the key a
// freshly signed-in user (or a guest) would inherit the previous account's
// private list for up to the TTL.
let customExercisesCache: { userId: string; rows: ExerciseDef[]; at: number } | null = null;
const CUSTOM_CACHE_TTL_MS = 30_000;

// Module cache of the GLOBAL catalog (the ~800 DB library rows, created_by null).
// Globals are identical for every user, so this isn't keyed by user. The picker
// reads this instead of the static EXERCISE_LIBRARY; the static list is only the
// offline cold-start seed (hybrid). Longer TTL — the global catalog rarely changes.
let globalCatalogCache: { rows: ExerciseDef[]; at: number } | null = null;
const GLOBAL_CACHE_TTL_MS = 10 * 60_000;

// Drop the cache after a mutation elsewhere (e.g. the My Exercises screen
// renames or deletes a custom) so the picker can't serve the stale list for
// the rest of the TTL.
export function invalidateCustomExercisesCache() {
  customExercisesCache = null;
}

// Drop rows whose names collide with the built-in library (or each other) —
// the FlatList keys by name and the library is always appended, so a custom
// named after a library exercise would otherwise render twice.
function dedupeAgainstLibrary(
  rows: { name: string; muscle_group: string; category: string; metric_type?: string }[]
): ExerciseDef[] {
  const seen = new Set(EXERCISE_LIBRARY.map(e => e.name.toLowerCase()));
  const own: ExerciseDef[] = [];
  for (const row of rows) {
    const key = row.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    own.push({
      name: row.name,
      muscle_group: row.muscle_group,
      category: row.category,
      metric_type: metricTypeOf(row),
    });
  }
  return own;
}

/** Set/rep/rest targets collected by the custom-exercise form. Passed as the
 * second onSelect argument only for custom creations — library picks leave it
 * undefined and the consumer keeps its own defaults. */
export interface CustomExerciseDetails {
  sets: number;
  repsMin: number;
  repsMax: number;
  restSeconds: number;
}

interface Props {
  visible: boolean;
  onClose: () => void;
  onSelect: (exercise: ExerciseDef, custom?: CustomExerciseDetails) => void;
  /** Already-added exercise names (to show check mark) */
  selectedNames?: string[];
}

export function ExercisePickerSheet({ visible, onClose, onSelect, selectedNames = [] }: Props) {
  const { C } = useTheme();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  // The native driver moves the slide: with this much to draw, a Reanimated one
  // jumped on Android, both ways (OnePlus, 2026-12-20). The slide is on a
  // wrapper, so the sheet's own keyboard lift below is plain layout.
  const { mounted, slid, onSheetLayout, slideStyle } = useNativeSheet(visible);
  const supabase = useSupabaseClient();
  const { user } = useClerkUser();
  const isGuest = useIsGuestSession();
  const userId = user?.id ?? null;
  const [search, setSearch] = useState('');
  // Rows on screen play their form clip; the rest show a still, so a list of
  // 800 exercises never runs more players than fit on screen.
  useClipManifestVersion();
  const [onScreen, setOnScreen] = useState<ReadonlySet<string>>(new Set());
  const viewability = useRef({ itemVisiblePercentThreshold: 10 }).current;
  const onViewable = useRef(({ viewableItems }: { viewableItems: { key: string }[] }) => {
    setOnScreen(new Set(viewableItems.map((v) => v.key)));
  }).current;
  const [muscleFilter, setMuscleFilter] = useState<string | null>(null);
  const [toolFilter, setToolFilter] = useState<EquipmentFilter | null>(null);
  const [showCustom, setShowCustom] = useState(false);
  // Sub-screen: the "Select Exercise Type" card list, opened from the Type row.
  const [showTypePicker, setShowTypePicker] = useState(false);
  const [customName, setCustomName] = useState('');
  const [customMuscle, setCustomMuscle] = useState('Other');
  const [customCategory, setCustomCategory] = useState('Other');
  const [customType, setCustomType] = useState<MetricType>(DEFAULT_METRIC_TYPE);
  const [customSets, setCustomSets] = useState('3');
  const [customRepsMin, setCustomRepsMin] = useState('8');
  const [customRepsMax, setCustomRepsMax] = useState('12');
  const [customRest, setCustomRest] = useState('90');

  // Keyboard avoidance: the custom-exercise form autofocuses the name input,
  // and the library view has a search input — both bring the keyboard up and
  // (on iOS, inside a transparent Modal) end up covering the inputs and the
  // "Create & Add" button. KeyboardAvoidingView doesn't help here (Modal
  // doesn't resize on iOS), so we track keyboard height and lift the sheet
  // via marginBottom — same pattern as analytics.tsx's BottomDrawer.
  const [kbHeight, setKbHeight] = useState(0);
  const searchInputRef = useRef<TextInput>(null);
  const listRef = useRef<FlatList<ListItem>>(null);
  // Gated on `visible` like every other fetch in this sheet — it stays mounted
  // behind the active-workout and routine-editor screens, so an ungated load
  // would fetch on screens where the picker is never opened.
  const { noteFor } = useExerciseNotes(visible);

  // The user's own custom exercises, fetched fresh on every open. RLS scopes
  // the query to rows this user created (plus global rows, which the
  // created_by filter excludes), so a custom exercise made in one routine or
  // workout is reusable everywhere the picker opens. Guests read the local
  // guest store instead — they have no Supabase session to query.
  const [customExercises, setCustomExercises] = useState<ExerciseDef[]>(() => {
    // Only seed from the cache when it was written by this same signed-in
    // user — never hand a guest (or a different account) someone else's list.
    const cached = customExercisesCache;
    return !isGuest && cached && cached.userId === userId ? cached.rows : [];
  });
  // The DB global catalog (~800 rows). Seeded from the module cache; revalidated
  // below. When non-empty it REPLACES the static EXERCISE_LIBRARY as the picker's
  // base list (see the `library` memo).
  const [globalCatalog, setGlobalCatalog] = useState<ExerciseDef[]>(() => globalCatalogCache?.rows ?? []);
  useEffect(() => {
    if (!visible) return;
    // Guest sessions never touch the signed-in cache: read the local store
    // synchronously and bail before any of the cache/fetch logic below.
    if (isGuest) {
      setCustomExercises(dedupeAgainstLibrary(getGuestExercises()));
      return;
    }
    if (!isSupabaseConfigured || !userId) return;
    let cancelled = false;
    (async () => {
      // Cache-first so the user's customs (including any created offline) show
      // instantly and survive no signal. Prefer this user's fresh in-memory
      // module cache; otherwise seed from the persistent 'exercises' cache that
      // My Exercises also maintains.
      const moduleFresh =
        customExercisesCache?.userId === userId &&
        Date.now() - customExercisesCache.at < CUSTOM_CACHE_TTL_MS;
      if (customExercisesCache?.userId === userId) {
        setCustomExercises(customExercisesCache.rows);
      } else {
        await hydrateCache(userId);
        const cached = readCache<CachedExercise[]>('exercises', userId);
        setCustomExercises(
          cached ? dedupeAgainstLibrary(cached.filter((r) => r.created_by !== null)) : [],
        );
      }
      if (moduleFresh) return; // module cache still fresh — skip the refetch
      try {
        const { data, error } = await supabase
          .from('exercises')
          .select('name, muscle_group, category, metric_type')
          .not('created_by', 'is', null)
          .order('created_at', { ascending: false });
        if (error) throw error;
        if (cancelled || !data) return;
        // Keep any offline-created customs that haven't synced yet, so this
        // wholesale refetch doesn't drop them until a server row exists.
        const serverNames = new Set((data as any[]).map((r) => String(r.name).toLowerCase()));
        const localCustoms = (readCache<CachedExercise[]>('exercises', userId) ?? [])
          .filter((r) => typeof r.id === 'string' && r.id.startsWith('local-ex-') && !serverNames.has(r.name.toLowerCase()))
          .map((r) => ({ name: r.name, muscle_group: r.muscle_group, category: r.category, metric_type: r.metric_type }));
        const own = dedupeAgainstLibrary([...localCustoms, ...data]);
        customExercisesCache = { userId, rows: own, at: Date.now() };
        setCustomExercises(own);
      } catch {
        // Offline — keep the cache-seeded customs.
      }
    })();
    return () => { cancelled = true; };
  }, [visible, isGuest, userId]);

  // Global catalog (created_by null) — the DB-backed library. Cache-first, then
  // revalidate. Guests never fetch (no session): they fall back to the static
  // EXERCISE_LIBRARY via the `library` memo.
  useEffect(() => {
    if (!visible || isGuest || !isSupabaseConfigured || !userId) return;
    if (globalCatalogCache && Date.now() - globalCatalogCache.at < GLOBAL_CACHE_TTL_MS) {
      setGlobalCatalog(globalCatalogCache.rows);
      return; // module cache fresh — skip refetch
    }
    let cancelled = false;
    (async () => {
      await hydrateCache(userId);
      const cached = readCache<ExerciseDef[]>('catalog', userId);
      if (cached?.length) setGlobalCatalog(cached);
      try {
        const { data, error } = await supabase
          .from('exercises')
          .select('id, name, muscle_group, category, metric_type, image_urls, target_muscle, equipment')
          .is('created_by', null)
          .order('name', { ascending: true });
        if (error) throw error;
        if (cancelled || !data) return;
        const rows: ExerciseDef[] = (data as any[]).map((r) => ({
          id: r.id,
          name: r.name,
          muscle_group: r.muscle_group,
          category: r.category,
          metric_type: metricTypeOf(r),
          image_urls: r.image_urls ?? [],
          target_muscle: r.target_muscle,
          equipment: r.equipment,
        }));
        globalCatalogCache = { rows, at: Date.now() };
        writeCache('catalog', userId, rows);
        setGlobalCatalog(rows);
      } catch {
        // Offline — keep the cache-seeded catalog (or the static seed downstream).
      }
    })();
    return () => { cancelled = true; };
  }, [visible, isGuest, userId]);

  // Customs first, then the catalog base. Base = the DB global catalog once
  // loaded, else the static EXERCISE_LIBRARY (offline cold-start / guests).
  // Deduped by name (customs win) so a custom named like a global — or the dirty
  // duplicate global rows — never collide on the FlatList key.
  const library = useMemo(() => {
    const base = (!isGuest && globalCatalog.length > 0) ? globalCatalog : EXERCISE_LIBRARY;
    const merged = [...customExercises, ...base];
    const seen = new Set<string>();
    const out: ExerciseDef[] = [];
    for (const e of merged) {
      const k = e.name.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(e);
    }
    return out;
  }, [customExercises, globalCatalog, isGuest]);
  const customNames = useMemo(
    () => new Set(customExercises.map(e => e.name.toLowerCase())),
    [customExercises]
  );
  // Customs (Cardio/Other) and catalog rows mapped to "Other" aren't in the base
  // filter pills — surface any extra groups present so those rows stay reachable.
  const muscleOptions = useMemo(() => {
    const extras = [...new Set(library.map(e => e.muscle_group))]
      .filter(mg => !(MUSCLE_GROUPS as readonly string[]).includes(mg));
    return [...MUSCLE_GROUPS, ...extras];
  }, [library]);
  const equipmentOptions = useMemo(
    () => EQUIPMENT_FILTERS.filter((f) => library.some((e) => usesEquipment(e, f))),
    [library],
  );
  // Read after the slide, so the first letter typed does not wait for it.
  useEffect(() => (slid ? prepareSearch(library) : undefined), [slid, library]);
  // What they trained lately, from the workouts on this phone.
  const lastDone = useMemo(
    () => (visible ? getLocalLastDone(userId, isGuest) : new Map<string, number>()),
    [visible, userId, isGuest],
  );
  useEffect(() => {
    if (!visible) { setKbHeight(0); return; }
    const showEvt = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvt = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvt, (e) => {
      setKbHeight(keyboardCover(e));
    });
    const hideSub = Keyboard.addListener(hideEvt, () => setKbHeight(0));
    // No auto-focus: the keyboard should only come up when the user taps the
    // search bar themselves. The listeners above are attached on open, so the
    // sheet still lifts whenever that manual focus happens.
    return () => { showSub.remove(); hideSub.remove(); };
  }, [visible]);

  // Reset on every close, not just resetAndClose(): selecting an exercise
  // closes the sheet from the parent (visible -> false), which would otherwise
  // leave the previous search/filter behind for the next open.
  useEffect(() => {
    if (!visible) {
      setSearch('');
      setMuscleFilter(null);
      setToolFilter(null);
      setShowCustom(false);
      setShowTypePicker(false);
      setCustomName('');
      // The search box is uncontrolled, and useNativeSheet keeps `mounted` true
      // through the ~200ms slide-out. Reopening inside that window never
      // remounts it, so defaultValue would not reapply and the box would still
      // show the old query while `search` is ''. Clear the native text too.
      // (customName needs no equivalent: its form unmounts with showCustom.)
      searchInputRef.current?.clear();
      Keyboard.dismiss();
    }
  }, [visible]);

  const query = search.trim();
  const found = useMemo(
    () => searchExercises(query, library, { lastDone, ownNames: customNames }),
    [query, library, lastDone, customNames],
  );
  const filtered = useMemo(
    () => found.results.filter((e) =>
      (!muscleFilter || trainsGroup(e, muscleFilter)) && (!toolFilter || usesEquipment(e, toolFilter))),
    [found, muscleFilter, toolFilter],
  );
  // Nothing has this name: the button at the foot offers to make it.
  const noSuchName = query.length > 0 && (found.closest || found.results.length === 0);

  const already = selectedNames.join('\n');
  const listItems = useMemo<ListItem[]>(() => {
    const rows = filtered.map((ex) => ({ key: ex.name, ex, recent: false }));
    if (found.closest && rows.length > 0) return [{ key: 'label:closest', label: tr('CLOSEST MATCHES') }, ...rows];
    if (query || muscleFilter || toolFilter) return rows;
    const inUse = new Set(already.toLowerCase().split('\n'));
    const byName = new Map(library.map((e) => [e.name.toLowerCase(), e]));
    const recent: ListItem[] = [];
    for (const name of lastDone.keys()) {
      const ex = byName.get(name);
      if (ex && !inUse.has(name)) recent.push({ key: `recent:${ex.name}`, ex, recent: true });
      if (recent.length === MAX_RECENT) break;
    }
    if (recent.length === 0) return rows;
    return [{ key: 'label:recent', label: 'RECENT' }, ...recent, { key: 'label:all', label: tr('ALL EXERCISES') }, ...rows];
  }, [filtered, found.closest, query, muscleFilter, toolFilter, library, lastDone, already]);

  // A new search starts at its best match, not where the old list was scrolled to.
  useEffect(() => {
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, [query, muscleFilter, toolFilter]);

  const handleSelectExercise = (ex: ExerciseDef, recent: boolean) => {
    track('exercise_selected', {
      muscle_group: ex.muscle_group ?? null,
      metric_type: ex.metric_type ?? null,
      search_active: query.length > 0,
      filter_active: !!muscleFilter || !!toolFilter,
      equipment_filter: toolFilter,
      from_recent: recent,
      closest_match: found.closest,
      result_count: filtered.length,
    });
    onSelect(ex);
  };

  // Enter the custom form with fresh defaults, carrying the search text over —
  // "hey" with no matches becomes the custom exercise's prefilled name.
  const openCustomForm = () => {
    setCustomName(search.trim());
    setCustomMuscle('Other');
    setCustomCategory('Other');
    setCustomType(DEFAULT_METRIC_TYPE);
    setCustomSets('3');
    setCustomRepsMin('8');
    setCustomRepsMax('12');
    setCustomRest('90');
    setShowCustom(true);
  };

  const handleCreateCustom = () => {
    const trimmed = customName.trim();
    if (!trimmed) return;
    // Cap sets: consumers render one row per set (Array.from({ length: sets })),
    // so an unbounded paste like "9999" would freeze the workout screen.
    const sets = Math.min(MAX_CUSTOM_SETS, Math.max(1, parseInt(customSets, 10) || 3));
    const repsMin = Math.max(1, parseInt(customRepsMin, 10) || 8);
    const repsMax = Math.max(repsMin, parseInt(customRepsMax, 10) || repsMin);
    const restSeconds = Math.max(0, parseInt(customRest, 10) || 90);
    const key = trimmed.toLowerCase();
    const details = { sets, repsMin, repsMax, restSeconds };
    // If the name already lives in the merged library (customs + DB catalog +
    // static seed), hand back that canonical def. Emitting a fresh one here
    // would shadow the catalog row with a possibly different metric_type and
    // race the backend's name-uniqueness on insert.
    const existing = library.find(e => e.name.toLowerCase() === key);
    track('custom_exercise_created', {
      source: 'picker',
      was_existing: !!existing,
      muscle_group: existing?.muscle_group ?? customMuscle,
      metric_type: existing?.metric_type ?? customType,
      sets,
      is_guest: isGuest,
    });
    if (existing) {
      onSelect(existing, details);
      return;
    }
    // Optimistically remember the new custom (state + cache) so it shows on
    // the next open even before the consumer's background insert lands.
    const row: ExerciseDef = { name: trimmed, muscle_group: customMuscle, category: customCategory, metric_type: customType };
    setCustomExercises(prev => [row, ...prev]);
    if (isGuest) {
      // No Supabase insert happens downstream for guests — persist to the
      // local store so the custom survives restarts (dedupes internally).
      addGuestExercise({ name: trimmed, muscle_group: customMuscle, category: customCategory, metric_type: customType });
    } else {
      // Persist to the durable 'exercises' cache so the custom is reusable
      // offline (picker + My Exercises) before it syncs to the server.
      saveLocalCustomExercise(userId, { name: trimmed, muscle_group: customMuscle, category: customCategory, metric_type: customType });
      if (customExercisesCache && customExercisesCache.userId === userId) {
        customExercisesCache = { ...customExercisesCache, rows: [row, ...customExercisesCache.rows] };
      }
    }
    onSelect(row, details);
  };

  const resetAndClose = () => {
    setSearch('');
    setMuscleFilter(null);
    setToolFilter(null);
    setShowCustom(false);
    onClose();
  };

  // <Portal> has no onRequestClose, so wire the Android hardware back button:
  // pop the custom form back to the library first, then dismiss the sheet.
  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (showTypePicker) { setShowTypePicker(false); return true; }
      if (showCustom) { setShowCustom(false); return true; }
      resetAndClose();
      return true;
    });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, showCustom, showTypePicker]);

  return (
    <Portal>
      {mounted && (
      // collapsable={false}: see useNativeSheet, the close depends on it.
      <View collapsable={false} style={s.backdrop} pointerEvents={visible ? 'auto' : 'none'}>
        {/* Backdrop tracks `visible`, so the dim clears the moment the sheet is
            dismissed instead of lingering through the slide-out. */}
        {visible && (
          <Pressable
            style={[StyleSheet.absoluteFill, { backgroundColor: C.overlay }]}
            onPress={resetAndClose}
          />
        )}
        <Animated.View style={[s.slide, slideStyle]} pointerEvents="box-none">
        <View
          onLayout={onSheetLayout}
          style={[
            s.sheet,
            {
              backgroundColor: C.elevated,
              // Lift above the keyboard (both platforms — rendered in the app's
              // own window via <Portal>, which isn't auto-resized for the keyboard).
              marginBottom: kbHeight,
              // Clamp against the keyboard-reduced viewport too — the static
              // maxHeight: '90%' is relative to the full window, so without this
              // the lifted sheet can run off the top on smaller screens (same
              // guard analytics.tsx's BottomDrawer uses).
              maxHeight: (windowHeight - kbHeight) * 0.9,
              // Flush to the screen bottom now, so clear the gesture/nav bar.
              // Above the keyboard there is no bar, and the list needs the room.
              paddingBottom: kbHeight > 0 ? 0 : insets.bottom,
            },
          ]}
        >
          <Pressable style={{ flexShrink: 1 }}>
            <SheetHandle style={[s.handle, { backgroundColor: C.handle }]} onClose={resetAndClose} />

            {/* Header */}
            <View style={s.header}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexShrink: 1 }}>
                {showTypePicker && (
                  <TouchableOpacity
                    onPress={() => setShowTypePicker(false)}
                    style={[s.closeBtn, { backgroundColor: C.closeBtn }]}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={tr('Back to create exercise')}
                  >
                    <Icon name="arrow-left" size={15} color={C.foreground} />
                  </TouchableOpacity>
                )}
                <View style={{ flexShrink: 1 }}>
                  <Text style={[s.title, { color: C.foreground }]}>
                    {showTypePicker ? tr('Exercise Type') : showCustom ? tr('Create Exercise') : tr('Add Exercise')}
                  </Text>
                  <Text style={[s.subtitle, { color: C.mutedFg }]}>
                    {showTypePicker
                      ? tr('How is this exercise measured?')
                      : showCustom
                        ? tr('Set name, muscle group, sets & reps')
                        : tr('{n} exercises available', { n: library.length })}
                  </Text>
                </View>
              </View>
              <TouchableOpacity
                onPress={resetAndClose}
                style={[s.closeBtn, { backgroundColor: C.closeBtn }]}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={tr('Close exercise picker')}
              >
                <Icon name="x" size={15} color={C.foreground} />
              </TouchableOpacity>
            </View>

            {showTypePicker ? (
              /* ── Select Exercise Type — 8 cards, one per measurement type.
                    Picking one sets customType and returns to the custom form. ── */
              <ScrollView
                style={{ flexGrow: 0, flexShrink: 1 }}
                contentContainerStyle={{ paddingHorizontal: Spacing.xl, paddingBottom: Spacing.xl, gap: 8 }}
                showsVerticalScrollIndicator
                keyboardShouldPersistTaps="handled"
              >
                {METRIC_TYPES.map((mt) => {
                  const active = customType === mt.value;
                  return (
                    <TouchableOpacity
                      key={mt.value}
                      onPress={() => { setCustomType(mt.value); setShowTypePicker(false); }}
                      activeOpacity={0.7}
                      style={[
                        s.typeCard,
                        { borderColor: active ? C.primary : C.border, backgroundColor: active ? C.primarySubtle : C.muted },
                      ]}
                    >
                      <View style={[s.typeIcon, { backgroundColor: active ? C.primary : C.elevated }]}>
                        <Icon
                          name={mt.icon}
                          size={20}
                          color={active ? C.primaryFg : C.mutedFg}
                        />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={[s.typeCardTitle, { color: C.foreground }]}>{tr(mt.label)}</Text>
                        <Text style={[s.typeCardSub, { color: C.textMuted }]}>{tr(mt.sublabel)}</Text>
                      </View>
                      {active && <Icon name="check" size={18} color={C.primary} />}
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            ) : showCustom ? (
              /* ── Custom Exercise Form — mirrors the active workout screen's
                    "Create Exercise" sheet: wrapped chip rows, set/rep/rest
                    targets, pinned save button. ── */
              <>
                <ScrollView
                  style={{ flexGrow: 0, flexShrink: 1 }}
                  contentContainerStyle={{ paddingHorizontal: Spacing.xl, paddingBottom: Spacing.lg }}
                  showsVerticalScrollIndicator={true}
                  keyboardShouldPersistTaps="handled"
                >
                  {/* SheetTextInput, not TextInput: this sheet's state lives
                      outside its <Portal>, and a plain input here drops letters
                      on Android (see components/ui/SheetTextInput.tsx). Seeded
                      by openCustomForm before setShowCustom. */}
                  <Text style={[s.formLabel, { color: C.textDim }]}>{tr('EXERCISE NAME')}</Text>
                  <SheetTextInput
                    defaultValue={customName}
                    onChangeText={setCustomName}
                    // Exercise names are gym jargon ("Pendlay", "Zercher", "JM
                    // Press") that iOS autocorrect rewrites into dictionary
                    // words, and its replace-on-space swallows the space itself.
                    autoCorrect={false}
                    spellCheck={false}
                    autoCapitalize="words"
                    placeholder={tr('e.g. Cable Crossover')}
                    placeholderTextColor={C.textMuted}
                    style={[s.formInput, { backgroundColor: C.muted, color: C.foreground, borderColor: C.border }]}
                  />

                  {/* Muscle Group */}
                  <Text style={[s.formLabel, { color: C.textDim, marginTop: Spacing.lg }]}>{tr('MUSCLE GROUP')}</Text>
                  <MuscleGroupPicker value={customMuscle} onChange={setCustomMuscle} />

                  {/* Category */}
                  <Text style={[s.formLabel, { color: C.textDim, marginTop: Spacing.lg }]}>{tr('CATEGORY')}</Text>
                  <View style={s.chipRow}>
                    {CATEGORIES.map(cat => {
                      const active = customCategory === cat;
                      return (
                        <TouchableOpacity
                          key={cat}
                          onPress={() => setCustomCategory(cat)}
                          style={[
                            s.chip,
                            {
                              backgroundColor: active ? C.primary : C.muted,
                              borderColor: active ? C.primary : C.border,
                            },
                          ]}
                        >
                          <Text style={[s.chipText, { color: active ? C.primaryFg : C.textMuted }]}>{tr(cat)}</Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>

                  {/* Type — opens the Select Exercise Type sub-screen */}
                  <Text style={[s.formLabel, { color: C.textDim, marginTop: Spacing.lg }]}>{tr('TYPE')}</Text>
                  <TouchableOpacity
                    onPress={() => { Keyboard.dismiss(); setShowTypePicker(true); }}
                    activeOpacity={0.7}
                    style={[s.typeRow, { backgroundColor: C.muted, borderColor: C.border }]}
                  >
                    <View style={[s.typeRowIcon, { backgroundColor: C.elevated }]}>
                      <Icon name={metricTypeDef(customType).icon} size={16} color={C.mutedFg} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={[s.typeRowLabel, { color: C.foreground }]}>{metricTypeDef(customType).label}</Text>
                      <Text style={[s.typeRowSub, { color: C.textMuted }]}>{metricTypeDef(customType).sublabel}</Text>
                    </View>
                    <Icon name="chevron-right" size={18} color={C.textMuted} />
                  </TouchableOpacity>

                  {/* Sets / Rest */}
                  <View style={{ flexDirection: 'row', gap: 10, marginTop: Spacing.lg }}>
                    <View style={{ flex: 1 }}>
                      <Text style={[s.formLabel, { color: C.textDim }]}>{tr('SETS')}</Text>
                      <SheetTextInput
                        value={customSets}
                        onChangeText={setCustomSets}
                        keyboardType="number-pad"
                        style={[s.formInput, { backgroundColor: C.muted, color: C.foreground, borderColor: C.border }]}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={[s.formLabel, { color: C.textDim }]}>{tr('REST (S)')}</Text>
                      <SheetTextInput
                        value={customRest}
                        onChangeText={setCustomRest}
                        keyboardType="number-pad"
                        style={[s.formInput, { backgroundColor: C.muted, color: C.foreground, borderColor: C.border }]}
                      />
                    </View>
                  </View>

                  {/* Reps Min / Max */}
                  <View style={{ flexDirection: 'row', gap: 10, marginTop: Spacing.md }}>
                    <View style={{ flex: 1 }}>
                      <Text style={[s.formLabel, { color: C.textDim }]}>{tr('REPS MIN')}</Text>
                      <SheetTextInput
                        value={customRepsMin}
                        onChangeText={setCustomRepsMin}
                        keyboardType="number-pad"
                        style={[s.formInput, { backgroundColor: C.muted, color: C.foreground, borderColor: C.border }]}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={[s.formLabel, { color: C.textDim }]}>{tr('REPS MAX')}</Text>
                      <SheetTextInput
                        value={customRepsMax}
                        onChangeText={setCustomRepsMax}
                        keyboardType="number-pad"
                        style={[s.formInput, { backgroundColor: C.muted, color: C.foreground, borderColor: C.border }]}
                      />
                    </View>
                  </View>
                </ScrollView>

                <View style={[s.formFooter, { borderTopColor: C.borderSubtle }]}>
                  <TouchableOpacity
                    onPress={handleCreateCustom}
                    disabled={!customName.trim()}
                    style={[s.formSaveBtn, { backgroundColor: C.accent, opacity: customName.trim() ? 1 : 0.4 }]}
                  >
                    <Icon name="check" size={15} color={C.primaryFg} />
                    <Text style={[s.formSaveBtnText, { color: C.primaryFg }]}>{tr('Add Exercise')}</Text>
                  </TouchableOpacity>
                </View>
              </>
            ) : (
              /* ── Exercise Library ── */
              <>
                {/* Search */}
                <View style={[s.searchWrap, { marginHorizontal: Spacing.xl }]}>
                  <View style={[s.searchBox, { backgroundColor: C.inputBg, borderColor: C.border }]}>
                    <Icon name="search" size={14} color={C.textMuted} />
                    {/* Truly uncontrolled: no value AND no defaultValue. On
                        Android a defaultValue fed from `search` is sent down as
                        the native text on every render, and through the Portal
                        that put old text back mid-typing (see SheetTextInput). */}
                    <TextInput
                      ref={searchInputRef}
                      onChangeText={setSearch}
                      autoCorrect={false}
                      spellCheck={false}
                      autoCapitalize="none"
                      placeholder={tr('Search exercises...')}
                      placeholderTextColor={C.textMuted}
                      style={[s.searchInput, { color: C.foreground }]}
                    />
                    {/* Uncontrolled input: clearing state alone won't clear the
                        native text, so clear the input imperatively too. */}
                    {search.length > 0 && (
                      <TouchableOpacity onPress={() => { setSearch(''); searchInputRef.current?.clear(); }} hitSlop={10} accessibilityRole="button" accessibilityLabel={tr('Clear search')}>
                        <Icon name="x" size={14} color={C.textMuted} />
                      </TouchableOpacity>
                    )}
                  </View>
                </View>

                <ExerciseFilters
                  muscles={muscleOptions}
                  muscle={muscleFilter}
                  onMuscle={setMuscleFilter}
                  equipment={equipmentOptions}
                  tool={toolFilter}
                  onTool={setToolFilter}
                />

                {/* Exercise list */}
                <FlatList
                  ref={listRef}
                  data={listItems}
                  keyExtractor={(item) => item.key}
                  // Single tap selects even while the keyboard is up — without
                  // this the first tap only dismisses the keyboard.
                  keyboardShouldPersistTaps="handled"
                  style={{ maxHeight: 340 }}
                  viewabilityConfig={viewability}
                  onViewableItemsChanged={onViewable}
                  contentContainerStyle={{ paddingHorizontal: Spacing.xl, paddingBottom: 20 }}
                  renderItem={({ item: row }) => {
                    if ('label' in row) {
                      return <Text style={[s.sectionLabel, { color: C.textDim }]}>{row.label}</Text>;
                    }
                    const item = row.ex;
                    const isSelected = selectedNames.includes(item.name);
                    return (
                      <TouchableOpacity
                        onPress={() => handleSelectExercise(item, row.recent)}
                        style={[s.exerciseRow, { borderColor: C.borderSubtle }]}
                        activeOpacity={0.7}
                      >
                        {/* The form clip where there is one: it plays while on
                            screen, and a tap on it opens the big view without
                            picking the exercise. With no clip, the tile opens
                            the big view with the YouTube and Google links. */}
                        <ExerciseClipThumb
                          exercise={item}
                          subject={{ muscleGroup: item.muscle_group, from: 'picker' }}
                          size={40}
                          live={slid && onScreen.has(row.key)}
                          style={{ marginRight: 12 }}
                          fallback={
                            <View style={[s.thumb, { backgroundColor: C.muted, marginRight: 0 }]}>
                              {item.image_urls && item.image_urls[0] ? (
                                <Image source={{ uri: item.image_urls[0] }} style={s.thumbImg} resizeMode="cover" />
                              ) : (
                                <Icon name={metricTypeDef(item.metric_type).icon} size={16} color={C.textMuted} />
                              )}
                              <FormLinkMark />
                            </View>
                          }
                        />
                        <View style={s.exerciseInfo}>
                          <View style={s.exerciseNameRow}>
                            <Text style={[s.exerciseName, { color: C.foreground }]}>{item.name}</Text>
                            {customNames.has(item.name.toLowerCase()) && (
                              <View style={[s.customTag, { backgroundColor: C.primarySubtle, borderColor: C.primaryBorder }]}>
                                <Text style={[s.customTagText, { color: C.accentText }]}>{tr('Custom')}</Text>
                              </View>
                            )}
                          </View>
                          <Text style={[s.exerciseMeta, { color: C.textMuted }]}>
                            {trMuscle(item.muscle_group)} · {tr(item.category)}
                          </Text>
                          {/* The user's sticky note, so a setup they already
                              worked out is in front of them at the moment they
                              pick the exercise. One line only: the list is for
                              scanning, the full note lives in the session. */}
                          {(() => {
                            const own = noteFor(item.name);
                            return own ? (
                              <View style={s.exerciseNoteRow}>
                                <Icon name="bookmark" size={9} color={C.textMuted} />
                                <Text style={[s.exerciseNote, { color: C.mutedFg }]} numberOfLines={1}>
                                  {own}
                                </Text>
                              </View>
                            ) : null;
                          })()}
                        </View>
                        {isSelected ? (
                          <Icon name="check-circle" size={18} color={C.primary} />
                        ) : (
                          <Icon name="plus-circle" size={18} color={C.textMuted} />
                        )}
                      </TouchableOpacity>
                    );
                  }}
                  ListEmptyComponent={
                    <View style={{ alignItems: 'center', paddingVertical: 30 }}>
                      <Text style={[s.emptyText, { color: C.textMuted }]}>
                        {noSuchName
                          ? tr('Nothing called “{query}” yet. Make it your own below.', { query })
                          : tr('Nothing fits these filters.')}
                      </Text>
                      {found.results.length > 0 && (
                        <TouchableOpacity
                          onPress={() => { setMuscleFilter(null); setToolFilter(null); }}
                          hitSlop={10}
                          accessibilityRole="button"
                          style={{ marginTop: 10 }}
                        >
                          <Text style={[s.clearFilters, { color: C.foreground }]}>{tr('Clear filters')}</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  }
                />

                {/* Create custom button */}
                <View style={{ paddingHorizontal: Spacing.xl, paddingBottom: kbHeight > 0 ? 10 : 30 }}>
                  <TouchableOpacity
                    onPress={openCustomForm}
                    style={[s.customBtn, { borderColor: C.primaryBorder, backgroundColor: C.primarySubtle }]}
                  >
                    <Icon name="edit-3" size={14} color={C.accentText} />
                    <Text style={[s.customBtnText, { color: C.accentText }]} numberOfLines={1}>
                      {noSuchName ? tr('Create “{query}”', { query }) : tr('Create Custom Exercise')}
                    </Text>
                  </TouchableOpacity>
                </View>
              </>
            )}
          </Pressable>
        </View>
        </Animated.View>
      </View>
      )}
    </Portal>
  );
}

const s = StyleSheet.create({
  backdrop: { flex: 1 },
  slide: { flex: 1, justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '90%' },
  handle: { width: 40, height: 4, borderRadius: 2, alignSelf: 'center', marginTop: 12, marginBottom: 4 },
  header: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: Spacing.xl, paddingVertical: Spacing.lg },
  title: { fontSize: FontSize.lg, fontWeight: FontWeight.bold },
  subtitle: { fontSize: FontSize.sm, marginTop: 2 },
  closeBtn: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  // Custom form — values copied from the active workout screen's
  // "Create Exercise" sheet so the two read as the same surface.
  formLabel: { fontSize: 10, fontWeight: FontWeight.semibold, textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 6 },
  formInput: { height: 44, paddingHorizontal: Spacing.md, borderRadius: Radius.lg, borderWidth: 1, fontSize: FontSize.base, fontWeight: FontWeight.semibold },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: Radius.full, borderWidth: 1 },
  chipText: { fontSize: 11, fontWeight: FontWeight.semibold },
  // Type row (in the custom form) + the Select Exercise Type cards.
  typeRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, paddingVertical: 10, borderRadius: Radius.lg, borderWidth: 1 },
  typeRowIcon: { width: 28, height: 28, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  typeRowLabel: { fontSize: FontSize.base, fontWeight: FontWeight.semibold },
  typeRowSub: { fontSize: FontSize.sm, marginTop: 1 },
  typeCard: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 14, paddingVertical: 14, borderRadius: Radius.xl, borderWidth: 1 },
  typeIcon: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  typeCardTitle: { fontSize: FontSize.base, fontWeight: FontWeight.semibold },
  typeCardSub: { fontSize: FontSize.sm, marginTop: 2 },
  formFooter: { paddingHorizontal: Spacing.xl, paddingTop: Spacing.md, borderTopWidth: 1 },
  formSaveBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, height: 48, borderRadius: Radius.xl },
  formSaveBtnText: { fontSize: FontSize.base, fontWeight: FontWeight.bold, color: Colors.primaryFg },
  searchWrap: { marginBottom: 10 },
  searchBox: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: Radius.lg, paddingHorizontal: 12, paddingVertical: 10 },
  searchInput: { flex: 1, fontSize: FontSize.base, padding: 0 },
  sectionLabel: { fontSize: 10, fontWeight: FontWeight.semibold, letterSpacing: 0.6, marginTop: 12 },
  exerciseRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, borderBottomWidth: 1 },
  thumb: { width: 40, height: 40, borderRadius: 8, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', marginRight: 12 },
  thumbImg: { width: '100%', height: '100%' },
  exerciseInfo: { flex: 1 },
  exerciseNameRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  exerciseName: { fontSize: FontSize.base, fontWeight: FontWeight.medium, flexShrink: 1 },
  customTag: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: Radius.full, borderWidth: 1 },
  customTagText: { fontSize: 10, fontWeight: FontWeight.semibold },
  exerciseMeta: { fontSize: FontSize.sm, marginTop: 2 },
  exerciseNoteRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 3 },
  exerciseNote: { flex: 1, fontSize: FontSize.xs },
  emptyText: { fontSize: FontSize.sm, textAlign: 'center' },
  clearFilters: { fontSize: FontSize.sm, fontWeight: FontWeight.semibold },
  customBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 14, paddingHorizontal: Spacing.lg, borderRadius: Radius.xl, borderWidth: 1 },
  customBtnText: { fontSize: FontSize.base, fontWeight: FontWeight.semibold, flexShrink: 1 },
});
