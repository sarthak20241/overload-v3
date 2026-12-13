/**
 * Guest-first onboarding funnel: the bridge between "finished the intake" and
 * "have an identity to save it under."
 *
 * A fresh visitor runs the whole intake with NO account, so at the reveal we
 * can't save yet - there's no clerkId, and writing to the guest store now
 * would strand the plan there (no guest->account migration exists). Instead we
 * stash the finished intake here and send the user to the auth screen. Once
 * they resolve an identity (sign in OR continue as guest), the (app) layout
 * drains this blob and saves the plan under whoever they became. The save
 * simply happens AFTER identity is known rather than before, which is what
 * makes "onboarding first, then sign in" work without a migration.
 */
import { withChangeSource } from '@/lib/planChangeSource';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { SupabaseClient } from '@supabase/supabase-js';
import { saveBasicInfo } from '@/lib/bodyStats';
import { track } from '@/lib/analytics';
import {
  markOnboardingDone,
  onboardingIdentity,
  saveOnboardingProfile,
  type DailyTargets,
  type OnboardingAnswers,
} from '@/lib/onboarding';
import { saveProgram, type GeneratedProgram } from '@/lib/programData';
import { getDeviceId } from '@/lib/deviceId';
import { invalidateProfile } from '@/lib/profileReads';
import { revealChoiceFor } from '@/lib/revealChoice';
import { claimVisitorInputs } from '@/lib/visitorInputs';

const PENDING_KEY = 'pending_onboarding_v1';

export interface PendingOnboarding {
  answers: OnboardingAnswers;
  targets: DailyTargets | null;
  /** Stashed by builds that still saved a starter week. Read by nothing now. */
  plan?: unknown;
  /** The goal program (phases to the target). Saved only under a real account;
   *  guests have no program store. Older blobs predate the field. */
  program?: GeneratedProgram | null;
  /** True when Drona built `program` (the guest path), false when it is the
   *  phone-made starter. A Drona plan spends the account's one free goal
   *  build once it is saved. Older blobs predate the field: read as false. */
  programByDrona?: boolean;
  /** Whether to actually create the routines, or just save the profile. */
  createPlan: boolean;
  /** Where to land after the plan is drained under the resolved identity. */
  dest: '/(app)' | '/(app)/routines';
  weightUnit: 'kg' | 'lbs';
  goalWeightKg: number | null;
  /** The short "Use my own AI" path (goal and weight only, no program): after
   *  sign-up the paywall opens on the Your own AI side, then the connector
   *  screen. Older blobs predate the field: read as false. */
  connectFirst?: boolean;
}

export async function setPendingOnboarding(blob: PendingOnboarding): Promise<void> {
  try {
    await AsyncStorage.setItem(PENDING_KEY, JSON.stringify(blob));
  } catch {
    /* best-effort; if this fails the user just lands on auth with no saved plan */
  }
}

export async function hasPendingOnboarding(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(PENDING_KEY)) != null;
  } catch {
    return false;
  }
}

async function getPendingOnboarding(): Promise<PendingOnboarding | null> {
  try {
    const raw = await AsyncStorage.getItem(PENDING_KEY);
    return raw ? (JSON.parse(raw) as PendingOnboarding) : null;
  } catch {
    return null;
  }
}

