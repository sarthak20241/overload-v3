/**
 * SavedMealsSheet — the user's saved meals, one tap to log.
 *
 * Opened from the nutrition header. Each row logs into the current-time meal
 * section (the user can move it afterwards via the entry sheet). A MEAL logs
 * its whole bundle; a RECIPE logs one serving. This is the retention payoff of
 * P3: track the same custom thing daily without re-typing it. Portal sheet.
 */
import { useEffect, useState, useCallback } from 'react';
import { View, Text, Pressable, TouchableOpacity, ScrollView, StyleSheet, BackHandler, Keyboard } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '@/components/ui/Icon';
import { Colors, Spacing, Radius, FontSize, FontWeight, LetterSpacing } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { track } from '@/lib/analytics';
import { Portal } from '@/components/ui/Portal';
import { haptics } from '@/lib/haptics';
import { listSavedMeals, logSavedMeal, deleteSavedMeal, type SavedMeal } from '@/lib/dietData';
import { useSupabaseClient } from '@/lib/supabase';
import type { MealType } from '@/lib/foods';
import { SheetHandle } from '@/components/ui/SheetHandle';
import { SheetSlide } from '@/components/ui/SheetSlide';
import { tr } from '@/lib/i18n';

interface Props {
  open: boolean;
  defaultMeal: MealType;      // current-time section to log into
  mealLabel: string;          // e.g. "Lunch", for the button label
  onClose: () => void;
  onLogged: () => void;       // reload the day view
}

const r0 = (n: number) => Math.round(n);

export function SavedMealsSheet({ open, defaultMeal, mealLabel, onClose, onLogged }: Props) {
  const { C } = useTheme();
  const insets = useSafeAreaInsets();
  const supabase = useSupabaseClient();

  const [meals, setMeals] = useState<SavedMeal[] | null>(null); // null = loading
  const [flash, setFlash] = useState<string | null>(null);      // id just logged
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!supabase) { setMeals([]); return; }
    setMeals(await listSavedMeals(supabase));
  }, [supabase]);

  useEffect(() => { if (open) { setMeals(null); setFlash(null); void load(); } }, [open, load]);

  // The header bookmark doesn't blur the food box, so its keyboard would stay
  // up and cover the bottom of this sheet. Nothing here takes typing.
  useEffect(() => { if (open) Keyboard.dismiss(); }, [open]);

  useEffect(() => {
    if (!open) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { onClose(); return true; });
    return () => sub.remove();
  }, [open, onClose]);

  if (!open) return <Portal>{null}</Portal>;

  const onLog = async (m: SavedMeal) => {
    if (!supabase || busyId) return;
    setBusyId(m.id);
    haptics.success();
    const { error } = await logSavedMeal(supabase, m, defaultMeal, 1, undefined, 'saved_sheet');
    setBusyId(null);
    if (error) { haptics.warning(); return; }
    onLogged();
    setFlash(m.id);
    setTimeout(() => setFlash((f) => (f === m.id ? null : f)), 1600);
  };

  const onDelete = async (m: SavedMeal) => {
    if (!supabase || busyId) return;
    setBusyId(m.id);
    haptics.warning();
    const { error } = await deleteSavedMeal(supabase, m.id);
    setBusyId(null);
    if (error) { haptics.warning(); return; } // don't reload; the row would just reappear
    track('saved_meal_deleted', { kind: m.kind, item_count: m.items.length });
    void load();
  };

  return (
    <Portal>
      <Pressable style={[s.backdrop, { backgroundColor: C.overlay }]} onPress={onClose}>
        <SheetSlide outMs={180}>
          <View
            style={[s.sheet, { backgroundColor: C.elevated, paddingBottom: insets.bottom + Spacing.md }]}
          >
            <Pressable style={{ flexShrink: 1 }}>
              <SheetHandle style={[s.handle, { backgroundColor: C.handle }]} onClose={onClose} />
              <View style={s.header}>
                <View style={{ flex: 1 }}>
                  <Text style={[s.title, { color: C.foreground }]}>{tr('Saved')}</Text>
                  <Text style={[s.subtitle, { color: C.mutedFg }]}>{tr('Tap to log into {mealLabel}', { mealLabel })}</Text>
                </View>
                <TouchableOpacity onPress={onClose} style={[s.closeBtn, { backgroundColor: C.closeBtn }]} accessibilityLabel={tr('Close')}>
                  <Icon name="x" size={15} color={C.foreground} />
                </TouchableOpacity>
              </View>

              {meals === null ? (
                <Text style={[s.empty, { color: C.textDim }]}>{tr('Loading...')}</Text>
              ) : meals.length === 0 ? (
                <View style={s.emptyWrap}>
                  <Icon name="bookmark" size={22} color={C.textMuted} />
                  <Text style={[s.emptyTitle, { color: C.foreground }]}>{tr('No saved meals yet')}</Text>
                  <Text style={[s.empty, { color: C.textDim }]}>{tr('Log a meal, then tap Save on the card to keep it here for next time.')}</Text>
                </View>
              ) : (
                <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} showsVerticalScrollIndicator={false}>
                  {meals.map((m) => {
                    const logged = flash === m.id;
                    return (
                      <View key={m.id} style={[s.row, { borderColor: C.borderSubtle }]}>
                        <View style={{ flex: 1 }}>
                          <View style={s.nameRow}>
                            <Text style={[s.name, { color: C.foreground }]} numberOfLines={1}>{m.name}</Text>
                            <Text style={[s.kind, { color: C.textMuted, borderColor: C.border }]}>
                              {(m.items.length === 1 ? tr('{n} item', { n: m.items.length }) : tr('{n} items', { n: m.items.length }))}
                            </Text>
                          </View>
                          <Text style={[s.macros, { color: C.textMuted }]}>
                            {tr('{kcal} kcal · {protein_g} g P', { kcal: r0(m.kcal), protein_g: r0(m.protein_g) })}
                          </Text>
                        </View>
                        <TouchableOpacity onPress={() => onDelete(m)} hitSlop={8} style={s.trash} accessibilityLabel={tr('Delete saved meal')}>
                          <Icon name="trash-2" size={15} color={C.textMuted} />
                        </TouchableOpacity>
                        <Pressable
                          onPress={() => onLog(m)}
                          disabled={!!busyId}
                          style={[s.logBtn, { backgroundColor: logged ? C.macro.protein : C.primary }]}
                        >
                          <Icon name={logged ? 'check' : 'plus'} size={15} color={C.primaryFg} />
                          <Text style={[s.logTxt, { color: C.primaryFg }]}>{logged ? tr('Added') : tr('Log')}</Text>
                        </Pressable>
                      </View>
                    );
                  })}
                </ScrollView>
              )}
            </Pressable>
          </View>
        </SheetSlide>
      </Pressable>
    </Portal>
  );
}

