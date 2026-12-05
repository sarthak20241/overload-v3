/**
 * First-run onboarding: the done-flag, the "does this user need onboarding?"
 * check, and the starter-plan generator that turns quiz answers into real
 * routines the user can start immediately (the activation moment).
 *
 * Design notes (from onboarding research, July 2026):
 * - The quiz is short (3 taps + 1 optional screen) and every answer visibly
 *   feeds the generated plan, which is what makes users tolerate questions.
 * - The flag is per-identity (clerk id or 'guest') so a guest who later signs
 *   into a brand-new account still gets set up.
 * - Legacy users must NEVER see onboarding on an app update or reinstall:
 *   when the flag is missing we check for existing data (profile fields or
 *   routines) and silently mark done. On a network error we let the user
 *   through WITHOUT setting the flag, so a genuinely-new offline user still
 *   gets onboarding on their next cold start.
 * - Notification / health permissions are deliberately NOT requested here:
 *   the app sends no notifications yet (no expo-notifications dependency), and
 *   health connects contextually from the Health hub. Research is unanimous
 *   that burning the one-shot iOS permission prompt without immediate,
 *   specific value tanks grant rates.
 */
import { withChangeSource } from '@/lib/planChangeSource';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isSupabaseConfigured } from '@/lib/supabase';
import {
  getGuestProfile,
  getGuestRoutines,
  getGuestWorkouts,
  updateGuestProfile,
  type GuestProfile,
} from '@/lib/guestStore';
import type { CoachGoal, ExperienceLevel } from '@/lib/types';
import { missingGoalsColumn, primaryGoal, profileGoalFields, selectedGoals } from '@/lib/fitnessGoals';
import { invalidateProfile } from '@/lib/profileReads';
import { missingColumn } from '@/lib/missingColumn';
import { sessionMinutesValue } from '@/lib/sessionLength';
import { needsSavedPrefs, prefsForSave, type TrainingPlace } from '@/lib/trainingPlace';
import { CALORIE_FLOOR, KCAL_PER_KG } from '@/lib/paceFacts';

// ─── Answers ─────────────────────────────────────────────────────────────────

export interface OnboardingAnswers {
  goal: CoachGoal | null;
  /** All selected goals. Optional for intakes saved by older app versions. */
  goals?: CoachGoal[];
  experience: ExperienceLevel | null;
  /** Target training sessions per week (2..6). */
  frequency: number | null;
  /**
   * The most minutes one workout may take (the "session" step). Optional for
   * intakes saved by older app versions. Saved to user_profiles.session_minutes;
   * every plan build is held to it.
   */
  sessionMinutes?: number | null;
  gender: 'M' | 'F' | 'O' | null;
  ageYears: number | null;
  heightCm: number | null;
  weightKg: number | null;
  goalWeightKg: number | null;
  /**
   * Optional free text: the goal in the user's own words ("Something else" on
   * the goal step). null = not chosen; '' = chosen but not written yet.
   */
  goalNote?: string | null;
  /** Optional free text: injuries / conditions the plan should train around. */
  healthNotes: string | null;
  /**
   * What they can train with (the "place" step, lib/trainingPlace.ts).
   * Optional for intakes saved by older app versions. Saved as the first
   * sentence of training_preferences.
   */
  place?: TrainingPlace | null;
  /** Optional free text: preferences for the routine (lifts, yoga, walks, etc.). */
  routinePrefs: string | null;
}

export const EMPTY_ANSWERS: OnboardingAnswers = {
  goal: null,
  experience: null,
  frequency: null,
  gender: null,
  ageYears: null,
  heightCm: null,
  weightKg: null,
  goalWeightKg: null,
  healthNotes: null,
  routinePrefs: null,
};

// Rough training-age estimate per experience band. Editable in Profile; the
// coach only needs the order of magnitude.
const TRAINING_AGE_MONTHS: Record<ExperienceLevel, number> = {
  beginner: 6,
  intermediate: 24,
  advanced: 60,
};

// ─── Done flag ───────────────────────────────────────────────────────────────

