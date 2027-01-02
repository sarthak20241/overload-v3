/**
 * MealSuggestions: the user's usual foods for one meal, drawn as ghost rows
 * inside that meal's section, right where they would land.
 *
 * A ghost row is an empty slot: a grey dashed outline, muted name, and a small
 * soft-lime + as its one spot of color. It reads as "not in your day yet"
 * without a lime edge, which the food box owns. It sits in the
 * meal it belongs to, so there is no separate list to scan and no question of
 * where a tap will log. Three show at first; the rest are one tap behind
 * "N more", so a long habit list never pushes the diary down the screen.
 *
 *   tap the row      logs it now: the whole row is the target, not a corner
 *   pencil           opens it in the review card, to change the portion first
 *   Add all          logs every usual (had more than half the time) at once
 *
 * Adding answers at once: the row leaves (fade, the list closes up) and the
 * logged line fades in above it. The write runs behind it (lib/foodOutbox).
 */
import { useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { Icon } from '@/components/ui/Icon';
import Animated, { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated';
import { Spacing, Radius, FontSize, FontWeight } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { useUnits } from '@/hooks/useBasicInfo';
import { formatServing } from '@/lib/foods';
import { DronaMark } from '@/components/coach/DronaMark';
import type { FoodSuggestion } from '@/lib/foodPatterns';
import { lc, tr } from '@/lib/i18n';

const FIRST_SHOWN = 3;
const WEEKDAYS = [tr('Sundays'), tr('Mondays'), tr('Tuesdays'), tr('Wednesdays'), tr('Thursdays'), tr('Fridays'), tr('Saturdays')];

interface Props {
  items: FoodSuggestion[];
  /** The meal already has food: only the missing usuals are here. */
  mealLogged: boolean;
  mealLabel: string;
  /** Weekday of the day on screen, for "Usual on Sundays". */
  weekday: number;
  /** The day before, as said mid-sentence: "yesterday" or "Monday". */
  fromWord: string;
  onAdd: (items: FoodSuggestion[], all: boolean) => void;
  onEdit: (item: FoodSuggestion) => void;
}

export function MealSuggestions({ items, mealLogged, mealLabel, weekday, fromWord, onAdd, onEdit }: Props) {
  const { C } = useTheme();
  const [expanded, setExpanded] = useState(false);
  if (items.length === 0) return null;

  const shown = expanded ? items : items.slice(0, FIRST_SHOWN);
  const hidden = items.length - shown.length;
  const usual = items.filter((s) => s.usual);
  const usualKcal = Math.round(usual.reduce((t, s) => t + s.kcal, 0));
  // No habit yet: the rows are the day before's meal, and the title says so.
  const fromPrev = items.every((s) => s.reason === 'previous_day');
  const title = fromPrev
    ? tr('From {fromWord}', { fromWord })
    : mealLogged ? tr('You usually have this too') : tr('Your usual {mealLabel}', { mealLabel: lc(mealLabel) });

  return (
    <Animated.View entering={FadeIn.duration(220)} exiting={FadeOut.duration(150)} layout={LinearTransition.duration(220)} style={s.wrap}>
      <View style={s.head}>
        <DronaMark size={9} state="static" />
        <Text style={[s.headTxt, { color: C.textMuted }]} numberOfLines={1}>{title}</Text>
        <View style={{ flex: 1 }} />
        {usual.length > 1 && (
          <Pressable
            onPress={() => onAdd(usual, true)}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={fromPrev
              ? tr('Add all {n} foods from {fromWord}, {usualKcal} calories', { n: usual.length, fromWord, usualKcal })
              : tr('Add all {n} usual foods, {usualKcal} calories', { n: usual.length, usualKcal })}
          >
            <Text style={[s.addAll, { color: C.textSecondary }]}>{tr('Add all · {usualKcal}', { usualKcal })}</Text>
          </Pressable>
        )}
      </View>

      {shown.map((it) => (
        <SuggestionRow
          key={it.key}
          item={it}
          why={it.reason === 'weekday' ? tr('Usual on {x}', { x: WEEKDAYS[weekday] }) : null}
          onAdd={() => onAdd([it], false)}
          onEdit={() => onEdit(it)}
        />
      ))}

      {items.length > FIRST_SHOWN && (
        <Pressable onPress={() => setExpanded((e) => !e)} hitSlop={8} style={s.more} accessibilityRole="button">
          <Text style={[s.moreTxt, { color: C.textMuted }]}>{expanded ? tr('Show less') : tr('{hidden} more you have here', { hidden })}</Text>
          <Icon name={expanded ? 'chevron-up' : 'chevron-down'} size={12} color={C.textMuted} />
        </Pressable>
      )}
    </Animated.View>
  );
}

function SuggestionRow({ item, why, onAdd, onEdit }: {
  item: FoodSuggestion;
  why: string | null;
  onAdd: () => void;
  onEdit: () => void;
}) {
  const { C } = useTheme();
  const { food: foodUnit } = useUnits();

  return (
    <Animated.View
      entering={FadeIn.duration(180)}
      exiting={FadeOut.duration(220)}
      layout={LinearTransition.duration(220)}
      style={s.rowWrap}
    >
      <Pressable
        onPress={onAdd}
        // A grey dashed outline: an empty slot waiting for this food. Grey, not
        // lime, so the food box keeps the loudest edge on the screen. textDim at
        // half alpha, not C.border: border is 8% black on light, and a dash
        // that thin vanishes.
        style={({ pressed }) => [
          s.row,
          {
            borderColor: `${C.textDim}80`,
            borderStyle: 'dashed',
          },
          pressed && { backgroundColor: C.muted },
        ]}
        accessibilityRole="button"
        accessibilityLabel={tr('Add {food_name}, {quantity}, {round} calories', { food_name: item.food_name, quantity: formatServing(item.quantity, item.serving_unit, foodUnit), round: Math.round(item.kcal) })}
      >
        {/* The row's one spot of color. */}
        <View style={[s.icon, { backgroundColor: C.primaryMuted, borderColor: C.primaryBorder }]}>
          <Icon name="plus" size={11} color={C.accentText} />
        </View>
        <Text style={[s.name, { color: C.textSecondary }]} numberOfLines={1}>
          {item.food_name} <Text style={[s.serving, { color: C.textMuted }]}>· {formatServing(item.quantity, item.serving_unit, foodUnit)}</Text>
        </Text>
        {why && <Text style={[s.why, { color: C.textSecondary }]} numberOfLines={1}>{why}</Text>}
        <Text style={[s.kcal, { color: C.textMuted }]}>{tr('{round} cal', { round: Math.round(item.kcal) })}</Text>
      </Pressable>
      {/* A sibling, not nested: VoiceOver can fold a nested Pressable into the
          row's button and leave it unreachable. */}
      <Pressable
        onPress={onEdit}
        hitSlop={10}
        style={s.edit}
        accessibilityRole="button"
        accessibilityLabel={tr('Change the portion of {food_name} before adding', { food_name: item.food_name })}
      >
        <Icon name="edit-2" size={13} color={C.textMuted} />
      </Pressable>
    </Animated.View>
  );
}

const s = StyleSheet.create({
  wrap: { marginTop: Spacing.sm },
  head: { flexDirection: 'row', alignItems: 'center', gap: 5, marginBottom: 2 },
  headTxt: { fontSize: FontSize.xs, flexShrink: 1 },
  addAll: { fontSize: FontSize.xs, fontWeight: FontWeight.semibold, fontVariant: ['tabular-nums'] },
  rowWrap: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xs, marginTop: 6 },
  row: {
    flex: 1, flexDirection: 'row', alignItems: 'center', gap: Spacing.sm,
    borderWidth: 1, borderRadius: Radius.md, overflow: 'hidden',
    paddingVertical: 9, paddingLeft: 10, paddingRight: Spacing.md,
  },
  icon: { width: 20, height: 20, borderRadius: 10, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  name: { flex: 1, fontSize: FontSize.sm, fontWeight: FontWeight.medium },
  serving: { fontSize: FontSize.xs, fontWeight: FontWeight.regular },
  why: { fontSize: FontSize.xs, fontWeight: FontWeight.medium, flexShrink: 0 },
  kcal: { fontSize: FontSize.xs, fontVariant: ['tabular-nums'] },
  edit: { width: 30, height: 30, alignItems: 'center', justifyContent: 'center' },
  // A full-height row, not a line of text: "Add to <meal>" sits right below
  // with its own hitSlop, and a short target here lost taps to it.
  more: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 36, marginTop: 2, marginBottom: Spacing.xs, paddingLeft: 2 },
  moreTxt: { fontSize: FontSize.xs },
});
