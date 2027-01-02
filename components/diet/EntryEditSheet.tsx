/** Logged foods use the same portion and macro editor as Drona proposals. */
import { useEffect, useMemo, useState } from 'react';
import { Keyboard } from 'react-native';
import { ParsedItemEditor } from './ParsedItemEditor';
import { deleteMealEntry, editEntry, type LoggedEntry, type ParsedMealItem } from '@/lib/dietData';
import { useSupabaseClient } from '@/lib/supabase';
import { fixWeightLabel } from '@/lib/servingSize';
import { haptics } from '@/lib/haptics';
import { track } from '@/lib/analytics';
import { useToast } from '@/components/ui/Toast';
import { tr } from '@/lib/i18n';

interface Props {
  entry: LoggedEntry | null;
  date: Date;
  onClose: () => void;
}

export function EntryEditSheet({ entry, date, onClose }: Props) {
  const supabase = useSupabaseClient();
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setError(null); }, [entry]);
  // Stable identity keeps the draft intact when the diary behind it is read again.
  // A line saved as 15 x "100 g" behind 15 g opens as 15 g, the way the diary
  // row reads it; saving it rewrites only the amount, the numbers stay.
  const item = useMemo<ParsedMealItem | null>(() => entry ? {
    food_id: entry.food_id ?? null, food_name: entry.food_name,
    ...fixWeightLabel(entry.quantity, entry.serving_unit, entry.grams_logged ?? 0),
    grams: entry.grams_logged ?? 0, kcal: entry.kcal,
    protein_g: entry.protein_g, carb_g: entry.carb_g, fat_g: entry.fat_g,
    fiber_g: null, source: entry.source ?? 'manual', assumption: null,
    confidence: 'high', meal_type: entry.meal_type,
  } : null, [entry]);

  const done = () => {
    Keyboard.dismiss();
    haptics.success();
    onClose();
  };

  // Both show in the diary at the tap; the database hears of them behind.
  const save = (patch: ParsedMealItem) => {
    if (!entry) return;
    const { error: problem } = editEntry(entry, patch, date);
    if (problem) { setError(problem); haptics.warning(); return; }
    track('meal_entry_updated', {
      rescaled: patch.quantity !== item?.quantity, moved: patch.meal_type !== entry.meal_type,
      from_meal: entry.meal_type, to_meal: patch.meal_type,
    });
    done();
  };

  const remove = () => {
    if (!entry) return;
    if (!supabase) { setError(tr('Reconnect before deleting this food.')); haptics.warning(); return; }
    track('meal_entry_deleted', { meal_type: entry.meal_type, kcal: Math.round(entry.kcal) });
    void deleteMealEntry(supabase, entry).then(({ error: failed }) => {
      if (!failed) return;
      haptics.warning();
      toast.error(tr('{food_name} is still in your diary. Please delete it again.', { food_name: entry.food_name }));
    });
    done();
  };

  return <ParsedItemEditor item={item} onCancel={onClose} onSave={save}
    onDelete={remove} busy={false} error={error} preserveSnapshot />;
}
