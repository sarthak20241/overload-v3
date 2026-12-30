/**
 * Product analytics (PostHog).
 *
 * One client, created once at import. Everything else in the app goes through
 * `track()` / `screen()` / `identifyUser()` so event names live in ONE place
 * and can't drift between screens.
 *
 * Why a module singleton and not just the React context: half the interesting
 * moments happen in plain functions (lib/dietData.ts, lib/workouts.ts, the
 * sync queue), not in components. `usePostHog()` can't reach those. The
 * provider in app/_layout.tsx is handed THIS client, so the hook and the
 * singleton are the same instance.
 *
 * No key configured (EXPO_PUBLIC_POSTHOG_KEY absent) = every call is a silent
 * no-op. Dev builds, CI and eval scripts therefore cost nothing and never
 * pollute the production project.
 *
 * Screen views are captured MANUALLY (components/AnalyticsBridge.tsx) because
 * expo-router does not expose a NavigationContainer for PostHog's autocapture
 * to hook into. `captureScreens` stays false in the provider.
 */
import PostHog from 'posthog-react-native';
import * as Updates from 'expo-updates';
import { otaSuperProps } from '@/lib/otaProps';

const KEY = process.env.EXPO_PUBLIC_POSTHOG_KEY ?? '';
const HOST = process.env.EXPO_PUBLIC_POSTHOG_HOST ?? 'https://us.i.posthog.com';

/**
 * Session replay is ON here but the real switch is server-side: PostHog only
 * records when "Record user sessions" is enabled in project settings. That
 * means replay can be killed from the dashboard without shipping a build —
 * the reason it is safe to turn on for launch.
 */
export const posthog = KEY
  ? new PostHog(KEY, {
      host: HOST,
      // Application Installed / Updated / Opened / Became Active / Backgrounded.
      // These give us installs and opens for free, without an attribution SDK.
      captureAppLifecycleEvents: true,
      enableSessionReplay: true,
      sessionReplayConfig: {
        // Despite the name, `true` masks ALL text on React Native, not just
        // inputs, which turned every replay into grey boxes. A fitness log is
        // not sensitive, so text stays legible; the places that show an email,
        // a name or a sign-in code wrap themselves in <PostHogMaskView>
        // (the sign-in card, the profile email).
        maskAllTextInputs: false,
        maskAllImages: false,
        maskAllSandboxedViews: true,
        captureLog: true,
        captureNetworkTelemetry: true,
      },
      // Works only while "Enable exception autocapture" is on in the PostHog
      // project (Settings, Error tracking). It was off until 2026-12-28, so no
      // native crash was ever reported before that day.
      errorTracking: {
        autocapture: {
          uncaughtExceptions: true,
          unhandledRejections: true,
          nativeCrashes: true,
          console: ['error'],
        },
      },
      // A workout can run for an hour with the phone on airplane mode in a
      // gym basement. Keep the session id stable across a cold start so the
      // funnel doesn't split a single visit into two.
      enablePersistSessionIdAcrossRestart: true,
      // Batch size for uploads. @posthog/react-native-plugin passes it to the
      // native SDK on iOS and Android (config.flushAt), which also batches
      // replay frames by it, and a batch that is not full yet is lost when the
      // app is killed. One simulator kill test each: ~12 s of video lost at the
      // default of 20, ~7 s at 5. Events stay on the phone and arrive on the
      // next launch either way. Cost: about 4x more, smaller uploads.
      flushAt: 5,
    })
  : null;

/**
 * Every event the app can send. Adding a name here is the only way to send it,
 * which keeps the PostHog project free of `workout_finished` vs
 * `workout_completed` duplicates.
 */
