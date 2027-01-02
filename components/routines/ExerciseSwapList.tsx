/**
 * The swap list for one exercise, shown inside the session preview sheet in
 * place of the exercise list (a sub-screen with a back arrow, so no second
 * sheet sits on the first).
 *
 * Ranked by lib/exerciseSwaps: the exact muscle the plan chose first. Each
 * tier shows its best few rows; "Show more" opens the rest of that tier.
 *
 * Lifts the plan or the injury note says no to (lib/ruledOut) are not in the
 * tiers. They wait closed at the end, each with the words that rule it out: the
 * person can still pick one, but the app never puts one forward.
 *
 * Every row starts with its form clip, and the header shows the clip of the
 * exercise being swapped out, so a person who does not know the names can pick
 * by what the movement looks like. A tap on a clip opens it large and picks
 * nothing; a tap on the rest of the row picks.
 */
import { useMemo, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Icon } from '@/components/ui/Icon';
import { Spacing, Radius, FontSize, FontWeight } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { ClipRow, ClipScrollView } from '@/components/exercises/ClipScroll';
import { ExerciseClipThumb, FormLinkMark } from '@/components/exercises/ExerciseClip';
import type { Kit } from '@/lib/exerciseKit';
import { breaks, type Rule } from '@/lib/ruledOut';
import { rankSwaps, type SwapExercise, type SwapOption, type SwapTier } from '@/lib/exerciseSwaps';
import type { SwapCatalogRow } from '@/hooks/useSwapCatalog';
import { COMMON_EXERCISE_NAMES } from '@/lib/exercises';
import { tr } from '@/lib/i18n';

/** The tiers, and the group at the end for what is ruled out. */
type Group = SwapTier | 'avoid';

const TIER_LABEL: Record<Group, string> = {
  exact: tr('Best match'),
  muscle: tr('Same muscle'),
  movement: tr('Similar move'),
  group: tr('Same area'),
  avoid: tr('Left out of your plan'),
};

/** How many rows a tier shows before "Show more". */
const TIER_PREVIEW = 5;

const PATTERN_LABEL: Record<string, string> = {
  horizontal_press: tr('press||move'), vertical_press: tr('overhead press'), dip: tr('dip||move'), fly: tr('fly||move'),
  vertical_pull: tr('pulldown||move'), horizontal_pull: tr('row||move'), pullover: tr('pullover||move'), shrug: tr('shrug||move'),
  upright_row: tr('upright row'), reverse_fly: tr('reverse fly'), raise: tr('raise||move'), curl: tr('curl||move'),
  elbow_extension: tr('extension||move'), wrist: tr('wrist work'), hold: tr('hold||move'), carry: tr('carry||move'),
  squat: tr('squat||move'), lunge: tr('lunge||move'), hinge: tr('hinge||move'), hip_thrust: tr('hip thrust'),
  back_extension: tr('back extension'), leg_extension: tr('leg extension'), leg_curl: tr('leg curl'),
  hip_abduction: tr('abduction||move'), hip_adduction: tr('adduction||move'), hip_kickback: tr('kickback||move'),
  calf_raise: tr('calf raise'), crunch: tr('crunch||move'), leg_raise: tr('leg raise'), rotation: tr('rotation||move'),
  plank: tr('plank||move'), rollout: tr('rollout||move'), neck: tr('neck work'), olympic: tr('olympic lift'),
  jump: tr('jump||move'), throw: tr('throw||move'), cardio: tr('cardio||move'), mobility: tr('mobility||move'),
};

/** "Upper Chest · press": what the exercise is picked for. */
function describe(e: SwapExercise): string {
  const muscle = (e.target_muscle || e.muscle_group || '').trim();
  const move = PATTERN_LABEL[(e.swap_pattern ?? '').trim()] ?? '';
  return [muscle, move].filter(Boolean).join(' · ');
}

