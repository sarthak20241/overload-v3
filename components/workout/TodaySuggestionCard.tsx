import { useState, type ReactNode } from 'react';
import { View, Text, StyleSheet, Pressable, useWindowDimensions } from 'react-native';
import { openStartSheet } from '@/lib/startSheet';
import { heroLayout, oneLineWithTick, splitTodayTitle, todayTitleSize, TITLE_LETTER_SPACING, TITLE_MAX_LINES } from '@/lib/todayTitle';
import { Icon } from '@/components/ui/Icon';
import { Spacing, Radius, FontSize, FontWeight, FontFamily, IconSize, colorWithAlpha } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { PressableScale } from '@/components/ui/PressableScale';
import { OrbStage } from '@/components/coach/OrbStage';
import { BodyHologram } from '@/components/workout/BodyHologram';
import { hologramBody, hologramGlow } from '@/lib/bodyHologram';
import { muscleSetCounts, type SummarySet } from '@/lib/workoutSummary';
import { tr } from '@/lib/i18n';

// Element 2: the coach's suggestion for today, and the dashboard's PRIMARY action
// (it leads above the coach card). A session to do (planned | new) is the
// screen's hero: big type straight on the hero surface (no box), a spinning
// body with the area the session trains lit, and one filled Start pill. The other states stay
// lean rows. The card opens the session preview, where start / edit / discuss live.
// Five states: preparing (calm, the server is making today's pick), planned |
// new (lime tint, tappable), complete (calm, tappable:
// opens DoneTodaySheet), rest (calm, tappable: previews the next session). Rest
// comes only from the phase's week pattern; a completed session is not a rest day.

export interface TodaySuggestion {
  kind: 'planned' | 'complete' | 'rest' | 'new' | 'preparing';
  routine: any | null;
  /** On a rest day, the session due after it (previewed on tap). */
  next?: any | null;
  /** The most recent workout recorded today, shown once the day is complete. */
  completedWorkout?: { name?: string | null; sets?: unknown[] | null; workout_sets?: unknown[] | null } | null;
  /** One line on WHY this session today (lib/todayReason). Absent until the
   *  user has history to reason from; the card just drops the line. */
  reason?: string | null;
  /** A short line that says why this pick: shown whole, however big the text. Others show their first sentence (two lines on a rest day) until tapped. */
  reasonWhole?: boolean;
}

/** "3 days since Push. Bench opens at 62.5 kg." -> "3 days since Push." */
const firstSentence = (text: string): string => /^.*?[.!?](?=\s|$)/.exec(text)?.[0] ?? text;

interface Props {
  suggestion: TodaySuggestion;
  onPress: () => void;
  /** `user_profiles.gender`: 'F' shows the female body in the hero. */
  gender?: string | null;
  /** Today's session came from the person's own sessions (no routines yet):
   *  a quiet line under Start offers to save that split as routines. */
  saveSplit?: { days: number; onPress: () => void } | null;
  /** One small line under the note (components/workout/TodayLine), on a session day or a rest day. */
  line?: ReactNode;
}

/** The offer to save the split from history as routines: one quiet line, like the custom start above it. */
function SaveSplitLink({ days, onPress }: { days: number; onPress: () => void }) {
  const { C } = useTheme();
  const what = days === 1 ? tr('this day as a routine') : tr('these {days} days as routines', { days });
  return (
    <Pressable
      onPress={onPress}
      hitSlop={10}
      style={({ pressed }) => [s.customLink, pressed && { opacity: 0.5 }]}
      accessibilityRole="button"
      accessibilityLabel={tr('Save {what}', { what })}
    >
      <Icon name="layers" size={13} color={C.foreground} />
      <Text style={[s.customText, { color: C.foreground, fontWeight: FontWeight.semibold, marginLeft: 4 }]}>
        {tr('Save {what}', { what })}
      </Text>
      <Icon name="chevron-right" size={14} color={colorWithAlpha(C.foreground, 0.6)} />
    </Pressable>
  );
}

/** The second choice, under today's button: one quiet line that opens the start
 *  sheet (a blank workout or any routine). It reads on from the button ("Start
 *  ... or start a custom workout"), with no play mark and no box, so Start stays
 *  the one button. It sits at the button's left edge. */
