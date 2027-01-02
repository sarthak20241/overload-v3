/**
 * SaveMealSheet — turn a parsed meal into a reusable saved meal (a named bundle
 * of foods you re-log whole in one tap).
 *
 * Opened from the row a "Just log it" meal leaves (NameMealRow); a card has its
 * own name box (MealResultScreen). AI-native: the items come straight
 * from what Drona already parsed, so there's no ingredient-by-ingredient form.
 * Portal sheet, matching the other diet sheets.
 */
import { useEffect, useState } from 'react';
import { keyboardCover } from '@/hooks/keyboardCover';
import { View, Text, TextInput, Pressable, TouchableOpacity, StyleSheet, BackHandler, Keyboard, Platform, useWindowDimensions } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '@/components/ui/Icon';
import { Colors, Spacing, Radius, FontSize, FontWeight } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { track } from '@/lib/analytics';
import { Portal } from '@/components/ui/Portal';
import { SheetTextInput } from '@/components/ui/SheetTextInput';
import { useSheetSlide } from '@/hooks/useSheetSlide';
import { SheetView } from '@/components/ui/SheetView';
import { haptics } from '@/lib/haptics';
import { createSavedMeal, type ParsedMealItem } from '@/lib/dietData';
import { NAME_MAX } from '@/lib/nameMeal';
import { useSupabaseClient } from '@/lib/supabase';
import { SheetHandle } from '@/components/ui/SheetHandle';
import { tr } from '@/lib/i18n';

interface Props {
  open: boolean;
  items: ParsedMealItem[];
  onClose: () => void;
  /** The name they gave it. */
  onSaved: (name: string) => void;
}

const r0 = (n: number) => Math.round(n);

