import type { SupabaseClient } from '@supabase/supabase-js';
import { dailyMetricDb, measurementDb } from './bodyLogSync';
import { siteOf } from './bodyLog';
import { COACH_DESTINATIONS, type CoachAppAction } from './coachAppAction';
import {
  clearDayTarget, dateFromYmd, deleteMealEntry, deleteSavedMeal, listSavedMeals,
  logSavedMeal, saveDayTarget, type SavedMeal,
} from './dietData';
import { hydrateExerciseNotes, setExerciseNote } from './exerciseNotes';
import { readCache, writeCache } from './localCache';
import { withChangeSource } from './planChangeSource';
import { invalidateProfile } from './profileReads';
import { endActiveProgram } from './programData';
import { invalidate, invalidateUserProgram } from './screenCache';
import { logSleepForToday } from './sleepLog';

export interface AppActionTarget {
  id: string;
  label: string;
  meal?: SavedMeal;
  parentId?: string;
}

/** Resolve names from real rows before the user sees a confirm card. The signed-in
 * client applies RLS, and explicit ownership filters cover shared catalogs. */
export async function loadAppActionTarget(
  db: SupabaseClient, userId: string, action: CoachAppAction,
): Promise<AppActionTarget | null> {
  switch (action.kind) {
    case 'log_saved_meal':
    case 'delete_saved_meal': {
      const meal = (await listSavedMeals(db)).find((row) => row.id === action.id);
      if (meal) return { id: meal.id, label: meal.name, meal };
      break;
    }
    case 'rename_routine':
    case 'delete_routine':
    case 'start_routine': {
      const { data, error } = await db.from('routines').select('id, name')
        .eq('user_id', userId).eq('id', action.id).maybeSingle();
      if (error) throw error;
      if (data) return { id: data.id, label: data.name };
      break;
    }
    case 'edit_workout': {
      const { data, error } = await db.from('workouts').select('id, name, started_at')
        .eq('user_id', userId).eq('id', action.id).maybeSingle();
      if (error) throw error;
      if (data) return { id: data.id, label: `${data.name} · ${new Date(data.started_at).toLocaleDateString()}` };
      break;
    }
    case 'delete_food_entry': {
      const { data, error } = await db.from('meal_entries')
        .select('id, food_name, meal_id, quantity, serving_unit, meals!inner(user_id, logged_at, meal_type)')
        .eq('meals.user_id', userId).eq('id', action.id).maybeSingle();
      if (error) throw error;
      if (data) {
        const meal = Array.isArray(data.meals) ? data.meals[0] : data.meals;
        if (meal) {
          return {
            id: data.id, parentId: data.meal_id,
            label: `${data.food_name} · ${data.quantity} ${data.serving_unit} · ${meal.meal_type} · ${new Date(meal.logged_at).toLocaleDateString()}`,
          };
        }
      }
      break;
    }
    case 'set_exercise_note': {
      const { data, error } = await db.from('exercises').select('id, name')
        .or(`created_by.is.null,created_by.eq.${userId}`).eq('id', action.id).maybeSingle();
      if (error) throw error;
      if (data) return { id: data.id, label: data.name };
      break;
    }
    case 'end_plan': {
      const { data, error } = await db.from('coach_programs').select('id, title')
        .eq('user_id', userId).eq('status', 'active').maybeSingle();
      if (error) throw error;
      if (data) return { id: data.id, label: data.title };
      break;
    }
    default:
      return null;
  }
  throw new Error('This item is no longer available. Ask Drona for a fresh card.');
}

function requireTarget(target: AppActionTarget | null): AppActionTarget {
  if (!target) throw new Error('This item is no longer available. Ask Drona for a fresh card.');
  return target;
}

function check(result: { error?: string }) {
  if (result.error) throw new Error(result.error);
}

export function coachAppActionRoute(action: CoachAppAction, target: AppActionTarget | null) {
  switch (action.kind) {
    case 'open_screen': return COACH_DESTINATIONS[action.screen].route;
    case 'start_workout': return '/workout/new';
    case 'start_routine': return `/workout/${requireTarget(target).id}` as const;
    case 'edit_workout': return `/workout/edit/${requireTarget(target).id}` as const;
    default: return null;
  }
}

