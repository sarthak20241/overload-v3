import { renderCounted } from '@/lib/renderCost';
import { useRenderCost } from '@/hooks/useRenderCost';
import { useState, useEffect, useCallback, useMemo, useRef, memo } from 'react';
import { sameRows, toHistoryRow } from '@/lib/historyRows';
import { GRID_WEEKS, mergeWorkoutWindows } from '@/lib/workoutWindows';
import {
  View,
  Text,
  ScrollView,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  TextInput,
  Platform,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useFocusDay, useFocusEffect, useNavigation } from '@/hooks/useFocusEffect';
import { Icon } from '@/components/ui/Icon';
import Animated, { FadeInDown, useSharedValue, useAnimatedStyle, withTiming, type SharedValue } from 'react-native-reanimated';
import ReanimatedSwipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import { useViewChoice } from '@/lib/viewChoice';
import { Colors, Spacing, Radius, FontSize, FontWeight, Shadow } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { HeroWash } from '@/components/ui/HeroWash';
import { PageSheet } from '@/components/ui/PageSheet';
import { MuscleThumb } from '@/components/ui/MuscleThumb';
import { track } from '@/lib/analytics';
import { usePreferences, type IntensityScale } from '@/hooks/usePreferences';
import { useSupabaseClient } from '@/lib/supabase';
import { getGuestWorkouts, removeGuestWorkout } from '@/lib/guestStore';
import { abbreviateNumber } from '@/lib/format';
import { metricTypeOf } from '@/lib/exercises';
import type { MetricType } from '@/lib/exercises';
import { setLabel, setBestLabel } from '@/lib/setDisplay';
import { useUnits } from '@/hooks/useBasicInfo';
import { weightIn, type WeightUnit } from '@/lib/unitPrefs';
import { SetTypeBadge, setTypeOf } from '@/components/workout/SetTypeBadge';
import { getXpForWorkout } from '@/lib/xp';
import { ThemedAlert } from '@/components/ui/ThemedAlert';
import { useToast } from '@/components/ui/Toast';
import { ShareSheet } from '@/components/share/ShareSheet';
import { RecapShareCard } from '@/components/share/RecapShareCard';
import { isShareAvailable } from '@/lib/share/captureAndShare';
import { useClerkUser } from '@/hooks/useClerkUser';
import { useIsGuestSession } from '@/lib/guestMode';
import { hydrateCache, readCache, writeCache, evictWorkoutFromCaches } from '@/lib/localCache';
import { invalidateWorkouts, loadRecentWorkouts, loadYearWorkouts } from '@/lib/recentWorkouts';
import { readPastWrites } from '@/lib/screenCache';
import { getPendingWorkouts, removePendingWorkout } from '@/lib/syncQueue';
import { pendingToHistoryRow } from '@/lib/pendingAdapters';
import { earnedXp, importedFromLabel } from '@/lib/healthCardio';
import {
  activityItems, activityKind, activityStats, activityWeek, averageLabel, daysLogged, formatDistance, formatPace,
  localDay, sameSteps, splitActivities, stepsAverage, stepsLevel, type StepsByDay, type StepsDay,
} from '@/lib/activityView';
import { loadStepsWeek, loadStepsYear, onStepsSynced, peekStepsWeek, peekStepsYear } from '@/lib/stepsWeek';
import { shortSteps } from '@/lib/activityGoals';
import { applyEditsToHistoryRows, getPendingEdit, removePendingEdit } from '@/lib/editQueue';
import { useSync } from '@/components/SyncProvider';
import { OrbRefreshControl, RefreshOrb, usePullRefresh } from '@/components/ui/OrbRefresh';
import { invalidateProfile } from '@/lib/profileReads';
import { warmupLabel } from '@/lib/warmup';
import { effortWord } from '@/lib/workoutEffort';
import { ACTIVITY_ICON } from '@/components/workout/ActivityTodayRow';
import { RouteParam } from '@/components/ui/RouteParam';
import { locale, shortDate, tr, weekLetters } from '@/lib/i18n';


const WEEK_LABELS = weekLetters();
const WORKOUT_NOUN: [string, string] = ['workout', 'workouts'];
const ACTIVITY_NOUN: [string, string] = ['activity', 'activities'];
const MONTH_NAMES = [
  tr('January'), tr('February'), tr('March'), tr('April'), tr('May'), tr('June'),
  tr('July'), tr('August'), tr('September'), tr('October'), tr('November'), tr('December'),
];
const MONTH_SHORT = [
  'JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN',
  'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC',
];
const DAY_NAMES = [tr('Sunday'), tr('Monday'), tr('Tuesday'), tr('Wednesday'), tr('Thursday'), tr('Friday'), tr('Saturday')];
const MONTH_FULL = [
  tr('January'), tr('February'), tr('March'), tr('April'), tr('May'), tr('June'),
  tr('July'), tr('August'), tr('September'), tr('October'), tr('November'), tr('December'),
];

interface ExerciseDetail {
  name: string;
  muscle_group?: string;
  metric_type?: MetricType;
  // How this exercise went in this session (workout_exercise_notes, migration
  // 0080) — "shoulders felt sore on the last two sets". Written during the
  // workout, read-only here. All three sources land it in the same field:
  // signed-in rows from the nested select below, guests from the inline
  // exercise object, pending-sync rows from lib/pendingAdapters.
  note?: string | null;
  // Superset group. Signed-in/pending rows carry it per-set; guest workouts carry
  // it at the exercise level. groupOf() reads exercise-level first, then per-set.
  superset_group?: number | null;
  sets: { weight_kg: number; reps: number; completed: boolean; duration_seconds?: number | null; distance_m?: number | null; resistance?: number | null; set_type?: string; rpe?: number | null; is_unilateral?: boolean; reps_right?: number | null; rpe_right?: number | null; weight_kg_right?: number | null; superset_group?: number | null }[];
}
type HistorySet = ExerciseDetail['sets'][number];

// Per-set pill text + headline "best" now live in lib/setDisplay (setLabel /
// setBestLabel) so the dashboard, analytics and coach share the exact formatting.

interface WorkoutRaw {
  id: string;
  name: string;
  started_at: string;
  finished_at?: string;
  duration_seconds?: number;
  total_volume_kg?: number;
  routine_id?: string;
  /** 'healthkit' / 'health_connect' for a session brought in from the hub; null when logged here. */
  source?: string | null;
  workout_sets?: { id: string }[];
  exercises?: ExerciseDetail[];
  notes?: string;
  /** The warm-up that was finished first; none = skipped or not offered. */
  warmup?: string | null;
  warmup_moves?: string[] | null;
  effort?: number | null;
}

function formatDuration(sec: number) {
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem > 0 ? `${h}h ${rem}m` : `${h}h`;
}

function formatDateShort(iso: string) {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);

  if (
    d.getFullYear() === today.getFullYear() &&
    d.getMonth() === today.getMonth() &&
    d.getDate() === today.getDate()
  ) return tr('Today');

  if (
    d.getFullYear() === yesterday.getFullYear() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getDate() === yesterday.getDate()
  ) return tr('Yesterday');

  return d.toLocaleDateString(locale('en-US'), { weekday: 'short', month: 'short', day: 'numeric' });
}

function formatVolume(kg: number | undefined, unit: WeightUnit) {
  if (!kg) return '—';
  return `${abbreviateNumber(weightIn(kg, unit))} ${unit}`;
}

function isSameDay(d1: Date, d2: Date) {
  return d1.getFullYear() === d2.getFullYear() &&
    d1.getMonth() === d2.getMonth() &&
    d1.getDate() === d2.getDate();
}

function isSameMonth(d1: Date, d2: Date) {
  return d1.getFullYear() === d2.getFullYear() && d1.getMonth() === d2.getMonth();
}

