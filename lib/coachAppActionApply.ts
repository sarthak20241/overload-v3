import type { SupabaseClient } from '@supabase/supabase-js';
import type { Href } from 'expo-router';
import {
  applyFinishedWorkout, deleteFinishedWorkout, loadFinishedWorkout, previewFinishedWorkout, type FinishedWorkoutPreview,
} from './coachFinishedWorkoutApply';
import { applyExerciseChange, previewExerciseChange } from './coachExerciseApply';
import { applyCoachRoutine, previewCoachRoutine } from './coachRoutineApply';
import { applyDiaryEdit, previewDiaryEdit } from './coachDiaryEdit';
import type { WorkoutForEdit } from './coachFinishedWorkout';
import { dailyMetricDb, measurementDb } from './bodyLogSync';
import { siteOf } from './bodyLog';
import { COACH_DESTINATIONS, planChatRoute, type CoachAppAction } from './coachAppAction';
import {
  clearDayTarget, dateFromYmd, deleteMealEntry, deleteSavedMeal, listSavedMeals,
  logSavedMeal, saveDayTarget, type SavedMeal,
} from './dietData';
import { hydrateExerciseNotes, setExerciseNote } from './exerciseNotes';
import { readCache, writeCache } from './localCache';
import { withChangeSource } from './planChangeSource';
import { invalidateProfile } from './profileReads';
import { endActiveProgram, invalidateProgram } from './programData';
import { invalidate, invalidateUserProgram } from './screenCache';
import { logSleepForToday } from './sleepLog';
import { logStepsForDay } from './stepsLog';
import { formatStepsFull } from './stepsEntry';
import { locale, tr } from './i18n.ts';

export interface AppActionTarget {
  id: string;
  label: string;
  meal?: SavedMeal;
  parentId?: string;
  workoutEdit?: FinishedWorkoutPreview;
  workout?: WorkoutForEdit;
  diary?: Awaited<ReturnType<typeof previewDiaryEdit>>;
  bodyValue?: number;
  routine?: Awaited<ReturnType<typeof previewCoachRoutine>>;
  exercise?: Awaited<ReturnType<typeof previewExerciseChange>>;
  /** Never applied on its own (Smart or Auto Accept): the person must see the card first. */
  needsReview?: boolean;
}

/** Resolve names from real rows before the user sees a confirm card. The signed-in
 * client applies RLS, and explicit ownership filters cover shared catalogs. */
