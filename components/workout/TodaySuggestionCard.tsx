import { View, Text, StyleSheet, Pressable } from 'react-native';
import { openStartSheet } from '@/lib/startSheet';
import { Icon } from '@/components/ui/Icon';
import { Spacing, Radius, FontSize, FontWeight, FontFamily, IconSize, colorWithAlpha } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { PressableScale } from '@/components/ui/PressableScale';
import { OrbStage } from '@/components/coach/OrbStage';
import { BodyHologram } from '@/components/workout/BodyHologram';
import { hologramBody, hologramGlow } from '@/lib/bodyHologram';
import { muscleSetCounts, type SummarySet } from '@/lib/workoutSummary';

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
}

interface Props {
  suggestion: TodaySuggestion;
  onPress: () => void;
  /** `user_profiles.gender`: 'F' shows the female body in the hero. */
  gender?: string | null;
}

/** Type size for a short done-session name, so it fits on one line beside the tick. */
function doneTitleSize(title: string): { fontSize: number; lineHeight: number } {
  if (title.length <= 9) return { fontSize: 40, lineHeight: 44 };
  if (title.length <= 11) return { fontSize: 34, lineHeight: 38 };
  return { fontSize: 26, lineHeight: 30 };
}

/** The second choice, under today's button: one quiet line of text that opens
 *  the start sheet (a blank workout or any routine). No box, soft colour, and
 *  it starts where the button's words start, so it reads as a note to the button. */
function CustomStart() {
  const { C } = useTheme();
  return (
    <Pressable
      onPress={openStartSheet}
      hitSlop={10}
      style={({ pressed }) => [s.customLink, pressed && { opacity: 0.5 }]}
      accessibilityRole="button"
      accessibilityLabel="Start a custom workout"
    >
      <Text style={[s.customText, { color: colorWithAlpha(C.foreground, 0.6) }]}>Custom workout</Text>
      <Icon name="chevron-right" size={12} color={colorWithAlpha(C.foreground, 0.6)} />
    </Pressable>
  );
}

