/**
 * The one small line the TODAY card can carry: one line of text with one tap.
 * It is there for people who named yoga (rules: lib/yogaOffer), and while this
 * week's cardio goal is open, for a sport they named, or on a rest day a walk.
 *
 * Never two lines: with both on offer, the line names both. A tap opens a small
 * sheet (TodayExtrasSheet), so nothing starts by surprise. Two taps stay short:
 * only a sport opens the cardio sheet, and only yoga on a session day is
 * switched on or off on the line itself, because it starts nothing.
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { AppState, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useFocusEffect } from '@/hooks/useFocusEffect';
import { CardioSheet } from '@/components/program/CardioSheet';
import { useSync } from '@/components/SyncProvider';
import { Icon } from '@/components/ui/Icon';
import { TodayExtrasSheet, type ExtraRow } from '@/components/workout/TodayExtrasSheet';
import { WarmupTimer } from '@/components/workout/WarmupTimer';
import { FontSize, FontWeight } from '@/constants/theme';
import { usePreferences } from '@/hooks/usePreferences';
import { useTheme } from '@/hooks/useTheme';
import { loadActivityProgress } from '@/lib/activityProgress';
import { track } from '@/lib/analytics';
import { haptics } from '@/lib/haptics';
import { cardioLine, sportsTitle, yogaAndCardioLine } from '@/lib/namedActivities';
import { todayLocalISO } from '@/lib/programDates';
import { useSupabaseClient } from '@/lib/supabase';
import { newWarmup, type WarmupMove } from '@/lib/warmup';
import { toggleYoga, useYogaOffer, yogaFlowClosed, yogaLineSeen } from '@/lib/warmupStore';
import { flowDone, lineOffer, showYogaLine, yogaOn } from '@/lib/yogaOffer';
import { tr } from '@/lib/i18n';

interface Props {
  userId: string;
  rest: boolean;
  /** Yoga fits this day's session, and they name it. Someone who has it on sees it without naming it, to turn it off. */
  yogaFits: boolean;
  namesYoga: boolean;
  /** Cardio sessions a week in the plan, or null when no sport is offered today. */
  cardioTarget: number | null;
  /** Sports they named, best first. */
  sports: string[];
  /** Nothing covers the card, so showing the line counts as seen. */
  visible: boolean;
  /** How far the page is scrolled: its sheet slides over the card. */
  scrollY: RefObject<number>;
}

/** One line of the text. The mark beside it has the same height, so both must grow the same with big text. */
const LINE_HEIGHT = 19;

/** How long the line waits for the cardio goal. */
const READ_WAIT_MS = 4000;

/** The day each person's line was last reported as seen. */
const reported = new Map<string, string>();

