import { type FoodBarCoachDeps, makeFoodBarCoach } from "./foodBarCoach.ts";
import type { FoodBarCoach } from "./askCoach.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { boxWords, preview, setTraceResponse, setTraceUserMessage } from "./traceText.ts";
import { inputOf, saveUserInput } from "./userInputs.ts";
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { createRemoteJWKSet, jwtVerify } from "npm:jose@5";
import {
  buildSystemPrompt,
  CATALOG_MODES,
  CREATE_CUSTOM_FOOD_TOOL,
  CREATE_CUSTOM_MEAL_TOOL,
  LIST_LOGGED_MEALS_TOOL,
  MEMORY_TOOL_NAMES,
  STRUCTURED_TOOLS,
  TERMINAL_TOOLS,
  withExerciseCatalog,
} from "./prompt.ts";
import { lookupAppGuide } from "./appGuide.ts";
import {
  type CardRow,
  cardsForContext,
  type MeasurementRow,
  memoryForContext,
  memoryRefusalOf,
  type MemoryRow,
  type PlanChangeRow,
  planChangesForContext,
  rememberExtras,
  summarizeMeasurements,
} from "./memory.ts";
import { envInt } from "../_shared/envInt.ts";
import { type FoodDaysStore, type GoalRow, readFoodDays } from "./foodDays.ts";
import { hidesOpening, LOAD_TOOLS, onDemandFor, OnDemandLoader, type OnDemandPacks, OpeningLine } from "./onDemandTools.ts";
import { applyPlanPatch, type PlanPatchResult, planPatchRequest, sanitizeCan } from "./planPatch.ts";
import { INTERRUPTED_NOTE, requireTool, retryTool, SONNET_MODEL, SONNET_SETTINGS, sonnetSettings, THINKING_ROOM, thinkingRoom, UPDATES_BETA, UPDATES_THINKING } from "../_shared/sonnet.ts";
import { isVoiceTurn, modelSettings, VOICE_MAX_TOKENS, VOICE_MODEL, withVoiceBlock } from "./voiceTurn.ts";
import { AI_LIMITS, FORM_PICTURE_LIMITS } from "../_shared/aiLimits.ts";
import { aiBlocked, connectRefusal } from "../_shared/connectAccess.ts";
import { cooldownBody, reserveProSlot } from "../_shared/aiCooldown.ts";
import {
  type FreeCorrection, freeFoodCapBody, NO_LOG_LEFT_REPLY, reserveFreeCorrection, settleFreeCorrection,
} from "./freeCorrections.ts";
import { isTimeZone, wallClock } from "../_shared/wallClock.ts";
import { AREAS as WORD_AREAS, QUESTIONS as WORD_QUESTIONS, YES as WORD_YES } from "../_shared/dronaWords.ts";
import { decideMoment, type MomentCandidate, momentRow } from "../_shared/dronaMoments.ts";
import { asNoul, type JevAnswer, type JevDeps, type JevUsage } from "./jev.ts";
import { dowOfISO, kcalOnDow, normalizeFuelDays } from "../_shared/fuelDays.ts";
import { fuelForPrompt, withPhaseFuelDays } from "./programFuel.ts";
import { withPhaseActivity } from "./programActivity.ts";
import { withPhaseMetrics } from "./programMetrics.ts";
import { weekStartOf } from "../_shared/dronaCards.ts";
import { catchMemory, factExtras, MEMORY_WRITER_MODEL, readMemoryRows, saveFactKit, saveResult } from "../_shared/dronaMemory.ts";
import type { DayTargetRow } from "../_shared/targetHistory.ts";
import {
  type CandidateFood,
  type MealType,
  mealForHour,
  type OffProduct,
  type ParseMealDeps,
  type ParseMealInput,
  type ParseMealResult,
  type ParseModelCall,
  type ParseStep,
  type PreviousItem,
  type RecentFoodContext,
  cacheRowToCandidate,
  runParseMeal,
  keepEnds,
  USER_TEXT_MAX_CHARS,
} from "./parseMeal.ts";
import {
  type FoodIntent,
  type FoodIntentDecision,
  type FoodIntentDeps,
  JEV_INTENT_FLOOR,
  isPreciseRequest,
  foodAutoFor,
  parseModeOf,
  tierSelectedOf,
  parseFoodAgentLaterMode,
  parseFoodFirstGateMode,
  firstMessageGoesToGate,
  parseFoodIntentMode,
  laterMessageGoesToAgent,
  routeFoodIntent,
  SAVED_MATCH_FLOOR,
  type SavedMealSummary,
  CREATE_ACTION_FLOOR,
  decideFoodAction,
  withPendingMeal,
  type FoodFollowup,
  readDraftResult,
  readReplyResult,
  skippedFollowup,
  type FoodAction,
  shouldRouteFoodIntent,
  agentAsked,
  continuesPendingMeal,
  wantsFoodAgent,
  cardQuestionFellToParse,
} from "./foodIntent.ts";
import { parseFoodBuildRecipeMode } from "./recipe.ts";
import { readJsonLimited } from "./bodyLimit.ts";
import { withSlotTargets } from "./routineSlots.ts";
import { cardsNote, withCardsNote } from "./cardNotes.ts";
import { attachmentTraceView, attachRefusal, readChatAttachments, withAttachments } from "./chatAttachments.ts";
import { dbGeminiGate, geminiLimits } from "./geminiBudget.ts";
import {
  drawFormPicture,
  type DrawResult,
  drawToolResult,
  FORM_PICTURE_BUCKET,
  FORM_PICTURE_TOOL_NAME,
  type GeminiUse,
  hidePictures,
  pictureFence,
  usdOf,
} from "./formPicture.ts";
import {
  type AssumedFat,
  foodPhotoModel,
  type HiddenName,
  markNewPhotoLines,
  parseFoodPhotoMode,
  photoDecline,
  photoDronaLine,
  photoParseMode,
  type PhotoRead,
  photoRefusal,
  photoToText,
  type PhotoText,
  photoTraceView,
  photoOneOn,
  photoWebOn,
  readMealPhoto,
  readPhotoRequest,
} from "./foodPhoto.ts";
import { FOOD_PHOTO_BUCKET, keepFoodPhotos, keepsPhotosFor } from "../_shared/foodPhotoKeep.ts";
import { type CardLine, cardMayBeCut, cardOriginsOf, readFoodContext, readPreviousItems, type FoodConversationContext, type PendingFoodMeal } from "./foodContext.ts";
import type { SavedMealForParse } from "./savedMeals.ts";
import { type FoodAgentOutcome, historyMessages, runFoodAgent } from "./foodAgent.ts";
import { catalogTextSearch, foodOneFor, oneRunMode, parseFoodOneSwitch } from "./foodOne.ts";
import { APP_TOPICS, readAppTopic } from "./foodOneApp.ts";
import { startHeartbeat } from "./streamHeartbeat.ts";
import {
  parseFoodThreadsMode,
  readThreadRequest,
  recordThreadMessage,
  servedForThread,
  supabaseThreadStore,
  threadForAgent,
  threadIsOpen,
  type WarmThread,
} from "./foodThreads.ts";
import { firstMessageSafe, parseFoodWarmMemoryMode, THREAD_KEPT_DAYS, threadTurnsMemory, warmThreadFrom } from "./foodWarmMemory.ts";
import {
  agentCouldUseThread,
  answeredByLabel,
  configureFoodBar,
  type DiaryReader,
  type FoodBarOutcome,
  type FoodBarThread,
  type FoodBarUsageRow,
  type FoodBarWarm,
  resolveFoodBarOutcome,
  runFirstMessage,
  runLaterMessage,
  runOneMessage,
  startFoodAgent,
  startFoodIntent,
  wouldDivertToCreate,
} from "./foodBar.ts";
import { searchFatSecret } from "./fatsecret.ts";
import {
  type DayClock,
  listLoggedMeals,
  type LoggedMealsStore,
  LOGGED_STEP4_COLS,
  type MealRowIn,
  todayFor,
  weekdayOf,
} from "./loggedMeals.ts";
import {
  type AutoLogSkip,
  type AutoLogStore,
  autoLogBlocker,
  idsInRowOrder,
  type LoggedSection,
  parseAbortFor,
  readAutoLogRequest,
  writeAutoLog,
} from "./autoLog.ts";
import type { PreciseCacheRow } from "./preciseCache.ts";
import { preciseAliasStore } from "./preciseAlias.ts";
import { voyageRerank } from "./rerank.ts";
import { runGeneratePlan, type TextCaller } from "./generatePlan.ts";
import { sessionCap } from "./sessionTime.ts";
import { unitsForContext } from "./userUnits.ts";
import { requestLanguage, withLanguage } from "./userLanguage.ts";
import { countryForTimezone } from "./searchCountry.ts";
import { type FoodRegion, foodRegionForTimezone, parseFoodRegionRulesMode, startEarlyRegionRead } from "./regionRules.ts";
import { catalogFor, type CatalogRow } from "./planCatalog.ts";
import { cardioAsk, cardioLeftOut, cardioSendBack } from "./cardioAsk.ts";
import { answerCard, hasExercises, type KitState, markSearch, outsideKit, requestKit, sendBack, typedPart } from "./kitCheck.ts";
import { needsRoutineCard, prepareRoutineCard, routineCardBackText, type RoutineCardStore } from "./routineCard.ts";
import { changeKit, factKitArgs, fromSignUpAnswer, type Kit, kitFromWords, readKit } from "../_shared/exerciseKit.ts";
import { freeGoalTurnKind, freePhaseBuildCandidate, freePhaseRefineCandidate } from "./freePhaseBuild.ts";
import { selectMatchRows } from "./ourSources.ts";
import { MEMORY_DAYS, type MemoryEntry, type OriginTrustMode } from "./userFoodMemory.ts";
import type { MatchCandidate, MatchItem } from "./preciseMatch.ts";
import {
  type AnonIntake,
  ANON_GOAL_LABEL,
  buildAnonEditMessage,
  buildAnonPhaseMessage,
  buildAnonProgramMessage,
  anonEditCallerIp,
  sanitizeAnonChange,
  sanitizeAnonHistory,
  sanitizeAnonIntake,
  sanitizeAnonPhase,
  sanitizeAnonProgram,
} from "./anonOnboarding.ts";
import { type HeldSections, leanUserContext, readHeldSections } from "./userContextLean.ts";
import { scheduleForContext, weekForContext } from "./schedule.ts";
import { readWeekPlan } from "./weekPlanRead.ts";
import type { HistorySplit } from "../_shared/historySplit.ts";
import { pickOwnDay } from "../_shared/ownPattern.ts";
import { addDaysISO, REST_DAYS_BACK, restDaysOf } from "../_shared/plannedDays.ts";
import { isYogaSearch, YOGA_SEARCH_FILTER, YOGA_SEARCH_NOTE } from "../_shared/yogaPoses.ts";
import {
  buildFoodBarTraceRow,
  createFoodBarTrace,
  fallbackReason,
  type FoodBarRequestView,
  type FoodBarTraceCollector,
  fromParseSteps,
  isRefusal,
  readRequestView,
  routerView,
  type ServedBody,
  servedText,
  type ServedView,
  servedView,
  summarize,
} from "./foodBarTrace.ts";
import { installClaudeBackup } from "../_shared/claudeBackup.ts";
import { backupSearch } from "./backupSearch.ts";

// Gemini answers when Claude is down (CLAUDE_BACKUP=off stops it). Before any call.
// Where Claude would search the web itself, Gemini searches with Exa.
const BACKUP_EXA_KEY = (Deno.env.get("EXA_API_KEY") ?? "").trim();
installClaudeBackup("ai-coach", BACKUP_EXA_KEY
  ? { search: (q, signal) => backupSearch(q, { apiKey: BACKUP_EXA_KEY, timeoutMs: 8_000, abortSignal: signal, log: (m) => console.log(m) }) }
  : {});

// Chat sends a short user summary and reads the big sections on demand
// (userContextLean.ts). LEAN_CHAT_CONTEXT=off sends the whole context again.
const LEAN_CHAT_CONTEXT = Deno.env.get("LEAN_CHAT_CONTEXT") !== "off";
// Chat loads the rules and tools few messages need only when it needs them
// (onDemandTools.ts). CHAT_ON_DEMAND=off (default) | on | 1 to 99, a share of users.
const CHAT_ON_DEMAND = Deno.env.get("CHAT_ON_DEMAND");

// Auth model: Supabase third-party Clerk auth covers PostgREST/Realtime but
// NOT Edge Functions. We deploy verify_jwt:false and verify the Clerk JWT
// ourselves against Clerk's JWKS. The same JWT is then forwarded to
// PostgREST when we call user-data RPCs — RLS gates everything.

const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY");
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
// Required. The dev-tenant default we used to fall back to was a privacy bug
// in disguise: a fresh deploy that forgot to set CLERK_ISSUER would silently
// accept JWTs from someone else's Clerk instance. Fail at module load instead.
const CLERK_ISSUER = Deno.env.get("CLERK_ISSUER");
if (!CLERK_ISSUER) {
  throw new Error(
    "CLERK_ISSUER env var is required. Set it to your Clerk Frontend API URL " +
    "(e.g. https://your-tenant.clerk.accounts.dev) in the Edge Function secrets.",
  );
}

// Paid and trialing users have no daily cap, only a cooldown
// (_shared/aiCooldown.ts). The 24h window is the free tier's, and the old
// Pro caps' while the cooldown migration is not applied yet.
const RATE_LIMIT_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Seconds until the oldest row in the rolling 24h window ages out. Only the
 *  pre-migration fallback needs it: the cooldown RPC returns its own wait. */
async function legacyRetryAfterSeconds(
  admin: SupabaseClient,
  table: "ai_coach_rate_limit" | "parse_meal_rate_limit",
  userId: string,
): Promise<number> {
  let retryAfter = Math.ceil(RATE_LIMIT_WINDOW_MS / 1000);
  const { data: oldest } = await admin
    .from(table)
    .select("request_at")
    .eq("user_id", userId)
    .gte("request_at", new Date(Date.now() - RATE_LIMIT_WINDOW_MS).toISOString())
    .order("request_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (oldest?.request_at) {
    const freesAtMs = new Date(oldest.request_at).getTime() + RATE_LIMIT_WINDOW_MS;
    retryAfter = Math.max(0, Math.ceil((freesAtMs - Date.now()) / 1000));
  }
  return retryAfter;
}
const MODEL = SONNET_MODEL;
// Rounds of "call tools, read the results" per message. 8 since Dec 11: the
// follow-through rules read before they offer a card, and a lasting change
// (a week away, new kit) can take several reads. Real chat turns used 1 to 3
// rounds in the 30 days before, so the cap only bites on long reads.
// scripts/day-change-eval mirrors it with MAX_HOPS.
const MAX_TOOL_ITERATIONS = 8;
// What the user sees when Sonnet declines a turn on safety grounds (a 200 with
// stop_reason "refusal" and no text). Rare for a fitness coach, but an empty
// bubble reads as a crash.
const REFUSAL_REPLY = "I can't help with that one. Ask me about your training, food or recovery.";
// Mode-aware token budgets. Chat replies stay tight (the rubric rewards
// concise coaching prose). Single-workout generation needs ~700–1500 tokens
// for the JSON tool input plus the 1-line intent. Plan generation easily
// pushes 2k+ tokens once you've got 4–6 days × 5–6 exercises with notes
// and a multi-sentence rationale. Without this split, plans silently fail
// when the model hits the cap mid-tool-emission → stop_reason flips to
// "max_tokens", the tool_use block is incomplete, and the client gets a
// `structured: null` payload.
// Every budget here went up ~30% with Sonnet 5.5, whose tokenizer counts the
// same text as ~30% more tokens than Sonnet 4.6's (1024, 2048, 4096, 6144
// before). Same outputs, same headroom. Sonnet 5.6 always thinks, and thinking
// spends the same budget, so each one is the answer's size plus THINKING_ROOM.
const CHAT_MAX_TOKENS = 1400 + THINKING_ROOM;
const GENERATE_WORKOUT_MAX_TOKENS = 2700 + THINKING_ROOM;
const GENERATE_PLAN_MAX_TOKENS = 5400 + THINKING_ROOM;
// generate_program has its own ceiling. Measured from a real 6-phase emission
// (~465 chars of prose per phase + ~250 of JSON keys/numbers) a schema-max
// 12-phase program is ~9.5k chars, roughly 2.4-2.7k tokens. 4096 covered that
// but thinly. Anthropic bills actual output, so the extra ceiling costs nothing
// on the typical 2-6 phase program and only exists for the tail. Truncation is
// still hard-errored (tool_truncated), never silently dropped.
const GENERATE_PROGRAM_MAX_TOKENS = 8000 + THINKING_ROOM;
const ANTHROPIC_MAX_TOKENS = CHAT_MAX_TOKENS; // default; overridden per-mode
// Every model-call timeout below reads its budget through the shared envInt
// (../_shared/envInt.ts), so any of them can be retuned from the Edge
// Function secrets without a redeploy. Defaults are unchanged, so an unset
// secret keeps today's behaviour exactly.
// Hard cap on a single Anthropic call — a guard against a HUNG upstream, not
// a latency budget. The original 30s was set from n=4 production samples and
// sat exactly on the p50 of real generate_plan runs: the 2026-07-19 eval
// (tools/plan-eval, 27 runs) measured p50 29.4s / p95 47.5s / max 48.6s, so
// 12/27 plans died at the abort and silently fell back to the deterministic
// starter plan. 80s clears the observed max with ~30s headroom while still
// killing a truly wedged connection. Note the onboarding client
// (lib/onboardingDrona.ts) aborts at 75s, so it gives up before we do.
const ANTHROPIC_TIMEOUT_MS = envInt("ANTHROPIC_TIMEOUT_MS", 80000);
// Dedicated short timeout for the pre-retrieval rewrite hop. It is a cheap,
// optional pre-step that runs synchronously before embed + the main coach call,
// so if Haiku hangs we bail fast to the raw message rather than block the whole
// turn for the full 80s ANTHROPIC_TIMEOUT_MS.
const RETRIEVAL_QUERY_TIMEOUT_MS = envInt("RETRIEVAL_QUERY_TIMEOUT_MS", 8000);

// parse_meal mode (AI food logging). Haiku for speed + cost: this fires on
// every meal, and the catalog does the nutrition work — the model only
// matches and converts quantities. Own rate bucket (parse_meal_rate_limit),
// NOT the coach chat bucket: meals happen several times a day and must not
// eat chat quota. Web search (tier 3 of the fallback ladder) is env-gated so
// it can be killed without a redeploy if costs or quality surprise us.
// Haiku 5.5 since 2026-10-11: 99/102 on the parse_meal eval against 98/102
// for Haiku 4.5, at a tenth of the per-token price. It thinks by default on
// unforced turns (the web lookup loop), so watch latency there.
const PARSE_MEAL_MODEL = "claude-haiku-5-5";

// ── Food intent routing (log vs create) ─────────────────────────────────────
// TypeSafe's Jev decides whether a message is "I ate this" or "save this for
// later". Absent key = the rung simply does not exist and the ladder starts at
// the model, which is a supported state rather than an error.
const JEV_API_KEY = Deno.env.get("JEV_API_KEY");

/**
 * off    | never runs, costs nothing. The kill switch.
 * shadow | runs and is RECORDED on the trace, but the parse proceeds exactly as
 *          today. Nothing a user sees changes.
 * on     | a 'create' answer diverts out of the parse.
 *
 * Defaults to shadow, and will until the create path it would divert INTO
 * exists. Flipping to 'on' before then would route a message to nothing, which
 * is worse than logging it. The shadow week is also how a threshold measured on
 * 46 messages I wrote myself gets checked against messages real people type.
 */
const FOOD_INTENT_MODE = parseFoodIntentMode(Deno.env.get("FOOD_INTENT_MODE"));

/** The food box thread store (foodThreads.ts, migration 20261106120000).
 *  off: nothing read or written (default). shadow: every message written after
 *  the answer, nothing read. on: also read, for the agent's index line and
 *  restore_card. The tables must exist before this leaves off. */
const FOOD_THREADS = parseFoodThreadsMode(Deno.env.get("FOOD_THREADS"));

/** Precise food box, step 2 (.planning/precise-food-logger-plan.md): after the
 *  first message of a thread, every message goes to the food agent and the
 *  router stops deciding who answers (foodIntent.ts laterMessageGoesToAgent,
 *  foodBar.ts runLaterMessage). off (default): exactly today's routing. */
const FOOD_AGENT_LATER = parseFoodAgentLaterMode(Deno.env.get("FOOD_AGENT_LATER"));

/** Precise food box, step 3: the FIRST message of a thread gets one Jev
 *  question, "a fully plain food log that asks for nothing else?" Plain goes
 *  to the parse; anything else, or unsure, to the food agent, which can use
 *  the parse already running (foodIntent.ts firstMessageGoesToGate, foodBar.ts
 *  runFirstMessage). off (default): exactly today's routing. */
const FOOD_FIRST_GATE = parseFoodFirstGateMode(Deno.env.get("FOOD_FIRST_GATE"));

/** Plan step 6: region rules in the Precise food prompts. on: the user's
 *  region comes from their time zone (regionRules.ts), the India rules go in
 *  the prompt only for India, examples follow the region, and an unknown zone
 *  gets no regional default. off (default): every prompt is today's. */
const FOOD_REGION_RULES = parseFoodRegionRulesMode(Deno.env.get("FOOD_REGION_RULES"));

/** The user's stored time zone, or null. Never rejects. One read per user
 *  client (one per request): every parse deps of the request and the food
 *  agent share it. */
const zoneReads = new WeakMap<SupabaseClient, Promise<string | null>>();
function readTimezone(userClient: SupabaseClient): Promise<string | null> {
  let p = zoneReads.get(userClient);
  if (!p) {
    p = Promise.resolve(userClient.from("user_profiles").select("timezone").maybeSingle())
      .then(({ data }: { data: { timezone?: unknown } | null }) => typeof data?.timezone === "string" ? data.timezone : null)
      .catch(() => null);
    zoneReads.set(userClient, p);
  }
  return p;
}

/** Precise food box, step 5: the food agent's build_recipe tool, a home dish
 *  built from the parts the user names and added up in code (recipe.ts). It
 *  rides on the later-mode agent (FOOD_AGENT_LATER, FOOD_FIRST_GATE). off
 *  (default): the agent has no build_recipe, exactly as today. */
const FOOD_BUILD_RECIPE = parseFoodBuildRecipeMode(Deno.env.get("FOOD_BUILD_RECIPE"));

/** Photo food logging (foodPhoto.ts): a parse_meal request may carry one or
 *  two photos and a note. One vision call reads them into foods and weights,
 *  and the words it makes go through the normal parse. off (default): a
 *  request with images gets a plain "type it" reply and costs nothing; a
 *  request without images is exactly today's either way. */
const FOOD_PHOTO = parseFoodPhotoMode(Deno.env.get("FOOD_PHOTO"));
/** Where the one food agent is on, it answers photos too. FOOD_PHOTO_ONE=off:
 *  photos go to the parse again. */
const FOOD_PHOTO_ONE = photoOneOn(Deno.env.get("FOOD_PHOTO_ONE"));
/** A photo's branded foods are looked up on the web, in Quick too, with a second
 *  search when the first finds no label (Pro). FOOD_PHOTO_WEB=off stops both. */
const FOOD_PHOTO_WEB = photoWebOn(Deno.env.get("FOOD_PHOTO_WEB"));
/** Keep the photos in a private bucket (_shared/foodPhotoKeep.ts): unset =
 *  nobody, on = everyone, account ids with commas, -id leaves one out. */
const FOOD_PHOTO_KEEP = Deno.env.get("FOOD_PHOTO_KEEP");
/** At most this many second searches for one photo meal. */
const PHOTO_SECOND_LOOKS = 3;
/** The photo read's model, switched by measurement (scripts/food-photo-eval).
 *  Default Gemini 3.1 Flash-Lite; Haiku reads when Gemini fails, and when
 *  GEMINI_API_KEY is not set. */
const FOOD_PHOTO_MODEL = foodPhotoModel(Deno.env.get("FOOD_PHOTO_MODEL"));
const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY") ?? null;
/** Pictures Drona draws to explain form (formPicture.ts). On when there is a
 *  Google key and the app can show them (ui: pictures_v1); FORM_PICTURE=off
 *  stops them. */
const FORM_PICTURE = (Deno.env.get("FORM_PICTURE") ?? "on").trim().toLowerCase() !== "off";
/** Gemini's limits we hold ourselves to (geminiBudget.ts): the free tier's
 *  15 RPM / 250K TPM / 500 RPD at 80% unless GEMINI_RPM, GEMINI_TPM,
 *  GEMINI_RPD or GEMINI_LIMIT_SHARE say otherwise. Near one, Haiku reads. */
const GEMINI_LIMITS = geminiLimits({
  GEMINI_RPM: Deno.env.get("GEMINI_RPM"),
  GEMINI_TPM: Deno.env.get("GEMINI_TPM"),
  GEMINI_RPD: Deno.env.get("GEMINI_RPD"),
  GEMINI_LIMIT_SHARE: Deno.env.get("GEMINI_LIMIT_SHARE"),
});
// Per try; a broken read is tried once more, then the normal parse runs.
// 20 s each keeps the worst case (two tries, then the parse) well inside the
// edge function's wall clock. A normal read takes 4 to 7 s.
const FOOD_PHOTO_TIMEOUT_MS = Math.min(Math.max(envInt("FOOD_PHOTO_TIMEOUT_MS", 20_000), 5_000), 30_000);

/** Precise food box, warm memory (foodWarmMemory.ts, plan sections 4 and 6):
 *  the later-mode agent (FOOD_AGENT_LATER, FOOD_FIRST_GATE) gets recall_food
 *  (the user's own food memory), the memory matches Jev already decided in
 *  this message's parse, remembered recipe parts in build_recipe, and, with
 *  FOOD_THREADS=on, the thread's first message, read_thread and
 *  search_threads. off (default): none of it, exactly as today. */
const FOOD_WARM_MEMORY = parseFoodWarmMemoryMode(Deno.env.get("FOOD_WARM_MEMORY"));

/** Jev gets a tighter timeout than the parse it runs beside. It is the FAST leg
 *  of a race it is supposed to win (measured ~700ms against a parse of 1.2s and
 *  up); one that takes longer than this has already lost its reason to exist,
 *  and the ladder below it is cheap. */
// envInt has no range, so the bounds are applied here: a 50ms override would
// make the rung useless and a 60s one would keep the trace open long after
// anyone cared.
const JEV_TIMEOUT_MS = Math.min(Math.max(envInt("JEV_TIMEOUT_MS", 2500), 500), 10_000);

/** The user's saved foods and meals, for the match question. Headers only: the
 *  question is "which of these is this", and the ingredient rows of every meal
 *  would be state that changes no answer while making every other answer worse
 *  (the jaggedness page is explicit that accuracy falls as the state fills with
 *  irrelevant detail).
 *
 *  Never throws. A user with no saved meals, a slow query, a missing table: all
 *  of them mean the same thing here, which is that the match question is not
 *  asked. Nothing about it may cost someone their meal log. */
/** The user's saved meals WITH their rows, read once per food message. The
 *  parser logs these rows when the message names one (savedMeals.ts), and the
 *  router gets its summary from the same read. Never throws: a failed read is
 *  an empty list, which is exactly the behaviour before saved meals existed. */
async function fetchSavedMealsForParse(userClient: SupabaseClient): Promise<SavedMealForParse[]> {
  try {
    const itemCols = "food_id, food_name, quantity, serving_unit, grams_logged, kcal, protein_g, carb_g, fat_g, fiber_g, position";
    const read = (cols: string) => userClient
      .from("saved_meals")
      .select(`id, name, kind, servings, serving_label, kcal, protein_g, carb_g, fat_g, saved_meal_items(${cols})`)
      .order("created_at", { ascending: false })
      .limit(60);
    let { data, error } = await read(`${itemCols}, origin`);
    if (error && stepFourColumnMissing(error)) ({ data, error } = await read(itemCols));
    if (error || !data) return [];
    const n = (v: unknown) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? 0 : Number(v));
    const nn = (v: unknown) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
    return (data as unknown as Record<string, unknown>[]).map((r) => ({
      id: String(r.id),
      name: String(r.name ?? ""),
      kind: r.kind === "recipe" ? "recipe" as const : "meal" as const,
      servings: n(r.servings) > 0 ? n(r.servings) : 1,
      serving_label: typeof r.serving_label === "string" ? r.serving_label : null,
      kcal: n(r.kcal),
      protein_g: n(r.protein_g),
      carb_g: n(r.carb_g),
      fat_g: n(r.fat_g),
      items: ((r.saved_meal_items as Record<string, unknown>[] | undefined) ?? [])
        .slice()
        .sort((a, b) => n(a.position) - n(b.position))
        .map((i) => ({
          food_id: typeof i.food_id === "string" ? i.food_id : null,
          food_name: String(i.food_name ?? ""),
          quantity: n(i.quantity) || 1,
          serving_unit: String(i.serving_unit ?? "serving"),
          grams: nn(i.grams_logged),
          kcal: n(i.kcal),
          protein_g: nn(i.protein_g),
          carb_g: nn(i.carb_g),
          fat_g: nn(i.fat_g),
          fiber_g: nn(i.fiber_g),
          origin: typeof i.origin === "string" ? i.origin : null,
        })),
    })).filter((m) => m.name.length > 0);
  } catch {
    return [];
  }
}

/** A reply as the app draws it (the decline channel every build has), with the
 *  change card it offers when the app coach made one. An app question starts
 *  no waiting meal; one that was already waiting stays. */
function replyDeclined(outcome: FoodBarOutcome, incoming: PendingFoodMeal | null, text: string) {
  const d = withPendingMeal({ message: outcome.reply! }, {
    decision: outcome.decision, incoming, text: outcome.coach ? "" : text, fromAgent: agentAsked(outcome.agent),
  });
  // coach_answer: not about food, so the app stays on the day it was on.
  return outcome.coach ? { ...d!, coach_answer: true, ...(outcome.coachCard ? { coach_card: outcome.coachCard } : {}) } : d;
}

/** The capability a client sends to say it can draw a create card in the food
 *  bar. Builds 110 (iOS) and 107 (Android) do not send it and cannot draw one,
 *  so for them a create is served as a log: exactly what they do today. */
const CLIENT_CAP_FOOD_CREATE = "food_create";
/** The build draws the one-tap variant chip from `alternatives`. */
const CLIENT_CAP_VARIANT_SWAP = "variant_swap";
/** The build knows an estimate with their own close food beside it. An older
 *  one would tag that estimate "your usual", so it gets no such choice. */
const CLIENT_CAP_GUESS_SWAP = "guess_swap";
/** The build opens one of Drona's change cards from a food box reply. */
const CLIENT_CAP_COACH_CARDS = "coach_cards";

function clientSupportsFoodCreate(body: Record<string, unknown>): boolean {
  return Array.isArray(body?.supports) && (body.supports as unknown[]).includes(CLIENT_CAP_FOOD_CREATE);
}

function clientSupportsVariantSwap(body: Record<string, unknown>): boolean {
  return Array.isArray(body?.supports) && (body.supports as unknown[]).includes(CLIENT_CAP_VARIANT_SWAP);
}

function makeDiaryReader(
  userClient: SupabaseClient,
  extra: { todayLocal?: string | null; tzOffsetMin?: number | null },
  /** Each line's food_id, source and fiber too (copy_lines). */
  full = false,
): DiaryReader {
  let clockP: Promise<DayClock> | null = null;
  return async (input) => {
    clockP ??= coachDayClock(userClient, extra);
    try {
      return await listLoggedMeals(input, await clockP, loggedMealsStore(userClient), full);
    } catch (e) {
      return { error: String(e) };
    }
  };
}

/** The router's answer as a trace pseudo-step, in the same shape __edge_timing
 *  already uses. parse_traces.steps is jsonb precisely so this needs no
 *  migration. This is the record we read after a week to find out whether a
 *  floor tuned on invented messages survives real ones. */
function foodIntentStep(d: FoodIntentDecision | null, outcome?: FoodBarOutcome): ParseStep[] {
  if (!d) return [];
  return [{
    iter: 9,
    tool: "__food_intent",
    input: {
      // What we DID, beside what we guessed. They differ whenever the policy
      // overrules Jev (a create under the bar, a parse vetoing an 'other'), and
      // those disagreements are the rows worth reading.
      action: outcome?.action ?? null,
      // What the policy chose before the reply or create call ran. Differs
      // from action only when that call failed and the bar fell back to log.
      planned_action: outcome?.planned ?? null,
      // The reply or create call in full: what the model wrote, what the user
      // was shown, the card it drafted, tokens, timing, and any error.
      followup: outcome?.followup ?? null,
      // A card was open and the message was a question or complaint that the
      // policy still sent to the parse (a verdict under the bar, or not Jev's).
      // That is the one path where the canned per-line breakdown can still
      // show, so it is counted here beside the agent-failure fallback.
      card_question_to_parse: cardQuestionFellToParse(d, outcome),
      // The agent's turns: which tools it called together, tokens and time.
      agent: outcome?.agent ?? null,
      intent: d.intent,
      source: d.source,
      confidence: d.confidence,
      note: d.note,
      // Why Jev's verdict was not used (timeout, error, under the floor).
      jev_miss: d.jevMiss ?? null,
      // The waiting-meal questions (carryPendingMeal): what Jev made of food
      // in this message, and of the meal that was waiting, if any.
      has_food: d.hasFood ?? null,
      pending_action: d.pendingAction ?? null,
      saved_match: d.savedMatch
        ? { id: d.savedMatch.id, name: d.savedMatch.name, confidence: d.savedMatch.confidence }
        : null,
      saved_floor: SAVED_MATCH_FLOOR,
      mode: FOOD_INTENT_MODE,
      // Recorded per row rather than assumed from the constant, so a trace read
      // months from now still says what bar it was judged against.
      floor: JEV_INTENT_FLOOR,
    },
  }] as ParseStep[];
}
// The DECIDE call's budget. It writes one line per item plus the Drona line,
// so it scales with the item count, and that ceiling went from 12 to 50
// (MAX_ITEMS_PER_PARSE). 1600 was sized for twelve; a long day would have been
// cut off mid-JSON. It matches the extract budgets - a cap, not a target, so
// an ordinary two-item meal costs exactly what it did before. 5000 until Haiku
// 5.5, which counts the same text as ~30% more tokens; 6500 since.
const PARSE_MEAL_MAX_TOKENS = 6500;
// #1 latency instrumentation: per-isolate parse counter; ==1 means the isolate
// was cold for this request (proxy for cold-start cost we cannot time inside).
let PARSE_ISOLATE_REQUESTS = 0;
const PARSE_WEB_SEARCH_ENABLED = Deno.env.get("PARSE_MEAL_WEB_SEARCH") !== "false";
// Fast mode's kill switch. "on" only honours what the CLIENT asked for; the
// server never routes anyone to fast on its own.
// Phase 7b: the precise-cache read short-circuit. Default ON, env kill-switch
// only, matching PARSE_MEAL_WEB_SEARCH - a cache that cannot be turned off
// without a redeploy is a cache that will be redeployed at the worst moment.
// Phase 7b: the Super tier. Default OFF - it spends money on every uncached
// item, so it has to be switched on deliberately rather than arrive with a
// deploy.
const PARSE_SUPER_MODE = Deno.env.get("PARSE_SUPER_MODE") ?? "off";
const PARSE_PRECISE_CACHE = Deno.env.get("PARSE_PRECISE_CACHE") !== "false";
// Auto (.planning/auto-food-mode-plan.md): Quick's call, then the branded lines
// are looked up as Precise does. Unset = nobody; "on" = everyone; or account
// ids with commas. Off, an app that asks for Auto gets Quick.
const FOOD_AUTO = Deno.env.get("FOOD_AUTO");
// The food box as one agent with tools (.planning/food-one-agent-plan.md,
// foodOne.ts): context from code, one model call for a plain log, the model
// gives facts and code multiplies. Unset or "off" = nobody: the agent does not
// run, and today's paths answer. "on" = everyone; or account ids with commas.
// A run that fails falls back to today's path for that message. The switch
// covers the agent only: the same change fixed today's path in parseMeal.ts
// (for_item, fallbackFromResolved), and those fixes run for everyone.
const FOOD_ONE_AGENT = parseFoodOneSwitch(Deno.env.get("FOOD_ONE_AGENT"));
/** The food box hands app questions and changes to Drona (askCoach.ts). "off" stops it. */
const FOOD_COACH = Deno.env.get("FOOD_COACH");
const PARSE_FAST_MODE = (Deno.env.get("PARSE_FAST_MODE") ?? "on") as "off" | "on";
// Precise, our sources first (ourSources.ts). off (default) | shadow (run the
// Jev match beside the web lookup and only record it on the trace) | on (serve
// an accepted row and skip the web). Anything unrecognised is off: this can
// only change what users are served when someone sets "on" on purpose.
// The user's own food memory (userFoodMemory.ts, migration 0149): on unless
// set to "off", a kill switch that needs no deploy.
const USER_FOOD_MEMORY = (Deno.env.get("USER_FOOD_MEMORY") ?? "on").trim().toLowerCase() !== "off";
/** Step 4: which numbers memory trusts. off (default) = today's, where any
 *  "manual" line ranks top; shadow = today's, and the parse trace records
 *  where trust by origin would differ; on = user_typed > label > catalog >
 *  recipe > guess = unknown. Turn on only after the clean-up has run, or old
 *  "manual" rows all read as unknown. */
const FOOD_ORIGIN_TRUST: OriginTrustMode = (() => {
  const v = (Deno.env.get("FOOD_ORIGIN_TRUST") ?? "off").trim().toLowerCase();
  return v === "on" || v === "shadow" ? v : "off";
})();
// Precise on Exa: one model-written retry search when the fixed ones miss.
const SEARCH_REWRITE = (Deno.env.get("SEARCH_REWRITE") ?? "on").trim().toLowerCase() !== "off";

// Thorough's row check (thoroughMatch.ts): Jev asks whether the catalog row
// IS the food named, and a "no" makes decide estimate. Same values and same
// rule as PRECISE_MATCH_MODE: off unless set on purpose.
const THOROUGH_MATCH_MODE: "off" | "shadow" | "on" = (() => {
  const v = (Deno.env.get("THOROUGH_MATCH_MODE") ?? "off").trim().toLowerCase();
  return v === "shadow" || v === "on" ? v : "off";
})();

const PRECISE_MATCH_MODE: "off" | "shadow" | "on" = (() => {
  const v = (Deno.env.get("PRECISE_MATCH_MODE") ?? "off").trim().toLowerCase();
  return v === "shadow" || v === "on" ? v : "off";
})();
// Precise's web lookup. With an EXA_API_KEY it is Exa: one search that also judges
// each page, plus a small read (exaLookup.ts). An Exa outage mid-parse falls
// back to Anthropic's server-side web_search inside parseMeal. With no key, or
// with PRECISE_WEB_PROVIDER=anthropic (the off switch), it is that lookup alone.
const EXA_API_KEY = (Deno.env.get("EXA_API_KEY") ?? "").trim();
const PRECISE_WEB_PROVIDER: "anthropic" | "exa" =
  EXA_API_KEY && (Deno.env.get("PRECISE_WEB_PROVIDER") ?? "").trim().toLowerCase() !== "anthropic" ? "exa" : "anthropic";
// Country boost for Precise's web search when a user has no time zone stored.
// Each user's own zone decides otherwise (resolveSearchCountry below).
const PRECISE_SEARCH_COUNTRY = Deno.env.get("PRECISE_SEARCH_COUNTRY") ?? "india";

// Paywall v3 free tier (migration 0088, .planning/paywall-plan.md). Free
// users get metered AI instead of none: 3 chat messages and 3 meal parses
// per rolling 24h, against the same tables as the paid caps. Cap hits return
// 402 with `error: "free_cap_hit"` (not 429) so the client opens the
// upgrade sheet rather than a retry-later toast. Mirror these numbers in
// get_coach_access_status() — change both together.
const FREE_CHAT_LIMIT = AI_LIMITS.freeChat;
const FREE_PARSE_LIMIT = AI_LIMITS.freeFood;

// Fan-out plan generation. On by default; set PLAN_FANOUT=false in the Edge
// Function secrets to fall back to the single forced-tool call without a
// redeploy. Worth having a switch: this changes the shape of every
// generate_plan request, and the onboarding funnel (PR #66) depends on it.
const PLAN_FANOUT_ENABLED = Deno.env.get("PLAN_FANOUT") !== "false";

// Retrieval (Phase 2.2). VOYAGE_API_KEY is optional — if missing, we skip
// retrieval and the coach falls back to user_context + core_principles. That
// degrades quality but doesn't break the function; useful for local/dev.
const VOYAGE_API_KEY = Deno.env.get("VOYAGE_API_KEY");

// FatSecret (parse_meal tier 2b). Absent credentials = source disabled, which
// is the feature flag: nothing else in the pipeline changes. OAuth 1.0 is
// deliberate, see fatsecret.ts (OAuth 2.0 is IP-whitelisted and edge functions
// have dynamic egress IPs). FATSECRET_REGION/LANGUAGE are Premier-only and must
// stay unset on Basic, where sending them is an error.
// Candidate rerank (parse_meal). On by default whenever the Voyage key is
// present; PARSE_RERANK=false is the kill switch.
const PARSE_RERANK_ENABLED = Deno.env.get("PARSE_RERANK") !== "false";
// P3 skip-decide. Defaults to SHADOW: decide still runs and still owns the
// answer, we only record whether the code fill would have agreed. Flip to "on"
// once that agreement rate justifies dropping the call.
const PARSE_SKIP_DECIDE =
  (Deno.env.get("PARSE_SKIP_DECIDE") as "off" | "shadow" | "on" | undefined) ?? "shadow";
const FATSECRET_KEY = Deno.env.get("FATSECRET_CONSUMER_KEY");
const FATSECRET_SECRET = Deno.env.get("FATSECRET_CONSUMER_SECRET");
const FATSECRET_REGION = Deno.env.get("FATSECRET_REGION") || undefined;
const FATSECRET_LANGUAGE = Deno.env.get("FATSECRET_LANGUAGE") || undefined;
const RETRIEVAL_TOP_K = 8;
const RETRIEVAL_FLOOR = 0.40; // skip retrieval entirely if no candidate clears this cosine
const RETRIEVAL_QUERY_CAP = 4000; // max chars sent to Voyage per query
// Messages at or above this length get condensed into a search question before
// embedding (see buildRetrievalQuery). Shorter ones are already close enough to
// question-shaped that the extra hop costs latency for nothing.
const RETRIEVAL_REWRITE_MIN_CHARS = 180;
const RETRIEVAL_QUERY_MODEL = "claude-haiku-5-5";
const VOYAGE_TIMEOUT_MS = envInt("VOYAGE_TIMEOUT_MS", 6000);

// SSE keepalive. The streaming coach turn can go completely silent on the
// wire for minutes: only `text_delta` is forwarded to the client, and a
// required terminal tool (generate_program above all — 8000 max_tokens, the
// largest budget of any mode) emits its whole payload as `input_json_delta`,
// which is accumulated server-side and never sent. generate_plan is shielded
// by the fan-out's plan_skeleton/plan_day events; program modes have no
// equivalent, so they hold the longest silent socket of any mode — the best
// available explanation for program chat being the mode users report as
// timing out, though the instrumentation added alongside this is what will
// actually confirm it.
//
// A bare SSE comment frame every 10s keeps bytes flowing without any client
// change: comments carry no `event:`/`data:` line, so every already-shipped
// build drops them in the `if (!data) continue` arm of its chunk parser.
// Set SSE_HEARTBEAT_MS=0 to disable.
const SSE_HEARTBEAT_MS = envInt("SSE_HEARTBEAT_MS", 10000, { allowZero: true });

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const JWKS = createRemoteJWKSet(new URL(`${CLERK_ISSUER}/.well-known/jwks.json`));

async function verifyClerkJwt(authHeader: string | null): Promise<{ sub: string | null; reason: string }> {
  if (!authHeader) return { sub: null, reason: "no auth header" };
  if (!authHeader.startsWith("Bearer ")) return { sub: null, reason: "no Bearer prefix" };
  const token = authHeader.slice(7);
  try {
    const { payload } = await jwtVerify(token, JWKS, { issuer: CLERK_ISSUER });
    if (typeof payload.sub !== "string") return { sub: null, reason: "sub claim missing" };
    return { sub: payload.sub, reason: "ok" };
  } catch (e) {
    return { sub: null, reason: `verify failed: ${(e as Error).message}` };
  }
}

// ── Trace shape ─────────────────────────────────────────────────────────────
type CoachTraceStatus =
  | "success"
  | "unauthorized"
  | "rate_limited"
  | "anthropic_error"
  | "internal_error"
  | "bad_request";

interface CoachTrace {
  /** Set at the start, so user_inputs can name this row before it is written. */
  id: string;
  user_id: string | null;
  status: CoachTraceStatus;
  http_status: number;
  error_message: string | null;
  model: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  cache_creation_input_tokens: number | null;
  cache_read_input_tokens: number | null;
  message_count: number | null;
  has_user_context: boolean | null;
  retrieved_doc_ids: string[];
  retrieval_status: string | null;
  // Set by buildRetrievalQuery: whether the message was condensed into a
  // search question before embedding, and what that question came out as.
  retrieval_query_rewritten?: boolean;
  retrieval_query?: string;
  retrieval_rewrite_error?: string;
  citation_ids: string[];
  tool_calls: string[];
  /** The food box request id (food_bar_traces.request_id). Food box only. */
  request_id?: string;
  last_user_message_preview: string | null;
  response_preview: string | null;
  /** The whole message and reply (traceText.ts; previews stay 200 letters). */
  user_message?: string | null;
  response_text?: string | null;
  // Migration 0080. Free-form diagnostic bag. What actually gets written today:
  //   - generate_plan: pipeline_shape, calls, catalog_ms, pre_llm_ms, stages
  //   - anon plan:     anon, has_integrity_token
  //   - any turn:      tool_errors (see recordToolCall)
  //
  // The per-phase timings this comment used to advertise (auth / access /
  // rate_limit / user_context / embed / retrieval / ttft / decode) were never
  // implemented. A makeSpanRecorder() helper for them was written alongside
  // 0080 and never called once — sixty days of production traces contain none
  // of those keys — so it was deleted rather than left to imply coverage that
  // does not exist. Wiring real phase timings is still worth doing; it just
  // has not been done.
  mode: string | null;
  spans: Record<string, unknown> | null;
}

function newTrace(): CoachTrace {
  return {
    id: crypto.randomUUID(),
    user_id: null,
    status: "internal_error",
    http_status: 500,
    error_message: null,
    model: null,
    input_tokens: null,
    output_tokens: null,
    cache_creation_input_tokens: null,
    cache_read_input_tokens: null,
    message_count: null,
    has_user_context: null,
    retrieved_doc_ids: [],
    retrieval_status: null,
    citation_ids: [],
    tool_calls: [],
    last_user_message_preview: null,
    response_preview: null,
    mode: null,
    spans: null,
  };
}

/**
 * The person's whole message for a trace: the memory catch reads it after the
 * reply (the trace keeps it too, in user_message, capped by traceText.ts). Kept beside the
 * trace, never written to it.
 */
const FULL_USER_TEXT = new WeakMap<CoachTrace, string>();
/** The equipment check of a request (kitCheck.ts). Set only when the person's list is known. */
const KIT_STATE = new WeakMap<CoachTrace, KitState>();
/** What they typed in a plan chat, for the cardio check (cardioAsk.ts). Gone once it has sent a plan back. */
const PLAN_WORDS = new WeakMap<CoachTrace, string[]>();

// ── Token usage logging (Phase 3 observability) ─────────────────────────────
// Writes one row to token_usage_log per Anthropic / Voyage call. Best-effort:
// any failure is swallowed so logging never breaks the coach turn.
/** Exa's cost for one parse, as its own row. server_tool_cost_usd prices a
 *  row's metadata against server_tool_pricing rows of the SAME provider, so the
 *  dollars cannot ride on the Anthropic row: they would be priced at zero. */
function logExaCost(admin: SupabaseClient, usd: number | undefined, metadata: Record<string, unknown>): void {
  if (!usd) return;
  void logTokenUsage(admin, {
    pipeline: "parse_meal",
    provider: "exa",
    model: "exa-search",
    metadata: { ...metadata, exa_usd: usd },
  });
}

/** Jev's failure hook for one caller: a failed call on the food box trace,
 *  beside the answered ones jevUsageLogger records. */
function jevFailureLogger(
  fbTrace: FoodBarTraceCollector | undefined,
  via: string,
  saw: { turns: boolean; card: boolean } = { turns: false, card: false },
): JevDeps["onFailure"] {
  if (!fbTrace) return undefined;
  return (f) =>
    fbTrace.call({
      stage: `jev:${via}`,
      provider: "typesafe",
      model: null,
      ms: f.latency_ms,
      ok: false,
      error: `${f.failure}: ${f.detail}`.slice(0, 200),
      input_tokens: null,
      output_tokens: null,
      saw_recent_turns: saw.turns,
      saw_card: saw.card,
      questions: f.questions,
    });
}

/** Jev's usage hook for one caller: a token_usage_log row per answered call,
 *  priced by model_pricing (input tokens only). Kept alive past the response. */
function jevUsageLogger(
  admin: SupabaseClient,
  pipeline: string,
  via: string,
  userId: string | null,
  fbTrace?: FoodBarTraceCollector,
  /** What the state Jev was handed carried: the router's state holds the turns
   *  and the card when there are any (foodIntentState). */
  saw: { turns: boolean; card: boolean } = { turns: false, card: false },
): (u: JevUsage) => void {
  return (u) => {
    fbTrace?.call({
      stage: `jev:${via}`,
      provider: "typesafe",
      model: u.served_model ?? u.model,
      ms: u.latency_ms ?? 0,
      ok: true,
      input_tokens: u.input_tokens ?? null,
      output_tokens: u.output_tokens ?? null,
      saw_recent_turns: saw.turns,
      saw_card: saw.card,
      questions: u.questions,
    });
    keepAlive(logTokenUsage(admin, {
      pipeline,
      provider: "typesafe",
      model: u.model,
      input_tokens: u.input_tokens,
      output_tokens: u.output_tokens,
      latency_ms: u.latency_ms,
      metadata: {
        via, questions: u.questions, ...(u.served_model ? { served_model: u.served_model } : {}),
        ...(u.usage_missing ? { usage_missing: true } : {}),
        ...(userId ? { user_id: userId } : {}),
        ...(fbTrace ? { request_id: fbTrace.requestId } : {}),
      },
    }));
  };
}

async function logTokenUsage(
  admin: SupabaseClient,
  rec: {
    pipeline: string;
    provider: string;
    model: string;
    input_tokens?: number;
    output_tokens?: number;
    cache_read_tokens?: number;
    cache_creation_tokens?: number;
    metadata?: Record<string, unknown>;
    latency_ms?: number;
    status?: "success" | "error";
    error_message?: string;
  },
): Promise<void> {
  try {
    // supabase-js v2 returns { data, error } and does NOT throw on
    // backend errors. The outer try/catch only catches network /
    // runtime failures. Inspect `error` so failed RPCs show up in logs
    // instead of being a mystery missing row.
    const { error } = await admin.rpc("log_token_usage", {
      p_pipeline: rec.pipeline,
      p_provider: rec.provider,
      p_model: rec.model,
      p_input_tokens: rec.input_tokens ?? 0,
      p_output_tokens: rec.output_tokens ?? 0,
      p_cache_read_tokens: rec.cache_read_tokens ?? 0,
      p_cache_creation_tokens: rec.cache_creation_tokens ?? 0,
      p_metadata: rec.metadata ?? null,
      p_latency_ms: rec.latency_ms ?? null,
      p_status: rec.status ?? "success",
      p_error_message: rec.error_message ?? null,
    });
    if (error) {
      console.log(
        "[ai-coach] logTokenUsage rpc error (swallowed):",
        `pipeline=${rec.pipeline} model=${rec.model} msg=${(error.message ?? String(error)).slice(0, 200)}`,
      );
    }
  } catch (e) {
    console.log("[ai-coach] logTokenUsage threw (swallowed):", String(e).slice(0, 200));
  }
}

/** Requests whose words the memory catch reads: chat, its conversational modes, and food logging (mode null). */
const MEMORY_MODES = new Set<string | null>([
  null, "chat", "discuss_workout", "discuss_plan", "discuss_program", "refine_workout", "refine_plan",
  "refine_program", "live_workout",
]);
// Also in SQL (get_drona_word_facts, get_drona_memory_unseen): change both together.
const FOOD_TOOLS = ["estimate_meal", "extract_meal", "food_agent", "log_meal"];

/**
 * The memory catch (.planning/drona-memory-catch.md): after the reply, never
 * before it. The chat coach has remember_fact in-loop but never used it, so
 * every chat and food-log message also goes through _shared/dronaMemory.ts:
 * one Jev yes/no, and only on a yes a small model that saves the facts. The
 * text is marked seen (coach_memory_seen) so the daily sweep skips it, or
 * retries it when this failed. MEMORY_CATCH=off turns it off.
 */
function catchMemoryAfterReply(admin: SupabaseClient, trace: CoachTrace, traceId: string): void {
  const text = FULL_USER_TEXT.get(trace);
  const userId = trace.user_id;
  if (!text || !userId || trace.status !== "success") return;
  if (!MEMORY_MODES.has(trace.mode ?? null)) return;
  if (Deno.env.get("MEMORY_CATCH") === "off" || !JEV_API_KEY || !ANTHROPIC_API_KEY) return;
  // Runs even when the coach called remember_fact itself this turn: that call
  // can be refused, and the writer sees current memory (including what the
  // coach just saved), so it updates rather than copies.

  const kind = trace.tool_calls.some((t) => FOOD_TOOLS.includes(t)) ? "food_log" : "chat";
  keepAlive((async () => {
    try {
      const result = await catchMemory(text, kind, {
        // The moments' questions ride the same Jev call (.planning/drona-moments.md),
        // chat only: a food log never makes a pain or an ask moment.
        ...(kind === "chat"
          ? { extraQuestions: {
              pain: WORD_QUESTIONS.pain, area: WORD_QUESTIONS.area, ask: WORD_QUESTIONS.ask, change: WORD_QUESTIONS.change,
            } }
          : {}),
        jev: {
          apiKey: JEV_API_KEY, timeoutMs: 6000, log: (m) => console.log(`[ai-coach] memory ${m}`),
          onUsage: jevUsageLogger(admin, "drona_memory", `gate_${kind}`, userId),
        },
        anthropicKey: ANTHROPIC_API_KEY,
        today: new Date().toISOString().slice(0, 10),
        readMemory: () => readMemoryRows(admin as never, userId),
        saveFact: async (f) => {
          const { data, error } = await admin.rpc("coach_remember_fact_for", {
            p_user_id: userId, p_category: f.category, p_key: f.key, p_value: f.value, p_source: kind, ...factExtras(f),
          });
          if (error) console.log("[ai-coach] memory save:", error.message.slice(0, 160));
          const saved = saveResult(data, error);
          await saveFactKit(admin as never, userId, f, saved);
          return saved;
        },
        logUsage: (u) => void logTokenUsage(admin, {
          pipeline: "drona_memory", provider: "anthropic", model: MEMORY_WRITER_MODEL,
          input_tokens: u.input_tokens, output_tokens: u.output_tokens, latency_ms: u.latency_ms,
          status: u.status, error_message: u.error, metadata: { via: "reply", kind },
        }),
      });
      const { error } = await admin.rpc("drona_memory_mark_seen", {
        // The same id drona_word_facts gives this message (kind:source_id), so the sweep skips it.
        p_user_id: userId, p_source_id: `chat_message:${traceId}`, p_outcome: result.outcome,
        p_facts: result.saved, p_gate: result.gate, p_via: "reply",
      });
      if (error) console.log("[ai-coach] memory seen:", error.message.slice(0, 160));
      if (result.outcome === "failed") console.log("[ai-coach] memory catch failed:", result.error);
      if (result.answers) await momentsFromReply(admin, userId, traceId, kind, result.answers);
    } catch (e) {
      console.log("[ai-coach] memory catch threw:", String(e).slice(0, 160));
    }
  })());
}

/** The Monday of the week before a YYYY-MM-DD (the finished week the behaviours judge). */
function lastWeekStart(day: string): string {
  const monday = weekStartOf(day) ?? day;
  return new Date(Date.parse(`${monday}T00:00:00Z`) - 7 * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Moments from one message (.planning/drona-moments.md), from the answers the
 * memory catch already got:
 *   pain now (chat only)      -> a pain moment at once (never held back by the
 *                                moment caps; the cooldown still applies)
 *   asks for a plan change    -> noted in drona_moment_asks; the card worker
 *   (chat only)                  makes the moment tomorrow if the plan did not
 *                                follow
 */
async function momentsFromReply(
  admin: SupabaseClient, userId: string, traceId: string, kind: string, answers: Record<string, unknown>,
): Promise<void> {
  const pain = asNoul(answers.pain as JevAnswer | undefined);
  const ask = asNoul(answers.ask as JevAnswer | undefined);
  // Chat only: a food log's "stomach ache" is not a training injury.
  const painYes = kind === "chat" && pain != null && pain >= WORD_YES;
  const askYes = kind === "chat" && ask != null && ask >= WORD_YES;
  if (!painYes && !askYes) return;

  const { data: profile } = await admin.from("user_profiles").select("timezone").eq("clerk_user_id", userId).maybeSingle();
  const tz = isTimeZone(profile?.timezone) ? profile!.timezone as string : "UTC";
  const now = new Date();
  const today = (wallClock(now, tz) ?? now.toISOString()).slice(0, 10);
  const choice = (k: string) => (answers[k] as { choice?: unknown } | undefined)?.choice;
  const sourceId = `chat_message:${traceId}`;

  if (askYes) {
    const change = ["training_days", "exercises", "goal_or_weight", "calories", "other"].includes(String(choice("change")))
      ? String(choice("change")) : "other";
    const { error } = await admin.from("drona_moment_asks").upsert(
      { user_id: userId, source_id: sourceId, day: today, change }, { onConflict: "user_id,source_id", ignoreDuplicates: true },
    );
    if (error) console.log("[ai-coach] moment ask:", error.message.slice(0, 160));
  }

  if (painYes) {
    const since = new Date(now.getTime() - 60 * 86_400_000).toISOString();
    const { data: rows, error: cardsErr } = await admin.from("drona_cards")
      .select("slot, topic, status, moment_day, created_at, deferred_at").eq("user_id", userId).gte("created_at", since);
    // Without the history the cooldown cannot be checked: say nothing rather than repeat.
    if (cardsErr) {
      console.log("[ai-coach] pain moment cards:", cardsErr.message.slice(0, 160));
      return;
    }
    const cards = (rows ?? []).map((r) => ({
      slot: r.slot, topic: r.topic, status: r.status, moment_day: r.moment_day, deferred: !!r.deferred_at,
      created_day: (wallClock(r.created_at, tz) ?? String(r.created_at)).slice(0, 10),
    }));
    // Last week's mutes and quiet-week flag, as get_drona_moment_candidates reads them for the cron
    // (its 'mutes' and 'hushed' fields): change both together.
    const { data: behs, error: behsErr } = await admin.from("drona_behaviours").select("mutes, meta")
      .eq("user_id", userId).eq("week_start", lastWeekStart(today));
    // Without the mutes and the quiet-week flag, say nothing rather than ignore them.
    if (behsErr) {
      console.log("[ai-coach] pain moment behaviours:", behsErr.message.slice(0, 160));
      return;
    }
    const mutes = [...new Set((behs ?? []).flatMap((b) => (b.mutes ?? []) as string[]))];
    const hushedWeek = (behs ?? []).some((b) => b.meta === true);
    const areaChoice = String(choice("area") ?? "other");
    const area = (WORD_AREAS as readonly string[]).includes(areaChoice) ? areaChoice : "other";
    const candidate: MomentCandidate = { type: "hurting", detail: { area, day: today, source: sourceId, score: pain } };
    const card = decideMoment({ user_id: userId, today, candidates: [candidate], cards, mutes, hushed: hushedWeek });
    if (!card) return;
    const { error } = await admin.from("drona_cards").insert(momentRow(userId, today, card, candidate, "reply", now.getTime()));
    // 23505: a pain moment already made today. Not a failure.
    if (error && (error as { code?: string }).code !== "23505") console.log("[ai-coach] pain moment:", error.message.slice(0, 160));
  }
}

async function recordTrace(
  admin: SupabaseClient,
  trace: CoachTrace,
  startedAtMs: number,
): Promise<void> {
  const row = { ...trace, latency_ms: Date.now() - startedAtMs };
  try {
    // supabase-js v2 returns { error } and does NOT throw on backend errors,
    // so the bare try/catch this replaced caught nothing: every failed trace
    // insert was silently discarded. Same trap logTokenUsage already documents.
    const { data: inserted, error } = await admin.from("coach_traces").insert(row).select("id").maybeSingle();
    if (!error) {
      if (inserted?.id) catchMemoryAfterReply(admin, trace, String(inserted.id));
      // The memory pass is keyed by the trace id: without one this message is
      // not read for memory (and the sweep cannot find it either).
      else if (trace.user_id) console.log("[ai-coach] trace saved without an id: memory pass skipped");
      return;
    }

    // Deploy-order resilience. `mode` and `spans` arrive in migration 0080; if
    // the function ships before the migration is applied, PostgREST rejects
    // the whole row for unknown columns and we lose EVERY trace, including the
    // observability this change exists to add. Retry once without them rather
    // than couple a code deploy to a migration.
    const missingColumn = /column .* does not exist|could not find the '.*' column/i.test(error.message ?? "");
    if (missingColumn) {
      const {
        mode: _mode,
        spans: _spans,
        retrieval_query_rewritten: _rqr,
        retrieval_query: _rq,
        retrieval_rewrite_error: _rre,
        request_id: _reqId,
        user_message: _um,
        response_text: _rt,
        ...legacy
      } = row;
      const { data: legacyRow, error: retryErr } = await admin.from("coach_traces").insert(legacy).select("id").maybeSingle();
      if (!retryErr && legacyRow?.id) catchMemoryAfterReply(admin, trace, String(legacyRow.id));
      console.log(
        retryErr
          ? `[ai-coach] trace insert failed after legacy retry: ${(retryErr.message ?? "").slice(0, 200)}`
          : "[ai-coach] trace inserted without mode/spans/retrieval/full-text fields (migration 0080, 0095 or 20261202100000 not applied yet)",
      );
      return;
    }
    console.log("[ai-coach] trace insert error:", (error.message ?? String(error)).slice(0, 200));
  } catch (e) {
    console.log("[ai-coach] trace insert threw:", String(e).slice(0, 200));
  }
}

// ── Logged-meal reads ───────────────────────────────────────────────────────

/** meals + their entries in a UTC window, through the user's own JWT client. */
function loggedMealsStore(userClient: SupabaseClient): LoggedMealsStore {
  return {
    async mealsBetween(startIso, endIso) {
      const cols = "id, food_id, source, food_name, quantity, serving_unit, grams_logged, kcal, protein_g, carb_g, fat_g, fiber_g, position";
      const read = (entryCols: string) => userClient
        .from("meals")
        .select(`meal_type, logged_at, meal_entries(${entryCols})`)
        .gte("logged_at", startIso)
        .lte("logged_at", endIso)
        .order("logged_at", { ascending: true })
        .limit(40);
      let { data, error } = await read(`${cols}, ${LOGGED_STEP4_COLS}`);
      if (error && stepFourColumnMissing(error)) ({ data, error } = await read(cols));
      if (error) return { error: error.message };
      return { rows: (data ?? []) as MealRowIn[] };
    },
  };
}

/** The rows behind coach_get_food_days. RLS scopes every read to the caller. */
function foodDaysStore(userClient: SupabaseClient): FoodDaysStore {
  const rows = async (q: PromiseLike<{ data: unknown; error: { message: string } | null }>) => {
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    return (data ?? []) as never;
  };
  return {
    stats: (from, to) => rows(userClient.from("user_nutrition_stats").select("day, kcal, protein_g, carb_g, fat_g, entry_count").gte("day", from).lte("day", to)),
    goal: async () => {
      const { data, error } = await userClient.from("user_profiles")
        .select("daily_calorie_target, protein_target_g, carb_target_g, fat_target_g, calorie_day_boosts").maybeSingle();
      if (error) throw new Error(error.message);
      return data as GoalRow | null;
    },
    goalHistory: () => rows(userClient.from("user_target_history").select("effective_from, kcal, protein_g, carb_g, fat_g, calorie_day_boosts").order("effective_from")),
    dayGoals: (from, to) => rows(userClient.from("user_day_targets").select("day, kcal, protein_g, carb_g, fat_g").gte("day", from).lte("day", to)),
  };
}

/** The user's clock for a coach read: their saved zone, plus whatever the
 *  request itself carried. A missing zone is not an error; the result says it
 *  fell back to UTC. */
async function coachDayClock(
  userClient: SupabaseClient,
  extra: { todayLocal?: string | null; tzOffsetMin?: number | null } = {},
): Promise<DayClock> {
  let timeZone: string | null = null;
  try {
    const { data } = await userClient.from("user_profiles").select("timezone").maybeSingle();
    timeZone = typeof data?.timezone === "string" ? data.timezone : null;
  } catch {
    // Fall through to the offset / UTC.
  }
  return { timeZone, todayLocal: extra.todayLocal ?? null, tzOffsetMin: extra.tzOffsetMin ?? null };
}

// ── Tool execution ──────────────────────────────────────────────────────────
// Maps Anthropic tool_use blocks → Postgres RPC calls via the user's JWT
// client (so every read is RLS-gated to the authenticated user).
async function executeTool(
  userClient: SupabaseClient,
  name: string,
  input: Record<string, unknown>,
  // The resolved mode, recorded as coach_memory.source so a fact can be traced
  // to the conversation kind that saved it. Optional: the RPC defaults to chat.
  source?: string | null,
  // The sections a lean chat held back from user_context (userContextLean.ts).
  held?: HeldSections | null,
): Promise<unknown> {
  // Read from the context already fetched for this request; no database call.
  if (name === "coach_get_user_details") return readHeldSections(held ?? {}, input);

  // Memory (migration 20260919023437). Both RPCs return {saved|forgotten, reason} and
  // never raise for bad input, so the model reads the reason and moves on.
  if (name === "remember_fact") {
    try {
      const { data, error } = await userClient.rpc("coach_remember_fact", {
        p_category: String(input.category ?? ""),
        p_key: String(input.key ?? ""),
        p_value: String(input.value ?? ""),
        p_source: typeof source === "string" && source ? source : "chat",
        // Only when given, so a save still works before migration 20261211120000.
        ...rememberExtras(input),
      });
      if (error) return { error: error.message };
      // "I bought bands" also changes their equipment list, when it is known.
      const change = (data as { saved?: boolean } | null)?.saved ? factKitArgs(input) : null;
      if (change) {
        const { data: list, error: listError } = await userClient.rpc("coach_change_equipment", change);
        if (!listError && Array.isArray(list)) return { ...(data as object), equipment: list };
        // No saved list: the note carries it, and this turn's list changes with it.
        return { ...(data as object), equipment_change: { all: change.p_all, add: change.p_add, remove: change.p_remove } };
      }
      return data ?? { saved: false, reason: "no response" };
    } catch (e) {
      return { error: String(e) };
    }
  }
  if (name === "forget_fact") {
    try {
      const { data, error } = await userClient.rpc("coach_forget_fact", {
        p_key: String(input.key ?? ""),
        p_category: typeof input.category === "string" && input.category ? input.category : null,
      });
      if (error) return { error: error.message };
      return data ?? { forgotten: 0 };
    } catch (e) {
      return { error: String(e) };
    }
  }

  // The app guide is static text; no database round trip.
  if (name === "coach_get_app_guide") return lookupAppGuide(input.topic);

  // Body log history: plain RLS-scoped reads over daily_metrics (weight, body
  // fat) and body_measurements (tape). No RPC, no migration.
  if (name === "coach_get_body_log") {
    const metric = String(input.metric ?? "weight");
    const daysBack = Math.min(Math.max(Math.round(Number(input.days_back ?? 90)) || 90, 7), 730);
    const since = new Date(Date.now() - daysBack * 86_400_000).toISOString().slice(0, 10);
    try {
      if (metric === "measurements") {
        const site = String(input.site ?? "").trim();
        let q = userClient
          .from("body_measurements")
          .select("measured_on, site, value_cm")
          .gte("measured_on", since)
          .order("measured_on", { ascending: false })
          .limit(400);
        if (site) q = q.eq("site", site);
        const { data, error } = await q;
        if (error) return { error: error.message };
        const rows = (data ?? []) as MeasurementRow[];
        return {
          metric,
          unit: "cm",
          days_back: daysBack,
          summary: summarizeMeasurements(rows),
          readings: rows.map((r) => ({ on: r.measured_on, site: r.site, cm: Number(r.value_cm) })),
          note: rows.length === 0
            ? "No tape measurements logged in this window. They live on the Analytics tab under Body Measurements."
            : undefined,
        };
      }
      const type = metric === "body_fat" ? "body_fat_percent" : "bodyweight_kg";
      const { data, error } = await userClient
        .from("daily_metrics")
        .select("metric_date, value, source")
        .eq("metric_type", type)
        .gte("metric_date", since)
        .order("metric_date", { ascending: false })
        .limit(400);
      if (error) return { error: error.message };
      const rows = (data ?? []) as Array<{ metric_date: string; value: number | string; source: string }>;
      const readings = rows
        .map((r) => ({ on: r.metric_date, value: Math.round(Number(r.value) * 10) / 10, source: r.source }))
        .filter((r) => Number.isFinite(r.value));
      const latest = readings[0];
      const earliest = readings[readings.length - 1];
      return {
        metric,
        unit: type === "bodyweight_kg" ? "kg" : "%",
        days_back: daysBack,
        summary: latest && earliest
          ? {
            count: readings.length,
            latest: latest,
            earliest: earliest,
            change: Math.round((latest.value - earliest.value) * 10) / 10,
          }
          : null,
        readings,
        note: readings.length === 0
          ? `No ${metric === "body_fat" ? "body fat" : "weight"} entries in this window. They are logged on the Analytics tab.`
          : undefined,
      };
    } catch (e) {
      return { error: String(e) };
    }
  }

  const rpcMap: Record<string, { fn: string; args: (i: Record<string, unknown>) => Record<string, unknown> }> = {
    coach_get_exercise_history: {
      fn: "coach_get_exercise_history",
      args: (i) => ({ p_exercise_name: String(i.exercise_name ?? ""), p_limit: Number(i.limit ?? 10) }),
    },
    coach_get_recent_workouts: {
      fn: "coach_get_recent_workouts",
      args: (i) => ({ p_limit: Number(i.limit ?? 10), p_days_back: Number(i.days_back ?? 90) }),
    },
    coach_get_workout_detail: {
      fn: "coach_get_workout_detail",
      args: (i) => ({ p_workout_id: String(i.workout_id ?? "") }),
    },
    coach_get_muscle_volume_series: {
      fn: "coach_get_muscle_volume_series",
      args: (i) => ({ p_muscle: String(i.muscle ?? ""), p_weeks: Number(i.weeks ?? 8) }),
    },
    coach_query_sql: {
      fn: "coach_query_sql",
      args: (i) => ({ p_sql: String(i.sql ?? "") }),
    },
  };

  // Catalog search is a plain PostgREST read, not an RPC — the global library
  // rows (created_by null) are world-readable, so no security-definer function
  // and no migration is needed. Handled ahead of rpcMap for that reason.
  if (name === "coach_search_exercise_catalog") {
    const q = String(input.query ?? "").trim();
    const muscle = String(input.muscle ?? "").trim();
    const limit = Math.min(Math.max(Number(input.limit ?? 40) || 40, 1), 100);
    try {
      let query = userClient
        .from("exercises")
        .select("id, name, muscle_group, category, metric_type");
      // Escape PostgREST's LIKE wildcards so a query like "50%" searches for
      // the literal string instead of matching everything.
      const yoga = isYogaSearch(q);
      if (yoga) query = query.or(YOGA_SEARCH_FILTER);
      else if (q) query = query.ilike("name", `%${q.replace(/[%_]/g, "\\$&")}%`);
      if (muscle && !yoga) query = query.ilike("muscle_group", muscle);
      const { data, error } = await query.order("name").limit(limit);
      if (error) return { error: error.message };
      const rows = data ?? [];
      return rows.length > 0
        ? { matches: rows, ...(yoga ? { note: YOGA_SEARCH_NOTE } : {}) }
        : {
          matches: [],
          note:
            "No catalog exercise matched. Try a shorter, more generic query (one word) before concluding it does not exist. Never invent a name for edit_active_workout.",
        };
    } catch (e) {
      return { error: String(e) };
    }
  }

  // The user's own saved foods and meals. A plain RLS-gated PostgREST read for
  // the same reason the catalog search is: saved_meals is already scoped to the
  // caller by policy (0075), so no security-definer function and no migration.
  // Headers only plus an item count — the coach needs to know WHAT the user has
  // and what it comes to, not every ingredient of every meal, and pulling the
  // full item rows would put a large blob in the tool result for no decision it
  // changes.
  // What the user LOGGED on one day. The day is resolved in their own zone
  // (user_profiles.timezone, kept current by the app), because "yesterday" on
  // a UTC server moves an Indian dinner onto the wrong date. See loggedMeals.ts.
  if (name === "coach_get_finished_workout_sets") {
    const id = input.workout_id;
    if (typeof id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      return { error: "Use a workout ID from coach_get_recent_workouts." };
    }
    // Both the header and embedded sets are scoped by the signed-in user's RLS.
    const { data, error } = await userClient.from("workouts")
      .select("id, name, started_at, notes, workout_sets(id, exercise_id, order, weight_kg, reps, duration_seconds, distance_m, resistance, set_type, rpe, is_unilateral, reps_right, weight_kg_right, rpe_right, exercises(name, metric_type))")
      .eq("id", id).not("finished_at", "is", null).order("order", { referencedTable: "workout_sets" }).maybeSingle();
    return error ? { error: error.message } : data ?? { error: "Finished workout not found." };
  }

  if (name === "coach_find_routines") {
    const query = String(input.name ?? "").trim().slice(0, 80);
    if (!query) return { error: "Give the name of the routine." };
    const columns = input.include_exercises === true
      ? "id, name, description, routine_exercises(exercise_id, order, sets, reps_min, reps_max, rest_seconds, note, superset_group, target_duration_seconds, target_distance_m, exercises(name, metric_type))"
      : "id, name, description";
    const { data, error } = await userClient.from("routines")
      .select(columns)
      .ilike("name", `%${query.replace(/[%_\\]/g, "\\$&")}%`)
      .order("name").limit(20);
    return error ? { error: error.message } : { routines: (data ?? []).map(withSlotTargets) };
  }

  if (name === "coach_list_logged_meals") {
    try {
      const clock = await coachDayClock(userClient);
      return await listLoggedMeals(input, clock, loggedMealsStore(userClient));
    } catch (e) {
      return { error: String(e) };
    }
  }

  if (name === "coach_get_food_days") {
    try {
      return await readFoodDays(input, await coachDayClock(userClient), foodDaysStore(userClient));
    } catch (e) {
      return { error: String((e as Error)?.message ?? e) };
    }
  }

  if (name === "coach_list_saved_meals") {
    const q = String(input.query ?? "").trim();
    const limit = Math.min(Math.max(Number(input.limit ?? 40) || 40, 1), 100);
    try {
      let query = userClient
        .from("saved_meals")
        .select("id, name, kind, servings, serving_label, kcal, protein_g, carb_g, fat_g, created_at, saved_meal_items(count)")
        .order("created_at", { ascending: false });
      if (q) query = query.ilike("name", `%${q.replace(/[%_]/g, "\\$&")}%`);
      const { data, error } = await query.limit(limit);
      if (error) return { error: error.message };
      const rows = (data ?? []).map((r: Record<string, unknown>) => {
        const counted = r.saved_meal_items as { count: number }[] | undefined;
        const { saved_meal_items: _drop, ...rest } = r;
        return { ...rest, item_count: counted?.[0]?.count ?? 0 };
      });
      return rows.length > 0 ? { saved: rows } : {
        saved: [],
        note: q
          ? "Nothing saved matches that name. List without a query before concluding they have not saved it."
          : "This user has not saved any foods or meals yet.",
      };
    } catch (e) {
      return { error: String(e) };
    }
  }

  const tool = rpcMap[name];
  if (!tool) return { error: `unknown tool: ${name}` };

  try {
    const { data, error } = await userClient.rpc(tool.fn, tool.args(input));
    if (error) return { error: error.message };
    return data ?? null;
  } catch (e) {
    return { error: String(e) };
  }
}

/**
 * Pulls the error string out of a tool result, or null when the call worked.
 *
 * Two different failures both surface as `{ error }` and both matter:
 *   - executeTool's own wrapper: unknown tool, RPC error, thrown exception
 *   - a tool reporting failure inside its payload — coach_query_sql returns
 *     `{ error: ... }` for every guard rejection and for the inner SQL error
 *
 * The second kind is the dangerous one. coach_query_sql threw on every call
 * for three months (declared `stable` while running `set local`; see migration
 * 0093) and not one trace showed it: the HTTP request genuinely succeeded, so
 * every row read status=success, http_status=200, error_message="". Nothing
 * ever looked inside the tool result. A user screenshot is what surfaced it.
 */
function toolErrorOf(result: unknown): string | null {
  if (!result || typeof result !== "object") return null;
  const e = (result as { error?: unknown }).error;
  if (e === undefined || e === null) return null;
  return typeof e === "string" ? e : JSON.stringify(e);
}

/**
 * Records one tool call on the trace, tagging failures so they're greppable.
 *
 * Failed calls land in tool_calls as `${name}__error`, matching the existing
 * `__truncated` suffix convention, so a dead tool is one query away:
 *
 *   select * from coach_traces where tool_calls::text like '%__error%';
 *
 * The message itself goes in spans.tool_errors (jsonb, no migration needed).
 * Capped at 10 entries and 300 chars so a pathological turn can't bloat rows.
 */
function recordToolCall(trace: CoachTrace, name: string, result: unknown): void {
  const kitState = KIT_STATE.get(trace);
  const changed = name === "remember_fact" ? readKit((result as { equipment?: unknown } | null)?.equipment) : null;
  if (kitState && changed) kitState.kit = changed;
  else if (kitState && name === "remember_fact") {
    const change = (result as { equipment_change?: Parameters<typeof changeKit>[1] } | null)?.equipment_change;
    if (change) kitState.kit = changeKit(kitState.kit, change);
  }
  const err = toolErrorOf(result);
  // A memory RPC that refused (bad key, blocked value, not signed in) returns
  // normally, so without this it would log as a save that happened.
  const refused = err ? null : memoryRefusalOf(name, result);
  trace.tool_calls.push(err ? `${name}__error` : refused ? `${name}__rejected` : name);
  if (refused) {
    const spans = (trace.spans ??= {});
    const errors = (spans.tool_errors ??= []) as { tool: string; error: string }[];
    if (errors.length < 10) errors.push({ tool: name, error: refused.slice(0, 300) });
    return;
  }
  if (!err) return;
  const spans = (trace.spans ??= {});
  const errors = (spans.tool_errors ??= []) as { tool: string; error: string }[];
  if (errors.length < 10) errors.push({ tool: name, error: err.slice(0, 300) });
}

/**
 * Answers the load_tools calls of a turn and puts what came in on the trace
 * (`load_tools:<topic>`). A card or read tool called before its topic was
 * loaded is answered the same way, and logged as `<tool>__not_loaded`.
 */
function loadTools(loader: OnDemandLoader, uses: { id?: string; name?: string; input?: Record<string, unknown> }[], trace: CoachTrace) {
  const out = loader.load(uses);
  for (const u of uses) if (u.name !== LOAD_TOOLS) trace.tool_calls.push(`${u.name}__not_loaded`);
  trace.tool_calls.push(...out.topics.map((t) => `${LOAD_TOOLS}:${t}`));
  return out;
}

/**
 * Runs the memory tools (remember_fact / forget_fact) the model emitted in a
 * turn that ALSO carries a structured tool. The structured tool ends the loop
 * without a further model call, so anything else in that turn would otherwise
 * be dropped on the floor, and the prompt asks the model to save the decision
 * in the same turn it emits generate_plan / propose_targets. Fast RPCs, so
 * awaited; results only go to the trace.
 */
async function runMemorySideEffects(
  userClient: SupabaseClient,
  toolUses: Array<{ name?: string; input?: Record<string, unknown> }>,
  trace: CoachTrace,
): Promise<void> {
  const side = toolUses.filter((b) => typeof b.name === "string" && MEMORY_TOOL_NAMES.has(b.name));
  if (side.length === 0) return;
  await Promise.all(
    side.map(async (b) => {
      // Memory tools only: no held sections to read here.
      const result = await executeTool(userClient, b.name ?? "", b.input ?? {}, trace.mode, null);
      recordToolCall(trace, b.name ?? "<unknown>", result);
    }),
  );
}

/**
 * A card with exercises the person has no equipment for goes back to the model
 * once, with the reason. Null = show the card. Never throws: a check that could
 * not run must not cost them the card.
 */
async function kitSendBack(
  trace: CoachTrace,
  toolUses: Array<{ id?: string; name?: string; input?: Record<string, unknown> }>,
  card: { id?: string; name?: string; input?: Record<string, unknown> },
): Promise<ReturnType<typeof sendBack> | null> {
  const state = KIT_STATE.get(trace);
  if (!state || state.sentBack || !hasExercises(card.name ?? "", card.input ?? {})) return null;
  try {
    const found = outsideKit(card.name ?? "", card.input ?? {}, state, await state.rows());
    if (found.length === 0) return null;
    state.sentBack = true;
    trace.tool_calls.push(`${card.name}__kit`);
    return sendBack(toolUses, card, found, MEMORY_TOOL_NAMES);
  } catch (e) {
    console.log("[ai-coach] kit check threw:", String(e).slice(0, 160));
    return null;
  }
}

/** The routine card store, read with the user's own client (RLS keeps it to their rows). */
function routineCardStore(userClient: any): RoutineCardStore {
  const escape = (v: string) => v.replace(/[%_\\]/g, "\\$&");
  return {
    async routines() {
      const { data, error } = await userClient.from("routines")
        .select("id, name, routine_exercises(exercise_id, order, sets, reps_min, reps_max, rest_seconds, note, superset_group, target_duration_seconds, target_distance_m, exercises(name))")
        .order("name").limit(500);
      if (error) throw new Error(error.message);
      return (data ?? []).map((r: any) => ({
        id: r.id,
        name: r.name,
        slots: [...(r.routine_exercises ?? [])]
          .sort((a: any, b: any) => (a.order ?? 0) - (b.order ?? 0))
          .map((x: any) => {
            const ex = Array.isArray(x.exercises) ? x.exercises[0] : x.exercises;
            return { ...x, name: ex?.name ?? "Exercise" };
          }),
      }));
    },
    async exercisesByName(names) {
      const { data, error } = await userClient.from("exercises").select("id, name, created_by, metric_type").in("name_lower", names).limit(200);
      if (error) throw new Error(error.message);
      return data ?? [];
    },
    async exercisesById(ids) {
      const { data, error } = await userClient.from("exercises").select("id, name, created_by, metric_type").in("id", ids).limit(200);
      if (error) throw new Error(error.message);
      return data ?? [];
    },
    async similar(name) {
      // The longest word finds the family ("back machine" -> "machine").
      const word = name.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3).sort((a, b) => b.length - a.length)[0];
      if (!word) return [];
      const { data, error } = await userClient.from("exercises").select("name").ilike("name", `%${escape(word)}%`).order("name").limit(8);
      if (error) throw new Error(error.message);
      return [...new Set<string>((data ?? []).map((r: any) => String(r.name)))];
    },
  };
}

const ROUTINE_BACKS = new WeakMap<CoachTrace, number>();
/** What the reply ends on when a routine card could not be built: never a card the app drops. */
const ROUTINE_FALLBACK = "I couldn't put that routine change together just now, so nothing has changed. You can make it on the Routines screen, or tell me again and I'll have another go.";
/** Names in place of ids: a card the app's parser would drop as it stands. */
const routineCardUnresolved = (input: Record<string, unknown>) =>
  input.routine !== undefined || input.changes !== undefined ||
  (Array.isArray(input.slots) && (input.slots as Record<string, unknown>[]).some((s) => typeof s?.exercise_id !== "string"));
/**
 * A routine card names the routine and exercises the user's way; resolve it
 * into the card the app reads (routineCard.ts). A card that cannot be built
 * goes back with what to fix, twice, then once more to say it in words; one
 * that still cannot be built is dropped ("drop") and the reply ends on
 * ROUTINE_FALLBACK. The app is never handed a card it would drop without a word.
 * Mutates the card's input when it resolves.
 */
async function routineGate(
  trace: CoachTrace,
  userClient: any,
  userId: string | null,
  toolUses: Array<{ id?: string; name?: string; input?: Record<string, unknown> }>,
  card: { id?: string; name?: string; input?: Record<string, unknown> },
  canSendBack: boolean,
): Promise<ReturnType<typeof answerCard> | "drop" | null> {
  if (!needsRoutineCard(card.name ?? "", card.input ?? {})) return null;
  let problems: string[];
  try {
    const result = await prepareRoutineCard(card.input ?? {}, routineCardStore(userClient), userId);
    if (result.ok) {
      card.input = result.input;
      return null;
    }
    problems = result.problems;
  } catch (e) {
    console.log("[ai-coach] routine card check threw:", String(e).slice(0, 160));
    return routineCardUnresolved(card.input ?? {}) ? "drop" : null;
  }
  const backs = ROUTINE_BACKS.get(trace) ?? 0;
  trace.tool_calls.push(`${card.name}__routine_back`);
  (trace.spans ??= {}).routine_card = { backs, problems: problems.slice(0, 6).map((p) => p.slice(0, 200)) };
  if (!canSendBack || backs >= 3) return "drop";
  ROUTINE_BACKS.set(trace, backs + 1);
  const error = backs < 2
    ? routineCardBackText(problems)
    : "NOT SHOWN, and this card cannot be built in this reply. Do not call propose_app_action again now. In one or two short sentences, tell the user what you could not do in their words (an exercise or routine you could not find), ask the one thing you need, with options if you can, or say they can make the change on the Routines screen. Never mention ids or slots.";
  return answerCard(toolUses, card, { shown: false, error }, MEMORY_TOOL_NAMES);
}

/** A plan that lost the cardio they asked for goes back once, with the reason. Null = show it. */
function cardioBack(
  trace: CoachTrace,
  toolUses: Array<{ id?: string; name?: string; input?: Record<string, unknown> }>,
  card: { id?: string; name?: string; input?: Record<string, unknown> },
): ReturnType<typeof answerCard> | null {
  const asked = cardioLeftOut(card.name ?? "", card.input ?? {}, PLAN_WORDS.get(trace) ?? []);
  if (!asked) return null;
  PLAN_WORDS.delete(trace);
  trace.tool_calls.push(`${card.name}__cardio`);
  return answerCard(toolUses, card, cardioSendBack(card.name ?? "", asked), MEMORY_TOOL_NAMES);
}

/** The catalog search, with what the person lacks on each row. */
async function withKit(trace: CoachTrace, name: string, result: unknown): Promise<unknown> {
  const state = KIT_STATE.get(trace);
  if (!state || name !== "coach_search_exercise_catalog") return result;
  try {
    return markSearch(result, state.kit, await state.rows());
  } catch {
    return result;
  }
}

// ── Voyage query embedding (Phase 2.2) ──────────────────────────────────────
// Asymmetric retrieval: documents were ingested with input_type:"document",
// queries here use input_type:"query" so the same idea encoded as casual
// gym-speak lands close to its formal-language answer.
//
// Logs one token_usage_log row per call (Phase 3 observability). admin
// + userId are passed so the row carries provenance for the dashboard.
async function embedQuery(
  text: string,
  admin: SupabaseClient,
  userId: string,
): Promise<number[] | null> {
  if (!VOYAGE_API_KEY) {
    console.log("[ai-coach] VOYAGE_API_KEY missing — skipping retrieval");
    return null;
  }
  const trimmed = (text ?? "").trim().slice(0, RETRIEVAL_QUERY_CAP);
  if (trimmed.length === 0) return null;

  const startMs = Date.now();
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), VOYAGE_TIMEOUT_MS);
  try {
    const res = await fetch("https://api.voyageai.com/v1/embeddings", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${VOYAGE_API_KEY}`,
      },
      body: JSON.stringify({
        input: [trimmed],
        model: "voyage-3",
        input_type: "query",
      }),
      signal: controller.signal,
    });
    const latencyMs = Date.now() - startMs;
    if (!res.ok) {
      void logTokenUsage(admin, {
        pipeline: "embed_query",
        provider: "voyage",
        model: "voyage-3",
        latency_ms: latencyMs,
        status: "error",
        error_message: `${res.status}`,
        metadata: { user_id: userId },
      });
      console.log(`[ai-coach] voyage query embed failed: ${res.status}`);
      return null;
    }
    const data = await res.json();
    void logTokenUsage(admin, {
      pipeline: "embed_query",
      provider: "voyage",
      model: "voyage-3",
      input_tokens: data.usage?.total_tokens ?? 0,
      latency_ms: latencyMs,
      status: "success",
      metadata: { user_id: userId, query_len: trimmed.length },
    });
    return data.data?.[0]?.embedding ?? null;
  } catch (e) {
    void logTokenUsage(admin, {
      pipeline: "embed_query",
      provider: "voyage",
      model: "voyage-3",
      latency_ms: Date.now() - startMs,
      status: "error",
      error_message: String(e).slice(0, 200),
      metadata: { user_id: userId },
    });
    console.log("[ai-coach] voyage query embed threw:", String(e));
    return null;
  } finally {
    clearTimeout(t);
  }
}

// ── Retrieval query rewrite ─────────────────────────────────────────────────
// research_kb documents are embedded HyDE-style: the vector comes from the
// hypothetical QUESTIONS a paper answers, not from its prose. That means the
// query side has to be question-shaped too, and a real coach message usually
// isn't. Measured against the live KB on 2026-08-09:
//
//   "How many times per week should I train each muscle?"  → top cosine 0.632
//   the same question inside a real "rate my split" message → top cosine 0.379
//
// RETRIEVAL_FLOOR is 0.40, so the second one retrieved NOTHING even though the
// KB holds the exact meta-analysis that answers it (Schoenfeld 2016, trust
// 0.95). The coach then answered unsourced. Condensing the message into a
// search question first puts the query back in the KB's own vector space.
//
// Cheap and non-fatal: Haiku, ~100 output tokens, short timeout, and any
// failure falls back to the raw message (the previous behaviour).
async function buildRetrievalQuery(
  message: string,
  trace: CoachTrace,
  admin: SupabaseClient,
): Promise<string> {
  // Short messages are already question-shaped enough; skip the hop.
  if (message.trim().length < RETRIEVAL_REWRITE_MIN_CHARS) {
    trace.retrieval_query_rewritten = false;
    return message;
  }
  const startMs = Date.now();
  const result = await callAnthropic({
    model: RETRIEVAL_QUERY_MODEL,
    // 100 under Haiku 4.5; ~30% up for Haiku 5.5's tokenizer.
    max_tokens: 130,
    // This hop runs before the coach's first token. Haiku 5.5 thinks by
    // default, which would add latency and spend the cap on reasoning a
    // one-line rewrite does not need; off is accepted at its default effort.
    thinking: { type: "disabled" },
    system:
      "Rewrite the lifter's message as ONE short exercise-science search question " +
      "capturing what evidence would answer it. Strip greetings, their specific " +
      "numbers, and any routine listing. Output only the question, nothing else.\n\n" +
      'Example: a long message listing a Mon/Tue/Wed split and asking to rate it ' +
      '→ "How does training each muscle once per week compare to twice per week for hypertrophy?"',
    messages: [{ role: "user", content: message.slice(0, RETRIEVAL_QUERY_CAP) }],
  }, RETRIEVAL_QUERY_TIMEOUT_MS);
  const latencyMs = Date.now() - startMs;
  // This per-turn Haiku hop is real Anthropic spend; log it like every other
  // call site so token_usage_log's per-day accounting stays complete.
  if (!result.ok) {
    void logTokenUsage(admin, {
      pipeline: "retrieval_query",
      provider: "anthropic",
      model: RETRIEVAL_QUERY_MODEL,
      latency_ms: latencyMs,
      status: "error",
      error_message: `${result.status}`,
    });
    trace.retrieval_query_rewritten = false;
    trace.retrieval_rewrite_error = `${result.status}`;
    return message;
  }
  const usage = result.data?.usage ?? {};
  void logTokenUsage(admin, {
    pipeline: "retrieval_query",
    provider: "anthropic",
    model: RETRIEVAL_QUERY_MODEL,
    input_tokens: usage.input_tokens ?? 0,
    output_tokens: usage.output_tokens ?? 0,
    cache_read_tokens: usage.cache_read_input_tokens ?? 0,
    cache_creation_tokens: usage.cache_creation_input_tokens ?? 0,
    latency_ms: latencyMs,
    status: "success",
  });
  const text = (result.data?.content ?? [])
    .filter((b: { type?: string }) => b.type === "text")
    .map((b: { text?: string }) => b.text ?? "")
    .join(" ")
    .trim();
  if (!text) {
    trace.retrieval_query_rewritten = false;
    return message;
  }
  trace.retrieval_query_rewritten = true;
  trace.retrieval_query = text.slice(0, 300);
  return text;
}

// ── Anthropic API ───────────────────────────────────────────────────────────
interface AnthropicMessage {
  // "system" is a mid-conversation operator note (requireTool), Sonnet 5.5+.
  role: "user" | "assistant" | "system";
  content: string | unknown[];
}

async function callAnthropic(
  payload: Record<string, unknown>,
  timeoutMs: number = ANTHROPIC_TIMEOUT_MS,
): Promise<{ ok: true; data: any } | { ok: false; status: number; body: string }> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": ANTHROPIC_API_KEY!,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!response.ok) {
      return { ok: false, status: response.status, body: await response.text() };
    }
    return { ok: true, data: await response.json() };
  } catch (e) {
    const isAbort = (e as Error)?.name === "AbortError";
    return {
      ok: false,
      status: isAbort ? 504 : 502,
      body: isAbort
        ? `Anthropic call exceeded ${timeoutMs}ms timeout`
        : `fetch threw: ${String(e)}`,
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

// ── SSE helpers (Phase 2.6) ─────────────────────────────────────────────────
interface SSEWriter {
  write: (event: string, data: unknown) => void;
  /** Keepalive frame. An SSE comment — no event, no data — so it keeps the
   *  connection warm without reaching any client's event handlers. */
  comment: (text: string) => void;
  close: () => void;
}

function createSSEResponse(): { response: Response; sse: SSEWriter } {
  let writer!: SSEWriter;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      let closed = false;
      writer = {
        write(event, data) {
          if (closed) return;
          const chunk = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
          try {
            controller.enqueue(encoder.encode(chunk));
          } catch {
            closed = true;
          }
        },
        comment(text) {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(`: ${text}\n\n`));
          } catch {
            // Enqueue throws once the client has gone away. Latch closed so
            // the heartbeat interval stops re-throwing every tick.
            closed = true;
          }
        },
        close() {
          if (closed) return;
          closed = true;
          try { controller.close(); } catch { /* already closed */ }
        },
      };
    },
  });
  const response = new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
      ...CORS_HEADERS,
    },
  });
  return { response, sse: writer };
}

// Parse Anthropic's SSE stream into typed events. Each `event:`+`data:` pair
// becomes one yielded JSON object.
async function* parseAnthropicStream(body: ReadableStream<Uint8Array>): AsyncGenerator<any> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split("\n\n");
    buffer = events.pop() ?? "";
    for (const chunk of events) {
      let data = "";
      for (const line of chunk.split("\n")) {
        if (line.startsWith("data: ")) data += line.slice(6);
        else if (line.startsWith("data:")) data += line.slice(5);
      }
      if (!data || data === "[DONE]") continue;
      try { yield JSON.parse(data); } catch { /* ignore malformed */ }
    }
  }
}

// Streaming tool-use loop. Parses Anthropic's SSE, forwards text deltas to
// the client SSE writer, executes any tool_use blocks server-side, and loops
// until the model emits stop_reason != tool_use.
//
// Returns aggregated state (finalText for citation parsing, token totals).
// The trace's tool_calls is mutated in place across iterations.
interface StreamingLoopResult {
  finalText: string;
  totalInput: number;
  totalOutput: number;
  totalCacheCreation: number;
  totalCacheRead: number;
  hitIterationCap: boolean;
  // Set when a terminal tool (generate_workout, generate_plan) fires — its
  // input becomes the structured response. The loop exits as soon as one
  // arrives; no further iterations.
  structured?: { name: string; input: Record<string, unknown> } | null;
}

async function runStreamingToolLoop(
  sse: SSEWriter,
  system: unknown,
  tools: unknown,
  initialConversation: AnthropicMessage[],
  userClient: SupabaseClient,
  trace: CoachTrace,
  forceTool: string | null,
  maxTokens: number,
  held: HeldSections | null = null,
  // Talk mode's spoken turns run on Haiku (voiceTurn.ts); everything else on MODEL.
  model: string = MODEL,
  // Draws one form picture; null when this turn does not carry the tool.
  drawPicture: ((input: Record<string, unknown>) => Promise<DrawResult>) | null = null,
  // Chat with tools on demand (onDemandTools.ts): what load_tools can bring in.
  packs: OnDemandPacks | null = null,
): Promise<StreamingLoopResult> {
  const loader = new OnDemandLoader(packs);
  // Per-iteration wall clock, recorded in spans.stream_iterations. The whole
  // reason the program-chat report was hard to diagnose is that a turn's only
  // latency number was end-to-end: a 5-iteration turn and one slow call look
  // identical. ANTHROPIC_TIMEOUT_MS is a PER-ITERATION cap, so the real
  // ceiling on a turn is MAX_TOOL_ITERATIONS x that — 640s at the defaults,
  // well past any sane client patience. This is how we find out which it is.
  const iterationTimings: { iter: number; ms: number; stop_reason: string | null }[] = [];
  const conversation = [...initialConversation];
  let totalInput = 0;
  let totalOutput = 0;
  let totalCacheCreation = 0;
  let totalCacheRead = 0;
  let accumulatedText = "";
  let hitIterationCap = false;
  let structured: { name: string; input: Record<string, unknown> } | null = null;

  // Sonnet rejects a forced tool_choice, so the required tool is named in
  // an appended system note instead (requireTool). It must follow a user turn;
  // the client always ends on one, but an unexpected history falls back to the
  // retry below rather than sending a 400.
  const lastRole = conversation[conversation.length - 1]?.role;
  if (forceTool && lastRole === "user") conversation.push(requireTool(forceTool));
  // One second ask when the model answers a required turn in text.
  let retriedForce = false;
  // One picture a reply, whatever the model asks for: each costs about $0.07.
  let pictureAsked = false;

  for (let iter = 0; iter < MAX_TOOL_ITERATIONS; iter++) {
    const iterStartedAt = Date.now();

    // Same hung-upstream guard as the non-streaming callAnthropic. The abort
    // signal covers the body reads too, so a stream that stalls mid-flight
    // (observed: forced tool_use delivers its payload in one burst after a
    // 20s+ gap) still gets killed at the cap instead of pinning the function.
    const streamAbort = new AbortController();
    const streamTimeoutId = setTimeout(() => streamAbort.abort(), ANTHROPIC_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": ANTHROPIC_API_KEY!,
          "anthropic-version": "2023-06-01",
          ...(model === SONNET_MODEL ? { "anthropic-beta": UPDATES_BETA } : {}),
        },
        body: JSON.stringify({
          model,
          max_tokens: maxTokens,
          system,
          tools,
          messages: conversation,
          stream: true,
          ...modelSettings(model),
          ...(model === SONNET_MODEL ? { thinking: UPDATES_THINKING } : {}),
        }),
        signal: streamAbort.signal,
      });
    } catch (e) {
      clearTimeout(streamTimeoutId);
      if ((e as Error)?.name === "AbortError") {
        throw new Error(`Anthropic streaming call exceeded ${ANTHROPIC_TIMEOUT_MS}ms timeout`);
      }
      throw e;
    }
    if (!response.ok || !response.body) {
      clearTimeout(streamTimeoutId);
      throw new Error(`Anthropic ${response.status}: ${await response.text()}`);
    }

    const blocks: any[] = []; // accumulated content blocks for this iteration
    let stopReason: string | null = null;
    // Has this iteration streamed any text yet? Used to insert a paragraph
    // break at the iteration boundary (see the text_delta branch below).
    let wroteTextThisIteration = false;
    const say = (text: string) => {
      // Iteration boundary. The pre-tool-call line ("Let me check your
      // recent bench history.") and the post-tool answer ("82.5kg for
      // 3-4 weeks straight") are two separate assistant turns, but the
      // client appends every delta into one string, so without a
      // separator they render glued together. Emit a paragraph break
      // the first time a post-tool iteration produces text.
      if (!wroteTextThisIteration && iter > 0 && accumulatedText && !/\s$/.test(accumulatedText)) {
        accumulatedText += "\n\n";
        sse.write("delta", { text: "\n\n" });
      }
      wroteTextThisIteration = true;
      accumulatedText += text;
      sse.write("delta", { text });
    };
    // Chat holds each model call's first line too: a working note about ids or a
    // change claimed before its card must not reach the user (isWorkingNote).
    const opening = new OpeningLine(packs !== null || !!held?.daily_plan || trace.mode === "chat", say);

    try {
      for await (const event of parseAnthropicStream(response.body)) {
        const t = event.type;
        if (t === "message_start") {
          const u = event.message?.usage ?? {};
          totalInput += u.input_tokens ?? 0;
          totalCacheCreation += u.cache_creation_input_tokens ?? 0;
          totalCacheRead += u.cache_read_input_tokens ?? 0;
        } else if (t === "content_block_start") {
          blocks[event.index] = { ...event.content_block, _text: "", _input: "" };
          if (event.content_block?.type === "tool_use") {
            opening.tool(hidesOpening(loader.handles(event.content_block.name), event.content_block.name, !!held?.daily_plan));
          }
        } else if (t === "content_block_delta") {
          const d = event.delta;
          const blk = blocks[event.index];
          if (!blk) continue;
          if (d.type === "text_delta") {
            blk._text += d.text;
            opening.push(d.text);
          } else if (d.type === "input_json_delta") {
            blk._input += d.partial_json;
          } else if (d.type === "thinking_delta") {
            // Shown when the block ends (content_block_stop): most deltas are
            // empty keepalives while the model thinks.
            blk.thinking = (blk.thinking ?? "") + (d.thinking ?? "");
          } else if (d.type === "signature_delta") {
            // The block must go back to the API unchanged, signature included,
            // or the next iteration's request is rejected.
            blk.signature = (blk.signature ?? "") + d.signature;
          }
        } else if (t === "content_block_stop") {
          const blk = blocks[event.index];
          if (!blk) continue;
          if (blk.type === "text") blk.text = blk._text;
          // display "updates": a thinking block with text is a progress note
          // written between tool calls ("Let me check your bench history.").
          // Reasoning comes back empty and is never shown.
          if (blk.type === "thinking" && blk.thinking && blk.thinking.trim() !== INTERRUPTED_NOTE) opening.push(blk.thinking);
          if (blk.type === "tool_use") {
            try { blk.input = blk._input ? JSON.parse(blk._input) : {}; }
            catch { blk.input = {}; }
          }
        } else if (t === "message_delta") {
          stopReason = event.delta?.stop_reason ?? null;
          const u = event.usage ?? {};
          totalOutput += u.output_tokens ?? 0;
        } else if (t === "error") {
          throw new Error(`Anthropic stream error: ${JSON.stringify(event.error ?? {})}`);
        }
      }
      opening.release();
    } catch (e) {
      // What was written before the failure is kept, as it was before lines were held.
      opening.release();
      if ((e as Error)?.name === "AbortError") {
        throw new Error(`Anthropic streaming call exceeded ${ANTHROPIC_TIMEOUT_MS}ms timeout mid-stream`);
      }
      throw e;
    } finally {
      clearTimeout(streamTimeoutId);
      const iterMs = Date.now() - iterStartedAt;
      iterationTimings.push({ iter, ms: iterMs, stop_reason: stopReason, ...(opening.dropped > 0 ? { dropped_chars: opening.dropped } : {}) });
      trace.spans = { ...(trace.spans ?? {}), stream_iterations: iterationTimings };
      console.log(
        `[ai-coach] stream iter=${iter} mode=${trace.mode ?? "null"} ms=${iterMs} `
        + `stop_reason=${stopReason ?? "none"} max_tokens=${maxTokens} `
        + `force_tool=${forceTool ?? "none"} cap=${ANTHROPIC_TIMEOUT_MS}`,
      );
    }

    // Strip our private accumulators before persisting in conversation history
    const cleanBlocks = blocks
      .filter(Boolean)
      .map((b: any) => {
        const { _text, _input, ...rest } = b;
        return rest;
      });

    if (stopReason !== "tool_use") {
      // Anthropic stopped without finishing a tool call. If it was a terminal
      // tool that got cut off by max_tokens, the partial JSON in `blk.input`
      // is unparseable and we'd otherwise silently return `structured: null`,
      // leaving the client confused. Surface the failure explicitly so the
      // UI can show a real error instead of bouncing back to the form.
      if (stopReason === "max_tokens") {
        const partialTerminal = cleanBlocks.find(
          (b: any) => b.type === "tool_use" && STRUCTURED_TOOLS.has(b.name),
        );
        if (partialTerminal) {
          trace.tool_calls.push(`${partialTerminal.name}__truncated`);
          const msg = `Anthropic hit max_tokens (${maxTokens}) mid-${partialTerminal.name}. Increase the per-mode budget.`;
          sse.write("error", { error: msg, code: "tool_truncated" });
          throw new Error(msg);
        }
      }
      if (stopReason === "refusal") {
        // A safety decline arrives as a normal 200. Say something rather than
        // ending on an empty bubble.
        trace.tool_calls.push("__refusal");
        if (!accumulatedText.trim()) {
          accumulatedText = REFUSAL_REPLY;
          sse.write("delta", { text: REFUSAL_REPLY });
        }
        return { finalText: accumulatedText, totalInput, totalOutput, totalCacheCreation, totalCacheRead, hitIterationCap, structured };
      }
      // A required tool answered in text: ask once more, keeping the model's
      // own reply in the history. Forcing used to make this impossible.
      // Only a reply with text goes back: an empty or note-only assistant turn can be rejected.
      if (forceTool && !retriedForce && stopReason === "end_turn" && cleanBlocks.some((b: any) => b.type === "text") && iter < MAX_TOOL_ITERATIONS - 1) {
        retriedForce = true;
        trace.tool_calls.push(`${forceTool}__retry`);
        conversation.push({ role: "assistant", content: cleanBlocks });
        conversation.push(retryTool(forceTool));
        continue;
      }
      // Model is done — we've streamed all the text already.
      return { finalText: accumulatedText, totalInput, totalOutput, totalCacheCreation, totalCacheRead, hitIterationCap, structured };
    }

    // Tool calls. Separate the structured tools (generate_workout /
    // generate_plan / edit_active_workout) from regular data-fetch tools.
    const toolUses = cleanBlocks.filter((b: any) => b.type === "tool_use");
    const terminalUse = toolUses.find((b: any) => STRUCTURED_TOOLS.has(b.name) && !loader.handles(b.name));

    if (terminalUse) {
      // Structured tool: emit input as a structured SSE event and exit. Don't
      // try to "execute" it — its input IS the response. A remember_fact
      // emitted alongside it is the decision being saved; run it first so
      // the exit does not drop it.
      await runMemorySideEffects(userClient, toolUses, trace);
      const routine = await routineGate(trace, userClient, trace.user_id ?? null, toolUses, terminalUse, iter < MAX_TOOL_ITERATIONS - 1);
      if (routine === "drop") {
        trace.tool_calls.push(`${terminalUse.name}__routine_dropped`);
        say(ROUTINE_FALLBACK);
        return { finalText: accumulatedText, totalInput, totalOutput, totalCacheCreation, totalCacheRead, hitIterationCap, structured };
      }
      const back = routine ?? (iter < MAX_TOOL_ITERATIONS - 1 ? await kitSendBack(trace, toolUses, terminalUse) ?? cardioBack(trace, toolUses, terminalUse) : null);
      if (back) {
        conversation.push({ role: "assistant", content: cleanBlocks });
        conversation.push({ role: "user", content: back });
        continue;
      }
      trace.tool_calls.push(terminalUse.name);
      structured = { name: terminalUse.name, input: terminalUse.input ?? {} };
      sse.write("structured", { name: terminalUse.name, input: terminalUse.input ?? {} });
      return { finalText: accumulatedText, totalInput, totalOutput, totalCacheCreation, totalCacheRead, hitIterationCap, structured };
    }

    if (toolUses.length > 0) {
      sse.write("status", { phase: "tool_use", tools: toolUses.map((t: any) => t.name) });
    }
    const loadUses = toolUses.filter((b: any) => loader.handles(b.name));
    const loads = loadTools(loader, loadUses, trace);
    const toolResults = await Promise.all(
      toolUses.filter((b: any) => !loadUses.includes(b)).map(async (block: any) => {
        let result: unknown;
        if (block.name === FORM_PICTURE_TOOL_NAME && drawPicture) {
          if (pictureAsked) {
            result = { drawn: false, note: "One picture per reply. Carry on in words." };
          } else {
            pictureAsked = true;
            const drawn = await drawPicture(block.input ?? {});
            if (drawn.ok) {
              // The server writes the fence, so it is in the reply, in what the
              // app saves, and in the trace, and the model never handles the id.
              const fence = `${accumulatedText ? "\n\n" : ""}${pictureFence(drawn)}\n\n`;
              accumulatedText += fence;
              sse.write("delta", { text: fence });
            } else {
              // Nothing was spent on a call with no input, so he may ask again.
              if (drawn.reason === "bad_input") pictureAsked = false;
              (trace.spans ??= {}).form_picture = { reason: drawn.reason, detail: drawn.detail ?? null };
            }
            result = drawToolResult(drawn);
          }
        } else {
          result = await withKit(trace, block.name ?? "", await executeTool(userClient, block.name ?? "", block.input ?? {}, trace.mode, held));
        }
        // Record after the call, not before: the result is what tells us
        // whether the tool actually worked.
        recordToolCall(trace, block.name ?? "<unknown>", result);
        return {
          type: "tool_result" as const,
          tool_use_id: block.id ?? "",
          content: JSON.stringify(result),
        };
      }),
    );

    conversation.push({ role: "assistant", content: cleanBlocks });
    conversation.push({ role: "user", content: [...loads.results, ...toolResults, ...loads.rules] });

    if (iter === MAX_TOOL_ITERATIONS - 1) {
      hitIterationCap = true;
      return { finalText: accumulatedText, totalInput, totalOutput, totalCacheCreation, totalCacheRead, hitIterationCap, structured };
    }
  }

  return { finalText: accumulatedText, totalInput, totalOutput, totalCacheCreation, totalCacheRead, hitIterationCap, structured };
}

// ── Fan-out plan generation ─────────────────────────────────────────────────

/**
 * Global exercise catalog, memoized for the lifetime of the isolate.
 *
 * 787 rows, ~5.1k tokens. Carried in a cached system block rather than the
 * user turn: measured at ~+220ms of TTFT that way versus ~+740ms inline, and
 * zero detectable change to total latency. Worth it because the previous
 * grounding set was EXERCISE_LIBRARY's 46 names, 5.8% of the real catalog,
 * which capped variety and left the skeleton too few complementary variants
 * to pick from.
 */
let catalogCache: { at: number; rows: CatalogRow[] } | null = null;
const CATALOG_TTL_MS = 10 * 60 * 1000;

async function loadExerciseCatalog(admin: SupabaseClient): Promise<CatalogRow[]> {
  if (catalogCache && Date.now() - catalogCache.at < CATALOG_TTL_MS) return catalogCache.rows;
  try {
    const read = (cols: string) => admin.from("exercises").select(cols).is("created_by", null).limit(2000);
    let { data, error } = await read("id, name, category, metric_type, equipment, muscle_group, target_muscle, swap_pattern");
    // equipment comes with migration 20261221100000; before it nothing is hidden.
    // The swap tags are older (20261117120000), so they are not lost with it.
    if (error?.code === "42703") ({ data, error } = await read("id, name, category, metric_type, muscle_group, target_muscle, swap_pattern"));
    if (error?.code === "42703") ({ data, error } = await read("id, name, category, metric_type"));
    if (error || !data) throw new Error(error?.message ?? "no data");
    const rows = (data as unknown as CatalogRow[]).filter((r) => r.name);
    if (rows.length === 0) throw new Error("empty catalog");
    catalogCache = { at: Date.now(), rows };
    return rows;
  } catch (e) {
    console.log("[ai-coach] catalog load failed, falling back to stale/empty:", String(e).slice(0, 160));
    return catalogCache?.rows ?? [];
  }
}

/** One non-streaming text completion. Fan-out calls are short, and we need
 *  the whole body before parsing anyway, so streaming buys nothing here. */
function makeTextCaller(): TextCaller {
  return async ({ system, messages, maxTokens, model, label }) => {
    const m = model ?? MODEL;
    const res = await callAnthropic({
      model: m,
      max_tokens: maxTokens + thinkingRoom(m),
      system,
      messages,
      ...sonnetSettings(m),
    });
    if (!res.ok) throw new Error(`${label}: anthropic ${res.status}: ${res.body.slice(0, 160)}`);
    const blocks: Array<{ type: string; text?: string }> = res.data.content ?? [];
    const u = res.data.usage ?? {};
    return {
      text: blocks.filter((b) => b.type === "text").map((b) => b.text ?? "").join("\n"),
      // A reply with no text says why: hit the cap, and spent on which blocks.
      stop_reason: res.data.stop_reason ?? undefined,
      block_types: blocks.map((b) => b.type),
      usage: {
        input_tokens: u.input_tokens ?? 0,
        output_tokens: u.output_tokens ?? 0,
        cache_read_input_tokens: u.cache_read_input_tokens ?? 0,
        cache_creation_input_tokens: u.cache_creation_input_tokens ?? 0,
      },
    };
  };
}

async function handleFanoutPlan(args: {
  admin: SupabaseClient;
  userClient: SupabaseClient;
  trace: CoachTrace;
  userId: string;
  startedAtMs: number;
  respond: (body: unknown, status: number) => Promise<Response>;
  system: unknown[];
  userMessage: string;
  stream: boolean;
  /** sessionTime.ts sessionCap for this build; null = no limit. */
  sessionMinutes: number | null;
  /** The person's equipment list; null = not known (exerciseKit.ts). */
  kit: Kit;
  /** Their training preferences: an exercise named there is shown whatever the list says. */
  preferences: string | null;
  /** Their injury note: a lift it says no to is not in the plan (ruledOut.ts). */
  injuries: string | null;
}): Promise<Response> {
  const { admin, trace, userId, startedAtMs, respond, system, userMessage, stream, sessionMinutes, preferences } = args;

  // Split the pre-LLM overhead so we stop inferring it. `catalog_ms` isolates
  // the exercise-catalog fetch (a DB round trip, cold on a fresh isolate);
  // `pre_llm_ms` is everything from the moment the request arrived until the
  // first model call starts (auth + access gate + rate limit + user context +
  // this catalog load). The LLM stages are already in `stages`, so together
  // these attribute every millisecond of latency_ms to a phase.
  const catalogStart = Date.now();
  const catalogRows = await loadExerciseCatalog(admin);
  const catalog = catalogFor(catalogRows, null);
  // What the build is shown: only what their equipment covers (planCatalog.ts).
  const kit = requestKit(args.kit, userMessage);
  const shown = catalogFor(catalogRows, kit, `${preferences ?? ""}\n${typedPart(userMessage)}`);
  const typed = typedPart(userMessage);
  const limits = { words: [userMessage, args.injuries, preferences], rows: catalogRows, kit, typed };
  const catalogMs = Date.now() - catalogStart;
  const preLlmMs = Date.now() - startedAtMs;

  const finish = (result: Awaited<ReturnType<typeof runGeneratePlan>>) => {
    trace.tool_calls.push("generate_plan");
    trace.status = result.plan ? "success" : "internal_error";
    trace.input_tokens = result.usage.input_tokens || null;
    trace.output_tokens = result.usage.output_tokens || null;
    trace.cache_read_input_tokens = result.usage.cache_read_input_tokens || null;
    trace.cache_creation_input_tokens = result.usage.cache_creation_input_tokens || null;
    if (result.error) trace.error_message = result.error.slice(0, 200);
    setTraceResponse(trace, result.plan?.rationale ?? null);
    trace.mode = "generate_plan";
    // Task-level timing: which call was slow, the skeleton or a straggling
    // fill. A multi-call pipeline is otherwise a black box in the trace table.
    trace.spans = {
      ...(trace.spans ?? {}),
      pipeline_shape: "fanout",
      calls: result.calls,
      session_minutes: sessionMinutes,
      catalog_ms: catalogMs,
      catalog_kit: kit ? kit.join(",") || "none" : "full",
      pre_llm_ms: preLlmMs,
      stages: result.stages,
      // The model picked a lift the phase or the injury note rules out.
      ...(result.replaced ? { ruled_out: result.replaced } : {}),
    };

    void logTokenUsage(admin, {
      pipeline: "coach",
      provider: "anthropic",
      model: MODEL,
      input_tokens: result.usage.input_tokens,
      output_tokens: result.usage.output_tokens,
      cache_read_tokens: result.usage.cache_read_input_tokens,
      cache_creation_tokens: result.usage.cache_creation_input_tokens,
      latency_ms: Date.now() - startedAtMs,
      status: result.plan ? "success" : "error",
      error_message: result.error?.slice(0, 200),
      metadata: {
        user_id: userId,
        mode: "generate_plan",
        pipeline_shape: "fanout",
        stream,
        calls: result.calls,
        // Per-stage timing. This is the task-level observability that the
        // single latency_ms number could never give: it shows whether a slow
        // plan was a slow skeleton or one straggling fill.
        stages: result.stages,
      },
    });
  };

  if (stream) {
    const { response: sseResponse, sse } = createSSEResponse();
    (async () => {
      try {
        sse.write("status", { phase: "generating_plan" });
        const result = await runGeneratePlan(userMessage, {
          call: makeTextCaller(),
          catalog,
          shown,
          system,
          model: MODEL,
          sessionMinutes,
          keepCardio: !!cardioAsk([preferences, typed]),
          limits,
          // Progressive reveal: the skeleton already carries every exercise
          // name, so the client can render the full plan structure at ~5s and
          // fill in prescriptions as each day lands, instead of showing
          // nothing until the end. Clients that ignore these events still get
          // the identical `structured` payload below.
          onSkeleton: (s) => sse.write("plan_skeleton", {
            name: s.name, split_type: s.split_type, days_per_week: s.days_per_week,
            days: s.days.map((d) => ({ name: d.name, note: d.note, exercises: d.slots })),
          }),
          onDay: (index, workout) => sse.write("plan_day", { index, workout }),
        });
        finish(result);

        if (!result.plan) {
          sse.write("error", { error: result.error ?? "plan generation failed", code: "plan_failed" });
          return;
        }
        const structured = { name: "generate_plan", input: result.plan as unknown as Record<string, unknown> };
        sse.write("structured", structured);
        sse.write("done", {
          citations: [],
          usage: {
            input_tokens: result.usage.input_tokens,
            output_tokens: result.usage.output_tokens,
            cache_creation_input_tokens: result.usage.cache_creation_input_tokens,
            cache_read_input_tokens: result.usage.cache_read_input_tokens,
          },
          tool_calls: ["generate_plan"],
          hit_iteration_cap: false,
          structured,
        });
      } catch (e) {
        trace.status = "internal_error";
        trace.error_message = `fanout_threw: ${String(e)}`.slice(0, 200);
        sse.write("error", { error: String(e) });
      } finally {
        trace.http_status = 200;
        try { await recordTrace(admin, trace, startedAtMs); } catch { /* swallow */ }
        sse.close();
      }
    })();
    return sseResponse;
  }

  // Non-streaming: what PR #66's onboarding build moment uses.
  try {
    const result = await runGeneratePlan(userMessage, {
      call: makeTextCaller(), catalog, shown, system, model: MODEL, sessionMinutes,
      keepCardio: !!cardioAsk([preferences, typed]), limits,
    });
    finish(result);
    if (!result.plan) {
      return respond({ error: "plan_generation_failed", details: result.error ?? null }, 502);
    }
    return respond({
      response: null,
      citations: [],
      usage: {
        input_tokens: result.usage.input_tokens,
        output_tokens: result.usage.output_tokens,
        cache_creation_input_tokens: result.usage.cache_creation_input_tokens,
        cache_read_input_tokens: result.usage.cache_read_input_tokens,
      },
      tool_calls: ["generate_plan"],
      structured: { name: "generate_plan", input: result.plan },
    }, 200);
  } catch (e) {
    trace.status = "internal_error";
    trace.error_message = `fanout_threw: ${String(e)}`.slice(0, 200);
    return respond({ error: "Internal error", details: String(e) }, 500);
  }
}

// ── parse_meal mode (AI food logging) ───────────────────────────────────────
// Free text in, catalog-grounded meal entries out. The loop itself lives in
// parseMeal.ts (runtime-agnostic so the eval harness replays it); this
// function supplies the Supabase-backed deps, its own rate bucket, context
// gathering, and observability.

function escapeIlike(s: string): string {
  return s.replace(/([\\%_])/g, "\\$1");
}

/** Whether a stored OFF row's macro panel has drifted from the panel OFF
 *  serves today. Open Food Facts is crowd-sourced and gets CORRECTED upstream
 *  after we snapshot it: an Amul skimmed milk row sat at 0.51x the true panel
 *  (18 kcal / 1.8 g protein against the real 35 / 3.5) for six weeks because
 *  the reuse path below only ever read the stored id and never looked at the
 *  fresh numbers it was already holding. Tolerance absorbs rounding and
 *  unit-conversion noise, nothing more. */
function offMacrosDrifted(
  stored: { kcal: number; protein_g: number; carb_g: number; fat_g: number },
  fresh: { kcal: number; protein_g: number; carb_g: number; fat_g: number },
): boolean {
  // Band chosen against a 26-row live sample: it fires on the real corrections
  // (an Amul milk row at 0.51x, a Myprotein whey row at 291 vs 378 kcal) and
  // stays quiet on rounding churn (a cereal row 3 kcal and 0.7 g apart), so
  // this path writes when a row is WRONG, not merely when OFF was re-rounded.
  const drifted = (a: number, b: number, floor: number): boolean => {
    if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
    const diff = Math.abs(a - b);
    if (diff <= floor) return false;
    return diff / Math.max(a, b, 1) > 0.15;
  };
  return drifted(stored.kcal, fresh.kcal, 5)
    || drifted(stored.protein_g, fresh.protein_g, 1)
    || drifted(stored.carb_g, fresh.carb_g, 1)
    || drifted(stored.fat_g, fresh.fat_g, 1);
}

/** The existing global row this OFF product collides with. Barcode first: it
 *  identifies the PRODUCT, whereas the name index is what the insert usually
 *  trips over, and the two can point at different rows. */
async function findExistingOffRow(
  admin: SupabaseClient,
  p: OffProduct,
): Promise<Record<string, unknown> | null> {
  const cols = "id, name, kcal, protein_g, carb_g, fat_g, source";
  if (p.barcode) {
    const { data } = await admin
      .from("foods")
      .select(cols)
      .is("created_by", null)
      .eq("barcode", p.barcode)
      .limit(1)
      .maybeSingle();
    if (data) return data as Record<string, unknown>;
  }
  const { data } = await admin
    .from("foods")
    .select(cols)
    .is("created_by", null)
    .ilike("name", escapeIlike(p.name))
    .limit(1)
    .maybeSingle();
  return (data as Record<string, unknown> | null) ?? null;
}

// Tier 2 backfill: persist an OFF product as a GLOBAL foods row (service
// role => created_by null) so the next lookup for it is a tier-1 catalog
// hit for every user. ODbL guardrail: source 'off' keeps the row in the
// segregated partition. Races and name collisions with existing global rows
// both land in the unique-violation path and resolve to the existing row.
async function backfillOffFoodRow(admin: SupabaseClient, p: OffProduct): Promise<string | null> {
  try {
    const { data: inserted, error } = await admin
      .from("foods")
      .insert({
        name: p.name,
        brand: p.brand,
        barcode: p.barcode,
        base_unit: p.base_unit,
        kcal: p.kcal,
        protein_g: p.protein_g,
        carb_g: p.carb_g,
        fat_g: p.fat_g,
        fiber_g: p.fiber_g,
        sugar_g: p.sugar_g,
        sat_fat_g: p.sat_fat_g,
        sodium_mg: p.sodium_mg,
        source: "off",
        sources: ["off"],
        created_by: null,
        // Packaged products span every category; 'other' is the codebase
        // default (lib/foods.ts DEFAULT_FOOD_CATEGORY) and always CHECK-safe.
        food_category: "other",
      })
      .select("id")
      .single();

    let foodId: string | null = (inserted as { id?: string } | null)?.id ?? null;

    if (error) {
      // Unique violation on barcode or lower(name) for global rows (or a
      // race): reuse the existing row instead. Any other error => give up
      // quietly; the model still gets the OFF macros, just without a food_id.
      const existing = await findExistingOffRow(admin, p);
      foodId = (existing?.id as string | undefined) ?? null;
      if (!foodId) {
        console.log("[parse_meal] OFF backfill failed:", error.message?.slice(0, 160));
        return null;
      }
      // Self-heal. We are holding a fresh, plausibility-screened panel for this
      // exact product, so a stored row that has drifted gets corrected now
      // instead of serving stale macros to everyone who logs it from here on.
      // Scoped to source 'off': USDA/curated/user rows are never overwritten
      // with crowd-sourced values (the ODbL segregation rule in
      // scripts/diet-catalog/README.md depends on that staying true).
      const stored = {
        kcal: Number(existing?.kcal ?? NaN),
        protein_g: Number(existing?.protein_g ?? NaN),
        carb_g: Number(existing?.carb_g ?? NaN),
        fat_g: Number(existing?.fat_g ?? NaN),
      };
      if (existing?.source === "off" && offMacrosDrifted(stored, p)) {
        const { error: freshErr } = await admin
          .from("foods")
          .update({
            kcal: p.kcal,
            protein_g: p.protein_g,
            carb_g: p.carb_g,
            fat_g: p.fat_g,
            fiber_g: p.fiber_g,
            sugar_g: p.sugar_g,
            sat_fat_g: p.sat_fat_g,
            sodium_mg: p.sodium_mg,
          })
          .eq("id", foodId)
          .eq("source", "off")
          .is("created_by", null);
        if (freshErr) {
          console.log("[parse_meal] OFF refresh failed:", freshErr.message?.slice(0, 120));
        } else {
          console.log(
            `[parse_meal] OFF row refreshed "${String(existing?.name ?? "")}": ` +
            `${stored.kcal}kcal/${stored.protein_g}p -> ${p.kcal}kcal/${p.protein_g}p`,
          );
        }
      }
    }

    if (foodId && p.serving) {
      // Best-effort: a label-derived default serving. Unique (food_id,
      // lower(label)) + single-default indexes make retries no-ops.
      const { error: servErr } = await admin.from("food_servings").insert({
        food_id: foodId,
        label: p.serving.label,
        grams: p.serving.grams,
        is_default: true,
        source: "off",
      });
      if (servErr && servErr.code !== "23505") {
        console.log("[parse_meal] serving backfill failed:", servErr.message?.slice(0, 120));
      }
    }
    return foodId;
  } catch (e) {
    console.log("[parse_meal] OFF backfill threw:", String(e).slice(0, 160));
    return null;
  }
}

function parseCatalogServings(raw: unknown): { label: string; grams: number; is_default: boolean }[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((s) => {
    const o = s as Record<string, unknown>;
    const label = typeof o?.label === "string" ? o.label : "";
    const grams = Number(o?.grams);
    if (!label || !Number.isFinite(grams)) return [];
    return [{ label, grams, is_default: !!o.is_default }];
  });
}

/** One row of search_foods_*_with_servings as a parse candidate. */
function catalogRowToCandidate(r: Record<string, unknown>): CandidateFood {
  return {
    food_id: String(r.id),
    name: String(r.name),
    brand: r.brand ? String(r.brand) : null,
    base_unit: r.base_unit === "ml" ? "ml" as const : "g" as const,
    kcal: Number(r.kcal ?? 0),
    protein_g: Number(r.protein_g ?? 0),
    carb_g: Number(r.carb_g ?? 0),
    fat_g: Number(r.fat_g ?? 0),
    fiber_g: r.fiber_g === null || r.fiber_g === undefined ? null : Number(r.fiber_g),
    servings: parseCatalogServings(r.servings),
    source: "catalog" as const,
  };
}

/**
 * Candidate rows for Precise's our-sources match (ourSources.ts): the same two
 * searches production runs (trigram + semantic), but a deeper trigram list so
 * lab / curated rows ranked below branded packs can still be offered, plus the
 * real foods.source of every row, which the search functions do not return and
 * the match gate needs (a plain food may only take a lab or curated row).
 */
async function findMatchCandidates(
  userClient: SupabaseClient,
  admin: SupabaseClient,
  userId: string,
  item: MatchItem,
): Promise<Array<{ food: CandidateFood; meta: MatchCandidate }>> {
  const query = item.brand && !item.name.toLowerCase().includes(item.brand.toLowerCase())
    ? `${item.brand} ${item.name}`
    : item.name;
  // One query embedding, shared by the foods semantic search and the Precise
  // cache search (0141), both in the voyage-3 space.
  const vecP = embedQuery(query, admin, userId);
  const [trigram, semantic, cached] = await Promise.all([
    userClient.rpc("search_foods_ranked_with_servings", { q: query, lim: 30 })
      .then((res: { data: unknown }) => (Array.isArray(res.data) ? res.data : []) as Array<Record<string, unknown>>),
    vecP.then(async (vec) => {
      if (!vec) return [] as Array<Record<string, unknown>>;
      const { data } = await userClient.rpc("search_foods_semantic_with_servings", {
        p_query_embedding: JSON.stringify(vec),
        lim: 6,
      });
      return (Array.isArray(data) ? data : []) as Array<Record<string, unknown>>;
    }),
    // Service role: 0141 grants the cache search to service_role only. A
    // missing function (migration not applied yet) is just no cache rows.
    vecP.then(async (vec) => {
      const { data, error } = await admin.rpc("precise_cache_candidates", {
        p_query: query,
        p_embedding: vec ? JSON.stringify(vec) : null,
        lim: 3,
      });
      if (error) {
        console.log(`[our_sources] precise_cache_candidates failed: ${error.message}`);
        return [] as Array<Record<string, unknown>>;
      }
      return (Array.isArray(data) ? data : []) as Array<Record<string, unknown>>;
    }),
  ]);
  type CandidatePick = { id: string; origin: "catalog" | "precise"; raw: Record<string, unknown> };
  const picks = (rows: Array<Record<string, unknown>>, origin: CandidatePick["origin"]): CandidatePick[] =>
    rows.map((r) => ({ id: String(r.id), origin, raw: r }));
  const tri = picks(trigram, "catalog");
  const sem = picks(semantic, "catalog");
  const cache = picks(cached, "precise");
  const ids = [...new Set([...tri, ...sem].map((r) => r.id))];
  if (ids.length === 0 && cache.length === 0) return [];
  const { data: srcRows } = ids.length
    ? await admin.from("foods").select("id, source").in("id", ids)
    : { data: [] as Array<{ id: string; source: string }> };
  const sourceOf = new Map(((srcRows ?? []) as Array<{ id: string; source: string }>).map((r) => [r.id, r.source]));
  const cacheIds = new Set(cache.map((c) => c.id));
  return selectMatchRows(tri, sem, (id) => (cacheIds.has(id) ? "precise" : sourceOf.get(id)), cache).map((p) => {
    const food = p.origin === "precise"
      ? cacheRowToCandidate(p.raw as unknown as PreciseCacheRow)
      : catalogRowToCandidate(p.raw);
    return {
      food,
      meta: {
        id: p.id,
        name: food.name,
        brand: food.brand,
        source: p.origin === "precise" ? "precise" : sourceOf.get(p.id) ?? "catalog",
        kcal: food.kcal,
        protein_g: food.protein_g,
      },
    };
  });
}

/**
 * A voyage-3 DOCUMENT embedding of a Precise cache row's name, so the cache's
 * meaning search (0141) can find it. Documents and queries are embedded with
 * their own input_type, the asymmetric setup foods and research_kb use.
 * Returns null on any failure: a row without an embedding is still found by
 * name, and the backfill script fills it later.
 */
async function embedCacheDocument(text: string, admin: SupabaseClient): Promise<number[] | null> {
  if (!VOYAGE_API_KEY) return null;
  const trimmed = (text ?? "").trim().slice(0, 300);
  if (!trimmed) return null;
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), VOYAGE_TIMEOUT_MS);
  const startMs = Date.now();
  try {
    const res = await fetch("https://api.voyageai.com/v1/embeddings", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${VOYAGE_API_KEY}` },
      body: JSON.stringify({ input: [trimmed], model: "voyage-3", input_type: "document" }),
      signal: controller.signal,
    });
    if (!res.ok) {
      console.log(`[parse_meal] precise_cache embed failed: ${res.status}`);
      return null;
    }
    const data = await res.json();
    void logTokenUsage(admin, {
      pipeline: "embed_precise_cache",
      provider: "voyage",
      model: "voyage-3",
      input_tokens: data.usage?.total_tokens ?? 0,
      latency_ms: Date.now() - startMs,
      status: "success",
    });
    return data.data?.[0]?.embedding ?? null;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

async function searchCatalogWithServings(
  userClient: SupabaseClient,
  admin: SupabaseClient,
  userId: string,
  query: string,
): Promise<CandidateFood[]> {
  const toCandidate = catalogRowToCandidate;

  // Trigram and semantic search run CONCURRENTLY, not trigram-then-fallback.
  // Trigram is precise on exact words; semantic bridges synonyms ("roasted
  // edamame" -> "Soybeans, mature seeds, roasted"). Running only one meant a
  // weak trigram hit hid the better semantic row from decide entirely. Wall
  // time is max(trigram, embed+semantic), not the sum, and the p_floor=0.50 on
  // the RPC keeps semantic from returning junk near-neighbours - so a genuine
  // catalog miss still returns nothing here and falls through to OFF.
  // The ranked function, always: decide reads its ordering. A LIKE-only variant
  // (0111 search_foods_fast_with_servings) used to run here for Fast mode,
  // which could not afford the ranked function's `<%` word-similarity path
  // (~942ms of CPU for 'milk' against 29ms for the LIKE tiers). Fast makes no
  // lookup at all since 2026-09-15, so nothing reaches this line but Thorough
  // and Precise, and both want the ranking.
  const [trigram, semantic] = await Promise.all([
    userClient.rpc(
      "search_foods_ranked_with_servings",
      { q: query, lim: 8 },
    )
      .then((res: { data: unknown; error: { message: string } | null }) => {
        if (res.error) console.log("[parse_meal] trigram search error:", res.error.message);
        return (Array.isArray(res.data) ? res.data : []) as Array<Record<string, unknown>>;
      }),
    embedQuery(query, admin, userId).then(async (vec) => {
      if (!vec) return [] as Array<Record<string, unknown>>;
      const { data, error } = await userClient.rpc("search_foods_semantic_with_servings", {
        p_query_embedding: JSON.stringify(vec),
        lim: 6,
      });
      if (error) console.log("[parse_meal] semantic search error:", error.message);
      return (Array.isArray(data) ? data : []) as Array<Record<string, unknown>>;
    }),
  ]);

  // Trigram rows first (a precise match should outrank a mere neighbour), then
  // semantic rows the trigram set did not already contain. Capped so decide
  // gets a focused list, not a wall of near-duplicates.
  const seen = new Set<string>();
  const merged: CandidateFood[] = [];
  for (const r of [...trigram, ...semantic]) {
    const id = String(r.id);
    if (seen.has(id)) continue;
    seen.add(id);
    merged.push(toCandidate(r));
    if (merged.length >= 8) break;
  }
  return merged;
}

// Recents give the prompt this user's staples ("milk" => their toned milk).
// meal_entries has no timestamps of its own, so walk recent meals and
// flatten, deduping by lowercased name.
/**
 * The user's STAPLES, ranked by how often they eat a thing (I13).
 *
 * Was pure recency - last 25 meals, dedupe, take 20 - so one unusual dinner
 * outranked the milk they drink every morning, and every line said "last: 1
 * serving", which tells decide nothing about what is normal for this person.
 *
 * WINDOW 14 DAYS, FILTER >= 2 OCCURRENCES. Settled from published data, not
 * from our own logs (we have one meaningful logger, who cannot settle it):
 * Wang et al., PMC12340925, n=21,006 adults over 14 days, found diets are far
 * LESS repetitive than intuition suggests - ~50 unique items by day 14, with
 * cumulative diversity still climbing. But only ~4 of those ~51 items were
 * eaten on 7+ days, and about HALF appeared exactly once. So the core
 * repertoire is tiny and the tail is enormous and never repeats: the win is
 * not a longer window, it is dropping the one-off tail, which a >= 2 filter
 * does for free (a food eaten once can never be predicted again). 14 days
 * rather than 7 so weekly-cadence foods - the Sunday biryani - can reach 2
 * occurrences at all.
 *
 * Ranked by occurrences with a ~7-day half-life, so a staple they have moved
 * on from fades instead of sitting at the top forever. The amount shown is the
 * MEDIAN, not the last, because one 500 ml outlier should not redefine what
 * their usual glass is.
 *
 * 14 days is the DEFAULT, not a hard rule. It was settled from a study of
 * active daily loggers, and an intermittent user breaks that assumption: our
 * own most active account logged 8 meals in the last 14 days, so a >= 2 filter
 * over that window returns NOTHING and the whole feature silently degrades to
 * the old recency list. So: try 14 days, and only if that yields fewer than 5
 * staples widen to 30. The decay still does the real work of keeping the list
 * current, which is why widening is safe - an old staple sinks on its own
 * rather than needing a hard cutoff to exclude it.
 *
 * New users fall back to plain recency: with < 2 occurrences of anything even
 * at 30 days, a frequency list would be empty, and an empty list is worse than
 * a rough one.
 */
const STAPLES_MIN_DAYS = 14;
const STAPLES_WIDE_DAYS = 30;
const STAPLES_ENOUGH = 5;

async function fetchRecentFoods(userClient: SupabaseClient): Promise<RecentFoodContext[]> {
  // ONE scan, windowed in code. Fetching 14 days and then fetching 30 on a
  // shortfall meant two meal_entries scans on every parse by any user with a
  // thin fortnight - which is most of them, and it is on the critical path.
  // The 30-day rows are a superset, so the 14-day answer is just a filter over
  // what we already have.
  const meals = await mealsWithin(userClient, STAPLES_WIDE_DAYS);
  if (meals.length === 0) return [];
  const cutoff = Date.now() - STAPLES_MIN_DAYS * 24 * 60 * 60 * 1000;
  const recent = meals.filter((m) => m.at >= cutoff);

  const near = staplesFrom(recent);
  if (near.staples.length >= STAPLES_ENOUGH) return near.staples.slice(0, 20);
  const wide = staplesFrom(meals);
  if (wide.staples.length > 0) return wide.staples.slice(0, 20);
  // Nothing repeats even at 30 days: a genuinely new or very varied user.
  return wide.recencyFallback.slice(0, 20);
}

interface MealRow {
  at: number;
  entries: Array<Record<string, unknown>>;
}

/** A database before migration 20261107120000 (no origin / recipe
 *  columns): the read is retried with the older column list. */
function stepFourColumnMissing(error: { code?: string; message?: string } | null | undefined): boolean {
  // Same test as the app's lib/missingColumn: Postgres "undefined column"
  // (42703), and the message names one of the step 4 columns.
  return error?.code === "42703" && /\b(origin|recipe)\b/.test(error.message ?? "");
}

/** Persisted cache snapshots have already been confirmed by diary writes. */
function cachedMemoryEntry(c: Record<string, unknown>): MemoryEntry {
  return {
    food_name: String(c.food_name), food_id: typeof c.food_id === "string" ? c.food_id : null,
    kcal: Number(c.kcal), protein_g: Number(c.protein_g), carb_g: Number(c.carb_g), fat_g: Number(c.fat_g),
    fiber_g: c.fiber_g == null ? null : Number(c.fiber_g),
    grams: 100, quantity: c.serving_grams ? 100 / Number(c.serving_grams) : 100,
    serving_unit: typeof c.serving_label === "string" ? c.serving_label : "g",
    source: typeof c.source === "string" ? c.source : null, logged_via: "ai",
    // A food logged ahead carries its planned day as last_logged_at. Until that
    // day comes, date it by when it was written, so the card never says
    // "Same as you logged on" a day that has not happened.
    tier: String(c.tier), logged_at: Date.parse(String(c.last_logged_at)) > Date.now()
      ? (c.confirmed_at ? String(c.confirmed_at) : new Date().toISOString())
      : String(c.last_logged_at),
    persistent: true, confirmed_at: String(c.confirmed_at),
    // Absent before migration 20261031125900 (select "*"), so absent is null.
    // Read by buildMemory (the brand shown apart to Jev) and the warm reads
    // (foodWarmMemory.ts).
    brand: typeof c.brand === "string" && c.brand.trim() ? c.brand.trim().slice(0, 80) : null,
    origin: typeof c.origin === "string" ? c.origin : null,
    recipe: c.recipe ?? null,
    confirmed_aliases: Array.isArray(c.aliases) ? c.aliases.filter((a): a is string => typeof a === "string") : [],
  };
}

/**
 * This user's logged lines from the last MEMORY_DAYS days, for their food
 * memory, and their zone (the card note names the day they logged it). Through
 * the USER's client, never the service role: RLS is what makes the memory
 * theirs alone. Any failure is an empty memory, never a failed parse.
 */
async function fetchMemoryEntries(
  userClient: SupabaseClient,
): Promise<{ entries: MemoryEntry[]; timeZone: string | null }> {
  const sinceIso = new Date(Date.now() - MEMORY_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const entryCols = "food_name, food_id, kcal, protein_g, carb_g, fat_g, fiber_g, grams_logged, quantity, serving_unit, source, logged_via, tier";
  const readMeals = (cols: string) => userClient
    .from("meals")
    .select(`logged_at, meal_entries(${cols})`)
    .gte("logged_at", sinceIso)
    // A meal logged ahead for a later day is planned, not eaten. It joins
    // memory once its day arrives.
    .lte("logged_at", new Date().toISOString())
    .order("logged_at", { ascending: false })
    .limit(300);
  const [mealsRes, profileRes, cacheRes] = await Promise.all([
    readMeals(`${entryCols}, origin, recipe`).then((r) =>
      r.error && stepFourColumnMissing(r.error) ? readMeals(entryCols) : r
    ),
    userClient.from("user_profiles").select("timezone").maybeSingle(),
    // An unavailable cache is additive: retain the existing history read.
    userClient.from("user_food_cache").select("*").order("confirmed_at", { ascending: false }).limit(300),
  ]).catch(() => [{ data: null, error: true }, { data: null }, { data: null }] as const);
  const timeZone = typeof (profileRes as { data?: { timezone?: unknown } | null })?.data?.timezone === "string"
    ? (profileRes as { data: { timezone: string } }).data.timezone
    : null;
  const rows = (mealsRes as { data?: unknown; error?: unknown });
  const cached = Array.isArray(cacheRes.data) ? cacheRes.data.map((c) => cachedMemoryEntry(c as Record<string, unknown>)) : [];
  if (rows.error || !Array.isArray(rows.data)) return { entries: cached, timeZone };
  const num = (v: unknown) => (typeof v === "number" ? v : v == null ? NaN : Number(v));
  const entries: MemoryEntry[] = [...cached];
  for (const m of rows.data as Array<Record<string, unknown>>) {
    const at = typeof m.logged_at === "string" ? m.logged_at : null;
    if (!at || !Array.isArray(m.meal_entries)) continue;
    for (const e of m.meal_entries as Array<Record<string, unknown>>) {
      entries.push({
        food_name: typeof e.food_name === "string" ? e.food_name : "",
        food_id: typeof e.food_id === "string" ? e.food_id : null,
        kcal: num(e.kcal),
        protein_g: num(e.protein_g) || 0,
        carb_g: num(e.carb_g) || 0,
        fat_g: num(e.fat_g) || 0,
        fiber_g: e.fiber_g == null ? null : num(e.fiber_g),
        grams: e.grams_logged == null ? null : num(e.grams_logged),
        quantity: e.quantity == null ? null : num(e.quantity),
        serving_unit: typeof e.serving_unit === "string" ? e.serving_unit : null,
        source: typeof e.source === "string" ? e.source : null,
        logged_via: typeof e.logged_via === "string" ? e.logged_via : null,
        tier: typeof e.tier === "string" ? e.tier : null,
        origin: typeof e.origin === "string" ? e.origin : null,
        recipe: e.recipe ?? null,
        logged_at: at,
      });
    }
  }
  return { entries, timeZone };
}

async function mealsWithin(userClient: SupabaseClient, days: number): Promise<MealRow[]> {
  const sinceIso = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await userClient
    .from("meals")
    .select("logged_at, meal_entries(food_name, quantity, serving_unit)")
    .gte("logged_at", sinceIso)
    // Planned meals (a later day) are not staples yet.
    .lte("logged_at", new Date().toISOString())
    .order("logged_at", { ascending: false })
    .limit(200);
  if (error || !Array.isArray(data)) return [];
  return (data as Array<Record<string, unknown>>).map((m) => ({
    at: typeof m.logged_at === "string" ? Date.parse(m.logged_at) : NaN,
    entries: Array.isArray(m.meal_entries) ? m.meal_entries as Array<Record<string, unknown>> : [],
  }));
}

function staplesFrom(
  meals: MealRow[],
): { staples: RecentFoodContext[]; recencyFallback: RecentFoodContext[] } {
  const now = Date.now();

  interface Agg {
    name: string;
    times: number;
    score: number;
    amounts: number[];
    units: Map<string, number>;
    firstSeenRank: number;
  }
  const byName = new Map<string, Agg>();
  let rank = 0;

  for (const meal of meals) {
    const ageDays = Number.isFinite(meal.at) ? (now - meal.at) / 86_400_000 : 14;
    // ~7-day half-life.
    const weight = Math.pow(0.5, Math.max(0, ageDays) / 7);
    for (const e of meal.entries) {
      const name = typeof e.food_name === "string" ? e.food_name.trim() : "";
      if (!name) continue;
      const key = name.toLowerCase();
      const unit = typeof e.serving_unit === "string" && e.serving_unit ? e.serving_unit : "g";
      const qty = Number(e.quantity ?? 1) || 1;
      const agg = byName.get(key);
      if (agg) {
        agg.times += 1;
        agg.score += weight;
        agg.amounts.push(qty);
        agg.units.set(unit, (agg.units.get(unit) ?? 0) + 1);
      } else {
        byName.set(key, {
          name,
          times: 1,
          score: weight,
          amounts: [qty],
          units: new Map([[unit, 1]]),
          firstSeenRank: rank++,
        });
      }
    }
  }
  if (byName.size === 0) return { staples: [], recencyFallback: [] };

  const median = (xs: number[]): number => {
    const a = [...xs].sort((x, y) => x - y);
    const mid = a.length >> 1;
    const m = a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
    return Math.round(m * 100) / 100;
  };
  const commonestUnit = (u: Map<string, number>): string => {
    let best = "g", n = -1;
    for (const [unit, count] of u) if (count > n) [best, n] = [unit, count];
    return best;
  };

  const all = [...byName.values()];
  const shape = (a: Agg): RecentFoodContext => ({
    food_name: a.name,
    quantity: median(a.amounts),
    serving_unit: commonestUnit(a.units),
    ...(a.times >= 2 ? { times: a.times } : {}),
  });
  return {
    staples: all.filter((a) => a.times >= 2).sort((x, y) => y.score - x.score).map(shape),
    // Old recency order preserved (firstSeenRank follows the descending
    // logged_at scan) so a new user is no worse off than before.
    recencyFallback: [...all].sort((x, y) => x.firstSeenRank - y.firstSeenRank).map(shape),
  };
}

// Full agent-flow observability for parse_meal: one parse_traces row per request
// (logged or not), capturing the input, the tool-call trail, and the resolved
// items. Fire-and-forget; never let a trace failure break the parse response.
/**
 * @param lateSteps Steps that are not ready when the row is built. The food
 *   intent router resolves on its own clock beside the parse, and awaiting it at
 *   the call site would hold the SSE stream open for as long as it took, which
 *   is precisely the latency this design exists to avoid. Awaited HERE instead,
 *   inside work that is already kept alive past the response, so a slow or
 *   hanging router costs the trace its timeliness and the user nothing.
 */
function recordParseTrace(
  admin: SupabaseClient,
  row: Record<string, unknown>,
  lateSteps?: Promise<ParseStep[]>,
): void {
  const p = (async () => {
    try {
      if (lateSteps) {
        const extra = await lateSteps.catch(() => [] as ParseStep[]);
        if (extra.length) {
          const existing = Array.isArray(row.steps) ? row.steps as ParseStep[] : [];
          row = { ...row, steps: [...existing, ...extra] };
        }
      }
      const { error } = await admin.from("parse_traces").insert(row);
      // Deploy-order resilience: request_id and served_action arrive with the
      // food_bar_traces migration. Before it, keep the row without them.
      if (error && /column .* does not exist|could not find the '.*' column/i.test(error.message ?? "")) {
        const { request_id: _r, served_action: _s, served_text: _t, ...legacy } = row;
        const retry = await admin.from("parse_traces").insert(legacy);
        if (retry.error) console.log("[parse_meal] parse_trace insert failed:", retry.error.message);
      } else if (error) {
        console.log("[parse_meal] parse_trace insert failed:", error.message);
      }
    } catch (e) {
      console.log("[parse_meal] parse_trace insert failed:", String(e));
    }
  })();
  // Keep the insert alive past the response so a fast return can't drop the trace.
  keepAlive(p);
}

/** Keep a promise alive past the response. The edge runtime tears an isolate
 *  down once its response is done (or its stream cancelled) unless the work is
 *  registered with waitUntil; this is that registration. Used for the trace
 *  insert and, in "Just log it" mode, for the parse + diary write that must
 *  finish after the user has closed the app. */
function keepAlive(p: Promise<unknown>): void {
  const er = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
  if (er?.waitUntil) er.waitUntil(p); else void p;
}

/** FOOD_WARM_MEMORY: requests (by their user client) whose parses and warm
 *  reads share ONE food memory load. Only requests that can reach the
 *  later-mode agent are added; every other request reads as before. */
const sharedMemoryClients = new WeakSet<SupabaseClient>();
const memoryReads = new WeakMap<SupabaseClient, Promise<{ entries: MemoryEntry[]; timeZone: string | null }>>();
function sharedMemoryEntries(userClient: SupabaseClient): Promise<{ entries: MemoryEntry[]; timeZone: string | null }> {
  let p = memoryReads.get(userClient);
  if (!p) {
    p = fetchMemoryEntries(userClient);
    memoryReads.set(userClient, p);
  }
  return p;
}

/** The dependency bundle parseMeal.ts runs against. */
function makeParseDeps(
  userClient: SupabaseClient,
  admin: SupabaseClient,
  userId: string,
  /** Pro and trialing only. A web lookup is Anthropic's or Exa's fee, the
   *  same reason Precise is Pro-only; absent means no web. */
  opts: { brandWeb?: boolean; fbTrace?: FoodBarTraceCollector; language?: string | null } = {},
): ParseMealDeps {
  // One read per request (readTimezone). A Precise request with region rules
  // on starts it early, through the food agent's `region`; Quick never reads it.
  const zone = () => readTimezone(userClient);
  const fb = opts.fbTrace;
  const aliases = preciseAliasStore(admin, userId);
  return {
    anthropicApiKey: ANTHROPIC_API_KEY!,
    language: opts.language ?? null,
    model: PARSE_MEAL_MODEL,
    maxTokens: PARSE_MEAL_MAX_TOKENS,
    timeoutMs: ANTHROPIC_TIMEOUT_MS,
    webSearchEnabled: PARSE_WEB_SEARCH_ENABLED,
    searchFoods: (q) => searchCatalogWithServings(userClient, admin, userId, q),
    backfillOffFood: (p) => backfillOffFoodRow(admin, p),
    // Only present when configured, so an unconfigured deploy simply never
    // calls FatSecret and the meal resolves from catalog + OFF as before.
    searchFatSecret: FATSECRET_KEY && FATSECRET_SECRET
      ? (q: string) =>
        searchFatSecret(
          q,
          {
            consumerKey: FATSECRET_KEY,
            consumerSecret: FATSECRET_SECRET,
            region: FATSECRET_REGION,
            language: FATSECRET_LANGUAGE,
          },
          fetch,
          (m) => console.log(m),
        )
      : undefined,
    // Service role, not userClient: 0109 revokes precise_cache from anon and
    // authenticated and grants precise_cache_get to service_role alone, so a
    // user-scoped call returns nothing rather than erroring - a silent miss on
    // every lookup. Same reasoning as backfillOffFood above.
    preciseCacheGet: PARSE_PRECISE_CACHE
      ? async (key: string) => {
        const { data, error } = await admin
          .rpc("precise_cache_get", { p_key: key })
          .maybeSingle();
        if (error) {
          console.log(`[parse_meal] precise_cache_get failed: ${error.message}`);
          return null;
        }
        if (data) return data as PreciseCacheRow;
        // Not a row's own key: maybe a phrase of THIS user's that already led
        // to a row. Other users' phrases are never an exact hit (preciseAlias.ts).
        // A row's own key is also an alias with no owner, which the alias path
        // can never hit; that is fine, because precise_cache_get above already
        // answered it.
        return await aliases.lookup(key);
      }
      : undefined,
    // Service role again, and upsert on cache_key so a re-verification refreshes
    // the row rather than colliding. last_verified_at is set explicitly on every
    // write: leaving it to the column default would only stamp inserts, so a
    // re-verified row would keep its original date and age out on schedule
    // despite having just been confirmed.
    preciseCachePut: PARSE_PRECISE_CACHE
      ? async (row) => {
        const { data, error } = await admin
          .from("precise_cache")
          .upsert({ ...row, last_verified_at: new Date().toISOString() }, { onConflict: "cache_key" })
          .select("id, embedding")
          .maybeSingle();
        if (error) {
          console.log(`[parse_meal] precise_cache upsert failed: ${error.message}`);
          return null;
        }
        // The meaning-search embedding (0141). Awaited so the isolate does not
        // drop it, but never allowed to fail the write that already landed.
        // A re-verified row keeps its embedding (the upsert does not touch that
        // column), so only a row without one is embedded.
        const written = data as { id?: string; embedding?: unknown } | null;
        const id = written?.embedding ? undefined : written?.id;
        if (id) {
          const vec = await embedCacheDocument(row.display_name, admin);
          if (vec) {
            const up = await admin.from("precise_cache").update({ embedding: JSON.stringify(vec) }).eq("id", id);
            if (up.error) console.log(`[parse_meal] precise_cache embedding update failed: ${up.error.message}`);
          }
        }
        // The row's id, so the user's words can be stored as its alias.
        return written?.id ?? null;
      }
      : undefined,
    // Wrapped, not passed bare, so it keeps working if put ever uses `this`.
    preciseAliasPut: (aliasKey, rowId, confidence, source) => aliases.put(aliasKey, rowId, confidence, source),
    webLookup: PRECISE_WEB_PROVIDER,
    searchRewrite: SEARCH_REWRITE,
    exa: EXA_API_KEY ? { apiKey: EXA_API_KEY, timeoutMs: 20_000, log: (m) => console.log(m) } : undefined,
    // Time is not Precise's constraint, so Jev's row checks get a longer leash
    // than the food-intent race does.
    jev: JEV_API_KEY
      ? {
        apiKey: JEV_API_KEY, timeoutMs: Math.max(JEV_TIMEOUT_MS, 5000), log: (m) => console.log(m),
        onUsage: jevUsageLogger(admin, "parse_meal", "parse", userId, fb),
        onFailure: jevFailureLogger(fb, "parse"),
      }
      : undefined,
    // The food box trace: every step stamped with its time, every model call
    // recorded with its stage and whether it saw the turns and the card.
    ...(fb
      ? {
        stepClock: fb.t0,
        onModelCall: (c: ParseModelCall) => fb.call({ ...c, provider: "anthropic" }),
      }
      : {}),
    searchCountry: PRECISE_SEARCH_COUNTRY,
    // This user's own log, last 10 days, through THEIR client: RLS keeps it
    // theirs. Started now so it is ready by the time extract finishes.
    userMemory: USER_FOOD_MEMORY && JEV_API_KEY
      ? {
        // FOOD_WARM_MEMORY: one load per request, shared with the agent's warm
        // reads. Otherwise a read per parse, as before.
        load: () => (sharedMemoryClients.has(userClient) ? sharedMemoryEntries(userClient) : fetchMemoryEntries(userClient)),
        originTrust: FOOD_ORIGIN_TRUST,
        // Exact aliases are queried separately so a long-lived user's alias
        // cannot disappear behind the recent-cache or top-N memory limits.
        lookupAliases: async (keys: string[]) => {
          if (!keys.length) return [];
          const { data } = await userClient.from("user_food_cache").select("*").overlaps("aliases", keys);
          return (data ?? []).map((c) => ({ ...cachedMemoryEntry(c as Record<string, unknown>), alias_lookup: true }));
        },
      }
      : undefined,
    thoroughMatch: THOROUGH_MATCH_MODE !== "off" && JEV_API_KEY
      ? {
        mode: THOROUGH_MATCH_MODE,
        brandWeb: opts.brandWeb === true,
        sourcesOf: async (ids: string[]) => {
          if (ids.length === 0) return new Map<string, string>();
          const { data, error } = await admin.from("foods").select("id, source").in("id", ids);
          if (error) throw new Error(error.message);
          return new Map(((data ?? []) as Array<{ id: string; source: string }>).map((r) => [r.id, r.source]));
        },
      }
      : undefined,
    preciseMatch: PRECISE_MATCH_MODE !== "off" && JEV_API_KEY
      ? {
        mode: PRECISE_MATCH_MODE,
        findCandidates: (item: MatchItem) => findMatchCandidates(userClient, admin, userId, item),
      }
      : undefined,
    // One profile read per request, only when a web search actually needs it.
    resolveSearchCountry: () => zone().then((tz) => countryForTimezone(tz, PRECISE_SEARCH_COUNTRY)),
    // Precise reads it (parseMeal.ts); no fallback, so no zone is no region.
    ...(FOOD_REGION_RULES === "on" ? { foodRegion: () => zone().then(foodRegionForTimezone) } : {}),
    skipDecideMode: PARSE_SKIP_DECIDE,
    rerankCandidates: PARSE_RERANK_ENABLED && VOYAGE_API_KEY
      ? (q: string, docs: string[]) =>
        voyageRerank(VOYAGE_API_KEY, q, docs, fetch, (m) => console.log(m))
      : undefined,
    getFoodPer100: async (foodId) => {
      const { data } = await userClient
        .from("foods")
        .select("name, base_unit, kcal, protein_g, carb_g, fat_g, fiber_g")
        .eq("id", foodId)
        .maybeSingle();
      if (!data) return null;
      const row = data as Record<string, unknown>;
      return {
        name: String(row.name ?? ""),
        base_unit: String(row.base_unit ?? "g"),
        kcal: Number(row.kcal ?? 0),
        protein_g: Number(row.protein_g ?? 0),
        carb_g: Number(row.carb_g ?? 0),
        fat_g: Number(row.fat_g ?? 0),
        fiber_g: row.fiber_g === null || row.fiber_g === undefined ? null : Number(row.fiber_g),
      };
    },
    getFoodServings: async (foodId) => {
      const { data } = await userClient
        .from("food_servings")
        .select("label, grams, is_default")
        .eq("food_id", foodId)
        .order("seq", { ascending: true });
      return ((data ?? []) as Array<Record<string, unknown>>).map((s) => ({
        label: String(s.label),
        grams: Number(s.grams),
        is_default: !!s.is_default,
      }));
    },
    log: (msg) => console.log(msg),
  };
}

/** The user-scoped client as the auto-log store. RLS holds throughout: meals
 *  default user_id from the JWT's sub and entries are scoped through their
 *  parent meal, exactly as the client's own writes are. Never the admin client
 *  for the diary: a bug here must not be able to write into someone else's
 *  diary. The one admin write is brandSavedFoods, on this user's saved foods
 *  only (users may not write user_food_cache themselves). */
function supabaseAutoLogStore(userClient: SupabaseClient, admin: SupabaseClient, userId: string): AutoLogStore {
  const rows = (data: unknown) => (data ?? []) as Array<Record<string, unknown>>;
  return {
    async entriesByClientId(clientId) {
      const { data, error } = await userClient
        .from("meal_entries").select("id, meal_id").eq("client_id", clientId);
      if (error) throw new Error(`entries lookup: ${error.message}`);
      return rows(data).map((r) => ({ id: String(r.id), meal_id: String(r.meal_id) }));
    },
    async mealsById(ids) {
      if (ids.length === 0) return [];
      const { data, error } = await userClient
        .from("meals").select("id, meal_type, client_id").in("id", ids);
      if (error) throw new Error(`meals lookup: ${error.message}`);
      return rows(data).map((r) => ({
        id: String(r.id),
        meal_type: r.meal_type as MealType,
        client_id: r.client_id === null || r.client_id === undefined ? null : String(r.client_id),
      }));
    },
    async findMeal(mealType, startIso, endIso) {
      const { data, error } = await userClient
        .from("meals").select("id").eq("meal_type", mealType)
        .gte("logged_at", startIso).lte("logged_at", endIso)
        .order("logged_at", { ascending: true }).limit(1);
      if (error) throw new Error(`meal lookup: ${error.message}`);
      const row = rows(data)[0];
      return row ? String(row.id) : null;
    },
    async createMeal(row) {
      const { data, error } = await userClient.from("meals").insert(row).select("id").single();
      if (error) {
        // 23505 = unique_violation, here on uq_meals_client_id: a concurrent
        // attempt of this same send created the row first.
        if (error.code === "23505") return { conflict: true };
        return { error: error.message };
      }
      return { id: String((data as Record<string, unknown>).id) };
    },
    async mealByClientId(clientId) {
      const { data } = await userClient
        .from("meals").select("id").eq("client_id", clientId).maybeSingle();
      return data ? String((data as Record<string, unknown>).id) : null;
    },
    async countEntries(mealId) {
      const { count } = await userClient
        .from("meal_entries").select("id", { count: "exact", head: true }).eq("meal_id", mealId);
      return count ?? 0;
    },
    async insertEntries(entryRows) {
      const { data, error } = await userClient.from("meal_entries").insert(entryRows).select("id, position");
      if (error) {
        // 23505 here is 0115's uq_meal_entries_client_id_slot: a concurrent
        // attempt of this same send already wrote these lines. Same meaning as
        // the createMeal collision above, and writeAutoLog answers it the same
        // way - replay theirs rather than append a second copy.
        if (error.code === "23505") return { conflict: true };
        return { error: error.message, code: error.code };
      }
      const got = rows(data).map((r) => ({ id: String(r.id), position: r.position == null ? NaN : Number(r.position) }));
      // No trusted order: the ids as returned, and a count that cannot match
      // the lines, so writeAutoLog stamps no brand.
      const ordered = idsInRowOrder(got);
      return { ids: ordered ?? got.map((r) => r.id), ...(ordered ? {} : { unordered: true }) };
    },
    async deleteEntries(ids) {
      await userClient.from("meal_entries").delete().in("id", ids);
    },
    async deleteMealIfEmpty(mealId) {
      const { count } = await userClient
        .from("meal_entries").select("id", { count: "exact", head: true }).eq("meal_id", mealId);
      if ((count ?? 0) === 0) await userClient.from("meals").delete().eq("id", mealId);
    },
    // Admin, because users may only read and delete their saved foods. Scoped
    // to this user and to the saved food each new entry just made.
    // One update per line: each line has its own brand, and a meal has few.
    async brandSavedFoods(pairs) {
      await Promise.all(pairs.map(async ({ entry_id, brand }) => {
        const { data, error } = await admin.from("user_food_cache").update({ brand })
          .eq("user_id", userId).eq("last_entry_id", entry_id).select("id");
        if (error) throw new Error(`brand stamp: ${error.message}`);
        // The trigger saves no food for a line it skips (no weight, say).
        if (!data?.length) console.log(`[parse_meal] auto-log brand stamp: no saved food for entry ${entry_id}`);
      }));
    },
  };
}

/** The stream gate, as the trace records it: the same rule as wantsStream
 *  in handleParseMealRequest (stream asked for, Fast asked for, Fast on). One
 *  place, so a refused row and a served row read `streamed` the same way. */
function wouldStream(body: Record<string, unknown>): boolean {
  // A photo is never streamed: its rows are known only after the read.
  if (Array.isArray(body.images) && body.images.length > 0) return false;
  return body.stream === true && (body.speed === "fast" || body.speed === "auto") && PARSE_FAST_MODE !== "off";
}

/** How long the food box trace waits for a router that has not answered yet.
 *  Above Jev's own cap (10 s) plus the model rung, so only a hung router hits it. */
const FOOD_BAR_ROUTER_WAIT_MS = 20_000;

async function handleParseMealRequest(args: {
  admin: SupabaseClient;
  userClient: SupabaseClient;
  trace: CoachTrace;
  userId: string;
  startedAtMs: number;
  body: Record<string, unknown>;
  respond: (body: unknown, status: number) => Promise<Response>;
}): Promise<Response> {
  const { admin, userClient, trace, userId, startedAtMs, body } = args;
  PARSE_ISOLATE_REQUESTS++;

  // ONE food_bar_traces row per food box message, joinable by request_id to
  // parse_traces, coach_traces and token_usage_log. Collected as the request
  // runs and inserted once, after the answer is on its way.
  const requestId = crypto.randomUUID();
  const fbTrace = createFoodBarTrace(requestId, startedAtMs);
  trace.request_id = requestId;
  let fbWritten = false;
  // Filled in once the request is read; a request turned away before that
  // (empty text, no access, a cap, a cooldown) is traced from the raw body.
  let fbRequest: FoodBarRequestView | null = null;
  let fbCard = { lines: 0, may_be_cut: false, open: false };
  let fbIntent: { p: Promise<FoodIntentDecision | null>; ms: () => number | null } | null = null;
  const writeFoodBar = (o: {
    served: ServedView;
    status: "ok" | "error" | "refused";
    error?: string | null;
    outcome?: FoodBarOutcome | null;
    firstParse?: ParseMealResult | null;
    result?: ParseMealResult | null;
    extraSteps?: ParseStep[];
  }) => {
    if (fbWritten) return;
    fbWritten = true;
    const p = (async () => {
      try {
        // The router has nearly always answered by now (the outcome waited on
        // it). In shadow mode it may not have: wait a bounded time, then write
        // the row without it rather than hold the row, and this task, open.
        let routerLate = false;
        let waitTimer: ReturnType<typeof setTimeout> | undefined;
        const d = fbIntent
          ? await Promise.race([
            fbIntent.p.catch(() => null),
            new Promise<null>((r) => { waitTimer = setTimeout(() => { routerLate = true; r(null); }, FOOD_BAR_ROUTER_WAIT_MS); }),
          ])
          : null;
        clearTimeout(waitTimer);
        const outcome = o.outcome ?? null;
        const req = fbRequest ?? readRequestView(body, { recentTurns: [], pendingMeal: body.pending_meal ?? null }, {
          text: typeof body.text === "string" ? body.text : "", mealHint: null, localDate: null, localHour: null,
          streamed: wouldStream(body), autoLog: body.auto_log === true, clientId: typeof body.client_id === "string" ? body.client_id : null,
          canCreate: clientSupportsFoodCreate(body),
        });
        const answeredBy = answeredByLabel(outcome);
        const row = buildFoodBarTraceRow({
          requestId,
          userId,
          request: req,
          router: routerView(d, fbIntent?.ms() ?? null, routerLate ? "router_still_running" : "router_did_not_run"),
          card: fbCard,
          planned: outcome?.planned ?? null,
          action: outcome?.action ?? null,
          fallback: outcome
            ? fallbackReason({
              planned: outcome.planned, action: outcome.action, followupError: outcome.followup?.error ?? null,
              agentKind: outcome.agent?.kind ?? null, agentReason: outcome.agent?.reason ?? null, agentRan: !!outcome.agent,
            })
            : null,
          answeredBy,
          tierUsed: (o.result ?? o.firstParse)?.tier ?? null,
          served: o.served,
          steps: [
            ...fbTrace.steps,
            // The first parse ran beside the router whatever was served; its
            // steps are the search, lookups and decide behind a served meal.
            ...fromParseSteps("parse", o.firstParse?.steps),
            ...fromParseSteps("edge", o.extraSteps),
          ],
          calls: fbTrace.calls,
          latencyMs: Date.now() - startedAtMs,
          status: o.status,
          error: o.error ?? null,
        });
        const { error } = await admin.from("food_bar_traces").insert(row);
        if (error) console.log(`[parse_meal] food_bar_trace insert failed: ${(error.message ?? "").slice(0, 200)}`);
      } catch (e) {
        console.log(`[parse_meal] food_bar_trace threw: ${String(e).slice(0, 200)}`);
      }
    })();
    keepAlive(p);
  };
  // Every early return goes through here, so a refused message is traced too.
  const respond = (b: unknown, status: number): Promise<Response> => {
    if (!fbWritten) {
      const bb = (b ?? {}) as ServedBody;
      writeFoodBar({
        served: servedView(bb, status, null),
        status: isRefusal(status) ? "refused" : status >= 400 ? "error" : "ok",
        error: status >= 400 ? (trace.error_message ?? bb.error ?? null) : null,
      });
    }
    return args.respond(b, status);
  };

  // `let`: a photo request's text becomes the words its photo read makes
  // (below, after the slot), and everything from there on reads those.
  let text = typeof body.text === "string" ? body.text.trim() : "";
  // Photos (FOOD_PHOTO). Checked before any slot is spent: no images is
  // today's request; a refused photo costs the user nothing.
  const photoGate = readPhotoRequest(body, { mode: FOOD_PHOTO });
  const photoStop = photoRefusal(photoGate, {
    cardLines: Array.isArray(body.previous_items) ? body.previous_items.length : 0,
  });
  if (photoStop) {
    trace.status = photoStop.status >= 400 ? "bad_request" : "success";
    trace.error_message = photoStop.status >= 400 ? `parse_photo_refused:${String(photoStop.body.error)}` : "parse_photo_unavailable";
    return respond(photoStop.body, photoStop.status);
  }
  const photoReq = photoGate.kind === "photo" ? photoGate : null;
  if (!text && !photoReq) {
    trace.status = "bad_request";
    trace.error_message = "parse_meal requires non-empty text";
    return respond({ error: trace.error_message }, 400);
  }
  trace.model = PARSE_MEAL_MODEL;
  // A photo's preview says so; the image itself is never on a trace.
  setTraceUserMessage(trace, photoReq ? `[photo x${photoReq.images.length}] ${text}`.trim() : text);
  FULL_USER_TEXT.set(trace, text);
  trace.message_count = 1;

  // Tier check (paywall v3): parse runs for every signed-in user, but free
  // users get FREE_PARSE_LIMIT/day while paid has no daily cap. Free cap hits are
  // a 402 upgrade prompt, not a 429 retry. Fail-closed on RPC error, same as
  // the chat gate.
  let parseFreeTier = false;
  let parseAiBlocked = false;
  try {
    const { data: accessData, error: accessErr } = await userClient.rpc(
      "get_coach_access_status",
    );
    if (accessErr) {
      trace.status = "internal_error";
      trace.error_message = `parse_access_status_failed: ${accessErr.message}`;
      return respond({ error: "Access check failed" }, 500);
    }
    const state = (accessData as { state?: string } | null)?.state ?? "unauthenticated";
    if (state !== "paid" && state !== "trialing" && state !== "free") {
      trace.status = "unauthorized";
      trace.error_message = `parse_no_access:${state}`;
      return respond({ error: "drona_access_required", state }, 402);
    }
    parseFreeTier = state === "free";
    parseAiBlocked = aiBlocked(accessData);
    // Connect logs food with AI since 2026-12-13: its state is 'free', so it
    // gets the free meter (AI_LIMITS.freeFood a day) and Quick only. Precise is
    // refused below, like for any account that is not Pro. `ai_blocked` still
    // means no Drona: chat, plans, voice and the form check refuse it.
  } catch (e) {
    trace.status = "internal_error";
    trace.error_message = `parse_access_status_threw: ${String(e).slice(0, 200)}`;
    return respond({ error: "Access check failed" }, 500);
  }
  // BEFORE the slot is reserved, not after. try_reserve_parse_meal_slot below
  // inserts a row, and a 402 returned past it charged a free user one of their
  // three daily parses for a request that never ran - a double penalty, and
  // worst for exactly the person this gate is for: a lapsed subscriber whose
  // cached access still says Pro, so the app sends 'super' believing it is
  // allowed. parseFreeTier is already known here, so nothing else has to move.
  if (body.speed === "super" && parseFreeTier) {
    trace.status = "unauthorized";
    trace.error_message = "parse_super_pro_required";
    return respond(
      { error: "pro_required", state: "free", feature: "parse_precise" },
      402,
    );
  }

  // Own bucket, separate from chat. Free: FREE_PARSE_LIMIT per rolling 24h
  // through the atomic try_reserve_parse_meal_slot RPC (migration 0089), so a
  // concurrent burst can't bypass the cap of 3. Paid/trialing: no daily stop,
  // only the cooldown (_shared/aiCooldown.ts).
  //
  // A fix to a card that is still open goes to its own bucket first
  // (freeCorrections.ts), so it works with the food logs used up. Whether it
  // really was a fix is settled after the answer (settleCorrection below).
  let correctionSlot: FreeCorrection | null = null;
  if (parseFreeTier) {
    const c = await reserveFreeCorrection((fn, a) => admin.rpc(fn, a), userId, body);
    correctionSlot = c.slot;
    if (c.reason !== "no_card") {
      fbTrace.step({ src: "edge", tool: "free_correction", result: { reserved: !!c.slot, reason: c.reason } });
    }
  }
  /** Null: serve the answer. Else it added food and no log was left for it. */
  const settleCorrection = async (outcome: FoodBarOutcome, result: ParseMealResult) => {
    const blocked = await settleFreeCorrection((fn, a) => admin.rpc(fn, a), userId, correctionSlot, outcome.action, result.parsed);
    if (blocked) fbTrace.step({ src: "edge", tool: "free_correction", result: { served: false, reason: "new_food_no_log_left" } });
    return blocked;
  };
  if (correctionSlot) {
    // Reserved above: no food log is used.
  } else if (parseFreeTier) {
    const { data: parseSlotData, error: parseSlotErr } = await userClient
      .rpc("try_reserve_parse_meal_slot", { p_cap: FREE_PARSE_LIMIT });
    if (parseSlotErr) {
      trace.status = "internal_error";
      trace.error_message = `parse_rate_limit_check_failed: ${parseSlotErr.message}`;
      return respond({ error: "Rate limit check failed" }, 500);
    }
    const parseSlotRow = Array.isArray(parseSlotData) ? parseSlotData[0] : parseSlotData;
    if (!parseSlotRow?.inserted) {
      const count = Number(parseSlotRow?.current_count ?? 0);
      trace.status = "unauthorized";
      trace.error_message = `parse_free_cap_hit: count=${count} cap=${FREE_PARSE_LIMIT}`;
      return respond(freeFoodCapBody(count), 402);
    }
  } else {
    const slot = await reserveProSlot((fn, args) => userClient.rpc(fn, args), "food");
    if (slot.kind === "error") {
      trace.status = "internal_error";
      trace.error_message = `parse_rate_limit_check_failed: ${slot.message}`;
      return respond({ error: "Rate limit check failed" }, 500);
    }
    if (slot.kind === "cooldown") {
      trace.status = "rate_limited";
      trace.error_message = `parse cooldown:${slot.reason} count=${slot.count} wait=${slot.retryAfterSeconds}s`;
      return respond(cooldownBody("food", slot), 429);
    }
    if (slot.kind === "legacy_cap") {
      trace.status = "rate_limited";
      trace.error_message = `parse count=${slot.count} cap=${slot.cap}`;
      const retryAfter = await legacyRetryAfterSeconds(admin, "parse_meal_rate_limit", userId);
      return respond({ error: "Rate limit exceeded", retry_after_seconds: retryAfter }, 429);
    }
  }

  // The photo read: ONE vision call, after the slot (it is a parse like any
  // other, under the same caps and cooldown). Its words replace the note as
  // this message's text; the note went into the read as ground truth.
  let photoMark: { read: PhotoRead; assumed: AssumedFat[]; ask: HiddenName[]; forParse: PhotoText["forParse"] } | null = null;
  if (photoReq) {
    const photoReading = readMealPhoto(
      // One 30 s deadline for everything: Gemini's share, then the fallback's
      // tries (FOOD_PHOTO_TIMEOUT_MS each, capped).
      {
        anthropicApiKey: ANTHROPIC_API_KEY!, geminiApiKey: GEMINI_API_KEY,
        model: FOOD_PHOTO_MODEL, timeoutMs: FOOD_PHOTO_TIMEOUT_MS, budgetMs: 30_000,
        // One shared count of Gemini's limits: near one, Haiku reads at once.
        geminiGate: dbGeminiGate((fn, args) => admin.rpc(fn, args), GEMINI_LIMITS),
      },
      photoReq.images,
      photoReq.note,
    );
    // Kept in the background while the model reads: the card never waits for it.
    if (keepsPhotosFor(FOOD_PHOTO_KEEP, userId, body.supports)) {
      keepAlive(keepFoodPhotos(admin.storage.from(FOOD_PHOTO_BUCKET), userId, requestId, photoReq.images));
    }
    const photoRes = await photoReading;
    // A Gemini try that failed before the fallback answered is billed too, and
    // so is a second look at a label whose read was not used.
    // One skipped for its limits was never sent, so there is nothing to bill.
    if (photoRes.fallback && !photoRes.fallback.skipped) {
      void logTokenUsage(admin, {
        pipeline: "parse_meal_photo",
        provider: photoRes.fallback.from.startsWith("gemini") ? "google" : "anthropic",
        model: photoRes.fallback.from,
        input_tokens: photoRes.fallback.usage.input_tokens,
        output_tokens: photoRes.fallback.usage.output_tokens,
        status: "error",
        error_message: photoRes.fallback.error,
        metadata: { user_id: userId, request_id: requestId, fell_back_to: photoRes.model },
      });
    }
    fbTrace.step({ src: "edge", tool: "food_photo", result: photoTraceView(photoReq.images, photoRes) });
    void logTokenUsage(admin, {
      pipeline: "parse_meal_photo",
      provider: photoRes.model.startsWith("gemini") ? "google" : "anthropic",
      // The model that answered: the fallback's when Gemini failed.
      model: photoRes.model,
      input_tokens: photoRes.usage.input_tokens,
      output_tokens: photoRes.usage.output_tokens,
      latency_ms: photoRes.ms,
      status: photoRes.ok ? "success" : "error",
      ...(photoRes.ok ? {} : { error_message: photoRes.error }),
      metadata: {
        user_id: userId,
        request_id: requestId,
        images: photoReq.images.length,
        image_bytes: photoReq.images.map((i) => i.bytes),
        has_note: photoReq.note.length > 0,
        tries: photoRes.tries,
        ...(photoRes.fallback ? { fallback_from: photoRes.fallback.from } : {}),
        ...(photoRes.fallback?.skipped ? { gemini_skipped: photoRes.fallback.skipped } : {}),
        kind: photoRes.ok ? photoRes.read.kind : null,
        items: photoRes.ok ? photoRes.read.items.length : null,
      },
    });
    if (!photoRes.ok) {
      trace.status = "anthropic_error";
      trace.error_message = photoRes.error;
      return respond({ error: "photo_read_failed", message: "I could not read that photo. Try again, or type what you ate." }, 502);
    }
    const said = photoDecline(photoRes.read, photoReq.note);
    const made = said ? null : photoToText(photoRes.read, photoReq.note);
    if (said || !made?.text) {
      trace.status = "success";
      setTraceResponse(trace, said ?? "photo_no_text");
      return respond({ parsed: null, declined: { message: said ?? photoDecline({ ...photoRes.read, items: [] })! }, proposal: null }, 200);
    }
    text = made.text.slice(0, USER_TEXT_MAX_CHARS);
    FULL_USER_TEXT.set(trace, text);
    photoMark = { read: photoRes.read, assumed: made.assumed, ask: made.ask, forParse: made.forParse };
  }

  // Context: recents + targets + today's totals, all non-fatal on failure.
  const rawHour = body.local_hour;
  const localHour = typeof rawHour === "number" && Number.isFinite(rawHour) ? rawHour : null;
  const rawDate = body.local_date;
  const localDate = typeof rawDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : null;
  const rawHint = body.meal_hint;
  const mealHint: MealType | null =
    rawHint === "breakfast" || rawHint === "lunch" || rawHint === "dinner" || rawHint === "snack"
      ? rawHint
      : null;

  // A meal still under review on the client. Present only for a follow-up
  // ("make it a small one"), which the extract stage classifies as a
  // correction of these lines rather than a new meal.
  // Same cap as the user's own text: this is the message that produced the
  // meal on screen, and it goes to the model as `previous_meal.text`. Holding
  // it to 500 while the new message gets 2000 would cut a full-day correction
  // off at the knees - the follow-up would be read against half a day.
  const previousText = typeof body.previous_text === "string"
    ? body.previous_text.trim().slice(0, USER_TEXT_MAX_CHARS)
    : null;
  // The card's whole history (every message that built or changed it). Newer
  // apps send it; older ones send only previous_text.
  const previousWords = typeof body.previous_words === "string" && body.previous_words.trim()
    ? keepEnds(body.previous_words)
    : null;
  const baseFoodContext = readFoodContext(body.recent_turns, body.pending_meal);
  const recentTurns = baseFoodContext.recentTurns;
  const fromApp = readPreviousItems(body.previous_items, body.previous_items_total);
  const previousItems: PreviousItem[] = fromApp.items;
  // The card on screen, as the router and the agent see it: the lines with
  // their numbers, so a message beside a card can be an edit, a question, a
  // save, or new food, and the agent can hand lines back exactly as they were.
  // The same list as previousItems, so the agent's remove_card_lines names
  // lines by the numbers the correction path rebuilds from (CARD_MAX_LINES).
  // Each line's origin as the app sent it, so the agent can tell a number the
  // user typed from a catalog row or a guess (foodAgent.ts cardLinesWithIds).
  // On the card only: previous_items (the parse's input) is unchanged.
  const cardOrigins = cardOriginsOf(body.previous_items);
  const card: CardLine[] = previousItems.map((p, i) => ({
    ...(cardOrigins[i] ?? {}),
    food_name: p.food_name, quantity: p.quantity, serving_label: p.serving_label, grams: p.grams,
    kcal: p.kcal ?? 0, protein_g: p.protein_g, carb_g: p.carb_g, fat_g: p.fat_g,
    food_id: p.food_id, source: p.source,
    fiber_g: p.fiber_g, assumption: p.assumption, confidence: p.confidence, meal_type: p.meal_type,
    ...(p.said_name ? { said_name: p.said_name } : {}),
    ...(p.source_site ? { source_site: p.source_site } : {}),
    ...(p.recipe ? { recipe: p.recipe } : {}),
  }));
  const foodContext: FoodConversationContext = { ...baseFoodContext, card: card.length ? card : null };
  // THE switch for the agent-beside-a-card path. A card that may be cut at the
  // cap (cardMayBeCut) does not count as open: the agent would hold only part
  // of it, and with its card tools withheld an edit could only land as a
  // duplicate log_food line. Such a card stays on the parse path, exactly as a
  // message with no card does. Every check below reads this one value.
  const cardOpen = card.length > 0 && !cardMayBeCut(card, fromApp.total);

  // "Just log it" (plan B). Honoured only with a uuid client_id (the
  // idempotency key), and never on a follow-up to a meal under review: a card
  // on screen means the user is in review mode for THAT meal whatever the
  // sticky toggle says, and auto-writing a correction would log lines the
  // review card was still holding back.
  const auto = readAutoLogRequest(body, localDate);
  // Never for a photo: its portions are a read the user should see first.
  const autoLogArmed = auto.autoLog && previousItems.length === 0 && !photoMark;
  fbRequest = readRequestView(body, { recentTurns, pendingMeal: baseFoodContext.pendingMeal }, {
    text, mealHint, localDate, localHour, streamed: wouldStream(body),
    autoLog: auto.autoLog, clientId: auto.clientId, canCreate: clientSupportsFoodCreate(body),
  });
  fbCard = { lines: card.length, may_be_cut: cardMayBeCut(card, fromApp.total), open: cardOpen };
  // One saved-meal read per request, shared by the router, the parse and the agent.
  let savedMealsShared: Promise<SavedMealForParse[]> | null = null;
  const savedMealsPFor = () => (savedMealsShared ??= fetchSavedMealsForParse(userClient));
  /** The router, started with the trace's hooks, and timed for the trace. */
  const startTracedIntent = (signal?: AbortSignal, askPlain = false) => {
    const i0 = Date.now();
    let ms: number | null = null;
    const p = startFoodIntent(
      savedMealsPFor(), text, foodContext, signal,
      jevUsageLogger(admin, "parse_meal", "food_intent", userId, fbTrace, { turns: recentTurns.length > 0, card: card.length > 0 }),
      fbTrace,
      jevFailureLogger(fbTrace, "food_intent", { turns: recentTurns.length > 0, card: card.length > 0 }),
      askPlain,
    );
    void p.then(() => { ms = Date.now() - i0; }, () => {});
    fbIntent = { p, ms: () => ms };
    return p;
  };

  // The food box thread (FOOD_THREADS). The app names it; the server keeps the
  // durable copy. Read up front only when on: it starts at once, beside the
  // router. The agent start (foodBar.ts) and, with no card on screen, the
  // outcome (earlierCardsFor) wait for it, at most 800 ms, so a slow
  // database can add up to that much. A new thread is one query (load stops
  // when the thread row is missing).
  const threadReq = FOOD_THREADS !== "off" ? readThreadRequest(body.thread) : null;
  const threadStore = threadReq ? supabaseThreadStore(admin) : null;
  // At most 800 ms: a slow read must never hold up the answer. Past it the
  // message is served as if the thread had no earlier cards.
  let threadTimer: ReturnType<typeof setTimeout> | undefined;
  // FOOD_WARM_MEMORY=on: the thread is loaded ONCE for the request, and the
  // agent's index (threadForAgent) and the warm reads share that load.
  // Only a request that can reach the later-mode agent (Precise, not a Quick
  // stream, a model key, FOOD_AGENT_LATER or FOOD_FIRST_GATE on) does any warm
  // work; every other request reads the thread exactly as before.
  const mayReachLaterAgent = FOOD_WARM_MEMORY === "on" && !!ANTHROPIC_API_KEY && !wouldStream(body) &&
    (FOOD_AGENT_LATER !== "off" || FOOD_FIRST_GATE !== "off") &&
    isPreciseRequest(body, { superOn: PARSE_SUPER_MODE !== "off", freeTier: parseFreeTier });
  const warmThreadsOn = mayReachLaterAgent && FOOD_THREADS === "on" && !!threadReq && !!threadStore;
  if (mayReachLaterAgent && USER_FOOD_MEMORY) sharedMemoryClients.add(userClient);
  const memoryEntriesOnce = () => sharedMemoryEntries(userClient);
  // With the newest turn and turn 1's text (load `turns`), so the warm reads
  // need no read of their own for them.
  const sharedThreadLoad = warmThreadsOn
    ? threadStore!.load(userId, threadReq!.id, { turns: true }).catch(() => null).then((t) => {
      // A failed turn-1 read, said apart from a thread with no first message.
      if (t?.first_text_error) fbTrace.step({ src: "router", tool: "food_threads_first", result: { ran: false, error: t.first_text_error } });
      return t;
    })
    : undefined;
  const threadP: Promise<FoodBarThread | null> = FOOD_THREADS === "on" && threadReq && threadStore
    ? Promise.race([
      threadForAgent(threadStore, userId, threadReq, Date.now(), sharedThreadLoad).catch(() => null).then((th) => {
        // The index line's size on every message that has one, so the cost of
        // the hot context can be counted per user (PR body has the query).
        if (th?.indexStats) fbTrace.step({ src: "router", tool: "food_threads_index", result: th.indexStats });
        return th;
      }),
      new Promise<null>((r) => {
        threadTimer = setTimeout(() => {
          console.log("[food_threads] thread read over 800 ms; served with no earlier cards");
          // On the food box trace too, so the timeout rate can be counted.
          fbTrace.step({ src: "router", tool: "food_threads", result: { ran: false, reason: "read_timeout_800ms" } });
          r(null);
        }, 800);
      }),
    ]).finally(() => clearTimeout(threadTimer))
    : Promise.resolve(null);
  // FOOD_WARM_MEMORY=on: this thread's turns, from memory first (foodWarmMemory
  // threadTurnsMemory): the app's recent turns and the turn count from the
  // shared load. The first message and read_thread read the database only for
  // turns not in memory, one turnsFrom call per missing span.
  const turnsMem = warmThreadsOn && sharedThreadLoad && threadStore?.turnsFrom
    ? threadTurnsMemory({
      stored: sharedThreadLoad.then((t) =>
        t && threadIsOpen(t, Date.now())
          ? { lastSeq: t.last_seq, lastTurn: t.last_turn ?? null, firstText: t.first_text ?? null }
          : null
      ),
      recent: recentTurns,
      // The shared load already proved the thread is this user's.
      fetch: (from, limit) => threadStore.turnsFrom!(userId, threadReq!.id, from, limit, { owned: true }),
    })
    : null;
  let warmTimer: ReturnType<typeof setTimeout> | undefined;
  const warmThreadP: Promise<WarmThread | null> = turnsMem && sharedThreadLoad
    ? Promise.race([
      // The first message only while its card is the one on screen and
      // nothing of the thread was added (firstMessageSafe).
      sharedThreadLoad.then((t) => warmThreadFrom(turnsMem, firstMessageSafe(t, threadReq!.card_id))).catch(() => null),
      new Promise<null>((r) => {
        warmTimer = setTimeout(() => r(null), 800);
      }),
    ]).finally(() => clearTimeout(warmTimer))
    : Promise.resolve(null);
  // The user's food memory for the warm reads: the same read the parse's
  // memory makes, through THEIR client (RLS keeps it theirs). Loaded once,
  // by the agent run (foodBar.ts startFoodAgent).
  const foodWarm: FoodBarWarm | undefined = mayReachLaterAgent
    ? {
      // One load for the request, shared with the parse's own memory read
      // (makeParseDeps sharedMemory), so build_recipe never waits on a second.
      ...(USER_FOOD_MEMORY ? { memory: memoryEntriesOnce, byOrigin: FOOD_ORIGIN_TRUST === "on" } : {}),
      // Memory matches exist only where the parse asks Jev about memory.
      matches: USER_FOOD_MEMORY && !!JEV_API_KEY,
      ...(warmThreadsOn
        ? {
          thread: warmThreadP,
          ...(turnsMem ? { readThread: (from: number, limit: number) => turnsMem.read(from, limit) } : {}),
          ...(threadStore?.searchThreads
            ? {
              searchThreads: (words: string[], limit: number) =>
                threadStore.searchThreads!(userId, words, {
                  excludeThreadId: threadReq!.id,
                  sinceIso: new Date(Date.now() - THREAD_KEPT_DAYS * 86_400_000).toISOString(),
                  limit,
                }),
            }
            : {}),
        }
        : {}),
    }
    : undefined;
  /** After the answer is sent: this message's turns and card change, as one
   *  conditional write on the app's base version. Never on the hot path. */
  // The agent (startFoodAgent) and this write read the SAME threadP, so they
  // agree: on a timeout neither had a thread, and restoredFrom stays null.
  const writeThread = async (outcome: FoodBarOutcome, result: ParseMealResult): Promise<void> => {
    if (!threadReq || !threadStore) return;
    // No id for this send (no auto-log id, and the app sent no valid
    // next_card_id): skipped, since a retry of it could not be told apart.
    const clientId = auto.clientId ?? threadReq.next_card_id;
    if (!clientId) {
      console.log("[food_threads] send has no client id; thread not written");
      return;
    }
    const restored = result.tool_calls.includes("restore_card") ? (await threadP)?.restoredFrom ?? null : null;
    const dronaText = outcome.action === "create"
      ? (typeof outcome.create?.input?.summary === "string" ? outcome.create.input.summary : null)
      : outcome.action === "reply" ? outcome.reply ?? null
      : result.parsed?.drona_line ?? result.declined?.message ?? null;
    await recordThreadMessage(threadStore, {
      userId,
      req: threadReq,
      // The send's own id: the auto-log id when there is one, else the fresh
      // next_card_id the app makes for every send.
      clientId,
      userText: text,
      dronaText,
      card,
      served: servedForThread({
        action: outcome.action,
        create: outcome.create ?? null,
        parsed: outcome.action === "log" ? result.parsed : null,
        cleared: !!result.declined?.cleared,
      }),
      mealType: card[0]?.meal_type ?? result.parsed?.meal_type ?? mealHint,
      restoredFrom: restored,
      log: (m) => console.log(m),
    });
  };
  // NO card on screen, not merely "not open": a card cut at the cap is on
  // screen, and a restore would replace it whole (foodBar.ts startFoodAgent).
  // Waited for only when the verdict could send the message to the agent with
  // earlier cards, the same test startFoodAgent uses, so a plain log never
  // waits on the thread read.
  // The router's promise and the create flag are passed in: each request path
  // (stream, JSON) has its own, declared after this.
  // Off (or no thread sent): false at once, so "off changes nothing" holds.
  // agentCouldUseThread with no cardOpen is false for any card on screen.
  const earlierCardsFor = async (intent: Promise<FoodIntentDecision | null>, canCreate: boolean) =>
    FOOD_THREADS === "on" && !!threadReq && card.length === 0 &&
    agentCouldUseThread(await intent.catch(() => null), canCreate, card.length) && !!(await threadP)?.index;

  // The diary, for "save yesterday's breakfast" and "what did I have for
  // lunch". The phone's own date anchors "today"; the offset only when the
  // client actually sent one (readAutoLogRequest defaults a missing one to 0,
  // which would be a guess dressed as a fact).
  const diaryClock = {
    todayLocal: localDate,
    tzOffsetMin: typeof body.tz_offset_min === "number" ? auto.tzOffsetMin : null,
  };
  const readDiary = makeDiaryReader(userClient, diaryClock);
  // copy_lines' read: the same days, with each line's catalog id and source.
  const readDiaryLines = makeDiaryReader(userClient, diaryClock, true);

  /** After a parse in auto mode: write the diary, or say why not. Never
   *  throws. Returns the fields the response carries (`logged` when the write
   *  happened, `auto_log_skipped` when it did not) and the step the trace
   *  records. A write error after a good parse still returns the parsed meal,
   *  so a connected client can fall back to the review card and Add by hand. */
  const finishAutoLog = async (result: ParseMealResult): Promise<{
    extra: { logged?: { sections: LoggedSection[] }; auto_log_skipped?: AutoLogSkip };
    step: ParseStep | null;
  }> => {
    if (!autoLogArmed || !auto.clientId) {
      // Asked for but not armed (a follow-up, or no uuid): say so in the
      // trace, stay silent on ordinary review-mode requests.
      return {
        extra: {},
        step: auto.autoLog
          ? { iter: 9, tool: "__auto_log", input: { requested: true, armed: false, auto_logged: false, auto_log_skipped: null } }
          : null,
      };
    }
    let extra: { logged?: { sections: LoggedSection[] }; auto_log_skipped?: AutoLogSkip } = {};
    let reason: string | null = null;
    let replayed = false;
    if (!result.parsed || result.declined) {
      // A declined parse never logs, whatever mode the user is in.
      extra = { auto_log_skipped: "declined" };
    } else if ((reason = autoLogBlocker(result.parsed.items)) !== null) {
      // Trust mode is for ordinary meals, not the one the parser itself doubts.
      extra = { auto_log_skipped: "implausible" };
    } else {
      try {
        const write = await writeAutoLog(supabaseAutoLogStore(userClient, admin, userId), {
          clientId: auto.clientId,
          items: result.parsed.items,
          fallbackMeal: result.parsed.meal_type,
          logDate: auto.logDate ?? new Date().toISOString().slice(0, 10),
          tzOffsetMin: auto.tzOffsetMin,
          tier: result.tier ?? null,
        });
        if ("error" in write) {
          reason = write.error;
          extra = { auto_log_skipped: "write_error" };
        } else {
          extra = { logged: write.logged };
          replayed = write.replayed;
        }
      } catch (e) {
        reason = String(e).slice(0, 200);
        extra = { auto_log_skipped: "write_error" };
      }
      if (extra.auto_log_skipped === "write_error") {
        console.log(`[parse_meal] auto-log write failed: ${reason}`);
      }
    }
    return {
      extra,
      step: {
        iter: 9,
        tool: "__auto_log",
        input: {
          requested: true,
          armed: true,
          client_id: auto.clientId,
          log_date: auto.logDate,
          auto_logged: !!extra.logged,
          auto_log_skipped: extra.auto_log_skipped ?? null,
          reason,
          replayed,
          sections: extra.logged?.sections.map((s) => ({
            meal_type: s.meal_type, meal_id: s.meal_id, entries: s.entry_ids.length, created_meal: s.created_meal,
          })) ?? null,
        },
      },
    };
  };

  // Context (recents/targets/totals) is only needed by the DECIDE stage. Fire
  // it here WITHOUT awaiting so the queries run concurrently with the extract
  // model call; runParseMeal awaits contextPromise after extract. This hides
  // ~1.5s of cold-DB context latency behind the extract round-trip.
  let totalsRead = false;
  const contextPromise = Promise.all([
    fetchRecentFoods(userClient).catch(() => [] as RecentFoodContext[]),
    userClient.from("user_profiles").select("daily_calorie_target, protein_target_g").maybeSingle(),
    localDate
      ? userClient.from("user_nutrition_stats").select("kcal, protein_g").eq("day", localDate).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    // Fuel days in their own read: before 0139 the column is missing and this
    // errors, which must not take the base targets down with it.
    localDate
      ? userClient.from("user_profiles").select("calorie_day_boosts").maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    // A goal set for this day only (0151, "Today only" on the goal sheet).
    localDate
      ? userClient.from("user_day_targets").select("day, kcal, protein_g, carb_g, fat_g").eq("day", localDate).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]).then(([recentFoods, targetsRes, totalsRes, fuelRes, dayRes]) => {
    totalsRead = !!localDate && !(totalsRes as { error: unknown }).error && !(targetsRes as { error: unknown }).error;
    const targetsRow = (targetsRes as { data: Record<string, unknown> | null }).data;
    const totalsRow = (totalsRes as { data: Record<string, unknown> | null }).data;
    const fuelRow = (fuelRes as { data: Record<string, unknown> | null; error: unknown }).error
      ? null
      : (fuelRes as { data: Record<string, unknown> | null }).data;
    // The logged day's OWN calorie target: a long-run Sunday has its fuel on
    // top, so "you have 300 left" must not read as "you are at your limit".
    const fuel = normalizeFuelDays(fuelRow?.calorie_day_boosts);
    const dayRow = (dayRes as { data: DayTargetRow | null; error: unknown }).error
      ? null
      : (dayRes as { data: DayTargetRow | null }).data;
    // The day's own goal replaces the base when one was set for it; fuel adds on top either way.
    const baseKcal = dayRow
      ? Number(dayRow.kcal)
      : targetsRow?.daily_calorie_target == null ? null : Number(targetsRow.daily_calorie_target);
    const dayKcal = baseKcal != null && localDate ? kcalOnDow(baseKcal, fuel, dowOfISO(localDate)) : baseKcal;
    const dayProtein = dayRow?.protein_g != null
      ? Number(dayRow.protein_g)
      : targetsRow?.protein_target_g == null ? null : Number(targetsRow.protein_target_g);
    return {
      recentFoods,
      todayTotals: totalsRow
        ? { kcal: Number(totalsRow.kcal ?? 0), protein_g: Number(totalsRow.protein_g ?? 0) }
        : null,
      // A one-day goal counts even for a profile with no lasting targets.
      targets: targetsRow || dayRow
        ? {
          daily_calorie_target: dayKcal,
          protein_target_g: dayProtein,
        }
        : null,
    };
  }).catch((e) => {
    // MUST NOT reject. This runs unawaited while the extract call is in flight,
    // and several parse paths (question, research, fast correction) return
    // before ever awaiting it, leaving it orphaned. An unhandled rejection in a
    // Deno isolate can take the whole function down; context is optional, so
    // degrade to empty instead.
    console.log("[parse_meal] context fetch failed:", String(e).slice(0, 160));
    return { recentFoods: [] as RecentFoodContext[], todayTotals: null, targets: null };
  });

  // The food box's way to the rest of the app. Built here, run only if the
  // reply or the agent calls ask_coach.
  // The coach answered something in this message: on a food log, the card's
  // line then holds that answer, and the app must show it even when the food
  // went straight to the diary.
  let coachAnswered = false;
  const foodCoach = (onStatus?: (label: string) => void) => makeFoodCoach({
    onAnswer: () => { coachAnswered = true; },
    userClient, admin, userId, freeTier: parseFreeTier, aiBlocked: parseAiBlocked, body, text, recentTurns, card, fbTrace, onStatus,
    // The same reads the parse makes, in the app's local day. No row for the
    // day means nothing eaten; a read that failed says nothing.
    today: async () => {
      const c = await contextPromise;
      return totalsRead
        ? {
          date: localDate, kcal: c.todayTotals?.kcal ?? 0, protein_g: c.todayTotals?.protein_g ?? 0,
          kcalGoal: c.targets?.daily_calorie_target ?? null, proteinGoal: c.targets?.protein_target_g ?? null,
        }
        : null;
    },
  });

  // #1 latency instrumentation: how much of the handler is spent BEFORE the
  // parse (auth + rate-limit write) vs inside runParseMeal (context now overlaps).
  const preParseMs = Date.now() - startedAtMs;
  const runParse0 = Date.now();

  // STREAMING is opt-in per request and additive: the JSON response below is
  // untouched, so an older app build keeps working exactly as before. Only a
  // client that asks for it, and only in fast mode where there is a gap worth
  // filling, gets the event stream.
  // The speed tier rides on its OWN field. `body.mode` is the dispatch value and
  // is already "parse_meal" by the time we are here, so reading the tier off it
  // was a gate that could never open: Fast and streaming were both unreachable
  // from the app, and the eval never caught it because it calls runParseMeal
  // directly and never crosses this HTTP boundary.
  // Super is opt-in per request like fast, and Pro-only: it buys web searches
  // per uncached food, so a free tier that could reach it would be paying
  // Anthropic's search fee for someone who is not paying us.
  //
  // The app gates the picker too, and degrades a stale 'precise' preference to
  // Thorough rather than sending a request it knows will bounce. This is the
  // second lock, for a lapsed subscriber whose cached access is still stale and
  // for anything calling the function directly. It refuses the TIER, never the
  // parse - `pro_required` opens the upgrade sheet, and the free user's own
  // FREE_PARSE_LIMIT logging is untouched.
  const pickedMode = parseModeOf(body.speed, {
    fast: PARSE_FAST_MODE !== "off",
    superOn: PARSE_SUPER_MODE !== "off",
    auto: foodAutoFor(FOOD_AUTO, userId),
  });
  const parseMode = photoMark
    ? photoParseMode(pickedMode, {
      web: FOOD_PHOTO_WEB, auto: foodAutoFor(FOOD_AUTO, userId) && PARSE_SUPER_MODE !== "off", freeTier: parseFreeTier,
    })
    : pickedMode;
  // The tier the user PICKED, by its name in the app. Logged beside the tier
  // that answered (result.tier) because the two differ: a correction runs
  // Thorough, and a kill switch above turns Fast or Precise off. An old build
  // that sends no speed reads as Thorough, which is what it gets.
  // tier "precise" on a correction counts too (tierSelectedOf); the pipeline
  // that ran is tier_used.
  const tierSelected = tierSelectedOf(body);
  // Streaming is for Fast and Auto: both have the rows after one call, and the
  // stream paints them while the numbers settle. Super's answer arrives whole
  // after a web lookup, so it runs in the non-streaming branch below.
  const wantsStream = wouldStream(body);

  // The request is Precise (Pro, Precise on): one answer for every check below.
  const preciseReq = isPreciseRequest(body, { superOn: PARSE_SUPER_MODE !== "off", freeTier: parseFreeTier });
  // Region rules: start the time zone read now, on every path (the stream
  // and the food box), so the parse finds it done well inside its 400 ms cap.
  startEarlyRegionRead(
    { on: FOOD_REGION_RULES === "on", precise: preciseReq },
    () => readTimezone(userClient),
  );
  // FOOD_ONE_AGENT: this message is answered by the one agent (foodOne.ts).
  // A photo too: the vision model reads it first, and the agent gets that read
  // and the note apart (foodOne.ts PHOTO_RULE). FOOD_PHOTO_ONE=off: the parse.
  const oneAgent = foodOneFor(FOOD_ONE_AGENT, userId) && (!photoMark || FOOD_PHOTO_ONE) && !!ANTHROPIC_API_KEY;
  // One count of second web looks for the whole photo, whichever path asks.
  const photoLook = photoMark && FOOD_PHOTO_WEB && !parseFreeTier ? { webSecondLook: { left: PHOTO_SECOND_LOOKS } } : {};
  // One memory read for the message: the agent's, and the parse's if the
  // agent fails and today's path answers.
  if (oneAgent && USER_FOOD_MEMORY) sharedMemoryClients.add(userClient);
  // The chat's own read of the person, fetched only if the agent asks for it.
  let coachContextP: Promise<unknown> | null = null;
  const readCoachContext = () =>
    (coachContextP ??= Promise.resolve(userClient.rpc("get_user_coach_context"))
      .then((r: { data: unknown; error: { message: string } | null }) => (r.error ? null : r.data ?? null), () => null));
  const oneMode = oneRunMode(parseMode, {
    ...(photoMark ? { photoWeb: FOOD_PHOTO_WEB } : {}),
    precise: preciseReq, auto: foodAutoFor(FOOD_AUTO, userId), superOn: PARSE_SUPER_MODE !== "off", freeTier: parseFreeTier,
  });
  const runOne = (o: { savedMealsP: Promise<SavedMealForParse[]>; supportsCreate: boolean; coach: FoodBarCoach | null; onStatus?: (label: string) => void }) =>
    runOneMessage({
      text, mealHint, localHour, localDate,
      // A Precise correction carries no speed (tier "precise"). No speed at
      // all (an old build) is Auto only where Auto is on, and the web read
      // follows PARSE_SUPER_MODE in every mode (oneRunMode).
      mode: oneMode.mode,
      recentTurns,
      pendingMeal: foodContext.pendingMeal,
      card: card.length ? { lines: card, total: fromApp.total, previousItems } : null,
      savedMealsP: o.savedMealsP,
      readDiary,
      readDiaryLines,
      ...(USER_FOOD_MEMORY ? { memory: memoryEntriesOnce, byOrigin: FOOD_ORIGIN_TRUST === "on" } : {}),
      // The server's own client: as the person, the row rules make it too slow
      // for its wait. It shows rows with no owner only (catalogTextSearch).
      ...(photoMark ? { photo: photoMark.forParse } : {}),
      searchText: catalogTextSearch(admin, catalogRowToCandidate),
      parseDeps: (fb) => ({ ...makeParseDeps(userClient, admin, userId, { brandWeb: !parseFreeTier, fbTrace: fb, language: requestLanguage(body) }), ...photoLook }),
      web: oneMode.web,
      supportsCreate: o.supportsCreate,
      guessSwap: Array.isArray(body?.supports) && (body.supports as unknown[]).includes(CLIENT_CAP_GUESS_SWAP),
      thread: threadP,
      ...(foodWarm ? { warm: foodWarm } : {}),
      app: { topics: APP_TOPICS, read: async (topic) => readAppTopic(await readCoachContext(), topic) },
      // FOOD_COACH on: the agent holds ask_coach, and not the plain read above.
      coach: o.coach,
      logUsage: (row) => void logTokenUsage(admin, row),
      userId,
      language: requestLanguage(body),
      onStatus: o.onStatus,
      fbTrace,
    });
  if (wantsStream) {
    const enc = new TextEncoder();
    // Client cancellation -> model cancellation. Without this the reader
    // hanging up only stopped the WRITES: send() threw into an empty catch
    // while runParseMeal happily finished every Anthropic call, spending real
    // tokens on a result nobody would see. The client-side AbortController in
    // dietData.ts is the other half; on its own it stopped the app reading,
    // not the server working.
    //
    // EXCEPT in "Just log it" mode. There the client hanging up is the expected
    // path (type, send, close the app), so cancel() is a no-op and the parse
    // runs through to the diary write. parseAbortFor scopes that to the flag.
    const abort = parseAbortFor(autoLogArmed);
    const deps = { ...makeParseDeps(userClient, admin, userId, { brandWeb: !parseFreeTier, fbTrace, language: requestLanguage(body) }), abortSignal: abort.signal };
    const stream = new ReadableStream({
      cancel() {
        abort.cancel();
      },
      async start(controller) {
        const send = (event: string, data: unknown) => {
          try {
            controller.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
          } catch {
            // The client hung up mid-parse. Not an error worth failing the
            // parse over: the trace below still records what happened.
          }
        };
        // Just log it: the user may have closed the app already, and the
        // runtime tears the isolate down once the stream is cancelled unless
        // the work is registered with waitUntil. Review mode is unchanged:
        // the client leaving aborts the parse (see parseAbortFor above).
        // Kicked off BEFORE the parse is awaited, so the two overlap and the
        // common path (log, almost always) pays nothing for the question.
        const savedMealsP = savedMealsPFor();
        const intentP = startTracedIntent(abort.signal);
        const supportsCreate = clientSupportsFoodCreate(body);
        // Settled into a plain variable so the progress gate below can read it
        // synchronously. Awaiting inside onProgress would stall the stream.
        let settledIntent: FoodIntentDecision | null = null;
        void intentP.then((d) => { settledIntent = d; });
        // FOOD_AGENT_LATER is not wired here on purpose: only Quick and Auto
        // stream (wouldStream), and step 2 is Precise only, which
        // always takes the JSON path below.
        const coach = foodCoach((label) => send("status", { label }));
        // Today's agent. With the one agent on it starts only if that run fails.
        const startAgent = () => startFoodAgent({
          coach,
          intentP, supportsCreate, text, mealHint, localHour, localDate, mode: parseMode, savedMealsP, readDiary, readDiaryLines,
          contextPromise, userId, recentTurns, pendingMeal: foodContext.pendingMeal,
          card: card.length ? { lines: card, total: fromApp.total, previousText: previousText ?? null, previousWords, previousItems } : null,
          parseDeps: (fb) => makeParseDeps(userClient, admin, userId, { brandWeb: !parseFreeTier, fbTrace: fb, language: requestLanguage(body) }),
          logUsage: (row) => void logTokenUsage(admin, row),
          // Builds that do not know this event skip it (dietData ignores
          // unknown events), so this needs no capability of its own.
          onStatus: (label) => send("status", { label }),
          thread: threadP,
          fbTrace,
        });
        const agentP = oneAgent ? null : startAgent();
        const work = (async () => {
          // A silent stream gets dropped on the way to the phone (see
          // streamHeartbeat.ts): replies and save cards send nothing until the
          // answer, so this keeps bytes moving until the stream closes. Started
          // here, inside the block whose finally stops it, so no path between
          // the two can leave the interval running.
          const stopHeartbeat = startHeartbeat((frame) => controller.enqueue(enc.encode(frame)));
          // Read by the catch, like the JSON path: a failure after the parse or
          // the decision still traces what got that far.
          let streamFirstParse: ParseMealResult | null = null;
          let streamOutcome: FoodBarOutcome | null = null;
          try {
            // FOOD_ONE_AGENT: the one agent answers. Null (it failed, or the
            // card was cut): today's parse and router below, as if it were off.
            const one = oneAgent
              ? await runOne({ savedMealsP, supportsCreate, coach, onStatus: (label) => send("status", { label }) })
              : null;
            const pendingMeal = !one && foodContext.pendingMeal && continuesPendingMeal(await intentP)
              ? foodContext.pendingMeal : null;
            const firstParse: ParseMealResult | null = one ? null : await runParseMeal(
              {
                ...deps,
                // Once a create this client can draw is certain, stop painting
                // meal rows: a save card is about to replace them, and a meal
                // flashing up first reads as "it logged it anyway".
                onProgress: (p) => {
                  if (wouldDivertToCreate(settledIntent, supportsCreate)) return;
                  // The agent answers this one; rows from the plain parse would
                  // be a meal it is not going to log.
                  if (FOOD_INTENT_MODE === "on" && wantsFoodAgent(settledIntent, supportsCreate, cardOpen)) return;
                  send(p.kind, p);
                },
              },
              {
                text,
                localHour,
                mealHint,
                mode: parseMode,
                recentFoods: [],
                savedMeals: savedMealsP,
                // The router's pick, as a promise: the parse peeks at it for
                // the prompt and waits for it only after extraction, so the
                // common path still pays nothing for the router question.
                savedHint: intentP.then((d) => d?.savedMatch ?? null, () => null),
                todayTotals: null,
                targets: null,
                contextPromise,
                previousText: previousText ?? null,
                previousWords,
                previousItems,
                pendingMeal,
                recentTurns,
                variantChips: clientSupportsVariantSwap(body),
              },
            );
            streamFirstParse = firstParse;
            let outcome = one ? one.outcome : await resolveFoodBarOutcome({
              result: firstParse!, intentP, supportsCreate, text, mealHint, readDiary, agentP: agentP ?? startAgent(), recentTurns, cardOpen,
              earlierCards: await earlierCardsFor(intentP, supportsCreate), fbTrace, coach, language: requestLanguage(body),
            });
            // The agent's meal replaces the first parse when it finished with a log.
            const result = one ? one.result : outcome.result ?? firstParse!;
            // New food beside a card with no food log left: say so, card kept.
            if (await settleCorrection(outcome, result)) {
              outcome = { ...outcome, action: "reply", reply: NO_LOG_LEFT_REPLY, result: undefined, coach: false, coachCard: null };
            }
            streamOutcome = outcome;
            // What `end` carried, for the food box trace.
            let endBody: ServedBody = {};
            // A create is NOT a log: the user asked to save, so "Just log it"
            // must not write the parsed meal behind the save card's back. A reply
            // has nothing to log. Only the log path runs the diary write.
            let autoRes: Awaited<ReturnType<typeof finishAutoLog>> | null = null;
            if (outcome.action === "create") {
              endBody = { parsed: null, declined: null, proposal: null, create: outcome.create };
              send("end", endBody);
            } else if (outcome.action === "reply") {
              // The existing decline channel, which every build already draws.
              endBody = {
                parsed: null,
                declined: replyDeclined(outcome, foodContext.pendingMeal, text),
                proposal: null,
              };
              send("end", endBody);
            } else {
              // The diary write happens BEFORE `end` so a connected client's
              // strip goes straight to "Added" with the ids Undo needs.
              autoRes = await finishAutoLog(result);
              endBody = {
                parsed: result.parsed,
                declined: withPendingMeal(result.declined, { decision: outcome.decision, incoming: foodContext.pendingMeal, text }),
                proposal: result.proposal ?? null,
                // "Use your saved X?" chips: a food that is only part of a saved meal.
                saved_suggestions: result.saved_suggestions ?? [],
                ...(coachAnswered && result.parsed ? { coach_answer: true } : {}),
                // Just log it: `logged` when the diary was written, else why not.
                ...autoRes.extra,
              };
              send("end", endBody);
            }
            const streamTiming: ParseStep = {
              iter: 9,
              tool: "__edge_timing",
              input: {
                pre_parse_ms: preParseMs,
                run_parse_ms: Date.now() - runParse0,
                cold_isolate: PARSE_ISOLATE_REQUESTS <= 1,
                region: Deno.env.get("SB_REGION") ?? Deno.env.get("SB_EXECUTION_REGION") ??
                  Deno.env.get("DENO_REGION") ?? Deno.env.get("AWS_REGION") ?? "unknown",
                streamed: true,
              },
            };
            const servedNow = servedView(endBody, 200, outcome.action);
            keepAlive(writeThread(outcome, result)); // the whole write, its first await included
            writeFoodBar({
              served: servedNow,
              status: "ok",
              outcome,
              firstParse,
              result,
              extraSteps: [...(autoRes?.step ? [autoRes.step] : []), streamTiming],
            });
            void recordParseTrace(admin, {
              user_id: userId,
              // The tier the parse ran in (0149): stamps the lines the client logs.
              tier: result.tier ?? null,
              input_text: text.slice(0, USER_TEXT_MAX_CHARS),
              meal_hint: mealHint,
              model: PARSE_MEAL_MODEL,
              outcome: result.parsed ? "meal" : "declined",
              message: result.declined?.message ?? null,
              iterations: result.iterations,
              // The streaming path never recorded edge timing, so everything
              // outside extract/resolve was invisible and got lumped together as
              // unexplained latency. pre_parse_ms is auth + the rate-limit write
              // before the parse starts; run_parse_ms brackets the parse itself,
              // so latency - pre - run is what the response and trace cost.
              steps: [...result.steps, ...(autoRes?.step ? [autoRes.step] : []), streamTiming],
              // The food box row this parse belongs to, and what the box SERVED:
              // `outcome` above is the parse's own result, which a reply, a
              // save card or the agent may have replaced.
              request_id: requestId,
              served_action: outcome.action,
              served_text: servedText(servedNow),
              items: result.parsed?.items ?? null,
              input_tokens: result.usage.input_tokens,
              output_tokens: result.usage.output_tokens,
              web_search_requests: result.usage.web_search_requests,
              latency_ms: Date.now() - startedAtMs,
            }, intentP.then((d) => foodIntentStep(d, outcome)));
            // COST. recordTrace writes coach_traces; logTokenUsage writes the
            // token-cost table that cost_summary, cost_by_day and the admin
            // pages read. They are separate calls, and the SSE branch had
            // NEITHER - so a fix that only added recordTrace still left every
            // streamed parse invisible to cost reporting. Fast+streaming is the
            // default tier, so that was most parses. Same shape as the JSON path.
            // With the one agent on, this row also carries ITS tokens for a card
            // (result.usage): the food_one row then logs none, so nothing is counted twice
            // (runOneMessage in foodBar.ts, pinned by foodOneBar.test.ts). Keep result.usage here.
            void logTokenUsage(admin, {
              pipeline: "parse_meal",
              provider: "anthropic",
              model: PARSE_MEAL_MODEL,
              input_tokens: result.usage.input_tokens,
              output_tokens: result.usage.output_tokens,
              cache_read_tokens: result.usage.cache_read_input_tokens,
              cache_creation_tokens: result.usage.cache_creation_input_tokens,
              latency_ms: Date.now() - startedAtMs,
              status: "success",
              metadata: {
                user_id: userId,
                request_id: requestId,
                mode: "parse_meal",
                streamed: true,
                tier_selected: tierSelected,
                tier_used: result.tier ?? null,
                answered_by: outcome.result ? "food_agent" : "parse",
                item_count: result.parsed?.items.length ?? 0,
                sources: result.parsed?.items.map((i) => i.source) ?? [],
                declined: result.declined !== null,
                web_search_requests: result.usage.web_search_requests,
                tool_calls: result.tool_calls,
              },
            });
            logExaCost(admin, result.usage.exa_usd, {
              user_id: userId,
              request_id: requestId,
              tier_selected: tierSelected,
              tier_used: result.tier ?? null,
              streamed: true,
            });
            // coach_traces too. The JSON path gets this for free because it
            // returns through respond(), which calls recordTrace; the SSE path
            // returns its own Response.
            trace.status = "success";
            trace.http_status = 200;
            trace.input_tokens = result.usage.input_tokens || null;
            trace.output_tokens = result.usage.output_tokens || null;
            trace.cache_creation_input_tokens = result.usage.cache_creation_input_tokens || null;
            trace.cache_read_input_tokens = result.usage.cache_read_input_tokens || null;
            trace.tool_calls = result.tool_calls;
            // What the box SERVED, not the parallel parse: a reply or a save
            // card replaces the parse's own answer.
            setTraceResponse(trace, servedText(servedNow));
            await recordTrace(admin, trace, startedAtMs);
          } catch (e) {
            // The client has already been given a 200 and possibly some rows, so
            // the failure has to arrive as an event; there is no status code left
            // to change. The client treats this exactly like a failed request.
            send("error", { message: String(e).slice(0, 200) });
            writeFoodBar({
              served: { kind: "error", http_status: 200, error: String(e).slice(0, 200) },
              status: "error",
              error: String(e),
              outcome: streamOutcome,
              firstParse: streamFirstParse,
            });
            // The stream still cost tokens and still has to appear in the cost
            // table, so record the failure rather than dropping it silently.
            // usage is unavailable on this path (the throw may predate it), so
            // the row carries zeros and the error - it marks the attempt as
            // having happened rather than inventing numbers.
            void logTokenUsage(admin, {
              pipeline: "parse_meal",
              provider: "anthropic",
              model: PARSE_MEAL_MODEL,
              input_tokens: 0,
              output_tokens: 0,
              latency_ms: Date.now() - startedAtMs,
              status: "error",
              error_message: String(e).slice(0, 300),
              metadata: { user_id: userId, request_id: requestId, mode: "parse_meal", streamed: true, tier_selected: tierSelected },
            });
            trace.status = "internal_error";
            trace.http_status = 200;
            trace.error_message = String(e).slice(0, 300);
            try { await recordTrace(admin, trace, startedAtMs); } catch { /* swallow */ }
          } finally {
            stopHeartbeat();
            controller.close();
          }
        })();
        if (autoLogArmed) keepAlive(work);
        await work;
      },
    });
    return new Response(stream, {
      headers: {
        ...CORS_HEADERS,
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        "Connection": "keep-alive",
        // Proxies buffer by default, which would collapse the whole point.
        "X-Accel-Buffering": "no",
      },
    });
  }

  // Same concurrency rule as the streaming path: started before the parse is
  // awaited, so the answer is ready by the time the trace wants it and the user
  // waits for neither. Declared OUTSIDE the try because the catch traces it too:
  // a parse that blew up is exactly when knowing what the user was asking for is
  // most useful.
  const savedMealsP = savedMealsPFor();
  const supportsCreate = clientSupportsFoodCreate(body);
  // Step 3 (FOOD_FIRST_GATE=on, Precise only): the first message of a thread
  // asks the gate question in the router's own Jev call.
  const firstGate = firstMessageGoesToGate({
    mode: FOOD_FIRST_GATE, laterMode: FOOD_AGENT_LATER, intentMode: FOOD_INTENT_MODE, precise: preciseReq, supportsCreate, hasModelKey: !!ANTHROPIC_API_KEY,
    turns: recentTurns.length, cardLines: card.length, pending: !!foodContext.pendingMeal,
  });
  const intentP = startTracedIntent(undefined, firstGate);
  // Read by the catch: a parse that threw still traces what it got through.
  let firstParseSeen: ParseMealResult | null = null;
  let outcomeSeen: FoodBarOutcome | null = null;

  try {
    // Just log it on the JSON path: the parse AND the diary write stay alive
    // past the response, so a client that drops the connection mid-wait
    // still gets its meal logged. Same rule the stream applies.
    const coach = foodCoach();
    const agentArgs = {
      coach,
      language: requestLanguage(body),
      intentP, supportsCreate, text, mealHint, localHour, localDate,
      mode: parseMode,
      savedMealsP, readDiary, readDiaryLines, contextPromise, userId, recentTurns,
      pendingMeal: foodContext.pendingMeal,
      card: card.length ? { lines: card, total: fromApp.total, previousText: previousText ?? null, previousWords, previousItems } : null,
      parseDeps: (fb?: FoodBarTraceCollector) => makeParseDeps(userClient, admin, userId, { brandWeb: !parseFreeTier, fbTrace: fb, language: requestLanguage(body) }),
      // The agent's own instructions take the region's examples (Precise only).
      region: FOOD_REGION_RULES === "on" && preciseReq
        ? readTimezone(userClient).then(foodRegionForTimezone) as Promise<FoodRegion | null>
        : null,
      logUsage: (row: FoodBarUsageRow) => void logTokenUsage(admin, row),
      thread: threadP,
      fbTrace,
      // FOOD_WARM_MEMORY=on: used by later-mode runs only (startFoodAgent).
      ...(foodWarm ? { warm: foodWarm } : {}),
    };
    // Step 2 (FOOD_AGENT_LATER=on, Precise only): a later message of the
    // thread goes to the agent whatever the router says. Only a first message
    // with no card takes the router's path below.
    const later = laterMessageGoesToAgent({
      // speed "super" (a first message) or tier "precise" (any message from an
      // app that sends it): a Precise correction carries no speed.
      // Behind the same server gate speed "super" passes (Precise on, not the
      // free tier): the client's tier never unlocks the agent path alone.
      mode: FOOD_AGENT_LATER, precise: preciseReq,
      supportsCreate, hasModelKey: !!ANTHROPIC_API_KEY,
      turns: recentTurns.length, cardLines: card.length, cardOpen, pending: !!foodContext.pendingMeal,
    });
    // The router's own agent start is today's path only: a later message and a
    // gated first message start theirs in runLaterMessage / runFirstMessage.
    // With the one agent on, today's agent starts only if that run fails.
    let agentStarted: Promise<FoodAgentOutcome | null> | null = null;
    const agentPOf = () => (agentStarted ??= later || firstGate ? Promise.resolve(null) : startFoodAgent(agentArgs));
    if (!oneAgent) agentPOf();
    /** Today's parse of this message. A later message runs it only when the
     *  agent could not answer and no card is open. */
    const parseNow = async () => {
      const pendingMeal = foodContext.pendingMeal && continuesPendingMeal(await intentP)
        ? foodContext.pendingMeal : null;
      return await runParseMeal(
        {
          ...makeParseDeps(userClient, admin, userId, { brandWeb: !parseFreeTier, fbTrace, language: requestLanguage(body) }),
          ...photoLook,
        },
        {
          text,
          localHour,
          mealHint,
          // Client-chosen, server-killable. PARSE_FAST_MODE=off ignores the
          // client entirely, so a bad Fast rollout dies with one env change and
          // no app release.
          mode: parseMode,
          // Placeholders; the real values are awaited from contextPromise inside
          // runParseMeal (after extract), so these queries overlap extraction.
          recentFoods: [],
          savedMeals: savedMealsP,
          savedHint: intentP.then((d) => d?.savedMatch ?? null, () => null),
          todayTotals: null,
          targets: null,
          contextPromise,
          previousText,
          previousWords,
          previousItems,
          pendingMeal,
          recentTurns,
          variantChips: clientSupportsVariantSwap(body),
          // A photo meal: the final call gets the vision read and the user's
          // note apart, so the note names the foods (PHOTO_EXTRACT_NOTE).
          ...(photoMark ? { photo: photoMark.forParse } : {}),
        },
      );
    };
    const work = (async () => {
      if (oneAgent) {
        // FOOD_ONE_AGENT: the one agent answers. Null (it failed, or the card
        // was cut): today's paths below, as if the switch were off.
        const one = await runOne({ savedMealsP, supportsCreate, coach });
        if (one) {
          outcomeSeen = one.outcome;
          const autoRes = one.outcome.action === "log" ? await finishAutoLog(one.result) : null;
          return { result: one.result, autoRes, outcome: one.outcome, firstParse: null as ParseMealResult | null };
        }
      }
      if (later) {
        const l = await runLaterMessage({ agent: agentArgs, cardOpen, fallbackParse: parseNow });
        firstParseSeen = l.firstParse;
        outcomeSeen = l.outcome;
        const autoRes = l.outcome.action === "log" ? await finishAutoLog(l.result) : null;
        return { result: l.result, autoRes, outcome: l.outcome, firstParse: l.firstParse };
      }
      if (firstGate) {
        // The parse starts now, beside the router (plan section 8): plain
        // serves it, and the agent can take it for the same words.
        const f = await runFirstMessage({ agent: agentArgs, parse: parseNow() });
        firstParseSeen = f.firstParse;
        outcomeSeen = f.outcome;
        const autoRes = f.outcome.action === "log" ? await finishAutoLog(f.result) : null;
        return { result: f.result, autoRes, outcome: f.outcome, firstParse: f.firstParse };
      }
      const firstParse = await parseNow();
      // Decided before the diary write, for the same reason as the stream: a
      // create or a reply must not log the parsed meal behind the user's back.
      firstParseSeen = firstParse;
      const outcome = await resolveFoodBarOutcome({
        result: firstParse, intentP, supportsCreate, text, mealHint, readDiary, agentP: agentPOf(), recentTurns, cardOpen,
        earlierCards: await earlierCardsFor(intentP, supportsCreate), fbTrace, coach, language: requestLanguage(body),
      });
      outcomeSeen = outcome;
      // The agent's meal replaces the first parse when it finished with a log.
      const result = outcome.result ?? firstParse;
      const autoRes = outcome.action === "log" ? await finishAutoLog(result) : null;
      return { result, autoRes, outcome, firstParse };
    })();
    if (autoLogArmed) keepAlive(work);
    const { result, autoRes, outcome, firstParse } = await work;

    // A photo meal's lines say what they are (a weight read from the photo,
    // an assumed fat, a label's numbers) and Drona says the portions are a
    // read and asks one question. Before the thread write and the response,
    // so both carry the marked card.
    if (photoMark && outcome.action === "log" && result.parsed) {
      result.parsed = {
        ...result.parsed,
        items: markNewPhotoLines(result.parsed.items, previousItems, photoMark.read, photoMark.assumed),
        drona_line: photoDronaLine(result.parsed.drona_line, photoMark.read, photoMark.assumed, photoMark.ask),
      };
    }

    trace.status = "success";
    trace.input_tokens = result.usage.input_tokens || null;
    trace.output_tokens = result.usage.output_tokens || null;
    trace.cache_creation_input_tokens = result.usage.cache_creation_input_tokens || null;
    trace.cache_read_input_tokens = result.usage.cache_read_input_tokens || null;
    trace.tool_calls = result.tool_calls;
    const parseReply = result.parsed
      ? `${result.parsed.drona_line} [${result.parsed.items.map((i) => i.food_name).join(", ")}]`
      : result.declined?.message ?? null;
    setTraceResponse(trace, parseReply);

    // With the one agent on, this row also carries ITS tokens for a card
    // (result.usage): the food_one row then logs none, so nothing is counted twice
    // (runOneMessage in foodBar.ts, pinned by foodOneBar.test.ts). Keep result.usage here.
    void logTokenUsage(admin, {
      pipeline: "parse_meal",
      provider: "anthropic",
      model: PARSE_MEAL_MODEL,
      input_tokens: result.usage.input_tokens,
      output_tokens: result.usage.output_tokens,
      cache_read_tokens: result.usage.cache_read_input_tokens,
      cache_creation_tokens: result.usage.cache_creation_input_tokens,
      latency_ms: Date.now() - startedAtMs,
      status: "success",
      metadata: {
        user_id: userId,
        request_id: requestId,
        mode: "parse_meal",
        tier_selected: tierSelected,
        tier_used: result.tier ?? null,
        answered_by: outcome.result ? "food_agent" : "parse",
        item_count: result.parsed?.items.length ?? 0,
        sources: result.parsed?.items.map((i) => i.source) ?? [],
        declined: result.declined !== null,
        web_search_requests: result.usage.web_search_requests,
        tool_calls: result.tool_calls,
      },
    });
    logExaCost(admin, result.usage.exa_usd, {
      user_id: userId,
      request_id: requestId,
      tier_selected: tierSelected,
      tier_used: result.tier ?? null,
    });

    // New food beside a card with no food log left: the same 402 as any log
    // past the limit. The app keeps the card. The tokens are logged above.
    const noLogLeft = await settleCorrection(outcome, result);
    if (noLogLeft) {
      trace.status = "unauthorized";
      trace.error_message = `parse_free_cap_hit: new food on a correction, count=${noLogLeft.used} cap=${FREE_PARSE_LIMIT}`;
      setTraceResponse(trace, null);
      return respond(freeFoodCapBody(noLogLeft.used), 402);
    }

    // Full agent-flow trace (input -> tool trail -> resolved items) for
    // observability + eval, whether or not the user ends up logging it.
    const edgeSteps = [
      ...result.steps,
      ...(autoRes?.step ? [autoRes.step] : []),
      {
        iter: 9,
        tool: "__edge_timing",
        input: {
          pre_parse_ms: preParseMs,       // auth + rate-limit write (context now overlaps)
          run_parse_ms: Date.now() - runParse0, // whole runParseMeal (2 calls + resolve)
          cold_isolate: PARSE_ISOLATE_REQUESTS <= 1, // first request this isolate served
          region: Deno.env.get("SB_REGION") ?? Deno.env.get("SB_EXECUTION_REGION") ??
            Deno.env.get("DENO_REGION") ?? Deno.env.get("AWS_REGION") ?? "unknown",
        },
      },
    ];

    const resBody: Record<string, unknown> = outcome.action === "create"
      ? { parsed: null, declined: null, proposal: null, create: outcome.create, usage: result.usage, tool_calls: result.tool_calls }
      : outcome.action === "reply"
      ? {
        parsed: null,
        declined: replyDeclined(outcome, foodContext.pendingMeal, text),
        proposal: null,
        usage: result.usage,
        tool_calls: result.tool_calls,
      }
      : {
        parsed: result.parsed,
        declined: withPendingMeal(result.declined, { decision: outcome.decision, incoming: foodContext.pendingMeal, text }),
        // Researched alternative for the user to accept or reject on the card.
        proposal: result.proposal ?? null,
        // "Use your saved X?" chips: a food that is only part of a saved meal.
        saved_suggestions: result.saved_suggestions ?? [],
        ...(coachAnswered && result.parsed ? { coach_answer: true } : {}),
        // Just log it: `logged` when the diary was written, else why not.
        ...(autoRes?.extra ?? {}),
        // The words the photo read made, so the app sends them back as this
        // card's text and "the rice was one cup" corrects it like typed food.
        ...(photoMark ? { photo_text: text } : {}),
        usage: result.usage,
        tool_calls: result.tool_calls,
      };
    const servedNow = servedView(resBody as ServedBody, 200, outcome.action);
    keepAlive(writeThread(outcome, result)); // the whole write, its first await included
    void recordParseTrace(admin, {
      user_id: userId,
      // The tier the parse ran in (0149): stamps the lines the client logs.
      tier: result.tier ?? null,
      input_text: text.slice(0, USER_TEXT_MAX_CHARS),
      meal_hint: mealHint,
      model: PARSE_MEAL_MODEL,
      outcome: result.parsed ? "meal" : "declined",
      message: result.declined?.message ?? null,
      iterations: result.iterations,
      steps: edgeSteps,
      items: result.parsed?.items ?? null,
      input_tokens: result.usage.input_tokens,
      output_tokens: result.usage.output_tokens,
      web_search_requests: result.usage.web_search_requests,
      latency_ms: Date.now() - startedAtMs,
      request_id: requestId,
      served_action: outcome.action,
      served_text: servedText(servedNow),
    }, intentP.then((d) => foodIntentStep(d, outcome)));
    // What the box SERVED, not the parallel parse: a reply or a save card
    // replaces the parse's own answer.
    setTraceResponse(trace, servedText(servedNow));
    writeFoodBar({
      served: servedNow,
      status: "ok",
      outcome,
      firstParse,
      result,
      // edgeSteps is result.steps followed by the auto-log and edge-timing
      // steps; only those extras are new here (the parse steps come in as
      // firstParse, and an agent's own parses through agent_parse).
      extraSteps: edgeSteps.slice(result.steps.length),
    });
    return respond(resBody, 200);
  } catch (e) {
    trace.status = "anthropic_error";
    trace.error_message = `parse_meal_threw: ${String(e)}`.slice(0, 200);
    void logTokenUsage(admin, {
      pipeline: "parse_meal",
      provider: "anthropic",
      model: PARSE_MEAL_MODEL,
      latency_ms: Date.now() - startedAtMs,
      status: "error",
      error_message: trace.error_message,
      metadata: { user_id: userId, request_id: requestId, mode: "parse_meal", tier_selected: tierSelected },
    });
    void recordParseTrace(admin, {
      user_id: userId,
      input_text: text.slice(0, USER_TEXT_MAX_CHARS),
      meal_hint: mealHint,
      model: PARSE_MEAL_MODEL,
      outcome: "error",
      message: trace.error_message,
      latency_ms: Date.now() - startedAtMs,
      request_id: requestId,
      served_action: "error",
    }, intentP.then(foodIntentStep));
    writeFoodBar({
      served: { kind: "error", http_status: 502, error: "parse_failed" },
      status: "error",
      error: trace.error_message,
      outcome: outcomeSeen,
      firstParse: firstParseSeen,
    });
    return respond(
      {
        error: "parse_failed",
        message: "Drona could not read that one. Give it another shot in a moment.",
      },
      502,
    );
  }
}

// ── Main handler ────────────────────────────────────────────────────────────
// ── Anonymous onboarding program (guest-first funnel) ────────────────────────
// A fresh visitor gets their goal PROGRAM (the phase-by-phase road) BEFORE
// creating an account, so this one path is reachable without a JWT. Abuse is
// contained three ways:
//  1. STRICT SCHEMA: the client sends only structured intake, never free
//     prompt text. The message is built server-side and generate_program is
//     forced, so the output is always a dated training program - it is
//     useless as a general-purpose LLM proxy.
//  2. RATE LIMIT: device + IP + a global daily circuit breaker (0086).
//  3. NO WRITES: nothing is persisted except the usage counter.
// `integrity_token` is accepted but not yet verified (Play Integrity / App
// Attest is a deferred phase 2); its presence is logged so we can turn on
// verification later without a client change.

// AnonIntake, the enum sets, the anonNum/anonText bounds and the program brief
// live in anonOnboarding.ts so they are unit-tested; this file keeps the HTTP
// handler.


async function handleAnonOnboardingProgram(args: {
  admin: any;
  body: Record<string, unknown>;
  req: Request;
  trace: CoachTrace;
  startedAtMs: number;
  respond: (body: unknown, status: number) => Promise<Response>;
}): Promise<Response> {
  const { admin, body, req, trace, startedAtMs, respond } = args;

  const deviceId = typeof body.device_id === "string" ? body.device_id.trim().slice(0, 128) : "";
  if (!deviceId) return respond({ error: "device_id required" }, 400);
  const intake = body.intake;
  if (!intake || typeof intake !== "object") return respond({ error: "intake required" }, 400);

  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
  trace.user_id = `anon:${deviceId.slice(0, 12)}`;
  trace.mode = "onboarding_plan";
  // integrity_token is accepted but not yet verified (Play Integrity / App
  // Attest deferred to phase 2); recorded in spans for later observability.
  trace.spans = {
    anon: true,
    has_integrity_token: typeof body.integrity_token === "string" && !!body.integrity_token,
  };

  // Rate limit: device + IP + global. Fail CLOSED on a check error so a broken
  // limiter can't become an open spigot; the client silently falls back to the
  // deterministic plan either way.
  const { data: gate, error: gateErr } = await admin.rpc("check_anon_plan_quota", {
    p_device_id: deviceId,
    p_ip: ip,
  });
  if (gateErr) {
    trace.status = "rate_limited";
    trace.error_message = `anon_quota_err: ${gateErr.message}`.slice(0, 200);
    return respond({ error: "rate_check_failed" }, 429);
  }
  const row = Array.isArray(gate) ? gate[0] : gate;
  if (!row?.allowed) {
    trace.status = "rate_limited";
    trace.error_message = `anon_limit: ${row?.reason ?? "unknown"}`;
    return respond({ error: "rate_limited", reason: row?.reason ?? "unknown" }, 429);
  }

  // ONE call, and it is the program. Onboarding used to force generate_plan
  // here too (the concrete week of routines) and pay for two calls on one
  // quota slot. The split is now built AFTER sign-up, from the Goal screen,
  // against the user's own id: the visitor sees the phase-by-phase road here,
  // and the week of workouts once there is an account to hang it on. Until
  // that build runs the account has no routines; the dashboard asks for it.
  //
  // Nothing here reads the exercises catalog any more: only generate_plan
  // needed the names, and dropping it takes the biggest chunk of input tokens
  // with it.
  //
  // COST, measured on Sonnet 4.6 from coach_traces (not estimated) while both
  // calls ran: an anonymous signup was ~$0.039 for the plan alone and ~$0.071
  // for plan plus program. Input barely moved (7.2k -> 8.0k tokens) because
  // only the PLAN prompt carried the exercise catalog. Dropping that call
  // lands this route at roughly the program's own share, so the limits in
  // check_anon_plan_quota (0087) have headroom rather than a new ceiling; they
  // are deliberately left alone, as that breaker bounds abuse, not budget.
  const programMessage = buildAnonProgramMessage(
    sanitizeAnonIntake(intake as AnonIntake),
    new Date().toISOString().slice(0, 10),
  );
  const { system: prompt, tools } = buildSystemPrompt({
    userContext: null,
    retrievedResearch: [],
    mode: "generate_program",
  });
  const system = withLanguage(prompt, requestLanguage(body));

  // Required, not forced (Sonnet rejects forced tool_choice): the tool is
  // named in a system note, and a text-only answer gets one second ask.
  const messages: AnthropicMessage[] = [
    { role: "user", content: programMessage },
    requireTool("generate_program"),
  ];
  type Block = { type: string; name?: string; input?: Record<string, unknown> };
  let toolUse: Block | undefined;
  for (let attempt = 0; attempt < 2 && !toolUse; attempt++) {
    const apiResult = await callAnthropic({
      model: MODEL,
      max_tokens: GENERATE_PROGRAM_MAX_TOKENS,
      system,
      tools,
      messages,
      ...SONNET_SETTINGS,
    });
    if (!apiResult.ok) {
      trace.status = "anthropic_error";
      trace.error_message = `anon_anthropic_${apiResult.status}: ${preview(apiResult.body) ?? ""}`;
      return respond({ error: "generation_failed" }, 502);
    }

    const usage = apiResult.data.usage ?? {};
    trace.input_tokens = (trace.input_tokens ?? 0) + (usage.input_tokens ?? 0);
    trace.output_tokens = (trace.output_tokens ?? 0) + (usage.output_tokens ?? 0);
    trace.cache_read_input_tokens = (trace.cache_read_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0);
    trace.cache_creation_input_tokens = (trace.cache_creation_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);
    // In the cost log like every other call. Until 2026-12-12 a goal plan made
    // before sign-up was in no bill we could read.
    void logTokenUsage(admin, {
      pipeline: "coach",
      provider: "anthropic",
      model: MODEL,
      input_tokens: usage.input_tokens ?? 0,
      output_tokens: usage.output_tokens ?? 0,
      cache_read_tokens: usage.cache_read_input_tokens ?? 0,
      cache_creation_tokens: usage.cache_creation_input_tokens ?? 0,
      latency_ms: Date.now() - startedAtMs,
      status: "success",
      metadata: { user_id: trace.user_id, mode: "onboarding_plan", attempt },
    });

    const blocks: Block[] = apiResult.data.content ?? [];
    const stop = apiResult.data.stop_reason;
    toolUse = blocks.find((b) => b.type === "tool_use" && b.name === "generate_program");
    // A program cut off at the cap parses to a partial object; do not ship it.
    if (toolUse && stop === "max_tokens") {
      trace.status = "internal_error";
      trace.error_message = "anon: generate_program truncated at max_tokens";
      return respond({ error: "no_program" }, 502);
    }
    if (toolUse) break;
    // Only a plain text answer earns a second ask. A refusal, a cap hit or an
    // empty reply would get the same result again, billed twice.
    if (stop !== "end_turn" || !blocks.some((b) => b.type === "text")) {
      trace.error_message = `anon: no generate_program (stop_reason ${stop ?? "none"})`;
      break;
    }
    messages.push({ role: "assistant", content: blocks }, retryTool("generate_program"));
  }
  if (!toolUse?.input) {
    trace.status = "internal_error";
    trace.error_message = trace.error_message ?? "anon: no generate_program tool_use in response";
    return respond({ error: "no_program" }, 502);
  }

  // Consume a slot only now, on success.
  await admin.from("anon_plan_usage").insert({ device_id: deviceId, ip });

  trace.status = "success";
  trace.tool_calls.push("generate_program");

  return respond({ program: { name: "generate_program", input: toolUse.input } }, 200);
}

// ── Anonymous program change (the plan reveal's Drona button) ──────────────
// The visitor types one change and gets the whole program back with it, plus
// Drona's one or two lines on what changed. Same guards as the routes around
// it: the brief is built here from bounded, fenced input, its own rate limit
// (reserve_anon_edit_slot, 20261205120000) reserved BEFORE the model runs,
// and no writes but the counter. ANON_PLAN_EDIT=off turns it off without a
// deploy; the app then says Drona cannot change it right now.
const ANON_PLAN_EDIT_ENABLED = Deno.env.get("ANON_PLAN_EDIT") !== "off";
// PLAN_PATCH=off goes back to a whole new program for every change.
const PLAN_PATCH_ENABLED = Deno.env.get("PLAN_PATCH") !== "off";
/** The app waits 75 s in all, and the whole rewrite needs about 15 of them. */
const PLAN_PATCH_TIMEOUT_MS = 20_000;

async function handleAnonProgramEdit(args: {
  admin: any;
  body: Record<string, unknown>;
  req: Request;
  trace: CoachTrace;
  startedAtMs: number;
  respond: (body: unknown, status: number) => Promise<Response>;
}): Promise<Response> {
  const { admin, body, req, trace, startedAtMs, respond } = args;
  trace.mode = "onboarding_edit";
  if (!ANON_PLAN_EDIT_ENABLED) {
    trace.status = "unauthorized";
    trace.error_message = "anon_plan_edit_off";
    return respond({ error: "disabled" }, 403);
  }

  const deviceId = typeof body.device_id === "string" ? body.device_id.trim().slice(0, 128) : "";
  if (!deviceId) return respond({ error: "device_id required" }, 400);
  const intake = body.intake;
  if (!intake || typeof intake !== "object") return respond({ error: "intake required" }, 400);
  const change = sanitizeAnonChange(body.change);
  if (!change) return respond({ error: "change required" }, 400);

  const ip = anonEditCallerIp(req.headers.get("x-forwarded-for"));
  trace.user_id = `anon:${deviceId.slice(0, 12)}`;
  trace.spans = { anon: true, edit: true };

  // Their words, kept before the limit check. They move to the account at
  // sign-up (claim_visitor_inputs), or go after 90 days.
  setTraceUserMessage(trace, change);
  keepAlive(saveUserInput(admin, { traceId: trace.id, userId: trace.user_id, input: { place: "onboarding_edit", words: change } }));

  // Built before the slot, so nothing that can throw sits between the
  // reservation and the try below.
  const sane = sanitizeAnonIntake(intake as AnonIntake);
  const shown = sanitizeAnonProgram(body.program);
  // The changes made before this one, so a new change does not undo them.
  const history = sanitizeAnonHistory(body.history);
  const can = sanitizeCan(body.can);
  // The patch names phases by number, so the model's list has to be the app's.
  const sentPhases = shown ? ((body.program as { phases?: unknown[] }).phases ?? []).length : 0;
  const message = buildAnonEditMessage(sane, shown, change, new Date().toISOString().slice(0, 10), history);
  const { system: prompt, tools } = buildSystemPrompt({ userContext: null, retrievedResearch: [], mode: "generate_program" });
  const system = withLanguage(prompt, requestLanguage(body));

  const { data: gate, error: gateErr } = await admin.rpc("reserve_anon_edit_slot", { p_device_id: deviceId, p_ip: ip });
  if (gateErr) {
    trace.status = "rate_limited";
    trace.error_message = `anon_edit_quota_err: ${gateErr.message}`.slice(0, 200);
    // Still refused, but not a 429: the app reads 429 as "out of changes"
    // and shows the sign-up ask. A fault in the check can be tried again.
    return respond({ error: "rate_check_failed" }, 503);
  }
  const row = Array.isArray(gate) ? gate[0] : gate;
  if (!row?.allowed) {
    trace.status = "rate_limited";
    trace.error_message = `anon_edit_limit: ${row?.reason ?? "unknown"}`;
    return respond({ error: "rate_limited", reason: row?.reason ?? "unknown" }, 429);
  }
  const slotId = row.slot_id as number | null;
  const finish = async (ok: boolean) => {
    if (slotId == null) return;
    const { error } = await admin.rpc("finish_anon_edit_slot", { p_slot_id: slotId, p_ok: ok });
    if (error) console.log("[ai-coach] anon edit slot finish failed:", error.message);
  };

  type Block = { type: string; name?: string; text?: string; input?: Record<string, unknown> };
  const messages: AnthropicMessage[] = [{ role: "user", content: message }, requireTool("generate_program")];
  let toolUse: Block | undefined;
  let reply = "";
  // First the patch: only the changed fields, about 3 seconds (planPatch.ts).
  // Anything that does not hold up falls through to the whole rewrite below.
  let patched: PlanPatchResult | null = null;
  if (PLAN_PATCH_ENABLED && shown && sentPhases !== shown.phases.length) {
    console.log(`[ai-coach] plan patch skipped: ${sentPhases} phases sent, ${shown.phases.length} readable`);
  }
  if (PLAN_PATCH_ENABLED && shown && sentPhases === shown.phases.length) {
    try {
      const ask = planPatchRequest({ intake: sane, program: shown, change, history, can });
      const res = await callAnthropic({
        model: MODEL,
        max_tokens: ask.max_tokens,
        system: withLanguage(ask.system, requestLanguage(body)),
        tools: ask.tools,
        messages: [{ role: "user", content: ask.user }, requireTool("edit_plan")],
        ...SONNET_SETTINGS,
      }, PLAN_PATCH_TIMEOUT_MS);
      if (res.ok) {
        trace.input_tokens = res.data.usage?.input_tokens ?? 0;
        trace.output_tokens = res.data.usage?.output_tokens ?? 0;
        const call = (res.data.content as Block[] | undefined)?.find((b) => b.type === "tool_use" && b.name === "edit_plan");
        if (call?.input && res.data.stop_reason !== "max_tokens") {
          patched = applyPlanPatch(body.program as Record<string, unknown>, call.input, {
            pinPhase1Fuel: sane.targets != null,
            can,
            frequency: sane.frequency,
          });
        }
      }
      if (!patched) console.log(`[ai-coach] plan patch not used: ${res.ok ? `stop ${res.data.stop_reason}` : `http ${res.status}`}`);
    } catch (e) {
      console.log("[ai-coach] plan patch threw:", String(e).slice(0, 200));
    }
    trace.spans = { ...trace.spans, patch: patched != null };
  }
  if (patched) {
    toolUse = { type: "tool_use", name: "generate_program", input: patched.program };
    reply = patched.reply;
  }
  try {
    for (let attempt = 0; attempt < 2 && !toolUse; attempt++) {
      const apiResult = await callAnthropic({
        model: MODEL,
        max_tokens: GENERATE_PROGRAM_MAX_TOKENS,
        system,
        tools,
        messages,
        ...SONNET_SETTINGS,
      });
      if (!apiResult.ok) {
        await finish(false);
        trace.status = "anthropic_error";
        trace.error_message = `anon_edit_anthropic_${apiResult.status}: ${preview(apiResult.body) ?? ""}`;
        return respond({ error: "generation_failed" }, 502);
      }
      const usage = apiResult.data.usage ?? {};
      trace.input_tokens = (trace.input_tokens ?? 0) + (usage.input_tokens ?? 0);
      trace.output_tokens = (trace.output_tokens ?? 0) + (usage.output_tokens ?? 0);
      const blocks: Block[] = apiResult.data.content ?? [];
      const stop = apiResult.data.stop_reason;
      const said = blocks.filter((b) => b.type === "text" && b.text).map((b) => b.text!.trim()).join(" ").trim();
      if (said) reply = said;
      toolUse = blocks.find((b) => b.type === "tool_use" && b.name === "generate_program");
      if (toolUse && stop === "max_tokens") {
        await finish(false);
        trace.status = "internal_error";
        trace.error_message = "anon_edit: generate_program truncated at max_tokens";
        return respond({ error: "no_program" }, 502);
      }
      if (toolUse) break;
      if (stop !== "end_turn" || !said) {
        trace.error_message = `anon_edit: no generate_program (stop_reason ${stop ?? "none"})`;
        break;
      }
      messages.push({ role: "assistant", content: blocks }, retryTool("generate_program"));
    }
  } catch (e) {
    await finish(false);
    trace.status = "internal_error";
    trace.error_message = `anon_edit_threw: ${String(e)}`.slice(0, 200);
    return respond({ error: "no_program" }, 502);
  }
  void logTokenUsage(admin, {
    pipeline: "coach",
    provider: "anthropic",
    model: MODEL,
    input_tokens: trace.input_tokens ?? 0,
    output_tokens: trace.output_tokens ?? 0,
    latency_ms: Date.now() - startedAtMs,
    status: toolUse?.input ? "success" : "error",
    metadata: { mode: "onboarding_edit", anon: true },
  });
  if (!toolUse?.input) {
    await finish(false);
    trace.status = "internal_error";
    trace.error_message = trace.error_message ?? "anon_edit: no generate_program tool_use";
    return respond({ error: "no_program" }, 502);
  }
  await finish(true);
  trace.status = "success";
  trace.tool_calls.push("generate_program");
  setTraceResponse(trace, reply || null);
  // Plain words only, and short: it shows as one chat bubble.
  return respond({
    program: { name: "generate_program", input: toolUse.input },
    reply: reply.slice(0, 400) || null,
    // Answers the app moves along with the program (EditCan).
    ...(patched?.daysPerWeek != null ? { days_per_week: patched.daysPerWeek } : {}),
    ...(patched?.macros ? { macros: patched.macros } : {}),
  }, 200);
}

// ── Anonymous phase 1 workouts (old app versions only) ──────────────────────
// Since 2026-12-12 the app builds phase 1 after the paywall and never asks for
// this. Versions from before that still do (flag phase1-build-timing =
// before_signup), so it stays until they are gone. Same guards as the program route above:
// structured input only (the brief is built here), its own rate limit
// (reserve_anon_phase_slot, 20261128140000), and no writes but the counter.
// The slot is reserved BEFORE the model runs, so a burst from one device
// cannot all pass the check; a failed build gives it back. device_id and the
// IP can be faked, so those caps only stop an honest phone that loops: the
// global cap (500 a day) and this switch bound the real worst case.
// ANON_PHASE_BUILD=off turns the route off without a deploy; the app then
// builds after sign-up as before.
const ANON_PHASE_BUILD_ENABLED = Deno.env.get("ANON_PHASE_BUILD") !== "off";

async function handleAnonPhaseBuild(args: {
  admin: any;
  body: Record<string, unknown>;
  req: Request;
  trace: CoachTrace;
  startedAtMs: number;
  respond: (body: unknown, status: number) => Promise<Response>;
}): Promise<Response> {
  const { admin, body, req, trace, startedAtMs, respond } = args;
  trace.mode = "onboarding_phase1";
  if (!ANON_PHASE_BUILD_ENABLED) {
    trace.status = "unauthorized";
    trace.error_message = "anon_phase_build_off";
    return respond({ error: "disabled" }, 403);
  }

  const deviceId = typeof body.device_id === "string" ? body.device_id.trim().slice(0, 128) : "";
  if (!deviceId) return respond({ error: "device_id required" }, 400);
  const intake = body.intake;
  if (!intake || typeof intake !== "object") return respond({ error: "intake required" }, 400);
  const phase = sanitizeAnonPhase(body.phase);
  if (!phase) return respond({ error: "phase required" }, 400);

  // No IP known: null, so the IP caps are skipped rather than every such
  // request sharing one "unknown" bucket (the device and global caps hold).
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || null;
  trace.user_id = `anon:${deviceId.slice(0, 12)}`;
  trace.spans = { anon: true, prebuild: true };

  // The brief is built BEFORE a slot is reserved: nothing that can throw sits
  // between the reservation and the try below, so no row is left pending.
  const sane = sanitizeAnonIntake(intake as AnonIntake);
  // The limit from the session step, else a time written in the preferences
  // ("Home, 20 minutes"). None known: no limit, like a signed-in account with
  // none (the brief's 45-60 line is guidance for the model, not a cap).
  const capMinutes = sessionCap({ profileMinutes: sane.sessionMinutes, preferences: sane.routinePrefs });
  const message = buildAnonPhaseMessage(sane, phase, capMinutes);
  const { system: prompt } = buildSystemPrompt({ userContext: null, retrievedResearch: [], mode: "generate_plan" });
  const system = withLanguage(prompt, requestLanguage(body));

  // Fail closed, like the program route: the app builds after sign-up instead.
  const { data: gate, error: gateErr } = await admin.rpc("reserve_anon_phase_slot", {
    p_device_id: deviceId,
    p_ip: ip,
  });
  if (gateErr) {
    trace.status = "rate_limited";
    trace.error_message = `anon_phase_quota_err: ${gateErr.message}`.slice(0, 200);
    return respond({ error: "rate_check_failed" }, 429);
  }
  const row = Array.isArray(gate) ? gate[0] : gate;
  if (!row?.allowed) {
    trace.status = "rate_limited";
    trace.error_message = `anon_phase_limit: ${row?.reason ?? "unknown"}`;
    return respond({ error: "rate_limited", reason: row?.reason ?? "unknown" }, 429);
  }
  const slotId = row.slot_id as number | null;
  // A build that never reached the model gives its slot back. Once the model
  // has run, the row stays (the global cap counts every paid run) and is
  // marked ok or failed: a failed one no longer counts against the phone.
  const release = async () => {
    if (slotId == null) return;
    const { error } = await admin.rpc("release_anon_phase_slot", { p_slot_id: slotId });
    if (error) console.log("[ai-coach] anon phase slot release failed:", error.message);
  };
  const finish = async (ok: boolean) => {
    if (slotId == null) return;
    const { error } = await admin.rpc("finish_anon_phase_slot", { p_slot_id: slotId, p_ok: ok });
    if (error) console.log("[ai-coach] anon phase slot finish failed:", error.message);
  };

  let result: Awaited<ReturnType<typeof runGeneratePlan>>;
  let modelStarted = false;
  try {
    const rows = await loadExerciseCatalog(admin);
    const catalog = catalogFor(rows, null);
    // No account, so no saved list: their sign-up words are all there is.
    const shown = catalogFor(rows, kitFromWords(sane.routinePrefs), sane.routinePrefs ?? "");
    modelStarted = true;
    result = await runGeneratePlan(message, {
      call: makeTextCaller(),
      catalog,
      shown,
      system: system as unknown[],
      model: MODEL,
      // Passed straight through: the brief is never re-read for a limit.
      sessionMinutes: capMinutes,
      keepCardio: !!cardioAsk([sane.routinePrefs]),
      // No `typed`: what they wrote at sign-up is a standing preference, and
      // that does not beat a limit for an account either.
      limits: { words: [message], rows, kit: kitFromWords(sane.routinePrefs) },
    });
  } catch (e) {
    if (!modelStarted) await release();
    else await finish(false);
    trace.status = "internal_error";
    trace.error_message = `anon_phase_threw: ${String(e)}`.slice(0, 200);
    return respond({ error: "no_plan" }, 502);
  }

  trace.tool_calls.push("generate_plan");
  trace.input_tokens = result.usage.input_tokens || null;
  trace.output_tokens = result.usage.output_tokens || null;
  trace.cache_read_input_tokens = result.usage.cache_read_input_tokens || null;
  trace.cache_creation_input_tokens = result.usage.cache_creation_input_tokens || null;
  trace.spans = { ...trace.spans, pipeline_shape: "fanout", calls: result.calls, stages: result.stages };
  void logTokenUsage(admin, {
    pipeline: "coach",
    provider: "anthropic",
    model: MODEL,
    input_tokens: result.usage.input_tokens,
    output_tokens: result.usage.output_tokens,
    cache_read_tokens: result.usage.cache_read_input_tokens,
    cache_creation_tokens: result.usage.cache_creation_input_tokens,
    latency_ms: Date.now() - startedAtMs,
    status: result.plan ? "success" : "error",
    error_message: result.error?.slice(0, 200),
    metadata: { mode: "onboarding_phase1", anon: true, calls: result.calls },
  });

  if (!result.plan) {
    await finish(false);
    trace.status = "internal_error";
    trace.error_message = (result.error ?? "anon: no plan").slice(0, 200);
    return respond({ error: "no_plan" }, 502);
  }

  await finish(true);
  trace.status = "success";
  setTraceResponse(trace, result.plan.rationale ?? null);
  return respond({ plan: { name: "generate_plan", input: result.plan } }, 200);
}

/** What Drona knows about the user before the first word: user_context and the
 *  reads merged into it. The chat handler loads it on every turn; the food box
 *  only when it hands a message to the coach (foodBarCoach.ts). */
async function loadCoachContext(args: {
  userClient: SupabaseClient;
  admin: SupabaseClient;
  userId: string;
  trace: Pick<CoachTrace, "has_user_context">;
}) {
  const { userClient, admin, userId, trace } = args;
  // 4. Fetch pre-computed user_context (tier 1).
  let userContext: unknown = null;
  try {
    const { data, error } = await userClient.rpc("get_user_coach_context");
    if (!error) userContext = data ?? null;
    else console.log("[ai-coach] user-context RPC error:", error.message);
  } catch (e) {
    console.log("[ai-coach] user-context fetch threw:", String(e));
  }
  trace.has_user_context = userContext !== null;

  // Phase 4 goal-aware retrieval: surface user_profiles.goal from the
  // userContext blob so we can pass it into coach_search_research as
  // p_user_goal. The RPC boosts weighted_score 1.15× for papers whose
  // topic_tags overlap the goal's tag set (hypertrophy → 'hypertrophy',
  // 'muscle-growth', etc.). Null/'general' → no boost.
  const userGoal: string | null = (() => {
    if (!userContext || typeof userContext !== "object") return null;
    const profile = (userContext as Record<string, unknown>).profile;
    if (!profile || typeof profile !== "object") return null;
    const g = (profile as Record<string, unknown>).goal;
    return typeof g === "string" && g.length > 0 ? g : null;
  })();

  // 4b. The user's sticky per-exercise notes (user_exercise_notes, migration
  // 0076): "incline bench at 45 degrees", "left shoulder needs a longer
  // warmup". Standing instructions about how they train a movement, so a
  // generated workout that contradicts them reads as not listening.
  //
  // Fetched separately rather than folded into get_user_coach_context(): that
  // RPC is a heavier shared surface and this is a plain RLS-scoped select. The
  // result is merged into the userContext blob so the prompt builder needs no
  // new parameter. Best-effort — a failure just means the model plans without
  // them, exactly as it did before.
  try {
    const { data: noteRows, error: notesError } = await userClient
      .from("user_exercise_notes")
      .select("note, exercises(name)")
      .order("updated_at", { ascending: false })
      .limit(60);
    if (notesError) {
      console.log("[ai-coach] exercise-notes error:", notesError.message);
    } else if (noteRows?.length) {
      const exerciseNotes = (noteRows as Array<Record<string, any>>)
        .map((r) => ({ exercise: r?.exercises?.name, note: r?.note }))
        .filter((n) => typeof n.exercise === "string" && typeof n.note === "string");
      if (exerciseNotes.length > 0) {
        // Null userContext means guest/no-data; a notes-only context is still
        // worth passing, so seed an object rather than dropping them.
        if (!userContext || typeof userContext !== "object") userContext = {};
        (userContext as Record<string, unknown>).exercise_notes = exerciseNotes;
        // The flag is set above off the RPC alone; keep it honest now that a
        // notes-only context also counts as personalized data.
        trace.has_user_context = true;
      }
    }
  } catch (e) {
    console.log("[ai-coach] exercise-notes fetch threw:", String(e));
  }

  // Session length for this turn: user_profiles.session_minutes (onboarding
  // asks it), else a time written in training_preferences. A plan build holds
  // every session to it (sessionTime.ts); chat sees it as
  // user_context.session_minutes. Read on its own so a database without the
  // column (app before migration) changes nothing else in 4c.
  // Started here and awaited inside 4c, so it runs beside the notes read and
  // adds no round trip of its own.
  let profileSessionMinutes: number | null = null;
  let profilePreferences: string | null = null;
  const sessionMinutesRead = Promise.resolve(
    userClient.from("user_profiles").select("session_minutes").maybeSingle(),
  ).then(({ data, error }) =>
    !error && data && typeof data.session_minutes === "number" ? data.session_minutes : null
  ).catch(() => null); // no column yet: fall back to the free text
  // The units this person reads (userUnits.ts). On its own read for the same
  // reason: no column yet means metric, and nothing else changes.
  const unitsRead = Promise.resolve(
    userClient.from("user_profiles").select("unit_prefs").maybeSingle(),
  ).then(({ data, error }) => error ? null : unitsForContext(data?.unit_prefs)).catch(() => null);

  // Their equipment list (exerciseKit.ts), on its own read for the same reason.
  // undefined = it could not be read: work it out from their words, save nothing.
  const equipmentRead: Promise<Kit | undefined> = Promise.resolve(
    userClient.from("user_profiles").select("equipment").maybeSingle(),
  ).then(({ data, error }) => error || !data ? undefined : readKit(data.equipment)).catch(() => undefined);

  // 4c. Standing profile notes set at onboarding: injury_notes = physical /
  // medical things to train around, training_preferences = how they like to
  // train (equipment, favourite/avoided lifts, session length), and goals =
  // the complete training-goal selection. Same merge
  // pattern as 4b — a plain RLS-scoped select folded into the userContext blob
  // so the prompt builder needs no new parameter. Best-effort: a failure just
  // means the coach plans without them, exactly as it did before.
  try {
    let { data: profileNotes, error: pnError } = await userClient
      .from("user_profiles")
      .select("injury_notes, training_preferences, timezone, goals")
      .maybeSingle();
    if (pnError && ["42703", "PGRST204"].includes(pnError.code)
      && /\bgoals\b/i.test(pnError.message)) {
      // Keep injury constraints, preferences and local dates during rollout.
      const legacy = await userClient.from("user_profiles")
        .select("injury_notes, training_preferences, timezone").maybeSingle();
      profileNotes = legacy.data ? { ...legacy.data, goals: null } : null;
      pnError = legacy.error;
    }
    if (pnError) {
      console.log("[ai-coach] profile-notes error:", pnError.message);
    } else if (profileNotes) {
      const injuries =
        typeof profileNotes.injury_notes === "string" ? profileNotes.injury_notes.trim() : "";
      const prefs =
        typeof profileNotes.training_preferences === "string"
          ? profileNotes.training_preferences.trim()
          : "";
      const goals = Array.isArray(profileNotes.goals)
        ? profileNotes.goals.filter((g: unknown) => typeof g === "string" && Object.hasOwn(ANON_GOAL_LABEL, g))
        : [];
      if (injuries || prefs || goals.length) {
        if (!userContext || typeof userContext !== "object") userContext = {};
        const ctx = userContext as Record<string, unknown>;
        if (injuries) ctx.injury_notes = injuries;
        if (prefs) ctx.training_preferences = prefs;
        if (goals.length) ctx.goals = goals;
        trace.has_user_context = true;
      }
      profilePreferences = prefs || null;
      // The user's date, so "yesterday" and "on Monday" mean their days. Date
      // and weekday only: a clock time here would change the cached
      // user_context block every minute. Only set when we KNOW the zone; a
      // UTC guess stated as their date would be wrong for half the world.
      const tz = typeof profileNotes.timezone === "string" ? profileNotes.timezone : null;
      const today = isTimeZone(tz) ? todayFor({ timeZone: tz }) : null;
      if (tz && today) {
        if (!userContext || typeof userContext !== "object") userContext = {};
        (userContext as Record<string, unknown>).today = { date: today, weekday: weekdayOf(today), time_zone: tz };
      }
    }
  } catch (e) {
    console.log("[ai-coach] profile-notes fetch threw:", String(e));
  }
  profileSessionMinutes = await sessionMinutesRead;
  {
    const minutes = sessionCap({ profileMinutes: profileSessionMinutes, preferences: profilePreferences });
    if (minutes != null) {
      if (!userContext || typeof userContext !== "object") userContext = {};
      (userContext as Record<string, unknown>).session_minutes = minutes;
    }
    const units = await unitsRead;
    if (units) {
      if (!userContext || typeof userContext !== "object") userContext = {};
      (userContext as Record<string, unknown>).units = units;
    }
  }

  // 4e. The schedule: what the TODAY card offers today (daily_suggestions) and
  // the days planned by hand (planned_days, 20261209120000). Drona changes
  // them with change_schedule, so it has to see them. Only when 4c knows the
  // user's date, and best effort: a database without planned_days costs only
  // that list.
  let dailyPlan: Record<string, unknown> | null = null;
  try {
    const ctx = userContext as Record<string, unknown> | null;
    const todayDate = (ctx?.today as { date?: string } | undefined)?.date;
    if (ctx && todayDate) {
      const [cardRes, plannedRes, weekPlan] = await Promise.all([
        userClient.from("daily_suggestions").select("day, kind, resumes_on, routines(name)").eq("day", todayDate).maybeSingle(),
        userClient.from("planned_days").select("day, kind, workout, source, routines(name)").gte("day", todayDate).order("day").limit(28),
        readWeekPlan(admin, userId, todayDate),
      ]);
      if (cardRes.error) console.log("[ai-coach] today-card error:", cardRes.error.message);
      if (plannedRes.error) console.log("[ai-coach] planned-days error:", plannedRes.error.message);
      // The card's row names no routine ("new", or no row yet and no routines):
      // the TODAY card offers a day built from the user's own sessions. Read
      // them so Drona names the same day. Best effort, like the rest of 4e.
      let history: HistorySplit | null = null;
      let hasRoutines = false;
      const tz = (ctx?.today as { time_zone?: string } | undefined)?.time_zone;
      if (!cardRes.error && (!cardRes.data || cardRes.data.kind === "new") && tz) {
        try {
          const { data: own, error: rErr } = await userClient.from("routines")
            .select("id, name, created_at, routine_exercises(exercises(name, muscle_group, target_muscle, metric_type))")
            .order("created_at", { ascending: false });
          if (rErr) console.log("[ai-coach] own-routines error:", rErr.message);
          hasRoutines = !!rErr || (own ?? []).length > 0;
          if (!rErr && (cardRes.data || !hasRoutines)) {
            const since = new Date(Date.now() - 86 * 86_400_000).toISOString();
            const { data: rows, error: wErr } = await userClient.from("workouts")
              .select("name, routine_id, started_at, finished_at, created_at, workout_sets(completed, set_type, weight_kg, reps, duration_seconds, distance_m, order, exercises(name, muscle_group, target_muscle, category, metric_type))")
              .gte("started_at", since).order("started_at", { ascending: false }).limit(200);
            if (wErr) console.log("[ai-coach] history-split error:", wErr.message);
            // Days they set as rest keep their workout, as on the card.
            const rests = await userClient.from("planned_days").select("day, kind, source")
              .eq("user_id", userId).gte("day", addDaysISO(todayDate, -REST_DAYS_BACK)).lt("day", todayDate);
            if (rests.error) console.log("[ai-coach] rest-days error:", rests.error.message);
            // The user's wall clock, read as this runtime's local time (as
            // buildSuggestion does), so "today" is their day, not UTC's.
            const wall = (iso: string | null) => (iso ? wallClock(iso, tz) : null);
            const next = pickOwnDay(
              (rows ?? []).map((w: Record<string, unknown>) => ({
                ...w,
                started_at: wall(w.started_at as string | null),
                finished_at: wall(w.finished_at as string | null),
                created_at: wall(w.created_at as string | null),
              })),
              own ?? [],
              new Date(`${todayDate}T12:00:00`),
              restDaysOf(rests.data),
            );
            history = next && !next.routine ? next.split : null;
          }
        } catch (e) {
          console.log("[ai-coach] history-split threw:", String(e));
        }
      }
      dailyPlan = weekPlan?.story ?? null;
      const schedule = scheduleForContext(
        todayDate,
        cardRes.error ? null : cardRes.data,
        plannedRes.error ? null : plannedRes.data,
        history,
        hasRoutines,
        weekPlan ? weekForContext(todayDate, weekPlan.week, weekPlan.days, plannedRes.error ? null : plannedRes.data) : null,
      );
      if (schedule) ctx.schedule = schedule;
    }
  } catch (e) {
    console.log("[ai-coach] schedule fetch threw:", String(e));
  }

  // 4d. Fuel days (0139). Two reads, both best effort like 4c: a database
  // without the columns (or any failure) only means Drona plans without them.
  //   - the LIVE fuel days, from the profile: user_context.fuel_days
  //   - each program phase's PLANNED fuel days, added to user_context.program
  //     (get_user_coach_context lists phases without them). Without these,
  //     "Adjust with Drona" rebuilt every phase guessing its fuel days.
  // The active program id read here is reused by 4d' below.
  // undefined = not read (that block threw first); null = no active program.
  let activeProgramId: string | null | undefined = undefined;
  try {
    const { data: fuelRow, error: fuelError } = await userClient
      .from("user_profiles")
      .select("calorie_day_boosts")
      .maybeSingle();
    const fuel = fuelError ? [] : normalizeFuelDays(fuelRow?.calorie_day_boosts);
    if (fuelError) console.log("[ai-coach] fuel-days error:", fuelError.message);
    if (fuel.length > 0) {
      if (!userContext || typeof userContext !== "object") userContext = {};
      (userContext as Record<string, unknown>).fuel_days = fuelForPrompt(fuel);
      trace.has_user_context = true;
    }
    const ctx = userContext as Record<string, unknown> | null;
    // A goal the user set for today only (0151). user_context.nutrition.targets
    // is the lasting goal, so Drona needs to know today is different. Only when
    // 4c knows the user's date: a UTC guess would name the wrong day.
    const todayDate = (ctx?.today as { date?: string } | undefined)?.date;
    if (ctx && todayDate) {
      const { data: one, error: oneError } = await userClient
        .from("user_day_targets")
        .select("kcal, protein_g, carb_g, fat_g")
        .eq("day", todayDate)
        .maybeSingle();
      if (oneError) console.log("[ai-coach] day-target error:", oneError.message);
      else if (one) {
        ctx.today_goal_override = {
          calories: Number(one.kcal),
          ...(one.protein_g != null ? { protein_g: Number(one.protein_g) } : {}),
          ...(one.carb_g != null ? { carb_g: Number(one.carb_g) } : {}),
          ...(one.fat_g != null ? { fat_g: Number(one.fat_g) } : {}),
        };
      }
    }
    if (ctx && ctx.program && typeof ctx.program === "object") {
      const { data: active } = await userClient
        .from("coach_programs")
        .select("id")
        .eq("status", "active")
        .maybeSingle();
      activeProgramId = active?.id ?? null;
      if (active?.id) {
        const { data: rows, error: phaseFuelError } = await userClient
          .from("coach_program_phases")
          .select("seq, diet_fuel_days")
          .eq("program_id", active.id);
        if (phaseFuelError) console.log("[ai-coach] phase fuel-days error:", phaseFuelError.message);
        else if (rows) ctx.program = withPhaseFuelDays(ctx.program, rows);
      }
    }
  } catch (e) {
    console.log("[ai-coach] fuel-days fetch threw:", String(e));
  }

  // 4d'. Activity goals (20261018120000): each phase's step and cardio goals,
  // and this week's numbers from drona_week_facts on the current phase. Its own
  // reads, so a database without the columns costs only these keys, never the
  // fuel days above.
  try {
    const ctx = userContext as Record<string, unknown> | null;
    if (ctx && ctx.program && typeof ctx.program === "object") {
      // 4d already read it; read again only if that block threw first.
      const programId = activeProgramId !== undefined ? activeProgramId : (await userClient
        .from("coach_programs")
        .select("id")
        .eq("user_id", userId)
        .eq("status", "active")
        .maybeSingle()).data?.id ?? null;
      if (programId) {
        // THIS week's row only, by the user's own date (4c). Newest-first
        // would hand last week's numbers to the current phase right after
        // Monday, before the cron has written the new week. Read alongside
        // the phases, not after them.
        const todayDate = (ctx.today as { date?: string } | undefined)?.date;
        const weekStart = todayDate ? weekStartOf(todayDate) : null;
        const [phasesRes, weekRes] = await Promise.all([
          userClient
            .from("coach_program_phases")
            .select("seq, activity_steps_target, cardio_sessions_per_week")
            .eq("user_id", userId)
            .eq("program_id", programId),
          weekStart
            ? userClient
              .from("drona_week_facts")
              .select("a_as_of, a_steps_days, a_steps_days_met, a_cardio_sessions, r_steps_avg")
              .eq("user_id", userId)
              .eq("week_start", weekStart)
              .maybeSingle()
            : Promise.resolve(null),
        ]);
        if (phasesRes.error) console.log("[ai-coach] phase activity error:", phasesRes.error.message);
        else if (phasesRes.data && phasesRes.data.length > 0) {
          if (weekRes?.error) console.log("[ai-coach] week activity error:", weekRes.error.message);
          const week = weekRes && !weekRes.error ? weekRes.data : null;
          ctx.program = withPhaseActivity(ctx.program, phasesRes.data, week);
        }
      }
    }
  } catch (e) {
    console.log("[ai-coach] activity fetch threw:", String(e));
  }

  // 4d''. Phase metrics (20261022022018): what each phase is judged on, and
  // the current phase's weekly numbers. Its own reads, so a database without
  // the table (or the job columns) costs only these keys.
  try {
    const ctx = userContext as Record<string, unknown> | null;
    if (ctx && ctx.program && typeof ctx.program === "object") {
      const programId = activeProgramId !== undefined ? activeProgramId : (await userClient
        .from("coach_programs")
        .select("id")
        .eq("user_id", userId)
        .eq("status", "active")
        .maybeSingle()).data?.id ?? null;
      if (programId) {
        const [phasesRes, metricsRes] = await Promise.all([
          userClient
            .from("coach_program_phases")
            .select("id, seq, job_text")
            .eq("user_id", userId)
            .eq("program_id", programId),
          userClient
            .from("coach_program_phase_metrics")
            .select("phase_id, seq, is_hero, kind, ref, unit, direction, start_value, target_value, current_value, status, checked_at")
            .eq("user_id", userId)
            .eq("program_id", programId),
        ]);
        if (phasesRes.error) console.log("[ai-coach] phase job error:", phasesRes.error.message);
        else if (metricsRes.error) console.log("[ai-coach] phase metrics error:", metricsRes.error.message);
        else if (phasesRes.data && phasesRes.data.length > 0) {
          ctx.program = withPhaseMetrics(ctx.program, phasesRes.data, metricsRes.data ?? []);
        }
      }
    }
  } catch (e) {
    console.log("[ai-coach] phase metrics fetch threw:", String(e));
  }

  // 4e. What the coach carries between conversations (coach-enhancement plan,
  // Problem 2). Four RLS-scoped reads, in parallel, each best-effort and folded
  // into the userContext blob like 4b/4c so every mode sees them for free:
  //   memory               facts saved with remember_fact (coach_memory, 20260919023437)
  //   recent_plan_changes  the plan diary (plan_changes, 0123), one line each
  //   recent_coach_cards   the weekly cards and what the user did with them
  //   body_measurements    latest tape reading per site, with the change
  // Each read has its own try/catch: a missing table (a migration not yet
  // applied) costs that one key and nothing else. The shapes are built by
  // memory.ts so they stay compact; this block is on every turn's prompt.
  {
    const ctxOf = (): Record<string, unknown> => {
      if (!userContext || typeof userContext !== "object") userContext = {};
      return userContext as Record<string, unknown>;
    };
    const dayIso = (daysAgo: number) =>
      new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);

    await Promise.all([
      (async () => {
        try {
          const read = (cols: string) => userClient
            .from("coach_memory")
            .select(cols)
            .eq("status", "active")
            .order("updated_at", { ascending: false })
            .limit(60);
          // kind / expires_on come with migration 20261211120000; before it, the old columns.
          let { data, error } = await read("category, key, value, updated_at, kind, expires_on");
          if (error?.code === "42703") ({ data, error } = await read("category, key, value, updated_at"));
          if (error) return console.log("[ai-coach] memory read error:", error.message);
          // The person's own date when known (set above), else UTC's.
          const ctxToday = ((userContext as Record<string, unknown> | null)?.today as { date?: string } | undefined)?.date;
          const facts = memoryForContext((data ?? []) as unknown as MemoryRow[], ctxToday ?? new Date().toISOString().slice(0, 10));
          if (facts.length > 0) {
            ctxOf().memory = facts;
            trace.has_user_context = true;
          }
        } catch (e) {
          console.log("[ai-coach] memory read threw:", String(e));
        }
      })(),
      (async () => {
        try {
          const { data, error } = await userClient
            .from("plan_changes")
            .select("occurred_at, entity, action, changes, source, label")
            .gte("occurred_at", `${dayIso(60)}T00:00:00Z`)
            .order("occurred_at", { ascending: false })
            .limit(25);
          if (error) return console.log("[ai-coach] plan-changes read error:", error.message);
          const lines = planChangesForContext((data ?? []) as PlanChangeRow[]);
          if (lines.length > 0) ctxOf().recent_plan_changes = lines;
        } catch (e) {
          console.log("[ai-coach] plan-changes read threw:", String(e));
        }
      })(),
      (async () => {
        try {
          const { data, error } = await userClient
            .from("drona_cards")
            .select("week_start, kind, topic, title, status, summary")
            .order("week_start", { ascending: false })
            .limit(6);
          if (error) return console.log("[ai-coach] cards read error:", error.message);
          const cards = cardsForContext((data ?? []) as CardRow[]);
          if (cards.length > 0) ctxOf().recent_coach_cards = cards;
        } catch (e) {
          console.log("[ai-coach] cards read threw:", String(e));
        }
      })(),
      (async () => {
        try {
          const { data, error } = await userClient
            .from("body_measurements")
            .select("measured_on, site, value_cm")
            .gte("measured_on", dayIso(90))
            .order("measured_on", { ascending: false })
            .limit(400);
          if (error) return console.log("[ai-coach] measurements read error:", error.message);
          const summary = summarizeMeasurements((data ?? []) as MeasurementRow[]);
          if (summary) {
            ctxOf().body_measurements = summary;
            trace.has_user_context = true;
          }
        } catch (e) {
          console.log("[ai-coach] measurements read threw:", String(e));
        }
      })(),
    ]);
  }

  // 4f. What they can train with. The saved list, or for someone with none yet,
  // the one their sign-up answer, clear words and notes give. Only the plain
  // sign-up answer is saved (fromSignUpAnswer). Not clear = null: nothing is hidden.
  const savedKit = await equipmentRead;
  const kit: Kit = savedKit ?? kitFromWords(profilePreferences, (userContext as Record<string, unknown> | null)?.memory);
  if (kit) {
    if (!userContext || typeof userContext !== "object") userContext = {};
    (userContext as Record<string, unknown>).equipment = kit;
    if (savedKit === null && fromSignUpAnswer(profilePreferences, kit)) {
      keepAlive(Promise.resolve(
        userClient.from("user_profiles").update({ equipment: kit }).eq("clerk_user_id", userId).is("equipment", null),
      ).then(({ error }) => {
        if (error) console.log("[ai-coach] equipment save:", error.message.slice(0, 160));
      }));
    }
  }

  return { userContext, userGoal, profileSessionMinutes, profilePreferences, dailyPlan, kit };
}

/** The free tier's note, after every cached block. */
const FREE_TIER_BLOCK = {
  type: "text",
  text:
    "This user is on the free tier: 3 coach messages per day, and the "
    + "generate/refine tools are unavailable in this conversation. If they "
    + "ask for a new plan, a new workout, or plan changes, tell them "
    + "directly that weekly reprogramming and full plan generation are "
    + "part of Overload Pro, in one sentence, then still give them the "
    + "best coaching answer you can in prose. Never emit a full "
    + "multi-day plan as text.",
};

/**
 * ask_coach for one food box message (foodBarCoach.ts): the real chat brain,
 * run in this request. Nothing here touches the database or a model until the
 * box calls it. Null: the box has no ask_coach (the switch is off, or the
 * Connect plan, which has no Drona).
 *
 * A hand-off is a Drona message, so it uses a chat slot, like the same words
 * typed in chat.
 */
function makeFoodCoach(a: {
  userClient: SupabaseClient;
  admin: SupabaseClient;
  userId: string;
  freeTier: boolean;
  aiBlocked: boolean;
  body: Record<string, unknown>;
  recentTurns: FoodBarCoachDeps["recentTurns"];
  card: FoodBarCoachDeps["card"];
  today: FoodBarCoachDeps["today"];
  text: string;
  fbTrace: FoodBarTraceCollector;
  onStatus?: (label: string) => void;
  onAnswer?: () => void;
}): FoodBarCoach | null {
  if (FOOD_COACH === "off" || a.aiBlocked || !ANTHROPIC_API_KEY) return null;
  return makeFoodBarCoach({
    refuse: async () => {
      if (a.freeTier) {
        const { data, error } = await a.userClient.rpc("try_reserve_ai_coach_slot", { p_cap: FREE_CHAT_LIMIT });
        if (error) throw new Error(`chat_slot: ${error.message}`);
        const row = Array.isArray(data) ? data[0] : data;
        return row?.inserted ? null
          : `You have used your ${FREE_CHAT_LIMIT} free coach questions for today. You can still log food here, and Overload Pro lifts the limit.`;
      }
      const slot = await reserveProSlot((fn, x) => a.userClient.rpc(fn, x), "chat");
      if (slot.kind === "error") throw new Error(`chat_slot: ${slot.message}`);
      return slot.kind === "ok" ? null : "That is a lot of questions in a short time. Give me a few minutes, then ask again. You can still log food.";
    },
    prompt: async () => {
      const { userContext, dailyPlan } = await loadCoachContext({ ...a, trace: { has_user_context: null } });
      const leaned = LEAN_CHAT_CONTEXT ? leanUserContext(userContext, dailyPlan) : null;
      // The same flags the app's own chat sends, so both share one cached
      // prompt. What the food box cannot show is said after the cached part.
      const built = buildSystemPrompt({
        userContext: leaned ? leaned.summary : userContext,
        retrievedResearch: [], mode: "chat", freeTier: a.freeTier,
        richReplies: true, clipReplies: true, clipCards: true, formPictures: FORM_PICTURE && !!GEMINI_API_KEY,
        leanContext: LEAN_CHAT_CONTEXT, onDemand: LEAN_CHAT_CONTEXT && onDemandFor(CHAT_ON_DEMAND, a.userId),
        appActions: true, appActionsV2: true, appActionsV3: true, appActionsV4: true, appActionsV5: true, actionApprovalReceipts: false,
      });
      return {
        system: withLanguage(a.freeTier ? [...(built.system as unknown[]), FREE_TIER_BLOCK] : built.system as unknown[], requestLanguage(a.body)),
        tools: a.freeTier
          ? (built.tools as { name?: string }[]).filter((t) => !TERMINAL_TOOLS.has(t.name ?? ""))
          : built.tools as unknown[],
        packs: built.onDemand ?? null,
        held: leaned?.held ?? null,
      };
    },
    callModel: (b, ms) => callAnthropic(b, ms),
    runTool: (name, input, held) =>
      name === "draw_form_picture"
        ? Promise.resolve({ error: "No pictures in the food box. Explain it in words." })
        : executeTool(a.userClient, name, input, "chat", held),
    settings: { model: MODEL, max_tokens: CHAT_MAX_TOKENS, ...SONNET_SETTINGS },
    canShowCards: Array.isArray(a.body.supports) && (a.body.supports as unknown[]).includes(CLIENT_CAP_COACH_CARDS),
    canCreate: clientSupportsFoodCreate(a.body),
    recentTurns: a.recentTurns,
    card: a.card,
    today: a.today,
    typed: typeof a.body.typed_text === "string" ? { text: a.body.typed_text.trim().slice(0, USER_TEXT_MAX_CHARS), sent: a.text } : null,
    onStart: () => a.onStatus?.("Checking your numbers and plan"),
    onDone: (run) => {
      a.fbTrace.step({ src: "coach", tool: "ask_coach", result: run });
      // A refusal ("you have used your 3 questions") is words to read too.
      if (!run.error || run.error === "refused") a.onAnswer?.();
      if (run.turns === 0) return;
      void logTokenUsage(a.admin, {
        pipeline: "food_bar_coach",
        provider: "anthropic",
        model: MODEL,
        input_tokens: run.input_tokens,
        output_tokens: run.output_tokens,
        cache_read_tokens: run.cache_read_tokens,
        cache_creation_tokens: run.cache_creation_tokens,
        latency_ms: run.ms,
        status: run.ok ? "success" : "error",
        ...(run.error ? { error_message: run.error } : {}),
        metadata: { user_id: a.userId, request_id: a.fbTrace.requestId, turns: run.turns, tools: run.tools, card: run.card },
      });
    },
  });
}

// The food box module runs on this function's own settings (foodBar.ts). Here,
// after every constant it reads is set.
configureFoodBar({
  intentMode: FOOD_INTENT_MODE,
  anthropicApiKey: ANTHROPIC_API_KEY,
  parseModel: PARSE_MEAL_MODEL,
  agentModel: MODEL,
  jev: JEV_API_KEY ? { apiKey: JEV_API_KEY, timeoutMs: JEV_TIMEOUT_MS } : null,
  callAnthropic: (payload, timeoutMs) => callAnthropic(payload, timeoutMs),
  buildRecipe: FOOD_BUILD_RECIPE === "on",
});

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }

  // Keep-warm ping (pg_cron, every 4 min). Cold isolates were adding 1-2s to
  // the first parse someone pays for; a scheduled no-op keeps one resident.
  // Deliberately BEFORE auth and before the admin client: the point is to boot
  // the isolate, not to do work, and a ping must never touch the DB or logs.
  if (new URL(req.url).searchParams.get("warm") === "1") {
    return new Response(JSON.stringify({ ok: true, warm: true }), {
      headers: { "Content-Type": "application/json", ...CORS_HEADERS },
    });
  }

  const startedAtMs = Date.now();
  const trace = newTrace();
  const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const respond = async (body: unknown, status: number) => {
    trace.http_status = status;
    await recordTrace(admin, trace, startedAtMs);
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json", ...CORS_HEADERS },
    });
  };

  if (!ANTHROPIC_API_KEY) {
    trace.status = "internal_error";
    trace.error_message = "ANTHROPIC_API_KEY not configured";
    return respond({ error: trace.error_message }, 500);
  }

  // 1. Verify Clerk JWT
  const authHeader = req.headers.get("Authorization");
  const auth = await verifyClerkJwt(authHeader);
  console.log("[ai-coach] auth", JSON.stringify({ has_header: !!authHeader, reason: auth.reason }));

  if (!auth.sub) {
    // Anonymous onboarding plan (guest-first funnel) is the ONE path allowed
    // without a JWT. Peek the body: consuming it here is safe because this
    // branch returns, so the signed-in path's later req.json() is never
    // reached for anonymous requests.
    // Read through a byte cap (bodyLimit.ts): this runs before sign-in.
    const anonRead = await readJsonLimited(req);
    if (!anonRead.ok && anonRead.status === 413) {
      trace.status = "bad_request";
      trace.error_message = "body_too_large";
      return respond({ error: "Request too large" }, 413);
    }
    const anonBody: Record<string, unknown> =
      anonRead.ok && anonRead.value && typeof anonRead.value === "object" ? anonRead.value as Record<string, unknown> : {};
    // The wire name stays "onboarding_plan": every installed client sends it,
    // and renaming it would 400 them. What it returns is the program.
    if (anonBody && anonBody.mode === "onboarding_plan") {
      return handleAnonOnboardingProgram({ admin, body: anonBody, req, trace, startedAtMs, respond });
    }
    // Phase 1's workouts before sign-up: old app versions only.
    if (anonBody && anonBody.mode === "onboarding_phase1") {
      return handleAnonPhaseBuild({ admin, body: anonBody, req, trace, startedAtMs, respond });
    }
    // One change to the program from the plan reveal's Drona button.
    if (anonBody && anonBody.mode === "onboarding_edit") {
      return handleAnonProgramEdit({ admin, body: anonBody, req, trace, startedAtMs, respond });
    }
    trace.status = "unauthorized";
    trace.error_message = auth.reason;
    return respond({ error: "Unauthorized", debug: auth.reason }, 401);
  }
  trace.user_id = auth.sub;
  const userId = auth.sub;

  // 2. User-JWT client for the access gate, user_context fetch, and tools.
  const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authHeader! } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // 2.5 Parse the body ONCE, up front. parse_meal branches here so it runs
  // for ANY signed-in user: AI food logging is not behind the paid Drona
  // gate, only behind a valid JWT + its own rate bucket (a cooldown for paid,
  // FREE_PARSE_LIMIT/day free — the handler does its own tier check). It
  // must therefore branch BEFORE the chat access gate below.
  // Coach chat parses the same body here and reuses it (body.messages).
  // Read through a byte cap (bodyLimit.ts), so one huge body cannot fill the
  // worker before any check runs. Two photos fit (about 5.4 MB).
  const bodyRead = await readJsonLimited(req);
  if (!bodyRead.ok) {
    trace.status = "bad_request";
    trace.error_message = bodyRead.status === 413 ? "body_too_large" : "invalid JSON body";
    return respond({ error: bodyRead.status === 413 ? "Request too large" : "Invalid JSON body" }, bodyRead.status);
  }
  if (!bodyRead.value || typeof bodyRead.value !== "object") {
    trace.status = "bad_request";
    trace.error_message = "invalid JSON body";
    return respond({ error: "Invalid JSON body" }, 400);
  }
  const body = bodyRead.value as { messages?: { role: string; content: string }[] };

  // What they said is kept NOW: a limit, a paywall, a failed model or a closed
  // app further down must not lose it (userInputs.ts).
  const said = inputOf(body);
  if (said) keepAlive(saveUserInput(admin, { traceId: trace.id, userId, input: said }));

  if ((body as Record<string, unknown>).mode === "parse_meal") {
    return await handleParseMealRequest({
      admin,
      userClient,
      trace,
      userId,
      startedAtMs,
      body: body as Record<string, unknown>,
      respond,
    });
  }

  // The trace of a refused message says what was refused, and from where. The
  // full rules further down (step 5) set both again for a turn that runs.
  if (said) {
    trace.mode = said.place === "change_today" ? "chat" : said.place;
    setTraceUserMessage(trace, said.words);
  }

  // 3. Drona access gate. Reads the user's current state via
  // get_coach_access_status() — paid / trialing / free (migration 0088).
  //
  // paid and trialing pass with the full toolkit and the cooldown, no daily cap. free
  // passes too, but metered (FREE_CHAT_LIMIT) and chat-only: any generate /
  // refine / discuss mode is a Pro feature and 402s here, BEFORE the
  // rate-limit insert below, so a denied Pro request never burns one of the
  // user's 3 free slots. Only unknown/unauthenticated states are locked out.
  let freeTier = false;
  // A free user's one free phase-1 build (see the claim below). It runs with
  // the Pro prompt and toolkit and does not spend a chat message.
  let freePhaseBuild = false;
  // A refine turn on that free build while it is still an unsaved draft (see
  // the claim below). Runs like the build: Pro prompt and toolkit, no chat slot.
  let freePhaseRefine = false;
  // A turn of the free user's one free goal plan: the onboarding build, or a
  // turn of the Goal screen's program chat (see the claim below). Runs like
  // the phase build: Pro prompt and toolkit, no chat slot.
  let freeGoalTurn = false;
  try {
    const { data: accessData, error: accessErr } = await userClient.rpc(
      "get_coach_access_status",
    );
    if (accessErr) {
      // Treat as no access — fail-closed. The error is logged for diagnosis.
      console.log("[ai-coach] access status rpc error:", accessErr.message);
      trace.status = "internal_error";
      trace.error_message = `access_status_failed: ${accessErr.message}`;
      return respond({ error: "Access check failed" }, 500);
    }
    const state = (accessData as { state?: string } | null)?.state ?? "unauthenticated";
    if (state !== "paid" && state !== "trialing" && state !== "free") {
      trace.status = "unauthorized";
      trace.error_message = `no_drona_access:${state}`;
      return respond(
        { error: "drona_access_required", state, details: accessData },
        402,
      );
    }
    freeTier = state === "free";
    // Connect has no Drona in the app: no chat, and none of the free builds
    // below. Refused before any claim RPC and before a chat slot is reserved.
    if (aiBlocked(accessData)) {
      trace.status = "unauthorized";
      trace.error_message = "connect_no_ai";
      return respond(connectRefusal(String((body as { mode?: unknown }).mode ?? "chat")), 402);
    }
    if (freeTier) {
      // Peek at the requested mode (fully resolved later, same rules): an
      // explicit non-chat mode or any force_tool means a generate / refine /
      // discuss flow, which is Pro-only.
      // 'live_workout' is chat, not a Pro flow: it's the coach sheet opened
      // from a session in progress. Its extra tool edits the workout the user
      // is standing in the middle of — that's core logging, not programming —
      // so it stays on the free tier's metered messages alongside plain chat.
      const peekMode = (body as { mode?: unknown }).mode;
      const peekForce = (body as { force_tool?: unknown }).force_tool;
      const wantsProFlow =
        (typeof peekMode === "string" && peekMode !== "chat" && peekMode !== "live_workout")
        || typeof peekForce === "string";
      // The one exception: a free user's first "Build phase 1" runs as Pro,
      // once, so they see what building a phase does. freePhaseBuildCandidate
      // says which requests may ask (refine/discuss stay Pro), and the RPC
      // decides whether it is phase 1 and still unspent. An RPC error falls
      // through to the paywall, same as before this existed.
      const peekPhaseId = freePhaseBuildCandidate(body);
      if (wantsProFlow && peekPhaseId !== null) {
        const { data: claimData, error: claimErr } = await userClient.rpc(
          "try_claim_free_phase_build",
          { p_phase_id: peekPhaseId },
        );
        const claim = (Array.isArray(claimData) ? claimData[0] : claimData) as
          | { allowed?: boolean; reason?: string }
          | null;
        if (claimErr) console.log("[ai-coach] free phase build claim error:", claimErr.message);
        if (!claimErr && claim?.allowed) {
          freePhaseBuild = true;
          freeTier = false;
          trace.spans = { ...(trace.spans ?? {}), free_phase_build: claim.reason ?? "claimed" };
        }
      }
      // The draft phase 1 that build made can be talked over with Drona before
      // Save (mode 'refine_plan', a few turns). freePhaseRefineCandidate says
      // which requests may ask; the RPC checks it is this user's claimed,
      // still-unsaved phase 1 with turns left. An RPC error falls through to
      // the paywall, same as the build.
      const refinePhaseId = freePhaseRefineCandidate(body);
      if (wantsProFlow && !freePhaseBuild && refinePhaseId !== null) {
        const { data: refineData, error: refineErr } = await userClient.rpc(
          "try_claim_free_phase_refine",
          { p_phase_id: refinePhaseId },
        );
        const refine = (Array.isArray(refineData) ? refineData[0] : refineData) as
          | { allowed?: boolean; reason?: string }
          | null;
        if (refineErr) console.log("[ai-coach] free phase refine claim error:", refineErr.message);
        if (!refineErr && refine?.allowed) {
          freePhaseRefine = true;
          freeTier = false;
          trace.spans = { ...(trace.spans ?? {}), free_phase_refine: refine.reason ?? "refine" };
        }
      }
      // One free goal plan per account, for life: the onboarding build plus a
      // few turns of the Goal screen's program chat. freeGoalTurnKind says
      // which requests may ask; the RPC counts them. An RPC error (or the
      // migration not applied yet) falls through to the paywall.
      const goalKind = freeGoalTurnKind(body);
      if (wantsProFlow && !freePhaseBuild && !freePhaseRefine && goalKind !== null) {
        const { data: goalData, error: goalErr } = await userClient.rpc(
          "try_claim_free_goal_turn",
          { p_kind: goalKind },
        );
        const goal = (Array.isArray(goalData) ? goalData[0] : goalData) as
          | { allowed?: boolean; reason?: string }
          | null;
        if (goalErr) console.log("[ai-coach] free goal turn claim error:", goalErr.message);
        if (!goalErr && goal?.allowed) {
          freeGoalTurn = true;
          freeTier = false;
          trace.spans = { ...(trace.spans ?? {}), free_goal_turn: goal.reason ?? goalKind };
        } else if (!goalErr && goal?.reason) {
          trace.spans = { ...(trace.spans ?? {}), free_goal_turn: goal.reason };
        }
      }
      if (wantsProFlow && !freePhaseBuild && !freePhaseRefine && !freeGoalTurn) {
        trace.status = "unauthorized";
        trace.error_message = `pro_required:${String(peekMode ?? peekForce)}`;
        return respond(
          { error: "pro_required", state: "free", feature: String(peekMode ?? peekForce) },
          402,
        );
      }
    }
  } catch (e) {
    console.log("[ai-coach] access status check threw:", String(e));
    trace.status = "internal_error";
    trace.error_message = `access_status_threw: ${String(e).slice(0, 200)}`;
    return respond({ error: "Access check failed" }, 500);
  }

  // 3.5 Rate limit. Free gets FREE_CHAT_LIMIT per rolling 24h and a 402
  // (upgrade sheet) instead of a 429 (retry-later toast) when spent.
  // Enforcement goes through the atomic try_reserve_ai_coach_slot RPC
  // (migration 0089): the old count-then-insert pattern was race-able at
  // cap=3, which turned the free tier's daily cap into a
  // couple-of-concurrent-requests bypass. The RPC serializes concurrent slots
  // per user via advisory lock, so a burst reads a consistent count and only
  // ever inserts once past the cap. Called via userClient (Clerk JWT) since
  // the RPC reads current_clerk_user_id(); the resulting row is written under
  // the service role indirectly through security-definer.
  // Paid/trialing have no daily stop, only a cooldown against bursts far past
  // normal use (_shared/aiCooldown.ts), same lock, same table.
  // The free phase-1 build skips this: its own claim (max 3 tries, once per
  // account) is the limit, and it must not eat one of the 3 free messages.
  // Its refine turns skip it the same way (their own cap is in the RPC), and
  // so do the free goal plan's turns (try_claim_free_goal_turn is their cap).
  if (freeTier) {
    const { data: slotData, error: slotErr } = await userClient
      .rpc("try_reserve_ai_coach_slot", { p_cap: FREE_CHAT_LIMIT });
    if (slotErr) {
      trace.status = "internal_error";
      trace.error_message = `rate_limit_check_failed: ${slotErr.message}`;
      return respond({ error: "Rate limit check failed" }, 500);
    }
    const slotRow = Array.isArray(slotData) ? slotData[0] : slotData;
    if (!slotRow?.inserted) {
      const count = Number(slotRow?.current_count ?? 0);
      trace.status = "unauthorized";
      trace.error_message = `free_cap_hit: count=${count} cap=${FREE_CHAT_LIMIT}`;
      return respond(
        {
          error: "free_cap_hit",
          state: "free",
          feature: "chat",
          messages_today: count,
          daily_limit: FREE_CHAT_LIMIT,
        },
        402,
      );
    }
  } else if (!freePhaseBuild && !freePhaseRefine && !freeGoalTurn) {
    const slot = await reserveProSlot((fn, args) => userClient.rpc(fn, args), "chat");
    if (slot.kind === "error") {
      trace.status = "internal_error";
      trace.error_message = `rate_limit_check_failed: ${slot.message}`;
      return respond({ error: "Rate limit check failed" }, 500);
    }
    if (slot.kind === "cooldown") {
      trace.status = "rate_limited";
      trace.error_message = `cooldown:${slot.reason} count=${slot.count} wait=${slot.retryAfterSeconds}s`;
      return respond(cooldownBody("chat", slot), 429);
    }
    if (slot.kind === "legacy_cap") {
      trace.status = "rate_limited";
      trace.error_message = `count=${slot.count} cap=${slot.cap}`;
      const retryAfter = await legacyRetryAfterSeconds(admin, "ai_coach_rate_limit", userId);
      return respond({ error: "Rate limit exceeded", retry_after_seconds: retryAfter }, 429);
    }
  }

  // 4. Everything Drona knows about this user (loadCoachContext).
  const { userContext, userGoal, profileSessionMinutes, profilePreferences, dailyPlan, kit } =
    await loadCoachContext({ userClient, admin, userId, trace });

  // 5. Validate messages (body was parsed once above, before the rate gate)
  const incomingMessages = body.messages;
  if (!Array.isArray(incomingMessages) || incomingMessages.length === 0) {
    trace.status = "bad_request";
    trace.error_message = "messages must be a non-empty array";
    return respond({ error: trace.error_message }, 400);
  }

  trace.message_count = incomingMessages.length;
  // Which cards of this chat were tapped: a note for the model only, never
  // part of the user's words (cardNotes.ts).
  const cardsShown = cardsNote((body as { cards?: unknown }).cards);
  const lastUser = [...incomingMessages].reverse().find((m) => m.role === "user");
  // The app wrote the last user turn (a topic chat's hidden context, or the
  // workout recap a review opens on): Drona speaks first and the user has said
  // nothing yet. Left out of the preview and the memory catch, so the word
  // facts and the nightly sweep never read app text as the user's words.
  // Client-asserted, so never a trust signal: setting it on a typed message
  // only drops that user's own turn from their own memory and preview.
  // Words typed in the dashboard's "change today" box ride inside such a turn:
  // those are theirs, and are kept on their own ("my knee hurts, not legs").
  const openedByApp = (body as { opened_by_app?: unknown }).opened_by_app === true;
  const theirWords = openedByApp ? boxWords(lastUser?.content) : typeof lastUser?.content === "string" ? lastUser.content : null;
  setTraceUserMessage(trace, theirWords);
  if (theirWords != null) FULL_USER_TEXT.set(trace, theirWords);
  const turnKit = requestKit(kit, theirWords);
  if (turnKit) {
    KIT_STATE.set(trace, {
      kit: turnKit,
      // Every message of the chat: "pull-ups please" may be three turns back.
      words: [profilePreferences, ...incomingMessages.filter((m) => m.role === "user").map((m) => typedPart(m.content))].filter(Boolean).join("\n"),
      rows: () => loadExerciseCatalog(admin),
      sentBack: false,
    });
  }

  // Generate-flow routing (Phase 2.5): client sets `force_tool` to one of
  // 'generate_workout' | 'generate_plan'. We narrow the toolkit to that
  // single terminal tool and force tool_choice on it.
  //
  // Refine-flow routing: client sets `mode` to 'refine_workout' |
  // 'refine_plan'. We expose the read toolkit AND the matching terminal
  // tool. tool_choice is auto by default — the model decides whether to
  // chat (probing priorities) or emit the refined structured output. The
  // confirmation gate is enforced by REFINE_BEHAVIOR in the system prompt.
  //
  // Escape hatch: in refine mode the client MAY ALSO send `force_tool` to
  // force the terminal tool on the next turn. This is used when the
  // client detects an affirmative user reply (e.g. "yes, go ahead") and
  // wants to guarantee the model emits structured output instead of
  // writing the workout as text. The terminal tool is part of the refine
  // toolkit, so tool_choice can name it.
  //
  // Resolved BEFORE retrieval because the retrieval block below reads `mode`
  // (it skips the Voyage embed for generate_plan). Declaring `mode` after
  // that use put it in the temporal dead zone and threw a ReferenceError on
  // every signed-in coach turn — an uncaught 500 the client surfaced as the
  // generic "Something broke on my end."
  const rawForceTool = (body as { force_tool?: unknown }).force_tool;
  const forceTool: 'generate_workout' | 'generate_plan' | 'generate_program' | null =
    rawForceTool === 'generate_workout' || rawForceTool === 'generate_plan' || rawForceTool === 'generate_program'
      ? rawForceTool
      : null;
  const rawMode = (body as { mode?: unknown }).mode;
  const explicitMode: 'chat' | 'refine_workout' | 'refine_plan' | 'discuss_workout' | 'discuss_plan' | 'discuss_program' | 'refine_program' | 'live_workout' | null =
    rawMode === 'chat'
    || rawMode === 'refine_workout' || rawMode === 'refine_plan'
    || rawMode === 'discuss_workout' || rawMode === 'discuss_plan'
    || rawMode === 'discuss_program' || rawMode === 'refine_program'
    || rawMode === 'live_workout'
      ? rawMode
      : null;
  // Resolution order: explicit `mode` wins, otherwise derive from
  // `force_tool` (back-compat with existing generate flows that only send
  // force_tool), otherwise default to 'chat'.
  const mode: 'chat' | 'generate_workout' | 'generate_plan' | 'refine_workout' | 'refine_plan' | 'discuss_workout' | 'discuss_plan' | 'generate_program' | 'discuss_program' | 'refine_program' | 'live_workout' =
    explicitMode ?? forceTool ?? 'chat';
  // The first user turn of a plan chat is the app's recap or opener, not their words.
  if (mode.startsWith("refine_") || mode.startsWith("discuss_")) {
    PLAN_WORDS.set(trace, incomingMessages.filter((m) => m.role === "user").slice(1).map((m) => typedPart(m.content)));
  }
  // Cross-mode compatibility check: only honor force_tool when the tool
  // is actually exposed in the resolved mode's toolkit. Refine and discuss
  // modes both include the matching generate tool, so they can force it;
  // mismatched combos (refine_workout + generate_plan, etc.) get dropped
  // to null rather than producing an Anthropic 400. Explicit `mode: 'chat'`
  // exposes no generate_* tool, so a force_tool there must be dropped too —
  // otherwise `{ mode: 'chat', force_tool: 'generate_plan' }` would send a
  // tool_choice for a tool that isn't in `tools` (400). The program modes
  // (discuss_program / refine_program) expose generate_program, so they may
  // force it — a resolved `mode === 'generate_program'` never happens because
  // it is not an explicitMode value; program creation always routes through a
  // discuss/refine program mode.
  const forceToolAllowed =
    !forceTool
    || (mode === 'generate_workout' && forceTool === 'generate_workout')
    || (mode === 'generate_plan' && forceTool === 'generate_plan')
    || (mode === 'refine_workout' && forceTool === 'generate_workout')
    || (mode === 'refine_plan' && forceTool === 'generate_plan')
    || (mode === 'discuss_workout' && forceTool === 'generate_workout')
    || (mode === 'discuss_plan' && forceTool === 'generate_plan')
    || (mode === 'generate_program' && forceTool === 'generate_program')
    || (mode === 'discuss_program' && forceTool === 'generate_program')
    || (mode === 'refine_program' && forceTool === 'generate_program');
  const effectiveForceTool: 'generate_workout' | 'generate_plan' | 'generate_program' | null =
    forceToolAllowed ? forceTool : null;

  // 6. Retrieval (Phase 2.2): embed last user message, look up top-k research
  //    via the weighted-similarity RPC. Non-fatal — if Voyage or the RPC
  //    fails, the coach falls back to user_context + core_principles.
  let retrievedResearch: Array<{
    id: string; title: string; authors: string[]; year?: number; url?: string;
    practical_takeaway: string; trust_score?: number;
  }> = [];
  // Fan-out generate_plan never consumes retrieved research: the skeleton /
  // fill / rationale prompts build from the catalog and the user's own data,
  // and the plan output has no citation field. Running the Voyage embed +
  // similarity search anyway put a cold ~340ms+ Voyage call on the critical
  // path of every plan for nothing. Skip it here; chat/refine/discuss still
  // retrieve as before.
  if (mode === "generate_plan") {
    trace.retrieval_status = "skipped_generate_plan";
  } else if (!VOYAGE_API_KEY) {
    trace.retrieval_status = "skipped_no_voyage_key";
  } else if (!lastUser?.content) {
    trace.retrieval_status = "skipped_empty_message";
  } else {
    // An app-opened chat (opened_by_app) retrieves on its hidden context turn
    // on purpose: it names the topic. It is long, so the rewrite hop turns it
    // into one search question and the marker line never reaches the embedding.
    const retrievalQuery = await buildRetrievalQuery(lastUser.content, trace, admin);
    const queryEmbedding = await embedQuery(retrievalQuery, admin, userId);
    if (!queryEmbedding) {
      trace.retrieval_status = "embed_failed";
    } else {
      try {
        const { data, error } = await userClient.rpc("coach_search_research", {
          p_query_embedding: JSON.stringify(queryEmbedding),
          p_top_k: RETRIEVAL_TOP_K,
          p_floor: RETRIEVAL_FLOOR,
          // Phase 4: hypertrophy/strength/fat_loss/endurance/general
          // → boost weighted_score 1.15× when topic_tags match the goal.
          p_user_goal: userGoal,
        });
        if (error) {
          trace.retrieval_status = `rpc_error: ${error.message}`.slice(0, 200);
          console.log("[ai-coach] retrieval RPC error:", error.message);
        } else if (Array.isArray(data)) {
          retrievedResearch = data.map((r: Record<string, unknown>) => ({
            id: String(r.id),
            title: String(r.title),
            authors: Array.isArray(r.authors) ? (r.authors as string[]) : [],
            year: r.year ? Number(r.year) : undefined,
            url: r.url ? String(r.url) : undefined,
            practical_takeaway: String(r.practical_takeaway ?? ""),
            trust_score: r.trust_score ? Number(r.trust_score) : undefined,
          }));
          trace.retrieved_doc_ids = retrievedResearch.map((r) => r.id);
          trace.retrieval_status = retrievedResearch.length > 0 ? "ok" : "no_matches";
          console.log(
            `[ai-coach] retrieved ${retrievedResearch.length} research entries`,
          );
        } else {
          trace.retrieval_status = "unexpected_response_shape";
        }
      } catch (e) {
        trace.retrieval_status = `threw: ${String(e)}`.slice(0, 200);
        console.log("[ai-coach] retrieval threw:", String(e));
      }
    }
  }

  // The client says which drawn blocks it can show (ui: ["blocks_v1"]). An
  // older app sends nothing and keeps getting plain markdown.
  const clientUi = (body as { ui?: unknown }).ui;
  // Talk mode: a spoken turn gets Haiku, a short-reply instruction and no
  // drawn blocks (voiceTurn.ts). Nothing on screen is read out.
  const voiceTurn = isVoiceTurn(body, mode, forceTool);
  const turnModel = voiceTurn ? VOICE_MODEL : MODEL;
  const actionApprovalReceipts = !voiceTurn && Array.isArray(clientUi) && clientUi.includes("action_approval_receipts_v1");
  const appActionsV5 = !voiceTurn && Array.isArray(clientUi) && clientUi.includes("app_actions_v5");
  const appActionsV4 = !voiceTurn && Array.isArray(clientUi) && clientUi.includes("app_actions_v4");
  const appActionsV3 = !voiceTurn && Array.isArray(clientUi) && clientUi.includes("app_actions_v3");
  const appActionsV2 = !voiceTurn && Array.isArray(clientUi) && clientUi.includes("app_actions_v2");
  const appActions = !voiceTurn && Array.isArray(clientUi) && clientUi.includes("app_actions_v1");
  const richReplies = !voiceTurn && Array.isArray(clientUi) && clientUi.includes("blocks_v1");
  // Options the app draws as taps (ui: choices_v1); never read out on a spoken turn.
  const choiceReplies = richReplies && clientUi.includes("choices_v1");
  // Form clips for exercises Drona names (ui: ["clips_v1"]); never on a spoken turn.
  const clipReplies = !voiceTurn && Array.isArray(clientUi) && clientUi.includes("clips_v1");
  // ui clips_v2: every named exercise gets a card, with or without a clip.
  const clipCards = clipReplies && clientUi.includes("clips_v2");
  // Only a streamed turn can wait for a picture and place it in the reply.
  const formPictures = clipReplies && clientUi.includes("pictures_v1") && FORM_PICTURE && !!GEMINI_API_KEY
    && (body as { stream?: unknown }).stream === true;
  // Chat sends the short summary; the held sections answer coach_get_user_details.
  // userContext itself stays whole for everything after this point.
  const leanContext = LEAN_CHAT_CONTEXT && mode === "chat";
  const leaned = leanContext ? leanUserContext(userContext, dailyPlan) : null;
  const leanHeld: HeldSections | null = leaned?.held ?? null;
  // Rules and tools few messages need wait until Drona loads them
  // (onDemandTools.ts). Never on a spoken turn (it has no card tools worth a
  // second step) or one that must end in a named tool.
  const toolsOnDemand = leanContext && !voiceTurn && !forceTool && onDemandFor(CHAT_ON_DEMAND, userId);
  let { system, tools, onDemand: onDemandPacks = null } = buildSystemPrompt({
    userContext: leaned ? leaned.summary : userContext,
    retrievedResearch, mode, freeTier, richReplies, choiceReplies, clipReplies, clipCards, formPictures, leanContext, onDemand: toolsOnDemand, appActions, appActionsV2, appActionsV3, appActionsV4, appActionsV5, actionApprovalReceipts,
  });
  // Free tier is chat-only: strip the terminal generation tools (plan /
  // workout emission is Pro) and tell Drona so it answers in coach voice
  // instead of attempting a tool that isn't there. Appended AFTER the
  // existing system blocks so the prompt-cache prefix is unchanged. The gate
  // above already 402s explicit generate/refine/discuss modes; this covers
  // the model spontaneously reaching for the tools inside plain chat.
  if (freeTier) {
    tools = (tools as { name?: string }[]).filter(
      (t) => !TERMINAL_TOOLS.has(t.name ?? ""),
    ) as typeof tools;
    system = [
      ...(system as unknown[]),
      FREE_TIER_BLOCK,
    ] as typeof system;
  }
  // After every cached block, so the prompt-cache prefix is unchanged.
  system = withLanguage(system, requestLanguage(body));
  if (voiceTurn) system = withVoiceBlock(system) as typeof system;
  trace.model = turnModel;
  // Record the resolved mode on EVERY turn. This was previously assigned only
  // in handleFanoutPlan ("generate_plan") and the onboarding path
  // ("onboarding_plan"), so chat, live_workout and all six discuss/refine
  // modes landed in coach_traces as mode=null — 330 of 330 rows over 45 days.
  // Program chat was therefore impossible to measure separately, which is
  // exactly the question we could not answer when timeouts were reported.
  trace.mode = mode;
  // Which prompt this turn ran with, so the two can be compared in coach_traces.
  if (onDemandPacks) trace.spans = { ...(trace.spans ?? {}), tools_on_demand: true };

  // ── Fan-out plan generation ─────────────────────────────────────────────
  // A fresh generate_plan (NOT refine/discuss, which are conversational and
  // must keep the tool loop) is served by the fan-out pipeline instead of one
  // forced tool call. Measured on tools/plan-eval, 18 runs each:
  //   baseline p50 29.3s / p95 39.9s   fanout p50 11.8s / p95 15.9s
  // both 18/18 on the deterministic gate, with fan-out showing FEWER
  // cross-day exercise repeats (6/18 runs vs 9/18).
  //
  // The client contract is unchanged: the same `structured` payload lands on
  // the same SSE event, and the same `structured` field on the JSON response.
  // Streaming clients additionally get `plan_skeleton` and `plan_day` events
  // they may ignore.
  if (PLAN_FANOUT_ENABLED && mode === 'generate_plan' && effectiveForceTool === 'generate_plan') {
    return await handleFanoutPlan({
      admin, trace, userId, startedAtMs, respond,
      system: system as unknown[],
      userMessage: lastUser?.content ?? "",
      sessionMinutes: sessionCap({
        profileMinutes: profileSessionMinutes,
        preferences: profilePreferences,
        request: typeof lastUser?.content === "string" ? lastUser.content : null,
      }),
      stream: (body as { stream?: unknown }).stream === true,
      userClient,
      kit,
      preferences: profilePreferences,
      injuries: ((userContext as Record<string, unknown> | null)?.injury_notes as string | undefined) ?? null,
    });
  }

  // After the fan-out branch on purpose: fan-out adds its own catalog block,
  // and two would double the input and the cache markers.
  if (CATALOG_MODES.has(mode ?? "")) {
    system = withExerciseCatalog(system, catalogFor(await loadExerciseCatalog(admin), turnKit)) as typeof system;
  }

  // Photos and PDFs on the message being sent (chatAttachments.ts). None:
  // exactly today's request. They ride only on the last user turn, before
  // its words, and are never kept or traced.
  const attachGate = readChatAttachments(body as Record<string, unknown>, mode);
  if (attachGate.kind === "bad") {
    trace.status = "bad_request";
    trace.error_message = `attachment_${attachGate.error}`;
    return respond({ error: attachRefusal(attachGate.error) }, 400);
  }
  const attachedFiles = attachGate.kind === "files" ? attachGate.files : [];
  if (attachedFiles.length > 0) {
    // Kinds and sizes only. Not on the trace row: it is inserted as is, and
    // a key with no column would fail the insert.
    console.log("[ai-coach] chat attachments:", JSON.stringify(attachmentTraceView(attachedFiles)));
  }

  // ── Streaming branch (Phase 2.6) ────────────────────────────────────────
  // Client opts in via `stream: true` in the request body. We return an SSE
  // response and the tool-use loop runs in a fire-and-forget IIFE, writing
  // text deltas, tool-call status, and a final `done` event with citations.
  const streamMode = (body as { stream?: unknown }).stream === true;
  if (streamMode) {
    const initialConversation: AnthropicMessage[] = withCardsNote(withAttachments(incomingMessages.map((m) => ({
      role: m.role as "user" | "assistant",
      // A past picture goes back as what it showed, never as its fence.
      content: m.role === "assistant" ? hidePictures(m.content) : m.content,
    })), attachedFiles), cardsShown) as AnthropicMessage[];
    const { response: sseResponse, sse } = createSSEResponse();

    // Pick the right output budget. Multi-day plans easily push 2k+ tokens
    // of JSON tool input — leaving this at CHAT_MAX_TOKENS makes plan
    // generation silently fail at the cap. Refine modes use the same
    // generate-sized budget because a refine session ends with an emission
    // of the matching terminal tool, which carries the same JSON payload
    // as a fresh generate — even though the back-and-forth chat turns are
    // short (Anthropic bills actual output, so the larger ceiling is free
    // when unused).
    // live_workout gets the generate-sized budget for the same reason as
    // refine: the turn may end in a structured tool call, and a payload
    // truncated at the cap is an outright failure rather than a short answer.
    // Its actual turns are the shortest of any mode, so the ceiling is free.
    const maxTokens =
      forceTool === 'generate_program' || mode === 'refine_program' || mode === 'discuss_program'
        ? GENERATE_PROGRAM_MAX_TOKENS
        : forceTool === 'generate_plan' || mode === 'refine_plan' || mode === 'discuss_plan'
        ? GENERATE_PLAN_MAX_TOKENS
        : forceTool === 'generate_workout' || mode === 'refine_workout' || mode === 'discuss_workout'
          || mode === 'live_workout'
          ? GENERATE_WORKOUT_MAX_TOKENS
          : voiceTurn
          ? VOICE_MAX_TOKENS
          : CHAT_MAX_TOKENS;

    const drawPicture = formPictures
      ? (input: Record<string, unknown>) =>
        drawFormPicture(input, {
          apiKey: GEMINI_API_KEY!,
          reserve: async () => {
            const { data, error } = await userClient.rpc("try_reserve_form_picture", {
              p_burst: FORM_PICTURE_LIMITS.burst,
              p_burst_seconds: FORM_PICTURE_LIMITS.burstWindowSeconds,
              p_day_cap: freeTier ? FORM_PICTURE_LIMITS.freeDay : FORM_PICTURE_LIMITS.paidDay,
            });
            const row = (Array.isArray(data) ? data[0] : data) as { inserted?: boolean; reason?: string } | null;
            // No migration yet, or a failed read: no slot, so no paid call.
            if (error || row?.inserted !== true) return { ok: false, reason: error?.message ?? row?.reason ?? "no slot" };
            return { ok: true };
          },
          // The newest slot is the one just taken: one picture per reply.
          release: async () => {
            const { data } = await admin.from("form_picture_usage").select("request_at")
              .eq("user_id", userId).order("request_at", { ascending: false }).limit(1).maybeSingle();
            if (!data) return;
            const { error } = await admin.from("form_picture_usage").delete()
              .eq("user_id", userId).eq("request_at", data.request_at);
            if (error) console.log("[ai-coach] form picture slot not given back:", error.message);
          },
          store: async (name, bytes, mime) => {
            const { error } = await admin.storage.from(FORM_PICTURE_BUCKET)
              .upload(name, bytes, { contentType: mime, cacheControl: "31536000" });
            if (error) console.log("[ai-coach] form picture upload failed:", error.message);
            return !error;
          },
          log: (use: GeminiUse, step, ok) => {
            void logTokenUsage(admin, {
              pipeline: "form_picture",
              provider: "google",
              model: use.model,
              input_tokens: use.input_tokens,
              output_tokens: use.text_tokens + use.image_tokens,
              latency_ms: use.latency_ms,
              status: "success",
              metadata: { user_id: userId, step, ok, picture_usd: usdOf(use, new Date()) },
            });
          },
        })
      : null;

    // Headers flush as soon as we return; body fills asynchronously.
    //
    // keepAlive (EdgeRuntime.waitUntil) is load-bearing, not belt-and-braces:
    // without it the isolate is torn down as soon as the response stream is
    // done or cancelled, killing this IIFE before the `finally` can
    // recordTrace. That is why coach_traces held zero internal_error rows
    // across 45 days while users were reporting failures — every stream that
    // died took its own trace row with it.
    keepAlive((async () => {
      // Keeps the socket warm through the long silent stretch of a terminal
      // tool emission. Cleared in the finally below, and self-latching once
      // the client disconnects (see SSEWriter.comment).
      const heartbeat = SSE_HEARTBEAT_MS > 0
        ? setInterval(() => sse.comment("hb"), SSE_HEARTBEAT_MS)
        : null;
      try {
        const statusPhase = effectiveForceTool
          ? effectiveForceTool === 'generate_program'
            ? 'generating_program'
            : `generating_${effectiveForceTool === 'generate_workout' ? 'workout' : 'plan'}`
          : mode === 'refine_workout' || mode === 'refine_plan'
            ? 'refining'
            : mode === 'discuss_workout' || mode === 'discuss_plan'
              ? 'discussing'
              : mode === 'discuss_program' || mode === 'refine_program'
                ? 'programming'
                : 'thinking';
        sse.write("status", { phase: statusPhase });
        const result = await runStreamingToolLoop(sse, system, tools, initialConversation, userClient, trace, effectiveForceTool, maxTokens, leanHeld, turnModel, drawPicture, onDemandPacks);

        // Citations: same regex as non-streaming path
        const refs = new Set<number>();
        for (const m of result.finalText.matchAll(/\[(\d+)\]/g)) {
          const n = parseInt(m[1], 10);
          if (n >= 1 && n <= retrievedResearch.length) refs.add(n);
        }
        const citations = Array.from(refs)
          .sort((a, b) => a - b)
          .map((n) => {
            const r = retrievedResearch[n - 1];
            return { n, id: r.id, title: r.title, authors: r.authors, year: r.year, url: r.url };
          });

        trace.status = "success";
        trace.input_tokens = result.totalInput || null;
        trace.output_tokens = result.totalOutput || null;
        trace.cache_creation_input_tokens = result.totalCacheCreation || null;
        trace.cache_read_input_tokens = result.totalCacheRead || null;
        trace.citation_ids = citations.map((c) => c.id);
        setTraceResponse(trace, result.finalText);

        // Phase 3 observability: one row per coach turn into token_usage_log.
        // The trace table already captures this for the Conversations page,
        // but the unified log powers the cost-page breakdowns where coach +
        // ingest + review-agent costs sit side-by-side.
        void logTokenUsage(admin, {
          pipeline: "coach",
          provider: "anthropic",
          model: turnModel,
          input_tokens: result.totalInput,
          output_tokens: result.totalOutput,
          cache_read_tokens: result.totalCacheRead,
          cache_creation_tokens: result.totalCacheCreation,
          latency_ms: Date.now() - startedAtMs,
          status: "success",
          metadata: {
            user_id: userId,
            // Use the resolved mode so refine sessions show as 'refine_*'
            // instead of bucketed under 'chat'. Helps cost-page breakdowns.
            mode,
            voice: voiceTurn,
            message_count: incomingMessages.length,
            tool_calls: trace.tool_calls,
            citation_count: citations.length,
            retrieval_status: trace.retrieval_status,
            stream: true,
          },
        });

        // Trial usage is no longer tracked separately — daily limit (paid or
        // trial) is enforced by the rate-limit table at the top of the handler.
        // Clients call get_coach_access_status to read messages_today /
        // daily_limit / messages_left. Nothing to do here on success.

        sse.write("done", {
          citations,
          usage: {
            input_tokens: result.totalInput,
            output_tokens: result.totalOutput,
            cache_creation_input_tokens: result.totalCacheCreation,
            cache_read_input_tokens: result.totalCacheRead,
          },
          tool_calls: trace.tool_calls,
          hit_iteration_cap: result.hitIterationCap,
          // Phase 2.5: included redundantly in done so a client that missed
          // the live 'structured' event (e.g., reconnected mid-stream) still
          // gets the generated workout/plan on the final event.
          structured: result.structured ?? null,
        });
      } catch (e) {
        trace.status = "internal_error";
        trace.error_message = `stream_threw: ${String(e)}`.slice(0, 200);
        sse.write("error", { error: String(e) });
        // Error path: still log usage so the Errors page surfaces this.
        // input/output tokens unknown for stream-aborts so we just record
        // the latency + error message.
        void logTokenUsage(admin, {
          pipeline: "coach",
          provider: "anthropic",
          model: turnModel,
          latency_ms: Date.now() - startedAtMs,
          status: "error",
          error_message: `stream_threw: ${String(e)}`.slice(0, 200),
          metadata: { user_id: userId, mode, stream: true, voice: voiceTurn },
        });
      } finally {
        if (heartbeat) clearInterval(heartbeat);
        trace.http_status = 200;
        try { await recordTrace(admin, trace, startedAtMs); } catch { /* swallow */ }
        sse.close();
      }
    })());

    return sseResponse;
  }

  // 6. Non-streaming tool-use loop (legacy / fallback path).
  //
  // Keep behavior in sync with the streaming branch above:
  //  - same per-mode max_tokens budget (so generate_plan gets its own)
  //  - require the force_tool tool on iter 0 (requireTool note; Sonnet rejects forcing)
  //  - terminal tools (generate_workout / generate_plan) are NOT executed;
  //    their input IS the structured response, returned in `structured`
  //    just like the streaming `done` event does
  let conversation: AnthropicMessage[] = withCardsNote(withAttachments(incomingMessages.map((m) => ({
    role: m.role as "user" | "assistant",
    content: m.content,
  })), attachedFiles), cardsShown) as AnthropicMessage[];

  // Same budget logic as the streaming branch — refine modes get the
  // generate-sized ceiling because the session ends with an emission of
  // the matching terminal tool.
  const nonStreamMaxTokens =
    forceTool === 'generate_program' || mode === 'refine_program' || mode === 'discuss_program'
      ? GENERATE_PROGRAM_MAX_TOKENS
      : forceTool === 'generate_plan' || mode === 'refine_plan' || mode === 'discuss_plan'
      ? GENERATE_PLAN_MAX_TOKENS
      : forceTool === 'generate_workout' || mode === 'refine_workout' || mode === 'discuss_workout'
        ? GENERATE_WORKOUT_MAX_TOKENS
        : CHAT_MAX_TOKENS;

  let totalInput = 0;
  let totalOutput = 0;
  let totalCacheCreation = 0;
  let totalCacheRead = 0;
  let finalText: string | null = null;
  let structured: { name: string; input: Record<string, unknown> } | null = null;

  // The required tool is named in an appended system note, not forced
  // (Sonnet rejects forced tool_choice). Identical to streaming behavior.
  // Use effectiveForceTool here so refine modes (which set it to null even
  // when forceTool was technically present) never require one.
  if (effectiveForceTool && conversation[conversation.length - 1]?.role === "user") {
    conversation.push(requireTool(effectiveForceTool));
  }
  let retriedForce = false;
  const loader = new OnDemandLoader(onDemandPacks);

  try {
    for (let iter = 0; iter < MAX_TOOL_ITERATIONS; iter++) {
      const apiResult = await callAnthropic({
        model: MODEL,
        max_tokens: nonStreamMaxTokens,
        system,
        tools,
        messages: conversation,
        ...SONNET_SETTINGS,
      });

      if (!apiResult.ok) {
        trace.status = "anthropic_error";
        trace.error_message = `anthropic_${apiResult.status}: ${preview(apiResult.body) ?? ""}`;
        return respond(
          { error: `Anthropic API error: ${apiResult.status}`, details: apiResult.body },
          502,
        );
      }

      const data = apiResult.data;
      const usage = data.usage ?? {};
      totalInput += usage.input_tokens ?? 0;
      totalOutput += usage.output_tokens ?? 0;
      totalCacheCreation += usage.cache_creation_input_tokens ?? 0;
      totalCacheRead += usage.cache_read_input_tokens ?? 0;

      const stopReason = data.stop_reason;
      const contentBlocks: Array<{ type: string; text?: string; id?: string; name?: string; input?: Record<string, unknown> }> = data.content ?? [];

      // A required tool answered in text: ask once more, as in streaming.
      if (stopReason === "end_turn" && effectiveForceTool && !retriedForce && contentBlocks.some((b) => b.type === "text") && iter < MAX_TOOL_ITERATIONS - 1) {
        retriedForce = true;
        trace.tool_calls.push(`${effectiveForceTool}__retry`);
        conversation.push({ role: "assistant", content: contentBlocks });
        conversation.push(retryTool(effectiveForceTool));
        continue;
      }
      if (stopReason === "refusal") {
        // Same as streaming: keep any text the model wrote before declining.
        trace.tool_calls.push("__refusal");
        finalText = contentBlocks
          .filter((b) => b.type === "text")
          .map((b) => b.text ?? "")
          .join("\n")
          .trim() || REFUSAL_REPLY;
        break;
      }

      // Final response: no more tool calls. Extract text and exit loop.
      if (stopReason !== "tool_use") {
        finalText = contentBlocks
          .filter((b) => b.type === "text")
          .map((b) => b.text ?? "")
          .join("\n")
          .trim() || "Sorry, I couldn't generate a response.";
        break;
      }

      // Tool calls. Split structured tools (generate_workout / generate_plan /
      // edit_active_workout) from regular data-fetch tools — structured tools
      // are NOT executed server-side; their `input` IS the structured response.
      const toolUses = contentBlocks.filter((b) => b.type === "tool_use");
      const terminalUse = toolUses.find(
        (b) => typeof b.name === "string" && STRUCTURED_TOOLS.has(b.name) && !loader.handles(b.name),
      );
      if (terminalUse) {
        // Same as the streaming branch: save any decision emitted alongside
        // the terminal tool before the loop exits.
        await runMemorySideEffects(userClient, toolUses, trace);
        const routine = await routineGate(trace, userClient, trace.user_id ?? null, toolUses, terminalUse, iter < MAX_TOOL_ITERATIONS - 1);
        if (routine === "drop") {
          trace.tool_calls.push(`${terminalUse.name}__routine_dropped`);
          const words = contentBlocks.filter((b) => b.type === "text").map((b) => b.text ?? "").join("\n").trim();
          finalText = words ? `${words}\n\n${ROUTINE_FALLBACK}` : ROUTINE_FALLBACK;
          break;
        }
        const back = routine ?? (iter < MAX_TOOL_ITERATIONS - 1 ? await kitSendBack(trace, toolUses, terminalUse) ?? cardioBack(trace, toolUses, terminalUse) : null);
        if (back) {
          conversation.push({ role: "assistant", content: contentBlocks });
          conversation.push({ role: "user", content: back });
          continue;
        }
        trace.tool_calls.push(terminalUse.name ?? "<terminal>");
        structured = {
          name: terminalUse.name ?? "",
          input: terminalUse.input ?? {},
        };
        finalText = contentBlocks
          .filter((b) => b.type === "text")
          .map((b) => b.text ?? "")
          .join("\n")
          .trim() || null;
        break;
      }

      // Regular data-fetch tools: execute each, append assistant + tool_result
      // turns, loop again.
      const loadUses = toolUses.filter((b) => loader.handles(b.name));
      const loads = loadTools(loader, loadUses, trace);
      const toolResults = await Promise.all(
        toolUses.filter((b) => !loadUses.includes(b)).map(async (block) => {
          const result = await withKit(trace, block.name ?? "", await executeTool(userClient, block.name ?? "", block.input ?? {}, trace.mode, leanHeld));
          // Record after the call, not before: the result is what tells us
          // whether the tool actually worked.
          recordToolCall(trace, block.name ?? "<unknown>", result);
          return {
            type: "tool_result" as const,
            tool_use_id: block.id ?? "",
            content: JSON.stringify(result),
          };
        }),
      );

      conversation.push({ role: "assistant", content: contentBlocks });
      conversation.push({ role: "user", content: [...loads.results, ...toolResults, ...loads.rules] });

      // Last iteration safety: if we'd loop forever, break with whatever
      // intermediate text the model produced (or a fallback).
      if (iter === MAX_TOOL_ITERATIONS - 1) {
        finalText = contentBlocks
          .filter((b) => b.type === "text")
          .map((b) => b.text ?? "")
          .join("\n")
          .trim() || "I gathered some data but hit the tool-call limit before giving you a final answer. Try asking the question more specifically.";
        break;
      }
    }
  } catch (err) {
    trace.status = "internal_error";
    trace.error_message = `tool_loop_threw: ${String(err)}`;
    return respond({ error: "Internal error", details: String(err) }, 500);
  }

  // ── Citations (Phase 2.3) ───────────────────────────────────────────────────
  // The model writes inline `[N]` markers referencing the numbered entries in
  // <retrieved_research>. Parse them out, map back to each entry's metadata,
  // and return a structured citations[] array. Only the entries the model
  // ACTUALLY referenced make it into the payload (vs all 8 retrieved).
  interface Citation {
    n: number;
    id: string;
    title: string;
    authors: string[];
    year?: number;
    url?: string;
  }
  let citations: Citation[] = [];
  if (finalText && retrievedResearch.length > 0) {
    const refs = new Set<number>();
    for (const m of finalText.matchAll(/\[(\d+)\]/g)) {
      const n = parseInt(m[1], 10);
      if (n >= 1 && n <= retrievedResearch.length) refs.add(n);
    }
    citations = Array.from(refs)
      .sort((a, b) => a - b)
      .map((n) => {
        const r = retrievedResearch[n - 1];
        return {
          n,
          id: r.id,
          title: r.title,
          authors: r.authors,
          year: r.year,
          url: r.url,
        };
      });
    trace.citation_ids = citations.map((c) => c.id);
  }

  trace.status = "success";
  trace.input_tokens = totalInput || null;
  trace.output_tokens = totalOutput || null;
  trace.cache_creation_input_tokens = totalCacheCreation || null;
  trace.cache_read_input_tokens = totalCacheRead || null;
  setTraceResponse(trace, finalText);

  // Phase 3 observability: mirror the streaming branch's log.
  void logTokenUsage(admin, {
    pipeline: "coach",
    provider: "anthropic",
    model: MODEL,
    input_tokens: totalInput,
    output_tokens: totalOutput,
    cache_read_tokens: totalCacheRead,
    cache_creation_tokens: totalCacheCreation,
    latency_ms: Date.now() - startedAtMs,
    status: "success",
    metadata: {
      user_id: userId,
      mode,
      message_count: incomingMessages.length,
      tool_calls: trace.tool_calls,
      citation_count: citations.length,
      retrieval_status: trace.retrieval_status,
      stream: false,
    },
  });

  // Trial usage is no longer tracked separately — uniform daily limit (paid
  // or trial) is enforced by the rate-limit table at the top of the handler.

  return respond(
    {
      response: finalText,
      citations,
      usage: {
        input_tokens: totalInput,
        output_tokens: totalOutput,
        cache_creation_input_tokens: totalCacheCreation,
        cache_read_input_tokens: totalCacheRead,
      },
      tool_calls: trace.tool_calls,
      // Phase 2.5: parity with the streaming `done` event. When a terminal
      // tool fired, its input IS the response — clients should render this
      // rather than `response`.
      structured,
    },
    200,
  );
});