const FLAG_PREFIX = 'overload_onboarding_done::';

export function onboardingIdentity(clerkId: string | null | undefined): string {
  return clerkId || 'guest';
}

export async function markOnboardingDone(identity: string): Promise<void> {
  try {
    await AsyncStorage.setItem(FLAG_PREFIX + identity, '1');
  } catch {
    /* non-fatal: worst case the gate re-checks server data next launch */
  }
}

async function isOnboardingDone(identity: string): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(FLAG_PREFIX + identity)) === '1';
  } catch {
    return true; // unreadable storage: fail open, never trap the user
  }
}

/** Has onboarding been completed for this identity (guest or Clerk id)? */
export function hasCompletedOnboarding(clerkId: string | null | undefined): Promise<boolean> {
  return isOnboardingDone(onboardingIdentity(clerkId));
}

/**
 * Has onboarding ever been completed on THIS device as a guest? Used by the
 * entry router to tell a truly-fresh install (→ onboarding first) apart from a
 * returning, signed-out visitor (→ auth). Signed-in completions are keyed to a
 * clerkId we can't read while signed out, so those fall through to the fresh
 * path and rely on the welcome screen's "I already have an account" link.
 */
export function hasCompletedGuestOnboarding(): Promise<boolean> {
  return isOnboardingDone(onboardingIdentity(null));
}

/**
 * Should this user be routed through onboarding? Called by the (app) layout
 * gate after the auth guard passes.
 *
 * `client` must be the per-request-auth client from useSupabaseClient(): it
 * THROWS when no Clerk token is available instead of silently querying as
 * anon. An anon query passes RLS as empty rows with NO error, which would
 * misread a legacy signed-in user as brand new here.
 */
export async function resolveNeedsOnboarding(opts: {
  isGuest: boolean;
  clerkId: string | null;
  client: SupabaseClient;
}): Promise<boolean> {
  const identity = onboardingIdentity(opts.isGuest ? null : opts.clerkId);
  if (await isOnboardingDone(identity)) return false;

  if (opts.isGuest || !opts.clerkId) {
    // Guest data is local and already hydrated at app boot, so this is sync.
    const p = getGuestProfile();
    const hasData =
      !!p.goal || !!p.experience_level || getGuestRoutines().length > 0 || getGuestWorkouts().length > 0;
    if (hasData) {
      await markOnboardingDone(identity);
      return false;
    }
    return true;
  }

  // Signed-in with no local flag: fresh install or pre-onboarding account.
  // Look for existing data before showing onboarding to a legacy user.
  if (!isSupabaseConfigured) return false;
  try {
    const [{ data: profile, error: pErr }, { count: routineCount, error: rErr }, { count: workoutCount, error: wErr }] = await Promise.all([
      opts.client
        .from('user_profiles')
        .select('goal, experience_level, weekly_target_sessions, training_age_months, gender, height_cm, weight_kg, goal_weight_kg, body_fat_percent, date_of_birth')
        .eq('clerk_user_id', opts.clerkId)
        .maybeSingle(),
      opts.client
        .from('routines')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', opts.clerkId),
      opts.client
        .from('workouts')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', opts.clerkId),
    ]);
    if (pErr || rErr || wErr) throw pErr || rErr || wErr;
    const hasData =
      !!profile?.goal || !!profile?.experience_level || !!profile?.weekly_target_sessions
      || profile?.training_age_months != null || profile?.gender != null || profile?.height_cm != null
      || profile?.weight_kg != null || profile?.goal_weight_kg != null || profile?.body_fat_percent != null
      || profile?.date_of_birth != null || (routineCount ?? 0) > 0 || (workoutCount ?? 0) > 0;
    if (hasData) {
      await markOnboardingDone(identity);
      return false;
    }
    return true;
  } catch {
    // Offline / transient failure: let the user through, re-check next launch.
    return false;
  }
}

// ─── Daily nutrition targets (the diet half of the intake payoff) ───────────

export interface DailyTargets {
  kcal: number;
  protein: number;
  carb: number;
  fat: number;
}

