/**
 * DayPickerSheet — a compact month calendar for jumping the diet diary to any
 * past day, or ahead to plan one (MyFitnessPal's date picker). Portal sheet like
 * the other diet sheets (flush on Android edge-to-edge). Days past latestLogDay()
 * are disabled. No external calendar lib; the grid is a plain 7-column layout.
 */
import { useEffect, useState } from 'react';
import { View, Text, Pressable, TouchableOpacity, StyleSheet, BackHandler } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '@/components/ui/Icon';
import { Colors, Spacing, Radius, FontSize, FontWeight, LetterSpacing } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { Portal } from '@/components/ui/Portal';
import { haptics } from '@/lib/haptics';
import { ymd } from '@/lib/dietData';
import { latestLogDay } from '@/lib/logDay';
import { SheetHandle } from '@/components/ui/SheetHandle';
import { SheetSlide } from '@/components/ui/SheetSlide';
import { tr } from '@/lib/i18n';

interface Props {
  open: boolean;
  date: Date;              // currently-viewed day (selected + initial month)
  onClose: () => void;
  onPick: (date: Date) => void;
  /** The last day that can be picked. Without it, the last day food can be logged on. */
  latest?: Date;
}

const MONTHS = [tr('January'), tr('February'), tr('March'), tr('April'), tr('May'), tr('June'), tr('July'), tr('August'), tr('September'), tr('October'), tr('November'), tr('December')];
const WEEK = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

export function DayPickerSheet({ open, date, onClose, onPick, latest: lastDay }: Props) {
  const { C } = useTheme();
  const insets = useSafeAreaInsets();
  // First-of-month cursor for the displayed grid.
  const [cursor, setCursor] = useState(() => new Date(date.getFullYear(), date.getMonth(), 1));

  useEffect(() => {
    if (open) setCursor(new Date(date.getFullYear(), date.getMonth(), 1));
  }, [open, date]);

  useEffect(() => {
    if (!open) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { onClose(); return true; });
    return () => sub.remove();
  }, [open, onClose]);

  if (!open) return <Portal>{null}</Portal>;

  const todayIso = ymd(new Date());
  const latest = lastDay ?? latestLogDay();
  const latestIso = ymd(latest);
  const selIso = ymd(date);
  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const firstWeekday = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  // Leading blanks + each day cell.
  const cells: (number | null)[] = [];
  for (let i = 0; i < firstWeekday; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);
  while (cells.length % 7) cells.push(null);
  // One row a week. In one wrapping row, seven cells of 100/7 % can round to a
  // little over the width: the seventh then drops and every date is under the wrong weekday.
  const weeks = Array.from({ length: cells.length / 7 }, (_, w) => cells.slice(w * 7, w * 7 + 7));

  // Don't page past the month of the last day a log can land on.
  const canGoNext = year < latest.getFullYear() || (year === latest.getFullYear() && month < latest.getMonth());
  const stepMonth = (dir: -1 | 1) => { haptics.tick(); setCursor(new Date(year, month + dir, 1)); };

  return (
    <Portal>
      <Pressable style={[s.backdrop, { backgroundColor: C.overlay }]} onPress={onClose}>
        <SheetSlide outMs={180}>
          <View
            style={[s.sheet, { backgroundColor: C.elevated, paddingBottom: insets.bottom + Spacing.lg }]}
          >
            <Pressable>
              <SheetHandle style={[s.handle, { backgroundColor: C.handle }]} onClose={onClose} />

              {/* Month header */}
              <View style={s.head}>
                <TouchableOpacity onPress={() => stepMonth(-1)} hitSlop={10} style={[s.navBtn, { backgroundColor: C.muted }]}>
                  <Icon name="chevron-left" size={18} color={C.foreground} />
                </TouchableOpacity>
                <Text style={[s.month, { color: C.foreground }]}>{MONTHS[month]} {year}</Text>
                <TouchableOpacity onPress={() => canGoNext && stepMonth(1)} disabled={!canGoNext} hitSlop={10} style={[s.navBtn, { backgroundColor: C.muted, opacity: canGoNext ? 1 : 0.35 }]}>
                  <Icon name="chevron-right" size={18} color={C.foreground} />
                </TouchableOpacity>
              </View>

              {/* Weekday row */}
              <View style={s.weekRow}>
                {WEEK.map((w, i) => <Text key={i} style={[s.weekTxt, { color: C.textDim }]}>{w}</Text>)}
              </View>

              {/* Day grid */}
              {weeks.map((week, w) => (
              <View key={w} style={s.grid}>
                {week.map((d, i) => {
                  if (d == null) return <View key={i} style={s.cell} />;
                  const cellDate = new Date(year, month, d);
                  const iso = ymd(cellDate);
                  const pastLatest = iso > latestIso;
                  const isSel = iso === selIso;
                  const isToday = iso === todayIso;
                  return (
                    <Pressable
                      key={i}
                      disabled={pastLatest}
                      onPress={() => { haptics.selection(); onPick(cellDate); onClose(); }}
                      style={s.cell}
                    >
                      <View style={[s.dayInner, isSel && { backgroundColor: C.primary }]}>
                        <Text style={[
                          s.dayTxt,
                          { color: pastLatest ? C.textDim : isSel ? C.primaryFg : C.foreground },
                          isToday && !isSel && { color: C.accentText, fontWeight: FontWeight.bold },
                        ]}>{d}</Text>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
              ))}

              <Pressable onPress={() => { haptics.selection(); onPick(new Date()); onClose(); }} style={s.todayBtn}>
                <Text style={[s.todayTxt, { color: C.accentText }]}>{tr('Jump to today')}</Text>
              </Pressable>
            </Pressable>
          </View>
        </SheetSlide>
      </Pressable>
    </Portal>
  );
}

const s = StyleSheet.create({
  backdrop: { ...StyleSheet.absoluteFillObject, justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: Radius.xxl, borderTopRightRadius: Radius.xxl, paddingHorizontal: Spacing.xl, paddingTop: Spacing.sm },
  handle: { width: 40, height: 4, borderRadius: 2, alignSelf: 'center', marginBottom: Spacing.md },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: Spacing.md },
  navBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  month: { fontSize: FontSize.lg, fontWeight: FontWeight.bold, letterSpacing: LetterSpacing.snug },
  weekRow: { flexDirection: 'row', marginBottom: Spacing.xs },
  weekTxt: { flex: 1, textAlign: 'center', fontSize: 11, fontWeight: FontWeight.semibold },
  grid: { flexDirection: 'row' },
  cell: { flex: 1, aspectRatio: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 2 },
  dayInner: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  dayTxt: { fontSize: FontSize.base, fontVariant: ['tabular-nums'] },
  todayBtn: { alignSelf: 'center', marginTop: Spacing.md, paddingVertical: Spacing.sm, paddingHorizontal: Spacing.lg },
  todayTxt: { fontSize: FontSize.base, fontWeight: FontWeight.semibold },
});
