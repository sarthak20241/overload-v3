/** The bottom sheet the progress photo screens share: slide, dim, back button, keyboard lift. */
import { useEffect, useState, type ReactNode } from 'react';
import { BackHandler, Keyboard, Platform, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Portal } from '@/components/ui/Portal';
import { SheetHandle } from '@/components/ui/SheetHandle';
import { SheetView } from '@/components/ui/SheetView';
import { keyboardCover } from '@/hooks/keyboardCover';
import { useSheetSlide } from '@/hooks/useSheetSlide';
import { useTheme } from '@/hooks/useTheme';
import { Radius, Spacing } from '@/constants/theme';
import { tr } from '@/lib/i18n';

export function ProgressSheet({ visible, onClose, children }: { visible: boolean; onClose: () => void; children: ReactNode }) {
  const { C } = useTheme();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const { mounted, slide } = useSheetSlide(visible);
  const [kb, setKb] = useState(0);
  useEffect(() => {
    if (!visible) { setKb(0); return; }
    const ios = Platform.OS === 'ios';
    const subs = [
      BackHandler.addEventListener('hardwareBackPress', () => { onClose(); return true; }),
      Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', (e) => setKb(keyboardCover(e))),
      Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () => setKb(0)),
    ];
    return () => subs.forEach((x) => x.remove());
  }, [visible, onClose]);
  return (
    <Portal>
      {mounted && (
        <View collapsable={false} style={s.root} pointerEvents={visible ? 'auto' : 'none'}>
          {visible && <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: C.overlay }]} onPress={onClose} accessibilityLabel={tr('Close')} />}
          <SheetView slide={slide} style={[s.sheet, { backgroundColor: C.elevated, marginBottom: kb, maxHeight: (height - kb) * 0.92, paddingBottom: kb ? Spacing.md : insets.bottom + Spacing.md }]}>
            <SheetHandle style={[s.handle, { backgroundColor: C.handle }]} onClose={onClose} />
            <ScrollView style={s.scroll} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              {children}
            </ScrollView>
          </SheetView>
        </View>
      )}
    </Portal>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: Radius.xxl, borderTopRightRadius: Radius.xxl, paddingTop: Spacing.sm },
  handle: { width: 40, height: 4, borderRadius: 2, alignSelf: 'center', marginBottom: Spacing.md },
  scroll: { flexGrow: 0, flexShrink: 1 },
  content: { paddingHorizontal: Spacing.xl },
});