// Sedentary base plus the lift days the user committed to. Lifting is not
// cardio, so these stay conservative; the targets are a starting point the
// nutrition screen lets the user edit.
function activityFactor(frequency: number): number {
  if (frequency <= 3) return 1.4;
  if (frequency <= 5) return 1.5;
  return 1.6;
}

// Calorie adjustment by goal. When the goal itself is direction-neutral
// (general, endurance) but the user named a target weight, lean the budget
// toward that direction instead.
function goalAdjustment(a: OnboardingAnswers): number {
  // Fat loss must not accidentally get a surplus because muscle was tapped first.
  const goals = selectedGoals(a);
  const nutritionGoal = goals.includes('fat_loss') ? 'fat_loss'
    : goals.includes('hypertrophy') ? 'hypertrophy'
    : goals.includes('strength') ? 'strength' : primaryGoal(a);
  switch (nutritionGoal) {
    case 'fat_loss': return 0.8;
    case 'hypertrophy': return 1.1;
    case 'strength': return 1.05;
    default: {
      if (a.goalWeightKg && a.weightKg) {
        const diff = a.goalWeightKg - a.weightKg;
        if (diff < -2) return 0.85;
        if (diff > 2) return 1.05;
      }
      return 1.0;
    }
  }
}

const PROTEIN_G_PER_KG: Record<CoachGoal, number> = {
  fat_loss: 2.0,
  hypertrophy: 1.8,
  strength: 1.8,
  endurance: 1.6,
  general: 1.6,
};

const roundTo = (v: number, step: number) => Math.round(v / step) * step;

/** Mifflin-St Jeor BMR; null when weight or age were not provided. Height
 *  falls back to a population median (a ~±60 kcal term). */
function bmrOf(a: OnboardingAnswers): number | null {
  if (!a.weightKg || a.weightKg <= 0 || !a.ageYears || a.ageYears <= 0) return null;
  const h = a.heightCm && a.heightCm > 0 ? a.heightCm : a.gender === 'F' ? 162 : 172;
  const genderTerm = a.gender === 'M' ? 5 : a.gender === 'F' ? -161 : -78;
  return 10 * a.weightKg + 6.25 * h - 5 * a.ageYears + genderTerm;
}

/** Protein-first macro split shared by every targets path. */
function macroSplit(kcal: number, a: OnboardingAnswers): DailyTargets {
  const proteinPerKg = Math.max(...selectedGoals(a).map((g) => PROTEIN_G_PER_KG[g]), PROTEIN_G_PER_KG.general);
  const protein = roundTo((a.weightKg ?? 0) * proteinPerKg, 5);
  const fat = Math.max(40, roundTo((kcal * 0.25) / 9, 5));
  const carb = Math.max(0, roundTo((kcal - protein * 4 - fat * 9) / 4, 5));
  return { kcal, protein, carb, fat };
}

/** Maintenance calories (BMR x activity), before any goal adjustment. */
export function maintenanceKcal(a: OnboardingAnswers): number | null {
  const bmr = bmrOf(a);
  if (bmr == null) return null;
  return roundTo(bmr * activityFactor(a.frequency ?? 3), 25);
}

/** Maintenance split into macros: what a diet break or a hold week eats. */
export function maintenanceTargets(a: OnboardingAnswers): DailyTargets | null {
  const kcal = maintenanceKcal(a);
  return kcal == null ? null : macroSplit(kcal, a);
}

/**
 * Mifflin-St Jeor BMR x activity x goal adjustment, split into the app's
 * protein-first macro framing. Needs weight and age; everything is editable on
 * the nutrition screen. Returns null when the inputs were skipped, so the plan
 * screen can say "add your stats later" instead of inventing numbers.
 */
export function computeDailyTargets(a: OnboardingAnswers): DailyTargets | null {
  const bmr = bmrOf(a);
  if (bmr == null) return null;
  const kcal = Math.max(CALORIE_FLOOR, roundTo(bmr * activityFactor(a.frequency ?? 3) * goalAdjustment(a), 25));
  return macroSplit(kcal, a);
}

