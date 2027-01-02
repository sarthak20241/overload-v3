/**
 * Food search — full screen (MyFitnessPal model, not a drawer).
 *
 * Arrived at from a meal's "Add" on the day view. Header carries a meal selector
 * so you can retarget without going back. Empty query shows the user's Recents
 * (global — no regional seed); typing hits the relevance-ranked catalog
 * (search_foods_smart RPC). A row's "+" quick-logs the portion it shows and keeps
 * you here for multi-add; tapping the row opens the full food detail to choose a
 * portion. Calm/mature system: Inter, tabular figures, lime only on the action.
 *
 * Signed in, the screen leads with Drona: the search bar is his box (the
 * Nutrition food box's field and round mic-or-send button), a "Snap your
 * meal" row sits under it where photos are on, and the recents and catalog
 * rows are labelled as the second way ("Or pick ..."). Users were opening this screen
 * from "Add to breakfast" and searching the catalog one food at a time.
 *
 * Signed in, anything typed also gets a "Log it with Drona" row pinned above
 * the results (the keyboard's send does the same): the sentence goes to the
 * Nutrition food box with this meal and day (lib/pendingParse), so a user who
 * came in by hand finds the AI log without leaving the place they looked. The
 * row carries its own Quick / Precise switch: it is the same sticky pick as
 * the food box's mode chip (lib/parseSpeed), set from where the log is sent.
 *
 * Foods the user logged before (by hand or with Drona) match first, tagged, at
 * last time's portion (lib/yourFoods): most of a diary has no catalog row, so
 * the catalog alone could not find the food they eat every day.
 *
 * An amount in the search ("2 roti", "20g gajak") is not searched for: each row
 * shows that much of its food, and "+" logs exactly what the row says
 * (lib/foodQuery). Near misses sit last, under "Close matches".
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, TextInput, Pressable, FlatList, StyleSheet, Keyboard, Platform,
} from 'react-native';
import * as Application from 'expo-application';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, type IconName } from '@/components/ui/Icon';
import { router } from 'expo-router';
import { useFocusEffect } from '@/hooks/useFocusEffect';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useTheme } from '@/hooks/useTheme';
import { useUnits } from '@/hooks/useBasicInfo';
import { HeroWash } from '@/components/ui/HeroWash';
import { PageSheet } from '@/components/ui/PageSheet';
import { Colors, Spacing, Radius, FontSize, FontWeight, LetterSpacing, Shadow } from '@/constants/theme';
import { getFlagVariant, track } from '@/lib/analytics';
import { useSupabaseClient } from '@/lib/supabase';
import { useClerkUser } from '@/hooks/useClerkUser';
import {
  searchCatalog, recentFoods, loadYourFoods, logFood, foodOutbox, getLogMeal, setLogMeal, getLogDate, setQuickAddSeed, ymd,
  listSavedMeals, logSavedMeal, setBuilderMeal,
  type PickerFood, type SavedMeal,
} from '@/lib/dietData';
import { defaultServing, formatServing, resolveBaseAmount, searchFoods, type MealType } from '@/lib/foods';
import { isWeight, portionFor, readFoodQuery } from '@/lib/foodQuery';
import { matchYourFoods, mergeYourFoods, portionText, yourFoodKey, type YourFood } from '@/lib/yourFoods';
import { haptics } from '@/lib/haptics';
import { dronaLogText, searchPlaceholder, setPendingParse } from '@/lib/pendingParse';
import { createSearchLog, type SearchLog } from '@/lib/foodSearchLog';
import { FOOD_PHOTO_FLAG, photoButtonShows } from '@/lib/foodPhoto';
import { roundSlot } from '@/lib/foodBoxRow';
import { MicButton, useMicAvailable } from '@/components/voice/MicButton';
import { useMicDraft } from '@/components/voice/useMicDraft';
import { DronaMark } from '@/components/coach/DronaMark';
import { getParseSpeed, setParseSpeed, peekParseSpeed, effectiveParseSpeed, parseSpeedChoices, DEFAULT_PARSE_SPEED, PARSE_SPEED_COPY, type ParseSpeed } from '@/lib/parseSpeed';
import { useAutoMode } from '@/hooks/useAutoMode';
import { getAutoLog } from '@/lib/autoLog';
import { useCoachAccess } from '@/hooks/useCoachAccess';
import { OrbLoader } from '@/components/ui/OrbLoader';
import { BackSwipeScroll, EdgeBackStrip } from '@/components/coach/EdgeSwipeBack';
import { tr } from '@/lib/i18n';

type SearchTab = 'all' | 'meals';
/** 'quick' is not a pane — it opens the Quick add screen and the row stays on
 *  whichever tab you were reading. It sits with the others because that is where
 *  the eye looks for "the other way to log", not above the list as a wide banner. */
type TabKey = SearchTab | 'quick';
const TABS: { key: TabKey; label: string }[] = [
  { key: 'all', label: tr('All') },
  { key: 'meals', label: tr('My Meals') },
  { key: 'quick', label: tr('Quick add') },
];

const MEALS: { type: MealType; label: string; icon: IconName }[] = [
  { type: 'breakfast', label: tr('Breakfast'), icon: 'sunrise' },
  { type: 'lunch', label: tr('Lunch'), icon: 'sun' },
  { type: 'dinner', label: tr('Dinner'), icon: 'sunset' },
  { type: 'snack', label: tr('Snacks'), icon: 'apple' },
];
const labelOf = (m: MealType) => MEALS.find((x) => x.type === m)?.label ?? tr('Meal');
const round = (n: number) => Math.round(n);

