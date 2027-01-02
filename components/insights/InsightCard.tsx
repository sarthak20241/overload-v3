/**
 * InsightCard — one card in the dashboard's "Coach noticed" strip.
 *
 * Visual language: every card is one quiet tone, and the icon and the short
 * label say what kind it is. Only a warning keeps a colour. A tap anywhere on
 * the card opens Drona with the insight's question.
 */
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Icon, type IconName } from '@/components/ui/Icon';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { Colors, Spacing, Radius, FontSize, FontWeight } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import type { Insight, InsightType } from '@/lib/insights';
import { DronaMark } from '@/components/coach/DronaMark';
import { tr } from '@/lib/i18n';

type Feature = IconName;

const TYPE_STYLE: Record<InsightType, { color: string; icon: Feature; kicker: string }> = {
  victory: { color: Colors.success, icon: 'award', kicker: 'WIN' },
  plateau: { color: Colors.warning, icon: 'bar-chart-2', kicker: 'PLATEAU' },
  warning: { color: '#f97316', icon: 'alert-triangle', kicker: tr('HEADS UP') },
  suggestion: { color: '#3b82f6', icon: 'trending-up', kicker: 'TIP' },
};

export function InsightCard({
  insight,
  width,
  index,
  onAsk,
  onDismiss,
}: {
  insight: Insight;
  width: number;
  index: number;
  onAsk: (insight: Insight) => void;
  onDismiss: (id: string) => void;
}) {
  const { C } = useTheme();
  const ts = TYPE_STYLE[insight.type];
  // Theme-aware accent for the semantic types so the icon + kicker stay legible
  // on the light theme (the bright base colors fail WCAG AA on white).
  // One quiet tone for every card: the words say what kind it is. Only a
  // warning keeps its colour, because that one asks for attention.
  const accent = insight.type === 'warning' ? ts.color : C.textSecondary;
  const icon = (insight.icon as Feature) || ts.icon;
  // "NEW PR" -> "New PR": normal case, like the rest of the app.
  const rawKicker = insight.kicker || ts.kicker;
  const kicker = rawKicker.toLowerCase().replace(/^\w/, (c) => c.toUpperCase()).replace(/\bpr(s?)\b/g, 'PR$1');

  return (
    <Animated.View
      entering={FadeInDown.delay(index * 60).duration(320)}
      style={[styles.card, { width, backgroundColor: C.card, borderColor: C.borderSubtle }]}
    >
      {/* Dismiss sits above the card press target so it can't trigger onAsk. */}
      <TouchableOpacity
        onPress={() => onDismiss(insight.id)}
        style={styles.dismiss}
        hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        accessibilityRole="button"
        accessibilityLabel={tr('Dismiss insight')}
      >
        <Icon name="x" size={13} color={C.textDim} />
      </TouchableOpacity>

      <TouchableOpacity activeOpacity={0.85} onPress={() => onAsk(insight)} style={styles.pressable}>
        {/* Kicker row */}
        <View style={styles.kickerRow}>
          <View style={[styles.iconChip, { backgroundColor: C.muted }]}>
            <Icon name={icon} size={13} color={accent} />
          </View>
          <Text style={[styles.kicker, { color: accent }]}>{kicker}</Text>
        </View>

        {/* The "what" */}
        <Text style={[styles.title, { color: C.foreground }]} numberOfLines={2}>
          {insight.title}
        </Text>

        {/* The "why" */}
        <Text style={[styles.body, { color: C.textMuted }]} numberOfLines={3}>
          {insight.body}
        </Text>

        {/* Deep-dive CTA — always Drona purple. */}
        <View style={styles.ctaRow}>
          <DronaMark size={12} state="static" />
          <Text style={[styles.cta, { color: C.foreground }]}>{tr('Ask Drona AI')}</Text>
          <Icon name="chevron-right" size={13} color={C.textSecondary} />
        </View>
      </TouchableOpacity>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: Radius.xl,
    borderWidth: 1,
    overflow: 'hidden',
    minHeight: 156,
  },
  dismiss: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2,
  },
  pressable: {
    flex: 1,
    padding: Spacing.lg,
    gap: 6,
  },
  kickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 2,
  },
  iconChip: {
    width: 28,
    height: 28,
    borderRadius: Radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  kicker: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.regular,
  },
  title: {
    fontSize: FontSize.lg,
    fontWeight: FontWeight.medium,
    letterSpacing: -0.3,
  },
  body: {
    fontSize: FontSize.sm,
    lineHeight: 18,
    flex: 1,
  },
  ctaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 4,
  },
  cta: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.regular,
  },
});