/** The tile for one exercise: its clip, or a mark that opens the form links. */
function SwapTile({ exercise, live }: { exercise: SwapExercise; live: boolean }) {
  const { C } = useTheme();
  return (
    <ExerciseClipThumb
      exercise={exercise}
      subject={{ muscleGroup: exercise.muscle_group, from: 'swap' }}
      size={44}
      live={live}
      fallback={
        <View style={[s.noClip, { backgroundColor: C.muted }]}>
          <Icon name="dumbbell" size={16} color={C.textMuted} />
          <FormLinkMark />
        </View>
      }
    />
  );
}

interface Props {
  /** The exercise in the slot now, with its tags where known. */
  from: SwapExercise;
  /** The slot's planned exercise, when another one is in it now: offered at the top to go back. */
  original?: SwapExercise | null;
  exercises: SwapCatalogRow[];
  doneIds: ReadonlySet<string>;
  /** The session's other exercises: never offered twice. */
  excludeIds: ReadonlySet<string>;
  /** What the person can train with (useSwapCatalog). Null = not known, all is offered. */
  kit: Kit;
  /** What the plan or the injury note says no to (useSwapCatalog). */
  ruledOut: readonly Rule[];
  onPick: (row: SwapCatalogRow, tier: SwapTier) => void;
  onRestore?: () => void;
  onBack: () => void;
  /** How long the swap lasts, under the title. Today: this session only. */
  scopeNote?: string;
  /** The back arrow's spoken name. */
  backLabel?: string;
  /** What to say when nothing is close. */
  emptyNote?: string;
}