export type AnalyticsEvent =
  // ── A bottom-tab switch: ms from the tap to the tab library's focus, and to
  //    the JS thread being free again (lib/tabShown.ts) ──────────────────────
  | 'tab_switch'
  // ── Saved data read from disk at launch: ms for the first screen's part and
  //    for all of it (lib/localCache.ts) ─────────────────────────────────────
  | 'cache_hydrate'
  // ── Onboarding: the first funnel we care about ────────────────────────────
  | 'onboarding_started'
  | 'onboarding_step_viewed'
  | 'onboarding_step_completed'
  | 'onboarding_back'
  | 'onboarding_skipped'
  | 'onboarding_path_chosen'
  // The session-length step's Custom card opened its minutes wheel (lib/sessionLength.ts).
  | 'onboarding_session_custom_opened'
  | 'onboarding_plan_generated'
  | 'onboarding_plan_failed'
  // The plan reveal's Drona button (lib/planEdit.ts): sheet opened, a change
  // sent, and how it came back.
  | 'onboarding_plan_edit_opened'
  | 'onboarding_plan_edit_sent'
  | 'onboarding_plan_edit_done'
  | 'onboarding_plan_edit_sign_up'
  | 'onboarding_completed'
  | 'onboarding_pending_drained'
  // ── Auth ─────────────────────────────────────────────────────────────────
  | 'signup_started'
  | 'signup_resumed'
  | 'signed_up'
  | 'signed_in'
  // Where the person came from: Play install referrer (Android, once per
  // install, lib/installSource.ts) and the onboarding question (both stores).
  | 'install_attributed'
  | 'acquisition_source_answered'
  | 'signed_out'
  | 'auth_failed'
  // The sign-in screen opened, and on which tab (onboarding opens Register).
  | 'auth_screen_opened'
  // Silent re-sign-in before Clerk's 7-day session end (SessionRefreshGate).
  | 'session_refreshed'
  | 'session_refresh_skipped'
  | 'session_refresh_failed'
  // Fresh store install waiting on the splash for the newest update
  // (FirstOpenUpdateGate): outcome reloading / up_to_date / timed_out / failed.
  | 'first_open_update'
  // The same update landing after that wait, on the welcome screen: outcome
  // reloading / too_late (already tapped) / failed.
  | 'first_open_update_late'
  // The mic closed: who wrote the words (path: phone / server / none), and why
  // the phone's own engine did not. Never the words (MicButton).
  | 'voice_input'
  | 'account_deleted'
  | 'guest_mode_entered'
  | 'guest_converted'
  // ── Activation: the core loop ────────────────────────────────────────────
  | 'start_workout_modal_opened'
  | 'workout_start_selected'
  | 'workout_started'
  | 'workout_restored'
  | 'workout_resume_prompted'
  | 'exercise_started'
  | 'set_logged'
  | 'set_deleted'
  | 'set_type_changed'
  | 'rest_started'
  | 'rest_skipped'
  | 'workout_card_action'
  | 'widget_opened'
  | 'widget_food_used'
  | 'widget_guide'
  | 'exercise_finished'
  | 'exercise_added'
  | 'exercise_removed'
  | 'exercise_selected'
  | 'custom_exercise_created'
  | 'exercise_note_saved'
  | 'exercise_clip_opened'
  | 'exercise_form_search_opened'
  | 'superset_created'
  | 'exercise_reordered'
  | 'superset_broken'
  // The warm-up block at the top of a workout, and the yoga one offered on the TODAY card.
  | 'warmup_done'
  | 'warmup_skipped'
  | 'yoga_warmup_toggled'
  // The TODAY card's one small line: seen (once a day), its sheet opened, and the yoga flow done by itself on a rest day.
  | 'today_line_seen'
  | 'today_line_opened'
  // The "still open" card: a session of the plan from an earlier day, and what they chose.
  | 'still_open_shown'
  | 'still_open_answered'
  | 'yoga_flow_opened'
  | 'yoga_flow_closed'
  | 'workout_paused'
  | 'workout_resumed'
  | 'workout_minimized'
  | 'workout_reopened'
  | 'workout_finish_opened'
  | 'workout_completed'
  | 'workout_discarded'
  | 'workout_share_opened'
  | 'review_prompt_requested'
  | 'rate_app_opened'
  | 'feedback_ask_shown'
  | 'feedback_sent'
  | 'workout_edited'
  | 'workout_edit_failed'
  | 'workout_preference_changed'
  | 'music_app_opened'
  | 'routine_created'
  | 'routine_save_failed'
  | 'routine_deleted'
  | 'routine_sync_answered'
  | 'today_suggestion_tapped'
  // Drona's weekly card (P0: request + notice).
  | 'drona_card_shown'
  | 'drona_card_acted'
  | 'drona_card_dismissed'
  | 'drona_card_undone'
  | 'drona_auto_adjust_set'
  | 'drona_card_deferred'
  | 'drona_inbox_opened'
  | 'today_up_next_tapped'
  // The "Activity today" row on a TODAY sheet (from: preview | done; kinds) -> History's Activity view.
  | 'today_activity_tapped'
  | 'today_suggestion_requested'
  // Swap an exercise in the Today session preview, for this session only.
  | 'today_swap_opened'
  | 'today_exercise_swapped'
  // A built plan's exercise swapped before it is saved (Phase 1 workouts, lib/planSwap.ts).
  | 'plan_swap_opened'
  | 'plan_exercise_swapped'
  | 'plan_swap_undone'
  | 'today_swap_undone'
  // Swap an exercise in a running workout, before its first logged set.
  | 'workout_exercise_swapped'
  | 'history_workout_edit_opened'
  | 'history_workout_deleted'
  | 'share_started'
  | 'share_completed'
  | 'share_failed'
  | 'import_file_picked'
  | 'import_file_rejected'
  | 'import_started'
  | 'import_completed'
  | 'import_failed'
  // ── Body, health, readiness ──────────────────────────────────────────────
  | 'weight_logged'
  | 'body_fat_logged'
  | 'measurements_logged'
  | 'sleep_logged'
  // Steps typed by hand (Readiness row, dashboard Steps box): the sheet opened, a count saved.
  | 'steps_log_opened'
  | 'steps_logged'
  | 'health_connect_result'
  | 'health_sync_run'
  | 'health_sync_failed'
  | 'health_cardio_imported'
  | 'health_cardio_skipped'
  | 'health_export_toggled'
  | 'health_export_saved'
  | 'health_export_failed'
  | 'health_workouts_asked'
  | 'readiness_card_tapped'
  // Dashboard cardio row: the sheet, a session started from it, one logged after the fact.
  | 'cardio_sheet_opened'
  | 'steps_card_tapped'
  | 'history_view_switched'
  | 'cardio_started'
  | 'cardio_logged'
  // ── Progress photos ──────────────────────────────────────────────────────
  // Counts and choices only: never a weight, a day or anything in the picture.
  | 'progress_photos_opened'
  // The app asked for a photo (goal, due, weigh_in), and the answer.
  | 'progress_ask_shown'
  | 'progress_ask_answered'
  | 'workout_photo_added'
  | 'progress_photo_added'
  | 'progress_photo_deleted'
  | 'progress_photo_failed'
  | 'progress_compared'
  | 'progress_cloud_asked'
  | 'progress_cloud_changed'
  | 'progress_ai_changed'
  // ── Nutrition ────────────────────────────────────────────────────────────
  | 'meal_logged'
  | 'food_save_lost'
  | 'meal_undone'
  | 'meal_parse_started'
  | 'meal_parse_failed'
  // Photo food logging (lib/foodPhoto): the camera opened, and photos sent.
  | 'meal_photo_opened'
  | 'meal_photo_sent'
  | 'meal_auto_log_skipped'
  | 'parse_proposal_accepted'
  | 'parse_proposal_edited'
  | 'parse_proposal_rejected'
  | 'meal_wait_closed'
  | 'meal_ready_shown'
  | 'meal_result_opened'
  | 'parse_tier_changed'
  | 'auto_log_toggled'
  | 'food_searched'
  | 'food_picked'
  | 'quick_add_opened'
  // The food search's "Log it with Drona" row (or the keyboard's send): the
  // typed words go to the Nutrition food box instead of a catalog row. Against
  // food_picked, this is how often a manual search becomes an AI log.
  | 'food_search_ai_log'
  // Drona built a food or meal out of what the user said. Two events, not one:
  // the gap between them is how many proposals get dismissed, which is the only
  // read we have on whether the cards are worth showing.
  | 'drona_food_create_proposed'
  | 'drona_food_create_applied'
  // Drona's schedule card (change_schedule) and a session done elsewhere
  // (log_outside_workout): proposed vs applied, the same read as the food cards.
  | 'drona_schedule_proposed'
  | 'drona_schedule_applied'
  | 'drona_day_workout_proposed'
  | 'drona_day_workout_applied'
  | 'drona_outside_workout_proposed'
  | 'drona_outside_workout_saved'
  // The TODAY card took a new pick from Drona's schedule card.
  | 'today_pick_announced'
  // The TODAY card showed, or started, a day's own workout from Drona.
  | 'today_day_workout_shown'
  // No routines: TODAY offered a day from the person's own sessions (lib/historySplit),
  // and the offer to save that split as routines was shown, taken or put off.
  | 'history_split_offered'
  | 'history_split_saved'
  | 'history_split_dismissed'
  | 'ask_drona_tapped'
  | 'ask_drona_result'
  | 'saved_meal_saved'
  | 'name_meal_offer'
  | 'saved_meal_deleted'
  // Undo took the food out, but its new saved name stayed.
  | 'saved_meal_delete_failed'
  | 'meal_entry_updated'
  | 'meal_entry_deleted'
  | 'nutrition_targets_edited'
  | 'fuel_days_saved'
  | 'fuel_days_opened'
  | 'program_calories_from_goal_sheet'
  | 'program_chat_from_drona_card'
  | 'nutrition_day_changed'
  // Suggestions from the user's own logging habits, and "copy yesterday's
  // meal". Shown vs logged is the read on whether the guesses are any good.
  | 'food_suggestions_shown'
  | 'food_suggestion_logged'
  | 'food_suggestion_edited'
  | 'meal_copy_opened'
  | 'meal_copied'
  // ── Coach Drona ──────────────────────────────────────────────────────────
  | 'coach_opened'
  | 'coach_closed'
  | 'coach_gate_viewed'
  | 'coach_menu_option_selected'
  | 'coach_message_sent'
  | 'coach_response_received'
  | 'coach_failed'
  | 'coach_new_chat_started'
  | 'coach_generation_stopped'
  // Goal intake (components/program/GoalIntake): the question screens before
  // Drona plans a new program. step_viewed per screen, then sent or skipped.
  | 'goal_intake_step_viewed'
  | 'goal_intake_sent'
  | 'goal_intake_skipped'
  | 'goal_intake_build_tapped'
  // A sheet closed while Drona worked, kept to finish out of sight.
  | 'coach_kept_working'
  // Drona finished out of sight: a notification sent (or not), and opened.
  | 'ready_notice_sent'
  | 'ready_notice_opened'
  | 'coach_message_copied'
  | 'food_text_reused'
  | 'food_followup_cancelled'
  | 'coach_message_select_opened'
  | 'coach_history_opened'
  | 'coach_conversation_opened'
  | 'coach_conversation_deleted'
  | 'coach_citation_tapped'
  | 'coach_workout_edit_proposed'
  | 'coach_workout_edit_applied'
  | 'coach_targets_applied'
  | 'food_box_card_opened'
  | 'coach_targets_dismissed'
  | 'coach_routines_saved'
  // That save failed, or was still running after 15 s (lib/routineSave.ts).
  | 'coach_routines_save_failed'
  | 'coach_routines_save_stalled'
  // Routines a failed save wrote could be neither removed nor unlinked.
  | 'coach_routines_cleanup_failed'
  | 'coach_program_applied'
  | 'insight_tapped'
  | 'today_tell_drona'
  | 'insight_dismissed'
  // ── Programs (Drona-managed goal plans) ──────────────────────────────────
  | 'program_viewed'
  | 'program_phase_expanded'
  | 'program_split_build_started'
  // A built phase plan kept on the device until Save (lib/phaseDraft.ts).
  | 'phase_draft_restored'
  | 'phase_draft_saved'
  // The next phase, built in the background for Pro (lib/phaseBuild.ts).
  | 'phase_auto_built'
  | 'phase_auto_build_failed'
  | 'next_phase_card_shown'
  | 'next_phase_card_tapped'
  // The phase-ready popup put off: it flew into the dashboard bell.
  | 'next_phase_ready_later'
  // The dashboard's getting-started checklist (lib/startGuide.ts).
  | 'start_guide_shown'
  | 'start_guide_step_tapped'
  | 'start_guide_dismissed'
  // The film tour after sign-up (components/onboarding/SignupTour.tsx).
  | 'signup_tour_shown'
  | 'signup_tour_scene'
  | 'signup_tour_done'
  // The phase 1 build after the paywall opened (lib/signupNext.ts).
  | 'phase1_build_opened'
  // Sign-up's built phase 1: Back or the button opened Drona to change it (lib/signupBuild.ts).
  | 'signup_plan_refine_opened'
  // Spotlight intro + first-visit hints (components/spotlight/).
  | 'spotlight_shown'
  | 'spotlight_done'
  | 'spotlight_missed'
  // A guide we asked for from the server that this build cannot show.
  | 'spotlight_server_invalid'
  // The food guide's example meal: filled, sent, Add tapped (never saved).
  | 'food_guide_example'
  // The dashboard's floating log-food button (components/home/HomeLogButton.tsx).
  | 'home_log_food_tapped'
  | 'program_phase_advanced'
  | 'program_completed'
  | 'program_ended'
  | 'program_phase_viewed'
  | 'program_phase_opened'
  | 'program_pillar_opened'
  | 'program_pillar_viewed'
  | 'program_pillar_adjust' // Adjust with Drona on a Train / Eat / Recover screen: { pillar, seq }
  | 'program_metrics_save_failed'
  | 'program_metric_logged'
  | 'goal_metrics_viewed'
  // ── Profile & settings ───────────────────────────────────────────────────
  | 'theme_changed'
  | 'units_changed'
  | 'profile_field_changed'
  | 'notification_permission_result'
  // Server push (lib/pushRegistration.ts): Drona's soft ask, its answer, a tapped push.
  | 'push_ask_shown'
  | 'push_ask_answered'
  | 'push_opened'
  // A phone that said yes: saved for this account, or why not (step token | save, detail).
  | 'push_token_saved'
  | 'push_token_failed'
  // The notification switches and the offer of the workout reminder (components/push).
  | 'push_prefs_changed'
  | 'workout_reminder_ask_shown'
  | 'workout_reminder_ask_answered'
  | 'offline_banner_shown'
  // ── Money ────────────────────────────────────────────────────────────────
  | 'limit_reached'
  | 'upgrade_prompt_tapped'
  | 'invite_opened'
  | 'invite_redeemed'
  | 'invite_failed'
  | 'invite_store_code'
  | 'invite_apple_offer_opened'
  | 'referral_opened'
  | 'referral_shared'
  | 'ai_connect_opened'
  | 'ai_connect_link_copied'
  | 'ai_connect_app_switched'
  | 'ai_connect_app_opened'
  | 'ai_connect_details_toggled'
  | 'milestone_upsell_shown'
  | 'milestone_upsell_snoozed'
  | 'paywall_viewed'
  // The day 2 offer (lib/quickOffer.ts): its lower prices came on screen, they ran out on screen,
  // its one notification was set for later, and that notification was turned on or off under More.
  // `offer: 'day2'` on each; events with no `offer` are the old 30-minute one.
  | 'quick_offer_shown'
  | 'quick_offer_ended'
  | 'quick_offer_notice_set'
  | 'quick_offer_notice_switched'
  | 'paywall_dismissed'
  | 'paywall_step_advanced'
  | 'paywall_plan_selected'
  | 'paywall_plans_expanded'
  | 'paywall_skipped'
  | 'paywall_signed_out'
  | 'paywall_code_tapped'
  | 'paywall_store_retry'
  | 'paywall_store_down'
  | 'paywall_success_cta'
  | 'paywall_more_opened'
  | 'connect_nudge_tapped'
  // We flagged the account by hand; the app opened the setup on launch.
  | 'connect_opened_on_launch'
  | 'connect_nudge_dismissed'
  | 'paywall_side_switched'
  | 'paywall_side_unavailable'
  | 'paywall_period_selected'
  | 'purchase_started'
  | 'purchase_pending'
  | 'purchase_pending_resolved'
  | 'purchase_completed'
  | 'purchase_failed'
  | 'purchase_restore_started'
  | 'purchase_restored'
  | 'purchase_restore_failed'
  | 'trial_started'
  | 'trial_reminder_scheduled'
  | 'subscription_changed'
  | 'plan_detail_viewed'
  | 'plan_detail_bounced'
  | 'manage_subscription_opened';