export async function loadAppActionTarget(
  db: SupabaseClient, userId: string, action: CoachAppAction,
): Promise<AppActionTarget | null> {
  switch (action.kind) {
    case 'log_saved_meal':
    case 'delete_saved_meal':
    case 'rename_saved_meal': {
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
    case 'update_finished_workout': {
      const workoutEdit = await previewFinishedWorkout(db, userId, action.edit);
      const { before, plan } = workoutEdit;
      return {
        id: before.id, workoutEdit,
        label: [`${before.name} · ${new Date(before.date).toLocaleDateString(locale())}`, ...plan.describe].join('\n'),
      };
    }
    case 'delete_finished_workout': {
      const workout = await loadFinishedWorkout(db, userId, action.id);
      return { id: workout.id, label: `${workout.name} · ${new Date(workout.date).toLocaleDateString(locale())}`, workout };
    }
    case 'edit_workout': {
      const { data, error } = await db.from('workouts').select('id, name, started_at')
        .eq('user_id', userId).eq('id', action.id).maybeSingle();
      if (error) throw error;
      if (data) return { id: data.id, label: `${data.name} · ${new Date(data.started_at).toLocaleDateString(locale())}` };
      break;
    }
    case 'change_custom_exercise': {
      const exercise = await previewExerciseChange(db, userId, action.change);
      return { id: exercise.id, label: exercise.label, exercise };
    }
    case 'create_routine':
    case 'edit_routine': {
      const routine = await previewCoachRoutine(db, userId, action.change);
      return { id: routine.id, label: routine.label, routine };
    }
    case 'edit_food_entry': {
      const diary = await previewDiaryEdit(db, userId, action);
      return { id: action.id, label: diary.label, diary };
    }
    case 'log_steps': {
      // A count already there for that day: the card says it is replaced, and
      // when the phone sent it, that later syncs leave the typed one alone.
      const { data, error } = await db.from('daily_metrics').select('value, source')
        .eq('user_id', userId).eq('metric_type', 'steps').eq('metric_date', action.day).maybeSingle();
      if (error) throw error;
      const before = Number((data as { value?: unknown } | null)?.value);
      if (!data || !Number.isFinite(before) || before <= 0) return null;
      const fromPhone = (data as { source?: unknown }).source !== 'manual';
      return {
        id: action.day,
        label: (fromPhone ? tr('Replaces {before} from your phone, kept over later syncs', { before: formatStepsFull(before) }) : tr('Replaces {before}', { before: formatStepsFull(before) })),
        // Replacing what the phone sent locks it against later syncs: always ask.
        needsReview: fromPhone,
      };
    }
    case 'delete_body_log': {
      const request = bodyRowQuery(db, userId, action);
      const valueKey = action.metric === 'measurement' ? 'value_cm' : 'value';
      const { data, error } = await request.read.select(valueKey).match(request.where).maybeSingle();
      const value = data && (data as unknown as Record<string, unknown>)[valueKey];
      if (error || value == null || !Number.isFinite(Number(value))) throw new Error(tr('There’s no measurement for that day.'));
      const unit = action.metric === 'measurement' ? 'cm' : action.metric === 'weight' ? 'kg' : '%';
      const metric = action.site ?? (action.metric === 'weight' ? tr('Weight') : tr('Body fat'));
      return { id: action.day, label: `${metric} · ${value} ${unit} · ${action.day}`, bodyValue: Number(value) };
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
            label: `${data.food_name} · ${data.quantity} ${data.serving_unit} · ${meal.meal_type} · ${new Date(meal.logged_at).toLocaleDateString(locale())}`,
          };
        }
      }
      break;
    }
    case 'device_action':
      return action.device.operation === 'form_camera'
        ? loadExerciseTarget(db, userId, action.device.exerciseId) : null;
    case 'set_exercise_note':
      return loadExerciseTarget(db, userId, action.id);
    case 'end_plan': {
      const { data, error } = await db.from('coach_programs').select('id, title')
        .eq('user_id', userId).eq('status', 'active').maybeSingle();
      if (error) throw error;
      if (data) return { id: data.id, label: data.title };
      break;
    }
    case 'delete_program': {
      const query = db.from('coach_programs').select('id, title, status').eq('user_id', userId);
      const { data, error } = await (action.id ? query.eq('id', action.id) : query.eq('status', 'active')).limit(1).maybeSingle();
      if (error) throw error;
      if (data) return { id: data.id, label: data.status === 'active' ? data.title : `${data.title} (${data.status})` };
      break;
    }
    default:
      return null;
  }
  throw new Error(tr('This item is no longer available. Ask Drona for a fresh card.'));
}

async function loadExerciseTarget(db: SupabaseClient, userId: string, id: string): Promise<AppActionTarget> {
  const { data, error } = await db.from('exercises').select('id, name')
    .or(`created_by.is.null,created_by.eq.${userId}`).eq('id', id).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error(tr('This exercise is no longer available. Ask Drona for a fresh card.'));
  return { id: data.id, label: data.name };
}

function bodyRowQuery(db: SupabaseClient, userId: string, action: Extract<CoachAppAction, { kind: 'delete_body_log' }>) {
  if (action.metric === 'measurement' && action.site) {
    return { read: db.from('body_measurements'), where: { user_id: userId, measured_on: action.day, site: siteOf(action.site) } };
  }
  return { read: db.from('daily_metrics'), where: {
    user_id: userId, metric_date: action.day, metric_type: action.metric === 'weight' ? 'bodyweight_kg' : 'body_fat_percent',
  } };
}

function requireTarget(target: AppActionTarget | null): AppActionTarget {
  if (!target) throw new Error(tr('This item is no longer available. Ask Drona for a fresh card.'));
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
    case 'plan_chat': return planChatRoute(action) as Href;
    default: return null;
  }
}