export function ExerciseSwapList({
  from, original, exercises, doneIds, excludeIds, kit, ruledOut, onPick, onRestore, onBack,
  scopeNote = tr('For this session only.'), backLabel = tr('Back to the session'),
  emptyNote = tr('No close match for this one. Keep it, or change the routine in the Routines tab.'),
}: Props) {
  const { C } = useTheme();
  const [open, setOpen] = useState<Partial<Record<Group, boolean>>>({});

  const tiers = useMemo(() => {
    const ranked = rankSwaps({ from, exercises, doneIds, excludeIds, kit, commonNames: COMMON_EXERCISE_NAMES, avoid: (e) => breaks(e, ruledOut) });
    const by = new Map<Group, SwapOption<SwapCatalogRow>[]>();
    for (const o of ranked) {
      if (original && o.exercise.id === original.id) continue; // offered as "Back to" above
      const group: Group = o.avoid ? 'avoid' : o.tier;
      (by.get(group) ?? by.set(group, []).get(group)!).push(o);
    }
    return (['exact', 'muscle', 'movement', 'group', 'avoid'] as Group[])
      .map((tier) => ({ tier, options: by.get(tier) ?? [] }))
      .filter((t) => t.options.length > 0);
  }, [from, original, exercises, doneIds, excludeIds, kit, ruledOut]);

  const label = describe(from);

  return (
    <View style={{ flex: 1 }}>
      <View style={s.header}>
        <TouchableOpacity onPress={onBack} style={[s.backBtn, { backgroundColor: C.closeBtn }]} hitSlop={8} accessibilityLabel={backLabel}>
          <Icon name="chevron-left" size={16} color={C.foreground} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={[s.title, { color: C.foreground }]}>{tr('Swap {name}', { name: from.name })}</Text>
          <Text style={[s.subtitle, { color: C.mutedFg }]} numberOfLines={1}>
            {label ? `${label}. ${scopeNote}` : scopeNote}
          </Text>
        </View>
        <SwapTile exercise={from} live />
      </View>

      <ClipScrollView
        style={{ flexShrink: 1, flexGrow: 1 }}
        contentContainerStyle={{ paddingHorizontal: Spacing.xl, paddingBottom: Spacing.md }}
        showsVerticalScrollIndicator
      >
        {original && onRestore ? (
          <TouchableOpacity
            onPress={onRestore}
            style={[s.restoreRow, { borderColor: C.border, backgroundColor: C.muted }]}
            activeOpacity={0.8}
          >
            <Icon name="rotate-ccw" size={13} color={C.accentText} />
            <Text style={[s.restoreText, { color: C.foreground }]}>
              {tr('Back to {name}', { name: original.name })}
            </Text>
          </TouchableOpacity>
        ) : null}

        {tiers.length === 0 ? (
          <Text style={[s.empty, { color: C.mutedFg }]}>
            {emptyNote}
          </Text>
        ) : null}

        {tiers.map(({ tier, options }) => {
          const shown = open[tier] ? options : options.slice(0, tier === 'avoid' ? 0 : TIER_PREVIEW);
          const more = options.length - shown.length;
          return (
            <View key={tier} style={s.tier}>
              <Text style={[s.tierLabel, { color: C.textMuted }]}>{TIER_LABEL[tier].toUpperCase()}</Text>
              {shown.map((o) => (
                <ClipRow key={o.exercise.id} style={[s.row, { borderBottomColor: C.borderSubtle }]}>
                  {(live) => (
                <>
                <SwapTile exercise={o.exercise} live={live} />
                <TouchableOpacity
                  onPress={() => onPick(o.exercise, o.tier)}
                  style={s.rowPick}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel={(o.done ? tr('Swap to {name}, done before', { name: o.exercise.name }) : tr('Swap to {name}', { name: o.exercise.name }))}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={[s.rowName, { color: C.foreground }]}>{o.exercise.name}</Text>
                    <Text style={[s.rowMeta, { color: C.textMuted }]} numberOfLines={o.avoid ? 2 : 1}>
                      {o.avoid ? tr('Your plan or notes: no {what}', { what: o.avoid }) : [describe(o.exercise), o.exercise.category && o.exercise.category !== 'Other' && o.exercise.category !== 'Custom' ? o.exercise.category : '']
                        .filter(Boolean).join(' · ')}
                    </Text>
                  </View>
                  {o.done ? (
                    <View style={[s.doneChip, { backgroundColor: C.primaryMuted }]}>
                      <Text style={[s.doneChipText, { color: C.accentText }]}>{tr('Done before')}</Text>
                    </View>
                  ) : null}
                  <Icon name="shuffle" size={13} color={C.textMuted} />
                </TouchableOpacity>
                </>
                  )}
                </ClipRow>
              ))}
              {more > 0 ? (
                <TouchableOpacity onPress={() => setOpen((p) => ({ ...p, [tier]: true }))} style={s.moreBtn} hitSlop={6}>
                  <Text style={[s.moreText, { color: C.accentText }]}>{tier === 'avoid' ? tr('Show {n}', { n: more }) : tr('Show {more} more', { more })}</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          );
        })}
      </ClipScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: Spacing.xl,
    paddingTop: Spacing.md,
    paddingBottom: Spacing.md,
  },
  backBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: FontSize.lg,
    fontWeight: FontWeight.bold,
    letterSpacing: -0.3,
  },
  subtitle: {
    fontSize: FontSize.xs,
    marginTop: 2,
  },
  restoreRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: Spacing.md,
    paddingVertical: 12,
    borderRadius: Radius.lg,
    borderWidth: 1,
    marginBottom: Spacing.sm,
  },
  restoreText: {
    flex: 1,
    fontSize: FontSize.sm,
    fontWeight: FontWeight.semibold,
  },
  empty: {
    fontSize: FontSize.sm,
    lineHeight: 19,
    paddingVertical: Spacing.lg,
  },
  tier: {
    marginTop: Spacing.sm,
  },
  tierLabel: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.semibold,
    letterSpacing: 0.6,
    marginBottom: 2,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderBottomWidth: 1,
  },
  // The whole row but the clip picks: it keeps the row's full height to tap.
  rowPick: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 64,
    paddingVertical: 10,
  },
  noClip: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowName: {
    fontSize: FontSize.base,
    fontWeight: FontWeight.semibold,
  },
  rowMeta: {
    fontSize: FontSize.xs,
    marginTop: 2,
  },
  doneChip: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: Radius.full,
  },
  doneChipText: {
    fontSize: 10,
    fontWeight: FontWeight.semibold,
  },
  moreBtn: {
    paddingVertical: 10,
  },
  moreText: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.semibold,
  },
});