export async function clearPendingOnboarding(): Promise<void> {
  try {
    await AsyncStorage.removeItem(PENDING_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Consume any pending intake and save it under the now-resolved identity.
 * Idempotent and safe to call on every (app) mount: no-ops when nothing is
 * pending. Clears the blob only after a successful save so a mid-save crash
 * leaves it to retry next launch. Returns the intended landing route when a
 * plan was drained (the caller skips the first-run check and routes there), or
 * null when nothing was pending.
 */
export async function drainPendingOnboarding(target: {
  isGuest: boolean;
  clerkId: string | null;
  client: SupabaseClient;
}, hooks?: {
  /** Called once a stashed sign-up is found, before the slow saves start. */
  onStart?: () => void;
}): Promise<{ dest: PendingOnboarding['dest']; firstPhaseId: string | null; connectFirst: boolean } | null> {
  const pending = await getPendingOnboarding();
  if (!pending) return null;
  hooks?.onStart?.();

  const identity = onboardingIdentity(target.isGuest ? null : target.clerkId);
  await saveOnboardingProfile(pending.answers, pending.targets, target);
  if (!target.isGuest) void claimVisitorInputs(target.client, getDeviceId);
  if (pending.weightUnit) await saveBasicInfo({ weightUnit: pending.weightUnit });
  if (pending.goalWeightKg && pending.goalWeightKg > 0) {
    await saveBasicInfo({ goalWeight: pending.goalWeightKg });
  }
  // The program only. Onboarding no longer saves workouts: phase 1's split is
  // built from the Goal screen once this account exists. A blob stashed by an
  // older build may still carry `plan`; it is ignored rather than saved.
  // Phase 1's id comes back so the caller can open its build straight away.
  const firstPhaseId = pending.createPlan && pending.program
    ? await saveOnboardingProgram(pending.program, target)
    : null;
  // Drona built this plan before the account existed, on the guest path. That
  // was the account's one free goal plan, so spend it now that it is saved.
  if (firstPhaseId && pending.programByDrona) await markFreeGoalBuildUsed(target.client);
  await markOnboardingDone(identity);
  await clearPendingOnboarding();
  // Closes the funnel opened by onboarding_completed{outcome:'handed_to_signup'}.
  track('onboarding_pending_drained', {
    created_plan: pending.createPlan,
    reveal_choice: revealChoiceFor(pending.dest),
    // The drain saves no routines any more (phase 1 is built from the Goal
    // screen), and a fresh blob has no `plan` at all: reading its .length
    // threw AFTER the blob was cleared, losing the post-signup destination.
    routines: 0,
    is_guest: target.isGuest,
    connect_first: pending.connectFirst === true,
  });
  return { dest: pending.dest ?? '/(app)', firstPhaseId, connectFirst: pending.connectFirst === true };
}

/**
 * Save the onboarding program under a real account and return phase 1's id.
 * Guests get nothing here; the Goal & Plan screen already needs a Clerk id,
 * which is why a guest's prompt asks them to sign in rather than to build.
 *
 * Best-effort by design, and deliberately not retried. Blocking the finish
 * line on this insert would trap the user behind a network blip holding a
 * plan they cannot reach, which is the worse failure. The program is also
 * the one artifact with a first-class path back: losing it lands the user on
 * Goal & Plan's "No program yet / Build a program" empty state, one tap from
 * the dashboard's Goal button, which rebuilds it with the coach. That is the
 * recovery, so a silent null here costs a detour, not the feature.
 */
export async function saveOnboardingProgram(
  program: GeneratedProgram,
  target: { isGuest: boolean; clerkId: string | null; client: SupabaseClient },
): Promise<string | null> {
  if (target.isGuest || !target.clerkId) return null;
  try {
    const { phaseIds } = await saveProgram(withChangeSource(target.client, 'onboarding'), target.clerkId, program);
    return phaseIds[0] ?? null;
  } catch (e) {
    console.warn('[onboarding] program save failed; routines save unlinked', e);
    return null;
  }
}

/**
 * Spend the account's one free goal plan build (migration
 * 20261106130000_free_goal_build). Best-effort: a failure leaves the build
 * unspent, which only means a free user may get one more Drona build later.
 * Never blocks the finish line.
 */
async function markFreeGoalBuildUsed(client: SupabaseClient): Promise<void> {
  try {
    const { error } = await client.rpc('mark_free_goal_build_used');
    invalidateProfile();
    if (error) console.warn('[onboarding] mark_free_goal_build_used failed', error.message);
  } catch (e) {
    console.warn('[onboarding] mark_free_goal_build_used threw', e);
  }
}
