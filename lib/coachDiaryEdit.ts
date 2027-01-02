import type { SupabaseClient } from '@supabase/supabase-js';
import { dateFromYmd, updateLoggedEntry, type LoggedEntry, type ParsedMealItem } from './dietData';
import { localDayISO } from './bodyLog';
import type { CoachAppAction } from './coachAppAction';
import { tr } from './i18n.ts';

type DiaryEdit = Extract<CoachAppAction, { kind: 'edit_food_entry' }>;
type DiarySnapshot = { entry: LoggedEntry; day: string };

async function loadDiaryEntry(db: SupabaseClient, userId: string, id: string): Promise<DiarySnapshot> {
  const { data, error } = await db.from('meal_entries')
    .select('id, meal_id, food_id, food_name, serving_unit, quantity, grams_logged, kcal, protein_g, carb_g, fat_g, meals!inner(user_id, meal_type, logged_at)')
    .eq('id', id).eq('meals.user_id', userId).maybeSingle();
  if (error || !data) throw new Error(tr('That diary entry is unavailable.'));
  const { meals, ...entry } = data;
  const meal = Array.isArray(meals) ? meals[0] : meals;
  if (!meal) throw new Error(tr('That diary entry is unavailable.'));
  return { entry: { ...entry, meal_type: meal.meal_type }, day: localDayISO(new Date(meal.logged_at)) };
}

export async function previewDiaryEdit(db: SupabaseClient, userId: string, action: DiaryEdit) {
  const before = await loadDiaryEntry(db, userId, action.id);
  const { entry } = before;
  const quantity = action.quantity ?? entry.quantity;
  const factor = quantity / (entry.quantity > 0 ? entry.quantity : 1);
  const scale = (v: number) => factor === 1 ? v : Math.round(v * factor * 10) / 10;
  const item: ParsedMealItem = {
    food_id: entry.food_id ?? null, food_name: action.name ?? entry.food_name, quantity,
    serving_label: entry.serving_unit, grams: scale(entry.grams_logged ?? 0),
    kcal: action.kcal ?? (factor === 1 ? entry.kcal : Math.round(entry.kcal * factor)), protein_g: action.protein ?? scale(entry.protein_g),
    carb_g: action.carb ?? scale(entry.carb_g), fat_g: action.fat ?? scale(entry.fat_g), fiber_g: null,
    meal_type: action.meal ?? entry.meal_type, source: 'manual', assumption: null, confidence: 'high',
  };
  const day = action.day ?? before.day;
  const line = (name: string, q: number, meal: string, day: string, kcal: number, p: number, c: number, f: number) =>
    tr('{name} · {q} {serving_unit} · {meal} · {day}\n{kcal} kcal · {p} g protein · {c} g carbs · {f} g fat', { name, q, serving_unit: entry.serving_unit, meal: tr(meal), day, kcal, p, c, f });
  const from = line(entry.food_name, entry.quantity, entry.meal_type, before.day, entry.kcal, entry.protein_g, entry.carb_g, entry.fat_g);
  const to = line(item.food_name, item.quantity, item.meal_type, day, item.kcal, item.protein_g, item.carb_g, item.fat_g);
  if (from === to) throw new Error(tr('This entry already has those values.'));
  return { before, item, day, label: tr('Before\n{from}\n\nAfter\n{to}', { from, to }) };
}

export async function applyDiaryEdit(db: SupabaseClient, userId: string, preview: Awaited<ReturnType<typeof previewDiaryEdit>>) {
  const { before, item, day } = preview;
  const latest = await loadDiaryEntry(db, userId, before.entry.id);
  if (JSON.stringify(latest) !== JSON.stringify(before)) throw new Error(tr('This entry changed. Ask Drona for a fresh card.'));
  const { error } = await updateLoggedEntry(db, before.entry, item, dateFromYmd(day), day !== before.day);
  if (error) throw new Error(tr('Couldn’t save the diary entry.'));
}