export async function applyCoachAppAction(
  db: SupabaseClient, userId: string, action: CoachAppAction, target: AppActionTarget | null,
): Promise<void | 'queued'> {
  const chatDb = withChangeSource(db, 'chat');
  switch (action.kind) {
    case 'update_finished_workout': {
      const edit = requireTarget(target).workoutEdit;
      if (!edit) throw new Error(tr('Ask Drona for a fresh workout card.'));
      return (await applyFinishedWorkout(db, userId, action.edit, edit)) ? 'queued' : undefined;
    }
    case 'delete_finished_workout': {
      const workout = requireTarget(target).workout;
      if (!workout) throw new Error(tr('Ask Drona for a fresh workout card.'));
      await deleteFinishedWorkout(db, userId, workout);
      return;
    }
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
    case 'log_steps':
      await logStepsForDay(db, userId, action.steps, action.day);
      return;
    case 'set_day_targets':
      check(await saveDayTarget(chatDb, userId, action.day, action));
      return;
    case 'clear_day_targets':
      check(await clearDayTarget(chatDb, userId, action.day));
      return;
    case 'set_weekly_sessions':
    case 'set_auto_adjust':
    case 'set_height':
    case 'set_goal_weight': {
      const patch = action.kind === 'set_weekly_sessions'
        ? { weekly_target_sessions: action.sessions } : action.kind === 'set_auto_adjust'
          ? { drona_auto_adjust: action.enabled } : action.kind === 'set_height'
            ? { height_cm: action.cm } : { goal_weight_kg: action.kg };
      const { data, error } = await chatDb.from('user_profiles').update(patch)
        .eq('clerk_user_id', userId).select('clerk_user_id').maybeSingle();
      if (error || !data) throw new Error(tr('Could not update your profile.'));
      invalidateProfile(userId);
      return;
    }
    case 'log_saved_meal': {
      const meal = requireTarget(target).meal;
      if (!meal) throw new Error(tr('This meal is no longer available.'));
      check(await logSavedMeal(db, meal, action.meal, action.servings, dateFromYmd(action.day), 'drona_create'));
      return;
    }
    case 'rename_saved_meal': {
      const current = requireTarget(target).meal;
      if (!current) throw new Error(tr('This meal is unavailable.'));
      const { data, error } = await db.from('saved_meals').update({ name: action.name })
        .eq('user_id', userId).eq('id', current.id).eq('name', current.name).select('id').maybeSingle();
      if (error || !data) throw new Error(tr('Couldn’t rename the meal. Ask Drona for a fresh card.'));
      return;
    }
    case 'delete_body_log': {
      const { read, where } = bodyRowQuery(db, userId, action);
      const value = requireTarget(target).bodyValue;
      if (value == null) throw new Error(tr('This reading is unavailable.'));
      const { data, error } = await read.delete().match(where)
        .eq(action.metric === 'measurement' ? 'value_cm' : 'value', value).select('user_id').maybeSingle();
      if (error || !data) throw new Error(tr('This reading changed. Ask Drona for a fresh card.'));
      return;
    }
    case 'change_custom_exercise': {
      const exercise = requireTarget(target).exercise;
      if (!exercise) throw new Error(tr('Ask Drona for a fresh exercise card.'));
      await applyExerciseChange(db, userId, exercise);
      return;
    }
    case 'create_routine':
    case 'edit_routine': {
      const routine = requireTarget(target).routine;
      if (!routine) throw new Error(tr('Ask Drona for a fresh routine card.'));
      return (await applyCoachRoutine(db, userId, routine)) ? 'queued' : undefined;
    }
    case 'edit_food_entry': {
      const diary = requireTarget(target).diary;
      if (!diary) throw new Error(tr('Ask Drona for a fresh diary card.'));
      await applyDiaryEdit(db, userId, diary);
      return;
    }
    case 'delete_saved_meal':
      check(await deleteSavedMeal(db, requireTarget(target).id));
      return;
    case 'delete_food_entry': {
      const row = requireTarget(target);
      if (!row.parentId) throw new Error(tr('This diary entry is no longer available.'));
      check(await deleteMealEntry(db, { id: row.id, meal_id: row.parentId }));
      return;
    }
    case 'rename_routine':
    case 'delete_routine': {
      const id = requireTarget(target).id;
      const routines = chatDb.from('routines');
      const query = action.kind === 'rename_routine' ? routines.update({ name: action.name }) : routines.delete();
      const { data, error } = await query.eq('user_id', userId).eq('id', id).select('id').maybeSingle();
      if (error || !data) throw new Error(tr('Could not change that routine. Check it still exists and try again.'));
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
      throw new Error(tr('This plan is no longer active. Ask Drona for a fresh card.'));
    case 'delete_program': {
      // Owner-only delete (RLS); phases, metrics and metric logs cascade,
      // routines keep their rows and lose the phase link. Targets stay.
      const { data, error } = await chatDb.from('coach_programs').delete()
        .eq('user_id', userId).eq('id', requireTarget(target).id).select('id');
      if (error) throw error;
      invalidateProgram(userId);
      invalidateUserProgram(userId);
      if (!data?.length) throw new Error(tr('This plan is no longer there. Ask Drona for a fresh card.'));
      return;
    }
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
      throw new Error(tr('Open this action in Overload.'));
  }
}
