/**
 * Nutrition day view — the diet "diary" + journal in one screen.
 *
 * Structure = MyFitnessPal meal sections (Breakfast / Lunch / Dinner / Snacks),
 * each with its entries + subtotal, under a co-equal calories + protein summary
 * (MacroRing). Logging = the inline "Tell Drona what you ate" input at the bottom
 * (Journable model): you type/speak plain words, the entry resolves in place, and
 * tapping an entry shows Drona's read. With "Just log it" on (the logging-mode
 * sheet), send commits and the server writes the diary itself, so the user can
 * close the app; the diary reconciles what landed on the next open (lib/autoLog).
 * Calm/mature system: Inter (system fallback
 * for now), tabular figures, Colors.macro register, lime reserved for the action.
 *
 * v1 renders with sample data so the layout is verifiable on-device; the Supabase
 * day-load + the NL parse (Drona edge fn) wire in next.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, ScrollView, FlatList, Pressable, TextInput, StyleSheet, useWindowDimensions, AppState, Keyboard, Platform,
  type NativeScrollEvent, type NativeSyntheticEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, type IconName } from '@/components/ui/Icon';
import { useWidgetFuel } from '@/hooks/useWidgetFuel';
import { router, useLocalSearchParams } from 'expo-router';
import { useFocusDay, useFocusEffect } from '@/hooks/useFocusEffect';
import { useTheme } from '@/hooks/useTheme';
import { useUnits } from '@/hooks/useBasicInfo';
import { HeroWash } from '@/components/ui/HeroWash';
import { LinearGradient } from 'expo-linear-gradient';
import { getFlagVariant, track } from '@/lib/analytics';
import * as Application from 'expo-application';
import { answersPhotoMeal, cardPhotos, keptPhotoFiles, FOOD_PHOTO_FLAG, photoButtonShows, photoJoinsCard, photoKeeper, PHOTO_OTHER_DAY, PHOTO_UNSURE_ON_CARD, photoLoggingAllowed, staysPhotoMeal, photoShownText, photoTurnText, takePendingPhoto, withoutPhotoTurn, withPhotoText, type PhotoShot } from '@/lib/foodPhoto';
import { discardShots } from '@/lib/foodPhotoCapture';
import { noteFoodLogged } from '@/lib/pushRegistration';
import { announceReady } from '@/lib/readyNotice';
import { readyInbox } from '@/lib/readyInbox';
import { holdBackgroundTime, NOTICE_GRACE_MS } from '@/lib/backgroundTime';
import {
  Colors, Spacing, Radius, FontSize, FontWeight, LetterSpacing, Shadow,
  colorWithAlpha,
} from '@/constants/theme';
import { useServerGuide, useSpotlightComplete, useSpotlightTarget, useSpotlightTour } from '@/components/spotlight/SpotlightProvider';
import { FOOD_EXAMPLE, isGuideExample } from '@/lib/spotlight';
import { MacroRing } from '@/components/ui/MacroRing';
import { MacroBar } from '@/components/diet/MacroBar';
import { ParsedMealCard, type ParseCardState } from '@/components/diet/ParsedMealCard';
import { MealWaitSheet } from '@/components/diet/MealWaitSheet';
import { withBack, stepBack, boxAfterBack, cancelPlan, arrivalAfter, type CardBack } from '@/lib/foodCardBack';
import { MealResultScreen } from '@/components/diet/MealResultScreen';
import {
  arrivalAction, showPlan, readyLine, readyAction, packReady, unpackReady, readyStoreStep, settleRestoredKey, stepFood, scaleLine, type ReadyKind,
} from '@/lib/mealReady';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { OrbLoader } from '@/components/ui/OrbLoader';
import { DayLoadFailed, DaySummaryLoading, MealRowsLoading } from '@/components/diet/DayLoading';
import { ParsedItemEditor } from '@/components/diet/ParsedItemEditor';
import { EntryEditSheet } from '@/components/diet/EntryEditSheet';
import { SwipeToRemove } from '@/components/diet/SwipeToRemove';
import { useToast } from '@/components/ui/Toast';
import { NutritionGoalSheet } from '@/components/diet/NutritionGoalSheet';
import { MaintenanceRow } from '@/components/diet/MaintenanceRow';
import { FuelDaysSheet } from '@/components/diet/FuelDaysSheet';
import { fuelOn } from '@/lib/fuelDays';
import { goalDayFor, latestLogDay, readLogDayPhrase } from '@/lib/logDay';
import { takePendingParse } from '@/lib/pendingParse';
import { SaveMealSheet } from '@/components/diet/SaveMealSheet';
import { NameMealRow, nameMealCloses, setNameMealCloses } from '@/components/diet/NameMealRow';
import { nameToSave, sayNextTime, shouldOfferName } from '@/lib/nameMeal';
import { SavedMealsSheet } from '@/components/diet/SavedMealsSheet';
import { DayPickerSheet } from '@/components/diet/DayPickerSheet';
import Svg, { Circle } from 'react-native-svg';
import Animated, { FadeInDown, LinearTransition } from 'react-native-reanimated';
import { ParseSpeedSheet } from '@/components/diet/ParseSpeedSheet';
import {
  getParseSpeed, setParseSpeed, peekParseSpeed, effectiveParseSpeed, doubleCheckRoute, messageSpeed,
  DEFAULT_PARSE_SPEED, PARSE_SPEED_COPY, type ParseSpeed,
} from '@/lib/parseSpeed';
import { peekAutoMode, useAutoMode } from '@/hooks/useAutoMode';
import { useCoachAccess } from '@/hooks/useCoachAccess';
import { AICoachModal } from '@/components/ai/AICoachModal';
import { seedButtonLabel, type CoachSeed } from '@/lib/coachSeed';
import {
  useDayNutrition, useNutritionTargets, useNutritionStreak, setLogMeal, setLogDate, ymd,
  type PendingFoodMeal, parseMeal, parseMealStreaming, logParsedMeal, undoParsedMeal, capNotice, capUpgradeContext, sectionsOf,
  loadNutritionRange, dateFromYmd, listSavedMeals, savedMealAsItems, usePrefetchWeek,
  deleteMealEntry, type ParsedMeal, type LoggedEntry, type ParsedMealItem, type StreamedItem, type LoggedParseRef,
  FOOD_TURNS_KEPT, CARD_MAX_LINES,
  createSavedMeal, deleteSavedMeal,
} from '@/lib/dietData';
import {
  applyCoachFoodCreate,
  parseCoachFoodCreate,
  type CoachFoodCreate,
  type CoachFoodCreateResult,
} from '@/lib/coachFoodCreate';
import { FoodCreateCard } from '@/components/ai/FoodCreateCard';
import { cardAfter } from '@/lib/foodBarCard';
import { afterAnswer, beginSend, type FoodThreadAnswer, type FoodThreadState } from '@/lib/foodThread';
import { haptics } from '@/lib/haptics';
import {
  getAutoLog, setAutoLog, newAutoLogClientId, addPending, removePending, touchPending,
  reconcilePending, markAddedByDrona, addedByDronaRef, forgetAddedByDrona,
  type PendingAutoLog,
} from '@/lib/autoLog';
import { useSupabaseClient } from '@/lib/supabase';
import { useClerkUser } from '@/hooks/useClerkUser';
import { useKeyboardAwareScroll } from '@/hooks/useKeyboardAwareScroll';
import type { MealType } from '@/lib/foods';
import { formatServing, formatMacroGrams } from '@/lib/foods';
import { fixWeightLabel } from '@/lib/servingSize';
import { swapToAlternative } from '@/lib/variantSwap';
import { DronaMark } from '@/components/coach/DronaMark';
import { MealSuggestions } from '@/components/diet/MealSuggestions';
import { CopyMealSheet } from '@/components/diet/CopyMealSheet';
import { OrbRefreshControl, RefreshOrb, usePullRefresh } from '@/components/ui/OrbRefresh';
import { learnPatterns, mealsToSuggest, copyableFromDay, withPreviousDay, type FoodSuggestion, type HistoryEntry } from '@/lib/foodPatterns';
import { useFoodHistory, useDayMealLines, relogLines, lineAsItem } from '@/lib/foodPatternsData';
import { MicButton, useMicAvailable } from '@/components/voice/MicButton';
import { useMicDraft } from '@/components/voice/useMicDraft';
import { roundSlot } from '@/lib/foodBoxRow';
import { BackSwipeScroll, EdgeBackStrip } from '@/components/coach/EdgeSwipeBack';
import { lc, locale, tr } from '@/lib/i18n';

/** The AI-logging flow state driving the bar + the ParsedMealCard above it.
 *  'review' holds a parsed-but-UNLOGGED meal: nothing is written until the user
 *  picks a section and taps Add. mealType is the currently-selected section. */
type ParseFlow =
  | { status: 'idle' }
  // `auto`: this parse was sent in "Just log it" mode, so the card says
  // "adding" rather than "reading" while it waits.
  // `statusLabel`: a multi-step message, and what Drona is doing for it now
  // ("Checking yesterday's breakfast"). Sent by the food agent only.
  | { status: 'analysing'; raw: string; auto?: boolean; statusLabel?: string }
  // Fast mode only: the names are known and the numbers are still settling, so
  // the card shows real rows with shimmering figures instead of a spinner.
  // Named rows arrive ~1.2s ahead of the finished parse; this is that window.
  | { status: 'streaming'; raw: string; rows: StreamedItem[]; auto?: boolean }
  // There is no state for "Just log it succeeded". The write IS the answer, so
  // the flow goes straight back to idle and the diary rows are the receipt -
  // each one wearing "Added by Drona - Undo". See the auto branch in runParse.
  // "Just log it": the stream dropped after the request left. The server
  // finishes without us; the pending list (lib/autoLog) settles it.
  | { status: 'sent'; raw: string; message: string; clientId: string }
  // `notice` carries a reply that is NOT a new meal (an answer to a question,
  // or a parse failure) while the reviewed meal stays on screen. Asking
  // "is that right?" must never throw away work the user hasn't added yet.
  | {
      status: 'review'; raw: string; meal: ParsedMeal; mealType: MealType;
      // Set once the user picks a section themselves. A follow-up re-parses
      // only the new text ("make it a small one"), so the server's fresh guess
      // is weaker evidence than a choice the user already made - without this
      // flag their pick silently reverts on the next message.
      mealTypePicked?: boolean;
      // Everything the user wrote for this meal, follow-ups joined ("1 apple;
      // make it a small one"). `raw` keeps only a correction's own words.
      // The server reads this as the card's history. Absent: same as `raw`.
      words?: string;
      // The card as it was before the last message, with that message and
      // the chat turns before it. The return arrow goes back to it: the card
      // stays, only the last message comes back to the box. Never stored.
      before?: ReviewBack;
      notice?: string | null;
      // The change card that came with a reply. Its button shows only while
      // `notice` is still that reply (seed.reply), so no other notice gets it.
      seed?: CoachSeed | null;
      // Researched numbers that disagree with what is shown, offered as a
      // choice. Applying is local, so picking costs no round trip.
      proposal?: { items: ParsedMealItem[]; note: string } | null;
      // A line opened here to change its portion first, nothing parsed:
      // 'pattern' is a usual food, 'copy_day' the day before's food offered
      // while the meal has no habit. Add keeps the line's original labels
      // (relogColumns) and reports which one it was.
      origin?: 'pattern' | 'copy_day';
      // The diary day Add writes to, fixed when the parse was sent: the user
      // may page the diary elsewhere while it waits. Absent: the day on screen.
      dayIso?: string;
      // The tier that read this meal, for the result screen's chip.
      tier?: ParseSpeed;
      // The photos this meal was read from (files on the phone), on top of the card.
      photos?: string[];
      // The name typed on the card: Add saves the meal under it (lib/nameMeal).
      name?: string;
    }
  // `fromPhoto`: the meal waiting on this question was read from a photo, so
  // its answer is never auto-logged (its portions are a read to check).
  | { status: 'declined'; raw: string; message: string; pendingMeal?: PendingFoodMeal | null; fromPhoto?: boolean; photos?: string[]; seed?: CoachSeed | null; logged?: boolean }
  // On an add (write) failure we keep the reviewed meal so Retry re-attempts the
  // WRITE, not the whole AI parse (which would burn an API call + could differ).
  // `clientId`/`logDate`: a "Just log it" send that failed in transport. Retry
  // re-uses the SAME id, so if the request did reach the server (which then
  // finished without us) the retry is a no-op there instead of a double log.
  | {
      status: 'error'; raw: string; message: string; meal?: ParsedMeal; mealType?: MealType;
      clientId?: string; logDate?: string;
      /** A photo send that failed, kept for ONE re-send so a network blip
       *  does not cost the user the capture and the note. In memory only:
       *  an error with no meal is never stored (lib/mealReady). */
      photo?: { images: PhotoShot[]; note: string; mealHint: MealType; day: Date };
      /** This was an answer to a question about a photo meal. A Retry of it
       *  is never auto-logged either. */
      fromPhoto?: boolean;
      /** The card's photos and name, kept with the meal. */
      photos?: string[];
      name?: string;
      /** The reviewed card's `words`, kept so Retry rebuilds it whole. */
      words?: string;
      /** A suggestion's origin, kept so a retried Add is still reported as one. */
      origin?: 'pattern' | 'copy_day';
      /** A failed Add keeps the day and tier it was for, so Retry (and a
       *  restart, which stores this as waiting) still means the same meal. */
      dayIso?: string;
      tier?: ParseSpeed;
    };

/** One step back on a reviewed card: see ParseFlow 'review' `before` and
 *  lib/foodCardBack. An interface, so the review state can name itself. */
interface ReviewBack extends CardBack<ParseFlow & { status: 'review' }> {}

/** The user asked to SAVE a food or meal, and Drona drafted it. Nothing is
 *  written until the card is tapped; `result` is what came back from that tap.
 *  Its own state, not a ParseFlow: it sits BESIDE the meal card. As a flow it
 *  replaced the card, and live 2026-11-05 a lunch the user had not added yet
 *  was lost to "save this sabji as a meal" (lib/foodBarCard). */
type SaveCard = {
  create: CoachFoodCreate; result: CoachFoodCreateResult | null; busy: boolean;
  /** The diary day the message was sent for. A "log it too" save lands here,
   *  even if the user pages to another day before tapping. */
  day: Date;
};

/** The "use your saved meal?" offer for a reviewed card, or null. The FIRST
 *  suggestion whose line is still on the card wins; the proposal is the whole
 *  card with that one line replaced by the saved meal's own rows, which is the
 *  shape onAcceptProposal already applies. Any failure is just no offer. */
async function savedMealOffer(
  supabase: Parameters<typeof listSavedMeals>[0],
  items: ParsedMealItem[],
  suggestions: { food_name: string; saved_id: string; saved_name: string }[],
): Promise<{ notice: string; proposal: { items: ParsedMealItem[]; note: string } } | null> {
  if (suggestions.length === 0) return null;
  try {
    const saved = await listSavedMeals(supabase);
    const key = (n: string) => n.trim().toLowerCase();
    for (const sug of suggestions) {
      const meal = saved.find((m) => m.id === sug.saved_id);
      const at = items.findIndex((it) => key(it.food_name) === key(sug.food_name));
      if (!meal || at < 0) continue;
      const swapped = savedMealAsItems(meal, items[at].meal_type);
      const kcal = Math.round(swapped.reduce((a, it) => a + it.kcal, 0));
      return {
        notice: tr('You have {name} saved, {kcal} kcal with your own numbers. Want that instead of {food_name}?', { name: meal.name, kcal, food_name: items[at].food_name }),
        proposal: { items: [...items.slice(0, at), ...swapped, ...items.slice(at + 1)], note: tr('Use my saved meal') },
      };
    }
  } catch {
    // No offer. The card is right as it is.
  }
  return null;
}

const fmtK = (n: number) => Math.round(n).toLocaleString(locale());
const calCaption = (eaten: number, goal: number) =>
  tr('{eaten} / {goal} kcal', { eaten: fmtK(eaten), goal: fmtK(goal) });

/** The meal a quick-add should default to when opened from the global logger
 *  (not a specific meal row). Infer from the clock instead of always seeding
 *  Snacks, so a morning quick-add lands in Breakfast. */
function mealForNow(): MealType {
  const h = new Date().getHours();
  if (h >= 4 && h < 11) return 'breakfast';
  if (h >= 11 && h < 16) return 'lunch';
  if (h >= 16 && h < 22) return 'dinner';
  return 'snack';
}

/** "Today" / "Yesterday" / "Wed, Jul 9" for the diary date header. */
function dayLabel(date: Date): string {
  const today = new Date();
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (ymd(date) === ymd(today)) return tr('Today');
  if (ymd(date) === ymd(yesterday)) return tr('Yesterday');
  return date.toLocaleDateString(locale(), { weekday: 'short', month: 'short', day: 'numeric' });
}

/** Open the full-screen food search targeting a meal (MFP model, not a drawer).
 *  The target meal goes through setLogMeal (a module store the screens read on
 *  focus) because food-search is a retained Tabs screen and router params went
 *  stale across re-opens — which made every log land in breakfast. */
function openSearch(meal: MealType) {
  setLogMeal(meal);
  router.push({ pathname: '/food-search', params: { meal } });
}

/** How long "Your lunch is ready to check" stays up. Long enough to notice
 *  and reach from another screen; the strip on Nutrition keeps it after. */
const READY_TOAST_MS = 8000;
/** How long a swiped-away food can still be brought back. */
const UNDO_MS = 4000;
/** The photo files on the phone that a card may still need (photoKeeper). */
const PHOTO_FILES_KEY = 'overload.foodPhotoFiles';
/** The delete waits a beat past the bar, so an Undo tap as the bar leaves
 *  still finds the rows pending instead of already deleted. */
const COMMIT_MS = UNDO_MS + 400;

interface MealDef { type: MealType; label: string; icon: IconName }

const MEALS: MealDef[] = [
  { type: 'breakfast', label: tr('Breakfast'), icon: 'sunrise' },
  { type: 'lunch', label: tr('Lunch'), icon: 'sun' },
  { type: 'dinner', label: tr('Dinner'), icon: 'sunset' },
  { type: 'snack', label: tr('Snacks'), icon: 'apple' },
];

const round = (n: number) => Math.round(n);
/** One shared empty list, so the copy sheet's inputs keep their identity. */
const NO_LINES: never[] = [];

/** Local midnight of the Sunday that starts `d`'s calendar week. */
const sundayOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - d.getDay());

