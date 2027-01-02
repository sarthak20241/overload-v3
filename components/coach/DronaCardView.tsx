import { View, Text, StyleSheet } from 'react-native';
import { Icon } from '@/components/ui/Icon';
import { Spacing, Radius, FontSize, FontWeight, Shadow } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { useUnits } from '@/hooks/useBasicInfo';
import { textInUnits } from '@/lib/unitPrefs';
import { PressableScale } from '@/components/ui/PressableScale';
import { DronaMark } from '@/components/coach/DronaMark';
import type { SavedDronaCard } from '@/lib/dronaCard';
import { tr } from '@/lib/i18n';

// The weekly card from Drona, under the TODAY card on the dashboard. Three
// kinds, all CALM: a request (do this, it is worth it), a notice (I am
// reading, or I changed one small thing) and an act (may I change the plan?).
// None competes with TODAY for the lime, because TODAY is still the day's
// action; this is the week talking.
//
// Every card carries its numbers as chips. A user who cannot check what the
// card claims has to trust it blindly, and one wrong card then costs the lot.
//
// A card that CHANGED something always leaves a way back: the swap notice's
// second button is Undo, never "not now".

interface Props {
  card: SavedDronaCard;
  /** The request's own action (log a weight, open food, make the swap the plan). */
  onAct: () => void;
  /** Got it / not now: the card goes away for this week. */
  onDismiss: () => void;
  /** Put back what Drona changed. Only swap notices offer this. */
  onUndo?: () => void;
}

export function DronaCardView({ card, onAct, onDismiss, onUndo }: Props) {
  const { C } = useTheme();
  // The server writes cards in kg.
  const units = useUnits();
  const say = (t: string) => textInUnits(t, units, 'body');
  const isNotice = card.kind === 'notice';
  // A notice about a change Drona already made: the way back is Undo.
  const undoable = isNotice && card.payload.action === 'undo_swap' && !!onUndo;
  const actionLabel = isNotice ? tr('Got it') : labelFor(card.payload);
  const secondLabel = undoable ? tr('Undo') : card.kind === 'act' ? tr('Keep the plan') : tr('Skip this week');
  const onSecond = undoable ? onUndo : onDismiss;

  return (
    <View
      style={[
        s.card,
        { backgroundColor: C.card, borderColor: C.borderSubtle },
        Shadow.card,
      ]}
    >
      <View style={s.head}>
        <DronaMark size={22} />
        <Text style={[s.kicker, { color: C.textMuted }]}>{kickerFor(card, undoable)}</Text>
      </View>

      <Text style={[s.title, { color: C.foreground }]}>{say(card.title)}</Text>
      <Text style={[s.body, { color: C.textSecondary }]}>{say(card.body)}</Text>

      {card.evidence.length > 0 && (
        <View style={[s.facts, { backgroundColor: C.muted }]}>
          {card.evidence.slice(0, 3).map((e, i) => (
            <View key={e.label} style={s.factWrap}>
              {i > 0 && <View style={[s.factDivider, { backgroundColor: C.borderSubtle }]} />}
              <View style={s.fact}>
                <Text style={[s.factValue, { color: C.foreground }]}>{say(e.value)}</Text>
                <Text style={[s.factLabel, { color: C.textDim }]} numberOfLines={2}>{e.label}</Text>
              </View>
            </View>
          ))}
        </View>
      )}

      <View style={s.actions}>
        <PressableScale
          onPress={isNotice ? onDismiss : onAct}
          style={[s.primary, { backgroundColor: C.foreground }]}
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
        >
          <Text style={[s.primaryText, { color: C.background }]}>{actionLabel}</Text>
        </PressableScale>
        {(!isNotice || undoable) && (
          <PressableScale
            onPress={onSecond}
            style={[s.secondary, { borderColor: C.border }]}
            accessibilityRole="button"
            accessibilityLabel={secondLabel}
          >
            <Text style={[s.secondaryText, { color: C.foreground }]}>{secondLabel}</Text>
          </PressableScale>
        )}
      </View>
    </View>
  );
}

function labelFor(payload: SavedDronaCard['payload']): string {
  switch (payload.action) {
    case 'apply_targets':
      return payload.to_kcal ? tr('Set {to_kcal} kcal', { to_kcal: payload.to_kcal }) : tr('Set the new target');
    case 'log_weight':
      return tr('Log a weigh-in');
    case 'log_food':
      return tr('Log food');
    case 'start_session':
      return tr('See what is due');
    case 'apply_swap':
      return tr('Make it the plan');
    case 'talk':
      return tr('Talk it through');
    default:
      return tr('Open');
  }
}

/** What Drona is doing, in two words, above the title. */
function kickerFor(card: SavedDronaCard, undoable: boolean): string {
  if (undoable) return tr('DRONA ADJUSTED');
  if (card.kind === 'act') return tr('DRONA SUGGESTS');
  if (card.kind === 'notice') return tr('DRONA NOTICED');
  return tr('DRONA ASKS');
}

const s = StyleSheet.create({
  card: {
    borderRadius: Radius.lg,
    borderWidth: 1,
    padding: Spacing.lg,
    gap: Spacing.sm,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xs },
  kicker: { fontSize: FontSize.xs, fontWeight: FontWeight.bold, letterSpacing: 0.6 },
  title: { fontSize: FontSize.lg, lineHeight: 22, fontWeight: FontWeight.bold },
  body: { fontSize: FontSize.base, lineHeight: 21 },
  facts: {
    flexDirection: 'row',
    alignItems: 'stretch',
    borderRadius: Radius.md,
    paddingVertical: Spacing.md,
    marginTop: Spacing.xs,
  },
  factWrap: { flex: 1, flexDirection: 'row', alignItems: 'stretch' },
  factDivider: { width: StyleSheet.hairlineWidth, marginVertical: 2 },
  fact: { flex: 1, alignItems: 'center', paddingHorizontal: Spacing.sm },
  factValue: { fontSize: FontSize.xl, lineHeight: 22, fontWeight: FontWeight.bold },
  factLabel: { fontSize: FontSize.xs, lineHeight: 13, textAlign: 'center', marginTop: 3 },
  actions: { gap: Spacing.sm, marginTop: Spacing.md },
  primary: {
    height: 46,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryText: { fontSize: FontSize.base, fontWeight: FontWeight.bold },
  secondary: {
    height: 46,
    borderRadius: Radius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryText: { fontSize: FontSize.base, fontWeight: FontWeight.semibold },
});