// ─── Month Calendar ───────────────────────────────────────────────────────────
function MonthCalendar({
  year,
  month,
  workouts,
  selectedDate,
  onSelectDate,
  onPrev,
  onNext,
  onToday,
  noun = ['workout', 'workouts'],
  steps,
}: {
  year: number;
  month: number;
  workouts: WorkoutRaw[];
  /** What a day's sessions are called in the count: workouts, or activities. */
  noun?: [string, string];
  /** The Activity view's steps: a day with steps is green too, and the count is of days. */
  steps?: StepsByDay;
  selectedDate: Date | null;
  onSelectDate: (date: Date | null) => void;
  onPrev: () => void;
  onNext: () => void;
  onToday: () => void;
}) {
  const { C } = useTheme();
  const today = new Date();
  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const showTodayBtn = !isSameMonth(new Date(year, month, 1), today);

  // Count workouts per day
  const workoutCounts = useMemo(() => {
    const map: Record<string, number> = {};
    workouts.forEach((w) => {
      const d = new Date(w.started_at);
      if (d.getFullYear() === year && d.getMonth() === month) {
        const key = `${year}-${month}-${d.getDate()}`;
        map[key] = (map[key] || 0) + 1;
      }
    });
    return map;
  }, [workouts, year, month]);

  const monthWorkoutCount = workouts.filter((w) => {
    const d = new Date(w.started_at);
    return d.getFullYear() === year && d.getMonth() === month;
  }).length;

  const monthKey = `${year}-${String(month + 1).padStart(2, '0')}`;
  const monthStepDays = steps
    ? daysLogged(
        workouts.filter((w) => localDay(new Date(w.started_at)).startsWith(monthKey)),
        new Map([...steps].filter(([d]) => d.startsWith(monthKey))),
        new Date(year, month, 1),
      )
    : 0;

  // Build calendar cells
  const cells: (number | null)[] = [];
  // Add days from previous month
  const prevMonthDays = new Date(year, month, 0).getDate();
  for (let i = firstDay - 1; i >= 0; i--) cells.push(-(prevMonthDays - i));
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);
  // Add days from next month
  // Fill only the last week, so a month never ends with an empty row.
  const remaining = (7 - (cells.length % 7)) % 7;
  for (let i = 1; i <= remaining; i++) cells.push(null);

  const isToday = (d: number) =>
    today.getFullYear() === year && today.getMonth() === month && today.getDate() === d;

  return (
    <View style={[styles.calendarCard, { backgroundColor: C.washCard, borderColor: C.borderSubtle }]}>
      {/* Month navigation */}
      <View style={styles.calHeader}>
        <TouchableOpacity
          onPress={onPrev}
          style={[styles.calNavBtn, { backgroundColor: C.glowBg }]}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        >
          <Icon name="chevron-left" size={16} color={C.mutedFg} />
        </TouchableOpacity>

        <View style={styles.calTitleWrap}>
          <Text style={[styles.calMonthTitle, { color: C.foreground }]}>
            {MONTH_NAMES[month]} {year}
          </Text>
          <Text style={[styles.calMonthSub, { color: C.textMuted }]}>
            {steps
              ? (monthStepDays !== 1 ? tr('{monthStepDays} days logged', { monthStepDays }) : tr('{monthStepDays} day logged', { monthStepDays }))
              : `${monthWorkoutCount} ${tr(monthWorkoutCount !== 1 ? noun[1] : noun[0])}`}
          </Text>
        </View>

        <View style={styles.calRightNav}>
          {showTodayBtn && (
            <TouchableOpacity
              onPress={onToday}
              style={[styles.todayBtn, { backgroundColor: C.primaryMuted }]}
            >
              <Text style={[styles.todayBtnText, { color: C.accentText }]}>{tr('Today')}</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity
            onPress={onNext}
            style={[styles.calNavBtn, { backgroundColor: C.glowBg }]}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          >
            <Icon name="chevron-right" size={16} color={C.mutedFg} />
          </TouchableOpacity>
        </View>
      </View>

      {/* Day headers */}
      <View style={styles.calWeekRow}>
        {WEEK_LABELS.map((l, i) => (
          <View key={i} style={styles.calWeekCell}>
            <Text style={[styles.calWeekLabel, { color: C.textDim }]}>{l}</Text>
          </View>
        ))}
      </View>

      {/* Day grid */}
      {Array.from({ length: Math.ceil(cells.length / 7) }, (_, row) => (
        <View key={row} style={styles.calDayRow}>
          {cells.slice(row * 7, row * 7 + 7).map((day, col) => {
            // Out of month cells (prev/next month or null)
            if (!day || day < 1) {
              const outDay = day ? Math.abs(day) + (prevMonthDays - firstDay + 1) : '';
              return (
                <View key={col} style={styles.calDayCell}>
                  <View style={[styles.calDaySquare, { backgroundColor: 'transparent', opacity: 0.3 }]}>
                    {outDay ? (
                      <Text style={[styles.calDayNum, { color: C.textDim }]}>{typeof day === 'number' && day < 0 ? prevMonthDays + day + 1 : ''}</Text>
                    ) : null}
                  </View>
                </View>
              );
            }

            const key = `${year}-${month}-${day}`;
            const count = workoutCounts[key] || 0;
            const daySteps = steps?.get(`${monthKey}-${String(day).padStart(2, '0')}`);
            // Steps: under 5k, from 5k, from 10k, as the legend says.
            const stepShade = daySteps ? (daySteps < 5000 ? 1 : daySteps < 10000 ? 2 : 3) : 0;
            const shade = Math.max(Math.min(count, 3), stepShade);
            const hasWorkout = shade > 0;
            const todayDay = isToday(day);
            const isSelected = selectedDate && isSameDay(selectedDate, new Date(year, month, day));

            // A stronger green for more workouts, the same green as the grid.
            const bgColor = hasWorkout ? C.heatDay[shade - 1] : C.glowBg;
            const textColor = hasWorkout ? C.heatFg : C.textSecondary;

            return (
              <View key={col} style={styles.calDayCell}>
                <TouchableOpacity
                  activeOpacity={0.7}
                  onPress={() => {
                    if (isSelected) {
                      onSelectDate(null);
                    } else {
                      onSelectDate(new Date(year, month, day));
                    }
                  }}
                  style={[
                    styles.calDaySquare,
                    { backgroundColor: bgColor },
                    isSelected && {
                      borderWidth: 2,
                      borderColor: C.accentText,
                    },
                    todayDay && !hasWorkout && !isSelected && {
                      borderWidth: 1.5,
                      borderColor: C.primaryBorder,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.calDayNum,
                      {
                        color: textColor,
                        fontWeight: hasWorkout || todayDay ? FontWeight.semibold : FontWeight.regular,
                      },
                    ]}
                  >
                    {day}
                  </Text>
                  {/* Multi-workout indicator */}
                  {count >= 2 && (
                    <View
                      style={[
                        styles.multiDot,
                        { backgroundColor: C.heatFg },
                      ]}
                    />
                  )}
                </TouchableOpacity>
              </View>
            );
          })}
        </View>
      ))}

      {/* Legend */}
      <View style={[styles.calLegend, { borderTopColor: C.borderSubtle }]}>
        {steps ? (
          [tr('Under 5k'), tr('5k to 10k'), tr('10k+ steps')].map((l, i) => (
            <View key={l} style={styles.legendItem}>
              <View style={[styles.legendSquare, { backgroundColor: C.heatDay[i] }]} />
              <Text style={[styles.legendText, { color: C.textDim }]}>{l}</Text>
            </View>
          ))
        ) : (
          <>
            <View style={styles.legendItem}>
              <View style={[styles.legendSquare, { backgroundColor: C.glowBg }]} />
              <Text style={[styles.legendText, { color: C.textDim }]}>{tr('Rest')}</Text>
            </View>
            <View style={styles.legendItem}>
              <View style={[styles.legendSquare, { backgroundColor: C.heatDay[0] }]} />
              <Text style={[styles.legendText, { color: C.textDim }]}>{tr('Trained')}</Text>
            </View>
            <View style={styles.legendItem}>
              <View style={[styles.legendSquare, { backgroundColor: C.heatDay[1], borderRadius: 999 }]} />
              <Text style={[styles.legendText, { color: C.textDim }]}>{tr('Multiple sessions')}</Text>
            </View>
          </>
        )}
      </View>
    </View>
  );
}

// ─── Activity grid ────────────────────────────────────────────────────────────
// The last year as one small square per day, a column per week (the way GitHub
// draws contributions). A stronger green is a bigger day. It opens on this
// week and scrolls back; a tap on a day filters the list to it.
const GRID_CELL = 16;
const GRID_GAP = 3;
const GRID_MONTHS = [tr('Jan'), tr('Feb'), tr('Mar'), tr('Apr'), tr('May'), tr('Jun'), tr('Jul'), tr('Aug'), tr('Sep'), tr('Oct'), tr('Nov'), tr('Dec')];

function dayKey(d: Date) {
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

// 371 day squares, each one a button: the most costly part of the screen. Kept,
// so a redraw of the screen (a letter in the search box) leaves it alone.
const ActivityGrid = memo(function ActivityGrid({
  day: dayName,
  workouts,
  selectedDate,
  onSelectDate,
  noun = WORKOUT_NOUN,
  steps,
}: {
  workouts: WorkoutRaw[];
  /** Today (useFocusDay): a new day redraws the grid. */
  day: string;
  /** What the year's count is called: workouts, or activities. */
  noun?: [string, string];
  /** The Activity view's steps: they colour a day too, and the count is of days. */
  steps?: StepsByDay;
  selectedDate: Date | null;
  onSelectDate: (date: Date | null) => void;
}) {
  const { C } = useTheme();
  const scrollRef = useRef<ScrollView>(null);

  const { weeks, monthLabels, levels, total, logged } = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    // The grid ends on the Saturday of this week and starts 53 Sundays back.
    const start = new Date(today);
    start.setDate(today.getDate() - today.getDay() - (GRID_WEEKS - 1) * 7);

    const perDay: Record<string, { count: number; volume: number }> = {};
    let inRange = 0;
    workouts.forEach((w) => {
      const d = new Date(w.started_at);
      if (d < start) return;
      inRange += 1;
      const k = dayKey(d);
      const cur = perDay[k] ?? { count: 0, volume: 0 };
      perDay[k] = { count: cur.count + 1, volume: cur.volume + (w.total_volume_kg ?? 0) };
    });

    // Levels 1-4 from the day's volume against this person's usual day. A day
    // with no volume (cardio, an imported session) still counts as a light day.
    const volumes = Object.values(perDay).map((v) => v.volume).filter((v) => v > 0).sort((a, b) => a - b);
    const median = volumes.length ? volumes[Math.floor(volumes.length / 2)] : 0;
    const lv: Record<string, number> = {};
    Object.entries(perDay).forEach(([k, v]) => {
      if (v.count >= 2) lv[k] = 4;
      else if (!median || v.volume <= 0) lv[k] = 2;
      else if (v.volume < median * 0.6) lv[k] = 1;
      else if (v.volume < median * 1.15) lv[k] = 2;
      else if (v.volume < median * 1.6) lv[k] = 3;
      else lv[k] = 4;
    });

    // The stronger of the two: a walk saved by the watch, or the day's steps.
    steps?.forEach((n, date) => {
      const k = dayKey(new Date(`${date}T12:00:00`));
      lv[k] = Math.max(lv[k] ?? 0, stepsLevel(n));
    });

    const wk: (Date | null)[][] = [];
    const labels: (string | null)[] = [];
    let lastMonth = -1;
    for (let w = 0; w < GRID_WEEKS; w++) {
      const col: (Date | null)[] = [];
      for (let d = 0; d < 7; d++) {
        const day = new Date(start);
        day.setDate(start.getDate() + w * 7 + d);
        col.push(day > today ? null : day);
      }
      wk.push(col);
      const first = new Date(start);
      first.setDate(start.getDate() + w * 7);
      // Name a month on the first column that starts in it.
      if (first.getMonth() !== lastMonth) {
        labels.push(GRID_MONTHS[first.getMonth()]);
        lastMonth = first.getMonth();
      } else {
        labels.push(null);
      }
    }
    return { weeks: wk, monthLabels: labels, levels: lv, total: inRange, logged: steps ? daysLogged(workouts, steps, start) : 0 };
  }, [workouts, steps, dayName]);

  const today = new Date();
  const levelColor = (level: number) =>
    level === 0 ? C.washFill : C.heat[level - 1];

  return (
    <View style={[styles.calendarCard, { backgroundColor: C.washCard, borderColor: C.borderSubtle }]}>
      <View style={styles.gridHeader}>
        <Text style={[styles.calMonthTitle, { color: C.foreground }]}>{tr('Last 12 months')}</Text>
        <Text style={[styles.calMonthSub, { color: C.textMuted, marginTop: 0 }]}>
          {steps
            ? (logged !== 1 ? tr('{logged} days logged', { logged }) : tr('{logged} day logged', { logged }))
            : `${total} ${tr(total !== 1 ? noun[1] : noun[0])}`}
        </Text>
      </View>

      <View style={{ flexDirection: 'row' }}>
        {/* Day names stay put while the weeks scroll. */}
        <View style={styles.gridDayNames}>
          {['', 'Mon', '', 'Wed', '', 'Fri', ''].map((l, i) => (
            <Text key={i} style={[styles.gridDayName, { color: C.textDim }]}>{tr(l)}</Text>
          ))}
        </View>
        <ScrollView
          ref={scrollRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}
        >
          <View>
            <View style={styles.gridMonthRow}>
              {monthLabels.map((l, i) => (
                <View key={i} style={{ width: GRID_CELL + GRID_GAP }}>
                  {l ? <Text numberOfLines={1} style={[styles.gridMonthLabel, { color: C.textDim }]}>{l}</Text> : null}
                </View>
              ))}
            </View>
            <View style={{ flexDirection: 'row', gap: GRID_GAP }}>
              {weeks.map((col, w) => (
                <View key={w} style={{ gap: GRID_GAP }}>
                  {col.map((day, d) => {
                    if (!day) return <View key={d} style={styles.gridCell} />;
                    const level = levels[dayKey(day)] ?? 0;
                    const isSelected = !!selectedDate && isSameDay(selectedDate, day);
                    const isToday = isSameDay(today, day);
                    const daySteps = steps?.get(localDay(day));
                    return (
                      <TouchableOpacity
                        key={d}
                        activeOpacity={0.6}
                        hitSlop={{ top: 1, bottom: 1, left: 1, right: 1 }}
                        onPress={() => onSelectDate(isSelected ? null : day)}
                        accessibilityRole="button"
                        accessibilityLabel={`${shortDate(GRID_MONTHS[day.getMonth()], day.getDate())}, ${daySteps ? tr('{daySteps} steps', { daySteps }) : level > 0 ? (steps ? tr('activity') : tr('trained')) : steps ? tr('no steps') : tr('rest')}`}
                        style={[
                          styles.gridCell,
                          { backgroundColor: levelColor(level) },
                          isToday && !isSelected && { borderWidth: 1, borderColor: C.textMuted },
                          isSelected && { borderWidth: 1.5, borderColor: C.foreground },
                        ]}
                      />
                    );
                  })}
                </View>
              ))}
            </View>
          </View>
        </ScrollView>
      </View>

      <View style={styles.gridLegend}>
        <Text style={[styles.legendText, { color: C.textDim }]}>{tr('Less')}</Text>
        {[0, 1, 2, 3, 4].map((l) => (
          <View key={l} style={[styles.gridLegendCell, { backgroundColor: levelColor(l) }]} />
        ))}
        <Text style={[styles.legendText, { color: C.textDim }]}>{tr('More')}</Text>
      </View>
    </View>
  );
});

// ─── Session Card ─────────────────────────────────────────────────────────────
// Stored intensity is always raw RPE (1–10). Render it in the user's chosen
// scale so history matches the logger: RIR = 10 − RPE (the app default), else
// the raw RPE. `@` stays the RPE-only marker; RIR spells itself out so a
// converted value can't be misread as a (much easier) RPE.
function intensityLabel(
  rpe: number | null | undefined,
  rpeRight: number | null | undefined,
  isUnilateral: boolean,
  scale: IntensityScale,
): string | null {
  const hasRight = isUnilateral && rpeRight != null;
  if (rpe == null && !hasRight) return null;
  const conv = (r: number) => (scale === 'rir' ? 10 - r : r);
  const left = rpe != null ? String(conv(rpe)) : '–';
  const right = hasRight ? `/${conv(rpeRight!)}` : '';
  return scale === 'rir' ? `${left}${right} RIR` : `@${left}${right}`;
}

/** A row of History's list: a month title, or one session card. */
type HistoryRow =
  | { kind: 'month'; key: string; label: string; count: number }
  | { kind: 'card'; key: string; workout: WorkoutRaw; last: boolean }
  | { kind: 'steps'; key: string; date: string; steps: number; last: boolean };
const rowKey = (r: HistoryRow) => r.key;

// Memoised on its data. The three callbacks are new functions on every render
// of the screen, but each only names this workout and calls stable setters or
// the router, so an older one does the same thing.
const SessionCard = memo(SessionCardInner, (a, b) =>
  a.workout === b.workout && a.gender === b.gender && a.openRowRef === b.openRowRef && a.activity === b.activity);

function SessionCardInner({
  workout,
  activity = false,
  gender,
  onDelete,
  onEdit,
  onShare,
  openRowRef,
}: {
  workout: WorkoutRaw;
  /** A walk, run or ride (lib/activityView): an icon, distance and pace in place of the body and volume, and nothing to expand. */
  activity?: boolean;
  /** From the profile: which small body to draw. */
  gender?: string | null;
  onDelete: () => void;
  onEdit: () => void;
  onShare: () => void;
  openRowRef: { current: SwipeableMethods | null };
}) {
  renderCounted('SessionCard');
  const { C } = useTheme();
  const units = useUnits();
  const { prefs } = usePreferences();
  const intensityScale = prefs.intensityScale;
  const [expanded, setExpanded] = useState(false);
  // Rotate the chevron 180deg as the card expands.
  const chevronRot = useSharedValue(0);
  useEffect(() => {
    chevronRot.value = withTiming(expanded ? 1 : 0, { duration: 200 });
  }, [expanded]);
  const chevronStyle = useAnimatedStyle(() => ({ transform: [{ rotate: `${chevronRot.value * 180}deg` }] }));
  const swipeRef = useRef<SwipeableMethods>(null);
  // Tracks the tray's open state so a tap on an open card closes it instead of
  // toggling the expanded details underneath. (ReanimatedSwipeable also closes
  // on tap-when-open via box-only pointer events; this JS guard is a
  // deterministic fallback that doesn't depend on that internal behaviour.)
  const isOpenRef = useRef(false);
  const exerciseCount = workout.exercises?.length ?? 0;
  // If this card unmounts while it owns the shared open-row pointer (deleted or
  // filtered out by search), drop the dangling reference.
  useEffect(() => () => {
    if (openRowRef.current === swipeRef.current) openRowRef.current = null;
  }, []);

  // Swipe-left reveals Edit + Delete. Edit sits nearer the content; Delete (red)
  // is at the trailing edge so reaching it takes a fuller, more deliberate pull.
  // Neither auto-fires — you tap the action, and Delete still routes through the
  // confirm alert. We close the tray first so it doesn't linger open behind the
  // edit screen / confirm dialog.
  const renderRightActions = (
    _progress: SharedValue<number>,
    _translation: SharedValue<number>,
    swipeable: SwipeableMethods,
  ) => (
    <View style={styles.swipeActions}>
      <TouchableOpacity
        onPress={() => { swipeable.close(); onEdit(); }}
        style={[styles.swipeBtn, { backgroundColor: C.muted, borderColor: C.borderSubtle }]}
        accessibilityRole="button"
        accessibilityLabel={tr('Edit workout')}
      >
        <Icon name="edit-2" size={14} color={C.mutedFg} />
      </TouchableOpacity>
      <TouchableOpacity
        onPress={() => { swipeable.close(); onDelete(); }}
        style={[styles.swipeBtn, { backgroundColor: Colors.dangerBg, borderColor: 'transparent' }]}
        accessibilityRole="button"
        accessibilityLabel={tr('Delete workout')}
      >
        <Icon name="trash-2" size={14} color={C.dangerText} />
      </TouchableOpacity>
    </View>
  );

  return (
    <View style={[styles.workoutCard, { backgroundColor: C.card, borderColor: C.borderSubtle }]}>
      <ReanimatedSwipeable
        ref={swipeRef}
        friction={2}
        rightThreshold={36}
        overshootRight={false}
        renderRightActions={renderRightActions}
        // Only one row open at a time: opening this one closes whichever was open.
        onSwipeableWillOpen={() => {
          if (openRowRef.current && openRowRef.current !== swipeRef.current) {
            openRowRef.current.close();
          }
          openRowRef.current = swipeRef.current;
        }}
        onSwipeableOpen={() => { isOpenRef.current = true; }}
        onSwipeableClose={() => {
          isOpenRef.current = false;
          // Keep the shared open-row pointer honest after this row closes.
          if (openRowRef.current === swipeRef.current) openRowRef.current = null;
        }}
      >
        <TouchableOpacity
          activeOpacity={0.8}
          onPress={() => {
            if (isOpenRef.current) { swipeRef.current?.close(); return; }
            if (activity) return;
            setExpanded((v) => !v);
          }}
          style={[styles.workoutCardTop, { backgroundColor: 'transparent' }]}
          accessibilityRole="button"
          accessibilityLabel={`${activity ? tr(workout.name) : workout.name}, ${formatDateShort(workout.started_at)}${exerciseCount > 0 ? `, ${exerciseCount !== 1 ? tr('{n} exercises', { n: exerciseCount }) : tr('{n} exercise', { n: exerciseCount })}` : ''}`}
          accessibilityHint={activity ? tr('Use the actions menu to edit or delete.') : tr('Double tap to expand. Use the actions menu to edit or delete.')}
          accessibilityState={activity ? undefined : { expanded }}
          // Screen-reader parity for the swipe actions — VoiceOver / TalkBack
          // expose these via the rotor, so editing / deleting never needs a swipe.
          accessibilityActions={[
            { name: 'edit', label: tr('Edit workout') },
            { name: 'delete', label: tr('Delete workout') },
          ]}
          onAccessibilityAction={(e) => {
            if (e.nativeEvent.actionName === 'edit') onEdit();
            else if (e.nativeEvent.actionName === 'delete') onDelete();
          }}
        >
          {/* The muscles this session trained, on a small body; an activity's kind as an icon. */}
          {activity ? (
            <View style={[styles.activityIcon, { backgroundColor: C.washFill }]}>
              <Icon name={ACTIVITY_ICON[activityKind(workout)]} size={20} color={Colors.stat.steps} />
            </View>
          ) : (
            <MuscleThumb groups={(workout.exercises ?? []).map((e) => e.muscle_group)} gender={gender} height={52} />
          )}

          {/* Info */}
          <View style={styles.wInfo}>
            <Text style={[styles.wName, { color: C.foreground }]} numberOfLines={1}>
              {activity ? tr(workout.name) : workout.name}
            </Text>
            <Text style={[styles.wDate, { color: C.textMuted }]}>
              {formatDateShort(workout.started_at)}
              {activity ? ` · ${formatClock(workout.started_at)}` : ''}
              {importedFromLabel(workout.source) ? ` · ${importedFromLabel(workout.source)}` : ''}
            </Text>
            {/* An activity card does not open, so its warm-up and effort show here. */}
            {activity && warmupLabel(workout.warmup, workout.warmup_moves) ? (
              <View style={styles.wMetaItem}>
                <Icon name="check" size={10} color={C.textSecondary} />
                <Text style={[styles.wMetaText, { color: C.textSecondary }]}>{warmupLabel(workout.warmup, workout.warmup_moves)}</Text>
              </View>
            ) : null}
            {activity && workout.effort ? (
              <View style={styles.wMetaItem}>
                <Icon name="activity" size={10} color={C.textSecondary} />
                <Text style={[styles.wMetaText, { color: C.textSecondary }]}>{tr('Effort {effort}/10 · {effort2}', { effort: workout.effort, effort2: effortWord(workout.effort) })}</Text>
              </View>
            ) : null}
            {activity ? <ActivityMeta workout={workout} /> : (
            <View style={styles.wMeta}>
              {workout.duration_seconds ? (
                <View style={styles.wMetaItem}>
                  <Icon name="clock" size={10} color={C.textSecondary} />
                  <Text style={[styles.wMetaText, { color: C.textSecondary }]}>
                    {formatDuration(workout.duration_seconds)}
                  </Text>
                </View>
              ) : null}
              {workout.total_volume_kg ? (
                <View style={styles.wMetaItem}>
                  <Icon name="trending-up" size={10} color={C.textSecondary} />
                  <Text style={[styles.wMetaText, { color: C.textSecondary }]}>
                    {formatVolume(workout.total_volume_kg, units.lift)}
                  </Text>
                </View>
              ) : null}
              {exerciseCount > 0 && (
                <View style={styles.wMetaItem}>
                  <Icon name="activity" size={10} color={C.textSecondary} />
                  <Text style={[styles.wMetaText, { color: C.textSecondary }]}>
                    {exerciseCount !== 1 ? tr('{exerciseCount} exercises', { exerciseCount }) : tr('{exerciseCount} exercise', { exerciseCount })}
                  </Text>
                </View>
              )}
            </View>
            )}
          </View>

          {/* A discoverable tap-entry to the same Edit / Delete tray the
              left-swipe reveals (for anyone who doesn't think to swipe), above
              the expand chevron. */}
          <View style={styles.wActions}>
            <TouchableOpacity
              onPress={() => swipeRef.current?.openRight()}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityRole="button"
              accessibilityLabel={tr('Edit or delete workout')}
              style={styles.moreBtn}
            >
              <Icon name="more-vertical" size={15} color={C.textMuted} />
            </TouchableOpacity>
            {activity ? null : (
              <Animated.View style={chevronStyle}>
                <Icon name="chevron-down" size={14} color={C.textMuted} />
              </Animated.View>
            )}
          </View>
        </TouchableOpacity>
      </ReanimatedSwipeable>

      {/* Expanded exercise details */}
      {expanded && !activity && (
        <Animated.View entering={FadeInDown.duration(160)} style={[styles.wExpandedSection, { borderTopColor: C.borderSubtle }]}>
          {workout.exercises && workout.exercises.length > 0 ? (
            workout.exercises.map((ex, i) => {
              // `completed !== false` rather than `completed`: guest workouts
              // store only completed sets and did not write the flag until the
              // note work, so already-saved ones have it absent. Reading that
              // as false hid every guest exercise row. Server and pending rows
              // always set it true, so this is the same test for them.
              const completedSets = ex.sets?.filter(s => s.completed !== false) || [];
              const sessionNote = ex.note?.trim() || '';
              // No sets logged and nothing said about it: not part of the record.
              // With a note, the row stays so the note has somewhere to live.
              if (completedSets.length === 0 && !sessionNote) return null;
              const logged = completedSets.length > 0;
              const mt = metricTypeOf(ex);
              // Superset grouping rides on the sets (per-set superset_group). Members
              // stay contiguous under the first-seen ordering, so flag the first of
              // each run for a "SUPERSET" caption + a lime left accent down the group.
              const groupOf = (e?: ExerciseDetail) =>
                e?.superset_group ?? (e?.sets || []).find(s => s.superset_group != null)?.superset_group ?? null;
              const g = groupOf(ex);
              const grouped = g != null;
              const firstInGroup = grouped && g !== groupOf(workout.exercises?.[i - 1]);
              return (
                <View key={i}>
                  {firstInGroup ? (
                    <View style={styles.supersetLabelRow}>
                      <Icon name="link" size={9} color={C.accentText} />
                      <Text style={[styles.supersetLabelText, { color: C.accentText }]}>{tr('Superset')}</Text>
                    </View>
                  ) : null}
                  <View style={[styles.exerciseRow, grouped ? { borderLeftWidth: 3, borderLeftColor: C.primary, paddingLeft: 10 } : null]}>
                  <View style={styles.exerciseInfo}>
                    <Text style={[styles.exerciseName, { color: C.foreground }]}>{ex.name}</Text>
                    {/* Says why there are no pills, so a note-only row doesn't
                        read as a rendering glitch. */}
                    {logged ? null : (
                      <Text style={[styles.exerciseNoSets, { color: C.textMuted }]}>{tr('No sets logged')}</Text>
                    )}
                    <View style={styles.setPills}>
                      {completedSets.map((set, si) => (
                        <View
                          key={si}
                          style={[styles.setPill, { backgroundColor: C.muted, flexDirection: 'row', alignItems: 'center', gap: 4 }]}
                        >
                          {set.set_type && set.set_type !== 'normal' && (
                            <SetTypeBadge type={setTypeOf(set.set_type)} size={15} />
                          )}
                          <Text style={[styles.setPillText, { color: C.mutedFg }]}>
                            {setLabel(mt, set, units)}
                          </Text>
                          {(() => {
                            const label = intensityLabel(set.rpe, set.rpe_right, !!set.is_unilateral, intensityScale);
                            return label == null ? null : (
                              <Text style={[styles.setPillText, { color: C.textMuted }]}>{label}</Text>
                            );
                          })()}
                        </View>
                      ))}
                    </View>
                    {/* What the user said about this exercise during the
                        session. Sits under the set pills, quiet enough not to
                        compete with them but full-width and unclipped, since
                        the whole point is reading it back later. */}
                    {sessionNote ? (
                      <View style={styles.exerciseNoteRow}>
                        <Icon name="message-square" size={10} color={C.textMuted} style={styles.exerciseNoteIcon} />
                        <Text style={[styles.exerciseNoteText, { color: C.mutedFg }]}>{sessionNote}</Text>
                      </View>
                    ) : null}
                  </View>
                  {/* No sets means no best to show — and setBestLabel has no
                      defined answer for an empty list. */}
                  {logged ? (
                    <View style={styles.exerciseBest}>
                      <Text style={[styles.bestWeight, { color: C.accentText }]}>{setBestLabel(mt, completedSets, units)}</Text>
                      <Text style={[styles.bestLabel, { color: C.textMuted }]}>{tr('best')}</Text>
                    </View>
                  ) : null}
                  </View>
                </View>
              );
            })
          ) : (
            <Text style={[styles.noExercises, { color: C.mutedFg }]}>
              {workout.notes || tr('No exercise details available.')}
            </Text>
          )}
          {workout.effort ? (
            <View style={styles.warmupRow}>
              <Icon name="activity" size={12} color={C.textMuted} />
              <Text style={[styles.noExercises, { color: C.mutedFg }]}>{tr('Effort {effort}/10 · {effort2}', { effort: workout.effort, effort2: effortWord(workout.effort) })}</Text>
            </View>
          ) : null}
          {warmupLabel(workout.warmup, workout.warmup_moves) ? (
            <View style={styles.warmupRow}>
              <Icon name="check" size={12} color={C.textMuted} />
              <Text style={[styles.noExercises, { color: C.mutedFg }]}>{warmupLabel(workout.warmup, workout.warmup_moves)}</Text>
            </View>
          ) : null}
          {workout.notes && workout.exercises && workout.exercises.length > 0 && (
            <View style={[styles.notesSection, { borderTopColor: C.borderSubtle }]}>
              <Text style={[styles.notesLabel, { color: C.textMuted }]}>{tr('Notes')}</Text>
              <Text style={[styles.notesText, { color: C.mutedFg }]}>{workout.notes}</Text>
            </View>
          )}
          {isShareAvailable() && (
            <TouchableOpacity
              onPress={onShare}
              style={[styles.shareRow, { borderTopColor: C.borderSubtle }]}
            >
              <Icon name="share" size={13} color={C.textMuted} />
              <Text style={[styles.shareText, { color: C.textMuted }]}>{tr('Share workout')}</Text>
            </TouchableOpacity>
          )}
        </Animated.View>
      )}
    </View>
  );
}


// ─── Activity (walks, runs, rides) ────────────────────────────────────────────

function formatClock(iso: string) {
  return new Date(iso).toLocaleTimeString(locale('en-US'), { hour: 'numeric', minute: '2-digit' });
}

/** Time, distance and pace (or speed) of one activity. */
function ActivityMeta({ workout }: { workout: WorkoutRaw }) {
  const { C } = useTheme();
  const units = useUnits();
  const stats = activityStats(workout);
  const pace = formatPace(activityKind(workout), stats, units.distance);
  const parts: { icon: 'clock' | 'map-pin' | 'timer'; text: string }[] = [];
  if (stats.seconds) parts.push({ icon: 'clock', text: formatDuration(stats.seconds) });
  if (stats.distanceM != null) parts.push({ icon: 'map-pin', text: formatDistance(stats.distanceM, units.distance) });
  if (pace) parts.push({ icon: 'timer', text: pace });
  return (
    <View style={styles.wMeta}>
      {parts.map((p) => (
        <View key={p.icon} style={styles.wMetaItem}>
          <Icon name={p.icon} size={10} color={C.textSecondary} />
          <Text style={[styles.wMetaText, { color: C.textSecondary }]}>{p.text}</Text>
        </View>
      ))}
    </View>
  );
}

/**
 * Under the year grid in the Activity view: this week's activities as three
 * numbers, and the last 7 days of steps when the phone sends them
 * (lib/stepsWeek). The steps are bars on a track in the grid's green, today
 * the brightest, with the average as a dashed line. A tap on a day puts its
 * count in the header; it opens on today.
 */
const STEP_BAR_H = 76;

function ActivityWeekCard({ activities, clerkId }: { activities: WorkoutRaw[]; clerkId: string | null }) {
  const { C } = useTheme();
  const units = useUnits();
  const supabase = useSupabaseClient();
  const [week, setWeek] = useState<StepsDay[] | null>(() => (clerkId ? peekStepsWeek(clerkId) ?? null : null));
  // The day whose count the header shows; null = today (or the latest day with a count).
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => {
    if (!clerkId) return;
    let live = true;
    const read = (fresh?: boolean) => loadStepsWeek(supabase, clerkId, { fresh }).then((w) => { if (live && w) setWeek(w); });
    read();
    const off = onStepsSynced(() => read(true));
    return () => { live = false; off(); };
  }, [supabase, clerkId]);
  const sum = activityWeek(activities);
  const hasSteps = !!week && week.some((d) => d.steps != null);
  const avg = hasSteps ? stepsAverage(week!) : null;
  const top = hasSteps ? Math.max(1, avg?.steps ?? 0, ...week!.map((d) => d.steps ?? 0)) : 1;
  // Opens on today, or on the latest day with a count when today has none yet
  // (just after midnight, before the phone's first sync).
  const latest = hasSteps ? [...week!].reverse().find((d) => d.steps != null) ?? week![week!.length - 1] : null;
  const todayDay = hasSteps ? week![week!.length - 1] : null;
  const shownDay = hasSteps
    ? week!.find((d) => d.date === picked) ?? (todayDay!.steps != null ? todayDay : latest)
    : null;
  const shownIsToday = !!shownDay && shownDay.date === week![week!.length - 1].date;
  const shownName = shownDay
    ? shownIsToday ? tr('Today') : DAY_NAMES[new Date(`${shownDay.date}T12:00:00`).getDay()]
    : '';
  const stats: { label: string; value: string }[] = [
    { label: sum.count === 1 ? tr('Activity') : tr('Activities'), value: String(sum.count) },
    { label: tr('Time'), value: sum.seconds > 0 ? formatDuration(sum.seconds) : '0m' },
    { label: tr('Distance'), value: sum.distanceM > 0 ? formatDistance(sum.distanceM, units.distance) : `0 ${units.distance}` },
  ];
  return (
    <View style={[styles.calendarCard, styles.actWeek, { backgroundColor: C.washCard }]}>
      <View style={styles.gridHeader}>
        <Text style={[styles.calMonthTitle, { color: C.foreground }]}>{tr('This week')}</Text>
      </View>
      <View style={styles.actStats}>
        {stats.map((st) => (
          <View key={st.label} style={[styles.actStat, { backgroundColor: C.washFill }]}>
            <Text style={[styles.actStatValue, { color: C.foreground }]} numberOfLines={1} maxFontSizeMultiplier={1.3}>
              {st.value}
            </Text>
            <Text style={[styles.actStatLabel, { color: C.textMuted }]} numberOfLines={1} maxFontSizeMultiplier={1.3}>
              {st.label}
            </Text>
          </View>
        ))}
      </View>

      {hasSteps && (
        <View style={styles.actSteps}>
          <View style={styles.actStepsHead}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.actStatLabel, { color: C.textMuted }]}>
                {tr('Steps · {shownName}', { shownName })}
              </Text>
              <Text style={[styles.actStepsBig, { color: C.foreground }]} maxFontSizeMultiplier={1.3}>
                {shownDay?.steps != null ? shownDay.steps.toLocaleString(locale('en-US')) : '–'}
              </Text>
            </View>
            {avg != null && (
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={[styles.actStatLabel, { color: C.textMuted }]}>{averageLabel(avg.days)}</Text>
                <Text style={[styles.actStepsAvg, { color: C.textSecondary }]} maxFontSizeMultiplier={1.3}>
                  {shortSteps(avg.steps)}
                </Text>
              </View>
            )}
          </View>

          <View style={styles.actChart}>
            {avg != null && (
              <View
                pointerEvents="none"
                style={[
                  styles.actAvgLine,
                  { borderColor: C.textDim, bottom: 18 + Math.round((avg.steps / top) * STEP_BAR_H) },
                ]}
              />
            )}
            {week!.map((d, i) => {
              const day = new Date(`${d.date}T12:00:00`);
              const isToday = i === week!.length - 1;
              const isShown = d.date === shownDay?.date;
              const h = d.steps == null ? 0 : Math.max(6, Math.round((d.steps / top) * STEP_BAR_H));
              return (
                <TouchableOpacity
                  key={d.date}
                  style={styles.actBarCol}
                  activeOpacity={0.7}
                  onPress={() => setPicked(d.date)}
                  accessibilityRole="button"
                  accessibilityLabel={`${isToday ? tr('Today') : DAY_NAMES[day.getDay()]}: ${d.steps != null ? tr('{steps} steps', { steps: d.steps }) : tr('no steps')}`}
                >
                  <View style={[styles.actBarTrack, { backgroundColor: C.washFill }]}>
                    {h > 0 && (
                      <View
                        style={{
                          height: h,
                          borderRadius: 7,
                          backgroundColor: isShown ? C.heat[3] : C.heat[1],
                        }}
                      />
                    )}
                  </View>
                  <Text
                    style={[styles.actBarDay, { color: isShown ? C.foreground : C.textDim, fontWeight: isShown ? FontWeight.semibold : FontWeight.regular }]}
                    maxFontSizeMultiplier={1.2}
                  >
                    {WEEK_LABELS[day.getDay()]}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      )}
    </View>
  );
}

const NO_STEPS: StepsByDay = new Map();

/**
 * Every day with steps in the last year: the Activity view's grid and list.
 * Read again after a health sync (or a count typed by hand) that brought
 * something new. Empty for a guest and until the first read lands.
 */
function useStepsYear(clerkId: string | null): StepsByDay {
  const supabase = useSupabaseClient();
  const [value, setValue] = useState<StepsByDay>(() => (clerkId ? peekStepsYear(clerkId) : undefined) ?? NO_STEPS);
  useEffect(() => {
    setValue((clerkId ? peekStepsYear(clerkId) : undefined) ?? NO_STEPS);
    if (!clerkId) return;
    let live = true;
    const read = (fresh?: boolean) => loadStepsYear(supabase, clerkId, { fresh }).then((y) => {
      // A failed read keeps what is on screen; the same steps redraw nothing.
      if (live && y) setValue((old) => (sameSteps(old, y) ? old : y));
    });
    read();
    const off = onStepsSynced(() => read(true));
    return () => { live = false; off(); };
  }, [supabase, clerkId]);
  return value;
}

/** One past day's steps in the Activity list. */
function StepsRowCard({ date, steps }: { date: string; steps: number }) {
  const { C } = useTheme();
  return (
    <View
      style={[styles.stepsRow, { backgroundColor: C.card, borderColor: C.borderSubtle }]}
      accessible
      accessibilityLabel={tr('{x}: {steps} steps', { x: formatDateShort(`${date}T12:00:00`), steps })}
    >
      <Icon name="footprints" size={14} color={C.textMuted} />
      <Text style={[styles.stepsRowDay, { color: C.foreground }]} numberOfLines={1} maxFontSizeMultiplier={1.4}>
        {formatDateShort(`${date}T12:00:00`)}
      </Text>
      <Text style={[styles.stepsRowValue, { color: C.foreground }]} maxFontSizeMultiplier={1.4}>
        {steps.toLocaleString(locale('en-US'))}
        <Text style={[styles.stepsRowUnit, { color: C.textMuted }]}>{tr(' steps')}</Text>
      </Text>
    </View>
  );
}

// ─── Month Group Header ───────────────────────────────────────────────────────
function MonthGroupHeader({ label, count }: { label: string; count: number }) {
  const { C } = useTheme();
  return (
    <View style={styles.groupHeader}>
      <Text style={[styles.groupLabel, { color: C.textMuted }]}>{label}</Text>
      <View style={[styles.groupBadge, { backgroundColor: C.card }]}>
        <Text style={[styles.groupBadgeText, { color: C.textDim }]}>{count}</Text>
      </View>
      <View style={[styles.groupDivider, { backgroundColor: C.borderSubtle }]} />
    </View>
  );
}

// ─── Skeleton Loader ──────────────────────────────────────────────────────────
function SkeletonCards() {
  const { C } = useTheme();
  return (
    <View style={styles.skeletonWrap}>
      {[1, 2, 3, 4].map((i) => (
        <View
          key={i}
          style={[styles.skeletonCard, { backgroundColor: C.card, borderColor: C.borderSubtle }]}
        />
      ))}
    </View>
  );
}

// ─── Main Screen ──────────────────────────────────────────────────────────────
function HistoryScreen() {
  useRenderCost('history');
  const { C } = useTheme();
  const units = useUnits();
  // Read from the hook: it is right on the first frame. SafeAreaView's own
  // inset comes one frame late, so a tab's first open drew the title under the clock.
  const safeTop = useSafeAreaInsets().top;
  const router = useRouter();
  const { user, isLoaded: clerkLoaded } = useClerkUser();
  const isGuestSession = useIsGuestSession();
  const supabase = useSupabaseClient();
  const toast = useToast();
  const { pendingCount, syncedTick } = useSync();
  const [workouts, setWorkouts] = useState<WorkoutRaw[]>([]);
  // A read that brings back the list already on screen redraws nothing. The
  // focus read runs on every visit and paints twice (cache, then network);
  // with the same rows that was two full redraws of the list per tab switch.
  const workoutsRef = useRef(workouts);
  workoutsRef.current = workouts;
  const paintWorkouts = (rows: WorkoutRaw[]) => {
    if (sameRows(rows, workoutsRef.current)) return;
    // Now, not at the next render: a second paint can come before it.
    workoutsRef.current = rows;
    setWorkouts(rows);
  };
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<Date | null>(null);
  const [shareWorkout, setShareWorkout] = useState<WorkoutRaw | null>(null);
  const [profileGender, setProfileGender] = useState<string | null>(null);

  const day = useFocusDay();
  const today = new Date();
  const [calYear, setCalYear] = useState(today.getFullYear());
  const [calMonth, setCalMonth] = useState(today.getMonth());
  const [calView, setCalView] = useViewChoice('history-days', ['grid', 'calendar'] as const, 'grid');
  // Training sessions or activities (walks, runs, rides: lib/activityView).
  // The pick is kept; with no activities at all the switch is hidden and the
  // screen shows workouts.
  const [kindPick, setKindPick] = useViewChoice('history-kind', ['workouts', 'activity'] as const, 'workouts');

  // The single currently-open swipe row, so opening one closes any other.
  const openRowRef = useRef<SwipeableMethods | null>(null);
  const searchBarY = useRef(0);

  // The last answer of the older-months read that was put in the cache.
  const yearShaped = useRef<any[] | null>(null);
  const recentShaped = useRef<any[] | null>(null);

  // `network: false` repaints from the cache with the queue merged on (a local
  // save); `fresh` skips the shared read's freshness window (pull to refresh).
  const fetchWorkouts = useCallback(async ({ network = true, fresh = false }: { network?: boolean; fresh?: boolean } = {}) => {
    if (isGuestSession) {
      setWorkouts(getGuestWorkouts() as unknown as WorkoutRaw[]);
      return;
    }
    const clerkId = user?.id;

    // Prepend not-yet-synced workouts (saved locally, still in the flush queue),
    // deduped against rows already on the server by client_id, so a just-finished
    // offline workout shows immediately.
    const withPending = (base: WorkoutRaw[]): WorkoutRaw[] => {
      const serverClientIds = new Set(
        base.map((w: any) => w?.client_id).filter(Boolean),
      );
      const pending = clerkId
        ? getPendingWorkouts(clerkId).filter((e) => !serverClientIds.has(e.clientId))
        : [];
      // Overlay any not-yet-synced edits on top so a revalidate of the server
      // rows doesn't paint over an edit that hasn't reached Supabase yet.
      return applyEditsToHistoryRows(clerkId, [
        ...pending.map(pendingToHistoryRow),
        ...base,
      ]) as WorkoutRaw[];
    };

    await hydrateCache(clerkId, ['profile', 'historyWorkouts', 'historyYearWorkouts']);
    const cachedProfile = readCache<{ profile: { gender?: string | null } | null }>('profile', clerkId);
    if (cachedProfile?.profile?.gender) setProfileGender(cachedProfile.profile.gender);
    // The last 90 days and the older months are two entries; the list is both.
    const paintCached = () => paintWorkouts(withPending(mergeWorkoutWindows(
      readCache<WorkoutRaw[]>('historyWorkouts', clerkId) ?? [],
      readCache<WorkoutRaw[]>('historyYearWorkouts', clerkId) ?? [],
    )));
    // Always merge pending on top, even with no cache yet (e.g. a fresh login
    // that never loaded History online), so a just-finished offline workout
    // shows immediately instead of waiting for connectivity.
    paintCached();
    // Clear the spinner now that we've painted from cache — the network
    // revalidation below runs in the background and must not hold the spinner
    // (offline it can hang, which left the screen spinning forever).
    setLoading(false);
    if (!network) return;

    // The older months, read beside the 90 days and drawn when they land, so
    // they never hold the list back. While the same answer is still fresh
    // there is nothing to shape or store again. A delete made while a read runs
    // reads again (readPastWrites), so the old answer never brings the row back.
    const older = readPastWrites(`workouts:${clerkId}:year`, () => loadYearWorkouts(supabase, clerkId, { fresh }), (data) => {
      if (data === yearShaped.current) return;
      yearShaped.current = data;
      writeCache('historyYearWorkouts', clerkId, data.map(toHistoryRow));
      paintCached();
    }).catch(() => { /* offline: keep what the cache has */ });

    try {
      // The 90-day read the dashboard and Analytics share (lib/recentWorkouts).
      // Its notes embed carries its own exercises(name) join: an exercise can be
      // in a workout for its note alone (no completed sets), and then there is
      // no workout_sets row to read the name from.
      await readPastWrites(`workouts:${clerkId}`, () => loadRecentWorkouts(supabase, clerkId, { fresh }), (data) => {
        // The same answer as on the last visit: it is on screen already.
        if (data === recentShaped.current) return;
        recentShaped.current = data;
        writeCache('historyWorkouts', clerkId, data.map(toHistoryRow));
        paintCached();
      });
    } catch {
      // Offline / fetch failed — keep the cache-first + pending view; never blank.
    }
    await older;
  }, [user?.id, isGuestSession]);

  // Re-pull on focus so an edit made on the edit screen (guest / pending /
  // synced) is reflected the moment the user returns to History. fetchWorkouts
  // is cache-first, so this paints instantly and revalidates in the background
  // (from the shared read when it is fresh). Focus fires on mount too, so this
  // is the only load: a separate mount effect read everything twice.
  // Mid-hydration Clerk has no user yet, so isGuestSession reads true and a
  // signed-in user would flash an empty guest history on cold launch; hold the
  // spinner until Clerk settles (the callback re-runs when it does). A flush
  // landing (syncedTick) re-reads while the screen is open.
  useFocusEffect(
    useCallback(() => {
      if (clerkLoaded) fetchWorkouts().finally(() => setLoading(false));
    }, [clerkLoaded, fetchWorkouts, syncedTick]),
  );
  // The tab is built ahead of its first visit (app/(app)/_layout.tsx), when it
  // has no focus yet. Paint the cache then, so the first visit opens on the
  // list and not on the orb. No network: the focus read above does that.
  const navigation = useNavigation();
  useEffect(() => {
    if (!clerkLoaded || navigation.isFocused()) return;
    fetchWorkouts({ network: false }).finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once Clerk has settled
  }, [clerkLoaded]);

  // A local save (the queue grew): merge it on with no read.
  const lastPending = useRef(pendingCount);
  useEffect(() => {
    const rose = pendingCount > lastPending.current;
    lastPending.current = pendingCount;
    if (rose && clerkLoaded) fetchWorkouts({ network: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingCount]);

  // The hook ends the orb even when the read throws.
  const { refreshing, onRefresh: handleRefresh } = usePullRefresh(
    useCallback(() => fetchWorkouts({ fresh: true }), [fetchWorkouts]),
  );

  const handleDelete = (id: string) => {
    setDeleteId(id);
  };

  // Parameterized worker so Retry doesn't need to round-trip through deleteId state.
  const performDelete = async (id: string) => {
    const previous = workouts;
    setWorkouts((prev) => prev.filter((w) => w.id !== id));

    if (isGuestSession) {
      // Persist the delete in the guest store so it stays gone after the next
      // fetchWorkouts() (which reads from getGuestWorkouts). A false return
      // means the id wasn't in the store — roll the optimistic delete back
      // instead of letting the row silently reappear on the next refresh.
      if (!removeGuestWorkout(id)) {
        setWorkouts(previous);
        toast.error(tr("Couldn't delete workout"));
        return;
      }
      track('history_workout_deleted', { backend: 'guest' });
      toast.success(tr('Workout deleted'));
      return;
    }

    // A not-yet-synced workout lives only in the local queue (its id is the
    // clientId, not a server row), so drop it there instead of hitting Supabase.
    const clerkId = user?.id;
    if (clerkId && getPendingWorkouts(clerkId).some((e) => e.clientId === id)) {
      removePendingWorkout(clerkId, id);
      track('history_workout_deleted', { backend: 'pending' });
      toast.success(tr('Workout deleted'));
      return;
    }

    try {
      let q = supabase.from('workouts').delete().eq('id', id);
      if (user?.id) q = q.eq('user_id', user.id);
      const { error } = await q;
      if (error) throw error;
      // Refund the XP this workout awarded — xp is a running counter, so a
      // delete must decrement it (otherwise deleting a synced workout leaves its
      // XP credited forever). If an edit was still queued, its XP delta never
      // reached the server, so refund the ORIGINAL baseline (not the edited
      // values). Best-effort; the workout row is already gone.
      const target = previous.find((w) => w.id === id);
      const pendingEdit = user?.id ? getPendingEdit(user.id, id) : null;
      const refundSets = pendingEdit ? pendingEdit.baseSetCount : (target?.workout_sets?.length ?? 0);
      const refundVol = pendingEdit ? pendingEdit.baseVolumeKg : (target?.total_volume_kg ?? 0);
      // A workout imported from Apple Health / Health Connect never awarded XP.
      const earned = earnedXp(target?.source) ? getXpForWorkout(refundSets, refundVol) : 0;
      // The refund moves the shared profile row's xp (lib/profileReads).
      if (earned > 0) supabase.rpc('award_xp', { p_earned: -earned }).then(() => invalidateProfile(user?.id), () => {});
      // Drop any queued edit for this workout so it doesn't flush against a
      // now-deleted row — the INSERT would FK-fail (23503), get misread as a
      // parkable data error, and keep retrying on every reconnect (backoff caps
      // at ~60s, so it never stops on its own).
      if (user?.id) removePendingEdit(user.id, id);
      // Prune it from the persisted workout caches so an offline reopen of
      // history/dashboard/analytics doesn't resurrect the deleted workout.
      evictWorkoutFromCaches(user?.id, id);
      invalidateWorkouts(user?.id);
      // Again: a read that landed before the server delete may have painted it back.
      setWorkouts((prev) => prev.filter((w) => w.id !== id));
      // After the row is gone, so a failed delete (rolled back above) never
      // counts. Retry re-enters this function but only reaches here once.
      track('history_workout_deleted', { backend: 'synced' });
      toast.success(tr('Workout deleted'));
    } catch {
      setWorkouts(previous);
      toast.error(tr("Couldn't delete workout"), {
        action: { label: tr('Retry'), onPress: () => performDelete(id) },
      });
    }
  };

  const confirmDelete = () => {
    const id = deleteId;
    if (!id) return;
    setDeleteId(null);
    performDelete(id);
  };

  const handlePrevMonth = () => {
    if (calMonth === 0) {
      setCalMonth(11);
      setCalYear((y) => y - 1);
    } else {
      setCalMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (calMonth === 11) {
      setCalMonth(0);
      setCalYear((y) => y + 1);
    } else {
      setCalMonth((m) => m + 1);
    }
  };

  const handleToday = () => {
    const now = new Date();
    setCalYear(now.getFullYear());
    setCalMonth(now.getMonth());
  };

  // Filter by search and selected date, then group by month.
  // Memoized so per-keystroke filtering doesn't reprocess the full list +
  // O(n) lookups inside the group reducer on every render.
  const split = useMemo(() => splitActivities(workouts), [workouts]);
  // The switch shows once there is a walk, run or ride, or any day with steps:
  // the Activity view holds the past days' steps too.
  const stepsYear = useStepsYear(isGuestSession ? null : user?.id ?? null);
  const hasSteps = stepsYear.size > 0;
  const hasActivities = split.activities.length > 0 || hasSteps;
  // Someone with only walks and runs (or steps) so far opens on them, not on an empty list.
  const [kindTouched, setKindTouched] = useState(false);
  const kind = !hasActivities
    ? 'workouts'
    : !kindTouched && split.workouts.length === 0 ? 'activity' : kindPick;
  const isActivity = kind === 'activity';
  const shown = isActivity ? split.activities : split.workouts;
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return shown.filter((w) => {
      const matchSearch = !q ||
        w.name.toLowerCase().includes(q) ||
        w.exercises?.some(e => e.name.toLowerCase().includes(q));

      const matchDate = !selectedDate ||
        isSameDay(new Date(w.started_at), selectedDate);

      return matchSearch && matchDate;
    });
  }, [shown, search, selectedDate]);

  const grouped = useMemo(() => {
    const out: { key: string; label: string; items: WorkoutRaw[] }[] = [];
    const byKey = new Map<string, { key: string; label: string; items: WorkoutRaw[] }>();
    for (const w of filtered) {
      const d = new Date(w.started_at);
      const key = `${d.getFullYear()}-${d.getMonth()}`;
      let g = byKey.get(key);
      if (!g) {
        g = { key, label: `${MONTH_NAMES[d.getMonth()]} ${d.getFullYear()}`, items: [] };
        byKey.set(key, g);
        out.push(g);
      }
      g.items.push(w);
    }
    return out;
  }, [filtered]);
  // The Activity view with steps: each past day's steps stand in the list with
  // the walks, runs and rides. A search is for activities, so it leaves them out.
  const stepItems = useMemo(() => {
    if (!isActivity || !hasSteps) return null;
    const day = selectedDate ? localDay(selectedDate) : null;
    const steps = search.trim()
      ? new Map<string, number>()
      : day ? new Map([...stepsYear].filter(([d]) => d === day)) : stepsYear;
    return activityItems(filtered, steps);
  }, [isActivity, hasSteps, stepsYear, filtered, selectedDate, search]);
  // One flat list of month titles and cards, for the FlatList below. Empty
  // while loading or when nothing matches: the header says so then.
  const rows = useMemo<HistoryRow[]>(() => {
    if (loading) return [];
    const out: HistoryRow[] = [];
    if (stepItems) {
      const months = new Map<string, typeof stepItems>();
      for (const it of stepItems) {
        const m = it.date.slice(0, 7);
        const list = months.get(m);
        if (list) list.push(it); else months.set(m, [it]);
      }
      for (const [m, items] of months) {
        const label = `${MONTH_NAMES[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}`;
        out.push({ kind: 'month', key: `m-${m}`, label, count: items.length });
        items.forEach((it, i) => {
          const last = i === items.length - 1;
          out.push(it.kind === 'steps'
            ? { kind: 'steps', key: `s-${it.date}`, date: it.date, steps: it.steps, last }
            : { kind: 'card', key: it.workout.id, workout: it.workout, last });
        });
      }
      return out;
    }
    for (const g of grouped) {
      out.push({ kind: 'month', key: `m-${g.key}`, label: g.label, count: g.items.length });
      g.items.forEach((w, i) => out.push({ kind: 'card', key: w.id, workout: w, last: i === g.items.length - 1 }));
    }
    return out;
  }, [grouped, stepItems, loading]);

  // Summary stats
  const totalVolume = useMemo(
    () => split.workouts.reduce((s, w) => s + (w.total_volume_kg || 0), 0),
    [split],
  );
  const totalWorkouts = split.workouts.length;
  const totalDistance = useMemo(
    () => split.activities.reduce((s, w) => s + (activityStats(w).distanceM ?? 0), 0),
    [split],
  );
  const switchKind = useCallback((k: 'workouts' | 'activity') => {
    if (k === kind) return;
    track('history_view_switched', { view: k, activities: split.activities.length });
    setSelectedDate(null);
    setSearch('');
    setKindTouched(true);
    setKindPick(k);
  }, [kind, split.activities.length, setKindPick]);

  // The TODAY card's "Activity today" row links here with ?view=activity. Once
  // the list has loaded the link is used up, so a later sync never switches the
  // view by itself; it shows the Activity view when there is anything in it.
  const [viewLink, setViewLink] = useState<string | undefined>(undefined); // <RouteParam> below
  useFocusEffect(useCallback(() => {
    if (!viewLink || loading) return;
    router.setParams({ view: undefined } as any);
    setViewLink(undefined);
    if (viewLink === 'activity' && hasActivities) switchKind('activity');
  }, [viewLink, loading, hasActivities, switchKind, router]));

  const listRef = useRef<FlatList<HistoryRow>>(null);
  const goEdit = useCallback((id: string) => { track('history_workout_edit_opened'); router.push(`/workout/edit/${id}`); }, [router]);
  const goShare = useCallback((w: WorkoutRaw) => { track('workout_share_opened', { source: 'history' }); setShareWorkout(w); }, []);
  // The newest delete handler, so the row drawer below can stay the same function.
  const deleteRef = useRef(handleDelete);
  deleteRef.current = handleDelete;
  const renderRow = useCallback(({ item }: { item: HistoryRow }) => {
    if (item.kind === 'month') {
      return (
        <View style={{ backgroundColor: C.background }}>
          <MonthGroupHeader label={item.label} count={item.count} />
        </View>
      );
    }
    if (item.kind === 'steps') {
      return (
        <View style={[styles.cardRow, styles.stepsRowWrap, { backgroundColor: C.background }, item.last && styles.cardRowLast]}>
          <StepsRowCard date={item.date} steps={item.steps} />
        </View>
      );
    }
    const w = item.workout;
    return (
      <View style={[styles.cardRow, { backgroundColor: C.background }, item.last && styles.cardRowLast]}>
        <SessionCard
          workout={w}
          activity={isActivity}
          gender={profileGender}
          openRowRef={openRowRef}
          onDelete={() => deleteRef.current(w.id)}
          onEdit={() => goEdit(w.id)}
          onShare={() => goShare(w)}
        />
      </View>
    );
  }, [C.background, profileGender, goEdit, goShare, isActivity]);

  // Everything above the cards: kept as one element, so the search box keeps
  // its focus and text across renders.
  const listHeader = (
    <>
        <RefreshOrb refreshing={refreshing} />
        {/* Calendar */}
        {/* Workouts or Activity: walks, runs and rides apart from training. */}
        {!loading && hasActivities && (
          <View style={[styles.kindPick, { backgroundColor: C.washFill }]}>
            {(['workouts', 'activity'] as const).map((k) => (
              <TouchableOpacity
                key={k}
                onPress={() => switchKind(k)}
                style={[styles.kindPickPill, kind === k && { backgroundColor: C.primary }]}
                accessibilityRole="tab"
                accessibilityState={{ selected: kind === k }}
                accessibilityLabel={k === 'workouts' ? tr('Workouts') : tr('Activity: walks, runs and rides')}
              >
                <Icon name={k === 'workouts' ? 'dumbbell' : 'footprints'} size={13} color={kind === k ? C.primaryFg : C.textSecondary} />
                <Text style={[styles.kindPickText, { color: kind === k ? C.primaryFg : C.textSecondary }]}>
                  {k === 'workouts' ? tr('Workouts') : tr('Activity')}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        )}
        {!loading && (
          <View style={styles.calWrap}>
            {/* The person picks how to see their training days; the pick is kept. */}
            <View style={[styles.viewPick, { backgroundColor: C.washFill }]}>
              {(['grid', 'calendar'] as const).map((v) => (
                <TouchableOpacity
                  key={v}
                  onPress={() => setCalView(v)}
                  style={[styles.viewPickPill, calView === v && { backgroundColor: C.primary }]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: calView === v }}
                  accessibilityLabel={v === 'grid' ? tr('Year grid') : tr('Month calendar')}
                >
                  <Icon name={v === 'grid' ? 'grid' : 'calendar'} size={12} color={calView === v ? C.primaryFg : C.textSecondary} />
                  <Text style={[styles.viewPickText, { color: calView === v ? C.primaryFg : C.textSecondary }]}>
                    {v === 'grid' ? tr('Grid') : tr('Calendar')}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            {calView === 'grid' ? (
              <ActivityGrid
                day={day}
                workouts={shown}
                noun={isActivity ? ACTIVITY_NOUN : WORKOUT_NOUN}
                steps={isActivity && hasSteps ? stepsYear : undefined}
                selectedDate={selectedDate}
                onSelectDate={setSelectedDate}
              />
            ) : (
              <MonthCalendar
                year={calYear}
                month={calMonth}
                workouts={shown}
                noun={isActivity ? ACTIVITY_NOUN : WORKOUT_NOUN}
                steps={isActivity && hasSteps ? stepsYear : undefined}
                selectedDate={selectedDate}
                onSelectDate={setSelectedDate}
                onPrev={handlePrevMonth}
                onNext={handleNextMonth}
                onToday={handleToday}
              />
            )}
          </View>
        )}

        {/* The week and the steps sit under the grid: the grid is the screen's main picture. */}
        {!loading && isActivity ? <ActivityWeekCard activities={split.activities} clerkId={user?.id ?? null} /> : null}
        <PageSheet style={{ marginTop: Spacing.lg, paddingBottom: 0 }}>
        {/* Active date filter indicator */}
        {selectedDate && (
          <View style={styles.dateFilterWrap}>
            <View style={[styles.dateFilterBar, { backgroundColor: C.primaryMuted }]}>
              <Text style={[styles.dateFilterText, { color: C.accentText }]}>
                {tr('Showing: {x}, {x2} {getDate}, {getFullYear}', { x: DAY_NAMES[selectedDate.getDay()], x2: MONTH_FULL[selectedDate.getMonth()], getDate: selectedDate.getDate(), getFullYear: selectedDate.getFullYear() })}
              </Text>
              <TouchableOpacity
                onPress={() => setSelectedDate(null)}
                style={[styles.dateFilterClose, { backgroundColor: C.accentText }]}
                hitSlop={{ top: 14, bottom: 14, left: 14, right: 14 }}
                accessibilityRole="button"
                accessibilityLabel={tr('Clear date filter')}
              >
                <Icon name="x" size={10} color={C.primaryFg} />
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* Search */}
        {shown.length > 0 && (
          <View
            style={styles.searchWrap}
            onLayout={(e) => { searchBarY.current = e.nativeEvent.layout.y; }}
          >
            <View style={[styles.searchBar, { backgroundColor: C.card, borderColor: C.borderLight }]}>
              <Icon name="search" size={14} color={C.textMuted} />
              <TextInput
                value={search}
                onChangeText={setSearch}
                placeholder={isActivity ? tr('Search activities...') : tr('Search workouts...')}
                placeholderTextColor={C.textMuted}
                style={[styles.searchInput, { color: C.foreground }]}
                returnKeyType="search"
                onFocus={() => {
                  listRef.current?.scrollToOffset({ offset: Math.max(0, searchBarY.current - 8), animated: true });
                }}
              />
              {search.length > 0 && (
                <TouchableOpacity onPress={() => setSearch('')} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                  <Icon name="x" size={13} color={C.textMuted} />
                </TouchableOpacity>
              )}
            </View>
          </View>
        )}

        {/* Content */}
        {loading ? (
          <SkeletonCards />
        ) : shown.length === 0 && !stepItems ? (
          <View style={styles.emptyWrap}>
            <View style={[styles.emptyIcon, { backgroundColor: C.card }]}>
              <Icon name="clock" size={24} color={C.textDim} />
            </View>
            <Text style={[styles.emptyTitle, { color: C.textMuted }]}>
              {isActivity ? tr('No walks, runs or rides yet') : tr('No workouts logged yet')}
            </Text>
            <Text style={[styles.emptySub, { color: C.textDim }]}>
              {isActivity
                ? (Platform.OS === 'ios' ? tr('Walks, runs and rides your phone or watch saves in Apple Health show up here.') : tr('Walks, runs and rides your phone or watch saves in Health Connect show up here.'))
                : tr("Get your first session in and it'll show up here.")}
            </Text>
          </View>
        ) : (stepItems ?? filtered).length === 0 ? (
          <View style={styles.emptyWrap}>
            <Text style={[styles.emptyTitle, { color: C.textMuted }]}>
              {selectedDate
                ? tr('No {x} on {x2} {getDate}, {getFullYear}', { x: stepItems ? tr('activities or steps') : isActivity ? tr('activities') : tr('workouts'), x2: MONTH_FULL[selectedDate.getMonth()], getDate: selectedDate.getDate(), getFullYear: selectedDate.getFullYear() })
                : tr('No results for "{search}"', { search })}
            </Text>
            {selectedDate && (
              <TouchableOpacity onPress={() => setSelectedDate(null)}>
                <Text style={[styles.clearFilterText, { color: C.accentText }]}>{tr('Clear filter')}</Text>
              </TouchableOpacity>
            )}
          </View>
        ) : null}
        </PageSheet>
    </>
  );


  return (
    <>
    <RouteParam name="view" onValue={setViewLink} />
    <SafeAreaView style={[styles.safe, { backgroundColor: C.background, paddingTop: safeTop }]} edges={[]}>
      <HeroWash />
      {/* Header */}
      <View style={styles.header}>
        <Text style={[styles.screenTitle, { color: C.foreground }]}>{tr('History')}</Text>
        {/* Hidden while loading: "0 workouts" is not true then. It keeps its space. */}
        <View style={[styles.headerStats, loading && { opacity: 0 }]}>
          {isActivity ? (
            <>
              <Text style={[styles.headerStat, { color: C.textMuted }]}>
                {hasSteps && split.activities.length === 0
                  ? (stepsYear.size === 1 ? tr('{n} day with steps', { n: stepsYear.size }) : tr('{n} days with steps', { n: stepsYear.size }))
                  : `${split.activities.length} ${split.activities.length === 1 ? tr('activity') : tr('activities')}`}
              </Text>
              <Text style={[styles.headerStat, { color: C.textMuted }]}>
                {totalDistance > 0 ? tr('{totalDistance} total', { totalDistance: formatDistance(totalDistance, units.distance) }) : ' '}
              </Text>
            </>
          ) : (
            <>
              <Text style={[styles.headerStat, { color: C.textMuted }]}>
                {tr('{totalWorkouts} workouts', { totalWorkouts })}
              </Text>
              <Text style={[styles.headerStat, { color: C.textMuted }]}>
                {tr('{totalVolume} {lift} total volume', { totalVolume: abbreviateNumber(weightIn(totalVolume, units.lift)), lift: units.lift })}
              </Text>
            </>
          )}
        </View>
      </View>

      <FlatList
        ref={listRef}
        data={rows}
        keyExtractor={rowKey}
        renderItem={renderRow}
        ListHeaderComponent={listHeader}
        ListFooterComponent={<View style={{ height: 100, backgroundColor: C.background }} />}
        // The sheet reaches the screen foot also when the list is short.
        ListFooterComponentStyle={{ flexGrow: 1, backgroundColor: C.background }}
        contentContainerStyle={{ flexGrow: 1 }}
        // Only the cards near the screen exist. The tab stays mounted when
        // hidden, and every redraw anywhere in the app lays out each mounted
        // card again: 42 cards there made every tab switch slower.
        initialNumToRender={6}
        maxToRenderPerBatch={4}
        windowSize={5}
        updateCellsBatchingPeriod={80}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        refreshControl={
          <OrbRefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
          />
        }
      />
    </SafeAreaView>

    <ThemedAlert
      visible={!!deleteId}
      icon="trash-2"
      iconColor={Colors.danger}
      title={tr('Delete Workout')}
      message={tr('Are you sure? This cannot be undone.')}
      buttons={[
        { text: tr('Cancel'), onPress: () => setDeleteId(null) },
        { text: tr('Delete'), style: 'destructive', onPress: confirmDelete },
      ]}
      onClose={() => setDeleteId(null)}
    />

    {shareWorkout && (
      <ShareSheet
        source="history"
        visible={!!shareWorkout}
        onClose={() => setShareWorkout(null)}
        card={(() => {
          const w = shareWorkout;
          const counts: Record<string, number> = {};
          (w.exercises || []).forEach((ex) => {
            if (!ex.muscle_group) return;
            const completed = ex.sets?.filter(s => s.completed !== false) || [];
            counts[ex.muscle_group] = (counts[ex.muscle_group] || 0) + completed.length;
          });
          const setCount = (w.exercises || []).reduce(
            (s, ex) => s + (ex.sets?.filter(s2 => s2.completed !== false).length || 0), 0,
          );
          return (
            <RecapShareCard
              name={w.name}
              startedAt={w.started_at}
              durationSeconds={w.duration_seconds || 0}
              totalVolumeKg={w.total_volume_kg || 0}
              setCount={setCount}
              exerciseCount={(w.exercises || []).length}
              counts={counts}
              gender={profileGender}
            />
          );
        })()}
      />
    )}
    </>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },

  // Header
  header: {
    paddingHorizontal: Spacing.xl,
    paddingTop: Spacing.lg,
    paddingBottom: Spacing.md,
  },
  screenTitle: {
    fontSize: FontSize.xxl,
    fontWeight: FontWeight.regular,
  },
  headerStats: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.lg,
    marginTop: 4,
  },
  headerStat: {
    fontSize: FontSize.xs,
  },

  // Calendar
  viewPick: { flexDirection: 'row', alignSelf: 'flex-end', borderRadius: 999, padding: 3, marginBottom: Spacing.sm },
  viewPickPill: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999 },
  viewPickText: { fontSize: FontSize.xs, fontWeight: FontWeight.medium },
  calWrap: { paddingHorizontal: Spacing.xl, marginBottom: Spacing.md },
  kindPick: { flexDirection: 'row', marginHorizontal: Spacing.xl, marginBottom: Spacing.md, borderRadius: 999, padding: 3 },
  kindPickPill: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 8, borderRadius: 999 },
  kindPickText: { fontSize: FontSize.sm, fontWeight: FontWeight.semibold },
  activityIcon: { width: 44, height: 52, borderRadius: Radius.md, alignItems: 'center', justifyContent: 'center' },
  actWeek: { marginHorizontal: Spacing.xl, marginBottom: Spacing.md, gap: Spacing.md },
  actStats: { flexDirection: 'row', gap: Spacing.sm },
  actStat: { flex: 1, borderRadius: Radius.lg, paddingVertical: Spacing.md, paddingHorizontal: Spacing.sm, alignItems: 'center', gap: 2 },
  actStatValue: { fontSize: FontSize.lg, fontWeight: FontWeight.bold },
  actStatLabel: { fontSize: FontSize.xs },
  actSteps: { gap: Spacing.md },
  actStepsHead: { flexDirection: 'row', alignItems: 'flex-end' },
  actStepsBig: { fontSize: FontSize.xxl, fontWeight: FontWeight.bold, marginTop: 2 },
  actStepsAvg: { fontSize: FontSize.md, fontWeight: FontWeight.semibold, marginTop: 2 },
  actChart: { flexDirection: 'row', justifyContent: 'space-between' },
  actAvgLine: { position: 'absolute', left: 0, right: 0, borderTopWidth: 1, borderStyle: 'dashed' },
  actBarCol: { flex: 1, alignItems: 'center', gap: 6 },
  actBarTrack: { width: 14, height: STEP_BAR_H, borderRadius: 7, justifyContent: 'flex-end', overflow: 'hidden' },
  actBarDay: { fontSize: FontSize.xs, height: 12, lineHeight: 12 },
  calendarCard: {
    borderRadius: Radius.xl,
    borderWidth: 0,
    padding: Spacing.lg,
    overflow: 'hidden',
  },
  calHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: Spacing.lg,
  },
  calNavBtn: {
    width: 32,
    height: 32,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  calRightNav: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  todayBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: Radius.sm,
  },
  todayBtnText: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.medium,
  },
  calTitleWrap: { alignItems: 'center' },
  calMonthTitle: { fontSize: FontSize.sm, fontWeight: FontWeight.medium },
  calMonthSub: { fontSize: FontSize.xs, marginTop: 2 },
  gridHeader: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: Spacing.md },
  gridDayNames: { marginTop: 16, marginRight: 6, gap: GRID_GAP },
  gridDayName: { height: GRID_CELL, fontSize: 9, lineHeight: GRID_CELL },
  gridMonthRow: { flexDirection: 'row', height: 16 },
  gridMonthLabel: { fontSize: 9, width: 40 },
  gridCell: { width: GRID_CELL, height: GRID_CELL, borderRadius: 4 },
  gridLegend: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4, marginTop: Spacing.md },
  gridLegendCell: { width: 10, height: 10, borderRadius: 3 },
  calWeekRow: { flexDirection: 'row', gap: 4, marginBottom: 4 },
  calWeekCell: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 4,
  },
  calWeekLabel: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.regular,
  },
  calDayRow: { flexDirection: 'row', gap: 4, marginBottom: 4 },
  calDayCell: {
    flex: 1,
    aspectRatio: 1,
  },
  calDaySquare: {
    flex: 1,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  calDayNum: { fontSize: FontSize.xs },
  multiDot: {
    position: 'absolute',
    bottom: 2,
    right: 2,
    width: 6,
    height: 6,
    borderRadius: 3,
  },

  // Legend
  calLegend: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.lg,
    marginTop: Spacing.md,
    paddingTop: Spacing.md,
    borderTopWidth: 1,
  },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendSquare: { width: 12, height: 12, borderRadius: 4 },
  legendText: { fontSize: 9 },

  // Date filter
  dateFilterWrap: { paddingHorizontal: Spacing.xl, marginBottom: Spacing.md },
  dateFilterBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    borderRadius: Radius.md,
  },
  dateFilterText: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.regular,
  },
  dateFilterClose: {
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },

  // Search
  searchWrap: { paddingHorizontal: Spacing.xl, marginBottom: Spacing.lg },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.md,
    borderRadius: Radius.xl,
    borderWidth: 1,
  },
  searchInput: {
    flex: 1,
    fontSize: FontSize.sm,
    padding: 0,
  },

  // Skeleton
  skeletonWrap: {
    paddingHorizontal: Spacing.xl,
    gap: Spacing.md,
  },
  skeletonCard: {
    height: 96,
    borderRadius: Radius.xl,
    borderWidth: 0,
  },

  // Empty
  emptyWrap: {
    alignItems: 'center',
    paddingHorizontal: Spacing.xxl,
    paddingTop: 80,
  },
  emptyIcon: {
    width: 64,
    height: 64,
    borderRadius: Radius.xxl,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  emptyTitle: {
    fontSize: FontSize.sm,
    marginBottom: 4,
  },
  emptySub: {
    fontSize: FontSize.xs,
    textAlign: 'center',
  },
  clearFilterText: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.regular,
    marginTop: 8,
  },

  // Month group
  monthGroup: {
    marginBottom: Spacing.xxl,
  },
  groupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    paddingHorizontal: Spacing.xl,
    marginBottom: Spacing.md,
  },
  groupLabel: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.regular,
    letterSpacing: 0,
  },
  groupBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: Radius.full,
  },
  groupBadgeText: { fontSize: FontSize.xs },
  groupDivider: {
    flex: 1,
    height: 1,
  },
  groupItems: {
    paddingHorizontal: Spacing.xl,
    gap: Spacing.md,
  },
  // One card in the list: the old group's gap below it, the month's gap after the last.
  cardRow: { paddingHorizontal: Spacing.xl, paddingBottom: Spacing.md },
  stepsRowWrap: { paddingBottom: Spacing.sm },
  stepsRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, borderWidth: 1, borderRadius: Radius.lg, paddingHorizontal: Spacing.md, paddingVertical: Spacing.md },
  stepsRowDay: { flex: 1, fontSize: FontSize.sm },
  stepsRowValue: { fontSize: FontSize.sm, fontWeight: FontWeight.semibold },
  stepsRowUnit: { fontSize: FontSize.xs, fontWeight: FontWeight.regular },
  cardRowLast: { paddingBottom: Spacing.xxl },

  // Workout Card
  workoutCard: {
    borderRadius: Radius.xl,
    borderWidth: 0,
    overflow: 'hidden',
  },
  workoutCardTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    padding: Spacing.lg,
  },
  wDotWrap: {
    width: 40,
    height: 40,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    marginTop: 2,
  },
  wDot: { width: 10, height: 10, borderRadius: 5 },
  wInfo: { flex: 1, minWidth: 0 },
  wName: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.medium,
  },
  wDate: { fontSize: FontSize.xs, marginTop: 2 },
  wMeta: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.md, marginTop: 8 },
  wMetaItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  wMetaText: { fontSize: FontSize.xs },
  wActions: { alignItems: 'center', gap: 8, marginTop: 2 },
  moreBtn: { width: 28, height: 24, alignItems: 'center', justifyContent: 'center' },
  // Swipe-to-reveal action tray (Edit / Delete). Buttons float inset on the
  // card background as the header slides left.
  swipeActions: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 6,
    gap: 6,
  },
  // Compact round icon buttons that echo the app's round-icon language and keep
  // the reveal tight (~86px). Icon-only — the swipe and the kebab both make the
  // intent obvious, and a11y labels carry it for screen readers.
  swipeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },

  // Expanded exercise details
  wExpandedSection: {
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.lg,
    borderTopWidth: 1,
    gap: Spacing.md,
  },
  exerciseRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  // "SUPERSET" caption above the first member of a superset run in the expanded card.
  supersetLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  supersetLabelText: {
    fontSize: 9,
    fontWeight: FontWeight.medium,
    letterSpacing: 0,
  },
  exerciseInfo: {
    flex: 1,
  },
  exerciseName: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.regular,
    marginBottom: 4,
  },
  setPills: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  exerciseNoSets: {
    fontSize: FontSize.xs,
    fontStyle: 'italic',
    marginBottom: 2,
  },
  // Per-exercise session note. Icon is top-aligned rather than centered so it
  // stays beside the first line when the note wraps to several.
  exerciseNoteRow: {
    flexDirection: 'row',
    gap: 5,
    marginTop: 6,
    paddingRight: 4,
  },
  exerciseNoteIcon: {
    marginTop: 2,
  },
  exerciseNoteText: {
    flex: 1,
    fontSize: FontSize.xs,
    lineHeight: 16,
  },
  setPill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: Radius.full,
  },
  setPillText: {
    fontSize: FontSize.xs,
  },
  exerciseBest: {
    alignItems: 'flex-end',
    marginLeft: Spacing.md,
    flexShrink: 0,
  },
  bestWeight: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.medium,
  },
  bestLabel: {
    fontSize: FontSize.xs,
  },
  noExercises: {
    fontSize: FontSize.sm,
    lineHeight: 18,
  },
  warmupRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: Spacing.md },
  notesSection: {
    paddingTop: Spacing.sm,
    borderTopWidth: 1,
  },
  notesLabel: {
    fontSize: FontSize.xs,
    marginBottom: 2,
  },
  notesText: {
    fontSize: FontSize.xs,
    fontStyle: 'italic',
  },
  shareRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: Spacing.sm,
    marginTop: Spacing.sm,
  },
  shareText: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.medium,
  },
});

// Memoised: the router redraws every tab screen on each switch (its route
// wrapper re-renders when the focused path changes). The screen takes no
// props that change, so that redraw is skipped; its own state still redraws it.
export default memo(HistoryScreen);