function CustomStart() {
  const { C } = useTheme();
  return (
    <Pressable
      onPress={openStartSheet}
      hitSlop={10}
      style={({ pressed }) => [s.customLink, pressed && { opacity: 0.5 }]}
      accessibilityRole="button"
      accessibilityLabel={tr('Start a custom workout')}
    >
      <Text style={[s.customText, { color: colorWithAlpha(C.foreground, 0.6) }]}>
        {tr('or start a')}{' '}<Text style={{ color: C.foreground, fontWeight: FontWeight.semibold }}>{tr('custom workout')}</Text>
        {/* Inside the text and joined to its last word, so the arrow follows the
            words when the line wraps on a narrow phone or with big text. */}
        {'\u00A0'}
        <Icon name="chevron-right" size={12} color={colorWithAlpha(C.foreground, 0.6)} style={s.customArrow} />
      </Text>
    </Pressable>
  );
}

export function TodaySuggestionCard({ suggestion, onPress, gender, saveSplit, line }: Props) {
  const { C } = useTheme();
  // A tap on the coaching line opens it in full; a second tap folds it back.
  // The tap stays on the line, so it does not also open the session.
  const [reasonOpen, setReasonOpen] = useState(false);
  const { kind, routine, reason, reasonWhole, completedWorkout, next } = suggestion;
  // Sizes come from the real screen: on a narrow phone the body gives the text
  // some room back, and the name is drawn as big as its longest word allows.
  const { width, fontScale } = useWindowDimensions();
  const { artWidth, artHeight, column } = heroLayout(width, HERO_SIDE, HERO_GAP);
  const art = { width: artWidth, height: artHeight };

  if (kind === 'preparing') {
    // The day's pick is being made on the server (it was not ready yet, or the
    // plan just changed). The same hero shape as every other state, so the top
    // of the screen does not jump when the pick lands a second or two later.
    return (
      <View style={s.hero} accessibilityLabel={tr("Just a moment. Setting up today's session.")}>
        <View style={s.heroText}>
          <Text style={[s.heroEyebrow, { color: C.textSecondary }]}>{tr('Today')}</Text>
          <Text style={[s.heroTitle, { color: C.foreground }, todayTitleSize(tr('Just a moment'), column, fontScale)]} allowFontScaling={false} numberOfLines={2}>{tr('Just a moment')}</Text>
          <View style={s.heroDoneRow}>
            {/* Drona's orb, thinking: the pick is being made right now. */}
            <OrbStage size={20} state="thinking" />
            <Text style={[s.heroMeta, { color: C.textSecondary, marginTop: 0 }]}>{tr("Setting up today's session")}</Text>
          </View>
        </View>
        <View style={art}>
          <BodyHologram body={hologramBody(gender)} />
        </View>
      </View>
    );
  }

  if (kind === 'complete') {
    // The same hero as a session to do, so the top of the screen keeps its
    // shape all day: big type, the body with the trained area lit. Nothing is
    // asked of the user now, so the pill is a quiet outline, not the filled one.
    const title = completedWorkout?.name?.trim() || tr('Workout complete');
    const parts = splitTodayTitle(title);
    const oneLine = oneLineWithTick(parts.main, column + TICK_BLEED, fontScale);
    const counts = muscleSetCounts((completedWorkout?.sets ?? completedWorkout?.workout_sets) as SummarySet[] | null | undefined);
    const groups = Object.entries(counts).flatMap(([g, n]) => Array.from({ length: n }, () => g));
    return (
      <PressableScale
        onPress={onPress}
        style={s.hero}
        accessibilityRole="button"
        accessibilityLabel={tr('{title}, done for today. See the session and what is next.', { title })}
      >
        <View style={s.heroText}>
          {/* The name is cut at its own marks (lib/todayTitle.ts): the day label
              joins "Today", the note in brackets goes under the name. */}
          <Text style={[s.heroEyebrow, { color: C.textSecondary }]}>{parts.lead ? tr('Today · {lead}', { lead: parts.lead }) : tr('Today')}</Text>
          {/* Done: a green tick right after the name says it, no extra line. */}
          {oneLine ? (
            // A short name: one line, the tick right after it.
            <View style={s.heroTitleRow}>
              <Text style={[s.heroTitle, s.heroTitleDone, { color: C.foreground }, oneLine]} allowFontScaling={false}>{parts.main}</Text>
              <Icon name="check-circle" size={24} color={C.successText} />
            </View>
          ) : (
            // A longer name wraps and shows in full (lib/todayTitle.ts sets its
            // size); the tick stays joined to its last word.
            <Text
              style={[s.heroTitle, { color: C.foreground }, todayTitleSize(parts.main, column, fontScale, WRAPPED_TICK)]}
              allowFontScaling={false}
              numberOfLines={TITLE_MAX_LINES}
            >
              {parts.main}{'\u00A0'}
              <Icon name="check-circle" size={20} color={C.successText} />
            </Text>
          )}
          {parts.note ? <Text style={[s.heroNote, { color: C.textSecondary }]} numberOfLines={2}>{parts.note}</Text> : null}
          <View style={s.actions}>
            <View style={[s.heroPill, s.heroPillQuiet, s.heroPillInRow, { borderColor: colorWithAlpha(C.foreground, 0.25) }]}>
              <Text style={[s.heroPillText, { color: C.foreground }]}>{tr('See session')}</Text>
              <Icon name="chevron-right" size={14} color={C.foreground} />
            </View>
            <CustomStart />
          </View>
        </View>
        <View style={art}>
          <BodyHologram glow={hologramGlow(groups)} body={hologramBody(gender)} />
        </View>
      </PressableScale>
    );
  }

  if (kind === 'rest') {
    // Rest keeps the hero too: the body with nothing lit, and why today is a
    // rest. A tap previews the session after it, when there is one.
    const body = (
      <>
        <View style={s.heroText}>
          <Text style={[s.heroEyebrow, { color: C.textSecondary }]}>{tr('Today')}</Text>
          <Text style={[s.heroTitle, { color: C.foreground }, todayTitleSize(tr('Rest day'), column, fontScale)]} allowFontScaling={false}>{tr('Rest day')}</Text>
          {reason ? (
            <Text
              style={[s.heroReason, { color: C.textSecondary }]}
              numberOfLines={reasonOpen ? undefined : 2}
              onPress={() => setReasonOpen((o) => !o)}
              suppressHighlighting
              accessibilityHint={tr('Shows the full note')}
            >
              {reason}
            </Text>
          ) : (
            <Text style={[s.heroMeta, { color: C.textSecondary }]}>{tr('Recover')}</Text>
          )}
          {line}
          {next ? (
            <View style={[s.heroPill, s.heroPillQuiet, { borderColor: colorWithAlpha(C.foreground, 0.25) }]}>
              {/* Its words nearly fill the column: big text or a 360 px phone cut them. */}
              <Text style={[s.heroPillText, s.heroPillFit, { color: C.foreground }]} numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.3}>{tr('See what is next')}</Text>
              <Icon name="chevron-right" size={14} color={C.foreground} />
            </View>
          ) : null}
        </View>
        <View style={art}>
          <BodyHologram body={hologramBody(gender)} />
        </View>
      </>
    );
    if (!next) return <View style={s.hero}>{body}</View>;
    return (
      <PressableScale
        onPress={onPress}
        style={s.hero}
        accessibilityRole="button"
        accessibilityLabel={tr('Rest day. {reason}', { reason: reason ?? '' })}
      >
        {body}
      </PressableScale>
    );
  }

  const isNew = kind === 'new';
  const exercises: any[] = (routine?.routine_exercises ?? []).map((re: any) => re?.exercises).filter(Boolean);
  const title = isNew ? tr('Build a session') : (routine?.name || tr("Today's session"));
  const parts = splitTodayTitle(title);
  // The picture: a spinning body with every area this session trains lit. A new
  // session (nothing planned) shows the body with nothing lit.
  const glow = isNew ? undefined : hologramGlow(exercises.map((ex) => ex?.muscle_group));
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={tr('Today: {title}. {reason}', { title, reason: reason ?? '' })}
      style={s.hero}
    >
      <View style={s.heroText}>
        <Text style={[s.heroEyebrow, { color: C.textSecondary }]}>{parts.lead ? tr('Today · {lead}', { lead: parts.lead }) : tr('Today')}</Text>
        {/* The whole name shows: lib/todayTitle.ts cuts it at its own marks and picks a size that fits. */}
        <Text
          style={[s.heroTitle, { color: C.foreground }, todayTitleSize(parts.main, column, fontScale)]}
          allowFontScaling={false}
          numberOfLines={TITLE_MAX_LINES}
        >
          {parts.main}
        </Text>
        {parts.note ? <Text style={[s.heroNote, { color: C.textSecondary }]} numberOfLines={2}>{parts.note}</Text> : null}
        {/* The coaching, not the label: why this one, today. Its first sentence, so the
            card stays short: a tap opens the rest, and the exercises are in the preview. */}
        {!isNew && reason ? (
          <Text
              style={[s.heroReason, { color: C.textSecondary }]}
              numberOfLines={reasonOpen || reasonWhole ? undefined : 1}
              onPress={reasonWhole ? undefined : () => setReasonOpen((o) => !o)}
              suppressHighlighting
              accessibilityHint={reasonWhole ? undefined : tr('Shows the full note')}
            >
              {reasonOpen || reasonWhole ? reason : firstSentence(reason)}
            </Text>
        ) : null}
        {isNew ? null : line}
        {/* The one filled action of the screen. */}
        <View style={s.actions}>
          <View style={[s.heroPill, s.heroPillInRow, { backgroundColor: C.accent }]}>
            <Icon name={isNew ? 'plus' : 'play'} size={14} filled={!isNew} color={C.accentFg} />
            <Text style={[s.heroPillText, { color: C.accentFg }]}>{isNew ? tr('Build') : tr('Start')}</Text>
          </View>
          {isNew ? null : <CustomStart />}
          {!isNew && saveSplit ? <SaveSplitLink days={saveSplit.days} onPress={saveSplit.onPress} /> : null}
        </View>
      </View>
      <View style={art}>
        <BodyHologram glow={glow} body={hologramBody(gender)} />
      </View>
    </PressableScale>
  );
}