export default function NutritionScreen() {
  const { C } = useTheme();
  const { food: foodUnit } = useUnits();
  const insets = useSafeAreaInsets();
  // Which calendar day the diary is showing. Defaults to today; ‹ ›, the week
  // strip and the calendar move it, back or ahead up to latestLogDay(). Logging
  // or editing on another day writes to that day (see the sync below).
  const [viewDate, setViewDate] = useState<Date>(() => new Date());
  const [calendarOpen, setCalendarOpen] = useState(false);
  // todayIso, the "Today" label and mealForNow() read the clock at render. A
  // screen left open re-renders at each hour (midnight included) and on coming
  // back to the foreground, so they never go stale with nothing else to redraw.
  const [, setClockHour] = useState(() => new Date().getHours());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      // React skips the render when the hour is unchanged.
      setClockHour(new Date().getHours());
      const now = new Date();
      const nextHour = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours() + 1);
      clearTimeout(timer);
      timer = setTimeout(tick, nextHour.getTime() - now.getTime() + 1000);
    };
    tick();
    const sub = AppState.addEventListener('change', (next) => { if (next === 'active') tick(); });
    return () => { clearTimeout(timer); sub.remove(); };
  }, []);
  // The same for a visit to this tab on a new day.
  useFocusDay();
  const viewIso = ymd(viewDate);
  const todayIso = ymd(new Date());
  const isToday = viewIso === todayIso;
  const latestIso = ymd(latestLogDay());
  const atLatest = viewIso >= latestIso;
  // The strip shows Sunday-start calendar weeks, so the columns (S M T W T F S)
  // never shuffle — only the highlight moves. It pages a week per swipe: back
  // two years (further if the calendar went there) and ahead to the week of the
  // last loggable day. The page on screen is always the week holding viewDate.
  const weekStart = sundayOf(viewDate);
  const weekStartIso = ymd(weekStart);
  const latestWeekIso = ymd(sundayOf(dateFromYmd(latestIso)));
  const floorWeekIso = ymd(sundayOf(new Date(new Date().getFullYear() - 2, new Date().getMonth(), new Date().getDate())));
  const firstWeekIso = weekStartIso < floorWeekIso ? weekStartIso : floorWeekIso;
  const weekStarts = useMemo(() => {
    const out: Date[] = [];
    const first = dateFromYmd(firstWeekIso);
    for (let i = 0; ; i++) {
      const w = new Date(first.getFullYear(), first.getMonth(), first.getDate() + i * 7);
      if (ymd(w) > latestWeekIso) break;
      out.push(w);
    }
    return out;
  }, [firstWeekIso, latestWeekIso]);
  const weekIndex = weekStarts.findIndex((w) => ymd(w) === weekStartIso);
  const {
    byMeal, totals: dayTotals, totalsDayIso, loading, failedDayIso, reload,
  } = useDayNutrition(viewIso);
  // A pull re-reads the day on screen, for foods logged from another device.
  const { refreshing, onRefresh } = usePullRefresh(reload);
  // The numbers on screen belong to `totalsDayIso`. On a day switch that lags
  // `viewIso` by a fetch, and the old day's ring, macros and food sat under the
  // new day's header for a second or two. Shimmer until they agree: a stale
  // number is a wrong number, and an empty ring would be a wrong claim too.
  // A failed fetch never catches totalsDayIso up, so "waiting for it" alone
  // would shimmer forever. A failure for THIS day gets a Retry instead, and
  // still never the old day's numbers.
  const dayFailed = failedDayIso === viewIso && totalsDayIso !== viewIso;
  const dayLoading = !dayFailed && (loading || totalsDayIso !== viewIso);
  const dayUnknown = dayLoading || dayFailed;
  // The rest of this week, loaded in the background only once the day on
  // screen has landed, so it never competes with it.
  usePrefetchWeek(weekStartIso, !dayUnknown);
  const supabase = useSupabaseClient();
  const { isSignedIn, user } = useClerkUser();
  const { kbHeight } = useKeyboardAwareScroll();
  const { width: winW, height: winH } = useWindowDimensions();
  // Bottom edge of the calorie ring + macro bars, in the day scroll's CONTENT
  // coordinates, plus how far that content is currently scrolled. Subtracting
  // the second from the first is what turns it into a position on screen — the
  // two only agree while the day sits at its top, and the input bar the card
  // hangs off is pinned outside the scroll, so a user can absolutely be
  // scrolled down at a meal section when a parse lands.
  const [summaryBottom, setSummaryBottom] = useState(0);
  const [dayScrollY, setDayScrollY] = useState(0);
  // Quantised: this runs on every scroll frame, and the cap only has to move in
  // steps a person can see. Returning `prev` unchanged skips the re-render.
  // Floored at 0: iOS rubber-banding reports a negative offset for the length of
  // an overscroll bounce, which would push the summary's computed screen position
  // DOWN past where it is drawn and shrink the card for the duration of the pull.
  const onDayScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const y = Math.max(0, Math.round(e.nativeEvent.contentOffset.y / 16) * 16);
    setDayScrollY((prev) => (prev === y ? prev : y));
  }, []);
  // Top of the food box on screen, so the popover and its blur stop above it.
  // The bar's bottom padding lives here once: the bar's style uses it, and so
  // does the popover's edge, so the two cannot drift apart. Computed rather
  // than measured because the bar rides the keyboard by `bottom`, which
  // fires no onLayout on the row inside it.
  const barPadBottom = kbHeight > 0 ? Spacing.sm : insets.bottom + 12;
  const [inputRowH, setInputRowH] = useState(52);
  const popBottomEdge = winH - kbHeight - barPadBottom - inputRowH;
  // Cap the parse card so a long meal never runs past the top of the screen
  // (the card is pinned above the input, outside the day scroll — the lines
  // scroll INSIDE it instead).
  //
  // `hardAvail` is the whole gap between the safe area and the input bar. It is
  // the ceiling in both states, so the card's own header — and the minimize
  // control in it — is always on screen. Measured from the food box's real
  // top edge, less the card's gap above it: a fixed 96 for the bar assumed
  // one line of text at the default size, and a taller box (large text,
  // a second line) let the card's footer slide under it again.
  const hardAvail = popBottomEdge - Spacing.sm - insets.top;

  // Keyboard UP: take all of it. The keyboard already hides the day, so holding
  // the card short only buys blank space nobody can read behind — it costs the
  // user rows of the meal they are still correcting.
  //
  // Keyboard DOWN: start below the summary instead, so the ring and the macro
  // bars the card is about to change stay readable behind it. Two guards on
  // that: never starve the card below its header + a line + its footer (260),
  // and never let it run more than ~60% of the screen. Both stay under
  // `hardAvail`, since a floor is only a floor while it fits.
  // Where the summary's bottom edge actually sits on screen right now. Once it
  // has scrolled up past the safe area there is nothing left to protect, and
  // `Math.max` hands the card the whole gap back.
  const summaryScreenBottom = summaryBottom - dayScrollY;
  const belowSummary = summaryBottom > 0
    ? winH - kbHeight - Math.max(insets.top, summaryScreenBottom + Spacing.md) - 96
    : hardAvail;
  const restingHeight = Math.min(
    Math.min(winH * 0.6, hardAvail),
    Math.max(Math.min(260, hardAvail), belowSummary),
  );
  const cardMaxHeight = Math.max(0, kbHeight > 0 ? hardAvail : restingHeight);

  // AI food logging (Drona parse). Signed-in only; guests keep the picker.
  // Parse -> review card (nothing logged yet) -> the user picks the section and
  // taps Add -> we write it. No auto-dismiss, no timer: the user is in control.
  // The one exception is opt-in: with "Just log it" on (lib/autoLog), send IS
  // the commit and the SERVER writes the diary, so the user can close the app.
  // Undo lives on the receipt strip and on each diary row Drona added.
  const [text, setText] = useState('');
  const inputRef = useRef<TextInput>(null);

  // A Drona card's "Try it" lands here with focus=ai: open the keyboard on the
  // box. This tab stays mounted, so clear the param once used, or the next
  // visit would focus it again and a second card could not. A focus effect, not
  // a plain one: leaving the tab before the timer fires must cancel it, or the
  // hidden box would raise the keyboard over another screen.
  const { focus } = useLocalSearchParams<{ focus?: string }>();
  useFocusEffect(useCallback(() => {
    if (focus !== 'ai' || !isSignedIn) return;
    // After the tab switch settles; focusing mid-transition drops the keyboard.
    // Cleared after, not before: clearing re-runs this effect, whose cleanup
    // would cancel the pending focus.
    const t = setTimeout(() => {
      inputRef.current?.focus();
      router.setParams({ focus: undefined });
    }, 350);
    return () => clearTimeout(t);
  }, [focus, isSignedIn]));
  // The widget's mic and camera buttons, where the widget cannot do it alone.
  const [micStart, setMicStart] = useState(0);
  const [micBusy, setMicBusy] = useState(false);
  const [flow, setFlow] = useState<ParseFlow>({ status: 'idle' });
  const [saveCard, setSaveCard] = useState<SaveCard | null>(null);
  // The send (its parse token) whose answer was a save card, read once by the
  // arrival effect: that answer is a reply (the meal card did not change), so
  // the result screen closes and both cards show above the food box. Tied to
  // the send, not a bare flag: a value left from an older send can never match
  // a later one, so it cannot close the wrong result screen.
  const saveArrivedRef = useRef<number | null>(null);
  // The food box thread (lib/foodThread.ts): its id, and the card on screen as
  // the server counts it. `threadEndedRef` is a thread whose card was added,
  // closed on the server by the next message.
  const threadRef = useRef<FoodThreadState | null>(null);
  const threadEndedRef = useRef<{ id: string; why: 'added' } | null>(null);
  /** The card went into the diary: its thread is done. The next send starts
   *  a new one and tells the server this one closed. */
  const endThreadOnAdd = useCallback(() => {
    if (threadRef.current) threadEndedRef.current = { id: threadRef.current.id, why: 'added' };
    threadRef.current = null;
  }, []);
  // Mirror of `flow` for callbacks that must read it without re-subscribing
  // (runParse would otherwise capture a stale flow or churn its identity).
  const flowRef = useRef<ParseFlow>(flow);
  /** The card a running follow-up started from: a cancel goes back to it. */
  const inFlightBackRef = useRef<ReviewBack | null>(null);
  /** Set by a cancelled follow-up: the card coming back is not a landed
   *  parse, so the arrival effect must not open or toast it. */
  const cancelledRef = useRef(false);
  useEffect(() => { flowRef.current = flow; }, [flow]);
  // Time to finish a parse if the user leaves the app mid-way (lib/backgroundTime).
  const parseWorking = flow.status === 'analysing' || flow.status === 'streaming';
  useEffect(() => {
    if (!parseWorking) return;
    const release = holdBackgroundTime();
    return () => { setTimeout(release, NOTICE_GRACE_MS); };
  }, [parseWorking]);
  // What was said, so a bare "yes" can answer whatever Drona just offered.
  // Kept in a ref (never rendered) and trimmed to the last few turns.
  const turnsRef = useRef<{ role: 'user' | 'drona'; text: string }[]>([]);
  const pushTurn = useCallback((role: 'user' | 'drona', text: string) => {
    if (!text.trim()) return;
    // Ten turns, the user's and Drona's, so a fix in message 5 still sees what
    // message 3 added (lib/dietData.ts sends them all). Cleared with the card.
    turnsRef.current = [...turnsRef.current, { role, text }].slice(-FOOD_TURNS_KEPT);
  }, []);
  const [editEntry, setEditEntry] = useState<LoggedEntry | null>(null);
  // Rows swiped away. They leave the list and the ring at once; the delete
  // itself waits behind the Undo bar (commitRemoves). An id stays here after
  // its delete lands, so a reload still in flight cannot flash the row back.
  const [removedIds, setRemovedIds] = useState<ReadonlySet<string>>(new Set());
  const pendingRemoves = useRef<LoggedEntry[]>([]);
  const removeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The toast context hands out a new object on every show, so effects and
  // callbacks read it through a ref. As a dep it re-ran the leave-screen flush
  // below on each show, which hid the Undo bar and deleted at once.
  const toast = useToast();
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const totals = useMemo(() => {
    if (removedIds.size === 0) return dayTotals;
    const t = { ...dayTotals };
    for (const m of MEALS) for (const e of byMeal[m.type]) {
      if (!removedIds.has(e.id)) continue;
      t.kcal -= e.kcal; t.protein_g -= e.protein_g; t.carb_g -= e.carb_g; t.fat_g -= e.fat_g;
    }
    return { kcal: Math.max(0, t.kcal), protein_g: Math.max(0, t.protein_g), carb_g: Math.max(0, t.carb_g), fat_g: Math.max(0, t.fat_g) };
  }, [dayTotals, byMeal, removedIds]);
  // `baseTargets` is an ordinary day. The viewed day may be a fuel day (a long
  // run, a leg day) with more on top, so the ring, bars and Drona line all
  // read `targets`, the viewed day's own numbers.
  const {
    targets: baseTargets, isCustom, apply: applyTargets,
    fuelDays, applyFuelDays, targetsOn, overrideOn, applyDayTarget, reload: reloadTargets,
  } = useNutritionTargets();
  const targets = targetsOn(viewDate);
  const viewFuel = fuelOn(fuelDays, viewDate.getDay());
  const [fuelOpen, setFuelOpen] = useState(false);
  // Real logging streak (consecutive days with a meal). Pass today's kcal so the
  // first log of the day bumps it immediately, not just on the next screen focus.
  const streak = useNutritionStreak(totals.kcal);
  const [goalOpen, setGoalOpen] = useState(false);
  // Saved meals: save a parse for later; log a saved one in a tap.
  const [saveItems, setSaveItems] = useState<ParsedMealItem[] | null>(null);
  // A meal "Just log it" added, while the row over the food box offers it a name.
  const [nameOffer, setNameOffer] = useState<ParsedMealItem[] | null>(null);
  // Collapsed state for the parse card. Held here, not in the card, so a fresh
  // parse can force it open: a meal the user has not seen yet must never
  // arrive already hidden behind a summary line.
  const [cardMinimized, setCardMinimized] = useState(false);
  // After send: the calm wait (MealWaitSheet), then Drona's read full screen
  // (MealResultScreen). Neither holds the parse: closing the sheet, closing
  // the result or leaving the screen only stops watching. The parse runs on,
  // and a result nobody added waits on this screen (the strip above the food
  // box) until it is added or discarded. lib/mealReady decides, when a parse
  // lands, whether to open the result or tell the user with a toast.
  const [waitOpen, setWaitOpen] = useState(false);
  const [resultOpen, setResultOpen] = useState(false);
  // The food box hint's target (its readiness check sits below every sheet's state).
  const foodBoxTarget = useSpotlightTarget('food_box');
  const foodSendTarget = useSpotlightTarget('food_send');
  const mealLinesTarget = useSpotlightTarget('meal_lines');
  const mealAddTarget = useSpotlightTarget('meal_add');
  // The food guide put its example in the box ("Try it"). While the words
  // stay the example, that meal is never saved (see onAdd).
  const exampleFilledRef = useRef(false);
  const exampleCardRef = useRef(false);
  // No card left: whatever opens next (a usual food, a copy) is the user's own.
  useEffect(() => { if (flow.status === 'idle') exampleCardRef.current = false; }, [flow.status]);
  const [resultDayOpen, setResultDayOpen] = useState(false);
  const waitOpenRef = useRef(false);
  waitOpenRef.current = waitOpen;
  const resultOpenRef = useRef(false);
  resultOpenRef.current = resultOpen;
  /** The camera was opened from the full-screen meal (openPhoto). */
  const reopenResultRef = useRef(false);
  const focusedRef = useRef(false);
  const appActiveRef = useRef(AppState.currentState === 'active');
  // The meal last under review. A correction typed on the result screen
  // flips the flow to 'analysing', and the screen keeps showing this meal,
  // dimmed, until the answer replaces it.
  const lastReviewRef = useRef<Extract<ParseFlow, { status: 'review' }> | null>(null);
  if (flow.status === 'review') lastReviewRef.current = flow;
  // "Just log it" landed: the sections it wrote, so the arrival can say so.
  const autoLandedRef = useRef<MealType[] | null>(null);
  // A toast for a parse that landed while the app was in the background,
  // shown the next time it comes to the front.
  const tellLaterRef = useRef<(() => void) | null>(null);
  // Sheets live in the root portal, over every screen, so they only show
  // while this one is in front. Leaving closes them; nothing is thrown away.
  useFocusEffect(useCallback(() => {
    focusedRef.current = true;
    // Back on the tab: the meal waiting behind the bell is right here.
    readyInbox.remove('meal');
    // Back from the camera, with or without a photo: the meal is up again,
    // if it is still there.
    if (reopenResultRef.current) {
      reopenResultRef.current = false;
      if (flowRef.current.status === 'review') setResultOpen(true);
    }
    return () => {
      focusedRef.current = false;
      setWaitOpen(false);
      setResultOpen(false);
      setResultDayOpen(false);
    };
  }, []));
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      appActiveRef.current = next === 'active';
      // Back in the app on this tab: the meal is on screen, so its bell entry
      // (filed while the app was away) is done.
      if (next === 'active' && focusedRef.current) readyInbox.remove('meal');
      if (next !== 'active' || !tellLaterRef.current) return;
      const show = tellLaterRef.current;
      tellLaterRef.current = null;
      show();
    });
    return () => sub.remove();
  }, []);
  const openResult = useCallback((via: 'toast' | 'strip' | 'wait') => {
    if (flowRef.current.status !== 'review') return;
    track('meal_result_opened', { via });
    if (!focusedRef.current) router.navigate('/nutrition');
    Keyboard.dismiss();
    setWaitOpen(false);
    setResultOpen(true);
  }, []);
  /** Tell the user a parse landed while they were not watching it.
   *  `onShown` runs when the toast is actually up: now, or on the return to
   *  the app when it lands in the background. */
  const tell = useCallback((kind: ReadyKind, meals: MealType[], onShown?: () => void) => {
    // The same news behind the dashboard bell, and as a phone notification
    // when the app is in the background (lib/readyNotice). Bannerless: the
    // toast below is this screen's own banner.
    announceReady({
      title: readyLine(kind, meals),
      body: kind === 'review' ? tr('Tap to check it and add it.') : tr('Tap to open it.'),
      failed: kind === 'error',
      target: { route: '/nutrition' },
      // On this tab with the app open, the meal is right here: nothing to
      // file behind the bell.
      inbox: focusedRef.current && appActiveRef.current ? false : 'meal',
      bannerless: true,
    });
    const show = () => {
      toastRef.current.show({
        type: kind === 'error' ? 'error' : 'success',
        text: readyLine(kind, meals),
        action: {
          label: readyAction(kind),
          onPress: kind === 'review'
            ? () => openResult('toast')
            : () => { if (!focusedRef.current) router.navigate('/nutrition'); },
        },
        durationMs: READY_TOAST_MS,
      });
      onShown?.();
    };
    if (!appActiveRef.current) { tellLaterRef.current = show; return; }
    show();
  }, [openResult]);
  // A parse landed: open the result for someone watching, tell anyone else.
  // Only on the step out of a running parse, so a Discard, an edit or a
  // restored meal never fires it.
  const prevStatusRef = useRef(flow.status);
  useEffect(() => {
    const was = prevStatusRef.current;
    prevStatusRef.current = flow.status;
    const running = (st: ParseFlow['status']) => st === 'analysing' || st === 'streaming';
    if (!running(was) || running(flow.status)) return;
    // The parse is over: nothing is in flight for a cancel to go back from.
    inFlightBackRef.current = null;
    const arrived = arrivalAfter(cancelledRef.current);
    cancelledRef.current = arrived.cancelled;
    if (!arrived.show) return;
    const how = arrivalAction({
      sheetOpen: waitOpenRef.current,
      resultOpen: resultOpenRef.current,
      screenFocused: focusedRef.current,
      appActive: appActiveRef.current,
    });
    setWaitOpen(false);
    const landed = autoLandedRef.current;
    autoLandedRef.current = null;
    const saveArrived = saveArrivedRef.current !== null && saveArrivedRef.current === parseTokenRef.current;
    saveArrivedRef.current = null;
    const kind: ReadyKind | null = saveArrived ? 'reply'
      : flow.status === 'review' ? 'review'
      : flow.status === 'idle' ? (landed ? 'logged' : null)
      : flow.status === 'declined' ? 'reply'
      : flow.status === 'error' ? 'error'
      : null;
    // Not a meal to check (it went in, or it is a reply or a failure, which
    // show above the food box): the result screen has nothing to show. A save
    // card shows above the food box too, beside the meal card's strip.
    if (flow.status !== 'review' || saveArrived) setResultOpen(false);
    if (!kind) return;
    // Counted when the user can see it (lib/mealReady showPlan).
    const shown = () => track('meal_ready_shown', { kind, how });
    const plan = showPlan(kind, how);
    if (plan.via === 'result') { Keyboard.dismiss(); setResultOpen(true); shown(); }
    else if (plan.via === 'toast') tell(kind, flow.status === 'review' ? sectionsOf(flow.meal) : (landed ?? []), shown);
    else shown();
  }, [flow, tell]);

  // A meal waiting to be added survives the app being closed: it is work
  // the user would otherwise type again. Read once per account before
  // anything is written, so the first idle render cannot wipe it.
  // `restoredKey` names the account whose meal was read back. It is a key,
  // not a flag, so the render that switches accounts already sees "not
  // read yet" and cannot file the last account's meal under the new key.
  const readyKey = user?.id ? `overload.mealReady.${user.id}` : null;
  const [restoredKey, setRestoredKey] = useState<string | null>(null);
  const lastReadyKey = useRef<string | null>(null);
  useEffect(() => {
    // Another account signed in: whatever was on screen was the last
    // account's, so it goes, and its parse with it. Its stored meal stays
    // under its own key for when it signs back in.
    if (lastReadyKey.current && lastReadyKey.current !== readyKey) {
      parseTokenRef.current += 1;
      parseAbortRef.current?.abort();
      turnsRef.current = [];
      lastReviewRef.current = null;
      setWaitOpen(false);
      setResultOpen(false);
      setFlow({ status: 'idle' });
      // A save card waiting for its tap was the last account's ask.
      setSaveCard(null);
    }
    lastReadyKey.current = readyKey;
    // Any change, a sign-out included, means this account's meal is not read
    // back yet. Without this, signing back in as the same account found
    // "already read" with an idle flow and cleared the store mid-read.
    setRestoredKey((r) => settleRestoredKey(r, readyKey));
    if (!readyKey) return;
    let alive = true;
    AsyncStorage.getItem(readyKey)
      .then((raw) => {
        if (!alive) return;
        const back = unpackReady<Extract<ParseFlow, { status: 'review' }>>(raw);
        if (!back) return;
        // A meal waiting since before the weight fix still carries 15 x "100 g"
        // behind 15 g. New results are fixed on arrival (toParsedItem); this is
        // the one way in that skips it, and - / + steps the stored amount.
        const items = back.meal.items.map((it) => ({ ...it, ...fixWeightLabel(it.quantity, it.serving_label, it.grams) }));
        // The food guide's example stays an example across a restart.
        const { guideExample, ...rest } = back as typeof back & { guideExample?: boolean };
        const fixed = { ...rest, meal: { ...back.meal, items } };
        // The ref is set here, not in the updater (updaters stay pure).
        if (flowRef.current.status === 'idle') exampleCardRef.current = guideExample === true;
        setFlow((f) => (f.status === 'idle' ? fixed : f));
      })
      .catch(() => {})
      .finally(() => { if (alive) setRestoredKey(readyKey); });
    return () => { alive = false; };
  }, [readyKey]);
  useEffect(() => {
    // lib/mealReady decides: a meal waiting for the person is stored, a
    // finished card clears it. An added meal is kept by the food outbox.
    const step = readyStoreStep(flow, { key: readyKey, restoredKey, adding: false });
    if (!readyKey) return;
    // The back chain stays in memory: a card back from a restart starts its
    // undo from there.
    if (step.kind === 'save') AsyncStorage.setItem(readyKey, packReady({ ...step.flow, before: undefined, ...(exampleCardRef.current ? { guideExample: true } : {}) })).catch(() => {});
    else if (step.kind === 'clear') AsyncStorage.removeItem(readyKey).catch(() => {});
  }, [flow, readyKey, restoredKey]);

  // Parse tier (Quick default / Precise for Pro). A ref
  // mirrors the state so onSend reads the CURRENT choice, matching the flowRef
  // idiom above.
  const [parseSpeed, setParseSpeedState] = useState<ParseSpeed>(DEFAULT_PARSE_SPEED);
  const parseSpeedRef = useRef<ParseSpeed>(DEFAULT_PARSE_SPEED);
  const [speedSheetOpen, setSpeedSheetOpen] = useState(false);
  // Step 2 of the food guide lights the Quick / Precise chip.
  const logModeTarget = useSpotlightTarget('log_mode');
  // The dashboard's getting-started "Pick how I log food" lands here with
  // modes=<stamp>: open the mode sheet once per stamp, then clear it (this tab
  // stays mounted, like focus=ai above).
  const { modes: modesParam } = useLocalSearchParams<{ modes?: string }>();
  const modesShown = useRef<string | null>(null);
  useFocusEffect(useCallback(() => {
    if (!modesParam || modesShown.current === modesParam) return;
    modesShown.current = modesParam;
    const t = setTimeout(() => {
      setSpeedSheetOpen(true);
      router.setParams({ modes: undefined });
    }, 350);
    return () => clearTimeout(t);
  }, [modesParam]));
  // Live entitlement for the Precise tier. Trialing counts: a trial that could
  // not reach the tier it is meant to sell is not a trial.
  //
  // Anything else - free, unknown, still loading, offline - reads as NOT
  // entitled, which is the safe direction: it degrades Precise to Quick and
  // still logs the meal. The server holds the real lock (index.ts 402s a free
  // tier asking for super), so a wrong guess here costs a tier, never access.
  const { access: coachAccess } = useCoachAccess();
  const canUsePrecise = coachAccess.state === 'paid' || coachAccess.state === 'trialing';
  const canUsePreciseRef = useRef(canUsePrecise);
  useEffect(() => { canUsePreciseRef.current = canUsePrecise; }, [canUsePrecise]);
  // Both statuses mean "a parse is running": 'analysing' before any rows,
  // 'streaming' once fast mode has painted names but not finished.
  const parseInFlight = flow.status === 'analysing' || flow.status === 'streaming';
  /** Which parse owns the card right now.
   *
   *  Guarding on the raw text is not enough: Discard is reachable mid-stream,
   *  so the user can dismiss a running parse, send something else, and the
   *  abandoned request still resolves and calls setFlow unconditionally -
   *  replacing the meal they are actually looking at. Log the same thing twice
   *  and the texts even match. A counter cannot collide with anything, and it
   *  is the same idiom `checkTokenRef` already uses for the double-check. */
  const parseTokenRef = useRef(0);
  /** Aborts the in-flight streamed parse. Paired with parseTokenRef: the token
   *  decides who may WRITE to the card, this stops the work for whoever may
   *  not. Without it a discarded or navigated-away parse still ran the whole
   *  model call server-side, billed, for a result nobody would ever see. */
  const parseAbortRef = useRef<AbortController | null>(null);
  // Unmount is the case a token cannot cover: there is no card left to guard.
  useEffect(() => () => parseAbortRef.current?.abort(), []);
  useEffect(() => {
    getParseSpeed().then((v) => { parseSpeedRef.current = v; setParseSpeedState(v); });
  }, []);
  // The food search has its own mode switch. Coming back from it, take its
  // pick at once (in memory, no storage wait): its "Log it with Drona"
  // hand-off parses on this same focus, further down, and must run in the
  // mode the user just chose there.
  useFocusEffect(useCallback(() => {
    const v = peekParseSpeed();
    if (v && v !== parseSpeedRef.current) { parseSpeedRef.current = v; setParseSpeedState(v); }
  }, []));
  const pickParseSpeed = (v: ParseSpeed) => {
    track('parse_tier_changed', { from: parseSpeedRef.current, to: v });
    parseSpeedRef.current = v;
    setParseSpeedState(v);
    void setParseSpeed(v);
  };
  // "Just log it" (lib/autoLog). Same ref-mirrors-state idiom as the tier, so
  // onSend reads the choice as of the tap.
  const [autoLog, setAutoLogState] = useState(false);
  const autoLogRef = useRef(false);
  useEffect(() => {
    getAutoLog().then((v) => { autoLogRef.current = v; setAutoLogState(v); });
  }, []);
  const pickAutoLog = (v: boolean) => {
    track('auto_log_toggled', { enabled: v, parse_tier: parseSpeedRef.current });
    autoLogRef.current = v;
    setAutoLogState(v);
    void setAutoLog(v);
  };
  // Sends the diary never confirmed, older than lib/autoLog's PENDING_LOST_MS.
  // Each is one line in the day with Retry: never re-sent silently.
  const [lostSends, setLostSends] = useState<PendingAutoLog[]>([]);
  // A dropped stream gets one follow-up look a few seconds later, while the
  // screen is still up; foreground and mount cover everything after that.
  const sentTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (sentTimerRef.current) clearTimeout(sentTimerRef.current); }, []);

  /** Look every settled pending send up in the diary. Found rows get their
   *  "Added by Drona" chip and the day refreshes; a send the server never took
   *  becomes a visible miss. Runs on mount, on foreground, and once after a
   *  dropped stream. */
  const reconcile = useCallback(async () => {
    if (!supabase) return;
    const r = await reconcilePending(supabase);
    setLostSends(r.lost);
    if (r.found.length === 0) return;
    reload();
    // The card was waiting on one of these: the diary now shows it with its
    // chip, so the card has nothing left to say.
    setFlow((f) => (
      f.status === 'sent' && r.found.some((x) => x.pending.client_id === f.clientId)
        ? { status: 'idle' }
        : f
    ));
  }, [supabase, reload]);
  useEffect(() => {
    void reconcile();
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') void reconcile();
    });
    return () => sub.remove();
  }, [reconcile]);
  // What the chip and the sheet's tick both report: the tier that will run, not
  // merely the one stored. They must agree with onSend, which asks the same
  // question of the same two inputs.
  const canUseAuto = useAutoMode(!!isSignedIn);
  const runningSpeed = effectiveParseSpeed(parseSpeed, canUsePrecise, canUseAuto);
  const [savedListOpen, setSavedListOpen] = useState(false);
  const nowMeal = mealForNow();
  const nowMealLabel = MEALS.find((m) => m.type === nowMeal)?.label ?? tr('this meal');

  // ── Usual foods + copy the day before ──────────────────────────────────────
  // The diary's recent weeks, refetched whenever the day on screen changes
  // shape (an add, an edit, a delete), so what was logged a minute ago can be
  // copied or learned from without a restart. Signed-in only, like parsing.
  // Portion and numbers ride along with the ids: a portion edit keeps the
  // row's id, and the copy sheet and the usual portion must still see it.
  // Lines still saving are left out: the history has nothing new until the
  // save lands, and the read that follows it changes the version anyway.
  const diaryVersion = useMemo(
    () => `${totalsDayIso}|${MEALS.map((m) => byMeal[m.type].filter((e) => !e.pending).map((e) =>
      `${e.id}:${e.quantity}:${e.serving_unit}:${e.kcal}:${e.protein_g}:${e.carb_g}:${e.fat_g}`).join(',')).join('|')}`,
    [byMeal, totalsDayIso],
  );
  // null while the day is still loading: its empty first render would
  // otherwise count as a change and fetch the history twice per open.
  // Counted back from the day on screen when it is in the past, else today.
  const historyAnchor = viewIso < todayIso ? viewIso : todayIso;
  const { history } = useFoodHistory(!isSignedIn ? 'guest' : dayUnknown ? null : diaryVersion, historyAnchor);
  const patterns = useMemo(() => learnPatterns(isSignedIn ? history : [], viewIso, todayIso), [history, viewIso, todayIso, isSignedIn]);
  const prevDate = new Date(viewDate.getFullYear(), viewDate.getMonth(), viewDate.getDate() - 1);
  const prevIso = ymd(prevDate);
  const prevLines = useDayMealLines(history, prevIso);
  const prevLabel = dayLabel(prevDate) === tr('Yesterday') ? tr('Yesterday') : prevDate.toLocaleDateString(locale(), { weekday: 'long' });
  // "yesterday" mid-sentence; a weekday keeps its capital.
  const prevWord = prevLabel === tr('Yesterday') ? tr('yesterday') : prevLabel;
  // A meal with no habit yet starts from the day before's food for it.
  const suggestions = useMemo(
    () => mealsToSuggest(withPreviousDay(patterns, prevLines), byMeal),
    [patterns, prevLines, byMeal],
  );
  const [copyMeal, setCopyMeal] = useState<MealType | null>(null);
  const [coachSeed, setCoachSeed] = useState<CoachSeed | null>(null);
  const [coachOpen, setCoachOpen] = useState(false);
  // The spotlight hints (food box, then Quick/Precise) wait while any sheet is
  // over the screen, or the lit hole would sit on the sheet. Here, below every
  // sheet's state, so none is left out.
  const sheetUp = resultOpen || resultDayOpen || calendarOpen || !!editEntry || fuelOpen || goalOpen
    || waitOpen || speedSheetOpen || savedListOpen || copyMeal !== null || coachOpen;
  // Not when a card or a widget sent the user here to type or talk (focus).
  const hintReady = !!isSignedIn && !focus && !micBusy && flow.status === 'idle' && !sheetUp;
  // The food guide (lib/spotlight): the box with an example ("Try it" fills
  // it), then send. Later, alone: the Quick / Precise chip.
  useSpotlightTour('food_log', hintReady, {
    onAction: () => {
      // Never over a draft: the user's own words stay, and the guide moves
      // on to the send step with them.
      if (text.trim()) return;
      exampleFilledRef.current = true;
      setText(FOOD_EXAMPLE);
      track('food_guide_example', { step: 'filled' });
    },
  });
  // Any send ends the food guide, on either step, while it is paused, or
  // before it ever showed: the user has done what it teaches.
  const foodLogDone = useSpotlightComplete('food_log');
  const foodGuideUsed = useSpotlightTour('food_box', hintReady);
  // A guide we wrote on the server for this account (lib/spotlightServer.ts).
  useServerGuide('nutrition', hintReady);
  // The Fuel days row on the goal sheet, the first time the sheet is open.
  useSpotlightTour('fuel_days', !!isSignedIn && goalOpen && !fuelOpen);
  // Shown or not: they opened Fuel days.
  const fuelDaysUsed = useSpotlightComplete('fuel_days');
  // The copy sheet's guard. State lags a render, so two quick taps could both
  // find the sheet open and copy twice; a ref is set at once.
  const copiedRef = useRef(false);
  // Suggestions already tapped: the double-tap guard (same reason as above),
  // while the row fades out. Not state: the tap must cost one draw, not two.
  const addedRef = useRef<Set<string>>(new Set());
  // Lines just added from a suggestion or a copy, so each wears a quiet Undo
  // until the screen goes away. Entry id -> the whole add, like the Drona chip.
  const [relogged, setRelogged] = useState<Map<string, { ref: LoggedParseRef; label: string }>>(() => new Map());
  // Each meal's suggestions count as shown once per day, not once per render.
  const shownRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (dayUnknown) return;
    for (const m of MEALS) {
      const list = suggestions[m.type];
      const k = `${viewIso}:${m.type}`;
      if (list.length === 0 || shownRef.current.has(k)) continue;
      shownRef.current.add(k);
      track('food_suggestions_shown', {
        meal_type: m.type, count: list.length, usual_count: list.filter((x) => x.usual).length,
        weekday_count: list.filter((x) => x.reason === 'weekday').length,
        previous_day_count: list.filter((x) => x.reason === 'previous_day').length,
        meal_logged: byMeal[m.type].length > 0, is_today: isToday,
      });
    }
  }, [suggestions, dayUnknown, viewIso, byMeal, isToday]);

  const rememberRelog = useCallback((ref: LoggedParseRef, label: string) => {
    setRelogged((cur) => {
      const next = new Map(cur);
      for (const sec of ref.sections) for (const id of sec.entryIds) next.set(id, { ref, label });
      return next;
    });
  }, []);

  const onAddSuggestions = useCallback((meal: MealType, picked: FoodSuggestion[], all: boolean) => {
    if (!supabase) return;
    const items = picked.filter((x) => !addedRef.current.has(x.key));
    if (items.length === 0) return;
    const keys = items.map((x) => x.key);
    for (const k of keys) addedRef.current.add(k);
    const fromPrev = items.every((x) => x.reason === 'previous_day');
    // The lines are in the meal from this call on; the write runs behind it. No
    // await here: the line and its Undo must come in the same draw.
    const { ref, error } = relogLines(supabase, items, meal, viewDate, fromPrev ? 'copy_day' : 'pattern');
    track('food_suggestion_logged', {
      meal_type: meal, item_count: items.length, all, edited: false, is_today: isToday, write_failed: !!error,
      from_previous_day: fromPrev,
    });
    if (error || !ref) {
      for (const k of keys) addedRef.current.delete(k);
      haptics.warning();
      return;
    }
    haptics.success();
    rememberRelog(ref, fromPrev ? tr('Copied from {prevWord}', { prevWord }) : all ? tr('Your usual') : tr('From your usual'));
  }, [supabase, viewDate, isToday, rememberRelog, prevWord]);

  // Once the diary shows the line, mealsToSuggest drops the suggestion and its
  // key goes too, so an Undo brings it back as a fresh, tappable row.
  useEffect(() => {
    if (addedRef.current.size === 0) return;
    const live = new Set(MEALS.flatMap((m) => suggestions[m.type].map((x) => x.key)));
    for (const k of [...addedRef.current]) if (!live.has(k)) addedRef.current.delete(k);
  }, [suggestions]);

  // Change the portion first: the line opens in the review card, the same
  // editor a typed meal gets, and Add writes it. Only from an idle box, so a
  // meal the user is still reviewing is never thrown away for a suggestion.
  const onEditSuggestion = useCallback((meal: MealType, item: FoodSuggestion) => {
    if (flowRef.current.status !== 'idle') { haptics.warning(); return; }
    track('food_suggestion_edited', { meal_type: meal, reason: item.reason, is_today: isToday });
    setCardMinimized(false);
    setFlow({
      status: 'review', raw: item.food_name, words: item.food_name,
      meal: {
        meal_type: meal,
        items: [lineAsItem(item, meal)],
        drona_line: item.reason === 'previous_day'
          ? tr('From {prevWord}. Change the portion if today was different.', { prevWord })
          : tr('Your usual. Change the portion if today was different.'),
      },
      mealType: meal, mealTypePicked: true,
      origin: item.reason === 'previous_day' ? 'copy_day' : 'pattern',
      dayIso: viewIso,
    });
    setResultOpen(true);
  }, [isToday, prevWord, viewIso]);

  useEffect(() => { copiedRef.current = false; }, [copyMeal]);
  const onCopyLines = useCallback((lines: HistoryEntry[]) => {
    if (!supabase || !copyMeal || copiedRef.current) return;
    const meal = copyMeal;
    copiedRef.current = true;
    setCopyMeal(null);
    const { ref, error } = relogLines(supabase, lines, meal, viewDate, 'copy_day');
    track('meal_copied', {
      meal_type: meal, item_count: lines.length, of_count: prevLines[meal].length,
      from_yesterday: prevLabel === tr('Yesterday'), is_today: isToday, write_failed: !!error,
    });
    if (error || !ref) {
      copiedRef.current = false;
      haptics.warning();
      setCopyMeal(meal);
      return;
    }
    haptics.success();
    rememberRelog(ref, tr('Copied from {x}', { x: prevWord }));
  }, [supabase, copyMeal, viewDate, prevLines, prevLabel, isToday, rememberRelog]);

  const onUndoRelog = useCallback(async (ref: LoggedParseRef) => {
    if (!supabase) return;
    track('meal_undone', {
      section_count: ref.sections.length,
      entry_count: ref.sections.reduce((t, sec) => t + sec.entryIds.length, 0),
      via: 'relog',
    });
    // A throw or a failed delete keeps the chip: the lines may still be
    // there, and Undo can be tried again.
    let failed = false;
    try {
      failed = !!(await undoParsedMeal(supabase, ref)).error;
    } catch {
      failed = true;
    }
    if (failed) {
      haptics.warning();
      reload();
      return;
    }
    setRelogged((cur) => {
      const next = new Map(cur);
      for (const sec of ref.sections) for (const id of sec.entryIds) next.delete(id);
      return next;
    });
    reload();
  }, [supabase, reload]);

  // Keep the log-date store synced to the viewed day so every log/edit path
  // (parse bar, food-search, saved meals, entry move) writes to that day. Mirror
  // _logMeal: set it — including right before we navigate to food-search/detail —
  // and NEVER reset on blur. A blur cleanup would fire the instant openSearch()
  // pushes food-search, silently reverting a past-day log back to today.
  useEffect(() => { setLogDate(viewDate); }, [viewDate]);
  useFocusEffect(useCallback(() => { setLogDate(viewDate); }, [viewDate]));

  // kcal per day for the strip's rings. The network fetch runs only when the
  // visible week changes; a log/edit on the viewed day is patched in from the
  // totals we already hold, so one day's change never re-queries all seven.
  const [weekKcal, setWeekKcal] = useState<Record<string, number>>({});
  // The viewed day's live total, mirrored into a ref so the range fetch below can
  // re-apply it at commit time. A fetch in flight when food is logged would
  // otherwise resolve with pre-log rows and clobber the fresh ring.
  const liveKcal = useRef<Record<string, number>>({});
  useEffect(() => {
    let alive = true;
    (async () => {
      // The weeks either side too, so a swipe lands on rings already drawn.
      // Merged, not replaced: weeks swiped past keep their rings.
      const ws = dateFromYmd(weekStartIso);
      const from = new Date(ws.getFullYear(), ws.getMonth(), ws.getDate() - 7);
      const rows = await loadNutritionRange(supabase, from, 21);
      if (!alive) return;
      const map: Record<string, number> = {};
      for (const r of rows) map[r.dayIso] = r.kcal;
      setWeekKcal((prev) => {
        // Fresher than the totals kept for the days seen before, but not than
        // the one on screen, which the next render puts back.
        liveKcal.current = {};
        return { ...prev, ...map };
      });
    })();
    return () => { alive = false; };
  }, [supabase, weekStartIso]);
  // Keyed on totalsDayIso, NOT viewIso: on a day switch viewIso updates a render
  // before the refetch lands, so keying on viewIso would stamp the previous
  // day's kcal onto the newly selected day's ring until the fetch resolved.
  // Put in while drawing, not by an effect into state: that cost the screen a
  // second draw for each logged food. '' means the numbers belong to no day yet
  // (first load, nothing cached).
  if (totalsDayIso) liveKcal.current[totalsDayIso] = totals.kcal;
  const shownWeekKcal = useMemo(
    () => ({ ...weekKcal, ...liveKcal.current }),
    [weekKcal, totalsDayIso, totals.kcal],
  );

  // A log here shows on the phone's widgets at once, not at the next dashboard visit.
  useWidgetFuel(totalsDayIso, totals, targetsOn, !!isSignedIn);

  // Step the diary a day back/forward; never past the last day a log can
  // land on (a few weeks ahead, for planning).
  const stepDay = useCallback((delta: number) => {
    track('nutrition_day_changed', { direction: delta > 0 ? 'forward' : 'back' });
    setViewDate((d) => {
      const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + delta);
      return ymd(next) > ymd(latestLogDay()) ? d : next;
    });
  }, []);

  // A swipe to another week keeps the weekday: Wednesday stays Wednesday,
  // except past the last loggable day, which is as far as a day can go.
  const weekListRef = useRef<FlatList<Date>>(null);
  // The week a swipe already moved to, so the drag-end and momentum-end
  // callbacks for one swipe count once. Cleared when the week changes.
  const swipedWeek = useRef<string | null>(null);
  const onWeekSwipe = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const ws = weekStarts[Math.round(e.nativeEvent.contentOffset.x / winW)];
    if (!ws || ymd(ws) === weekStartIso || ymd(ws) === swipedWeek.current) return;
    swipedWeek.current = ymd(ws);
    track('nutrition_day_changed', { direction: ymd(ws) > weekStartIso ? 'forward' : 'back' });
    const next = new Date(ws.getFullYear(), ws.getMonth(), ws.getDate() + viewDate.getDay());
    setViewDate(ymd(next) > latestIso ? latestLogDay() : next);
  };
  // A slow drag released right on a page boundary settles with no momentum,
  // so onMomentumScrollEnd never fires. Count it here, only when it is
  // already resting on a page (mid-page, the momentum end handles it).
  const onWeekDragEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const x = e.nativeEvent.contentOffset.x;
    if (Math.abs(x - Math.round(x / winW) * winW) < 1) onWeekSwipe(e);
  };
  // ‹ ›, the calendar and "for tomorrow" logs move viewDate without a swipe;
  // bring the strip to its week. A one-week move slides, a jump snaps.
  const lastWeekIndex = useRef(weekIndex);
  useEffect(() => {
    if (weekIndex < 0) return;
    const animated = Math.abs(weekIndex - lastWeekIndex.current) === 1;
    lastWeekIndex.current = weekIndex;
    swipedWeek.current = null;
    weekListRef.current?.scrollToOffset({ offset: weekIndex * winW, animated });
  }, [weekIndex, winW]);

  // The day on screen before a message moved it. Kept past a failed send, so its Retry can go back too.
  const dayBeforeRef = useRef<{ from: Date; to: Date } | null>(null);

  /** `retry`: re-send a "Just log it" send with its ORIGINAL id and day (from
   *  the error card or a "Drona didn't get" line). Forces auto mode even if the
   *  toggle has since been flipped: the user is retrying that send, not making
   *  a new choice.
   *
   *  `from`: a sentence handed over from the food search (lib/pendingParse).
   *  Its meal is the row the user tapped Add on, so it outranks the card's and
   *  the clock's guess; its day is the one that screen was logging to. */
  const runParse = useCallback(async (
    raw: string,
    retry?: { clientId: string; logDate: string },
    from?: { mealHint: MealType; day: Date },
    /** Meal photos from app/food-photo (lib/foodPhoto). `raw` is then the
     *  user's note and may be empty. With a card under review its foods join
     *  that card; else it starts a new one. */
    photo?: { images: PhotoShot[]; retried?: boolean },
    /** The food guide's example meal: reviewed, never auto-logged or saved. */
    example?: boolean,
  ) => {
    const t = raw.trim();
    if ((!t && !photo) || !supabase) return;
    // Only the guide's example, sent as filled, is an example. Any other
    // send makes the card the user's own, a correction typed on the
    // example's card too ("and a banana"): that meal is saved on Add.
    // Line edits (- / +, a line's portion) keep it an example: the guide's
    // own tip says to try them.
    // A retry of the example's own failed read is still the example.
    const isExample = !!example
      || (exampleCardRef.current && flowRef.current.status === 'error' && isGuideExample(t));
    // "2 eggs for tomorrow": the message names its own day. Go there first, so
    // the diary on screen, the card's Add and a "Just log it" write all land on
    // it, and send the parser the food without the date. A retry keeps the day
    // it was first sent for and only needs the same words taken out.
    // A photo's note is read whole: its day came with the hand-off.
    const named = photo ? null : readLogDayPhrase(t);
    const sendText = named ? named.rest : t;
    const logDay = !retry && named ? named.date : (from?.day ?? viewDate);
    if (!retry) dayBeforeRef.current = null; // a new message never uses the day of a failed one
    if (!retry && ymd(logDay) !== ymd(viewDate)) {
      if (named) dayBeforeRef.current = { from: viewDate, to: logDay };
      if (named) track('nutrition_day_changed', { direction: named.date > viewDate ? 'forward' : 'back', source: 'text' });
      setViewDate(logDay);
    }
    // Only a day ("for tomorrow"): moving there was the whole ask.
    if (!sendText && !photo) return;
    // Set only once the send really starts (not on a call that stopped above).
    exampleCardRef.current = isExample;
    setNameOffer(null);
    setCardMinimized(false);
    saveArrivedRef.current = null;
    // A save card that is done (saved, or failed with its reason shown) has
    // said its piece. One still waiting for its tap stays.
    if (!retry) setSaveCard((c) => (c?.result ? null : c));
    // A meal still under review is context for the next line: "make it a small
    // one" should correct THAT samosa, not log a second one. Captured before we
    // switch to 'analysing' (which drops the reviewed meal from flow).
    // A photo's foods join the card too, but the photo is read on its own (see
    // `sentCard`).
    // Its day is fixed here: this send may move the diary to another one.
    const prevReview = flowRef.current.status === 'review'
      ? { ...flowRef.current, dayIso: flowRef.current.dayIso ?? ymd(viewDate) }
      : null;
    // A photo for another day gets its own card; the arrow goes back to this one.
    const joins = !!prevReview && (!photo || photoJoinsCard(prevReview.dayIso, ymd(logDay)));
    const pendingMeal = !retry && !photo && flowRef.current.status === 'declined' ? flowRef.current.pendingMeal : null;
    // An answer to a question about a photo meal, or the Retry of one that
    // failed to send: still a photo meal, so never auto-logged
    // (lib/foodPhoto answersPhotoMeal).
    const flowNow = flowRef.current;
    const fromPhotoAnswer = answersPhotoMeal(
      { status: flowNow.status, fromPhoto: (flowNow.status === 'declined' || flowNow.status === 'error') && !!flowNow.fromPhoto },
      !!pendingMeal,
    );
    // The photos this message is about: its own, or those of the question it answers.
    const itsPhotos = photo ? photo.images.map((i) => i.uri)
      : fromPhotoAnswer && (flowNow.status === 'declined' || flowNow.status === 'error') ? flowNow.photos ?? []
      : [];
    // A RETRY carries no context, deliberately. It re-sends one specific past
    // send, so the meal on screen is not what it is about: passing `pending`
    // here made the retry text arrive as a CORRECTION of an unrelated reviewed
    // meal, mutating a card the user was still deciding on while the lost send
    // was never re-sent at all. The stored pending record survived, so the miss
    // line simply came back later and the damage looked unrelated to the tap.
    // `words` is the card's whole history: `raw` is only the last message that
    // rebuilt it, so after a correction the first one is gone from `raw`.
    const pending = retry || !prevReview
      ? null
      : { text: prevReview.raw, words: prevReview.words ?? prevReview.raw, items: prevReview.meal.items };
    // What the server is told about the card. Nothing for a photo: it reads one
    // as a new meal and refuses it beside a card, so the lines are joined here.
    const sentCard = photo ? null : pending;
    // Leaving the review this check belonged to. Without this the stale index
    // rides into the NEXT card and freezes Add/Edit/Remove behind a spinner on
    // an unrelated line until the abandoned 5-9s lookup finally settles.
    setChecking(null);
    const token = ++parseTokenRef.current;
    parseAbortRef.current?.abort();
    const ac = new AbortController();
    parseAbortRef.current = ac;
    // "Just log it" applies to a fresh meal only. With a review card on screen
    // the user is in review mode for THAT meal whatever the toggle says: a
    // follow-up corrects the card, it never commits behind it. (The server
    // enforces the same rule on previous_items.)
    //
    // A retry is the exception and keeps its own identity: it was an auto send
    // when it was made, and re-sending it is not a new choice about the toggle.
    // It cleared `pending` above, so the two rules do not fight.
    // Never for a photo: its portions are a read the user checks first.
    const auto = retry
      ?? (!pending && !photo && !fromPhotoAnswer && !isExample && autoLogRef.current
        ? { clientId: newAutoLogClientId(), logDate: ymd(logDay) }
        : null);
    if (auto) {
      // Pending BEFORE the request leaves: if the app dies mid-stream, the next
      // open still knows to look for this send in the diary.
      if (retry) await touchPending(auto.clientId);
      else await addPending({ client_id: auto.clientId, text: t, sent_at: Date.now(), log_date: auto.logDate });
      setLostSends((l) => l.filter((x) => x.client_id !== auto.clientId));
    }
    // The thread this message belongs to. A retry re-sends one past message
    // with no context (see `pending`), so it carries no thread either.
    const thread = retry ? null : beginSend(threadRef.current, {
      now: Date.now(), hasCard: !!sentCard, ended: threadEndedRef.current, newId: newAutoLogClientId,
    });
    if (thread) {
      threadRef.current = thread.state;
      // A new conversation (the last card was added, or 30 minutes idle)
      // starts with no turns: an old chat must not steer this message. A card
      // still on screen keeps its turns: they are what a correction to it needs.
      if (thread.fresh && !pending) turnsRef.current = [];
    }
    /** What this answer did to the card, counted the way the server counts. */
    const settleThread = (answer: FoodThreadAnswer) => {
      if (thread && threadRef.current?.id === thread.state.id) {
        threadRef.current = afterAnswer(threadRef.current, thread.send, answer, Date.now());
      }
      // The server has this send, so it has the close it carried. Cleared
      // here, not at send time: a send that never arrives keeps it for the next.
      if (thread?.send.closed && threadEndedRef.current?.id === thread.send.closed.id) threadEndedRef.current = null;
    };
    // The card before this message, so the return arrow (and a cancel while
    // it is read) can go back one step instead of throwing the card away.
    const back: ReviewBack | null = prevReview ? { review: prevReview, turns: turnsRef.current.slice(), last: t } : null;
    inFlightBackRef.current = back;
    // A new send owns the arrival: a cancel flag left from before must not
    // swallow this answer.
    cancelledRef.current = false;
    /** A card this message left on screen remembers the card before it. */
    const stamp = (f: ParseFlow & { status: 'review' }): ParseFlow & { status: 'review' } => (back ? withBack(f, back) : f);
    setFlow(photo
      ? { status: 'analysing', raw: photoShownText(t), auto: false, statusLabel: tr('Reading your photo') }
      : { status: 'analysing', raw: t, auto: !!auto });
    // Every send gets the calm wait, a follow-up typed on the result screen
    // too: the sheet paints over the result (declared after it), and the
    // answer opens the result again (arrivalAction 'show').
    // The sheet lives in the app window, so the keyboard would sit over it.
    Keyboard.dismiss();
    setWaitOpen(true);
    // Earlier turns must not steer a photo's read. They are kept when it joins
    // a card, for the next typed correction.
    if (photo && !prevReview) turnsRef.current = [];
    const turns = retry || photo ? [] : turnsRef.current.slice();
    // A photo's turn is replaced with the words its read made (below), so a
    // follow-up reads what the card was built from.
    pushTurn('user', photo ? photoTurnText(t) : t);
    // The card on screen is a better hint than the wall clock. "and a dosa"
    // added to a meal the user has placed in Dinner must join THAT meal, and
    // sending mealForNow() split the card in two whenever the clock disagreed:
    // an appended line has no carried section to fall back on, so the hint is
    // the only thing standing between it and the hour. Falls back to the clock
    // for a first-shot log, which is what it was always for.
    const args = {
      text: sendText,
      // Drona needs the day we took out: "move my workout to tomorrow".
      typedText: named ? t : null,
      // A food-search hand-off names its meal outright: the user tapped Add
      // on Breakfast, so Breakfast it is, card or clock notwithstanding. Words
      // that name a meal ("for dinner") still win on the server.
      mealHint: from?.mealHint ?? prevReview?.mealType ?? mealForNow(),
      previous: sentCard,
      pendingMeal,
      turns,
      autoLog: auto,
      // The food bar can draw a save card, so it asks for creates.
      canCreate: true,
      coachCards: true,
      thread: thread?.send ?? null,
      images: photo ? photo.images.map((i) => ({ media_type: i.media_type, data: i.data, ...(i.scale ? { scale: i.scale } : {}) })) : null,
    };
    // Streaming is only worth it on a first-shot log: a correction needs the
    // full pipeline anyway, and parseMealStreaming falls back on its own, but
    // not opening the stream saves the wasted round trip. Precise takes the
    // full-pipeline road with speed 'super'. Quick and Auto stream.
    const tier = effectiveParseSpeed(parseSpeedRef.current, canUsePreciseRef.current, peekAutoMode());
    // What the message says about its tier; a Precise correction says no
    // speed, so the paid lookup is not run twice (lib/parseSpeed messageSpeed).
    // A photo is read on its own, as a first message, and always names its tier.
    const sent = { ...args, ...messageSpeed(tier, !!sentCard), tier };
    const parseStartedAt = Date.now();
    track('meal_parse_started', {
      tier,
      auto_log: !!auto,
      is_correction: !!sentCard,
      chars: t.length,
      photos: photo?.images.length ?? 0,
    });
    const res = photo
      // A photo is never streamed: its rows exist only after the read.
      ? await parseMeal(supabase, { ...sent, speed: sent.speed ?? 'fast', signal: ac.signal })
      : pending || tier === 'precise'
      // `tier` on every message, corrections too: the server routes a Precise
      // thread's later messages on it, while `speed` keeps a correction smart.
      ? await parseMeal(supabase, { ...sent, signal: ac.signal })
      // Quick's `args` carry no tier, as before. Auto's must, so the JSON
      // fallback of a dropped stream is Auto too.
      : await parseMealStreaming(supabase, tier === 'auto' ? sent : args, (rows) => {
        // A stream that resolves after the user has moved on must not repaint
        // the card they are now looking at.
        if (parseTokenRef.current !== token) return;
        setFlow((cur) => (
          cur.status === 'analysing' && cur.raw === t ? { status: 'streaming', raw: t, rows, auto: cur.auto } : cur
        ));
      }, ac.signal, (label) => {
        if (parseTokenRef.current !== token) return;
        setFlow((cur) => (cur.status === 'analysing' && cur.raw === t ? { ...cur, statusLabel: label } : cur));
      });
    // From here on we are writing to the card. If another parse has started, or
    // the user discarded this one, this result is stale - drop it whole rather
    // than let any branch below (declined, cap, error, review) speak for a
    // parse the user has moved on from.
    if (parseTokenRef.current !== token) return;
    // "Just log it" bookkeeping. Any real answer means the server is done with
    // this send, logged or not, so it leaves the pending list. `sent` is the
    // one non-answer: the stream dropped and the server may still be writing,
    // so it stays pending and a reconcile settles it. `error` stays too: a
    // transport failure cannot say whether the request arrived, and the card's
    // Retry re-uses the same id so the server writes at most once.
    if (auto && res.kind !== 'sent' && res.kind !== 'error') void removePending(auto.clientId);
    // A send still settling reached the server, which writes its thread
    // after it finishes. A cap or an error never reaches the thread write, so
    // it does not count as activity: the two idle clocks stay the same.
    if (res.kind === 'sent') {
      settleThread('unchanged');
      setFlow({ status: 'sent', raw: t, message: res.message, clientId: auto?.clientId ?? '' });
      if (sentTimerRef.current) clearTimeout(sentTimerRef.current);
      sentTimerRef.current = setTimeout(() => { void reconcile(); }, 6000);
      return;
    }
    // A reply that is not a meal (an answer, or a failure) must NOT discard a
    // meal still under review — that is unlogged work the user would have to
    // retype. Keep the card and show the reply as a notice on it.
    const moved = dayBeforeRef.current;
    if (res.kind !== 'error') dayBeforeRef.current = null;
    if (res.kind === 'declined') {
      // "Move my workout to tomorrow" named a day, but not for food: back to
      // the day that was on screen, unless the user has moved on since.
      if (res.answers && named && moved) setViewDate((cur) => (ymd(cur) === ymd(moved.to) ? moved.from : cur));
      settleThread(res.cleared ? 'cleared' : 'unchanged');
      // A photo with nothing to log leaves no turns: the next typed message
      // must not carry a photo the server never logged. One that asks a
      // question keeps the exchange, with the read's words as the user's turn.
      if (photo && (prevReview || !res.pendingMeal)) turnsRef.current = withoutPhotoTurn(turnsRef.current);
      else {
        if (photo && res.pendingMeal) turnsRef.current = withPhotoText(turnsRef.current, res.pendingMeal.text);
        pushTurn('drona', res.message);
      }
      // The shared rule (lib/foodBarCard.ts): a reply keeps the card; the user
      // removing the last line clears it. Keeping it would show the line they
      // just deleted under a message saying it is gone, which is also what the
      // X button already does at the last item.
      const kept = cardAfter(prevReview?.meal.items ?? null, { kind: 'declined', cleared: !!res.cleared });
      if (res.cleared) {
        setFlow({ status: 'idle' });
        return;
      }
      const seed: CoachSeed | null = res.coachCard ? { said: t, reply: res.message, card: res.coachCard } : null;
      if (prevReview && kept) {
        setFlow(stamp({ ...prevReview, meal: { ...prevReview.meal, items: kept }, notice: photo && res.pendingMeal ? PHOTO_UNSURE_ON_CARD : res.message, seed: photo && res.pendingMeal ? null : seed, proposal: res.proposal ?? null }));
        return;
      }
      setFlow({
        status: 'declined', raw: photo ? photoShownText(t) : t, message: res.message, pendingMeal: res.pendingMeal, seed,
        // A second question keeps the photo origin, also after a Retry.
        ...(staysPhotoMeal({ photo: !!photo, answersPhoto: fromPhotoAnswer, asksAgain: !!res.pendingMeal }) ? { fromPhoto: true, photos: itsPhotos } : {}),
      });
      return;
    }
    // The free tier's daily logs ran out. This is a paywall, not a breakage:
    // routing it through the error path told users "Something broke on my end"
    // and hid the upgrade entirely. Say what actually happened, keep their text
    // so nothing is lost, and open the same paywall the coach chat opens.
    if (res.kind === 'cap') {
      track('limit_reached', { feature: 'meal_parse', kind: res.scope, used: res.used ?? null, limit: res.limit ?? null });
      const capLine = capNotice(res);
      // The photo was never read: its turn goes, so nothing later reads it.
      if (photo) turnsRef.current = withoutPhotoTurn(turnsRef.current);
      // A photo that was never read leaves no turns at all.
      if (!photo) pushTurn('drona', capLine);
      if (prevReview) setFlow(stamp({ ...prevReview, notice: capLine, proposal: null }));
      // An answer to a photo meal's question keeps that meal and its photo
      // mark, so the same answer sent after an upgrade is still never
      // auto-logged. Every other capped send is as before.
      else setFlow({
        status: 'declined', raw: photo ? photoShownText(t) : t, message: capLine,
        ...(fromPhotoAnswer && pendingMeal ? { pendingMeal, fromPhoto: true, photos: itsPhotos } : {}),
      });
      router.push({ pathname: '/upgrade', params: { context: capUpgradeContext(res) } });
      return;
    }
    if (res.kind === 'error') {
      track('meal_parse_failed', {
        tier, duration_ms: Date.now() - parseStartedAt, auto_log: !!auto, photo: !!photo,
        ...(res.failure ? { reason: res.failure.reason, went_background: res.failure.wentBackground, retried: res.failure.retried } : {}),
      });
      // A photo that failed once is kept (in memory) for one Retry; a second
      // failure is said plainly. Its turn goes either way (a Retry adds it).
      if (photo) turnsRef.current = withoutPhotoTurn(turnsRef.current);
      // A photo meant for a card: the card stays, and says so. The return
      // arrow brings the note back.
      if (photo && prevReview) {
        setFlow(stamp({ ...prevReview, notice: tr('I could not read that photo. Take it again, or type what you ate.'), proposal: null }));
        return;
      }
      if (photo && !photo.retried) {
        setFlow({
          status: 'error', raw: photoShownText(t), message: tr('I could not read that photo. Try it again.'),
          photo: { images: photo.images, note: t, mealHint: args.mealHint, day: logDay },
        });
        return;
      }
      if (photo) {
        // The note goes back in the box, so typing the meal costs no retyping.
        if (t) setText((cur) => cur.trim() ? cur : t);
        setFlow({ status: 'declined', raw: photoShownText(t), message: tr('I could not read that photo. Take it again, or type what you ate.') });
        return;
      }
      // Clear any standing proposal: it answered the previous message, and
      // leaving it up would attach "use these numbers" to an error the user
      // just got for something else entirely.
      if (prevReview) { setFlow(stamp({ ...prevReview, notice: res.message, proposal: null })); return; }
      setFlow({
        status: 'error', raw: t, message: res.message,
        ...(auto ? { clientId: auto.clientId, logDate: auto.logDate } : {}),
        ...(fromPhotoAnswer ? { fromPhoto: true, photos: itsPhotos } : {}),
      });
      return;
    }
    // Drona drafted a food or meal the user asked to save. Normalized with the
    // same function the chat uses, so a draft that cannot be acted on (no
    // calories, no items) becomes a plain reply instead of a card with a dead
    // button.
    if (res.kind === 'create') {
      const create = parseCoachFoodCreate(res.tool, res.input);
      if (!create) {
        const line = tr('I could not put that one together. Give me the name and the calories and I will save it.');
        if (photo) turnsRef.current = withoutPhotoTurn(turnsRef.current);
        if (prevReview) setFlow(stamp({ ...prevReview, notice: line, proposal: null }));
        else setFlow({ status: 'declined', raw: photo ? photoShownText(t) : t, message: line });
        return;
      }
      track('drona_food_create_proposed', {
        kind: create.kind,
        item_count: create.lines.length,
        kcal: create.totals.kcal,
        log_now: create.logNow,
        estimated: create.estimated.length > 0 || create.lines.some((l) => l.estimated),
      });
      settleThread('unchanged');
      pushTurn('drona', create.summary || tr('Save {name}?', { name: create.name }));
      // The save card goes BESIDE the meal card. The meal card comes back as
      // it was, with its words and turns, so a Discard or a Save on the save
      // card leaves the lunch the user was logging right where it was.
      saveArrivedRef.current = token;
      // A newer save card takes the place of one not tapped yet: the latest
      // ask is the one the user means. The meal card is not touched. One that
      // is saving right now stays until its answer lands: replacing it would
      // hide that result and leave a card a second tap could save twice.
      setSaveCard((cur) => (cur?.busy ? cur : { create, result: null, busy: false, day: logDay }));
      // The shared rule (lib/foodBarCard.ts, the eval uses it too): a save card
      // leaves the meal card's lines as they were. Its notice and proposal
      // answered the message before this one, so they go.
      const kept = cardAfter(prevReview?.meal.items ?? null, { kind: 'create' });
      setFlow(prevReview && kept
        ? stamp({ ...prevReview, meal: { ...prevReview.meal, items: kept }, notice: null, proposal: null })
        : { status: 'idle' });
      return;
    }
    settleThread('meal');
    // A photo meal: the turn and the card's text become the words the photo
    // read made, so "the rice was one cup" corrects them like typed food.
    const photoText = photo ? res.photoText ?? null : null;
    if (photoText) turnsRef.current = withPhotoText(turnsRef.current, photoText);
    // Its own card: the other meal's chat is not about it.
    if (photo && !joins) turnsRef.current = turnsRef.current.slice(-1);
    pushTurn('drona', res.meal.drona_line);
    // "Just log it": the server already wrote these lines, so there is nothing
    // left to review and no card to show. The rows themselves are the receipt -
    // they land in their own sections wearing "Added by Drona - Undo", which is
    // the same undo the card's strip used to offer.
    //
    // A card here also read as an invitation to reply, and a reply after a
    // WRITE is not a correction. `previous` is only sent for a meal still under
    // review (see prevReview), so "make that 2 rotis" came back as a brand new
    // meal and was logged a SECOND time on top of the first. Nothing on screen
    // to answer is the honest shape of a send that is already finished.
    //
    // The turns go with it. They are what lets "and a dosa" attach to the meal
    // before it, and attaching to a meal that is already in the diary is the
    // same double-write by another route. This send is closed; the next
    // message starts a new one.
    if (auto && res.logged) {
      // The server wrote the diary itself, so none of the client writers
      // (logParsedMeal / logFood / logSavedMeal) run. Without this line the
      // whole "Just log it" mode is invisible in the meal_logged breakdown.
      noteFoodLogged();
      track('meal_logged', {
        method: 'auto',
        item_count: res.meal.items.length,
        kcal: Math.round(res.meal.items.reduce((t, it) => t + (it.kcal ?? 0), 0)),
        meal_type: res.meal.meal_type ?? null,
        section_count: res.logged.sections.length,
        tier,
        duration_ms: Date.now() - parseStartedAt,
      });
      markAddedByDrona(res.logged);
      reload();
      // In the diary: this thread is done, and the next message starts one.
      endThreadOnAdd();
      turnsRef.current = [];
      autoLandedRef.current = sectionsOf(res.meal);
      if (shouldOfferName(res.meal.items, nameMealCloses())) setNameOffer(res.meal.items);
      // The answer to a question asked beside the food still has to be read.
      setFlow(res.answers ? { status: 'declined', raw: t, message: res.meal.drona_line, logged: true } : { status: 'idle' });
      return;
    }
    // Asked to log, and the server sent it back for review instead. Say why
    // on the card; the meal itself is fine to Add by hand.
    if (auto && res.autoLogSkipped) {
      track('meal_auto_log_skipped', { reason: res.autoLogSkipped, tier, item_count: res.meal.items.length });
    }
    const skippedNotice = auto && res.autoLogSkipped === 'implausible'
      ? tr('One of these numbers looked off to Drona AI, so it left the line for you to check before it goes in.')
      : auto && res.autoLogSkipped === 'write_error'
      ? tr('Drona AI could not write that to your diary. Check it and tap Add.')
      : null;
    // The user's own section pick outranks a guess made from the follow-up
    // text alone; without a pick we take the server's.
    const carried = joins ? prevReview : null;
    const keptMealType = carried?.mealTypePicked ? carried.mealType : null;
    // Parsed, not logged. Seed the section selector from the LINES, the same
    // rule onAdd, onRemoveItem, onEditSave and onMoveGroup already follow. The
    // meal-level field is only the fallback for a line that carries none, and
    // the two can disagree: it is the server's own guess and an older build
    // falls back to the time-of-day hint there, while each line carries the
    // section the parse resolved. Reading the meal-level field put a card whose
    // lines all said dinner behind a chip row and a button reading "Add to
    // Breakfast", and onAdd then wrote the lines to Dinner - the button lied
    // about where the food was going. Verified on device by forcing the
    // disagreement; the head is stamped back so a later fallback agrees too.
    const headOf = (its: ParsedMealItem[]): MealType =>
      its[0]?.meal_type ?? res.meal.meal_type;
    const said = photoText ?? (photo ? photoShownText(t) : t);
    const words = pending && joins ? `${prevReview?.words ?? pending.text}; ${said}` : undefined;
    // A follow-up either CORRECTS the pending meal (replace its lines) or ADDS
    // to it (append) — appending is what keeps "and a dosa" from silently
    // dropping the samosa the user already reviewed.
    const reviewFlow = stamp((pending && joins && (photo || !res.meal.corrects_previous))
      ? (() => {
          // The shared rule: new lines join the card on screen.
          const items = cardAfter(pending.items, { kind: 'meal', items: res.meal.items, correctsPrevious: false });
          const head = keptMealType ?? headOf(items);
          return {
            status: 'review',
            raw: `${pending.text}; ${said}`,
            words,
            meal: { ...res.meal, items, meal_type: head },
            mealType: head,
            mealTypePicked: carried?.mealTypePicked,
            dayIso: carried?.dayIso ?? ymd(logDay),
            tier: carried?.tier ?? tier,
            photos: cardPhotos(carried?.photos, itsPhotos),
            name: carried?.name,
          };
        })()
      : (() => {
          const head = keptMealType ?? headOf(res.meal.items);
          return {
            status: 'review',
            raw: photoText ?? (res.meal.continued_pending && pendingMeal ? `${pendingMeal.text}; ${t}` : t),
            words,
            meal: { ...res.meal, meal_type: head },
            mealType: head,
            mealTypePicked: carried?.mealTypePicked,
            dayIso: carried?.dayIso ?? ymd(logDay),
            tier: carried?.tier ?? tier,
            photos: cardPhotos(carried?.photos, itsPhotos),
            name: carried?.name,
          };
        })());
    // A food that is only PART of a saved meal was searched as asked ("oats",
    // saved "Oats with milk"). Offer the saved meal as a choice, never a swap:
    // the numbers on the card do not change unless the user taps. Loaded
    // BEFORE the card is set, so the card appears once, whole (I15 below).
    const offer = !skippedNotice && reviewFlow.status === 'review'
      ? await savedMealOffer(supabase, reviewFlow.meal.items, res.savedSuggestions ?? [])
      : null;
    if (parseTokenRef.current !== token) return;
    setFlow(
      photo && prevReview && !joins ? { ...reviewFlow, notice: PHOTO_OTHER_DAY }
      : skippedNotice ? { ...reviewFlow, notice: skippedNotice }
      : offer && reviewFlow.status === 'review' ? { ...reviewFlow, notice: offer.notice, proposal: offer.proposal }
      : reviewFlow,
    );
    // I15: NOTHING fires after this point. The card the user is reading is the
    // card they will log. The automatic web refine that used to run here swapped
    // numbers in while Add was already live, so a user could tap Add on 180 kcal
    // and log 240 - a review step whose contents change is not a review step.
    // Web lookups are now user-initiated only (the challenge button on a
    // low-confidence line) and belong to Super mode.
  }, [supabase, viewDate, reload, reconcile]);

  /** Index of the pending line being corrected (null = editor closed). Edits
   *  are pure client state: nothing is written until Add, so a correction just
   *  patches the reviewed meal in place. */
  const [editIndex, setEditIndex] = useState<number | null>(null);
  // The meal on the result screen: its lines, then Add. Waits while any
  // sheet is over the result (the line editor, the day picker, save).
  useSpotlightTour(
    'meal_check',
    !!isSignedIn && resultOpen && flow.status === 'review'
      && editIndex === null && !resultDayOpen && !saveItems && !waitOpen,
  );
  /** Index of the line a user-initiated web check is running on (I14). */
  /** The double-check in flight, or null.
   *
   *  Identified by a unique TOKEN, not by row index and not by the card's text.
   *  An index alone cannot say which card it belongs to: check row 0, discard,
   *  check row 0 of the next card, and the abandoned request's cleanup sees
   *  0 === 0 and unfreezes the live card's buttons mid-lookup - reopening the
   *  live-Add race I15 closed. Adding the raw text narrows that but does not
   *  shut it: log the same thing twice and both cards share a `raw`. A counter
   *  cannot collide with anything. */
  const [checking, setChecking] = useState<{ token: number; index: number } | null>(null);
  const checkTokenRef = useRef(0);
  const checkingIndex = checking?.index ?? null;
  const onEditItem = useCallback((i: number) => setEditIndex(i), []);

  /** I14: the user asked us to double-check ONE line.
   *
   *  Deliberately NOT runParse: that flips the flow to 'analysing', which drops
   *  the card off screen. The whole point here is that the meal stays put and
   *  only the line being checked shows activity.
   *
   *  It sends the same thing typing a challenge would send, so it lands on the
   *  existing researchPrevious path and comes back as a proposal with the
   *  "use these / keep mine" choice already built. The button is the
   *  discoverability fix; the machinery underneath is unchanged.
   */
  const onCheckItem = useCallback(async (i: number) => {
    const f = flowRef.current;
    if (f.status !== 'review' || !supabase) return;
    const item = f.meal.items[i];
    if (!item) return;
    // Captured for the staleness checks below. The lookup takes 5-9s, which is
    // plenty of time for the user to discard this card, start a new parse, edit
    // this line, or remove a different one.
    const raw = f.raw;
    const key = (it: ParsedMealItem) => `${it.food_name.toLowerCase()}|${it.grams}`;
    const originalKey = key(item);
    const token = ++checkTokenRef.current;
    setChecking({ token, index: i });
    try {
      // The app sends at most CARD_MAX_LINES previous lines. A tapped line past
      // that is sent on its own, so the check still reaches it; only this line
      // is ever applied from the answer, so the others need not ride along.
      const far = i >= CARD_MAX_LINES;
      const res = await parseMeal(supabase, {
        // Phrased as ACCEPTING a lookup, not as asking a question. Tapping the
        // button IS the request, so the turn must land on requests_research
        // (which actually searches) rather than asks_about_previous (which
        // explains the provenance and then offers to search). Device-tested:
        // "is the X number right?" came back "Want me to look up the label
        // online?", asking the user to confirm something they had just done.
        // Food names are NOT ours: OFF is crowd-sourced and FatSecret rows come
        // from a third party, so a name is untrusted text being interpolated
        // into a model prompt. Strip newlines and control characters and cap the
        // length so a crafted product name cannot append instructions of its
        // own. Low severity - the lookup is bounded and its output is a
        // schema-constrained macro panel - but the guard costs nothing.
        // The user's own words when the server sent them: the card's name can
        // be the wrong row itself (a different brand's bar), and searching for
        // it would only "confirm" the mistake.
        text: `yes, look up the label for ${
          (item.said_name ?? item.food_name).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 80)
        } online and check these numbers`,
        mealHint: f.mealType,
        previous: { text: f.raw, items: far ? [item] : f.meal.items },
        // Only this line is looked up; the rest of the card stays as it is.
        researchLine: far ? 0 : i,
        turns: turnsRef.current.slice(),
        // A Precise card's check goes to the food agent, which has the label
        // lookup. Without this it ran as the retired middle tier and could
        // land on a reply with no web tool (lib/parseSpeed doubleCheckRoute).
        ...doubleCheckRoute(f.tier, effectiveParseSpeed(parseSpeedRef.current, canUsePreciseRef.current, peekAutoMode())),
      });
      // The daily allowance covers this lookup too, so a cap here has to say so
      // and open the paywall. Handled BEFORE setFlow: routing is a side effect
      // and a state updater may be replayed or discarded, so it cannot live in
      // one. Falling through to the updater's `return cur` was silent — the
      // spinner just cleared and the tap looked like it did nothing.
      if (res.kind === 'cap') {
        track('limit_reached', { feature: 'meal_parse', kind: res.scope, used: res.used ?? null, limit: res.limit ?? null });
        const capLine = capNotice(res);
        // The state update is guarded; the NAVIGATION has to be guarded by the
        // same test. A check the user abandoned (they discarded the card, or
        // parsed something else) must not interrupt what they are doing now by
        // throwing the paywall over it. flowRef is the committed flow, so this
        // reads the same state the updater would, without a side effect inside
        // an updater.
        const stillCurrent = flowRef.current.status === 'review'
          && flowRef.current.raw === raw
          && checkTokenRef.current === token;
        setFlow((cur) => (
          cur.status === 'review' && cur.raw === raw
            ? { ...cur, notice: capLine, proposal: null }
            : cur
        ));
        if (stillCurrent) {
          router.push({ pathname: '/upgrade', params: { context: capUpgradeContext(res) } });
        }
        return;
      }
      setFlow((cur) => {
        // STALENESS GUARDS. The old automatic refine had these and the first
        // version of this handler dropped them, which rebuilt the very race I15
        // exists to remove - just started by a button instead of a timer.
        if (cur.status !== 'review') return cur;
        // Different meal entirely: the user discarded and parsed something else
        // while this was in flight.
        if (cur.raw !== raw) return cur;
        // The line we asked about must still BE that line. Keyed on name AND
        // grams, not name alone, so two same-named entries of different sizes
        // (a 75 g chai and a 150 g chai) cannot cross-apply, and so an edit the
        // user made mid-flight is never silently overwritten.
        const atIndex = cur.meal.items[i];
        if (!atIndex || key(atIndex) !== originalKey) return cur;
        if (res.kind === 'declined') {
          // Either nothing trustworthy was found, or the web disagreed enough
          // that the server offered its answer instead of applying it.
          return { ...cur, notice: res.message, proposal: res.proposal ?? null };
        }
        if (res.kind === 'parsed') {
          // The server returns a parsed meal when the web AGREED closely enough
          // that swapping is not a material change; a real disagreement comes
          // back as a proposal above. So applying here is the server's call,
          // not a silent overwrite of something the user would dispute.
          //
          // But apply it to the TAPPED LINE ONLY. researchPrevious looks up
          // every previous item, so taking its whole item list would rewrite
          // lines the user never asked about - which is precisely the mutation
          // I15 exists to stop, just triggered by a button instead of a timer.
          // Prefer the exact name+grams match; fall back to name only, and to
          // the sole item when the lookup returned just one.
          // The server hands every line back in the order it was sent, and a
          // looked-up line may come back under the user's own words (said_name)
          // rather than the card's name, so position is the last fallback.
          const sentAt = far ? 0 : i;
          const sentCount = far ? 1 : Math.min(cur.meal.items.length, CARD_MAX_LINES);
          const found = res.meal.items.find((r) => key(r) === originalKey)
            ?? res.meal.items.find(
              (r) => r.food_name.toLowerCase() === item.food_name.toLowerCase(),
            )
            ?? (res.meal.items.length === sentCount ? res.meal.items[sentAt] ?? null : null)
            ?? (res.meal.items.length === 1 ? res.meal.items[0] : null);
          if (!found) return { ...cur, notice: tr('I could not improve that one.') };
          const items = cur.meal.items.map((it, idx) => (idx === i ? found : it));
          return { ...cur, meal: { ...cur.meal, items }, notice: res.meal.drona_line };
        }
        if (res.kind === 'error') {
          // Fire-and-forget still owes the user a word. Without this the
          // spinner just vanishes and the tap looks like it did nothing.
          return { ...cur, notice: tr('Could not reach the web just now. Your numbers are unchanged.') };
        }
        if (res.kind === 'create') {
          // A Precise check now says it can take agent answers, so a save card
          // is possible in theory. A check has nowhere to draw one; say the
          // line is unchanged rather than let the tap look like it did nothing.
          return { ...cur, notice: tr('I could not improve that one.') };
        }
        return cur;
      });
    } finally {
      // Clear only if THIS check is still the one running. Anything newer owns
      // the state now and an abandoned request must not touch it.
      setChecking((curr) => (curr?.token === token ? null : curr));
    }
  }, [supabase]);
  // How many times the user corrected the card before adding it. Read by
  // onAdd so "accepted untouched" and "fixed three lines first" are separable.
  const editCountRef = useRef(0);
  /** One tap on a variant chip: the line becomes the variant the user also
   *  logs, priced from their own numbers (lib/variantSwap). Pure client state
   *  like every card edit; nothing is written until Add. */
  const onSwapItem = useCallback((i: number, k: number) => {
    // Counted only when there is a line to swap: a tap that lands after the
    // card moved on is not an edit.
    const cur = flowRef.current;
    if (cur.status !== 'review' || !cur.meal.items[i]?.alternatives?.[k]) return;
    editCountRef.current += 1;
    track('parse_proposal_edited', { action: 'swap_variant' });
    setFlow((f): ParseFlow => {
      if (f.status !== 'review' || !f.meal.items[i]) return f;
      const items = f.meal.items.map((it, idx) => (idx === i ? swapToAlternative(it, k) : it));
      return { ...f, meal: { ...f.meal, items } };
    });
  }, []);

  /** One - or + on a line's amount in the result screen. Every number on
   *  the line moves with it (lib/mealReady scaleLine). */
  const onStepAmount = useCallback((i: number, dir: 1 | -1) => {
    const cur = flowRef.current;
    if (cur.status !== 'review' || !cur.meal.items[i]) return;
    editCountRef.current += 1;
    track('parse_proposal_edited', { action: 'step_amount', direction: dir > 0 ? 'more' : 'less' });
    haptics.tick();
    setFlow((f): ParseFlow => {
      if (f.status !== 'review' || !f.meal.items[i]) return f;
      const items = f.meal.items.map((it, idx) => (
        idx === i ? scaleLine(it, stepFood(it.quantity, it.serving_label, foodUnit, dir)) : it
      ));
      return { ...f, meal: { ...f.meal, items } };
    });
  }, [foodUnit]);

  const onRemoveItem = useCallback((i: number) => {
    editCountRef.current += 1;
    track('parse_proposal_edited', { action: 'remove_item' });
    setFlow((f): ParseFlow => {
      if (f.status !== 'review') return f;
        const items = f.meal.items.filter((_, idx) => idx !== i);
      if (items.length === 0) {
        // The card is gone; its edit count must not leak into the next one.
        editCountRef.current = 0;
        return { status: 'idle' };
      }
      // Removing the last line of a section collapses the card, exactly as a
      // group move does, so the head is recomputed here for the same reason:
      // a stale card-level section is what onAdd falls back to for any line
      // that carries none.
      const head = items[0]?.meal_type ?? f.meal.meal_type;
      return { ...f, mealType: head, meal: { ...f.meal, items, meal_type: head } };
    });
  }, []);
  const onEditSave = useCallback((patch: ParsedMealItem) => {
    editCountRef.current += 1;
    track('parse_proposal_edited', { action: 'edit_item', source: patch.source ?? null });
    setFlow((f) => {
      if (f.status !== 'review' || editIndex === null) return f;
      // A different food now: the user's old words no longer name this line,
      // and a later double check must not look up the food they replaced.
      const before = f.meal.items[editIndex];
      const renamed = before && patch.food_name.trim().toLowerCase() !== before.food_name.trim().toLowerCase();
      const line = renamed ? { ...patch, said_name: undefined } : patch;
      const items = f.meal.items.map((it, i) => (i === editIndex ? line : it));
      // The editor can move one line, which can leave the card with a single
      // section. Keep the card-level field on the first line so a later
      // fallback reads the surviving section rather than an emptied one.
      const head = items[0]?.meal_type ?? f.meal.meal_type;
      return { ...f, mealType: head, meal: { ...f.meal, items, meal_type: head } };
    });
    setEditIndex(null);
  }, [editIndex]);

  const onSend = useCallback(() => {
    const t = text.trim();
    if (!t) return;
    // 'streaming' is mid-parse too: fast mode flips to it ~1.2s in, when the
    // first rows land but the parse is still running. Guarding only on
    // 'analysing' re-opened the send control and let a second parse race the
    // first, and setFlow(reviewFlow) below is unconditional, so whichever
    // finished last won regardless of which meal the user meant.
    if (flow.status === 'analysing' || flow.status === 'streaming') return;
    // Guest fallback: no JWT means parse_meal would 401, so route to the
    // manual picker exactly as the old bar did.
    if (!isSignedIn) { openSearch(mealForNow()); return; }
    foodLogDone();
    setText('');
    // The guide's example, sent as it was filled: a card to look at, never
    // a diary write (not even with "Just log it" on).
    const example = exampleFilledRef.current && isGuideExample(t);
    exampleFilledRef.current = false;
    if (example) track('food_guide_example', { step: 'sent' });
    void runParse(t, undefined, undefined, undefined, example);
  }, [text, isSignedIn, flow.status, runParse, foodLogDone]);

  const onMealTypeChange = useCallback((m: MealType) => {
    editCountRef.current += 1;
    track('parse_proposal_edited', { action: 'change_section', to: m });
    setFlow((f) => {
      if (f.status !== 'review') return f;
      // The chip row moves the WHOLE meal, so it stamps every line rather than
      // only the card-level field. That is what makes the lines the single
      // source of truth for where this meal goes: onAdd can then just read
      // them, instead of deciding between a card-level value and per-line ones
      // and getting that choice wrong whenever the two disagree.
      return {
        ...f,
        mealType: m,
        mealTypePicked: true,
        meal: { ...f.meal, meal_type: m, items: f.meal.items.map((it) => ({ ...it, meal_type: m })) },
      };
    });
  }, []);

  /** Multi-section card: move every line of one group to another section. */
  const onMoveGroup = useCallback((from: MealType, to: MealType) => {
    if (from !== to) {
      editCountRef.current += 1;
      track('parse_proposal_edited', { action: 'move_group', from, to });
    }
    setFlow((f) => {
      if (f.status !== 'review' || from === to) return f;
      const items = f.meal.items.map((it) => (it.meal_type === from ? { ...it, meal_type: to } : it));
      const head = items[0]?.meal_type ?? f.meal.meal_type;
      // mealType moves too, and that is not cosmetic. Moving the last group out
      // of a section collapses the card back to ONE section, and onAdd then
      // takes the single-section branch and stamps flow.mealType over every
      // line. Left stale, moving breakfast into snacks logged the meal to
      // breakfast - the section the user had just emptied.
      return {
        ...f,
        meal: { ...f.meal, items, meal_type: head },
        mealType: head,
      };
    });
  }, []);

  // A second tap during the write must not log the meal twice. State lags a
  // render; this ref names the meal at once.
  const addedReviewRef = useRef<ParseFlow | null>(null);
  /** Undo from the "Added" toast: the lines come out and the meal goes back
   *  to waiting, so an Undo is never a silent discard. */
  const onUndoAdd = useCallback(async (ref: LoggedParseRef, review: Extract<ParseFlow, { status: 'review' }>, named?: Promise<{ id?: string }>) => {
    if (!supabase) return;
    track('meal_undone', {
      section_count: ref.sections.length,
      entry_count: ref.sections.reduce((t, sec) => t + sec.entryIds.length, 0),
      via: 'toast',
    });
    let failed = false;
    try {
      failed = !!(await undoParsedMeal(supabase, ref)).error;
    } catch {
      failed = true;
    }
    reload();
    if (failed) {
      haptics.warning();
      toastRef.current.error(tr('That did not undo. The food is still in your diary.'));
      return;
    }
    haptics.tap();
    addedReviewRef.current = null;
    if (flowRef.current.status === 'idle') setFlow(review);
    // The name goes too: the next Add saves it with the foods as they are then.
    const id = (await named)?.id;
    if (!id) return;
    // Left behind, it is an extra saved meal: the next Add's name is newer, so
    // that one is logged. Only counted, because the food did come out.
    const left = await deleteSavedMeal(supabase, id).catch(() => ({ error: 'failed' }));
    if (left.error) track('saved_meal_delete_failed', { via: 'undo' });
  }, [supabase, reload]);

  const onAdd = useCallback(() => {
    if (flow.status !== 'review' || !supabase || addedReviewRef.current === flow) return;
    // The food guide's example: the user has seen the whole path, and this
    // meal was never theirs. Close the card and say so; nothing is written.
    if (exampleCardRef.current) {
      exampleCardRef.current = false;
      track('food_guide_example', { step: 'add_not_saved' });
      haptics.success();
      clearCard();
      // Long enough to read: it explains why the diary did not change.
      toast.success(tr('That was an example, so I did not save it. Now log your own.'), { durationMs: 4500 });
      return;
    }
    const review = flow;
    addedReviewRef.current = review;
    // The LINES say where they go, always. Every control that can change a
    // section now writes it onto the lines (the chip row stamps all of them,
    // a group header stamps its group, the line editor stamps one), so there
    // is no second opinion to reconcile here. meal_type rides along only as
    // the fallback for a line that carries none, which is what an older
    // server's response looks like.
    const meal = { ...review.meal, meal_type: review.mealType };
    const day = review.dayIso ? dateFromYmd(review.dayIso) : viewDate;
    const sections = sectionsOf(meal);
    const destination = sections.length > 1
      ? tr('{n} meals', { n: sections.length })
      : lc(MEALS.find((m) => m.type === sections[0])?.label ?? tr('your diary'));
    // The lines are in their meals from this call on, and kept on the phone
    // until the database has them (lib/foodOutbox): nothing here waits.
    const { ref, error } = logParsedMeal(supabase, meal, day, review.origin ?? 'ai');
    if (review.origin) {
      track('food_suggestion_logged', {
        meal_type: review.mealType, item_count: review.meal.items.length, all: false,
        edited: editCountRef.current > 0, is_today: isToday, write_failed: !!error,
        from_previous_day: review.origin === 'copy_day',
      });
    }
    if (!review.origin) {
      track('parse_proposal_accepted', {
        item_count: review.meal.items.length,
        section_count: sections.length,
        edit_count: editCountRef.current,
        meal_type_picked: !!review.mealTypePicked,
        is_today: isToday,
        write_failed: !!error,
      });
    }
    if (error || !ref) {
      addedReviewRef.current = null;
      haptics.warning();
      // Keep the reviewed meal so Retry re-attempts the write (see onRetry).
      setFlow({ status: 'error', raw: review.raw, message: tr('Could not add that. Try again.'), meal: review.meal, mealType: review.mealType, words: review.words, origin: review.origin, dayIso: review.dayIso, tier: review.tier, photos: review.photos, name: review.name });
      return;
    }
    editCountRef.current = 0;
    // The card is in the diary, so its thread is done (lib/foodThread.ts).
    endThreadOnAdd();
    // A meal for another day takes the diary there, so the lines are seen.
    if (ymd(day) !== viewIso) setViewDate(day);
    setResultOpen(false);
    setCardMinimized(false);
    setFlow({ status: 'idle' });
    haptics.success();
    const name = nameToSave(review);
    let named: Promise<{ id?: string; error?: string }> | undefined;
    let undone = false;
    if (name) {
      const items = review.meal.items;
      named = createSavedMeal(supabase, { name, kind: 'meal', servings: 1, serving_label: null, items })
        .catch(() => ({ error: 'failed' }));
      void named.then((r) => {
        if (r.error) {
          // After Undo the food is out again, so there is nothing to report.
          if (!undone) toastRef.current.error(tr('The food is in your diary, but I could not save the name.'));
          return;
        }
        setNameMealCloses(0);
        track('saved_meal_saved', { mode: 'create', source: 'parse_card', item_count: items.length, kcal: Math.round(items.reduce((t, it) => t + it.kcal, 0)), photo: !!review.photos?.length });
      });
    }
    toastRef.current.show({
      type: 'success',
      text: name ? tr('Added to {destination}. {name}', { destination, name: sayNextTime(name) }) : tr('Added to {destination}', { destination }),
      action: { label: tr('Undo'), onPress: () => { undone = true; void onUndoAdd(ref, review, named); } },
      durationMs: UNDO_MS,
    });
  }, [flow, supabase, viewDate, viewIso, isToday, onUndoAdd]);

  const onRetry = useCallback(() => {
    if (flow.status !== 'error') return;
    // A failed photo send, re-sent once with the same shots and note.
    if (flow.photo) {
      const kept = flow.photo;
      void runParse(kept.note, undefined, { mealHint: kept.mealHint, day: kept.day }, { images: kept.images, retried: true });
      return;
    }
    // A write failure kept the meal → re-show the review card (tapping Add re-writes
    // it, to the current day). Only re-run the AI parse if the meal is gone.
    if (flow.meal && flow.mealType) {
      setFlow({ status: 'review', raw: flow.raw, meal: flow.meal, mealType: flow.mealType, words: flow.words, origin: flow.origin, dayIso: flow.dayIso ?? viewIso, tier: flow.tier, photos: flow.photos, name: flow.name });
    } else {
      // A failed "Just log it" send retries under its ORIGINAL id (see ParseFlow).
      void runParse(
        flow.raw,
        flow.clientId && flow.logDate ? { clientId: flow.clientId, logDate: flow.logDate } : undefined,
      );
    }
  }, [flow, runParse, viewIso]);

  // Save the food or meal Drona drafted, and log it too when the user said they
  // ate it. Guarded against a double tap, which would put a duplicate in My
  // Meals. Logs to the day on screen, same as every other add from this box.
  const onApplyCreate = useCallback(async () => {
    if (!saveCard || saveCard.busy || saveCard.result || !supabase) return;
    const { create } = saveCard;
    setSaveCard({ ...saveCard, busy: true });
    const res = await applyCoachFoodCreate(supabase, create, mealForNow(), saveCard.day);
    track('drona_food_create_applied', { kind: create.kind, logged: res.logged, ok: !res.error });
    setSaveCard((cur) => (cur && cur.create === create ? { ...cur, busy: false, result: res } : cur));
    if (res.savedMealId) {
      if (res.logged) reload();
      haptics.success();
    } else {
      haptics.warning();
    }
  }, [saveCard, supabase, reload]);

  /** Close the card with no verdict on it. Discard calls this after counting a
   *  rejection; editing your words calls it without one, since taking the words
   *  back to change them is not a no to the meal. */
  const clearCard = useCallback(() => {
    editCountRef.current = 0;
    setChecking(null);
    setCardMinimized(false);
    // Discard is reachable mid-parse. Bumping the token orphans whatever is in
    // flight so it cannot resurrect the card the user just threw away, and the
    // abort stops that work rather than merely ignoring its answer.
    parseTokenRef.current += 1;
    parseAbortRef.current?.abort();
    turnsRef.current = [];
    lastReviewRef.current = null;
    setWaitOpen(false);
    setResultOpen(false);
    setFlow({ status: 'idle' });
  }, []);

  const onDismiss = useCallback(() => {
    // Cancelling a follow-up while it is read stops that message only. The
    // card it was about stays, as it was before the message.
    const plan = cancelPlan(flow.status === 'analysing' || flow.status === 'streaming', inFlightBackRef.current);
    if (plan.kind === 'back') {
      track('food_followup_cancelled', { flow_status: flow.status });
      parseTokenRef.current += 1;
      parseAbortRef.current?.abort();
      inFlightBackRef.current = null;
      cancelledRef.current = true;
      turnsRef.current = plan.turns;
      setWaitOpen(false);
      setFlow(plan.review);
      return;
    }
    track('parse_proposal_rejected', {
      flow_status: flow.status,
      item_count: flow.status === 'review' ? flow.meal.items.length : null,
      edit_count: editCountRef.current,
    });
    clearCard();
  }, [flow, clearCard]);

  /** Undo from a diary row's "Added by Drona" chip: the whole send that row
   *  came from, which is the action being undone. Removing one line is what
   *  tapping the row already does. */
  const onUndoRow = useCallback(async (ref: LoggedParseRef) => {
    if (!supabase) return;
    track('meal_undone', {
      section_count: ref.sections.length,
      entry_count: ref.sections.reduce((t, s) => t + s.entryIds.length, 0),
    });
    // A failed delete keeps the chip, so Undo can be tried again.
    let failed = false;
    try {
      failed = !!(await undoParsedMeal(supabase, ref)).error;
    } catch {
      failed = true;
    }
    if (failed) {
      haptics.warning();
      reload();
      return;
    }
    forgetAddedByDrona(ref);
    reload();
  }, [supabase, reload]);

  /** Deletes every row waiting behind the Undo bar, one at a time so two lines
   *  of one meal never race the empty-meal cleanup. A failed one comes back. */
  const commitRemoves = useCallback(async () => {
    if (removeTimer.current) { clearTimeout(removeTimer.current); removeTimer.current = null; }
    const batch = pendingRemoves.current;
    pendingRemoves.current = [];
    if (!batch.length || !supabase) return;
    const failed: string[] = [];
    for (const e of batch) {
      try {
        if ((await deleteMealEntry(supabase, e)).error) failed.push(e.id);
        else track('meal_entry_deleted', { meal_type: e.meal_type, kcal: Math.round(e.kcal), via: 'swipe' });
      } catch {
        failed.push(e.id);
      }
    }
    if (failed.length) {
      setRemovedIds((ids) => { const next = new Set(ids); for (const id of failed) next.delete(id); return next; });
      haptics.warning();
      // A newer swipe's Undo bar may be up. Replacing it would leave those
      // rows to delete with no Undo, and the failed rows reappearing say enough.
      if (!pendingRemoves.current.length) toastRef.current.error(failed.length === 1 ? tr('That food did not delete. It is back on the list.') : tr('{n} foods did not delete. They are back on the list.', { n: failed.length }));
    }
    reload();
  }, [supabase, reload]);
  const commitRef = useRef(commitRemoves);
  commitRef.current = commitRemoves;

  /** Undo brings back every row removed since the bar appeared. */
  const undoRemoves = useCallback(() => {
    if (removeTimer.current) { clearTimeout(removeTimer.current); removeTimer.current = null; }
    const back = pendingRemoves.current;
    pendingRemoves.current = [];
    if (!back.length) return;
    setRemovedIds((ids) => { const next = new Set(ids); for (const e of back) next.delete(e.id); return next; });
    haptics.tap();
  }, []);

  /** A row swiped off the screen. Each new swipe restarts the Undo window, so
   *  clearing a meal line by line ends in one bar: "Removed 3 foods · Undo".
   *  False when it cannot be removed now, so the swiped row springs back. */
  const onRemoveEntry = useCallback((e: LoggedEntry) => {
    if (!supabase) { haptics.warning(); return false; }
    if (pendingRemoves.current.some((p) => p.id === e.id)) return true;
    pendingRemoves.current = [...pendingRemoves.current, e];
    setRemovedIds((ids) => new Set(ids).add(e.id));
    haptics.medium();
    const n = pendingRemoves.current.length;
    toastRef.current.show({
      type: 'success',
      text: n === 1 ? tr('Removed {food_name}', { food_name: e.food_name }) : tr('Removed {n} foods', { n }),
      action: { label: tr('Undo'), onPress: undoRemoves },
      durationMs: UNDO_MS,
    });
    if (removeTimer.current) clearTimeout(removeTimer.current);
    removeTimer.current = setTimeout(() => { void commitRef.current(); }, COMMIT_MS);
    return true;
  }, [supabase, undoRemoves]);

  // Leaving the screen or the app sends the deletes now: the Undo goes with it.
  useFocusEffect(useCallback(() => () => {
    if (!pendingRemoves.current.length) return;
    toastRef.current.hide();
    void commitRef.current();
  }, []));
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      // Background only: 'inactive' is also the notification shade or a
      // system prompt, which would drop the Undo bar early.
      if (next !== 'background' || !pendingRemoves.current.length) return;
      toastRef.current.hide();
      void commitRef.current();
    });
    return () => sub.remove();
  }, []);

  // The name row is about the meal just added: it does not wait for a later visit.
  useFocusEffect(useCallback(() => () => setNameOffer(null), []));

  // A sentence the food search's "Log it with Drona" row left for this box.
  // Taking it clears it, so it runs once however often this effect re-runs
  // (runParse changes identity with the day; a re-focus finds nothing). It
  // waits while a parse is still running here, as the composer's send does,
  // and then goes in exactly as if typed into the box: with a card under
  // review it is a follow-up to that card, never a silent discard of it.
  useFocusEffect(useCallback(() => {
    if (!supabase || !isSignedIn || parseInFlight) return;
    const p = takePendingParse();
    if (!p) return;
    void runParse(p.text, undefined, { mealHint: p.meal, day: p.day });
  // `focus`: the widget's message opens this screen with the words it could not log.
  }, [supabase, isSignedIn, parseInFlight, runParse, focus]));

  // The food box's camera button (lib/foodPhoto photoButtonShows). The flag
  // is read once; until it loads the button stays hidden.
  const [photoFlag, setPhotoFlag] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void getFlagVariant(FOOD_PHOTO_FLAG, 'off').then((r) => { if (alive) setPhotoFlag(r.variant); });
    return () => { alive = false; };
  }, []);

  // Meal photos the camera screen left (lib/foodPhoto). Same rules as the
  // sentence above: taken once, and only while no parse is running here.
  // Waits for the flag; a hand-off where photo logging is not allowed (a
  // deep link on an older build) is dropped, never sent.
  useFocusEffect(useCallback(() => {
    if (!supabase || !isSignedIn || parseInFlight || photoFlag === null) return;
    const p = takePendingPhoto(Date.now(), discardShots);
    if (!p) return;
    if (!photoLoggingAllowed({ flag: photoFlag, os: Platform.OS, version: Application.nativeApplicationVersion, dev: __DEV__ })) {
      discardShots(p.images);
      // Said, not dropped in silence. A card or reply already on screen stays.
      setFlow((f) => (f.status === 'idle'
        ? { status: 'declined', raw: photoShownText(p.note), message: tr("Meal photos aren't on in this version yet. Type what you ate and I'll log it.") }
        : f));
      return;
    }
    photoFiles.add(p.images.map((i) => i.uri));
    void runParse(p.note, undefined, { mealHint: p.meal, day: p.day }, { images: p.images });
  }, [supabase, isSignedIn, parseInFlight, runParse, photoFlag]));
  // The photo files stay while a card shows them, and a moment longer: Undo
  // brings the card back. A card back from a restart names its own files.
  const [photoFiles] = useState(() => photoKeeper(
    (uris) => discardShots(uris.map((uri) => ({ uri }))),
    UNDO_MS + 2000,
    (uris) => { AsyncStorage.setItem(PHOTO_FILES_KEY, JSON.stringify(uris)).catch(() => {}); },
  ));
  // What the last run of the app left behind. Read before this run writes its
  // own list, and added once a waiting card is back, so its photos are held.
  const [photosLeft] = useState(() => AsyncStorage.getItem(PHOTO_FILES_KEY).then(keptPhotoFiles, () => []));
  const cardIsBack = !!readyKey && restoredKey === readyKey;
  useEffect(() => {
    if (cardIsBack) void photosLeft.then((uris) => photoFiles.add(uris));
  }, [cardIsBack, photosLeft, photoFiles]);
  useEffect(() => {
    if (flow.status === 'review') photoFiles.add(flow.photos ?? []);
    if (flow.status === 'idle') photoFiles.release();
    else photoFiles.hold();
  }, [flow, photoFiles]);
  // The app can be closed from the background, so the wait ends there.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => { if (next === 'background') photoFiles.flush(); });
    return () => { sub.remove(); photoFiles.flush(); };
  }, [photoFiles]);
  const showPhoto = photoButtonShows({
    flag: photoFlag,
    os: Platform.OS,
    version: Application.nativeApplicationVersion,
    dev: __DEV__,
    signedIn: !!isSignedIn,
    // A failed Add keeps its meal for Retry; a photo would throw it away.
    busy: (flow.status === 'error' && !!flow.meal) || parseInFlight,
  });
  // The row's one round button: mic or send (lib/foodBoxRow).
  const micAvailable = useMicAvailable();
  // The words as they talk. Two controls share the row, so four lines hold less.
  const draft = useMicDraft(text, setText, { tail: 110 });
  const rowSlot = roundSlot({ hasText: text.trim().length > 0, micAvailable, micBusy });
  // A photo for the card on screen goes to that card's meal and day.
  const cardMeal = flow.status === 'review' ? flow.mealType : null;
  const cardDay = flow.status === 'review' ? flow.dayIso : undefined;
  const openPhoto = useCallback(() => {
    track('meal_photo_opened', {});
    Keyboard.dismiss();
    // Leaving the screen closes the full-screen meal; coming back opens it again.
    reopenResultRef.current = resultOpenRef.current;
    router.push({ pathname: '/food-photo', params: { meal: cardMeal ?? mealForNow(), day: cardDay ?? ymd(viewDate) } });
  }, [viewDate, cardMeal, cardDay]);
  // From a widget: focus=mic starts the mic, focus=camera opens the meal camera,
  // focus=said only brings this screen up (the words are waiting, see above).
  // Where the mic or the camera is not there, the text box opens instead.
  useFocusEffect(useCallback(() => {
    if (focus !== 'mic' && focus !== 'camera' && focus !== 'said') return;
    if (focus !== 'said' && !isSignedIn) return;
    if (focus === 'camera' && photoFlag === null) return; // Still being read.
    const t = setTimeout(() => {
      if (focus === 'camera' && showPhoto) openPhoto();
      else if (focus === 'mic' && rowSlot === 'mic') setMicStart((n) => n + 1);
      else if (focus !== 'said') inputRef.current?.focus();
      router.setParams({ focus: undefined });
      // A cold start still reads the plan, and the mic comes with the plan.
    }, focus === 'mic' && rowSlot !== 'mic' ? 3000 : 350);
    return () => clearTimeout(t);
  }, [focus, isSignedIn, photoFlag, showPhoto, openPhoto, rowSlot]));

  /** A send the server never took, re-sent under the SAME id and day. */
  const onRetryLost = useCallback((p: PendingAutoLog) => {
    setLostSends((l) => l.filter((x) => x.client_id !== p.client_id));
    void runParse(p.text, { clientId: p.client_id, logDate: p.log_date });
  }, [runParse]);
  const onForgetLost = useCallback(async (p: PendingAutoLog) => {
    await removePending(p.client_id);
    setLostSends((l) => l.filter((x) => x.client_id !== p.client_id));
  }, []);

  const eaten = { kcal: totals.kcal, protein: totals.protein_g, carb: totals.carb_g, fat: totals.fat_g };
  const viewDayHasFood = MEALS.some((m) => byMeal[m.type].some((e) => !removedIds.has(e.id)));
  // One story, one narrator: Drona's line must agree with the ring. Placeholder
  // logic until the coach reads the day for real (edge fn).
  const surplus = eaten.kcal - targets.kcal;
  // A day still ahead holds a plan, not food eaten, so it gets its own line.
  const dronaLine = viewIso > todayIso
    ? surplus > 0
      ? tr('That plan runs {surplus} over. Trim it now and the day lands on target.', { surplus: fmtK(surplus) })
      : tr('Planning ahead. Build the day here and keep the ring inside your goal.')
    : surplus > 0
    ? tr("You're {surplus} over today. Ease up at dinner and the week still balances.", { surplus: fmtK(surplus) })
    : !viewDayHasFood
    ? viewIso < todayIso
      ? tr('No food logged on this day.')
      : tr("Nothing logged yet today. Tell me what you ate and I'll add it up.")
    : tr("Good start. Get one more protein hit in at lunch and you're on pace.");

  const s = makeStyles(C);

  // Shared by the inline card and the result screen, so a choice made on
  // either is the same change to the meal.
  const acceptProposal = () => setFlow((f) => {
    if (f.status !== 'review' || !f.proposal) return f;
    // The proposal replaces the LINES, never their placement. Each
    // incoming line inherits the section of the line it stands in
    // for, matched by name and falling back to position, so
    // accepting better numbers for a breakfast item cannot move it.
    // POSITION first, then name. A name-keyed map cannot tell two
    // same-named lines in different sections apart - the later key
    // overwrites the earlier - and a proposal is a positional
    // replacement of the same list, so the index is the stronger
    // handle. The name is the fallback for a reordered list.
    const key = (n: string) => n.trim().toLowerCase();
    const bySection = new Map(f.meal.items.map((it) => [key(it.food_name), it.meal_type]));
    const items = f.proposal.items.map((it, i) => {
      const atIdx = f.meal.items[i];
      const positional = atIdx && key(atIdx.food_name) === key(it.food_name)
        ? atIdx.meal_type
        : undefined;
      return {
        ...it,
        meal_type: it.meal_type ?? positional ?? bySection.get(key(it.food_name)) ?? f.mealType,
      };
    });
    return { ...f, meal: { ...f.meal, items }, notice: null, proposal: null };
  });
  const dismissNotice = () => setFlow((f) => (f.status === 'review' ? { ...f, notice: null, proposal: null } : f));
  // `logged`: the food is in the diary, so its words sent again would log it twice.
  const editWordsBlocked = parseInFlight || flow.status === 'sent' || (flow.status === 'declined' && !!flow.logged) || (flow.status === 'error' && (!!flow.clientId || !!flow.meal || !!flow.photo));
  const editWords = () => {
    if (flow.status === 'idle') return;
    // The example's words go back to the box: sent again unchanged, they are
    // still the example (onSend checks the text).
    if (exampleCardRef.current) exampleFilledRef.current = true;
    // A card a follow-up moved on: one step back. The card goes back to how
    // it was before that message, and only that message returns to the box.
    // Local edits made since that message go with it (lib/foodCardBack).
    // The server takes the app's card as the base on the next send
    // (foodThreads recordThreadMessage: the app's lines win, and a base
    // behind the server's is written on top), so the older version is safe.
    // A cancelled follow-up the server still finished is healed the same way.
    const back = flow.status === 'review' ? stepBack(flow) : null;
    if (flow.status === 'review' && back) {
      track('food_text_reused', { from: 'card', flow_status: flow.status, chars: back.last.length, step_back: true });
      parseTokenRef.current += 1;
      setChecking(null);
      turnsRef.current = back.turns;
      // The name is about the meal, not about that message.
      setFlow({ ...back.review, name: flow.name });
      setText((cur) => boxAfterBack(back.last, cur));
      // The box sits under the result screen: close it so the words are seen.
      setResultOpen(false);
      inputRef.current?.focus();
      return;
    }
    // The first message: nothing earlier to go back to, so the meal starts
    // over. (`words` is the whole chat only on a card back from a restart,
    // which keeps no steps.)
    const raw = flow.status === 'review' && flow.words ? flow.words : flow.raw;
    track('food_text_reused', { from: 'card', flow_status: flow.status, chars: raw.length });
    clearCard();
    // Keep a half-typed follow-up: it rides after the words, not over them.
    setText((cur) => (cur.trim() ? `${raw}, ${cur.trim()}` : raw));
    inputRef.current?.focus();
  };

  // What the result screen draws: the meal under review, or, while a
  // correction typed there is read, the meal it is correcting.
  const shownReview = flow.status === 'review' ? flow : parseInFlight && resultOpen ? lastReviewRef.current : null;
  const closeWait = () => { track('meal_wait_closed', { status: flow.status }); setWaitOpen(false); };
  const closeResult = () => setResultOpen(false);
  // One of Drona's change cards, opened in his chat with the words that led to
  // it (lib/coachSeed). Kept after a close, so the sheet can slide away.
  const seed = flow.status === 'declined' || (flow.status === 'review' && flow.notice === flow.seed?.reply) ? flow.seed ?? null : null;
  const openSeed = () => {
    if (!seed) return;
    Keyboard.dismiss();
    // The result screen is above the chat: it folds to its strip first.
    setResultOpen(false);
    setCoachSeed(seed);
    setCoachOpen(true);
    if (flow.status === 'declined') setFlow({ status: 'idle' });
    else dismissNotice();
  };
  const seedAction = seed ? { label: seedButtonLabel(seed.card.name), onPress: openSeed } : null;

  /** The inline card above the food box: a decline, an error, a "Just log
   *  it" send still settling, and a reviewed meal folded to its one-line
   *  strip while it waits (the meal itself opens full screen). */
  const renderParseCard = (extra: Partial<React.ComponentProps<typeof ParsedMealCard>>) => {
    if (flow.status === 'idle') return null;
    return (
      <ParsedMealCard
        state={flow.status as ParseCardState}
        rawText={flow.raw}
        maxHeight={cardMaxHeight}
        hardMaxHeight={Math.max(0, hardAvail)}
        // Fast mode's settling window: real names, shimmering numbers.
        streamingRows={flow.status === 'streaming' ? flow.rows : null}
        meal={flow.status === 'review' ? flow.meal : null}
        mealType={flow.status === 'review' ? flow.mealType : undefined}
        message={
          flow.status === 'declined' || flow.status === 'error' || flow.status === 'sent' ? flow.message : null
        }
        autoLogging={(flow.status === 'analysing' || flow.status === 'streaming') && !!flow.auto}
        statusLabel={flow.status === 'analysing' ? flow.statusLabel ?? null : null}
        onMealTypeChange={onMealTypeChange}
        onMoveGroup={flow.status === 'review' ? onMoveGroup : undefined}
        notice={flow.status === 'review' ? flow.notice ?? null : null}
        proposalLabel={flow.status === 'review' ? flow.proposal?.note ?? null : null}
        onAcceptProposal={acceptProposal}
        onDismissNotice={dismissNotice}
        replyAction={seedAction}
        // Frozen while a check is in flight: editing or removing a line
        // mid-lookup shifts indices and races the write below.
        onEditItem={flow.status === 'review' && checkingIndex === null ? onEditItem : undefined}
        checkingIndex={flow.status === 'review' ? checkingIndex : null}
        onCheckItem={flow.status === 'review' ? onCheckItem : undefined}
        onRemoveItem={flow.status === 'review' && checkingIndex === null ? onRemoveItem : undefined}
        onSwapItem={flow.status === 'review' && checkingIndex === null ? onSwapItem : undefined}
        onAdd={flow.status === 'review' ? onAdd : undefined}
        onRetry={flow.status === 'error' ? onRetry : undefined}
        onDismiss={onDismiss}
        // Editing the words starts this meal over: a send while a card is
        // in review would be read as a correction to it.
        // Not on 'sent', nor on a "Just log it" send that failed in transport
        // (it carries a clientId): the server may already be writing that
        // meal. Retry keeps the id and is safe; resending the words is not.
        // Nor while Add is writing, nor after Add failed (the error card
        // keeps the meal): the write may still have landed, and the words
        // left in the box could log the meal twice. Retry is the safe path.
        onEditWords={editWordsBlocked ? undefined : editWords}
        minimized={cardMinimized}
        onToggleMinimize={() => setCardMinimized((v) => !v)}
        {...extra}
      />
    );
  };

  return (
    <View style={[s.root, { backgroundColor: C.background }]}>
      <HeroWash height={460} />
      {/* iOS has no swipe back on a tab route: this strip gives one. */}
      <EdgeBackStrip onBack={() => router.back()} />
      <BackSwipeScroll onBack={() => router.back()}>
      <ScrollView
        keyboardDismissMode="on-drag"
        // The blurred day behind the open card is out of the screen-reader
        // tree too; the card and the food box (outside this list) stay in it.
        accessibilityElementsHidden={resultOpen}
        importantForAccessibility={resultOpen ? 'no-hide-descendants' : 'auto'}
        contentContainerStyle={{ paddingTop: insets.top + Spacing.sm, paddingBottom: 0 }}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        onScroll={onDayScroll}
        scrollEventThrottle={16}
        refreshControl={<OrbRefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      >
        <RefreshOrb refreshing={refreshing} />
        {/* Header — back + a day stepper (‹ Today ›, tap the label for the calendar) */}
        <View style={s.header}>
          <Pressable onPress={() => router.back()} hitSlop={12} style={s.back}>
            <Icon name="chevron-left" size={22} color={C.foreground} />
          </Pressable>
          <View style={s.dayNavWrap} pointerEvents="box-none">
            <View style={s.dayNav}>
              <Pressable onPress={() => stepDay(-1)} hitSlop={8} style={s.dayArrow} accessibilityLabel={tr('Previous day')}>
                <Icon name="chevron-left" size={18} color={C.textSecondary} />
              </Pressable>
              <Pressable onPress={() => setCalendarOpen(true)} hitSlop={6} style={s.dayLabelBtn} accessibilityLabel={tr('Pick a day')}>
                <Text style={s.title}>{dayLabel(viewDate)}</Text>
                <Icon name="calendar" size={13} color={C.textMuted} />
              </Pressable>
              <Pressable onPress={() => stepDay(1)} disabled={atLatest} hitSlop={8} style={[s.dayArrow, { opacity: atLatest ? 0.3 : 1 }]} accessibilityLabel={tr('Next day')}>
                <Icon name="chevron-right" size={18} color={C.textSecondary} />
              </Pressable>
            </View>
          </View>
          <View style={{ flex: 1 }} />
          <Pressable onPress={() => setSavedListOpen(true)} hitSlop={10} style={s.headerBtn} accessibilityLabel={tr('Saved meals')}>
            <Icon name="bookmark" size={17} color={C.foreground} />
          </Pressable>
          {streak > 0 && (
            <View style={[s.streak, { marginLeft: Spacing.md }]}>
              <Icon name="flame" size={FontSize.xl} color={C.foreground} />
              <Text style={s.streakTxt}>{streak}</Text>
            </View>
          )}
        </View>

        {/* Week strip — calendar weeks, swipe for the one before or after; tap a
            bubble to jump straight there. Each day wears a ring showing how
            much of the calorie goal is logged for that day, planned days
            included. Over goal it overflows like the hero MacroRing: the ring
            stays full and the surplus laps it again in the same hue, its rounded
            cap set in a small background-colored gap so the lap's end shows.
            Only days past latestLogDay() are dimmed/locked. */}
        <FlatList
          ref={weekListRef}
          data={weekStarts}
          keyExtractor={(w) => ymd(w)}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          getItemLayout={(_, i) => ({ length: winW, offset: winW * i, index: i })}
          initialScrollIndex={Math.max(weekIndex, 0)}
          initialNumToRender={1}
          windowSize={3}
          extraData={{ shownWeekKcal, viewIso, latestIso, targetsOn, C }}
          onMomentumScrollEnd={onWeekSwipe}
          onScrollEndDrag={onWeekDragEnd}
          style={s.weekList}
          renderItem={({ item: ws }) => (
            <View style={[s.weekStrip, { width: winW }]}>
              {Array.from({ length: 7 }, (_, i) => {
                const d = new Date(ws.getFullYear(), ws.getMonth(), ws.getDate() + i);
                const iso = ymd(d);
                const selected = iso === viewIso;
                const locked = iso > latestIso;
                const kcal = shownWeekKcal[iso] ?? 0;
                const goal = targetsOn(d).kcal;
                const frac = kcal / (goal || 1);
                const pct = Math.min(frac, 1);
                // No goal set means nothing to be over.
                const over = goal > 0 && frac > 1;
                const R = 16, CIRC = 2 * Math.PI * R;
                const SW = 3;
                // The seam, as on the hero ring: a background-colored disc punched
                // into the ring at the lap's tip. The moat is wider than the hero's
                // or it vanishes on a line this thin.
                const HOLE = 3.6;
                const holeFrac = HOLE / CIRC;
                // A whole extra goal (2x, 3x) leaves no remainder; draw it as a
                // near-full lap, not the minimum stub.
                const rem = (frac - 1) % 1;
                const lapFrac = !over ? 0 : rem === 0 ? 1 - holeFrac * 1.25 : Math.max(rem, holeFrac * 1.25);
                const tipA = (lapFrac * 360 - 90) * (Math.PI / 180);
                return (
                  <Pressable
                    key={iso}
                    onPress={() => setViewDate(d)}
                    disabled={locked}
                    style={[s.weekDay, locked && { opacity: 0.35 }]}
                    accessibilityLabel={over
                      ? tr('Go to {d}, {kcal} calories over', { d: dayLabel(d), kcal: round(kcal - goal) })
                      : tr('Go to {d}', { d: dayLabel(d) })}
                  >
                    {/* The picked day: its letter sits on the accent gradient. */}
                    {selected ? (
                      <LinearGradient
                        colors={C.accentGradient as unknown as [string, string]}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 1 }}
                        style={s.weekDayChip}
                      >
                        <Text style={[s.weekDayName, s.weekDayNameSelected]}>
                          {d.toLocaleDateString(locale(), { weekday: 'narrow' })}
                        </Text>
                      </LinearGradient>
                    ) : (
                      <View style={s.weekDayChip}>
                        <Text style={s.weekDayName}>
                          {d.toLocaleDateString(locale(), { weekday: 'narrow' })}
                        </Text>
                      </View>
                    )}
                    <View style={s.weekDayRing}>
                      <Svg width={36} height={36} style={StyleSheet.absoluteFill}>
                        <Circle cx={18} cy={18} r={R} stroke={C.borderSubtle} strokeWidth={SW} fill="none" />
                        {!locked && pct > 0 && (
                          <Circle
                            cx={18} cy={18} r={R}
                            stroke={C.macro.calories} strokeWidth={SW} fill="none"
                            strokeLinecap="round"
                            strokeDasharray={`${pct * CIRC} ${CIRC}`}
                            transform="rotate(-90 18 18)"
                          />
                        )}
                        {!locked && over && (
                          <>
                            <Circle
                              cx={18 + R * Math.cos(tipA)} cy={18 + R * Math.sin(tipA)} r={HOLE}
                              fill={C.background}
                            />
                            <Circle
                              cx={18} cy={18} r={R}
                              stroke={C.macro.calories} strokeWidth={SW} fill="none"
                              strokeLinecap="round"
                              strokeDasharray={`${lapFrac * CIRC} ${CIRC}`}
                              transform="rotate(-90 18 18)"
                            />
                          </>
                        )}
                        {/* Today: a dotted ring inside the calorie ring. */}
                        {iso === todayIso && (
                          <Circle
                            cx={18} cy={18} r={12}
                            stroke={C.foreground} strokeOpacity={0.7} strokeWidth={1.6} fill="none"
                            strokeLinecap="round"
                            strokeDasharray="0.01 3.1"
                          />
                        )}
                      </Svg>
                      <View style={s.weekDayNum}>
                        <Text style={[s.weekDayNumTxt, selected && s.weekDayNumTxtSelected]}>
                          {d.getDate()}
                        </Text>
                      </View>
                    </View>
                  </Pressable>
                );
              })}
            </View>
          )}
        />

        {/* Summary — calorie hero ring (LEFT + eaten/goal caption below + same-hue
            overshoot) and three macro bars carrying target + signed over. */}
        <View
          style={s.summary}
          onLayout={(e) => {
            const { y, height } = e.nativeEvent.layout;
            setSummaryBottom(y + height);
          }}
        >
          <Pressable onPress={() => setGoalOpen(true)} hitSlop={8} style={s.goalBtn} accessibilityLabel={tr('Edit daily goal')}>
            <Icon name="sliders" size={12} color={isCustom ? C.textDim : C.accentText} />
            <Text style={[s.goalBtnTxt, { color: isCustom ? C.textDim : C.accentText }]}>{isCustom ? tr('Goal') : tr('Set goal')}</Text>
          </Pressable>
          {dayFailed ? <DayLoadFailed onRetry={reload} /> : dayLoading ? <DaySummaryLoading /> : (
          <View style={s.summaryRow}>
            <MacroRing
              value={eaten.kcal} target={targets.kcal} color={C.foreground} valueColor={C.foreground}
              trackColor={colorWithAlpha(C.foreground, 0.16)}
              display="remaining" overshoot plain name={tr('Calories')} size={136} thickness={12} centerFontSize={30}
            />
            <View style={s.macroRailSide}>
              <Text style={s.kcalLine}>{calCaption(eaten.kcal, targets.kcal)}</Text>
              {viewFuel && (
                <Pressable
                  onPress={() => setFuelOpen(true)}
                  hitSlop={6}
                  style={s.fuelTag}
                  accessibilityRole="button"
                  accessibilityLabel={tr('{label} day, {kcal} extra calories. Edit fuel days', { label: viewFuel.label ?? tr('Fuel'), kcal: viewFuel.kcal })}
                >
                  <Icon name="zap" size={10} color={C.accentText} />
                  <Text style={[s.fuelTagTxt, { color: C.accentText }]} numberOfLines={1}>
                    {tr('{label} day · +{kcal}', { label: viewFuel.label ?? tr('Fuel'), kcal: viewFuel.kcal })}
                  </Text>
                </Pressable>
              )}
              <MacroBar label={tr('P||protein')} name={tr('Protein')} value={eaten.protein} target={targets.protein} color={C.foreground} delayMs={0} valueMinWidth={52} />
              <MacroBar label={tr('C||carbs')} name={tr('Carbs')} value={eaten.carb} target={targets.carb} color={C.foreground} delayMs={70} valueMinWidth={52} />
              <MacroBar label={tr('F||fat')} name={tr('Fat')} value={eaten.fat} target={targets.fat} color={C.foreground} delayMs={140} valueMinWidth={52} />
            </View>
          </View>
          )}
          {/* What Drona has learned this body burns: one quiet row at the foot of
              the card, details on tap. Moves daily; the target itself only moves
              on the weekly check-in. */}
          {isSignedIn && <MaintenanceRow />}
        </View>

        {/* Drona line. Hidden while the day loads: it is a sentence ABOUT the
            totals, so showing the old day's verdict over a shimmering ring is
            the same stale-number bug wearing a coach's voice. */}
        {!dayUnknown && (
          <View style={s.drona}>
            <View style={s.avatar}><DronaMark size={11} state="static" /></View>
            <Text style={s.dronaTxt}>{dronaLine}</Text>
          </View>
        )}

        {/* "Just log it" sends the server never took (a network drop on send,
            found by the reconcile). Visible, never silently re-sent: the user
            closed the app trusting it went through, so a miss has to be seen.
            Retry re-sends under the SAME id; the x forgets it. */}
        {/* The dashboard's shape: the ring sits on the wash, and everything you
            act on (the meals) sits on one dark sheet below it. */}
        <View style={s.sheet}>
        {lostSends.map((p) => (
          <View key={p.client_id} style={s.lost}>
            <Icon name="alert-circle" size={12} color={C.textSecondary} style={{ marginTop: 2 }} />
            <Text style={s.lostTxt} numberOfLines={2}>{tr("Drona AI didn't get: '{text}'", { text: p.text })}</Text>
            <Pressable onPress={() => onRetryLost(p)} hitSlop={8} accessibilityRole="button" accessibilityLabel={tr('Retry sending this to Drona AI')}>
              <Text style={s.lostAction}>{tr('Retry')}</Text>
            </Pressable>
            <Pressable onPress={() => void onForgetLost(p)} hitSlop={8} accessibilityRole="button" accessibilityLabel={tr('Forget this one')}>
              <Icon name="x" size={13} color={C.textMuted} />
            </Pressable>
          </View>
        ))}

        {/* Meal sections */}
        {MEALS.map((m) => {
          const entries = dayUnknown ? [] : byMeal[m.type].filter((e) => !removedIds.has(e.id));
          const sub = entries.reduce((a, e) => ({ kcal: a.kcal + e.kcal, protein: a.protein + e.protein_g }), { kcal: 0, protein: 0 });
          // Copy the day before's meal: offered while that meal holds anything
          // this one does not have yet.
          const usual = dayUnknown ? [] : suggestions[m.type];
          // The day before's rows already ARE the copy, so the icon would say
          // the same thing twice. It comes back once the meal has food.
          const showingPrev = usual.length > 0 && usual.every((x) => x.reason === 'previous_day');
          const canCopy = isSignedIn && !dayUnknown && !showingPrev && copyableFromDay(prevLines[m.type], entries).length > 0;
          return (
            <View key={m.type} style={s.section}>
              <View style={s.sectionHead}>
                <Icon name={m.icon} size={16} color={C.textSecondary} />
                <Text style={s.sectionLabel}>{m.label}</Text>
                <View style={{ flex: 1 }} />
                {entries.length > 0 && (
                  <Text style={s.sectionSub}>{formatMacroGrams(sub.protein)}g {tr('P||protein')} · {round(sub.kcal)}</Text>
                )}
                {canCopy && (
                  <Pressable
                    onPress={() => {
                      track('meal_copy_opened', { meal_type: m.type, is_today: isToday });
                      setCopyMeal(m.type);
                    }}
                    hitSlop={10}
                    style={s.copyBtn}
                    accessibilityRole="button"
                    accessibilityLabel={(prevWord === prevLabel ? tr("Copy {day}'s {meal}", { day: prevLabel, meal: lc(m.label) }) : tr("Copy yesterday's {meal}", { meal: lc(m.label) }))}
                  >
                    <Icon name="clipboard" size={13} color={C.textMuted} />
                  </Pressable>
                )}
              </View>

              {dayLoading && <MealRowsLoading />}

              {entries.map((e) => {
                // A row Drona added in "Just log it" this launch wears a quiet
                // chip with Undo, so a meal logged while the app was closed is
                // still one tap from gone. Cleared by the next app launch.
                const dronaRef = addedByDronaRef(e.id);
                const relog = relogged.get(e.id);
                // Undo takes back the whole add (a copy or Add all can be
                // several lines), so the chip says so when there is more than one.
                const relogCount = relog ? relog.ref.sections.reduce((t, sec) => t + sec.entryIds.length, 0) : 0;
                return (
                  // Undo is a SIBLING of the row, not nested in it. A Pressable
                  // is accessible by default, so VoiceOver and TalkBack can fold
                  // a nested one into the outer button and leave Undo with no
                  // way to reach it. Same structure ParsedMealCard already uses
                  // for its collapsed strip, and for the same reason.
                  // A line that just came from a suggestion or a copy slides in,
                  // the end of the beat its suggestion row started. Lines that
                  // were already there mount still, so a day load never ripples.
                  <Animated.View
                    key={e.id}
                    style={s.entryWrap}
                    // Timed, not sprung: a spring overshot and the suggestion
                    // rows below, pushed down by it, bobbed before settling.
                    entering={relog || e.pending ? FadeInDown.duration(220) : undefined}
                    layout={LinearTransition.duration(220)}
                  >
                    {/* A plain list row, not a card: only the summary and the food
                        box carry a surface, so the box reads as the thing to use.
                        The chevron and the pressed wash say the row opens.
                        Swipe it off to the left to remove it. */}
                    <SwipeToRemove style={s.entrySwipe} onRemove={() => onRemoveEntry(e)}>
                    <Pressable
                      style={({ pressed }) => [s.entry, { backgroundColor: pressed ? C.washFill : 'transparent' }]}
                      onPress={() => setEditEntry(e)}
                      accessibilityRole="button"
                      accessibilityHint={tr('Edit this food')}
                      // Screen readers get Remove from the actions rotor, no swipe needed.
                      accessibilityActions={[{ name: 'delete', label: tr('Remove') }]}
                      onAccessibilityAction={(ev) => {
                        if (ev.nativeEvent.actionName === 'delete') onRemoveEntry(e);
                      }}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={s.entryName}>
                          {e.food_name} <Text style={s.serving}>· {formatServing(e.quantity, e.serving_unit, foodUnit, e.grams_logged)}</Text>
                        </Text>
                        <View style={s.macros}>
                          <Text style={[s.macroNum, { color: C.foreground }]}>{tr('{kcal} cal', { kcal: round(e.kcal) })}</Text>
                          <Text style={[s.macroNum, { color: C.textSecondary }]}>{formatMacroGrams(e.protein_g)}g {tr('P||protein')}</Text>
                          <Text style={[s.macroNum, { color: C.textSecondary }]}>{formatMacroGrams(e.carb_g)}g {tr('C||carbs')}</Text>
                          <Text style={[s.macroNum, { color: C.textSecondary }]}>{formatMacroGrams(e.fat_g)}g {tr('F||fat')}</Text>
                        </View>
                      </View>
                      <Icon name="chevron-right" size={14} color={C.textDim} />
                    </Pressable>
                    </SwipeToRemove>
                    {dronaRef && (
                      <View style={s.dronaChip}>
                        <DronaMark size={9} state="static" />
                        <Text style={s.dronaChipTxt}>{tr('Added by Drona AI')}</Text>
                        <Text style={s.dronaChipTxt}>·</Text>
                        <Pressable
                          onPress={() => { void onUndoRow(dronaRef); }}
                          hitSlop={8}
                          accessibilityRole="button"
                          accessibilityLabel={tr('Undo {food_name}, added by Drona AI', { food_name: e.food_name })}
                        >
                          <Text style={s.dronaChipUndo}>{tr('Undo')}</Text>
                        </Pressable>
                      </View>
                    )}
                    {!dronaRef && relog && (
                      <View style={s.dronaChip}>
                        <Icon name="check" size={10} color={C.textMuted} />
                        <Text style={s.dronaChipTxt}>{relog.label}</Text>
                        <Text style={s.dronaChipTxt}>·</Text>
                        <Pressable
                          onPress={() => { void onUndoRelog(relog.ref); }}
                          hitSlop={8}
                          accessibilityRole="button"
                          accessibilityLabel={relogCount > 1 ? tr('Undo all {relogCount} foods added together', { relogCount }) : tr('Undo {food_name}', { food_name: e.food_name })}
                        >
                          <Text style={s.dronaChipUndo}>{relogCount > 1 ? tr('Undo all') : tr('Undo')}</Text>
                        </Pressable>
                      </View>
                    )}
                  </Animated.View>
                );
              })}

              <MealSuggestions
                items={usual}
                mealLogged={entries.length > 0}
                mealLabel={m.label}
                weekday={viewDate.getDay()}
                fromWord={prevWord}
                onAdd={(items, all) => onAddSuggestions(m.type, items, all)}
                onEdit={(item) => onEditSuggestion(m.type, item)}
              />

              {/* "Add": the card already says which meal. The screen reader still hears it. */}
              <Pressable style={s.add} hitSlop={8} onPress={() => openSearch(m.type)} accessibilityRole="button" accessibilityLabel={tr('Add to {label}', { label: lc(m.label) })}>
                <Icon name="plus" size={14} color={C.textSecondary} />
                <Text style={s.addTxt}>{tr('Add')}</Text>
              </Pressable>
            </View>
          );
        })}
        </View>
      </ScrollView>
      </BackSwipeScroll>

      {/* Bottom logging bar. Signed-in: type free text, Drona parses it and logs
          in place (ParsedMealCard is the receipt + Undo, pinned above). Guest:
          the bar opens the manual food picker. Lifts above the keyboard via
          kbHeight (absolute bar can't rely on window resize under edge-to-edge). */}
      <View style={[
        s.inputWrap,
        { bottom: kbHeight, paddingBottom: barPadBottom },
      ]}>
        {/* No hard edge where the bar meets the screen's wash. */}
        <LinearGradient
          pointerEvents="none"
          colors={[colorWithAlpha(C.background, 0), C.background]}
          style={{ position: 'absolute', left: 0, right: 0, top: -32, height: 32 }}
        />
        {saveCard && (
          <View style={{ marginBottom: Spacing.sm }}>
            <FoodCreateCard
              create={saveCard.create}
              result={saveCard.result}
              busy={saveCard.busy}
              fallbackMeal={mealForNow()}
              onApply={() => void onApplyCreate()}
              // Only the save card goes. The meal card beside it stays.
              onDismiss={() => setSaveCard(null)}
              fullWidth
            />
          </View>
        )}
        {/* Hidden while the sheet or the result is up: they are this card,
            bigger, and two live orbs on one screen is one too many. */}
        {flow.status !== 'idle' && !resultOpen && !(parseInFlight && waitOpen) && (
          <View style={{ marginBottom: Spacing.sm }}>
            {parseInFlight ? (
              // The sheet was closed. The parse runs on; one quiet line says
              // so, and a tap brings the sheet back.
              <View style={s.waitStrip}>
                <Pressable
                  onPress={() => { haptics.tap(); setWaitOpen(true); }}
                  style={s.waitStripMain}
                  accessibilityRole="button"
                  accessibilityLabel={tr('Drona AI is working on your meal. Show it.')}
                >
                  <OrbLoader size="small" />
                  <Text style={s.waitStripTxt} numberOfLines={1}>
                    {flow.status === 'analysing' && flow.statusLabel
                      ? `${flow.statusLabel}...`
                      : flow.auto ? tr('Adding it to your diary...') : tr('Working out the macros...')}
                  </Text>
                  <Icon name="chevron-up" size={15} color={C.textMuted} />
                </Pressable>
                {!flow.auto && (
                  <Pressable onPress={onDismiss} hitSlop={8} accessibilityRole="button" accessibilityLabel={tr('Cancel this meal')}>
                    <Icon name="x" size={14} color={C.textMuted} />
                  </Pressable>
                )}
              </View>
            ) : flow.status === 'review' ? (
              renderParseCard({ minimized: true, onToggleMinimize: () => { haptics.tap(); openResult('strip'); } })
            ) : (
              renderParseCard({})
            )}
          </View>
        )}

        {nameOffer && flow.status === 'idle' && !saveCard && (
          <View style={{ marginBottom: Spacing.sm }}>
            <NameMealRow
              items={nameOffer}
              onName={() => { haptics.tap(); track('name_meal_offer', { action: 'opened', item_count: nameOffer.length }); setSaveItems(nameOffer); }}
              onClose={() => {
                track('name_meal_offer', { action: 'closed', item_count: nameOffer.length });
                setNameMealCloses(nameMealCloses() + 1);
                setNameOffer(null);
              }}
            />
          </View>
        )}

        {isSignedIn ? (
          <View ref={foodBoxTarget} collapsable={false} style={s.input} onLayout={(e) => setInputRowH(e.nativeEvent.layout.height)}>
            {/* No search icon here: each meal's "Add to ..." row opens search.
                The row keeps to three controls (lib/foodBoxRow). */}
            {showPhoto && (
              <Pressable onPress={openPhoto} hitSlop={8} style={s.iconBox} accessibilityRole="button" accessibilityLabel={flow.status === 'review' ? tr('Add a photo to this meal') : tr('Log a meal photo')}>
                <Icon name="camera" size={16} color={C.textSecondary} />
              </Pressable>
            )}
            <TextInput
              ref={inputRef}
              style={s.inputText}
              value={draft.value}
              onChangeText={draft.onChangeText}
              // "Just log it" changes what send DOES, and the placeholder is the
              // honest always-visible signal of that: send now commits.
              placeholder={autoLog ? tr('What did you eat? It goes straight in') : tr('What did you eat?')}
              placeholderTextColor={C.textSecondary}
              returnKeyType="send"
              onSubmitEditing={() => { if (!draft.drafting) onSend(); }}
              blurOnSubmit={false}
              // Wrap + grow for long entries (e.g. several metrics at once)
              // instead of scrolling off one clipped line. Submit via the arrow.
              multiline
            />
            {/* Parse-tier button: the mode's name, as a model picker shows it.
                Tap opens the sheet; the choice is sticky. It shows the tier that
                will actually RUN, so a lapsed subscriber sees Quick rather
                than a Precise badge over a Quick parse. */}
            <Pressable
              ref={logModeTarget}
              onPress={() => {
                // Using the food guide's Quick/Precise step (before the sheet opens and pauses it).
                foodGuideUsed();
                // The portal shares the app window, so the keyboard would cover
                // its bottom rows. Blur the composer without clearing its draft.
                Keyboard.dismiss();
                setSpeedSheetOpen(true);
              }}
              hitSlop={12}
              accessibilityRole="button"
              accessibilityLabel={tr('Logging mode: {title}', { title: PARSE_SPEED_COPY[runningSpeed].title })}
              style={s.modeBtn}
            >
              <Text style={s.modeTxt} numberOfLines={1} maxFontSizeMultiplier={1.15}>{PARSE_SPEED_COPY[runningSpeed].title}</Text>
              <Icon name="chevron-down" size={12} color={C.textMuted} />
            </Pressable>
            {/* One round button: the mic while the box is empty, send once
                there is text (roundSlot). A clip in progress keeps the mic. */}
            {rowSlot === 'mic' ? (
              <MicButton
                purpose="food"
                disabled={parseInFlight}
                fill={C.accentText}
                onBusyChange={setMicBusy}
                startKey={micStart}
                onLive={draft.onLive}
                onText={draft.onText}
              />
            ) : (
              <Pressable
                ref={foodSendTarget}
                // Bright while empty, so a tap must do something: open the field.
                onPress={() => (text.trim() ? onSend() : inputRef.current?.focus())}
                hitSlop={8}
                disabled={parseInFlight}
                // Full strength while empty too: the send circle is what marks
                // this bar as the place to log. Dimmed only while a parse runs.
                style={[s.send, { opacity: parseInFlight ? 0.4 : 1 }]}
                // Says what a tap does now: with nothing typed it only opens the field.
                accessibilityLabel={!text.trim() ? tr('Type what you ate') : autoLog ? tr('Log it') : tr('Send to Drona AI')}
              >
                <Icon name={autoLog ? 'check' : 'arrow-up'} size={16} color={C.background} />
              </Pressable>
            )}
          </View>
        ) : (
          <Pressable style={s.input} onPress={() => openSearch(mealForNow())}>
            <Icon name="plus-circle" size={16} color={C.accentText} />
            <Text style={[s.inputText, { color: C.textDim }]}>{tr('Add what you ate')}</Text>
          </Pressable>
        )}
      </View>

      {/* Tap a logged entry to edit its portion, macros, or meal section. */}
      <EntryEditSheet
        entry={editEntry}
        date={viewDate}
        onClose={() => setEditEntry(null)}
      />

      {/* Set daily calorie + macro goals (the ring/bars draw against these). */}
      <NutritionGoalSheet
        open={goalOpen}
        // The goal sheet edits the day on screen when it is a future day, else
        // today (a past day keeps the goal it had). Seed it from that day's own
        // one-day goal when it has one, else the lasting one.
        day={viewDate}
        initial={overrideOn(goalDayFor(viewDate)) ?? baseTargets}
        lasting={baseTargets}
        firstGoal={!isCustom}
        fuelDays={fuelDays}
        onClose={() => setGoalOpen(false)}
        onSaved={(saved, scope, dayISO, clearedDays) => {
          setGoalOpen(false);
          if (scope === 'day') {
            applyDayTarget(dayISO, saved);
          } else {
            applyTargets(saved);
            // Only drop a one-day goal on screen when the server really did;
            // otherwise it would come back on the next refetch.
            for (const d of clearedDays) applyDayTarget(d, null);
          }
        }}
        // A change to the whole plan is Drona's job: open the program chat on
        // Goal & Plan with the new number already typed, sent by the user.
        onOpenDronaPlan={(kcal) => {
          setGoalOpen(false);
          router.push({ pathname: '/goal-plan', params: { drona: 'calories', kcal: String(kcal) } } as any);
        }}
        // Guests have no profile to save fuel days to, so no door to the sheet.
        onOpenFuelDays={isSignedIn ? () => { fuelDaysUsed(); setGoalOpen(false); setFuelOpen(true); } : undefined}
      />

      {/* Fuel days: more on the weekdays the user works hardest. */}
      <FuelDaysSheet
        open={fuelOpen}
        initial={fuelDays}
        baseKcal={baseTargets.kcal}
        source="nutrition"
        onClose={() => setFuelOpen(false)}
        onSaved={(saved) => { setFuelOpen(false); applyFuelDays(saved); }}
      />

      {/* The meal full screen, then the calm wait. Declared BEFORE the line
          editor, save and day sheets: portal order is paint order, so those
          open on top of the result. */}
      <MealResultScreen
        open={resultOpen && !!shownReview}
        meal={shownReview?.meal ?? null}
        mealType={shownReview?.mealType ?? 'snack'}
        words={shownReview ? shownReview.words ?? shownReview.raw : ''}
        tier={shownReview?.tier ?? null}
        dayLabel={dayLabel(shownReview?.dayIso ? dateFromYmd(shownReview.dayIso) : viewDate)}
        isToday={(shownReview?.dayIso ?? viewIso) === todayIso}
        notice={flow.status === 'review' ? flow.notice ?? null : null}
        proposalLabel={flow.status === 'review' ? flow.proposal?.note ?? null : null}
        photos={shownReview?.photos}
        name={shownReview?.name ?? ''}
        onName={(name) => setFlow((f) => (f.status === 'review' ? { ...f, name } : f))}
        checkingIndex={flow.status === 'review' ? checkingIndex : null}
        updating={parseInFlight
          ? flow.status === 'analysing' && flow.statusLabel ? `${flow.statusLabel}...` : tr('Updating your meal...')
          : null}
        onClose={closeResult}
        onDiscard={onDismiss}
        onAdd={onAdd}
        onMealTypeChange={onMealTypeChange}
        onMoveGroup={onMoveGroup}
        onPickDay={() => setResultDayOpen(true)}
        onEditItem={onEditItem}
        onRemoveItem={onRemoveItem}
        onSwapItem={onSwapItem}
        onCheckItem={(i) => { void onCheckItem(i); }}
        onStepAmount={onStepAmount}
        onAcceptProposal={acceptProposal}
        onDismissNotice={dismissNotice}
        replyAction={seedAction}
        onCorrect={(t) => { void runParse(t); }}
        onPhoto={showPhoto ? openPhoto : undefined}
        onEditWords={editWordsBlocked ? undefined : editWords}
        linesRef={mealLinesTarget}
        addRef={mealAddTarget}
      />
      {/* After the result: portal order is paint order, so a follow-up
          typed on the result shows its wait card on top. */}
      <MealWaitSheet
        open={waitOpen && parseInFlight}
        words={parseInFlight ? flow.raw : ''}
        statusLabel={flow.status === 'analysing' ? flow.statusLabel ?? null : null}
        rows={flow.status === 'streaming' ? flow.rows : null}
        auto={runningSpeed === 'auto'}
        autoLogging={parseInFlight && !!flow.auto}
        onClose={closeWait}
        onCancel={onDismiss}
      />

      {/* Correct a parsed line (serving / quantity / macros) before adding it. */}
      <ParsedItemEditor
        item={flow.status === 'review' && editIndex !== null ? flow.meal.items[editIndex] ?? null : null}
        onCancel={() => setEditIndex(null)}
        onSave={onEditSave}
      />

      {/* Name a meal "Just log it" added (NameMealRow). A card has its own name box. */}
      <SaveMealSheet
        open={!!saveItems}
        items={saveItems ?? []}
        onClose={() => setSaveItems(null)}
        onSaved={(name) => {
          setSaveItems(null);
          setNameOffer(null);
          setNameMealCloses(0);
          toast.success(tr('Saved. {name}', { name: sayNextTime(name) }), { durationMs: 4500 });
        }}
      />

      {/* Drona's chat, on the change he offered in the food box. */}
      <AICoachModal
        visible={coachOpen}
        // The change can be a goal or a logged food: read both again.
        onClose={() => { setCoachOpen(false); reload(); reloadTargets({ fresh: true }); }}
        source="food_box"
        initialScreen="chat"
        initialSeed={coachSeed ?? undefined}
      />

      {/* Browse saved meals and log one in a tap. */}
      <SavedMealsSheet
        open={savedListOpen}
        defaultMeal={nowMeal}
        mealLabel={nowMealLabel}
        onClose={() => setSavedListOpen(false)}
        onLogged={reload}
      />

      {/* Copy one meal from the day before into the day on screen. */}
      <CopyMealSheet
        open={copyMeal != null}
        title={copyMeal ? tr("{day}'s {meal}", { day: prevLabel, meal: lc(MEALS.find((x) => x.type === copyMeal)?.label ?? '') }) : ''}
        subtitle={copyMeal ? (isToday ? tr("Copies into today's {meal}", { meal: lc(MEALS.find((x) => x.type === copyMeal)?.label ?? '') }) : tr("Copies into {day}'s {meal}", { day: dayLabel(viewDate), meal: lc(MEALS.find((x) => x.type === copyMeal)?.label ?? '') })) : ''}
        lines={copyMeal ? prevLines[copyMeal] : NO_LINES}
        current={copyMeal ? byMeal[copyMeal] : NO_LINES}
        onClose={() => setCopyMeal(null)}
        onCopy={onCopyLines}
      />

      {/* Jump the diary to any past day, or ahead to plan one. */}
      <ParseSpeedSheet
        open={speedSheetOpen}
        // The tier that runs, so a lapsed Precise pick still ticks Quick.
        value={runningSpeed}
        autoLog={autoLog}
        canUsePrecise={canUsePrecise}
        canUseAuto={canUseAuto}
        onClose={() => setSpeedSheetOpen(false)}
        onPick={pickParseSpeed}
        onAutoLogChange={pickAutoLog}
        onUpgrade={() => router.push({ pathname: '/upgrade', params: { context: 'pro_feature' } })}
      />
      <DayPickerSheet
        open={calendarOpen}
        date={viewDate}
        onClose={() => setCalendarOpen(false)}
        onPick={setViewDate}
      />
      {/* The result screen's day: where this one meal goes, not the diary. */}
      <DayPickerSheet
        open={resultDayOpen}
        date={shownReview?.dayIso ? dateFromYmd(shownReview.dayIso) : viewDate}
        onClose={() => setResultDayOpen(false)}
        onPick={(d) => setFlow((f) => (f.status === 'review' ? { ...f, dayIso: ymd(d) } : f))}
      />
    </View>
  );
}