export function TodayLine({ userId, rest, yogaFits, namesYoga, cardioTarget, sports, visible, scrollY }: Props) {
  const { C } = useTheme();
  const { fontScale } = useWindowDimensions();
  const { prefs } = usePreferences();
  const supabase = useSupabaseClient();
  const { pendingCount } = useSync();
  const offer = useYogaOffer(userId);
  const today = todayLocalISO();
  const day = rest ? 'rest' : 'session';

  // Null until the first read: the line waits for it, so it never changes its
  // words, or what a tap does, under a finger.
  const [goalOpen, setGoalOpen] = useState<boolean | null>(null);
  const [logged, setLogged] = useState(0);
  useFocusEffect(useCallback(() => {
    if (!cardioTarget) return;
    let live = true;
    // A failed or slow read says nothing: the line stays as it was, or shows yoga alone.
    const unknown = () => { if (live) setGoalOpen((was) => was ?? false); };
    const slow = setTimeout(unknown, READ_WAIT_MS);
    loadActivityProgress(supabase, userId, { stepsTarget: null, cardioTarget }).then((p) => {
      if (!p?.cardio) unknown();
      else if (live) setGoalOpen(!p.cardio.met);
    }).catch(unknown);
    return () => { live = false; clearTimeout(slow); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase, userId, cardioTarget, pendingCount, logged]));

  const waiting = !!cardioTarget && goalOpen === null;
  const cardio = !!cardioTarget && !!goalOpen;
  const on = !!offer && yogaFits && (rest ? flowDone(offer, today) : yogaOn(offer, today));
  const yoga = on || (yogaFits && namesYoga && !!offer && showYogaLine(offer, today));
  const { what, tap } = lineOffer({ yoga, cardio, rest, waiting }) ?? { what: null, tap: null };

  const seen = useRef(() => {});
  seen.current = () => {
    if (yoga) yogaLineSeen(userId);
    if (reported.get(userId) === today) return;
    reported.set(userId, today);
    track('today_line_seen', { line: what, day });
  };
  useEffect(() => {
    if (!what || !visible) return;
    const look = () => { if (AppState.currentState === 'active' && scrollY.current <= 24) seen.current(); };
    look();
    const sub = AppState.addEventListener('change', look);
    return () => sub.remove();
  }, [what, visible, scrollY, today]);

  const [sheet, setSheet] = useState(false);
  const [cardioOpen, setCardioOpen] = useState(false);
  // The flow that runs now, and the poses done in it.
  const [flow, setFlow] = useState<WarmupMove[] | null>(null);
  const poses = useRef(new Set<string>());
  const closeSheet = useCallback(() => setSheet(false), []);

  const toggle = () => {
    haptics.selection();
    track('yoga_warmup_toggled', { on: toggleYoga(userId) });
    setSheet(false);
  };
  const openCardio = () => {
    haptics.selection();
    track('cardio_sheet_opened', { from: rest ? 'rest_day' : 'session_day', target: cardioTarget });
    setSheet(false);
    setCardioOpen(true);
  };
  const moves = yoga ? newWarmup([], { on: true, yoga: true })?.moves ?? [] : [];
  const startFlow = () => {
    haptics.selection();
    poses.current = new Set();
    track('yoga_flow_opened');
    setSheet(false);
    setFlow(moves);
  };
  const closeFlow = () => {
    // Most of it is enough: one pose passed over does not undo the flow.
    const done = !!flow && poses.current.size > flow.length / 2;
    track('yoga_flow_closed', { done, poses: poses.current.size });
    yogaFlowClosed(userId, done);
    setFlow(null);
  };
  const press = () => {
    if (tap === 'cardio') { openCardio(); return; }
    if (tap === 'switch') { toggle(); return; }
    haptics.selection();
    track('today_line_opened', { line: what, day });
    setSheet(true);
  };

  const rows: ExtraRow[] = [];
  if (yoga) {
    rows.push(rest ? {
      key: 'yoga', title: tr('5 min yoga flow'), about: tr('{n} easy poses. Tap one to see how.', { n: moves.length }),
      on, button: on ? tr('Again') : tr('Start'), onPress: startFlow, moves,
    } : {
      key: 'yoga', title: tr('5 min yoga warm-up'), about: tr('Easy poses at the start of your workout.'),
      on, button: on ? tr('Remove') : tr('Add'), onPress: toggle, moves,
    });
  }
  if (cardio) {
    rows.push({
      key: 'cardio', title: sportsTitle(sports), about: (cardioTarget === 1 ? tr('Counts toward your {cardioTarget} cardio session this week.', { cardioTarget }) : tr('Counts toward your {cardioTarget} cardio sessions this week.', { cardioTarget })),
      button: tr('Choose'), onPress: openCardio,
    });
  }

  const text = on ? (rest ? tr('5 min yoga flow done') : tr('5 min yoga warm-up'))
    : what === 'both' ? yogaAndCardioLine(sports, rest)
      : what === 'yoga' ? (rest ? tr('Do a 5 min yoga flow') : tr('Add a 5 min yoga warm-up'))
        : cardioLine(sports, !rest);
  const isSwitch = tap === 'switch';
  return (
    <>
      {what ? (
        <Pressable
          onPress={press}
          hitSlop={8}
          style={({ pressed }) => [s.line, pressed && { opacity: 0.6 }]}
          accessibilityRole={isSwitch ? 'switch' : 'button'}
          accessibilityState={isSwitch ? { checked: on } : undefined}
          accessibilityLabel={isSwitch ? tr('5 minute yoga warm-up') : text}
        >
          {/* Beside the text, not in it: an icon in the text changes the line's height,
              and a tap then moved all that is below. */}
          {on || isSwitch ? (
            <View style={[s.mark, { height: LINE_HEIGHT * fontScale }]}>
              <Icon name={on ? 'check' : 'plus'} size={12} color={on ? C.successText : C.textSecondary} />
            </View>
          ) : null}
          <Text style={[s.text, { color: isSwitch && !on ? C.textSecondary : C.foreground }]}>
            {text}
            {isSwitch ? null : <>{'\u00A0'}<Icon name="chevron-right" size={12} color={C.textSecondary} /></>}
          </Text>
        </Pressable>
      ) : null}
      {/* Outside the line: they must not go away with it when a log meets the goal. */}
      <TodayExtrasSheet visible={sheet} title={rest ? tr('Something easy today') : tr('Add to today')} rows={rows} onClose={closeSheet} />
      <CardioSheet visible={cardioOpen} onClose={() => setCardioOpen(false)} onLogged={() => setLogged((n) => n + 1)} sports={sports} />
      {flow ? (
        <WarmupTimer kind="yoga" moves={flow} cue={prefs.restEndCue} onMoveDone={(name) => poses.current.add(name)} onClose={closeFlow} />
      ) : null}
    </>
  );
}

const s = StyleSheet.create({
  line: { alignSelf: 'flex-start', flexDirection: 'row', marginTop: 6 },
  mark: { justifyContent: 'center', marginRight: 4 },
  text: { flexShrink: 1, fontSize: FontSize.md, lineHeight: LINE_HEIGHT, fontWeight: FontWeight.semibold },
});
