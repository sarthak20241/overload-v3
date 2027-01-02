/**
 * An empty chart that shows what it will look like: example data, faded, with
 * an "Example" tag on it, and under it one line on how to fill it. Used on
 * Analytics for a section with nothing logged yet (data: lib/sampleCharts.ts).
 *
 * The example takes no touches and is hidden from screen readers, so nobody
 * can read its numbers as their own.
 */
import type { ReactNode } from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { FontSize, FontWeight, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { tr } from '@/lib/i18n';

interface Props {
  children: ReactNode;
  /** How to fill this chart. Leave out on a small tile: the tag is enough. */
  hint?: string;
  action?: { label: string; onPress: () => void };
  /** The user's own data is still being read: keep the room, draw nothing. */
  pending?: boolean;
}

export function SampleChart({ children, hint, action, pending }: Props) {
  const { C, mode } = useTheme();
  return (
    <View
      style={pending && styles.pending}
      pointerEvents={pending ? 'none' : 'auto'}
      accessibilityElementsHidden={pending}
      importantForAccessibility={pending ? 'no-hide-descendants' : 'auto'}
    >
      <View>
        <View
          // The light theme's pale greys need more ink to be seen on a white card.
          style={{ opacity: mode === 'light' ? 0.45 : 0.3 }}
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          {children}
        </View>
        <View style={[styles.tag, { backgroundColor: C.muted }]} pointerEvents="none">
          <Text style={[styles.tagText, { color: C.textMuted }]} maxFontSizeMultiplier={1.3}>{tr('Example')}</Text>
        </View>
      </View>
      {(hint || action) && (
        <View style={styles.foot}>
          {hint ? <Text style={[styles.hint, { color: C.textMuted }]}>{hint}</Text> : null}
          {action && (
            <TouchableOpacity
              onPress={action.onPress}
              style={[styles.action, { backgroundColor: C.muted }]}
              hitSlop={8}
              accessibilityRole="button"
            >
              <Text style={[styles.actionText, { color: C.accentText }]} maxFontSizeMultiplier={1.3}>{action.label}</Text>
            </TouchableOpacity>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  pending: { opacity: 0 },
  tag: { position: 'absolute', top: 0, left: 0, paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999 },
  tagText: { fontSize: 10, fontWeight: FontWeight.medium },
  foot: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, marginTop: Spacing.md },
  hint: { flex: 1, fontSize: FontSize.sm, lineHeight: 18 },
  action: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: Radius.md },
  actionText: { fontSize: FontSize.sm, fontWeight: FontWeight.semibold },
});