export type AnalyticsProps = Record<string, string | number | boolean | null | undefined>;

/** Drop undefined keys so PostHog property definitions stay clean. */
type CleanProps = Record<string, string | number | boolean | null>;

function clean(props?: AnalyticsProps): CleanProps | undefined {
  if (!props) return undefined;
  const out: CleanProps = {};
  for (const [k, v] of Object.entries(props)) {
    if (v !== undefined) out[k] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Send one product event. Safe to call anywhere, including before login. */
export function track(event: AnalyticsEvent, props?: AnalyticsProps): void {
  try {
    posthog?.capture(event, clean(props));
  } catch {
    // Analytics must never break a workout.
  }
  crashStep(event);
}

/**
 * One line in the "what happened just before" list that PostHog attaches to a
 * crash or error report, native crashes too. Screens and product events add
 * theirs by themselves; call this for a step with no event of its own (the
 * camera starting, say). It sends nothing until something breaks. No personal
 * text here: say what the app did, not what the person wrote.
 */
export function crashStep(message: string, props?: AnalyticsProps): void {
  try {
    posthog?.addExceptionStep(message, clean(props));
  } catch {}
}

/** Send a screen view. Called by AnalyticsBridge on every route change. */
export function screen(name: string, props?: AnalyticsProps): void {
  try {
    posthog?.screen(name, clean(props));
  } catch {}
  crashStep(`Screen: ${name}`);
}

/**
 * Tie the anonymous device to a real account. PostHog merges the pre-signup
 * events into the same person, so the onboarding funnel survives signup.
 */
export function identifyUser(userId: string, props?: AnalyticsProps): void {
  try {
    posthog?.identify(userId, clean(props));
  } catch {}
}

/** Update person properties without re-identifying (tier changes, level ups). */
export function setUserProps(props: AnalyticsProps): void {
  try {
    const cleaned = clean(props);
    if (cleaned) posthog?.capture('$set', { $set: cleaned });
  } catch {}
}

/**
 * Person properties that keep their FIRST value (where someone came from).
 * Often called before sign-up. The client runs in personProfiles
 * 'identified_only', where a raw `$set_once` capture from an anonymous visitor
 * never reaches a person. setPersonProperties creates the profile first, and
 * PostHog merges it into the account on identify.
 */
export function setUserPropsOnce(props: AnalyticsProps): void {
  try {
    const cleaned = clean(props);
    if (cleaned) posthog?.setPersonProperties(undefined, cleaned, false);
  } catch {}
}

/** Sign-out: forget the person so the next user on this phone is separate. */
export function resetAnalytics(): void {
  try {
    posthog?.reset();
  } catch {}
  // reset() keeps the crash steps, and they belong to the person who left. The
  // SDK has no public call to clear them (4.87.3), and its native copy cannot be
  // cleared from here, so the line below marks where the next person begins.
  try {
    (posthog as unknown as { _errorTracking?: { clearExceptionSteps?: () => void } } | null)
      ?._errorTracking?.clearExceptionSteps?.();
  } catch {}
  crashStep('Signed out: any step before this is from the account before');
  // reset() wipes super properties; which OTA the phone runs is still true.
  registerOtaProps();
}

/**
 * Push buffered events now. Await it before a sign-out or account delete:
 * the bridge resets the person the moment the session drops, so anything
 * still in the queue after that would land on a stranger. Best effort;
 * resolves either way.
 */
export async function flushAnalytics(): Promise<void> {
  try {
    await posthog?.flush();
  } catch {}
}

/**
 * Report a caught error to PostHog error tracking. For the catch blocks that
 * already emit a `*_failed` product event: the event says it broke, this says
 * why, with a stack. Never throws.
 */
export function trackError(error: unknown, context?: AnalyticsProps): void {
  try {
    posthog?.captureException(error instanceof Error ? error : new Error(String(error)), clean(context));
  } catch {}
}

/**
 * Super properties ride on EVERY event from now on (until unregistered).
 * Used for the one or two facts every question gets sliced by that are not
 * person properties: is this a guest session.
 */
export function registerSuperProps(props: AnalyticsProps): void {
  try {
    const cleaned = clean(props);
    if (cleaned) void posthog?.register(cleaned);
  } catch {}
}

/**
 * `workout_started` fires inside the WorkoutProvider, which cannot see which
 * surface pushed the workout route. The surface stamps its name here right
 * before `router.push('/workout/...')`, and the provider consumes it once.
 * A stale stamp (push that never mounted) is dropped after 30s.
 */
let pendingWorkoutSource: { source: string; at: number } | null = null;

export function markWorkoutSource(source: string): void {
  pendingWorkoutSource = { source, at: Date.now() };
}

export function consumeWorkoutSource(): string {
  const p = pendingWorkoutSource;
  pendingWorkoutSource = null;
  if (!p || Date.now() - p.at > 30_000) return 'unknown';
  return p.source;
}

/** True when a real key is configured. Used by the provider to skip mounting. */
export const analyticsEnabled = !!posthog;

/**
 * Which OTA update this phone runs (id, channel, runtime, publish time,
 * embedded or downloaded) on every event: lib/otaProps.ts. $app_version and
 * $app_build only name the store binary, which stays the same through OTAs.
 * Registered once here, as soon as the client exists, and again after a
 * sign-out reset. A reload into a newer OTA re-runs this module, so the
 * values follow the bundle that is running.
 */
function registerOtaProps(): void {
  if (!posthog) return;
  try {
    registerSuperProps(
      otaSuperProps({
        isEnabled: Updates.isEnabled,
        updateId: Updates.updateId,
        channel: Updates.channel,
        runtimeVersion: Updates.runtimeVersion,
        createdAt: Updates.createdAt,
        isEmbeddedLaunch: Updates.isEmbeddedLaunch,
      }),
    );
  } catch {}
}

registerOtaProps();

// One network reload per app session at most: a user outside the experiment
// must not pay a reload on every paywall open. A failed reload clears it, so
// the next paywall open tries again.
let flagsReload: Promise<void> | null = null;

export type FlagRead = { variant: string; fromFlag: boolean };

/**
 * A PostHog feature flag's variant, or `fallback` when PostHog is off, the
 * flag is unknown, or it does not load in `timeoutMs`. `fromFlag` says which:
 * a fallback is not a real exposure, and the A/B analysis must know. Never
 * throws: an A/B test must never block a screen.
 */
export async function getFlagVariant(flag: string, fallback: string, timeoutMs = 1500): Promise<FlagRead> {
  const miss: FlagRead = { variant: fallback, fromFlag: false };
  if (!posthog) return miss;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // The reload this call waits on, so the timeout drops only that one.
  let waitedOn: Promise<void> | null = null;
  try {
    const read = (async (): Promise<FlagRead> => {
      const now = posthog!.getFeatureFlag(flag);
      if (typeof now === 'string') return { variant: now, fromFlag: true };
      if (!flagsReload) {
        // Only this reload may clear itself: a stale one (dropped on timeout)
        // must not null out a newer reload in flight.
        const mine: Promise<void> = Promise.resolve(posthog!.reloadFeatureFlagsAsync()).then(
          // The SDK resolves undefined on a failed request instead of
          // rejecting: treat that as a failure too, so a later open retries.
          (r) => { if (r === undefined && flagsReload === mine) flagsReload = null; },
          (e) => { if (flagsReload === mine) flagsReload = null; throw e; },
        );
        flagsReload = mine;
      }
      waitedOn = flagsReload;
      await flagsReload;
      const after = posthog!.getFeatureFlag(flag);
      return typeof after === 'string' ? { variant: after, fromFlag: true } : miss;
    })();
    // A reload that hangs is dropped on timeout, so the next open asks again
    // instead of waiting on it forever.
    const timeout = new Promise<FlagRead>((r) => { timer = setTimeout(() => { if (waitedOn && flagsReload === waitedOn) flagsReload = null; r(miss); }, timeoutMs); });
    return await Promise.race([read, timeout]);
  } catch {
    return miss;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