export async function applyCoachAppAction(
  db: SupabaseClient, userId: string, action: CoachAppAction, target: AppActionTarget | null,
): Promise<void> {
  const chatDb = withChangeSource(db, 'chat');
  switch (action.kind) {
    case 'log_weight':
    case 'log_body_fat':
      await dailyMetricDb(db, userId, action.kind === 'log_weight' ? 'bodyweight_kg' : 'body_fat_percent')
        .upsert([{ day: action.day, value: action.value }], { keepExisting: false });
      return;
    case 'log_measurement':
      await measurementDb(db, userId).upsert(
        [{ day: action.day, site: siteOf(action.site), cm: action.cm }], { keepExisting: false },
      );
      return;
    case 'log_sleep':
      await logSleepForToday(db, userId, action, action.day);
      invalidate(`pillar:nights:${userId}`);
      return;
    case 'set_day_targets':
      check(await saveDayTarget(chatDb, userId, action.day, action));
      return;
    case 'clear_day_targets':
      check(await clearDayTarget(chatDb, userId, action.day));
      return;
    case 'set_weekly_sessions':
    case 'set_auto_adjust': {
      const patch = action.kind === 'set_weekly_sessions'
        ? { weekly_target_sessions: action.sessions } : { drona_auto_adjust: action.enabled };
      const { data, error } = await chatDb.from('user_profiles').update(patch)
        .eq('clerk_user_id', userId).select('clerk_user_id').maybeSingle();
      if (error || !data) throw new Error('Could not update your profile.');
      invalidateProfile(userId);
      return;
    }
    case 'log_saved_meal': {
      const meal = requireTarget(target).meal;
      if (!meal) throw new Error('This meal is no longer available.');
      check(await logSavedMeal(db, meal, action.meal, action.servings, dateFromYmd(action.day), 'drona_create'));
      return;
    }
    case 'delete_saved_meal':
      check(await deleteSavedMeal(db, requireTarget(target).id));
      return;
    case 'delete_food_entry': {
      const row = requireTarget(target);
      if (!row.parentId) throw new Error('This diary entry is no longer available.');
      check(await deleteMealEntry(db, { id: row.id, meal_id: row.parentId }));
      return;
    }
    case 'rename_routine':
    case 'delete_routine': {
      const id = requireTarget(target).id;
      const routines = chatDb.from('routines');
      const query = action.kind === 'rename_routine' ? routines.update({ name: action.name }) : routines.delete();
      const { data, error } = await query.eq('user_id', userId).eq('id', id).select('id').maybeSingle();
      if (error || !data) throw new Error('Could not change that routine. Check it still exists and try again.');
      invalidateUserProgram(userId);
      const cached = readCache<{ id: string; name: string }[]>('routines', userId);
      if (cached) {
        writeCache('routines', userId, action.kind === 'delete_routine'
          ? cached.filter((row) => row.id !== id)
          : cached.map((row) => row.id === id ? { ...row, name: action.name } : row));
      }
      return;
    }
    case 'end_plan':
      if (await endActiveProgram(chatDb, userId, requireTarget(target).id)) return;
      throw new Error('This plan is no longer active. Ask Drona for a fresh card.');
    case 'set_exercise_note': {
      const exercise = requireTarget(target);
      const scoped = db.from('user_exercise_notes');
      const { error } = action.note
        ? await scoped.upsert({
            user_id: userId, exercise_id: exercise.id, note: action.note, updated_at: new Date().toISOString(),
          }, { onConflict: 'user_id,exercise_id' })
        : await scoped.delete().match({ user_id: userId, exercise_id: exercise.id });
      if (error) throw error;
      await hydrateExerciseNotes(userId);
      setExerciseNote(userId, exercise.label, exercise.id, action.note, true);
      return;
    }
    default:
      throw new Error('Open this action in Overload.');
  }
}