function makeStyles(C: ReturnType<typeof useTheme>['C']) {
  return StyleSheet.create({
    root: { flex: 1 },
    header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: Spacing.xl, height: 44 },
    back: { width: 32, height: 32, justifyContent: 'center', marginLeft: -8 },
    headerBtn: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
    dayNavWrap: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
    dayNav: { flexDirection: 'row', alignItems: 'center', gap: 2 },
    dayArrow: { width: 28, height: 32, alignItems: 'center', justifyContent: 'center' },
    dayLabelBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 2, minWidth: 92, justifyContent: 'center' },
    title: { fontSize: FontSize.xl, fontWeight: FontWeight.regular, color: C.foreground },
    streak: { flexDirection: 'row', alignItems: 'center', gap: 4, marginLeft: 'auto' },
    // Same size, weight and colour as the day title, so the flame and number read as one unit beside it.
    streakTxt: { fontSize: FontSize.xl, color: C.foreground, fontVariant: ['tabular-nums'], fontWeight: FontWeight.regular },

    weekList: { marginTop: Spacing.xs, flexGrow: 0 },
    weekStrip: { flexDirection: 'row', paddingHorizontal: Spacing.xl, gap: 4 },
    weekDay: { flex: 1, alignItems: 'center', gap: 5, paddingVertical: 4 },
    weekDayName: { fontSize: FontSize.xs, fontWeight: FontWeight.regular, color: C.textMuted },
    weekDayRing: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
    // overflow:'hidden' is load-bearing on Android: without it the selected day's
    // background paints as a square even though borderRadius is set. iOS rounds
    // it either way. Verified on a Pixel emulator.
    weekDayNum: { width: 26, height: 26, borderRadius: 13, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
    weekDayNumTxt: { fontSize: FontSize.sm, fontWeight: FontWeight.regular, color: C.textSecondary, fontVariant: ['tabular-nums'] },
    weekDayNumTxtSelected: { color: C.foreground, fontWeight: FontWeight.medium },
    // The letter's chip: same size on every day, so the strip never shifts.
    weekDayChip: { minWidth: 22, height: 20, borderRadius: 10, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center' },
    weekDayNameSelected: { color: C.accentFg, fontWeight: FontWeight.semibold },

    // No box: the ring and the macro bars sit straight on the screen's hero
    // surface, like the Today hero on the dashboard.
    summary: { marginHorizontal: Spacing.xl, marginTop: Spacing.md, paddingTop: Spacing.xl, paddingBottom: Spacing.md },
    goalBtn: { position: 'absolute', top: -Spacing.xs, right: 0, zIndex: 2, flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 4, paddingHorizontal: 6 },
    goalBtnTxt: { fontSize: FontSize.sm, fontWeight: FontWeight.regular },
    summaryRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xxl, marginTop: 0, paddingVertical: Spacing.xs },
    macroRailSide: { flex: 1, gap: Spacing.md },
    kcalLine: { fontSize: FontSize.sm, color: C.textSecondary, fontVariant: ['tabular-nums'], marginBottom: 2 },
    fuelTag: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: -Spacing.sm + 2, alignSelf: 'flex-start' },
    fuelTagTxt: { fontSize: FontSize.xs, fontWeight: FontWeight.regular },

    drona: { flexDirection: 'row', gap: 8, alignItems: 'flex-start', paddingHorizontal: Spacing.xl, marginTop: Spacing.md },
    avatar: { width: 20, height: 20, borderRadius: 10, backgroundColor: C.primarySubtle, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
    dronaTxt: { flex: 1, fontSize: FontSize.sm, lineHeight: 18, color: C.textSecondary },

    sheet: { marginTop: Spacing.xl, paddingTop: Spacing.sm, paddingBottom: 150, minHeight: 560, backgroundColor: C.background, borderTopLeftRadius: 36, borderTopRightRadius: 36 },
    // One card per meal, like the dashboard's tiles.
    section: { marginTop: Spacing.md, marginHorizontal: Spacing.lg, paddingHorizontal: Spacing.lg, paddingTop: Spacing.lg, paddingBottom: Spacing.sm, backgroundColor: C.card, borderRadius: Radius.xxl },
    sectionHead: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: Spacing.xs },
    sectionLabel: { fontSize: FontSize.base, fontWeight: FontWeight.regular, color: C.foreground },
    sectionSub: { fontSize: 11, color: C.textMuted, fontVariant: ['tabular-nums'] },

    // The card and its Drona chip share a wrapper so the chip's Undo can be a
    // SIBLING of the row's Pressable rather than nested inside it. marginTop
    // moves here; the entry itself no longer sets it, or every row would gain
    // a second gap.
    // The hairline sits on the wrapper so a row's Drona chip stays inside it.
    entryWrap: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.border, paddingBottom: Spacing.xs },
    // The swipe box bleeds a little past the column so the pressed wash has
    // room around the text. On the box, not the row, or the box would clip it.
    entrySwipe: { marginHorizontal: -Spacing.sm, borderRadius: Radius.sm },
    entry: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, paddingVertical: Spacing.md, paddingHorizontal: Spacing.sm, borderRadius: Radius.sm },
    // Still saving: the whole row, chevron included, so nothing moves when it lands.
    raw: { fontSize: 10, color: C.textDim, marginBottom: 1 },
    entryName: { fontSize: FontSize.base, fontWeight: FontWeight.medium, color: C.foreground },
    serving: { fontSize: FontSize.sm, color: C.textMuted, fontWeight: FontWeight.regular },
    macros: { flexDirection: 'row', gap: Spacing.md, marginTop: 6 },
    macroNum: { fontSize: 11, fontWeight: FontWeight.medium, fontVariant: ['tabular-nums'] },
    analysing: { flexDirection: 'row', alignItems: 'center' },
    analysingTxt: { fontSize: FontSize.sm, color: C.textSecondary },

    add: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: Spacing.sm, paddingLeft: 2 },
    copyBtn: { marginLeft: Spacing.sm, padding: 2 },
    // Grey, not lime: four of these per day would spend the accent the food
    // box needs. textSecondary, not textMuted: muted misses 4.5:1 on light.
    addTxt: { fontSize: FontSize.sm, color: C.textSecondary, fontWeight: FontWeight.regular },

    // "Just log it". The chip is a receipt line under the row, muted except for
    // the Undo it exists to offer; the miss line sits where Drona's own line
    // does, in the same register, with its two actions on the right.
    dronaChip: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 6 },
    dronaChipTxt: { fontSize: FontSize.xs, color: C.textMuted },
    dronaChipUndo: { fontSize: FontSize.xs, color: C.accentText, fontWeight: FontWeight.medium },
    lost: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingHorizontal: Spacing.xl, marginTop: Spacing.sm },
    lostTxt: { flex: 1, fontSize: FontSize.sm, lineHeight: 18, color: C.textSecondary },
    lostAction: { fontSize: FontSize.sm, lineHeight: 18, color: C.accentText, fontWeight: FontWeight.medium },

    // A parse running with its sheet closed: one line, the card's look.
    waitStrip: {
      flexDirection: 'row', alignItems: 'center', gap: Spacing.sm,
      backgroundColor: C.card, borderRadius: Radius.lg, borderWidth: 1, borderColor: C.borderSubtle,
      paddingVertical: 10, paddingHorizontal: Spacing.md, ...Shadow.card,
    },
    waitStripMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
    waitStripTxt: { flex: 1, fontSize: FontSize.sm, color: C.foreground, fontWeight: FontWeight.medium },
    inputWrap: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: Spacing.xl, paddingTop: Spacing.sm, backgroundColor: C.background },
    // alignItems flex-end keeps the search + send icons on the bottom line as the field grows.
    // Radius.xxl, not lg: a 16px corner on a 48pt full-width bar reads as a wide
    // flat box; a near-pill reads as a composer. Fixed radius, so the corners
    // stay sane when the multiline field grows the bar.
    // The one lime-edged surface on the screen, so it is the first place the
    // eye lands. The edge carries that, not the fill: inputBg is lighter than
    // the card on dark but a grey field on light.
    input: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, backgroundColor: C.washCard, borderWidth: 1, borderColor: C.primaryBorder, borderRadius: Radius.xxl, paddingHorizontal: Spacing.lg, paddingVertical: 12, ...Shadow.card },
    // maxHeight caps growth (~4 lines) then scrolls; textAlignVertical top for Android multiline.
    // The row bottom-aligns (icons must hug the bottom as the field grows), so
    // at REST the centres drift: the 28pt send circle's centre sits higher than
    // a bare 16px icon's or the text line's. Every icon gets the same 28pt
    // centred box the send button has, and the text line is lifted to match.
    inputText: { flex: 1, fontSize: FontSize.base, lineHeight: 20, color: C.foreground, padding: 0, marginBottom: 4, maxHeight: 96, textAlignVertical: 'top' },
    iconBox: { height: 28, justifyContent: 'center', alignItems: 'center' },
    modeBtn: { height: 28, flexDirection: 'row', alignItems: 'center', gap: 2 },
    modeTxt: { fontSize: 12, fontWeight: FontWeight.semibold, color: C.textSecondary },
    send: { width: 28, height: 28, borderRadius: 14, backgroundColor: C.accentText, alignItems: 'center', justifyContent: 'center' },
  });
}

