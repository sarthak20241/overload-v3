/**
 * The parts of the two-sided paywall (app/upgrade.tsx). Design approved by the
 * owner 2026-11-12, see .planning/connect-plan-paywall.md section 3:
 *
 *   - flat background, no glow
 *   - STRONG glass on the example chat card only (sheen, bright top and left
 *     edges, soft shadow): it is the hero
 *   - QUIET glass on the switch, the feature tiles or icon circles, and the
 *     price boxes (light fill, thin edge, faint top highlight)
 *   - white icons; the softer lime only on the goal bar, the selected price
 *     outline and the button
 *
 * No live blur: there is nothing behind the cards to blur. Every colour comes
 * from the theme mode, so the light theme gets the same look with dark ink.
 */
import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Icon } from '@/components/ui/Icon';
import { FontFamily } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import {
  PERIOD_LABEL,
  priceBox,
  SIDE_LABEL,
  sideFeatures,
  type PaywallLayout,
  type PaywallPeriod,
  type PaywallSide,
  type StorePrice,
} from '@/lib/paywallPlans';

/** This screen's highlight on dark. It was a lime; it is white now, like the app's main buttons. */
export const PAYWALL_LIME = '#ffffff';

/** Glass tones for the current theme: white tints on dark, ink tints on light. */
export function useGlass() {
  const { mode, C } = useTheme();
  const dark = mode === 'dark';
  const tint = (a: number) => (dark ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${a})`);
  return {
    dark,
    C,
    quietFill: tint(dark ? 0.055 : 0.035),
    quietEdge: tint(dark ? 0.11 : 0.08),
    quietTop: tint(dark ? 0.08 : 0.04),
    strongFrom: tint(dark ? 0.15 : 0.06),
    strongTo: tint(dark ? 0.04 : 0.015),
    strongEdge: tint(dark ? 0.16 : 0.1),
    strongEdgeLit: tint(dark ? 0.34 : 0.16),
    selectedPill: tint(dark ? 0.12 : 0.07),
    bubbleMine: tint(dark ? 0.2 : 0.08),
    // The coach's words are the point of the card: a light glass bubble that
    // lifts off the card, not a dark one that sinks into it.
    bubbleTheirs: dark ? 'rgba(255,255,255,0.24)' : 'rgba(255,255,255,0.9)',
    bubbleEdge: dark ? 'rgba(255,255,255,0.30)' : 'rgba(20,30,60,0.08)',
    track: dark ? 'rgba(0,0,0,0.35)' : 'rgba(0,0,0,0.08)',
    lime: dark ? PAYWALL_LIME : '#111112',
    /** Text and icons on a lime fill. */
    onLime: dark ? '#000000' : '#ffffff',
    dashed: tint(dark ? 0.14 : 0.14),
  };
}

// ── Switch ──────────────────────────────────────────────────────────────────

export function PlanSwitch({ side, onChange, disabled }: {
  side: PaywallSide;
  onChange: (s: PaywallSide) => void;
  disabled?: boolean;
}) {
  const g = useGlass();
  return (
    <View
      accessibilityRole="tablist"
      style={[s.switch, { backgroundColor: g.quietFill, borderColor: g.quietEdge, borderTopColor: g.quietTop }]}
    >
      {(['drona', 'own_ai'] as PaywallSide[]).map((k) => {
        const on = side === k;
        return (
          <TouchableOpacity
            key={k}
            accessibilityRole="tab"
            accessibilityState={{ selected: on, disabled }}
            disabled={disabled}
            onPress={() => onChange(k)}
            // The pill is 36 tall; the slop stays inside the switch's
            // 3 px padding (Android drops touches outside the parent).
            hitSlop={{ top: 3, bottom: 3 }}
            style={[s.switchItem, on && { backgroundColor: g.selectedPill }]}
          >
            <Text
              style={[
                s.switchText,
                { color: on ? g.C.foreground : g.C.textSecondary },
                on && { fontFamily: FontFamily.onboardingHeading },
              ]}
            >
              {SIDE_LABEL[k]}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

// ── Example chat card (the hero, strong glass) ──────────────────────────────

/** A chat bubble inside a GlassCard. Also used by the connector screen. */
export function Bubble({ text, mine, roomy }: { text: string; mine?: boolean; roomy?: boolean }) {
  const g = useGlass();
  return (
    <View style={[s.bubbleRow, { justifyContent: mine ? 'flex-end' : 'flex-start' }]}>
      <View style={[s.bubble, roomy && r.bubble, { backgroundColor: mine ? g.bubbleMine : g.bubbleTheirs, borderColor: mine ? 'transparent' : g.bubbleEdge }]}>
        <Text style={[s.bubbleText, roomy && r.bubbleText, { color: g.C.foreground }]}>{text}</Text>
      </View>
    </View>
  );
}

/** The strong glass card (sheen, lit top and left edges, soft shadow). */
export function GlassCard({ children, roomy }: { children: React.ReactNode; roomy?: boolean }) {
  const g = useGlass();
  return (
    <View style={[s.heroShadow, !g.dark && s.heroShadowLight]}>
      <LinearGradient
        colors={[g.strongFrom, g.strongTo]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[
          s.hero,
          roomy && r.hero,
          {
            borderColor: g.strongEdge,
            borderTopColor: g.strongEdgeLit,
            borderLeftColor: g.strongEdgeLit,
          },
        ]}
      >
        {children}
      </LinearGradient>
    </View>
  );
}

/** The small grey line above the bubbles ("In your ChatGPT"). */
export function GlassCaption({ text }: { text: string }) {
  const g = useGlass();
  return <Text style={[s.caption, { color: g.C.textMuted }]}>{text}</Text>;
}

/** `roomy`: the bigger type and spacing for a tall phone (the paywall sets it). */
export function ExampleCard({ side, roomy }: { side: PaywallSide; roomy?: boolean }) {
  const g = useGlass();
  return (
    <GlassCard roomy={roomy}>
      {side === 'drona' ? (
        <>
          {/* An example of Drona's weekly card. It must stay true to the
              app: Drona proposes a change and the user approves it. */}
          <View style={[s.goalRow, roomy && r.goalRow]}>
            <Text style={[s.goalLabel, roomy && r.goalText, { color: g.C.textSecondary }]}>Your goal</Text>
            <Text style={[s.goalValue, roomy && r.goalText, { color: g.C.foreground }]}>72 kg by Mar 3</Text>
          </View>
          <View style={[s.goalTrack, roomy && r.goalTrack, { backgroundColor: g.track }]}>
            <View style={[s.goalFill, { backgroundColor: g.lime }]} />
          </View>
          <Text style={[s.caption, roomy && r.caption, { color: g.C.textMuted }]}>Drona AI</Text>
          <Bubble roomy={roomy} text="You ate 900 calories extra this week. I drafted next week for you. Approve it and you still reach 72 kg by Mar 3." />
        </>
      ) : (
        <>
          <Text style={[s.caption, roomy && r.caption, { color: g.C.textMuted }]}>In your ChatGPT</Text>
          <Bubble roomy={roomy} mine text="I ate 2 eggs and toast" />
          <Bubble roomy={roomy} text="Saved to Overload. 310 calories." />
          <Bubble roomy={roomy} mine text="How was my protein this week?" />
          <Bubble roomy={roomy} text="Low on 4 of 7 days." />
        </>
      )}
    </GlassCard>
  );
}

// ── Features: A = tiles, B = icon list ──────────────────────────────────────

export function Features({ side, layout, roomy }: { side: PaywallSide; layout: PaywallLayout; roomy?: boolean }) {
  const g = useGlass();
  const items = sideFeatures(side);
  if (layout === 'list') {
    return (
      <View style={s.list}>
        {items.map((f, i) => (
          <View
            key={f.label}
            style={[s.listRow, roomy && r.listRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: g.quietEdge }]}
            accessible
            accessibilityLabel={f.included ? f.label : `${f.label}, not included`}
          >
            <View
              style={[
                s.listMark,
                f.included
                  ? { backgroundColor: g.quietFill, borderColor: g.quietEdge, borderTopColor: g.quietTop }
                  : { borderColor: g.dashed, borderStyle: 'dashed' },
              ]}
            >
              <Icon name={f.included ? f.icon : 'lock'} size={12} color={f.included ? g.C.foreground : g.C.textMuted} />
            </View>
            <Text style={[s.listText, roomy && r.listText, { color: f.included ? g.C.foreground : g.C.textMuted }]}>{f.label}</Text>
          </View>
        ))}
      </View>
    );
  }
  return (
    <View style={[s.tiles, roomy && r.tiles]}>
      {items.map((f) => (
        <View
          key={f.label}
          accessible
          accessibilityLabel={f.included ? f.label : `${f.label}, not included`}
          style={[
            s.tile,
            roomy && r.tile,
            f.included
              ? { backgroundColor: g.quietFill, borderColor: g.quietEdge, borderTopColor: g.quietTop }
              : { borderColor: g.dashed, borderStyle: 'dashed' },
          ]}
        >
          <Icon name={f.included ? f.icon : 'lock'} size={roomy ? 16 : 14} color={f.included ? g.C.foreground : g.C.textMuted} />
          <Text
            numberOfLines={3}
            style={[s.tileText, roomy && r.tileText, { color: f.included ? g.C.foreground : g.C.textMuted }]}
          >
            {f.label}
          </Text>
        </View>
      ))}
    </View>
  );
}

// ── Price boxes ─────────────────────────────────────────────────────────────

export function PriceBoxes({ periods, prices, selected, onSelect, disabled, roomy }: {
  periods: readonly PaywallPeriod[];
  /** Store price per period; a missing one hides that box. */
  prices: Partial<Record<PaywallPeriod, StorePrice>>;
  selected: PaywallPeriod;
  onSelect: (p: PaywallPeriod) => void;
  disabled?: boolean;
  roomy?: boolean;
}) {
  const g = useGlass();
  // The words in each box (per month, save tag, struck price) come from
  // lib/paywallPlans.ts priceBox. A struck price shows only with a real
  // store offer.
  const shown = periods.flatMap((p) => {
    const box = priceBox(p, prices);
    return box ? [{ p, box }] : [];
  });
  return (
    <View style={[s.prices, roomy && r.prices]} accessibilityRole="radiogroup">
      {shown.map(({ p, box }) => {
        const on = selected === p;
        const said = [
          PERIOD_LABEL[p],
          box.struck ? `${box.main}, was ${box.struck}` : box.main,
          box.note?.replace('/mo', ' a month'),
          box.tag?.toLowerCase(),
        ].filter(Boolean).join(', ');
        return (
          <TouchableOpacity
            key={p}
            accessibilityRole="radio"
            accessibilityState={{ selected: on, disabled }}
            accessibilityLabel={said}
            disabled={disabled}
            onPress={() => onSelect(p)}
            style={[
              s.price,
              roomy && r.price,
              { backgroundColor: g.quietFill, borderColor: on ? g.lime : g.quietEdge },
              on && s.priceOn,
            ]}
          >
            {box.tag && (
              <View style={[s.priceTag, { backgroundColor: g.lime }]}>
                <Text style={[s.priceTagText, { color: g.onLime }]} numberOfLines={1}>{box.tag}</Text>
              </View>
            )}
            <Text style={[s.priceLabel, roomy && r.priceSmall, { color: g.C.textSecondary }]}>{PERIOD_LABEL[p]}</Text>
            <View style={s.priceRow}>
              {box.struck && (
                <Text style={[s.priceStruck, { color: g.C.textMuted }]} numberOfLines={1}>
                  {box.struck}
                </Text>
              )}
              <Text style={[s.priceValue, roomy && r.priceValue, { color: g.C.foreground }]} numberOfLines={1} adjustsFontSizeToFit>
                {box.main}
              </Text>
            </View>
            {box.note && (
              <Text style={[s.priceNote, roomy && r.priceSmall, { color: g.C.textSecondary }]} numberOfLines={1}>{box.note}</Text>
            )}
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

// One radius for the hero card's shadow wrapper and its gradient.
const HERO_RADIUS = 16;

const s = StyleSheet.create({
  // Compact scale (2026-11-21): the paywall and the connect screen
  // (app/connect-ai.tsx) both use these, so both fit above their button.
  switch: { flexDirection: 'row', borderRadius: 11, borderWidth: 1, padding: 3 },
  switchItem: { flex: 1, minHeight: 36, alignItems: 'center', justifyContent: 'center', borderRadius: 8 },
  switchText: { fontSize: 13, fontFamily: FontFamily.onboardingBody },

  heroShadow: {
    borderRadius: HERO_RADIUS,
    shadowColor: '#000',
    shadowOpacity: 0.55,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 10 },
    elevation: 8,
  },
  heroShadowLight: { shadowOpacity: 0.12 },
  hero: { borderRadius: HERO_RADIUS, borderWidth: 1, paddingHorizontal: 12, paddingTop: 10, paddingBottom: 5, overflow: 'hidden' },
  goalRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 },
  goalLabel: { fontSize: 12, fontFamily: FontFamily.onboardingBody },
  goalValue: { fontSize: 12, fontFamily: FontFamily.onboardingHeading },
  goalTrack: { height: 5, borderRadius: 3, marginBottom: 10, overflow: 'hidden' },
  goalFill: { width: '62%', height: 5, borderRadius: 3 },
  caption: { fontSize: 11, marginBottom: 6, fontFamily: FontFamily.onboardingBody },
  bubbleRow: { flexDirection: 'row', marginBottom: 5 },
  bubble: { maxWidth: '86%', borderRadius: 12, paddingHorizontal: 10, paddingVertical: 4, borderWidth: StyleSheet.hairlineWidth },
  bubbleText: { fontSize: 13, lineHeight: 17, fontFamily: FontFamily.onboardingBody },

  tiles: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 6 },
  tile: {
    width: '31.5%',
    minHeight: 60,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 5,
    paddingVertical: 6,
    gap: 4,
  },
  tileText: { fontSize: 11, lineHeight: 14, textAlign: 'center', fontFamily: FontFamily.onboardingBody },

  list: { paddingHorizontal: 2 },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 },
  listMark: { width: 24, height: 24, borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  listText: { fontSize: 13, fontFamily: FontFamily.onboardingBody, flexShrink: 1 },

  prices: { flexDirection: 'row', gap: 6 },
  price: { flex: 1, minHeight: 48, borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 6, paddingHorizontal: 4 },
  priceOn: { borderWidth: 1.5 },
  priceLabel: { fontSize: 11, fontFamily: FontFamily.onboardingBody },
  priceValue: { fontSize: 15, marginTop: 1, fontFamily: FontFamily.onboardingHeading },
  priceRow: { flexDirection: 'row', alignItems: 'baseline', gap: 5, maxWidth: '100%' },
  priceStruck: { fontSize: 12, textDecorationLine: 'line-through', fontFamily: FontFamily.onboardingBody },
  priceNote: { fontSize: 11, marginTop: 1, fontFamily: FontFamily.onboardingBody },
  // Sits on the box's top edge, so the box keeps its height.
  priceTag: { position: 'absolute', top: -8, alignSelf: 'center', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 1 },
  priceTagText: { fontSize: 9, letterSpacing: 0.5, color: '#0b0b0b', fontFamily: FontFamily.onboardingHeading },
});

// The roomy scale: a tall phone has spare height on the paywall, so the type
// and the boxes grow into it. The compact scale above stays for short phones
// and for the connect screen.
const r = StyleSheet.create({
  hero: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 7 },
  goalRow: { marginBottom: 8 },
  goalText: { fontSize: 14 },
  goalTrack: { marginBottom: 14 },
  caption: { fontSize: 12, marginBottom: 8 },
  bubble: { maxWidth: '94%', borderRadius: 14, paddingHorizontal: 12, paddingVertical: 6 },
  bubbleText: { fontSize: 14, lineHeight: 19 },
  tiles: { rowGap: 8 },
  tile: { minHeight: 60, borderRadius: 14, paddingVertical: 6, gap: 5 },
  tileText: { fontSize: 12, lineHeight: 16 },
  listRow: { paddingVertical: 9 },
  listText: { fontSize: 15 },
  prices: { gap: 8 },
  price: { minHeight: 56, borderRadius: 14, paddingVertical: 8 },
  priceSmall: { fontSize: 12 },
  priceValue: { fontSize: 18, marginTop: 2 },
});