const s = StyleSheet.create({
  backdrop: { ...StyleSheet.absoluteFillObject, justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: Radius.xxl, borderTopRightRadius: Radius.xxl, paddingHorizontal: Spacing.xl, paddingTop: Spacing.sm, maxHeight: '82%' },
  handle: { width: 40, height: 4, borderRadius: 2, alignSelf: 'center', marginBottom: Spacing.md },
  header: { flexDirection: 'row', alignItems: 'center', marginBottom: Spacing.sm },
  title: { fontSize: FontSize.xl, fontWeight: FontWeight.black },
  subtitle: { fontSize: FontSize.sm, marginTop: 2 },
  closeBtn: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },

  emptyWrap: { alignItems: 'center', gap: 8, paddingVertical: Spacing.xxl },
  emptyTitle: { fontSize: FontSize.base, fontWeight: FontWeight.semibold, marginTop: 4 },
  empty: { fontSize: FontSize.sm, textAlign: 'center', lineHeight: 19, paddingHorizontal: Spacing.xl },

  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, paddingVertical: Spacing.md, borderTopWidth: StyleSheet.hairlineWidth },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { flexShrink: 1, fontSize: FontSize.base, fontWeight: FontWeight.semibold },
  kind: { fontSize: 10, fontWeight: FontWeight.medium, letterSpacing: LetterSpacing.eyebrow, textTransform: 'uppercase', borderWidth: 1, borderRadius: Radius.sm, paddingHorizontal: 5, paddingVertical: 1, overflow: 'hidden' },
  macros: { fontSize: FontSize.sm, marginTop: 3, fontVariant: ['tabular-nums'] },

  trash: { padding: 6 },
  logBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: Radius.md, paddingVertical: 8, paddingHorizontal: 12 },
  logTxt: { fontSize: FontSize.sm, color: Colors.primaryFg, fontWeight: FontWeight.bold },
});