export function SaveMealSheet({ open, items, onClose, onSaved }: Props) {
  const { C } = useTheme();
  const insets = useSafeAreaInsets();
  const { height: winH } = useWindowDimensions();
  const supabase = useSupabaseClient();

  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  const { mounted, slide } = useSheetSlide(open);
  const [kbHeight, setKbHeight] = useState(0);

  useEffect(() => {
    if (!open) { setKbHeight(0); return; }
    const showEvt = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvt = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvt, (e) => setKbHeight(keyboardCover(e)));
    const hideSub = Keyboard.addListener(hideEvt, () => setKbHeight(0));
    // The food box keeps its keyboard up when the card's bookmark is tapped,
    // and no show event fires for a keyboard that is already open, so the
    // sheet would sit behind it. Drop it; a tap on the name brings it back.
    Keyboard.dismiss();
    return () => { showSub.remove(); hideSub.remove(); };
  }, [open]);

  useEffect(() => {
    if (open) {
      setName('');
      setBusy(false);
    }
  }, [open, items]);

  useEffect(() => {
    if (!open) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { onClose(); return true; });
    return () => sub.remove();
  }, [open, onClose]);

  if (!mounted) return <Portal>{null}</Portal>;

  const total = items.reduce(
    (a, it) => ({ kcal: a.kcal + it.kcal, p: a.p + it.protein_g }),
    { kcal: 0, p: 0 },
  );

  const onSave = async () => {
    const trimmed = name.trim();
    if (!supabase || busy) { onClose(); return; }
    if (!trimmed) { haptics.warning(); return; } // don't persist a blank-named meal
    setBusy(true);
    haptics.selection();
    const { error } = await createSavedMeal(supabase, {
      name: trimmed,
      kind: 'meal',
      servings: 1,
      serving_label: null,
      items,
    });
    setBusy(false);
    if (error) { haptics.warning(); return; }
    track('saved_meal_saved', { mode: 'create', source: 'after_add', item_count: items.length, kcal: Math.round(total.kcal) });
    onSaved(trimmed);
  };

  return (
    <Portal>
      <View collapsable={false} style={s.backdrop} pointerEvents={open ? 'auto' : 'none'}>
        {open && (
          <Animated.View
            entering={FadeIn.duration(200)}
            exiting={FadeOut.duration(150)}
            style={[StyleSheet.absoluteFill, { backgroundColor: C.overlay }]}
          >
            <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
          </Animated.View>
        )}
        <SheetView
          slide={slide}
          style={[s.sheet, {
            backgroundColor: C.elevated,
            // The keyboard covers the home indicator, so reserving its inset
            // while the keyboard is up just leaves dead space under the button.
            paddingBottom: kbHeight > 0 ? Spacing.md : insets.bottom + Spacing.md,
            marginBottom: kbHeight,
            maxHeight: (winH - kbHeight) * 0.9,
          }]}
        >
          <Pressable style={{ flexShrink: 1 }}>
            <SheetHandle style={[s.handle, { backgroundColor: C.handle }]} onClose={onClose} />

            <View style={s.header}>
              <View style={{ flex: 1 }}>
                <Text style={[s.title, { color: C.foreground }]}>{tr('Name this meal')}</Text>
                <Text style={[s.subtitle, { color: C.mutedFg }]}>{tr('Next time, just say the name and I log it.')}</Text>
              </View>
              <TouchableOpacity onPress={onClose} style={[s.closeBtn, { backgroundColor: C.closeBtn }]} accessibilityLabel={tr('Close')}>
                <Icon name="x" size={15} color={C.foreground} />
              </TouchableOpacity>
            </View>

            {/* Name */}
            <View style={[s.field, { borderColor: C.borderSubtle }]}>
              <Text style={[s.fieldLabel, { color: C.textSecondary }]}>{tr('Name')}</Text>
              <SheetTextInput
                style={[s.nameInput, { color: C.foreground, backgroundColor: C.muted }]}
                value={name}
                onChangeText={setName}
                placeholder={tr('Like: gym shake')}
                placeholderTextColor={C.textDim}
                maxLength={NAME_MAX}
                returnKeyType="done"
                accessibilityLabel={tr('Name')}
              />
            </View>

            <Text style={[s.summary, { color: C.textMuted }]}>
              {(items.length === 1 ? tr('{kcal} kcal · {p} g protein · {n} item', { kcal: r0(total.kcal), p: r0(total.p), n: items.length }) : tr('{kcal} kcal · {p} g protein · {n} items', { kcal: r0(total.kcal), p: r0(total.p), n: items.length }))}
            </Text>

            <Pressable onPress={onSave} disabled={busy || !name.trim()} style={[[s.saveBtn, { backgroundColor: C.accent }], { opacity: busy || !name.trim() ? 0.5 : 1 }]}>
              <Icon name="bookmark" size={15} color={C.primaryFg} />
              <Text style={[s.saveTxt, { color: C.primaryFg }]}>{busy ? tr('Saving...') : tr('Save')}</Text>
            </Pressable>
          </Pressable>
        </SheetView>
      </View>
    </Portal>
  );
}

const s = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: Radius.xxl, borderTopRightRadius: Radius.xxl, paddingHorizontal: Spacing.xl, paddingTop: Spacing.sm },
  handle: { width: 40, height: 4, borderRadius: 2, alignSelf: 'center', marginBottom: Spacing.md },
  header: { flexDirection: 'row', alignItems: 'center', marginBottom: Spacing.md },
  title: { fontSize: FontSize.xl, fontWeight: FontWeight.black },
  subtitle: { fontSize: FontSize.sm, marginTop: 2 },
  closeBtn: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },

  field: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, paddingVertical: Spacing.md, borderTopWidth: StyleSheet.hairlineWidth },
  fieldLabel: { fontSize: FontSize.base, fontWeight: FontWeight.medium, width: 56 },
  nameInput: { flex: 1, borderRadius: Radius.sm, paddingVertical: 9, paddingHorizontal: 12, fontSize: FontSize.base, fontWeight: FontWeight.medium },

  summary: { fontSize: FontSize.sm, marginTop: Spacing.md, fontVariant: ['tabular-nums'] },
  saveBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: Colors.primary, borderRadius: Radius.md, paddingVertical: 14, marginTop: Spacing.lg },
  saveTxt: { fontSize: FontSize.base, color: Colors.primaryFg, fontWeight: FontWeight.bold },
});
