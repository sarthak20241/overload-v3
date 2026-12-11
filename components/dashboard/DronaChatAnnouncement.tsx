import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { DronaMark } from '@/components/coach/DronaMark';
import { Icon } from '@/components/ui/Icon';
import { Radius, Spacing, FontSize, FontWeight } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';

const dismissalKey = (userId: string) => `drona_chat_actions_announcement_202612::${userId}`;

export function DronaChatAnnouncement({ userId, onOpen, bottomSpace }: { userId: string; onOpen: () => void; bottomSpace: number }) {
  const { C } = useTheme();
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    let active = true;
    void AsyncStorage.getItem(dismissalKey(userId)).then(
      (dismissed) => { if (active) setVisible(dismissed !== '1'); },
      () => { if (active) setVisible(true); },
    );
    return () => { active = false; };
  }, [userId]);

  if (!visible) return null;
  const dismiss = () => {
    setVisible(false);
    void AsyncStorage.setItem(dismissalKey(userId), '1').catch(() => {});
  };

  return (
    <View style={[styles.card, { backgroundColor: C.card, borderColor: C.primaryBorder, marginBottom: bottomSpace }]}>
      <View style={[styles.icon, { backgroundColor: C.muted }]}>
        <DronaMark size={22} state="idle" />
      </View>
      <View style={styles.content}>
        <Text accessibilityRole="header" style={[styles.title, { color: C.foreground }]}>Do more right in Drona chat</Text>
        <Text style={[styles.body, { color: C.textMuted }]}>
          Edit finished workouts, log meals, and make changes to your training and nutrition. Set how Drona handles changes in chat settings.
        </Text>
        <Pressable accessibilityRole="button" onPress={onOpen} style={styles.open}>
          <Text style={[styles.action, { color: C.accentText }]}>Open Drona chat</Text>
          <Icon name="arrow-up-right" size={15} color={C.accentText} />
        </Pressable>
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel="Dismiss Drona chat announcement" onPress={dismiss} style={styles.close}>
        <Icon name="x" size={17} color={C.textMuted} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'flex-start', padding: Spacing.md, marginHorizontal: Spacing.xl, gap: 10, borderWidth: 1, borderRadius: Radius.lg },
  icon: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center', borderRadius: Radius.md },
  content: { flex: 1, paddingTop: 2 },
  title: { fontSize: FontSize.md, fontWeight: FontWeight.bold },
  body: { fontSize: FontSize.sm, lineHeight: 19, marginTop: 5 },
  action: { fontSize: FontSize.sm, fontWeight: FontWeight.bold },
  open: { minHeight: 44, flexDirection: 'row', gap: 6, alignItems: 'center', alignSelf: 'flex-start' },
  close: { minWidth: 44, minHeight: 44, marginTop: -4, marginRight: -4, alignItems: 'center', justifyContent: 'center' },
});