// ─── Pace (Phase 2: target + pace step) ─────────────────────────────────────
// Real energy-balance math instead of the coarse goal factor: the user picks a
// weekly rate, we convert it to a daily calorie delta and a projected date.

// One copy of the kcal-per-kg rule, shared with the pace facts.
export { KCAL_PER_KG };

export interface PaceBounds {
  min: number;
  max: number;
  recommended: number;
}

/** Weekly-rate bounds by direction, with the recommended default at ~0.5% of
 *  bodyweight per week for a cut and ~0.25% for a build (rounded to 0.05). */
export function paceBounds(direction: 'loss' | 'gain', weightKg: number): PaceBounds {
  const pct = direction === 'loss' ? 0.005 : 0.0025;
  const min = 0.1;
  const max = direction === 'loss' ? 1.0 : 0.5;
  const recommended = Math.min(max, Math.max(min, Math.round(((weightKg * pct) / 0.05)) * 0.05));
  return { min, max, recommended: Math.round(recommended * 100) / 100 };
}

/**
 * Daily targets for a chosen pace: maintenance minus (cut) or plus (build) the
 * daily calorie equivalent of the weekly rate. Never below CALORIE_FLOOR.
 * Null when body stats are missing or there is no weight direction.
 */
export function paceAdjustedTargets(
  a: OnboardingAnswers,
  weeklyRateKg: number,
): DailyTargets | null {
  const maintenance = maintenanceKcal(a);
  if (maintenance == null || !a.weightKg || !a.goalWeightKg) return null;
  const diff = a.goalWeightKg - a.weightKg;
  if (Math.abs(diff) < 1) return null; // holding steady: no pace to apply
  const dailyDelta = (weeklyRateKg * KCAL_PER_KG) / 7;
  const kcal = Math.max(
    CALORIE_FLOOR,
    roundTo(diff < 0 ? maintenance - dailyDelta : maintenance + dailyDelta, 25),
  );
  return macroSplit(kcal, a);
}

