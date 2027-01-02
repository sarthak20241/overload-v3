/**
 * From Drona — the cards the user pushed to Later, and what Drona has done.
 *
 * Two piles, one list (rules in lib/dronaInbox):
 *   Waiting  pending and inside its week. The card renders with its buttons
 *            live, exactly as the popup offered them, minus Later.
 *   Done     answered or expired, newest first, one line each: what it was and
 *            what happened. A swap that landed keeps Undo for seven days.
 *
 * This is also the plan history the owner asked for (2026-09-17): the change
 * diary read through the cards that caused it. Hidden sibling TAB, reached
 * from the dashboard's bell, Profile and the Goal screen; the chevron returns
 * to whichever one opened it (the `from` param), because router.back() on a
 * hidden tab pops tab history and lands on the dashboard.
 *
 * Above both piles, READY: what the device itself has waiting (a build that
 * finished out of sight, a phase ready to review; lib/readyInbox). Opening
 * one takes it off the list.
 */
import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import { View, Text, ScrollView, TouchableOpacity, StyleSheet } from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useFocusEffect } from '@/hooks/useFocusEffect';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Icon } from '@/components/ui/Icon';
import { Colors, Spacing, Radius, FontSize, FontWeight } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { useClerkUser } from '@/hooks/useClerkUser';
import { useSupabaseClient } from '@/lib/supabase';
import { useToast } from '@/components/ui/Toast';
import { OrbRefreshControl, RefreshOrb, usePullRefresh } from '@/components/ui/OrbRefresh';
import { track } from '@/lib/analytics';
import { DronaCardView } from '@/components/coach/DronaCardView';
import { OrbStage } from '@/components/coach/OrbStage';
import { actionTarget } from '@/lib/dronaRules';
import { requestCoachOpen } from '@/lib/coachLaunch';
import { dronaCardTopic } from '@/lib/coachTopic';
import { bucketOf, canUndo } from '@/lib/dronaInbox';
import { openInboxItem, readyInbox } from '@/lib/readyInbox';
import {
  movesFor, readCardHistory, setCardStatus, type SavedDronaCard,
} from '@/lib/dronaCard';
import { BackSwipeScroll, EdgeBackStrip } from '@/components/coach/EdgeSwipeBack';
import { locale, tr } from '@/lib/i18n';