/** Their own foods for what is typed: "5 star" as it is, then without the amount. */
function yoursFor(foods: YourFood[], query: string): YourFood[] {
  const q = readFoodQuery(query);
  const asTyped = matchYourFoods(foods, q.raw);
  if (!q.amount) return asTyped;
  return [...asTyped, ...matchYourFoods(foods, q.words).filter((f) => !asTyped.includes(f))].slice(0, 8);
}

export default function FoodSearchScreen() {
  const { C } = useTheme();
  const { food: foodUnit } = useUnits();
  const insets = useSafeAreaInsets();
  const supabase = useSupabaseClient();
  const { isSignedIn } = useClerkUser();

  const [meal, setMeal] = useState<MealType>(getLogMeal());
  const [mealOpen, setMealOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<SearchTab>('all');
  const [savedMeals, setSavedMeals] = useState<SavedMeal[]>([]);

  // The tier and "Just log it" the Drona row will run with, read the same way
  // Nutrition reads them (stored pick, degraded by live entitlement), so the
  // row never names a mode the parse then does not use.
  const [pickedSpeed, setPickedSpeed] = useState<ParseSpeed>(DEFAULT_PARSE_SPEED);
  const [autoLog, setAutoLogOn] = useState(false);
  const { access: coachAccess } = useCoachAccess();
  const canUsePrecise = coachAccess.state === 'paid' || coachAccess.state === 'trialing';
  const canUseAuto = useAutoMode(!!isSignedIn);
  const runningSpeed = effectiveParseSpeed(pickedSpeed, canUsePrecise, canUseAuto);

  // Re-sync the target meal from the store + clear the stale query each time this
  // retained Tabs screen is reopened (focus fires reliably even when router params
  // go stale — which was making every food log land in breakfast). Also reload
  // saved meals so one just created in the builder shows up on return.
  useFocusEffect(
    useCallback(() => {
      setMeal(getLogMeal());
      setQuery('');
      setTab('all'); // retained Tabs screen: reset to the catalog every reopen (deterministic)
      if (supabase) listSavedMeals(supabase).then(setSavedMeals).catch(() => {});
      refreshYourFoods();
      // The tier may have changed on Nutrition since the last visit. The
      // in-memory pick first: a storage read resolving late could undo a tap
      // made on this screen in the meantime.
      const known = peekParseSpeed();
      if (known) setPickedSpeed(known);
      else getParseSpeed().then((v) => setPickedSpeed(peekParseSpeed() ?? v));
      getAutoLog().then(setAutoLogOn);
    }, [supabase]),
  );
  const [results, setResults] = useState<PickerFood[]>([]);
  const [yourFoods, setYourFoods] = useState<YourFood[]>([]);
  // Read by the search effect, which runs on the query alone.
  const yourFoodsNow = useRef<YourFood[]>([]);
  yourFoodsNow.current = yourFoods;
  // food_searched goes out once per search they stopped on, with its words
  // (lib/foodSearchLog), not once per 140 ms search while they type.
  const searchLogRef = useRef<SearchLog | null>(null);
  if (!searchLogRef.current) searchLogRef.current = createSearchLog((p) => track('food_searched', p));
  const searchLog = searchLogRef.current;
  // Leaving the screen sends the search they were on.
  useFocusEffect(useCallback(() => () => searchLog.flush(), [searchLog]));
  // Focus and a quick add can both reload the list; only the latest read lands.
  const yourFoodsRead = useRef(0);
  function refreshYourFoods() {
    const n = ++yourFoodsRead.current;
    loadYourFoods(supabase).then((f) => { if (n === yourFoodsRead.current) setYourFoods(f); }).catch(() => {});
  }
  // null until the first read is back: "No recent foods yet" is a claim, and it
  // must not show before we looked.
  const [recents, setRecents] = useState<PickerFood[] | null>(null);
  const [searching, setSearching] = useState(false);
  // The add shows at once, so a row has no "wait" look. Only a double tap by
  // accident is stopped: the same row, again, inside 400 ms.
  const lastTap = useRef({ key: '', at: 0 });
  function isDoubleTap(key: string): boolean {
    const last = lastTap.current;
    const now = Date.now();
    if (last.key === key && now - last.at < 400) return true;
    lastTap.current = { key, at: now };
    return false;
  }
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let on = true;
    if (!supabase) return;
    recentFoods(supabase, 20).catch(() => []).then((r) => { if (on) setRecents(r); });
    return () => { on = false; };
  }, [supabase]);

  useEffect(() => {
    const qq = query.trim();
    searchLog.typing(qq);
    if (!qq) { setResults([]); setSearching(false); return; }
    setSearching(true);
    let cancelled = false;
    const t = setTimeout(async () => {
      // Paint the offline staple matches instantly (no network wait); the full
      // catalog (the RPC, now trigram-indexed) replaces them a moment later.
      const bundled = searchFoods(readFoodQuery(qq).words);
      if (!cancelled && bundled.length > 0) { setResults(bundled); setSearching(false); }
      try {
        const r = await searchCatalog(supabase, qq);
        if (!cancelled) {
          setResults(r);
          // Waits until they stop typing (lib/foodSearchLog). Searches that
          // found nothing, with their words, are the catalog's gap list.
          searchLog.finished({
            query: qq, resultCount: r.length, bundledCount: bundled.length,
            closeCount: r.filter((f) => f.close).length,
            yoursCount: yoursFor(yourFoodsNow.current, qq).length, tab,
          });
        }
      } finally {
        // Always clear the spinner, even if searchCatalog rejects — otherwise
        // the search stays stuck "searching…" for the rest of the session.
        if (!cancelled) setSearching(false);
      }
    }, 140);
    return () => { cancelled = true; clearTimeout(t); };
  }, [query, supabase]);

  useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current); }, []);

  const showingRecents = query.trim().length === 0;
  // The user's own foods match on the device at once, ahead of the catalog,
  // which arrives after the debounce and drops the copies shown here.
  const mine = useMemo(() => yoursFor(yourFoods, query), [yourFoods, query]);
  const data: PickerFood[] = showingRecents ? recents ?? [] : mergeYourFoods(mine, results);
  // Where the near misses begin, or -1.
  const closeStarts = showingRecents ? -1 : data.findIndex((f) => f.close);
  const typed = useMemo(() => readFoodQuery(query), [query]);

  /** What a row shows and "+" logs: the amount typed, else last time's portion
   *  of their own food, else the food's usual one. */
  function rowPortion(item: PickerFood): { food: PickerFood; quantity: number; label: string; grams: number; typed: boolean } {
    const food = item.servings.length ? item : { ...item, servings: [defaultServing(item)] };
    let p = portionFor(food, typed);
    if (!p.typed && item.yours) p = { quantity: item.yours.quantity, label: item.yours.servingLabel, typed: false };
    const grams = resolveBaseAmount(food, p.label, p.quantity);
    if (grams != null) return { food, ...p, grams };
    const ds = defaultServing(food);
    return { food, quantity: 1, label: ds.label, grams: ds.grams, typed: false };
  }
  // What the Drona row would send, or null when it is hidden: guests (parse
  // needs a session, so it would 401), the My Meals tab, and a query too short
  // to be a meal. A single food name still gets the row; picking is the user's.
  const canAskDrona = !!isSignedIn && tab === 'all';
  const dronaOffer = canAskDrona ? dronaLogText(query) : null;
  const inputRef = useRef<TextInput>(null);

  // Drona's box carries the Nutrition food box's round button (lib/foodBoxRow):
  // the mic while empty, send with text. The camera is a row of its own under
  // the field. Same gates as there, so neither shows where it could not work.
  const [photoFlag, setPhotoFlag] = useState<string | null>(null);
  // Only a signed-in user can see the camera, so a guest never asks for the
  // flag. Read on every focus, not once: this is a retained Tabs screen, and
  // a first read that timed out (it falls back to 'off') would hide the
  // "Snap your meal" row until the app restarts. The last value stays on
  // screen while the new read runs, so the row does not blink.
  useFocusEffect(
    useCallback(() => {
      if (!isSignedIn) return;
      let alive = true;
      void getFlagVariant(FOOD_PHOTO_FLAG, 'off').then((r) => { if (alive) setPhotoFlag(r.variant); });
      return () => { alive = false; };
    }, [isSignedIn]),
  );
  const showPhoto = canAskDrona && photoButtonShows({
    flag: photoFlag, os: Platform.OS, version: Application.nativeApplicationVersion, dev: __DEV__,
    signedIn: !!isSignedIn, busy: false,
  });
  const micAvailable = useMicAvailable();
  const [micBusy, setMicBusy] = useState(false);
  const draft = useMicDraft(query, setQuery); // the words as they talk
  const rowSlot = canAskDrona
    ? roundSlot({ hasText: query.trim().length > 0, micAvailable, micBusy })
    : 'send';
  // The camera screen hands its photos to Nutrition and goes back one screen,
  // so Nutrition goes under it first: Send (or Cancel) lands on the diary,
  // where the meal card shows, with this meal and day.
  function openPhoto() {
    track('meal_photo_opened', { from: 'food_search' });
    Keyboard.dismiss();
    setLogMeal(meal);
    router.navigate('/nutrition');
    router.push({ pathname: '/food-photo', params: { meal, day: ymd(getLogDate()) } });
  }

  const keyOf = (f: PickerFood, i: number) => `${f.id ?? f.name}-${i}`;

  function openDetail(food: PickerFood) {
    Keyboard.dismiss();
    searchLog.flush();
    const p = rowPortion(food);
    track('food_picked', { action: 'open_detail', from: showingRecents ? 'recents' : 'results', meal, has_food_id: !!food.id, yours: !!food.yours, close: !!food.close, typed_amount: p.typed });
    setLogMeal(meal); // detail reads the target meal from the store on focus
    // A row with no portions yet shows "100 g"; detail loads the real ones, so
    // it must not be told to open at 100 g.
    const keep = p.typed || !!food.yours || food.servings.length > 0;
    router.push({
      pathname: '/food-detail',
      // Explicitly blank the AI params: /food-detail is a retained route, so a
      // prior "Ask Drona" visit's source/assumption would otherwise linger and
      // wrongly badge + AI-log this plain catalog tap.
      // qty/unit: detail opens at the portion the row shows.
      params: {
        // key/ids only serve the merge here; leave them out of the route param.
        meal, food: encodeURIComponent(JSON.stringify({ ...food, key: undefined, ids: undefined })), source: '', assumption: '',
        qty: keep ? String(p.quantity) : '', unit: keep ? p.label : '',
      },
    });
  }

  function openBuilder() {
    Keyboard.dismiss();
    setLogMeal(meal);
    setBuilderMeal(null); // blank form — the builder reads this on focus, not params
    router.push({ pathname: '/meal-builder', params: { meal } });
  }

  // Nothing in the catalog, nothing to ask Drona about: the user already knows
  // the calories. Carries the current query as the title so a search that came
  // up empty is not typed twice.
  function openQuickAdd(from: 'tab' | 'no_match') {
    Keyboard.dismiss();
    searchLog.flush();
    track('quick_add_opened', { from, meal, query_length: query.trim().length });
    setLogMeal(meal);
    setQuickAddSeed(query.trim());
    router.push({ pathname: '/quick-add', params: { meal } });
  }

  // The whole sentence goes to Drona instead of one catalog row. Nutrition owns
  // the review card (streaming, corrections, the tier, "Just log it"), so this
  // screen does not build a second one: it leaves the words, the meal and the
  // day in lib/pendingParse and goes back; Nutrition takes them once on focus.
  // The day is the one a catalog log from here would land on (getLogDate), so
  // both ways of logging agree when the diary is on another day.
  function logWithDrona(from: 'row' | 'keyboard') {
    const text = dronaOffer;
    if (!text) return;
    Keyboard.dismiss();
    haptics.tick();
    searchLog.flush();
    track('food_search_ai_log', {
      meal, query_len: text.length, from, tier: runningSpeed, result_count: results.length,
    });
    setPendingParse({ text, meal, day: getLogDate() });
    router.navigate('/nutrition');
  }
  // The row's switch writes the same sticky pick the food box's sheet does;
  // Nutrition reads it back on focus, before it runs the hand-off. A locked
  // Precise opens the upgrade screen and leaves the pick alone, as the sheet's.
  function pickSpeed(v: ParseSpeed) {
    if (v === 'precise' && !canUsePrecise) {
      haptics.tick();
      track('upgrade_prompt_tapped', { feature: 'parse_tier', tier: v, from: 'food_search' });
      Keyboard.dismiss();
      router.push({ pathname: '/upgrade', params: { context: 'pro_feature' } });
      return;
    }
    // Against the stored pick, not the running one: a lapsed Precise pick
    // runs as Quick, and tapping Quick must still replace what is stored.
    if (v === pickedSpeed) return;
    haptics.selection();
    track('parse_tier_changed', { from: pickedSpeed, to: v, screen: 'food_search' });
    setPickedSpeed(v);
    void setParseSpeed(v);
  }
  async function quickAdd(food: PickerFood, key: string) {
    if (!supabase || isDoubleTap(key)) return;
    searchLog.flush();
    const p = rowPortion(food);
    track('food_picked', { action: 'quick_add', from: showingRecents ? 'recents' : 'results', meal, has_food_id: !!food.id, yours: !!food.yours, close: !!food.close, typed_amount: p.typed });
    try {
      const { error, ids } = await logFood(supabase, { mealType: meal, food: p.food, servingLabel: p.label, quantity: p.quantity });
      if (error) { haptics.warning(); return; }
      haptics.success();
      setToast(tr('Added to {meal}', { meal: labelOf(meal) }));
      if (toastTimer.current) clearTimeout(toastTimer.current);
      toastTimer.current = setTimeout(() => setToast(null), 1600);
      // Both lists come from the diary, so they wait for the save. The row does not.
      void foodOutbox.settled(ids ?? [], 10_000)
        .then(() => recentFoods(supabase, 20))
        .then((r) => { setRecents(r); refreshYourFoods(); })
        .catch(() => {});
    } catch {
      haptics.warning();
    }
  }

  // One-tap log a saved meal into the target meal (MFP "My Meals" +), then return
  // to the diet day view — same as logging a single food from food-detail.
  async function logSaved(m: SavedMeal, key: string) {
    if (!supabase || isDoubleTap(key)) return;
    try {
      const { error } = await logSavedMeal(supabase, m, meal, 1, undefined, 'search_tab');
      if (error) { haptics.warning(); return; }
      haptics.success();
      router.navigate('/nutrition');
    } catch {
      haptics.warning();
    }
  }

  // Tap a saved meal's row → open it in the builder to edit or log (detail view).
  function openEditMeal(m: SavedMeal) {
    Keyboard.dismiss();
    setLogMeal(meal); // the builder's "Log" writes to this section
    setBuilderMeal(m); // edit mode — via the store, because builder params go stale
    router.push({ pathname: '/meal-builder', params: { meal } });
  }

  const savedFiltered = savedMeals.filter((m) => {
    const q = query.trim().toLowerCase();
    return !q || m.name.toLowerCase().includes(q);
  });

  const s = makeStyles(C);

  const renderSaved = ({ item }: { item: SavedMeal }) => {
    const key = `saved-${item.id}`;
    return (
      <View style={s.row}>
        {/* Tap the row → open the meal to edit or log; tap + → quick-log it. */}
        <Pressable style={{ flex: 1, paddingRight: Spacing.md }} onPress={() => openEditMeal(item)} android_ripple={{ color: C.surfaceHover }}>
          <Text style={s.rowName} numberOfLines={2}>{item.name}</Text>
          <Text style={s.rowMeta}>
            {round(item.kcal)}{' '}{tr('cal')}<Text style={s.rowDot}>  ·  </Text>
            {(item.items.length === 1 ? tr('{n} item', { n: item.items.length }) : tr('{n} items', { n: item.items.length }))}
          </Text>
          <View style={s.rowMacros}>
            <Text style={[s.macro, { color: C.macro.protein }]}>{round(item.protein_g)}<Text style={s.macroU}> {tr('P||protein')}</Text></Text>
            <Text style={[s.macro, { color: C.macro.carbs }]}>{round(item.carb_g)}<Text style={s.macroU}> {tr('C||carbs')}</Text></Text>
            <Text style={[s.macro, { color: C.macro.fat }]}>{round(item.fat_g)}<Text style={s.macroU}> {tr('F||fat')}</Text></Text>
          </View>
        </Pressable>
        <Pressable
          onPress={() => logSaved(item, key)}
          hitSlop={10}
          style={[s.addBtn, { borderColor: C.primaryBorder, backgroundColor: C.primarySubtle }]}
        >
          <Icon name="plus" size={18} color={C.accentText} />
        </Pressable>
      </View>
    );
  };

  const renderItem = ({ item, index }: { item: PickerFood; index: number }) => {
    const yours = item.yours;
    const p = rowPortion(item);
    const portion = isWeight(p.label) ? formatServing(p.quantity, p.label, foodUnit)
      : portionText({ quantity: p.quantity, servingLabel: p.label });
    const f = p.grams / 100;
    // Most names already carry the brand.
    const brand = item.brand && !yourFoodKey(item.name).includes(yourFoodKey(item.brand)) ? item.brand : null;
    const kc = item.kcal * f;
    const key = keyOf(item, index);
    // Under Drona's box, with words typed, "Log" is the one bright control:
    // the rows' plus buttons go quiet so the list reads as the second way.
    const quiet = canAskDrona && !showingRecents;
    // The user's own foods come first (mergeYourFoods); the catalog rows
    // after them get their own label.
    const catalogStarts = quiet && mine.length > 0 && index === mine.length;
    const head = index === closeStarts ? tr('Close matches') : catalogStarts ? tr('From the catalog') : null;
    return (
      <>
      {head && (
        <View style={s.listHead}>
          <Text style={s.listHeadTxt}>{head}</Text>
        </View>
      )}
      <Pressable style={s.row} onPress={() => openDetail(item)} android_ripple={{ color: C.surfaceHover }}>
        <View style={{ flex: 1, paddingRight: Spacing.md }}>
          <Text style={s.rowName} numberOfLines={2}>{item.name}</Text>
          <Text style={s.rowMeta}>{round(kc)}{' '}{tr('cal')}<Text style={s.rowDot}>  ·  </Text>{portion}{brand && <><Text style={s.rowDot}>  ·  </Text>{brand}</>}</Text>
          {yours && (
            <View style={s.tags}>
              <Text style={[s.tag, { color: C.textMuted, borderColor: C.border }]}>{tr('You logged this')}</Text>
              {yours.estimate && (
                <Text style={[s.tag, { color: C.textMuted, borderColor: C.border }]}>{tr('Estimate')}</Text>
              )}
            </View>
          )}
          <View style={s.rowMacros}>
            <Text style={[s.macro, { color: C.macro.protein }]}>{round(item.protein_g * f)}<Text style={s.macroU}> {tr('P||protein')}</Text></Text>
            <Text style={[s.macro, { color: C.macro.carbs }]}>{round(item.carb_g * f)}<Text style={s.macroU}> {tr('C||carbs')}</Text></Text>
            <Text style={[s.macro, { color: C.macro.fat }]}>{round(item.fat_g * f)}<Text style={s.macroU}> {tr('F||fat')}</Text></Text>
          </View>
        </View>
        <Pressable
          onPress={() => quickAdd(item, key)}
          hitSlop={10}
          style={[s.addBtn, quiet
            ? { borderColor: C.border, backgroundColor: 'transparent' }
            : { borderColor: C.primaryBorder, backgroundColor: C.primarySubtle }]}
        >
          <Icon name="plus" size={18} color={quiet ? C.textSecondary : C.accentText} />
        </Pressable>
      </Pressable>
      </>
    );
  };

  return (
    <View style={[s.root, { backgroundColor: C.background, paddingTop: insets.top }]}>
      <HeroWash />
      {/* Header with meal selector */}
      {/* iOS has no swipe back on a tab route: this strip gives one. */}
      <EdgeBackStrip onBack={() => router.navigate('/nutrition')} />
      <View style={s.header}>
        {/* Back returns to the diet day view. The (app) group is a Tabs navigator,
            so router.back() pops to the previously focused tab (the Dashboard);
            navigate() jumps straight to the nutrition tab. */}
        <Pressable onPress={() => router.navigate('/nutrition')} hitSlop={12} style={s.back}>
          <Icon name="chevron-left" size={24} color={C.foreground} />
        </Pressable>
        <Pressable style={s.mealSel} onPress={() => setMealOpen((o) => !o)} hitSlop={8}>
          <Text style={s.mealSelTxt}>{tr('Add to {meal}', { meal: labelOf(meal) })}</Text>
          <Icon name={mealOpen ? 'chevron-up' : 'chevron-down'} size={16} color={C.textMuted} />
        </Pressable>
        <View style={s.back} />
      </View>

      {mealOpen && (
        <Animated.View entering={FadeIn.duration(140)} exiting={FadeOut.duration(120)} style={s.mealChips}>
          {MEALS.map((m) => {
            const active = m.type === meal;
            return (
              <Pressable
                key={m.type}
                onPress={() => { setMeal(m.type); setLogMeal(m.type); setMealOpen(false); haptics.tick(); }}
                style={[s.mealChip, { borderColor: active ? C.primary : C.border, backgroundColor: active ? C.primary : 'transparent' }]}
              >
                <Icon name={m.icon} size={12} color={active ? C.primaryFg : C.textSecondary} />
                <Text style={[s.mealChipTxt, { color: active ? C.primaryFg : C.textSecondary }]}>{m.label}</Text>
              </Pressable>
            );
          })}
        </Animated.View>
      )}

      {canAskDrona ? (
        // Drona's box. The search bar IS the AI log here, so it takes the same
        // shape as the Nutrition food box (one field, a hairline accent edge,
        // one round mic-or-send button): a user learns one control. No card
        // around it: a box inside a box read as heavy.
        <View style={s.ai}>
          {/* Says whose box this is before a letter is typed. */}
          <Text style={s.aiEyebrow}>{tr('Log with Drona AI')}</Text>
          <View style={[s.aiField, { backgroundColor: C.inputBg, borderColor: C.primaryBorder }]}>
            {/* Drona's face where a search box has its magnifier: the same
                mark as his line on the Nutrition screen. */}
            <View style={[s.aiMark, { backgroundColor: C.primarySubtle }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <DronaMark size={12} state="static" />
            </View>
            <TextInput
              ref={inputRef}
              value={draft.value}
              onChangeText={draft.onChangeText}
              placeholder={searchPlaceholder(tab, true)}
              placeholderTextColor={C.textSecondary}
              style={s.aiInput}
              autoCorrect={false}
              autoCapitalize="none"
              // A meal is a sentence: the box wraps and grows (to five lines,
              // then scrolls) so every word stays in view to edit.
              multiline
              // The keyboard's return key is the send, never a new line. Set
              // from the start: iOS does not redraw the key while the keyboard
              // is up.
              returnKeyType="send"
              submitBehavior="submit"
              onSubmitEditing={() => { if (!draft.drafting) logWithDrona('keyboard'); }}
              autoFocus
            />
            {query.length > 0 && !micBusy && (
              <Pressable onPress={() => setQuery('')} hitSlop={8} style={s.aiClear} accessibilityRole="button" accessibilityLabel={tr('Clear')}>
                <Icon name="x" size={16} color={C.textMuted} />
              </Pressable>
            )}
            {rowSlot === 'mic' ? (
              <MicButton
                purpose="food"
                size={32}
                fill={C.accentText}
                onBusyChange={setMicBusy}
                onLive={draft.onLive}
                onText={draft.onText}
              />
            ) : (
              <Pressable
                onPress={() => (dronaOffer ? logWithDrona('row') : inputRef.current?.focus())}
                hitSlop={8}
                // With words in the box the button says what it does: this is
                // the AI log, not a search of the rows below.
                style={[
                  s.aiSend, dronaOffer ? s.aiSendWide : s.aiSendRound, { backgroundColor: C.accentText },
                  // One letter is not yet a meal to send: dimmed, so it does
                  // not read as a send that does nothing.
                  query.trim().length > 0 && !dronaOffer && { opacity: 0.4 },
                ]}
                accessibilityRole="button"
                accessibilityState={{ disabled: query.trim().length > 0 && !dronaOffer }}
                accessibilityLabel={dronaOffer ? tr('Log {dronaOffer} with Drona AI. {title} mode.', { dronaOffer, title: PARSE_SPEED_COPY[runningSpeed].title }) : tr('Type what you ate')}
              >
                {dronaOffer && <Text style={[s.aiSendTxt, { color: C.background }]}>{tr('Log')}</Text>}
                <Icon name="arrow-up" size={dronaOffer ? 14 : 17} color={C.background} />
              </Pressable>
            )}
          </View>
          {dronaOffer ? (
            // The modes, right under the words they apply to, with the picked
            // mode's one line beside it. Three modes fill a narrow phone, so
            // with Auto the line goes under them.
            <View style={[s.aiFoot, canUseAuto && s.aiFootTall]}>
              <View style={[s.modeTrack, { borderColor: C.border }]} accessibilityRole="radiogroup">
                {parseSpeedChoices(canUseAuto).map((key) => {
                  const locked = key === 'precise' && !canUsePrecise;
                  const on = key === runningSpeed;
                  const copy = PARSE_SPEED_COPY[key];
                  return (
                    <Pressable
                      key={key}
                      onPress={() => pickSpeed(key)}
                      hitSlop={{ top: 8, bottom: 8 }}
                      style={[s.modeSeg, on && { backgroundColor: C.muted }]}
                      accessibilityRole={locked ? 'button' : 'radio'}
                      accessibilityState={locked ? undefined : { selected: on }}
                      accessibilityLabel={locked ? tr('{title}. {sub} Overload Pro.', { title: copy.title, sub: copy.sub }) : `${copy.title}. ${copy.sub}`}
                      accessibilityHint={locked ? tr('Opens the upgrade screen') : undefined}
                    >
                      <Text maxFontSizeMultiplier={1.3} style={[s.modeTxt, { color: on ? C.foreground : C.textMuted }]}>{copy.title}</Text>
                      {locked && <Text maxFontSizeMultiplier={1.3} style={[s.modePro, { color: C.accentText }]}>{tr('PRO')}</Text>}
                    </Pressable>
                  );
                })}
              </View>
              <Text style={[s.aiSub, !canUseAuto && { flex: 1, textAlign: 'right' }]} numberOfLines={2}>
                {autoLog ? tr('Goes straight into your diary.') : PARSE_SPEED_COPY[runningSpeed].sub}
              </Text>
            </View>
          ) : (
            <>
              <Text style={s.aiSub}>{tr('Type the whole meal. Drona AI works out the calories.')}</Text>
              {/* The photo way in, said in words: an icon alone was easy to
                  miss. Only where meal photos are on; gone once there are
                  words, since a photo starts a meal. */}
              {showPhoto && (
                <Pressable
                  onPress={openPhoto}
                  style={({ pressed }) => [s.snap, { backgroundColor: C.card, borderColor: C.borderSubtle }, pressed && { opacity: 0.8 }]}
                  accessibilityRole="button"
                  accessibilityLabel={tr('Snap your meal. Take a photo and Drona AI reads the food.')}
                >
                  <View style={[s.snapIcon, { backgroundColor: C.muted }]}>
                    <Icon name="camera" size={15} color={C.foreground} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={s.snapTitle}>{tr('Snap your meal')}</Text>
                    <Text style={s.snapSub}>{tr('Take a photo. Drona AI reads the food.')}</Text>
                  </View>
                  <Icon name="chevron-right" size={16} color={C.textDim} />
                </Pressable>
              )}
            </>
          )}
        </View>
      ) : (
        <View style={[s.search, { backgroundColor: C.inputBg, borderColor: C.border }]}>
          <Icon name="search" size={16} color={C.textMuted} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder={searchPlaceholder(tab, false)}
            placeholderTextColor={C.textDim}
            style={s.searchInput}
            autoCorrect={false}
            autoCapitalize="none"
            returnKeyType="search"
            // A guest's All tab opens ready to type, as before. My Meals is a
            // list to pick from, so it does not raise the keyboard.
            autoFocus={tab === 'all'}
          />
          {query.length > 0 && (
            <Pressable onPress={() => setQuery('')} hitSlop={8}>
              <Icon name="x" size={16} color={C.textMuted} />
            </Pressable>
          )}
        </View>
      )}

      <PageSheet style={{ flex: 1, paddingTop: Spacing.sm, marginTop: 6 }}>
      {/* Tabs — All / My Meals / Quick add (MFP model, plus the escape hatch). */}
      <View style={s.tabs}>
        {TABS.map((t) => {
          const on = t.key === tab;
          return (
            <Pressable
              key={t.key}
              onPress={() => {
                if (t.key === 'quick') { haptics.tick(); openQuickAdd('tab'); return; }
                setTab(t.key); haptics.tick();
              }}
              style={s.tab}
            >
              <Text style={[s.tabTxt, { color: on ? C.foreground : C.textMuted }]}>{t.label}</Text>
              <View style={[s.tabUnderline, { backgroundColor: on ? C.accentText : 'transparent' }]} />
            </Pressable>
          );
        })}
      </View>

      {tab !== 'all' ? (
        <BackSwipeScroll onBack={() => router.navigate('/nutrition')}>
        <FlatList
          data={savedFiltered}
          keyExtractor={(m) => m.id}
          renderItem={renderSaved}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={{ paddingBottom: insets.bottom + 80, flexGrow: 1 }}
          ItemSeparatorComponent={() => <View style={[s.sep, { backgroundColor: C.borderSubtle }]} />}
          ListHeaderComponent={
            <Pressable style={s.createRow} onPress={openBuilder}>
              <View style={[s.createIcon, { borderColor: C.primaryBorder, backgroundColor: C.primarySubtle }]}>
                <Icon name="plus" size={16} color={C.accentText} />
              </View>
              <Text style={s.createTxt}>{tr('Create a meal')}</Text>
            </Pressable>
          }
          ListEmptyComponent={
            <View style={s.empty}>
              <Icon name="bookmark" size={26} color={C.textDim} />
              <Text style={s.emptyTitle}>{tr('No meals yet')}</Text>
              <Text style={s.emptySub}>
                {tr('Tap “Create a meal” to build one, or save one from a meal you logged.')}
              </Text>
            </View>
          }
        />
        </BackSwipeScroll>
      ) : (
        <>
      {/* "Or pick ..." with nothing under it to pick would be a dead label. */}
      {showingRecents && (data.length > 0 || !canAskDrona) && (
        <View style={s.listHead}>
          <Text style={s.listHeadTxt}>{canAskDrona ? tr('Or pick a recent food') : tr('Recent')}</Text>
        </View>
      )}

      <BackSwipeScroll onBack={() => router.navigate('/nutrition')}>
      <FlatList
        data={data}
        keyExtractor={keyOf}
        renderItem={renderItem}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={{ paddingBottom: insets.bottom + 80, flexGrow: 1 }}
        ItemSeparatorComponent={() => <View style={[s.sep, { backgroundColor: C.borderSubtle }]} />}
        // The catalog rows are the second way, and say so.
        // Near misses alone carry their own label.
        ListHeaderComponent={dronaOffer && data.length > 0 && closeStarts !== 0 ? (
          <View style={s.listHead}>
            <Text style={s.listHeadTxt}>{mine.length > 0 ? tr('Or pick one of your foods') : tr('Or pick from the catalog')}</Text>
          </View>
        ) : null}
        ListEmptyComponent={
          showingRecents && recents === null ? null : searching ? (
            <OrbLoader state="searching" style={{ marginTop: 40 }} color={C.textMuted} />
          ) : (
            <View style={s.empty}>
              <Icon name={showingRecents ? 'clock' : 'search'} size={26} color={C.textDim} />
              <Text style={s.emptyTitle}>
                {showingRecents ? tr('No recent foods yet') : tr('No matches for “{query}”', { query: query.trim() })}
              </Text>
              <Text style={s.emptySub}>
                {showingRecents
                  ? canAskDrona
                    ? tr('Foods you log show up here, one tap to add again.')
                    : tr('Search the catalog to log your first food. It’ll show up here next time.')
                  // The Drona row above is the AI way in, so this screen never
                  // shows two different Drona buttons at once.
                  : dronaOffer
                  ? tr('Not in the catalog. Send it to Drona AI above and it will work it out.')
                  : tr('Not in the catalog yet.')}
              </Text>
              {!showingRecents && (
                <Pressable onPress={() => openQuickAdd('no_match')} hitSlop={8} style={s.quickLink}>
                  <Text style={s.quickLinkTxt}>{tr('Or quick add the calories yourself')}</Text>
                </Pressable>
              )}
            </View>
          )
        }
      />
      </BackSwipeScroll>
        </>
      )}

      {toast && (
        <Animated.View entering={FadeIn.duration(160)} exiting={FadeOut.duration(200)} style={[s.toast, { bottom: insets.bottom + 20 }]}>
          <Icon name="check" size={15} color={C.primaryFg} />
          <Text style={s.toastTxt}>{toast}</Text>
        </Animated.View>
      )}
      </PageSheet>
    </View>
  );
}

function makeStyles(C: ReturnType<typeof useTheme>['C']) {
  return StyleSheet.create({
    root: { flex: 1 },
    header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: Spacing.md, height: 48 },
    back: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
    mealSel: { flexDirection: 'row', alignItems: 'center', gap: 5 },
    mealSelTxt: { fontSize: FontSize.lg, fontWeight: FontWeight.bold, letterSpacing: LetterSpacing.snug, color: C.foreground },

    mealChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: Spacing.xl, paddingBottom: Spacing.sm, justifyContent: 'center' },
    mealChip: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, paddingVertical: 7, borderRadius: Radius.full, borderWidth: 1 },
    mealChipTxt: { fontSize: 12, fontWeight: FontWeight.semibold },

    search: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: Spacing.xl, marginTop: Spacing.xs, borderWidth: 1, borderRadius: Radius.lg, paddingHorizontal: Spacing.md, height: 44 },
    searchInput: { flex: 1, fontSize: FontSize.lg, color: C.foreground, padding: 0 },

    tabs: { flexDirection: 'row', marginTop: Spacing.md, marginHorizontal: Spacing.xl, borderBottomWidth: 1, borderBottomColor: C.borderSubtle },
    tab: { flex: 1, alignItems: 'center', paddingBottom: Spacing.sm, gap: 6 },
    tabTxt: { fontSize: FontSize.base, fontWeight: FontWeight.semibold },
    tabUnderline: { height: 2, width: '70%', borderRadius: 1 },

    createRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, paddingHorizontal: Spacing.xl, paddingVertical: 16 },
    createIcon: { width: 34, height: 34, borderRadius: 17, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
    createTxt: { fontSize: FontSize.base, fontWeight: FontWeight.bold, color: C.accentText },
    quickLink: { marginTop: Spacing.md, paddingVertical: 6 },
    quickLinkTxt: { fontSize: FontSize.sm, fontWeight: FontWeight.semibold, color: C.accentText },

    listHead: { paddingHorizontal: Spacing.xl, paddingTop: Spacing.lg, paddingBottom: Spacing.xs },
    listHeadTxt: { fontSize: FontSize.xs, fontWeight: FontWeight.semibold, letterSpacing: LetterSpacing.eyebrow, textTransform: 'uppercase', color: C.textDim },

    row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: Spacing.xl, paddingVertical: 14 },
    rowName: { fontSize: FontSize.base, fontWeight: FontWeight.semibold, color: C.foreground, lineHeight: 19 },
    rowMeta: { fontSize: FontSize.sm, color: C.textMuted, marginTop: 3, fontVariant: ['tabular-nums'] },
    rowDot: { color: C.textDim },
    rowMacros: { flexDirection: 'row', gap: 12, marginTop: 4 },
    macro: { fontSize: FontSize.sm, fontWeight: FontWeight.bold, fontVariant: ['tabular-nums'] },
    macroU: { fontSize: 10, fontWeight: FontWeight.semibold },
    addBtn: { width: 34, height: 34, borderRadius: 17, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
    tags: { flexDirection: 'row', gap: 6, marginTop: 6 },
    tag: { fontSize: 10, fontWeight: FontWeight.semibold, borderWidth: 1, borderRadius: Radius.full, paddingHorizontal: 7, paddingVertical: 2, overflow: 'hidden' },
    sep: { height: 1, marginLeft: Spacing.xl },

    empty: { alignItems: 'center', paddingTop: 64, paddingHorizontal: Spacing.xxxl, gap: 8 },
    emptyTitle: { fontSize: FontSize.base, fontWeight: FontWeight.semibold, color: C.textSecondary, marginTop: 4 },
    emptySub: { fontSize: FontSize.sm, color: C.textMuted, textAlign: 'center', lineHeight: 19 },

    // Drona's box: the food box's field, one quiet line, the photo row.
    // Lime only on the field's hairline edge and its round button.
    ai: { marginHorizontal: Spacing.xl, marginTop: Spacing.xs, gap: 10 },
    aiEyebrow: { fontSize: FontSize.xs, fontWeight: FontWeight.semibold, letterSpacing: LetterSpacing.eyebrow, textTransform: 'uppercase', color: C.accentText, marginLeft: 4, marginBottom: -2 },
    // Grows with the words. The mark and the button stay on the last line.
    aiField: { flexDirection: 'row', alignItems: 'flex-end', gap: 10, borderWidth: 1, borderRadius: Radius.xxl, paddingHorizontal: 10, paddingVertical: 9, minHeight: 52, ...Shadow.card },
    aiInput: { flex: 1, fontSize: FontSize.lg, lineHeight: 22, color: C.foreground, padding: 0, paddingTop: 5, paddingBottom: 5, maxHeight: 120, textAlignVertical: 'top' },
    aiClear: { height: 32, justifyContent: 'center' },
    aiMark: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', marginBottom: 2 },
    aiSend: { height: 32, borderRadius: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 },
    aiSendRound: { width: 32 },
    aiSendWide: { paddingLeft: 12, paddingRight: 10 },
    aiSendTxt: { fontSize: 13, fontWeight: FontWeight.bold },
    aiFoot: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    aiFootTall: { flexDirection: 'column', alignItems: 'flex-start', gap: 8 },
    aiSub: { fontSize: FontSize.sm, lineHeight: 17, color: C.textMuted, marginHorizontal: 4 },
    snap: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, borderWidth: 1, borderRadius: Radius.xl, paddingHorizontal: Spacing.md, paddingVertical: 10 },
    snapIcon: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
    snapTitle: { fontSize: FontSize.base, fontWeight: FontWeight.semibold, color: C.foreground },
    snapSub: { fontSize: FontSize.sm, color: C.textMuted, marginTop: 2 },
    modeTrack: { flexDirection: 'row', alignSelf: 'flex-start', padding: 2, borderWidth: 1, borderRadius: Radius.full },
    modeSeg: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, height: 26, borderRadius: Radius.full },
    modeTxt: { fontSize: 12, fontWeight: FontWeight.semibold },
    modePro: { fontSize: 9, fontWeight: FontWeight.bold, letterSpacing: LetterSpacing.eyebrow },

    toast: { position: 'absolute', alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: C.primary, paddingHorizontal: Spacing.lg, paddingVertical: 10, borderRadius: Radius.full, ...Shadow.elevated },
    toastTxt: { fontSize: FontSize.sm, fontWeight: FontWeight.bold, color: C.primaryFg },
  });
}