// The dashboard's side padding (app/(app)/index.tsx) and the space between the
// text and the body: what is left is the text column (heroLayout).
const HERO_SIDE = Spacing.xl;
const HERO_GAP = Spacing.lg;
// A done day's one-line name may run this far into the gap before the body.
const TICK_BLEED = 14;
// The tick joined to the last word of a name that wraps: its space and the icon.
const WRAPPED_TICK = 32;

const s = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    padding: Spacing.md,
    borderRadius: Radius.lg,
    borderWidth: 1,
  },
  iconWrap: {
    width: 28,
    height: 28,
    borderRadius: Radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  eyebrow: { fontSize: FontSize.sm, fontWeight: FontWeight.semibold },
  titleRow: { flexDirection: 'row', alignItems: 'baseline', marginTop: 1 },
  title: { fontSize: FontSize.base, fontWeight: FontWeight.semibold },
  meta: { fontSize: FontSize.sm },
  reason: { fontSize: FontSize.xs, lineHeight: 16, marginTop: 3 },
  // No box: the session sits straight on the screen's hero surface, with room
  // to breathe. The picture is the only shape.
  hero: { flexDirection: 'row', alignItems: 'center', gap: HERO_GAP },
  heroText: { flex: 1, minWidth: 0 },
  heroEyebrow: { fontSize: FontSize.base, fontWeight: FontWeight.semibold },
  heroTitle: { fontSize: 40, lineHeight: 44, fontFamily: FontFamily.display, letterSpacing: TITLE_LETTER_SPACING, marginTop: 4 },
  heroMeta: { fontSize: FontSize.base, fontWeight: FontWeight.medium, marginTop: 4 },
  heroReason: { fontSize: FontSize.md, lineHeight: 19, marginTop: 4 },
  heroPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 8,
    height: 46,
    paddingHorizontal: 24,
    borderRadius: 23,
    marginTop: 18,
  },
  heroPillText: { fontSize: FontSize.lg, fontWeight: FontWeight.bold },
  heroPillFit: { flexShrink: 1 },
  heroPillQuiet: { borderWidth: 1, backgroundColor: 'transparent', paddingHorizontal: 20 },
  heroTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4, marginRight: -TICK_BLEED },
  heroTitleDone: { flexShrink: 1, marginTop: 0 },
  heroNote: { fontSize: FontSize.lg, fontWeight: FontWeight.medium, marginTop: 4 },
  // Today's button, and the Custom line under it.
  actions: { alignItems: 'flex-start', marginTop: 18 },
  heroPillInRow: { marginTop: 0 },
  // It may use the gap before the body, so it stays on one line on a 360 px phone.
  customLink: { marginTop: 12, marginLeft: 4, marginRight: -HERO_GAP },
  customText: { fontSize: 13, fontWeight: FontWeight.medium },
  // An icon inside text stands on the line: down a little, to the middle of the letters.
  customArrow: { transform: [{ translateY: 2 }] },
  heroDoneRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6 },
});
