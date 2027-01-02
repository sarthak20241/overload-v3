import React, { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { initialWindowMetrics, SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Icon } from '@/components/ui/Icon';
import { FontSize, FontWeight, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { DRONA_APPROVAL_OPTIONS, type DronaApprovalMode } from '@/lib/dronaApproval';
import { tr } from '@/lib/i18n';

export function DronaChatSettings({ mode, ready, onChange, onClose }: {
  mode: DronaApprovalMode;
  ready: boolean;
  onChange: (mode: DronaApprovalMode) => Promise<void>;
  onClose: () => void;
}) {
  const { C } = useTheme();
  const [error, setError] = useState(false);

  return (
    <Modal animationType="fade" onRequestClose={onClose} presentationStyle="overFullScreen">
      <SafeAreaProvider initialMetrics={initialWindowMetrics}>
        <SafeAreaView style={[styles.page, { backgroundColor: C.background }]}>
          <View style={[styles.header, { borderBottomColor: C.borderSubtle }]}>
            <Pressable accessibilityRole="button" accessibilityLabel={tr('Back to Drona chat')}
              onPress={onClose} style={[styles.back, { backgroundColor: C.muted }]}>
              <Icon name="arrow-left" size={18} color={C.foreground} />
            </Pressable>
            <Text accessibilityRole="header" style={[styles.title, { color: C.foreground }]}>{tr('Drona chat settings')}</Text>
          </View>
          <ScrollView contentContainerStyle={styles.content}>
            <Text accessibilityRole="header" style={[styles.section, { color: C.foreground }]}>{tr('Action approvals')}</Text>
            <View accessibilityRole="radiogroup" accessibilityLabel={tr('Action approvals')} style={styles.options}>
              {DRONA_APPROVAL_OPTIONS.map((option) => {
                const selected = mode === option.mode;
                return (
                  <Pressable
                    key={option.mode}
                    accessibilityRole="radio"
                    accessibilityLabel={option.label}
                    accessibilityHint={option.detail}
                    accessibilityState={{ checked: selected, disabled: !ready }}
                    disabled={!ready}
                    onPress={() => {
                      setError(false);
                      void onChange(option.mode).catch(() => setError(true));
                    }}
                    style={[styles.row, {
                      backgroundColor: selected ? C.muted : C.card,
                      borderColor: selected ? C.accent : C.borderSubtle,
                    }]}
                  >
                    <View style={styles.optionText}>
                      <Text style={[styles.label, { color: C.foreground }]}>{option.label}</Text>
                      <Text style={[styles.detail, { color: C.textMuted }]}>{option.detail}</Text>
                    </View>
                    <Icon name={selected ? 'check-circle' : 'circle'} size={21}
                      color={selected ? C.accentText : C.textMuted} />
                  </Pressable>
                );
              })}
            </View>
            <Text style={[styles.detail, { color: C.textMuted }]}>
              {tr('Deletions, purchases, account changes, and device permissions always need your confirmation. This preference applies to new requests on this device.')}
            </Text>
            {error && <Text accessibilityRole="alert" style={[styles.detail, { color: C.foreground }]}>
              {tr('Couldn’t save your preference. Always Ask is active for this chat.')}
            </Text>}
          </ScrollView>
        </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  header: {
    flexDirection: 'row', alignItems: 'center', gap: 12, padding: Spacing.lg, borderBottomWidth: 1,
  },
  back: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  title: { flexShrink: 1, fontSize: FontSize.lg, fontWeight: FontWeight.bold },
  content: { padding: Spacing.lg, gap: Spacing.md },
  section: { fontSize: FontSize.lg, fontWeight: FontWeight.bold },
  options: { gap: 10 },
  row: {
    flexDirection: 'row', alignItems: 'center', minHeight: 70, gap: Spacing.md,
    padding: Spacing.md, borderWidth: 1, borderRadius: Radius.lg,
  },
  optionText: { flex: 1, gap: 4 },
  label: { fontSize: FontSize.base, fontWeight: FontWeight.bold },
  detail: { fontSize: FontSize.sm, lineHeight: 20 },
});