export default function FromDronaScreen() {
  const { C } = useTheme();
  const router = useRouter();
  const { from } = useLocalSearchParams<{ from?: string }>();
  const { user } = useClerkUser();
  const supabase = useSupabaseClient();
  const toast = useToast();
  const [cards, setCards] = useState<SavedDronaCard[] | null>(null);
  const [failed, setFailed] = useState(false);
  const ready = useSyncExternalStore(readyInbox.subscribe, readyInbox.getSnapshot);

  const load = useCallback(() => {
    if (!user?.id) return;
    let live = true;
    readCardHistory(supabase, user.id).then((rows) => {
      if (!live) return;
      if (rows === undefined) setFailed(true);
      else { setFailed(false); setCards(rows); }
    });
    return () => { live = false; };
  }, [user?.id, supabase]);
  useFocusEffect(load);
  // A pull waits for the read itself, so the orb leaves when the cards land.
  const { refreshing, onRefresh } = usePullRefresh(useCallback(async () => {
    if (!user?.id) return;
    const rows = await readCardHistory(supabase, user.id);
    if (rows === undefined) setFailed(true);
    else { setFailed(false); setCards(rows); }
  }, [user?.id, supabase]));

  const back = useCallback(() => {
    router.replace(from === 'goal' ? '/goal-plan' : from === 'dashboard' ? '/(app)' : '/(app)/profile');
  }, [router, from]);

  const now = Date.now();
  const { waiting, done } = useMemo(() => {
    const w: SavedDronaCard[] = [];
    const d: SavedDronaCard[] = [];
    for (const c of cards ?? []) (bucketOf(c, now) === 'waiting' ? w : d).push(c);
    return { waiting: w, done: d };
  }, [cards, now]);

  // The same three answers the popup offered. Each one updates the list in
  // place so the card moves piles without a reload.
  const patch = (id: string, changes: Partial<SavedDronaCard>) =>
    setCards((prev) => prev?.map((c) => (c.id === id ? { ...c, ...changes } : c)) ?? prev);

  const act = (card: SavedDronaCard) => {
    const action = card.payload.action;
    track('drona_card_acted', { kind: card.kind, topic: card.topic, action: action ?? null, from: 'inbox' });
    const moves = movesFor(action);
    if (moves && action !== 'undo_swap') {
      // Optimistic: the row moves to Done now, and comes back if the server
      // said no (it leaves the card pending in that case).
      const before = { status: card.status, decided_at: card.decided_at };
      patch(card.id, { status: 'applied', decided_at: new Date().toISOString() });
      void moves.apply(supabase, card.id).then((result) => {
        if (result === 'ok') {
          toast.success(action === 'apply_targets'
            ? tr('{to_kcal} kcal is your target now.', { to_kcal: card.payload.to_kcal })
            : tr('{to_name} is in the plan.', { to_name: card.payload.to_name ?? tr('The swap') }));
        } else {
          patch(card.id, before);
          toast.info(result === 'moved_on'
            ? tr('That has changed since. Nothing was touched.')
            : tr('Could not do that right now. Try again.'));
        }
      });
      return;
    }
    patch(card.id, { status: 'applied', decided_at: new Date().toISOString() });
    void setCardStatus(supabase, card.id, 'applied');
    if (action === 'start_session') { router.replace('/(app)'); return; }
    if (action === 'talk') {
      // The coach sheet lives on the dashboard: leave it the card as the topic.
      requestCoachOpen({ screen: 'chat', topic: dronaCardTopic(card) });
      router.replace('/(app)');
      return;
    }
    const target = actionTarget(card.payload);
    if (target) router.push(target as any);
  };

  const dismiss = (card: SavedDronaCard) => {
    track('drona_card_dismissed', { kind: card.kind, topic: card.topic, from: 'inbox' });
    patch(card.id, { status: 'dismissed', decided_at: new Date().toISOString() });
    void setCardStatus(supabase, card.id, 'dismissed');
  };

  const undo = (card: SavedDronaCard) => {
    track('drona_card_undone', { kind: card.kind, topic: card.topic, from: 'inbox' });
    const moves = movesFor(card.payload.action);
    if (!moves) return;
    const before = { status: card.status, decided_at: card.decided_at };
    patch(card.id, { status: 'undone', decided_at: new Date().toISOString() });
    void moves.undo(supabase, card.id).then((result) => {
      if (result === 'ok') {
        toast.info(card.payload.action === 'apply_targets'
          ? tr('Back to {from_kcal} kcal.', { from_kcal: card.payload.from_kcal })
          : tr('{from_name} is back in the plan.', { from_name: card.payload.from_name ?? tr('The old exercise') }));
      } else if (result === 'moved_on') {
        // The server closed the card as dismissed: nothing was left to put back.
        patch(card.id, { status: 'dismissed' });
        toast.info(tr('That has changed since. Nothing was touched.'));
      } else {
        patch(card.id, before);
        toast.info(result === 'too_late' ? tr('That one is past its Undo window.') : tr('Could not do that right now. Try again.'));
      }
    });
  };

  return (
    <SafeAreaView style={[s.safe, { backgroundColor: C.background }]} edges={['top']}>
      {/* iOS has no swipe back on a tab route: this strip gives one. */}
      <EdgeBackStrip onBack={back} />
      <View style={s.header}>
        <TouchableOpacity
          onPress={back}
          style={[s.backBtn, { backgroundColor: C.muted, borderColor: C.border }]}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityRole="button"
          accessibilityLabel={tr('Back')}
        >
          <Icon name="chevron-left" size={18} color={C.foreground} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={[s.title, { color: C.foreground }]}>{tr('From Drona AI')}</Text>
          <Text style={[s.subtitle, { color: C.mutedFg }]}>
            {waiting.length + ready.length > 0 ? tr('{n} waiting for you', { n: waiting.length + ready.length }) : tr('Nothing waiting')}
          </Text>
        </View>
      </View>

      <BackSwipeScroll onBack={back}>
      <ScrollView
        contentContainerStyle={s.scroll}
        showsVerticalScrollIndicator={false}
        refreshControl={<OrbRefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      >
        <RefreshOrb refreshing={refreshing} />
        {ready.length > 0 && (<>
          <Text style={[s.label, { color: C.textMuted }]}>{tr('READY')}</Text>
          {ready.map((item) => (
            <View key={item.id} style={[s.readyCard, { backgroundColor: C.card, borderColor: C.borderSubtle }]}>
              <View style={{ flex: 1 }}>
                <Text style={[s.readyTitle, { color: C.foreground }]} numberOfLines={2}>{item.title}</Text>
                <Text style={[s.readyBody, { color: C.mutedFg }]} numberOfLines={3}>{item.body}</Text>
              </View>
              <TouchableOpacity
                onPress={() => {
                  track('ready_notice_opened', { channel: 'inbox' });
                  openInboxItem(item, (route) => router.push(route as any));
                }}
                style={[s.readyBtn, { backgroundColor: item.failed ? C.muted : C.primary }]}
                accessibilityRole="button"
                accessibilityLabel={tr('Open: {title}', { title: item.title })}
              >
                <Text style={[s.readyBtnText, { color: item.failed ? C.foreground : C.primaryFg }]}>{tr('Open')}</Text>
              </TouchableOpacity>
            </View>
          ))}
          <View style={{ height: Spacing.lg }} />
        </>)}
        {failed && (
          <Text style={[s.empty, { color: C.mutedFg }]}>{tr('Could not load this right now. Pull back in a moment.')}</Text>
        )}
        {cards === null && !failed && (
          <OrbStage state="searching" label={tr('Reading your cards')} size={96} style={{ marginTop: Spacing.xxl }} />
        )}

        {cards !== null && (<>
        <Text style={[s.label, { color: C.textMuted }]}>{tr('WAITING')}</Text>
        {waiting.length === 0 ? (
          <Text style={[s.empty, { color: C.mutedFg }]}>
            {tr('Cards you push to Later wait here until their week ends.')}
          </Text>
        ) : (
          waiting.map((card) => (
            <View key={card.id} style={{ marginBottom: Spacing.md }}>
              <DronaCardView
                card={card}
                onAct={() => act(card)}
                onDismiss={() => dismiss(card)}
                onUndo={() => undo(card)}
              />
            </View>
          ))
        )}

        <Text style={[s.label, { color: C.textMuted, marginTop: Spacing.lg }]}>{tr('DONE')}</Text>
        {done.length === 0 ? (
          <Text style={[s.empty, { color: C.mutedFg }]}>{tr('Nothing yet. What Drona AI changes shows up here.')}</Text>
        ) : (
          <View style={[s.doneCard, { backgroundColor: C.card, borderColor: C.borderSubtle }]}>
            {done.map((card, i) => (
              <View
                key={card.id}
                style={[s.doneRow, i < done.length - 1 && { borderBottomWidth: 1, borderBottomColor: C.borderSubtle }]}
              >
                <View style={{ flex: 1 }}>
                  <Text style={[s.doneTitle, { color: C.foreground }]} numberOfLines={2}>{card.title}</Text>
                  <Text style={[s.doneMeta, { color: C.textDim }]}>
                    {outcomeFor(card, now)}{whenFor(card)}
                  </Text>
                </View>
                {canUndo(card, now) && (
                  <TouchableOpacity
                    onPress={() => undo(card)}
                    style={[s.undo, { borderColor: C.borderSubtle }]}
                    accessibilityRole="button"
                    accessibilityLabel={tr('Undo')}
                  >
                    <Text style={[s.undoText, { color: C.foreground }]}>{tr('Undo')}</Text>
                  </TouchableOpacity>
                )}
              </View>
            ))}
          </View>
        )}
        </>)}
      </ScrollView>
      </BackSwipeScroll>
    </SafeAreaView>
  );
}

/** One plain phrase for what became of a card. Coach voice, not a status enum. */
function outcomeFor(card: SavedDronaCard, nowMs: number): string {
  if (card.status === 'pending') return tr('Expired before you decided');
  const action = card.payload.action;
  const swap = action === 'apply_swap' || action === 'undo_swap';
  const targets = action === 'apply_targets';
  switch (card.status) {
    case 'applied':
      if (targets) return tr('Target set to {to_kcal} kcal', { to_kcal: card.payload.to_kcal });
      return swap ? tr('{to_name} went into the plan', { to_name: card.payload.to_name ?? tr('The swap') }) : tr('You took it up');
    case 'undone':
      if (targets) return tr('Back to {from_kcal} kcal', { from_kcal: card.payload.from_kcal });
      return tr('{from_name} went back in', { from_name: card.payload.from_name ?? tr('The old exercise') });
    case 'dismissed':
      return swap || targets ? tr('You kept the plan') : tr('You passed');
    case 'expired':
      return tr('Expired');
    default:
      return card.status.charAt(0).toUpperCase() + card.status.slice(1);
  }
}

function whenFor(card: SavedDronaCard): string {
  const iso = card.decided_at ?? card.created_at;
  if (!iso) return '';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  return ` · ${d.toLocaleDateString(locale('en-US'), { month: 'short', day: 'numeric' })}`;
}

const s = StyleSheet.create({
  safe: { flex: 1 },
  header: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingHorizontal: Spacing.xl, paddingTop: Spacing.lg, paddingBottom: Spacing.md,
  },
  backBtn: {
    width: 36, height: 36, borderRadius: 18, borderWidth: 1,
    alignItems: 'center', justifyContent: 'center',
  },
  title: { fontSize: FontSize.xl, fontWeight: FontWeight.bold },
  subtitle: { fontSize: FontSize.xs, marginTop: 2 },
  scroll: { paddingHorizontal: Spacing.xl, paddingBottom: 120 },
  label: { fontSize: FontSize.xs, fontWeight: FontWeight.bold, letterSpacing: 0.6, marginBottom: Spacing.sm },
  empty: { fontSize: FontSize.sm, lineHeight: 19, marginBottom: Spacing.sm },
  doneCard: { borderRadius: Radius.lg, borderWidth: 1, overflow: 'hidden' },
  doneRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, paddingHorizontal: Spacing.md, paddingVertical: 12 },
  doneTitle: { fontSize: FontSize.sm, fontWeight: FontWeight.semibold },
  doneMeta: { fontSize: FontSize.xs, marginTop: 2 },
  undo: { paddingVertical: 7, paddingHorizontal: 12, borderRadius: Radius.md, borderWidth: 1 },
  readyCard: {
    flexDirection: 'row', alignItems: 'center', gap: Spacing.md,
    borderRadius: Radius.lg, borderWidth: 1, padding: Spacing.md, marginBottom: Spacing.sm,
  },
  readyTitle: { fontSize: FontSize.sm, fontWeight: FontWeight.semibold },
  readyBody: { fontSize: FontSize.xs, lineHeight: 17, marginTop: 2 },
  readyBtn: { height: 34, paddingHorizontal: 14, borderRadius: Radius.md, alignItems: 'center', justifyContent: 'center' },
  readyBtnText: { fontSize: FontSize.xs, fontWeight: FontWeight.bold },
  undoText: { fontSize: FontSize.xs, fontWeight: FontWeight.semibold },
});