/** ISO date (yyyy-mm-dd) when the goal weight lands at the chosen pace. */
export function projectGoalDateIso(
  a: OnboardingAnswers,
  weeklyRateKg: number,
): string | null {
  if (!a.weightKg || !a.goalWeightKg || weeklyRateKg <= 0) return null;
  const diffKg = Math.abs(a.goalWeightKg - a.weightKg);
  if (diffKg < 1) return null;
  const weeks = diffKg / weeklyRateKg;
  const d = new Date();
  d.setDate(d.getDate() + Math.round(weeks * 7));
  // Local date, not toISOString (UTC): in India after midnight UTC is still
  // the day before, so the goal date read one day early.
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// ─── Profile save ────────────────────────────────────────────────────────────

/** Approximate DOB from an age in years (today's month/day). The coach only
 *  needs age_years; the exact date is editable in Profile. */
function dobFromAge(ageYears: number): string {
  const d = new Date();
  d.setFullYear(d.getFullYear() - ageYears);
  return d.toISOString().slice(0, 10);
}

/**
 * Persist quiz answers (and computed nutrition targets) to the profile.
 * Best-effort: a failure never blocks finishing onboarding (every field is
 * editable in Profile / the nutrition screen later). Guests get everything
 * except nutrition targets, which currently have no guest-side store — the
 * nutrition screen reads them from user_profiles only.
 */
export async function saveOnboardingProfile(
  answers: OnboardingAnswers,
  targets: DailyTargets | null,
  opts: { isGuest: boolean; clerkId: string | null; client: SupabaseClient },
): Promise<void> {
  const patch: Partial<GuestProfile> = {};
  const goalFields = profileGoalFields(answers);
  if (goalFields) Object.assign(patch, goalFields);
  if (answers.experience) {
    patch.experience_level = answers.experience;
    patch.training_age_months = TRAINING_AGE_MONTHS[answers.experience];
  }
  if (answers.frequency) patch.weekly_target_sessions = answers.frequency;
  if (answers.gender) patch.gender = answers.gender;
  if (answers.ageYears && answers.ageYears > 0) patch.date_of_birth = dobFromAge(answers.ageYears);
  if (answers.heightCm && answers.heightCm > 0) patch.height_cm = answers.heightCm;
  if (answers.weightKg && answers.weightKg > 0) patch.weight_kg = answers.weightKg;
  if (answers.goalWeightKg && answers.goalWeightKg > 0) patch.goal_weight_kg = answers.goalWeightKg;

  if (opts.isGuest || !opts.clerkId) {
    // A guest keeps their session time too (the signed-in row sets it below).
    const guestMinutes = sessionMinutesValue(answers.sessionMinutes);
    if (guestMinutes != null) patch.session_minutes = guestMinutes;
    if (Object.keys(patch).length > 0) updateGuestProfile(patch);
    return;
  }
  if (!isSupabaseConfigured) return;
  const row: Record<string, unknown> = { clerk_user_id: opts.clerkId, ...patch };
  if (targets) {
    row.daily_calorie_target = targets.kcal;
    row.protein_target_g = targets.protein;
    row.carb_target_g = targets.carb;
    row.fat_target_g = targets.fat;
  }
  // The optional free-text intake notes persist to the profile so the coach
  // honors them in ongoing coaching, not just the starter plan. injury_notes is
  // an existing column; training_preferences is added in migration 0097. Only
  // written when non-empty, so re-onboarding with a blank field never wipes an
  // earlier note. Guests skip these (their local store has no such fields).
  const injury = answers.healthNotes?.trim();
  // A kit answer with an empty box must not wipe saved notes ("No jumping"):
  // read them and swap only the equipment sentence. A failed read leaves
  // savedPrefs undefined and the column is not written at all: losing the kit
  // line on the profile is better than losing their notes (this sign-up's own
  // builds get the answer straight from the quiz either way).
  let savedPrefs: string | null | undefined = null;
  if (needsSavedPrefs(answers.place, answers.routinePrefs) && opts.clerkId) {
    savedPrefs = undefined;
    try {
      const { data, error } = await opts.client
        .from('user_profiles')
        .select('training_preferences')
        .eq('clerk_user_id', opts.clerkId)
        .maybeSingle();
      if (!error) savedPrefs = (data as { training_preferences?: string | null } | null)?.training_preferences ?? null;
    } catch {
      /* unknown: write nothing */
    }
  }
  const prefs = prefsForSave(answers.place, answers.routinePrefs, savedPrefs);
  // A goal in their own words lands in goal_detail, which Drona's memory and
  // context already read ("goal detail"), so it outlives the starter plan.
  // Like the notes above, guests lose it and a blank note keeps an old one.
  const goalNote = answers.goalNote?.trim();
  if (goalNote) row.goal_detail = goalNote.slice(0, 500);
  if (injury) row.injury_notes = injury.slice(0, 500);
  if (prefs) row.training_preferences = prefs.slice(0, 500);
  const minutes = sessionMinutesValue(answers.sessionMinutes);
  if (minutes != null) row.session_minutes = minutes;
  if (Object.keys(row).length === 1) return; // nothing beyond the id
  try {
    // A client may arrive before a migration/cache refresh (goals: 0150,
    // session_minutes: 20261128120000). Drop only the column the database
    // names and keep the rest of the intake; at most once per column.
    let attempt: Record<string, unknown> = row;
    for (let i = 0; i < 3; i++) {
      const { error } = await withChangeSource(opts.client, 'onboarding')
        .from('user_profiles')
        .upsert(attempt, { onConflict: 'clerk_user_id' });
      if (missingGoalsColumn(error) && 'goals' in attempt) {
        const { goals: _goals, ...rest } = attempt;
        attempt = rest;
      } else if (missingColumn(error, ['session_minutes']) && 'session_minutes' in attempt) {
        const { session_minutes: _minutes, ...rest } = attempt;
        attempt = rest;
      } else {
        break;
      }
    }
  } catch {
    /* best-effort; see docstring */
  }
  // The shared profile row (lib/profileReads) is stale either way.
  invalidateProfile();
}
