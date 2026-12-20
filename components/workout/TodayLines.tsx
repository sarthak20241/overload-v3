/**
 * The two small lines the TODAY card can carry. Both are one line of text with
 * one tap, and both stay away unless they are for this person:
 *
 *   YogaLine        a session day, for people who named yoga: the workout's
 *                   warm-up becomes the 5 minute yoga flow (lib/yogaOffer).
 *   RestCardioLine  a rest day, while this week's cardio goal is still open:
 *                   a sport they named, or a walk. Opens the cardio sheet.
 */
import { useCallback, useEffect, useState, type RefObject } from 'react';
import { AppState, Pressable, StyleSheet, Text } from 'react-native';
import { useFocusEffect } from '@/hooks/useFocusEffect';
import { CardioSheet } from '@/components/program/CardioSheet';
import { useSync } from '@/components/SyncProvider';
import { Icon } from '@/components/ui/Icon';
import { FontSize, FontWeight, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { loadActivityProgress } from '@/lib/activityProgress';
import { track } from '@/lib/analytics';
import { haptics } from '@/lib/haptics';
import { restCardioLine } from '@/lib/namedActivities';
import { todayLocalISO } from '@/lib/programDates';
import { useSupabaseClient } from '@/lib/supabase';
import { toggleYoga, useYogaOffer, yogaLineSeen } from '@/lib/warmupStore';
import { showYogaLine, yogaOn } from '@/lib/yogaOffer';

interface YogaProps {
  userId: string;
  /** They name yoga. Without it only someone who has it on sees the line, to turn it off. */
  named: boolean;
  /** Nothing covers the card, so showing the line counts as seen. */
  visible: boolean;
  /** How far the page is scrolled: its sheet slides over the card. */
  scrollY: RefObject<number>;
}

export function YogaLine({ userId, named, visible, scrollY }: YogaProps) {
  const { C } = useTheme();
  const offer = useYogaOffer(userId);
  const today = todayLocalISO();
  const on = !!offer && yogaOn(offer, today);
  const show = on || (named && !!offer && showYogaLine(offer, today));
  useEffect(() => {
    if (!show || !visible) return;
    const seen = () => { if (AppState.currentState === 'active' && scrollY.current <= 24) yogaLineSeen(userId); };
    seen();
    const sub = AppState.addEventListener('change', seen);
    return () => sub.remove();
  }, [show, visible, scrollY, userId, today]);
  if (!show) return null;
  return (
    <Pressable
      onPress={() => {
        haptics.selection();
        track('yoga_warmup_toggled', { on: toggleYoga(userId) });
      }}
      hitSlop={8}
      style={({ pressed }) => [s.line, pressed && { opacity: 0.6 }]}
      accessibilityRole="switch"
      accessibilityState={{ checked: on }}
      accessibilityLabel="5 minute yoga warm-up"
    >
      <Text style={[s.text, { color: on ? C.foreground : C.textSecondary }]}>
        {on ? <Icon name="check" size={12} color={C.successText} /> : '+'}
        {on ? '\u00A05 min yoga warm-up' : '\u00A0Add a 5 min yoga warm-up'}
      </Text>
    </Pressable>
  );
}

interface RestProps {
  userId: string;
  /** Cardio sessions a week in the plan. */
  target: number;
  /** Sports they named, best first. */
  sports: string[];
}

export function RestCardioLine({ userId, target, sports }: RestProps) {
  const { C } = useTheme();
  const supabase = useSupabaseClient();
  const [open, setOpen] = useState(false);
  const [goalOpen, setGoalOpen] = useState(false);
  const [logged, setLogged] = useState(0);
  const { pendingCount } = useSync();
  useFocusEffect(useCallback(() => {
    let live = true;
    void loadActivityProgress(supabase, userId, { stepsTarget: null, cardioTarget: target }).then((p) => {
      // A failed read says nothing, so the line stays as it was.
      if (live && p?.cardio) setGoalOpen(!p.cardio.met);
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase, userId, target, pendingCount, logged]));
  return (
    <>
      {goalOpen ? (
        <Pressable
          onPress={() => {
            haptics.selection();
            track('cardio_sheet_opened', { from: 'rest_day', target });
            setOpen(true);
          }}
          hitSlop={8}
          style={({ pressed }) => [s.line, pressed && { opacity: 0.6 }]}
          accessibilityRole="button"
          accessibilityHint="Start or log cardio"
        >
          <Text style={[s.text, { color: C.foreground }]}>
            {restCardioLine(sports)}{'\u00A0'}
            <Icon name="chevron-right" size={12} color={C.textSecondary} />
          </Text>
        </Pressable>
      ) : null}
      {/* Outside the line: it must not go away with it when the log meets the goal. */}
      <CardioSheet visible={open} onClose={() => setOpen(false)} onLogged={() => setLogged((n) => n + 1)} />
    </>
  );
}

const s = StyleSheet.create({
  line: { alignSelf: 'flex-start', marginTop: Spacing.sm },
  text: { fontSize: FontSize.md, lineHeight: 19, fontWeight: FontWeight.semibold },
});