export function TodaySuggestionCard({ suggestion, onPress, gender }: Props) {
  const { C } = useTheme();
  const { kind, routine, reason, completedWorkout, next } = suggestion;

  if (kind === 'preparing') {
    // The day's pick is being made on the server (it was not ready yet, or the
    // plan just changed). The same hero shape as every other state, so the top
    // of the screen does not jump when the pick lands a second or two later.
    return (
      <View style={s.hero} accessibilityLabel="Just a moment. Setting up today's session.">
        <View style={s.heroText}>
          <Text style={[s.heroEyebrow, { color: C.textSecondary }]}>Today</Text>
          <Text style={[s.heroTitle, { color: C.foreground }]} numberOfLines={2}>Just a moment</Text>
          <View style={s.heroDoneRow}>
            {/* Drona's orb, thinking: the pick is being made right now. */}
            <OrbStage size={20} state="thinking" />
            <Text style={[s.heroMeta, { color: C.textSecondary, marginTop: 0 }]}>Setting up today's session</Text>
          </View>
        </View>
        <View style={s.heroArt}>
          <BodyHologram body={hologramBody(gender)} />
        </View>
      </View>
    );
  }

  if (kind === 'complete') {
    // The same hero as a session to do, so the top of the screen keeps its
    // shape all day: big type, the body with the trained area lit. Nothing is
    // asked of the user now, so the pill is a quiet outline, not the filled one.
    const title = completedWorkout?.name?.trim() || 'Workout complete';
    const counts = muscleSetCounts((completedWorkout?.sets ?? completedWorkout?.workout_sets) as SummarySet[] | null | undefined);
    const groups = Object.entries(counts).flatMap(([g, n]) => Array.from({ length: n }, () => g));
    return (
      <PressableScale
        onPress={onPress}
        style={s.hero}
        accessibilityRole="button"
        accessibilityLabel={`${title}, done for today. See the session and what is next.`}
      >
        <View style={s.heroText}>
          <Text style={[s.heroEyebrow, { color: C.textSecondary }]}>Today</Text>
          {/* Done: a green tick right after the name says it, no extra line. */}
          {title.length <= 14 ? (
            // A short name: one line, the tick right after it. The size is set here
            // from the name's length. iOS's own shrink-to-fit drew this name a few
            // pixels tall when it sat in a row, so it is not used.
            <View style={s.heroTitleRow}>
              <Text style={[s.heroTitle, s.heroTitleDone, { color: C.foreground }, doneTitleSize(title)]} numberOfLines={1}>{title}</Text>
              <Icon name="check-circle" size={24} color={C.successText} />
            </View>
          ) : (
            // A long name wraps; the tick stays joined to its last word.
            <Text style={[s.heroTitle, { color: C.foreground }]} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.6}>
              {title}{'\u00A0'}
              <Icon name="check-circle" size={24} color={C.successText} />
            </Text>
          )}
          <View style={s.actions}>
            <View style={[s.heroPill, s.heroPillQuiet, s.heroPillInRow, { borderColor: colorWithAlpha(C.foreground, 0.25) }]}>
              <Text style={[s.heroPillText, { color: C.foreground }]}>See session</Text>
              <Icon name="chevron-right" size={14} color={C.foreground} />
            </View>
            <CustomStart />
          </View>
        </View>
        <View style={s.heroArt}>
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
          <Text style={[s.heroEyebrow, { color: C.textSecondary }]}>Today</Text>
          <Text style={[s.heroTitle, { color: C.foreground }]}>Rest day</Text>
          {reason ? (
            <Text style={[s.heroReason, { color: C.textSecondary }]} numberOfLines={3}>{reason}</Text>
          ) : (
            <Text style={[s.heroMeta, { color: C.textSecondary }]}>Recover</Text>
          )}
          {next ? (
            <View style={[s.heroPill, s.heroPillQuiet, { borderColor: colorWithAlpha(C.foreground, 0.25) }]}>
              <Text style={[s.heroPillText, { color: C.foreground }]}>See what is next</Text>
              <Icon name="chevron-right" size={14} color={C.foreground} />
            </View>
          ) : null}
        </View>
        <View style={s.heroArt}>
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
        accessibilityLabel={`Rest day. ${reason ?? ''}`}
      >
        {body}
      </PressableScale>
    );
  }

  const isNew = kind === 'new';
  const exercises: any[] = (routine?.routine_exercises ?? []).map((re: any) => re?.exercises).filter(Boolean);
  const exCount = routine?.routine_exercises?.length ?? 0;
  const title = isNew ? 'Build a session' : (routine?.name || "Today's session");
  // The picture: a spinning body with every area this session trains lit. A new
  // session (nothing planned) shows the body with nothing lit.
  const glow = isNew ? undefined : hologramGlow(exercises.map((ex) => ex?.muscle_group));
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Today: ${title}. ${reason ?? ''}`}
      style={s.hero}
    >
      <View style={s.heroText}>
        <Text style={[s.heroEyebrow, { color: C.textSecondary }]}>Today</Text>
        <Text style={[s.heroTitle, { color: C.foreground }]} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.6}>{title}</Text>
        {!isNew && exCount > 0 ? (
          <Text style={[s.heroMeta, { color: C.textSecondary }]}>{exCount} exercises</Text>
        ) : null}
        {/* The coaching, not the label: why this one, today. */}
        {!isNew && reason ? (
          <Text style={[s.heroReason, { color: C.textSecondary }]} numberOfLines={3}>{reason}</Text>
        ) : null}
        {/* The one filled action of the screen. */}
        <View style={s.actions}>
          <View style={[s.heroPill, s.heroPillInRow, { backgroundColor: C.accent }]}>
            <Icon name={isNew ? 'plus' : 'play'} size={14} color={C.accentFg} />
            <Text style={[s.heroPillText, { color: C.accentFg }]}>{isNew ? 'Build' : 'Start'}</Text>
          </View>
          {isNew ? null : <CustomStart />}
        </View>
      </View>
      <View style={s.heroArt}>
        <BodyHologram glow={glow} body={hologramBody(gender)} />
      </View>
    </PressableScale>
  );
}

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
  hero: { flexDirection: 'row', alignItems: 'center', gap: Spacing.lg },
  heroText: { flex: 1, minWidth: 0 },
  heroEyebrow: { fontSize: FontSize.base, fontWeight: FontWeight.semibold },
  heroTitle: { fontSize: 40, lineHeight: 44, fontFamily: FontFamily.display, letterSpacing: -1, marginTop: 4 },
  heroMeta: { fontSize: FontSize.base, fontWeight: FontWeight.medium, marginTop: 4 },
  heroReason: { fontSize: FontSize.md, lineHeight: 19, marginTop: 10 },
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
  heroPillQuiet: { borderWidth: 1, backgroundColor: 'transparent', paddingHorizontal: 20 },
  // The row may run 14 px into the gap before the body, so a 9-letter name fits at full size.
  heroTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4, marginRight: -14 },
  heroTitleDone: { flexShrink: 1, marginTop: 0 },
  // Today's button, and the Custom line under it.
  actions: { alignItems: 'flex-start', marginTop: 18 },
  heroPillInRow: { marginTop: 0 },
  customLink: { flexDirection: 'row', alignItems: 'center', gap: 2, marginTop: 12, marginLeft: 20 },
  customText: { fontSize: 13, fontWeight: FontWeight.medium },
  heroDoneRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6 },
  // No box: the body is drawn clear on the hero surface (BodyHologram).
  heroArt: { width: 150, height: 194 },
});
