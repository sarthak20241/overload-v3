/**
 * AI Coach Modal — full-screen bottom sheet with 3 options:
 * 1. Chat with AI Coach
 * 2. Generate Workout Plan
 * 3. Generate a Workout
 * Matches Figma design exactly.
 */
import { useBodyPause } from '@/hooks/useBodyPause';
import React, { useState, useRef, useEffect, useCallback, useMemo, createContext, useContext, useId } from 'react';
import { BlurView } from 'expo-blur';
import { keyboardCover } from '@/hooks/keyboardCover';
import {
  View, Text, TouchableOpacity, StyleSheet, BackHandler, Pressable,
  TextInput, ScrollView, FlatList, Keyboard, Platform,
  Linking, ActivityIndicator, Alert, ActionSheetIOS, Image, AppState,
  type LayoutChangeEvent,
} from 'react-native';
import Animated, {
  FadeIn, FadeInDown, Easing,
  useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming, runOnJS,
} from 'react-native-reanimated';
import { Icon, type IconName } from '@/components/ui/Icon';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Portal } from '@/components/ui/Portal';
import { SheetSlide } from '@/components/ui/SheetSlide';
import { GoalIntake } from '@/components/program/GoalIntake';
import { ClampedText, ProgramRoad } from '@/components/program/ProgramRoad';
import { ProjectedCurve } from '@/components/onboarding/ProjectedCurve';
import { useUnits } from '@/hooks/useBasicInfo';
import { textInUnits } from '@/lib/unitPrefs';
import { formatWeight as formatIntakeWeight, goalIntakeMessage, goalIntakeSummary, type GoalIntakeAnswers } from '@/lib/goalIntake';
import { BUILD_IT, asksToBuild, isPureAffirmative } from '@/lib/coachAffirm';
import { weekPatternFor, weekPatternText } from '@/lib/weekPattern';
import { pinOffset, pinRoom, tailAfterReply } from '@/lib/questionPin';
import { fuelDaysText } from '@/lib/fuelDays';
import { invalidateUserProgram } from '@/lib/screenCache';
import { newClientId } from '@/lib/syncQueue';
import { activityText } from '@/lib/activityGoals';
import { metricsText } from '@/lib/phaseMetrics';
import { getFlagVariant, track } from '@/lib/analytics';
import { Colors, Spacing, Radius, FontSize, FontWeight, mixHex } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { useClerkUser, hasClerkKey } from '@/hooks/useClerkUser';
import { isSupabaseConfigured, useSupabaseClient } from '@/lib/supabase';
import { coachFormSessionChoices, coachFormSessionOption, formSessionRange, sessionMinutesValue } from '@/lib/sessionLength';
import { loadProfileRow } from '@/lib/profileReads';
import { useKit } from '@/hooks/useKit';
import { formAnswer } from '@/lib/exerciseKit';
import type { SupabaseClient } from '@supabase/supabase-js';
import { addGuestRoutine } from '@/lib/guestStore';
import { structuredToProgram, saveProgram, applyPhaseTargets, clampDiet, type GeneratedProgram } from '@/lib/programData';
import {
  applyCoachFoodCreate,
  parseCoachFoodCreate,
  type CoachFoodCreate,
  type CoachFoodCreateResult,
} from '@/lib/coachFoodCreate';
import { FoodCreateCard } from './FoodCreateCard';
import { getLogMeal } from '@/lib/dietData';
import { useToast } from '@/components/ui/Toast';
import { useCoachAccess } from '@/hooks/useCoachAccess';
import { CoachAccessGate, isCoachContentAllowed } from './CoachAccessGate';
import { Paywall } from './Paywall';
import type { WorkoutCoachContext } from '@/lib/workoutCoach';
import {
  workoutCoachOpener,
  workoutCoachStarter,
  workoutCoachSuggestions,
} from '@/lib/workoutCoach';
import { seedTurns, TARGETS_CARD, type CoachSeed } from '@/lib/coachSeed';
import { coachTopicContext, isOpeningNarration, NARRATION_MAX, type CoachTopic } from '@/lib/coachTopic';
import { sentTurns } from '@/lib/coachTurns';
import { useCoachConversation } from '@/hooks/useCoachConversation';
import { DronaMark, type DronaMarkState } from '@/components/coach/DronaMark';
import { DronaAura } from '@/components/coach/DronaAura';
import { RichBlock } from '@/components/coach/CoachBlocks';
import { parseCoachBlocks } from '@/lib/coachBlocks';
import { SignalOrb, SIGNAL_ORB_SPHERE, signalOrbColor, type SignalOrbState } from '@/components/coach/SignalOrb';
import { OrbStage, PulsingStatus, orbWebBox } from '@/components/coach/OrbStage';
import { MedicalDisclaimer } from '@/components/health/MedicalDisclaimer';
import { ensureActiveConversationId, searchConversations } from '@/lib/coachConversations';
import { createCoachSessionStore, withStableCallbacks } from '@/lib/coachSessions';
import { haptics } from '@/lib/haptics';
import { SelectTextSheet, coachPlainText, type MessageSheetTarget } from '@/components/coach/SelectTextSheet';
import { MessageCopyButton } from '@/components/coach/MessageCopyButton';
import { ChatDrawer } from '@/components/coach/PastChatsList';
import { BackSwipeScroll, EdgeBackStrip, EdgeSwipeBack } from '@/components/coach/EdgeSwipeBack';
import { coachErrorMessage, coachInvokeErrorMessage, cooldownMessageFromBody } from '@/lib/coachErrors';
import { awayTooLong, backgroundWatch, failureReason, isDropped, mayRetryDrop, RESEND_MAX_WAIT_MS, RESUME_SETTLE_MS, STREAM_ENDED_EARLY, whenActive, type FailureReason } from '@/lib/netRetry';
import { FRESH_TOKEN_BUDGET_MS, freshTokenAfterExpiry, tokenWithin, tokenWithinTimed } from '@/lib/authRetry';
import { withChangeSource } from '@/lib/planChangeSource';
import { ilikeExact, planExerciseInsert, planRepsAndNote } from '@/lib/planExercise';
import { structuredToPlan, structuredToWorkout, type GeneratedExercise, type GeneratedPlan, type GeneratedWorkout } from '@/lib/generatedPlan';
import { clearPhaseDraft, readPhaseDraft, writePhaseDraft } from '@/lib/phaseDraft';
import { claimPhaseSave, clearLeftoversFirst, dropUnfinished, staleSavedIds, failedPlanKey, holdLockUntilHidden, resumeFailedSave, runRoutineSave, scrubErrorMessage, SupersededSave, type FailedSave, type PhaseClaim } from '@/lib/routineSave';
import { reportSignupBuild, signupBuildStateOf, signupPlanBack } from '@/lib/signupBuild';
import { buildWaitDetail, buildWaitTitle } from '@/lib/signupTour';
import { clearPhaseOwed } from '@/lib/phaseOwed';
import { restorePlanExercise, swapExcludeIds, swapFromFor, swapPlanExercise } from '@/lib/planSwap';
import { ExerciseSwapList } from '@/components/routines/ExerciseSwapList';
import { ClipRow, ClipScrollView } from '@/components/exercises/ClipScroll';
import { ExerciseClipThumb, FormLinkMark, openExerciseDetails } from '@/components/exercises/ExerciseClip';
import { useSwapCatalog } from '@/hooks/useSwapCatalog';
import { breaks } from '@/lib/ruledOut';
import { phaseBuildPrompt } from '@/lib/phaseBuild';
import { writeWithTargetFallback } from '@/lib/routineTargets';
import { findCatalogExerciseByName } from '@/lib/exerciseResolve';
import { ScheduleChangeCard, type ScheduleApplyResult } from './ScheduleChangeCard';
import { OutsideWorkoutCard, type OutsideWorkoutResult } from './OutsideWorkoutCard';
import { DayWorkoutCard } from './DayWorkoutCard';
import { AppActionCard } from './AppActionCard';
import { DronaChatSettings } from './DronaChatSettings';
import { getDronaApproval, useDronaApproval } from '@/hooks/useDronaApproval';
import { DRONA_APPROVAL_OPTIONS, DRONA_AUTO_RULES, dronaAppActionApproval,
  mayAutoApplyDronaAction, type DronaApprovalRule } from '@/lib/dronaApproval';
import { parseCoachAppAction, type CoachAppAction } from '@/lib/coachAppAction';
import { cardKey, cardReports, cardsToRestore, isKeptTool, withCard, withCardDone, type StoredCard } from '@/lib/chatCards';
import { dayWorkoutChange, parseCoachDayWorkout, type CoachDayWorkout } from '@/lib/dayWorkout';
import { matchRoutine, parseCoachSchedule, planChangesForRequest, type CoachSchedule, type RoutineRef } from '@/lib/coachSchedule';
import { buildOutsideWorkoutEntry, outsideSessionKey, parseCoachWorkoutLog, type CoachWorkoutLog } from '@/lib/coachWorkoutLog';
import { stableClientId } from '@/lib/hevyImport';
import { deviceTimeZone, localDayISO, requestPlanChange } from '@/lib/dailySuggestion';
import { announceTodayPick, announceTodayPlan } from '@/lib/todayPickBus';
import { enqueueWorkout, getPendingWorkouts, type PendingWorkout } from '@/lib/syncQueue';

import { readCache, writeCache } from '@/lib/localCache';
import { useSync } from '@/components/SyncProvider';
import { MicButton, useMicAvailable } from '@/components/voice/MicButton';
import { useMicDraft } from '@/components/voice/useMicDraft';
import {
  ATTACH_COPY, CHAT_ATTACH_FLAG, CHAT_ATTACH_FLAG_FALLBACK, CHAT_ATTACH_MAX_FILES, attachShows, attachmentsPayload, canAddFile, chatRoundSlot,
  attachHttpMessage, fileTurnError, hasSendable, sentFiles, turnTextWithFiles, type PendingChatFile, type SentChatFile,
} from '@/lib/chatAttach';
import { attachPdf, attachPhoto, CameraDeniedError, canAttachPdf, canAttachPhoto, discardChatFiles, FileTooLargeError } from '@/lib/chatAttachCapture';
import { ReadAloudToggle, skipReadAloudFor } from '@/components/voice/ReadAloudToggle';
import type { CoachChatMessage, CoachCitation } from '@/lib/coachConversations';
import { coachBackAction } from '@/lib/coachBack';
import {
  describeCoachEditOp,
  parseCoachWorkoutEdit,
  type CoachEditApplyResult,
  type CoachWorkoutEdit,
  type CoachWorkoutEditOp,
} from '@/lib/workoutCoachEdit';
import { languageField, lc, locale, tr } from '@/lib/i18n';

/** The outside workout is already queued or in History: nothing to save. */
class AlreadySaved extends Error {}

// ─── Types ───────────────────────────────────────────────────────────────────
// Keep in step with CoachBackScreen in lib/coachBack.ts (a copy there so its
// Deno test needs no imports).
type Screen = 'menu' | 'chat' | 'plan' | 'workout' | 'program';

// Each sub-screen says whether Drona is working for it, so the sheet knows
// whether closing it should keep it (lib/coachSessions). Nested screens (the
// refine chat inside a plan) report too; any one busy makes the sheet busy.
// `result`: the screen holds a built workout, split or program, so "ready"
// can say so instead of "I answered you".
type BusyState = { busy: boolean; failed: boolean; result: boolean };
type BusyReport = (key: string, state: BusyState | null) => void;
const CoachBusyContext = createContext<BusyReport | null>(null);
// Closes the whole sheet. A nested screen's back uses it while Drona is
// replying, since stepping back would unmount it and abort the reply.
const CoachSessionIdContext = createContext<number | null>(null);
const CoachCloseContext = createContext<(() => void) | null>(null);
function useCoachBusy(busy: boolean, failed = false, result = false) {
  const report = useContext(CoachBusyContext);
  const key = useId();
  useEffect(() => { report?.(key, { busy, failed, result }); }, [report, key, busy, failed, result]);
  useEffect(() => () => report?.(key, null), [report, key]);
}

// Chat message + citation shapes live in lib/coachConversations.ts so the
// persistence layer and the UI share one definition. Aliased here to keep the
// existing call sites (Citation, ChatMessage) unchanged. CoachChatMessage
// carries the transient `thinkingPhase` (shown instead of a bare spinner while
// the assistant placeholder waits on first token); it is stripped before any
// message is persisted.
type Citation = CoachCitation;
type ChatMessage = CoachChatMessage;
// How a chat opens with Drona speaking first (no user bubble): on a topic's
// hidden context turn, or on the workout review, whose recap is the opener.
type ChatOpening = { kind: 'topic'; message: ChatMessage } | { kind: 'review' };

// Sliding window: cap how many recent turns we resend to the edge function each
// turn. The whole transcript is persisted locally, but a very long thread would
// otherwise grow per-turn input tokens without bound (the messages array isn't
// under a prompt-cache breakpoint). Durable facts from early turns survive in
// coach memory, so trimming old turns costs little. A no-op for typical chats.
const MAX_SENT_MESSAGES = 24;
// The in-workout chat's greeting (workoutCoachStarter). Shown, never sent.
const WORKOUT_STARTER_ID = 'wc-starter';

interface CoachReply {
  text: string;
  citations: Citation[];
}

// ─── Coach mark ──────────────────────────────────────────────────────────────
// Drona's arrowhead identity (DronaMark) behind the legacy SparkleIcon name so
// every coach surface in this modal swaps at once. Default state is 'static'
// (no animation loops) because several of these render inside scrolling lists.
function SparkleIcon({
  size = 20,
  color = '#111112',
  state = 'static',
}: { size?: number; color?: string; state?: DronaMarkState }) {
  return <DronaMark size={size} color={color} state={state} />;
}

// ─── Drona orb geometry (ChatScreen) ─────────────────────────────────────────
// Sizes of the orb's three homes. A size is the orb's visual box; the sphere
// fills about 72% of it and the halo the rest.
const HERO_ORB = 168;
const FIELD_ORB = 34;
const LIFT_ORB = 104;
const HERO_WEB = orbWebBox(HERO_ORB);
// Where the orb sits inside the input box (box = its layout in the input
// wrapper): border 1 + box padding 12 + slot margin -4, then half the slot
// across; up from the box bottom by border 1, padding 6, half the 36 slot.
// Shared by ChatScreen and RefineChatScreen, so both docks move together.
function fieldOrbTarget(b: { x: number; y: number; h: number }) {
  return { x: b.x + 1 + Spacing.md - 4 + FIELD_ORB / 2, y: b.y + b.h - 1 - 6 - 18, s: FIELD_ORB };
}
// The dock orb is ONE WebView that never resizes (a resize re-lays out the
// page); it moves and scales instead. Sized so the lift is close to 1:1.
const DOCK_WEB = 200;
// Lifted orb center, above the input wrapper's top edge; the label sits under it.
const LIFT_CENTER_Y = -(LIFT_ORB / 2 + 34);
const LIFT_SPACE = 150;
const ORB_EASE = Easing.bezier(0.65, 0, 0.35, 1);
const ORB_FLIGHT = { duration: 650, easing: ORB_EASE };
// One-tap openers on the empty chat. Each one Drona can answer from the log.
const HERO_PROMPTS = [
  tr('How did my last workout go?'),
  tr('Plan my training week'),
  tr('How much protein do I still need today?'),
];

// ─── Generation status (plan + workout builders) ─────────────────────────────
// What the orb says while a plan or workout is built: server phases and tool
// calls turned into words, and the orb shape that goes with each.
type GenStatus = { label: string; state: SignalOrbState };
const GEN_START: GenStatus = { label: tr('Reading your training'), state: 'thinking' };
function genStatusFor(phase: string, payload: Record<string, unknown>): GenStatus | null {
  if (phase === 'tool_use') {
    const tools = Array.isArray(payload.tools) ? (payload.tools as string[]) : [];
    let label = tr('Checking your data');
    if (tools.some((t) => t === 'draw_form_picture')) label = tr('Drawing it for you');
    else if (tools.some((t) => t.includes('exercise_history'))) label = tr('Looking up your sets');
    else if (tools.some((t) => t.includes('recent_workouts'))) label = tr('Pulling your recent workouts');
    else if (tools.some((t) => t.includes('muscle_volume'))) label = tr('Checking your volume trends');
    else if (tools.some((t) => t.includes('exercise_catalog'))) label = tr('Finding the right exercises');
    else if (tools.some((t) => t.includes('query_sql'))) label = tr('Querying your training data');
    return { label, state: 'searching' };
  }
  if (phase === 'generating_plan') return { label: tr('Building your plan'), state: 'thinking' };
  if (phase === 'generating_workout') return { label: tr('Building your workout'), state: 'thinking' };
  if (phase === 'thinking') return { label: tr('Thinking'), state: 'thinking' };
  return null;
}

// ─── Citation List (Phase 2.3) ───────────────────────────────────────────────
// ─── MessageContent (Phase 2.6+) ─────────────────────────────────────────────
// Renders the assistant's markdown-flavored output: paragraphs, bullet lists,
// **bold** runs, and inline [N] citation pills that tap to open the source.
// Parses partial markdown gracefully (an unclosed `**` mid-stream renders as
// plain text until the closing pair arrives in the next delta).
function MessageContent({
  content: rawContent,
  citations,
  textColor,
  streaming = false,
  onChoose,
}: { content: string; citations?: Citation[]; textColor: string; streaming?: boolean; onChoose?: (text: string) => void }) {
  const { C } = useTheme();
  // No em dashes in the coach's voice (user preference): the model still emits
  // them despite the system-prompt rule, so normalize at the render boundary.
  // Only collapse horizontal space around the em dash ([ \t], NOT \s) so that
  // newlines survive and paragraph / bullet-list block boundaries are kept.
  // Em dash -> ", "; en dash -> "-" so rep ranges like "8–10" stay "8-10".
  // Finally drop a comma left dangling by a trailing em dash.
  const content = rawContent
    .replace(/[ \t]*—[ \t]*/g, ', ')
    .replace(/–/g, '-')
    .replace(/,\s*$/, '');
  // Token-stream inline parser: handles **bold** and [N] citation markers.
  const renderInline = (text: string): React.ReactNode[] => {
    const out: React.ReactNode[] = [];
    let i = 0;
    let key = 0;
    while (i < text.length) {
      const rest = text.slice(i);
      const boldMatch = /^\*\*([^*]+?)\*\*/.exec(rest);
      if (boldMatch) {
        out.push(
          <Text key={key++} style={{ fontWeight: FontWeight.bold, color: textColor }}>
            {boldMatch[1]}
          </Text>,
        );
        i += boldMatch[0].length;
        continue;
      }
      const citeMatch = /^\[(\d+)\]/.exec(rest);
      if (citeMatch) {
        const n = parseInt(citeMatch[1], 10);
        const cite = citations?.find((c) => c.n === n);
        out.push(
          <Text
            key={key++}
            onPress={cite?.url ? () => { track('coach_citation_tapped', { source: 'inline' }); Linking.openURL(cite.url!).catch(() => {}); } : undefined}
            style={{
              color: C.accentText,
              fontWeight: FontWeight.semibold,
              fontSize: 11,
              backgroundColor: C.muted,
              paddingHorizontal: 5,
              borderRadius: 4,
            }}
          >
            {citeMatch[1]}
          </Text>,
        );
        i += citeMatch[0].length;
        continue;
      }
      // Plain run up to next special
      const nextSpecial = rest.search(/\*\*|\[\d+\]/);
      const chunk = nextSpecial === -1 ? rest : rest.slice(0, nextSpecial);
      if (chunk) out.push(<Text key={key++} style={{ color: textColor }}>{chunk}</Text>);
      i += chunk.length || 1;
    }
    return out;
  };

  // Paragraphs, headings and lists are text; tables, charts and stat tiles
  // are drawn (components/coach/CoachBlocks). A block still streaming in
  // shows as a quiet placeholder rather than raw pipes or JSON.
  const blocks = parseCoachBlocks(content, streaming);
  return (
    <View style={{ gap: 8 }}>
      {blocks.map((block, bi) => {
        if (block.type === 'paragraph') {
          return (
            <Text key={bi} style={[s.chatText, { color: textColor }]}>
              {renderInline(block.text)}
            </Text>
          );
        }
        if (block.type === 'heading') {
          return (
            <Text key={bi} style={[s.mdHeading, { color: textColor }]}>
              {renderInline(block.text.replace(/\*\*/g, ''))}
            </Text>
          );
        }
        if (block.type === 'list') {
          return (
            <View key={bi} style={s.mdList}>
              {block.items.map((item, li) => (
                <View key={li} style={s.mdBulletRow}>
                  <Text style={[block.ordered ? s.mdNumber : s.mdBulletDot, { color: C.accentText }]}>
                    {block.ordered ? `${(block.start ?? 1) + li}.` : '•'}
                  </Text>
                  <Text style={[s.chatText, { color: textColor, flex: 1 }]}>{renderInline(item)}</Text>
                </View>
              ))}
            </View>
          );
        }
        return <RichBlock key={bi} block={block} inline={(t) => renderInline(t)} onChoose={onChoose} />;
      })}
    </View>
  );
}

// Renders the structured citations[] array returned by the edge function under
// an assistant message bubble. Tapping a pill opens the source URL (usually a
// PubMed link) in the system browser.
// The photos and PDFs a sent message carried, above its words. A photo whose
// cache file is gone (an old chat) shows as a plain "Photo" chip.
function SentFiles({ files }: { files: SentChatFile[] }) {
  const { C } = useTheme();
  const [broken, setBroken] = useState<Record<number, true>>({});
  return (
    <View style={s.sentFiles}>
      {files.map((f, i) =>
        f.kind === 'image' && f.uri && !broken[i] ? (
          <Image
            key={i}
            source={{ uri: f.uri }}
            style={s.sentThumb}
            onError={() => setBroken((b) => ({ ...b, [i]: true }))}
            accessibilityLabel={tr('Photo you sent')}
          />
        ) : (
          <View key={i} style={[s.sentDoc, { borderColor: C.border }]}>
            <Icon name={f.kind === 'image' ? 'image' : 'file-text'} size={12} color={C.textSecondary} />
            <Text numberOfLines={1} style={[s.attachDocName, { color: C.foreground }]}>
              {f.kind === 'image' ? tr('Photo') : f.name ?? tr('PDF')}
            </Text>
          </View>
        ),
      )}
    </View>
  );
}

function CitationList({ citations }: { citations: Citation[] }) {
  const { C } = useTheme();
  return (
    <View style={s.citationList}>
      <View style={s.citationHeader}>
        <Icon name="book-open" size={11} color={C.textMuted} />
        <Text style={[s.citationHeaderText, { color: C.textMuted }]}>
          {tr('Sources')}
        </Text>
      </View>
      {citations.map((c) => {
        const surname = c.authors[0]?.split(' ')[0] ?? 'Unknown';
        const meta = c.authors.length > 1
          ? tr('{surname} et al.{x}', { surname, x: c.year ? ` · ${c.year}` : '' })
          : `${surname}${c.year ? ` · ${c.year}` : ''}`;
        return (
          <Pressable
            key={c.id}
            onPress={() => { if (c.url) { track('coach_citation_tapped', { source: 'pill' }); Linking.openURL(c.url).catch(() => {}); } }}
            style={({ pressed }) => [
              s.citationPill,
              { backgroundColor: C.muted, opacity: pressed ? 0.55 : 1 },
            ]}
          >
            <Text style={[s.citationN, { color: C.accentText }]}>[{c.n}]</Text>
            <View style={{ flex: 1 }}>
              <Text style={[s.citationTitle, { color: C.foreground }]} numberOfLines={2}>
                {c.title}
              </Text>
              <Text style={[s.citationMeta, { color: C.textMuted }]}>{meta}</Text>
            </View>
            {c.url && <Icon name="external-link" size={11} color={C.textMuted} />}
          </Pressable>
        );
      })}
    </View>
  );
}

// ─── Focus Area Quick Picks ──────────────────────────────────────────────────
const FOCUS_PICKS = ['Push Day', 'Pull Day', 'Leg Day', 'Full Body', 'Upper Body', 'Core'];

const DURATION_OPTIONS = ['30 min', '45 min', '60 min', '75 min', '90 min'];
const EQUIPMENT_OPTIONS = ['Full Gym', 'Dumbbells Only', 'Bodyweight', 'Home Gym', 'Resistance Bands'];
const DAYS_OPTIONS = ['2 days', '3 days', '4 days', '5 days', '6 days'];

/**
 * Sentinel returned by callAICoach when the live AI endpoint is unreachable
 * AND we're in a configured (non-guest) environment. Callers must surface a
 * user-visible "AI Coach unavailable" state instead of silently displaying
 * canned mock text as if it were a real model response.
 */
export class AICoachUnavailableError extends Error {
  constructor(message = tr('Drona AI is currently unavailable. Try again in a moment.')) {
    super(message);
    this.name = 'AICoachUnavailableError';
  }
}

// ─── AI API Call ─────────────────────────────────────────────────────────────
// Takes the Clerk-aware Supabase client as a parameter rather than referencing
// a module-level import. Top-level functions can't call hooks, and only the
// useSupabaseClient() output carries the Clerk JWT in its custom fetch.
async function callAICoach(
  messages: { role: string; content: string }[],
  supabase: SupabaseClient,
): Promise<CoachReply> {
  // Configured environments must hit the real edge function. Guest/demo mode
  // (no Supabase) falls back to the canned mock so the UI still demonstrates the flow.
  if (isSupabaseConfigured) {
    try {
      const { data, error } = await supabase.functions.invoke('ai-coach', {
        body: { messages, ...languageField() },
      });
      if (error) {
        // supabase-js wraps non-2xx as FunctionsHttpError whose message is
        // always generic; the status + body live on error.context. The helper
        // digs both out for the log and hands back user-safe copy.
        throw new AICoachUnavailableError(await coachInvokeErrorMessage(error));
      }
      if (data?.response) {
        return {
          text: data.response as string,
          citations: Array.isArray(data.citations) ? (data.citations as Citation[]) : [],
        };
      }
      throw new AICoachUnavailableError();
    } catch (err: any) {
      if (err instanceof AICoachUnavailableError) throw err;
      throw new AICoachUnavailableError(
        err?.message ? coachErrorMessage(err) : undefined
      );
    }
  }
  // Guest/demo mode only: canned response, no citations
  return { text: getMockResponse(messages[messages.length - 1]?.content || ''), citations: [] };
}

// ─── Streaming AI API call (Phase 2.6) ───────────────────────────────────────
// Uses `expo/fetch` — Expo SDK 53+ ships a native fetch backed by a true
// streaming network module, so `response.body.getReader()` yields chunks as
// bytes arrive. The global `fetch` (whatwg polyfill) buffers the full body
// before resolving, so we'd lose streaming entirely if we used it.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const expoFetch = require('expo/fetch').fetch as typeof globalThis.fetch;
interface StreamingCallbacks {
  onDelta: (text: string) => void;
  onStatus?: (phase: string, payload: Record<string, unknown>) => void;
  // Phase 2.5: structured tool output (generate_workout / generate_plan).
  onStructured?: (payload: { name: string; input: Record<string, unknown> }) => void;
  onDone: (payload: {
    citations: Citation[];
    usage?: unknown;
    tool_calls?: string[];
    structured?: { name: string; input: Record<string, unknown> } | null;
  }) => void;
  // Always receives user-safe copy. Raw failure detail is logged inside
  // callAICoachStreaming and never handed to the UI. `info` says why, for
  // analytics only (lib/netRetry).
  onError: (message: string, info?: StreamFailureInfo) => void;
  // A dropped stream is about to be sent again (lib/netRetry): wipe the words
  // shown so far, the resend writes the reply from the start. Without it a
  // drop is retried only when nothing had reached the screen yet.
  onRestart?: () => void;
  // Paywall v3: the server answered 402 with error 'free_cap_hit' (free
  // tier's daily allowance spent) or 'pro_required' (free user requested a
  // generate/refine flow). When provided, this fires INSTEAD of onError so
  // the chat can render the upgrade affordance rather than an error bubble.
  onCapHit?: (kind: 'cap' | 'pro') => void;
  // Fan-out plan generation (2026-07-19). The backend now builds a plan as a
  // skeleton call followed by parallel per-day fills, so the structure lands
  // at ~5s and each day's prescriptions follow. Both are optional: a client
  // that ignores them still gets the identical `structured` payload at the
  // end, which is why this shipped without touching the save path.
  onPlanSkeleton?: (s: {
    name: string;
    split_type?: string;
    days_per_week?: number;
    days: { name: string; note?: string; exercises: string[] }[];
  }) => void;
  onPlanDay?: (index: number, workout: Record<string, unknown>) => void;
}

// The in-workout mode, named once because both the request and the 402
// downgrade check below have to agree on it exactly.
const LIVE_WORKOUT_MODE = 'live_workout' as const;

interface StreamingOptions {
  // When set, forces tool_choice on that tool — used for Generate Workout /
  // Generate Plan flows so output is guaranteed structured.
  forceTool?: 'generate_workout' | 'generate_plan' | 'generate_program';
  // Conversational refine / discuss sessions. The backend exposes both
  // the read toolkit and the matching terminal tool, but leaves
  // tool_choice auto so the model can probe priorities first and only
  // emit the structured output once the user has confirmed. 'refine_*'
  // iterates on an existing workout/plan; 'discuss_*' designs a new one
  // from scratch (no recap assumption — different system-prompt branch).
  // (Caller still listens via onStructured for the final emission — same
  // as the forceTool path.)
  // 'live_workout' is the in-workout chat: read toolkit plus
  // edit_active_workout, the only tool that can change a session already in
  // progress. Its structured emission arrives on the same onStructured path.
  mode?: 'refine_workout' | 'refine_plan' | 'discuss_workout' | 'discuss_plan' | 'refine_program' | 'discuss_program' | 'live_workout';
  // Phase 1 history: when set, the edge function mirrors this turn into the
  // server-side coach_conversations / coach_conversation_messages rows under
  // this conversation id. `clientMsgId` (the user message's id) keys the user +
  // assistant rows for idempotent replay. Omitted for the ephemeral in-workout
  // chat, which is never persisted.
  conversationId?: string;
  clientMsgId?: string;
  // The last user turn was written by the app (a topic chat's hidden context,
  // or the workout recap a review opens on), not typed. The server keeps it
  // out of everything that reads "what the user said": the memory catch and
  // the word facts.
  openedByApp?: boolean;
  // The program phase a forced generate_plan is building. The server lets a
  // free user's first phase-1 build through on it (once); for everyone else
  // it is ignored.
  phaseId?: string;
  // A token straight from Clerk with the cache skipped. Called once, when the
  // server rejects `token` as expired (lib/authRetry.ts).
  freshToken?: () => Promise<string | null>;
  // Photos and PDFs on this turn only (lib/chatAttach, ai-coach/chatAttachments.ts).
  attachments?: ReturnType<typeof attachmentsPayload>;
  // The cards this chat showed and whether each was tapped (lib/chatCards).
  // Its own field: an older server ignores it.
  cards?: ReturnType<typeof cardReports>;
  appActions?: boolean;
  actionApprovalReceipts?: boolean;
}

// The stream's `freshToken`: a token straight from Clerk with the cache
// skipped, or null when there is no Clerk session to ask.
function freshTokenFrom(
  getToken: ((opts?: { skipCache?: boolean }) => Promise<string | null>) | null,
): () => Promise<string | null> {
  return () => getToken?.({ skipCache: true }) ?? Promise.resolve(null);
}

/**
 * The Clerk token for one turn, bounded like every supabase-js call
 * (lib/supabase.ts). After the phone sat locked, Clerk refreshes the token
 * first, and on a weak signal that wait had no end: the turn sat on its
 * thinking dots. A timeout reads as the connection, not as a sign-out.
 */
async function turnToken(getToken: () => Promise<string | null>): Promise<{ token: string | null; timedOut: boolean }> {
  return tokenWithinTimed(getToken, FRESH_TOKEN_BUDGET_MS);
}

function noTokenLine(timedOut: boolean): string {
  return timedOut
    ? coachErrorMessage(`Auth token timed out after ${FRESH_TOKEN_BUDGET_MS}ms (slow connection?)`)
    : 'Not signed in. Please sign in again.';
}

/** Why a streamed turn failed, for analytics. */
interface StreamFailureInfo {
  reason: FailureReason;
  /** The app left the screen during the turn (lock, home, another app). */
  wentBackground: boolean;
  /** A dropped stream had already been sent a second time. */
  retried: boolean;
}

/** The coach_failed / meal_parse_failed props for a failure. */
function failureProps(info?: StreamFailureInfo) {
  return info
    ? { reason: info.reason, went_background: info.wentBackground, retried: info.retried }
    : {};
}

function callAICoachStreaming(
  messages: { role: string; content: string }[],
  initialToken: string,
  callbacks: StreamingCallbacks,
  options: StreamingOptions = {},
): { abort: () => void } {
  const controller = new AbortController();
  // Did the app leave the screen during this turn (lib/netRetry)?
  const watch = backgroundWatch(AppState);
  // What reached the caller so far, which decides whether a drop may be sent
  // again (mayRetryDrop): words or plan progress, a card, the end.
  let progressed = false;
  let structuredSeen = false;
  let ended = false;
  let streamOpened = false;
  let dropRetried = false;
  // Single choke point for failures: everything below reports raw detail here,
  // and the user only ever sees the mapped copy. Keeps HTTP statuses, JSON
  // error bodies and provider billing notices out of the chat bubble.
  // Once the caller has aborted (the user tapped Stop, or left the screen),
  // nothing that lands late may touch the UI: not the fetch rejecting, not a
  // chunk that was already on the wire. The caller has moved on.
  const fail = (raw: string) => {
    ended = true;
    if (controller.signal.aborted) return;
    callbacks.onError(coachErrorMessage(raw), {
      reason: failureReason(raw),
      wentBackground: watch.left(),
      retried: dropRetried,
    });
  };

  const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !anonKey) {
    fail('Supabase not configured');
    return { abort: () => {} };
  }

  let buffer = '';
  let token = initialToken;
  // One fresh-token retry per call (lib/authRetry.ts decides when).
  let tokenRetried = false;

  const processChunk = (text: string) => {
    buffer += text;
    const events = buffer.split('\n\n');
    buffer = events.pop() ?? '';
    for (const evtChunk of events) {
      if (controller.signal.aborted) return;
      let event = 'message';
      let data = '';
      for (const line of evtChunk.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data += line.slice(5).trim();
      }
      if (!data) continue;
      try {
        const parsed = JSON.parse(data);
        if (event === 'delta' && typeof parsed.text === 'string') {
          progressed = true;
          callbacks.onDelta(parsed.text);
        } else if (event === 'status') {
          callbacks.onStatus?.(parsed.phase ?? 'unknown', parsed);
        } else if (event === 'structured') {
          // Phase 2.5: generate_workout / generate_plan tool fired. Live
          // delivery — UI renders the workout card as soon as this arrives.
          if (parsed.name && parsed.input) {
            structuredSeen = true;
            callbacks.onStructured?.({ name: parsed.name, input: parsed.input });
          }
        } else if (event === 'plan_skeleton') {
          // Fan-out: full plan structure, every exercise named, no
          // prescriptions yet. Arrives at roughly a third of total latency.
          if (Array.isArray(parsed.days)) { progressed = true; callbacks.onPlanSkeleton?.(parsed); }
        } else if (event === 'plan_day') {
          if (typeof parsed.index === 'number' && parsed.workout) {
            progressed = true;
            callbacks.onPlanDay?.(parsed.index, parsed.workout);
          }
        } else if (event === 'done') {
          ended = true;
          if (parsed.structured) structuredSeen = true;
          callbacks.onDone({
            citations: Array.isArray(parsed.citations) ? (parsed.citations as Citation[]) : [],
            usage: parsed.usage,
            tool_calls: parsed.tool_calls,
            structured: parsed.structured ?? null,
          });
        } else if (event === 'error') {
          fail(parsed.error ?? 'Unknown error');
        }
      } catch { /* malformed event — skip */ }
    }
  };

  // One attempt. Returns 'retry_without_mode' when the server rejected the
  // requested mode as a Pro flow because it predates that mode existing, and
  // 'retry_fresh_token' when it rejected the token as expired and `token` now
  // holds a fresh one.
  const attempt = async (
    mode: StreamingOptions['mode'],
  ): Promise<'retry_without_mode' | 'retry_fresh_token' | void> => {
      const response = await expoFetch(`${supabaseUrl}/functions/v1/ai-coach`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'apikey': anonKey,
          'Content-Type': 'application/json',
          'Accept': 'text/event-stream',
        },
        body: JSON.stringify({
          messages,
          stream: true,
          ...languageField(),
          // This app draws tables, charts and stat tiles (lib/coachBlocks),
          // plays form clips for exercises Drona names (clips_v1), gives every
          // named exercise a card with a YouTube button (clips_v2), and shows a
          // form picture the server drew (pictures_v1). The
          // server teaches Drona each format only when its tag is present.
          ui: ['blocks_v1', 'clips_v1', 'clips_v2', 'pictures_v1', ...(options.appActions ? ['choices_v1', 'app_actions_v1', 'app_actions_v2', 'app_actions_v3', 'app_actions_v4', 'app_actions_v5'] : []),
            ...(options.actionApprovalReceipts ? ['action_approval_receipts_v1'] : [])],
          ...(options.forceTool ? { force_tool: options.forceTool } : {}),
          ...(mode ? { mode } : {}),
          ...(options.conversationId ? { conversation_id: options.conversationId } : {}),
          ...(options.clientMsgId ? { client_msg_id: options.clientMsgId } : {}),
          ...(options.openedByApp ? { opened_by_app: true } : {}),
          ...(options.phaseId ? { phase_id: options.phaseId } : {}),
          ...(options.attachments?.length ? { attachments: options.attachments } : {}),
          ...(options.cards?.length ? { cards: options.cards } : {}),
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const body = await response.text();
        if (options.freshToken && !tokenRetried) {
          const freshToken = options.freshToken;
          const next = await freshTokenAfterExpiry(
            response.status,
            body,
            token,
            () => tokenWithin(freshToken, FRESH_TOKEN_BUDGET_MS),
          );
          if (controller.signal.aborted) return;
          if (next) {
            tokenRetried = true;
            token = next;
            return 'retry_fresh_token';
          }
        }
        // 402s carry a structured reason. Cap hits are a product moment
        // (upgrade sheet), not an error state — route them to onCapHit when
        // the caller can render one.
        if (response.status === 402) {
          try {
            const parsed = JSON.parse(body) as { error?: string; feature?: string };
            // Deploy-order safety, live_workout ONLY. The edge function reads
            // any mode it doesn't recognise as a Pro flow and 402s free-tier
            // users on it, so a client that knows this mode before the deployed
            // function does would paywall the in-workout coach for exactly the
            // users who still get it free. Drop the mode and ask again as plain
            // chat: they lose the coach's ability to edit the session, which
            // that server couldn't do anyway, and keep the conversation.
            //
            // Scoped to this one mode on purpose. The refine/discuss modes are
            // genuinely Pro, and downgrading those would swallow the paywall
            // the 402 exists to trigger.
            if (
              parsed.error === 'pro_required'
              && mode === LIVE_WORKOUT_MODE
              && parsed.feature === LIVE_WORKOUT_MODE
            ) {
              return 'retry_without_mode';
            }
            if (callbacks.onCapHit) {
              if (parsed.error === 'free_cap_hit') {
                callbacks.onCapHit('cap');
                return;
              }
              if (parsed.error === 'pro_required') {
                callbacks.onCapHit('pro');
                return;
              }
            }
          } catch { /* fall through to the generic failure */ }
        }
        // A Pro cooldown says how long to wait, which the generic busy line
        // cannot.
        if (response.status === 429) {
          let cooldown: string | null = null;
          try { cooldown = cooldownMessageFromBody(429, JSON.parse(body)); } catch { /* not JSON */ }
          if (cooldown) {
            if (!controller.signal.aborted) callbacks.onError(cooldown);
            return;
          }
        }
        // A refused file (wrong type, too many, too big) says what was wrong.
        const fileMsg = attachHttpMessage(response.status, body, !!options.attachments?.length);
        if (fileMsg) {
          if (!controller.signal.aborted) callbacks.onError(fileMsg);
          return;
        }
        fail(`HTTP ${response.status}: ${body.slice(0, 200)}`);
        return;
      }

      streamOpened = true;
      if (response.body && typeof (response.body as any).getReader === 'function') {
        const reader = (response.body as any).getReader() as {
          read: () => Promise<{ done: boolean; value?: Uint8Array }>;
        };
        const decoder = new TextDecoder();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) processChunk(decoder.decode(value, { stream: true }));
        }
        // Flush any trailing event
        if (buffer.length > 0) processChunk('\n\n');
      } else {
        // Fallback: no streaming body — read the whole response and parse
        const text = await response.text();
        processChunk(text);
        if (buffer.length > 0) processChunk('\n\n');
      }
  };

  (async () => {
    try {
      let mode = options.mode;
      let modeRetried = false;
      // Each retry kind happens at most once (attempt(), modeRetried and
      // dropRetried see to that), so this ends in four attempts at worst.
      while (true) {
        let outcome: Awaited<ReturnType<typeof attempt>> = undefined;
        let dropped: string | null = null;
        try {
          outcome = await attempt(mode);
          // The body closed with no `done` and no `error`: the socket went
          // (a lock, the background). Before this the bubble sat on its
          // thinking dots forever.
          if (!outcome && streamOpened && !ended && !controller.signal.aborted) dropped = STREAM_ENDED_EARLY;
        } catch (e: any) {
          if (e?.name === 'AbortError' || controller.signal.aborted) return;
          dropped = `Network error: ${String(e?.message ?? e)}`;
        }
        if (dropped) {
          if (!isDropped(dropped) || !mayRetryDrop({
            retried: dropRetried, structuredSeen, progressed, canRestart: !!callbacks.onRestart,
          })) {
            fail(dropped);
            return;
          }
          // Send it again once the app is back on screen and the network is
          // up (lib/netRetry). A resend the moment iOS wakes the app fails too.
          console.warn('[coach] stream dropped, sending again when on screen:', dropped);
          const waitFrom = Date.now();
          if (!(await whenActive(AppState, controller.signal))) return;
          // Away too long: the error line, and the user decides (lib/netRetry).
          if (awayTooLong(watch.since() ?? waitFrom, Date.now(), RESEND_MAX_WAIT_MS + RESUME_SETTLE_MS)) {
            fail(dropped);
            return;
          }
          dropRetried = true;
          // The token may have run out while the app was away.
          if (options.freshToken) {
            const next = await tokenWithin(options.freshToken, FRESH_TOKEN_BUDGET_MS);
            if (next) token = next;
          }
          if (controller.signal.aborted) return;
          if (progressed) callbacks.onRestart?.();
          progressed = false;
          streamOpened = false;
          ended = false;
          buffer = '';
          continue;
        }
        if (outcome === 'retry_without_mode' && !modeRetried) {
          // A plain-chat request can't trip the same guard again.
          modeRetried = true;
          mode = undefined;
        } else if (outcome !== 'retry_fresh_token') {
          return;
        }
        streamOpened = false;
        buffer = '';
      }
    } catch (e: any) {
      // The retry wait or the token read threw: still end the turn, or the
      // bubble stays on its dots.
      if (e?.name === 'AbortError' || controller.signal.aborted) return;
      fail(`Network error: ${String(e?.message ?? e)}`);
    } finally {
      watch.stop();
    }
  })();

  return { abort: () => controller.abort() };
}

// ─── Typewriter (Phase 2.6) ──────────────────────────────────────────────────
// Smooths out chunky SSE arrivals into a steady typewriter animation. The
// network delivers in bursts of 30-100 chars every 50-200ms; this drains a
// "received but not displayed" buffer at ~60fps and adapts its speed based on
// buffer pressure so the user always sees smooth typing — fast when the
// server is ahead, polite-typing-speed when in sync, full drain when finished.
type SetMessagesFn = React.Dispatch<React.SetStateAction<ChatMessage[]>>;

function createTypewriter(
  messageId: string,
  setMessages: SetMessagesFn,
  // An opening holds its first line back until it is clearly not a pre-tool
  // "let me check" line (a tool call starts, a line break, or it grows past
  // what that line can be), so the line never flashes on screen.
  opts: { holdFirstLine?: boolean } = {},
) {
  let held = !!opts.holdFirstLine;
  let buffer = '';        // received-but-not-displayed
  let displayed = '';
  let interval: ReturnType<typeof setInterval> | null = null;
  let finished = false;
  let onComplete: (() => void) | null = null;
  let trimLead = false;   // set by clear(): drop leading whitespace once

  // Tick every 35ms (~28fps). Char count per tick is adaptive based on buffer
  // depth so the typewriter catches up when the server is ahead.
  // Base rate ~30 cps = comfortable reading; previous 60+ cps felt rushed.
  const TICK_MS = 35;
  const tick = () => {
    if (buffer.length === 0) {
      if (finished) {
        stopTicking();
        onComplete?.();
        onComplete = null;
      }
      return;
    }
    // Adaptive rate (~28 ticks/sec):
    //   buffer < 60:   1 char  (~28 cps, normal reading speed)
    //   60-200:        2 chars (~57 cps, mild catch-up)
    //   200-500:       4 chars (~114 cps)
    //   >500:          8 chars (~228 cps, drain hard — server way ahead)
    //   finished:      at least 3 chars so user isn't kept waiting
    let charsThisTick = 1;
    if (buffer.length > 500) charsThisTick = 8;
    else if (buffer.length > 200) charsThisTick = 4;
    else if (buffer.length > 60) charsThisTick = 2;
    if (finished && charsThisTick < 3) charsThisTick = 3;

    const next = buffer.slice(0, charsThisTick);
    buffer = buffer.slice(charsThisTick);
    displayed += next;
    setMessages(prev => prev.map(m =>
      m.id === messageId ? { ...m, content: displayed } : m
    ));
    // No scroll while typing: the reader stays on the reply's first lines and
    // scrolls on when they are ready.
  };

  const start = () => {
    if (interval) return;
    interval = setInterval(tick, TICK_MS);
  };
  const stopTicking = () => {
    if (interval) { clearInterval(interval); interval = null; }
  };

  return {
    append(chunk: string) {
      // After clear() the server's paragraph break (sent after a tool call)
      // lands first; the emptied bubble must not start on it.
      if (trimLead) {
        chunk = chunk.replace(/^\s+/, '');
        if (chunk) trimLead = false;
      }
      if (!chunk) return;
      buffer += chunk;
      if (held && (buffer.includes('\n') || buffer.length > NARRATION_MAX)) held = false;
      if (!held) start();
    },
    // Show what was held back: it turned out to be the real reply.
    release() {
      held = false;
      if (buffer) start();
    },
    // Everything received so far, typed or not.
    text(): string {
      return displayed + buffer;
    },
    // Drop everything received so far and empty the bubble, so the thinking
    // indicator shows again. Used once, on an opening's pre-tool line.
    clear() {
      stopTicking();
      buffer = '';
      displayed = '';
      held = false;
      trimLead = true;
      setMessages(prev => prev.map(m =>
        m.id === messageId ? { ...m, content: '' } : m
      ));
    },
    // Mark the stream complete. The typewriter keeps animating until the
    // buffer drains, THEN invokes onComplete (so citations land after the
    // text has finished typing — feels weird if they appear early).
    finish(cb: () => void) {
      finished = true;
      held = false;
      onComplete = cb;
      // If buffer is already empty, drain has effectively completed.
      if (buffer.length === 0) {
        stopTicking();
        cb();
        onComplete = null;
      } else {
        // Nudge the loop in case it wasn't running yet
        start();
      }
    },
    // Hard-set the message content (used on error). Cancels animation.
    fail(text: string) {
      stopTicking();
      buffer = '';
      displayed = text;
      finished = true;
      setMessages(prev => prev.map(m =>
        m.id === messageId ? { ...m, content: displayed } : m
      ));
    },
    // The user tapped Stop. Freeze the animation, show everything that had
    // already arrived (those tokens are paid for and it is what the coach
    // said), forget the finish callback (citations would otherwise land on a
    // truncated reply), and report what is on screen so the caller can drop
    // a bubble that never got a word.
    stop(): string {
      stopTicking();
      finished = true;
      onComplete = null;
      if (buffer.length > 0) {
        displayed += buffer;
        buffer = '';
        setMessages(prev => prev.map(m =>
          m.id === messageId ? { ...m, content: displayed } : m
        ));
      }
      return displayed;
    },
  };
}

function getMockResponse(userMsg: string): string {
  const lower = userMsg.toLowerCase();
  if (lower.includes('workout') || lower.includes('create')) {
    return tr("Here's a workout I'd suggest based on your goals:\n\n**Push Day**\n- Bench Press: 4x8-10\n- Overhead Press: 3x8-12\n- Incline Dumbbell Press: 3x10-12\n- Lateral Raises: 3x12-15\n- Tricep Pushdowns: 3x12-15\n\nThis targets chest, shoulders, and triceps with progressive overload in mind. Want me to save this as a routine?");
  }
  if (lower.includes('plan') || lower.includes('program')) {
    return tr("I'd recommend a 4-day Push/Pull/Legs split:\n\n**Day 1 - Push**: Bench, OHP, Incline DB, Lateral Raises, Tricep Pushdowns\n**Day 2 - Pull**: Deadlift, Rows, Pull-ups, Face Pulls, Curls\n**Day 3 - Rest**\n**Day 4 - Legs**: Squats, RDL, Leg Press, Leg Curls, Calf Raises\n**Day 5 - Upper**: Bench, Rows, OHP, Pull-ups, Arms\n\nWant me to create these routines for you?");
  }
  if (lower.includes('progress') || lower.includes('pr')) {
    return tr("Based on your recent workouts, you've been making solid progress! Your bench press volume has increased 12% over the last 4 weeks. Keep pushing for progressive overload by adding small weight increments each session.");
  }
  if (lower.includes('nutrition') || lower.includes('diet') || lower.includes('eat')) {
    return tr('For muscle building, aim for 1.6-2.2g protein per kg bodyweight daily. Focus on whole foods, stay hydrated, and time your meals around your training. Pre-workout: carbs + protein. Post-workout: protein + carbs within 2 hours.');
  }
  return tr('I can help with programming, nutrition, recovery, and progression. What do you want to work on?');
}

// ─── Dropdown Picker ─────────────────────────────────────────────────────────
function DropdownPicker({
  options,
  value,
  onSelect,
}: {
  options: string[];
  value: string;
  onSelect: (v: string) => void;
}) {
  const { C } = useTheme();
  const [open, setOpen] = useState(false);

  return (
    <View>
      <TouchableOpacity
        onPress={() => setOpen(!open)}
        style={[s.dropdownBtn, { backgroundColor: C.inputBg, borderColor: C.border }]}
        activeOpacity={0.7}
      >
        <Text style={[s.dropdownText, { color: C.foreground }]}>{tr(value)}</Text>
        <Icon name={open ? 'chevron-up' : 'chevron-down'} size={14} color={C.textMuted} />
      </TouchableOpacity>
      {open && (
        <View style={[s.dropdownList, { backgroundColor: C.elevated, borderColor: C.border }]}>
          {options.map((opt) => (
            <TouchableOpacity
              key={opt}
              onPress={() => { onSelect(opt); setOpen(false); }}
              style={[
                s.dropdownItem,
                { borderColor: C.borderSubtle },
                value === opt && { backgroundColor: C.primarySubtle },
              ]}
            >
              <Text style={[
                s.dropdownItemText,
                { color: C.foreground },
                value === opt && { color: C.accentText, fontWeight: FontWeight.semibold },
              ]}>{tr(opt)}</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}
    </View>
  );
}

// ─── Menu Screen ─────────────────────────────────────────────────────────────
function MenuScreen({ onNavigate }: { onNavigate: (screen: Screen) => void }) {
  const { C } = useTheme();

  const options: { screen: Screen; icon: IconName; title: string; sub: string }[] = [
    { screen: 'chat', icon: 'message-circle', title: tr('Chat with Drona AI'), sub: tr('Talk progress, PRs, plateaus, or anything on your mind') },
    { screen: 'program', icon: 'target', title: tr('Build a Program'), sub: tr('A multi-week plan with diet and training phases toward your goal') },
    { screen: 'plan', icon: 'calendar', title: tr('Generate Workout Plan'), sub: tr('Multi-day program tailored to your goals') },
    { screen: 'workout', icon: 'dumbbell', title: tr('Generate a Workout'), sub: tr('Single session designed for today') },
  ];

  return (
    <View style={s.menuContent}>
      {/* Center icon */}
      <View style={s.menuCenter}>
        <View style={[s.menuIconWrap, { backgroundColor: C.primarySubtle }]}>
          <SparkleIcon size={28} color={C.accentText} state="idle" />
        </View>
        <Text style={[s.menuTitle, { color: C.foreground }]}>{tr('What would you like to do?')}</Text>
        <Text style={[s.menuSub, { color: C.mutedFg }]}>{tr("Knows every rep and PR you've logged. Ask, plan, or build.")}</Text>
      </View>

      {/* Option cards */}
      {options.map((opt, idx) => (
        <Animated.View key={opt.screen} entering={FadeInDown.delay(idx * 80).duration(300)}>
          <TouchableOpacity
            onPress={() => onNavigate(opt.screen)}
            style={[s.optionCard, { backgroundColor: C.card, borderColor: C.borderSubtle }]}
            activeOpacity={0.7}
          >
            <View style={[s.optionIconWrap, { backgroundColor: C.primarySubtle }]}>
              <Icon name={opt.icon} size={18} color={C.accentText} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[s.optionTitle, { color: C.foreground }]}>{opt.title}</Text>
              <Text style={[s.optionSub, { color: C.mutedFg }]}>{opt.sub}</Text>
            </View>
            <Icon name="chevron-right" size={16} color={C.textMuted} />
          </TouchableOpacity>
        </Animated.View>
      ))}
    </View>
  );
}

// ─── Live-workout edit card ──────────────────────────────────────────────────
// The confirm step for edit_active_workout. The coach proposes; nothing on the
// workout screen moves until this is tapped. That's deliberate: the failure
// this whole path fixes was a coach that claimed changes it never made, and a
// silent auto-apply would have the opposite failure mode (changes the user
// never agreed to). One tap, and they can see exactly what it does first.
function WorkoutEditCard({
  edit,
  result,
  onApply,
}: {
  edit: CoachWorkoutEdit;
  result: CoachEditApplyResult | null;
  onApply: () => void;
}) {
  const { C } = useTheme();
  // Everything was refused (already-logged sets, unknown exercise): there's
  // nothing left to apply, so the card becomes an explanation.
  const deadEnd = !!result && result.applied === 0;

  return (
    <Animated.View
      entering={FadeInDown.duration(240)}
      style={[s.editCard, { backgroundColor: C.card, borderColor: C.primaryBorder }]}
    >
      <View style={s.editCardHead}>
        <SparkleIcon size={13} color={C.accentText} />
        <Text style={[s.editCardTitle, { color: C.accentText }]}>
          {result ? (deadEnd ? tr('Not applied') : tr('Applied to your workout')) : tr('Change your workout')}
        </Text>
      </View>

      <Text style={[s.editCardSummary, { color: C.foreground }]}>{edit.summary}</Text>

      <View style={s.editOpList}>
        {edit.operations.map((op, i) => (
          <View key={i} style={s.editOpRow}>
            <View style={[s.editOpDot, { backgroundColor: C.primary }]} />
            <Text style={[s.editOpText, { color: C.mutedFg }]}>{describeCoachEditOp(op)}</Text>
          </View>
        ))}
      </View>

      {result && result.skipped.length > 0 && (
        <View style={s.editSkipList}>
          {result.skipped.map((reason, i) => (
            <Text key={i} style={[s.editSkipText, { color: C.textMuted }]}>{reason}</Text>
          ))}
        </View>
      )}

      {!result && (
        <TouchableOpacity
          onPress={onApply}
          style={[s.editApplyBtn, { backgroundColor: C.accent }]}
          activeOpacity={0.85}
          accessibilityRole="button"
          accessibilityLabel={tr('Apply this change to my workout')}
        >
          <Icon name="check" size={14} color={C.primaryFg} />
          <Text style={[s.editApplyText, { color: C.primaryFg }]}>{tr('Apply to workout')}</Text>
        </TouchableOpacity>
      )}
    </Animated.View>
  );
}

// When a reply starts, scroll once so the question it answers sits at the top
// of the screen; the reply then types in under it with no more scrolling. A
// tail space under the thread gives that scroll room: one full screen while
// the reply types (it follows the screen's height), then only what a short
// reply still needs, so the question does not drop when it ends. Once per
// reply, so a lookup mid-reply never pulls the reader back.
function useQuestionPin(
  scrollRef: React.RefObject<ScrollView | null>,
  messages: ChatMessage[],
  loading: boolean,
  // Read as the reply starts: false leaves that reply where it is.
  shouldPin: () => boolean = () => true,
) {
  const lastUserYRef = useRef(0);
  const contentHRef = useRef(0);
  // Where the thread ends: the tail's own top, so it never counts the tail.
  const threadEndRef = useRef(0);
  const pinnedIdRef = useRef<string | null>(null);
  // The scroll waits until the tail space is in, or it would stop short. A
  // reply that ends first still gets it: the wait outlives the reply.
  const pendingRef = useRef(false);
  const shouldPinRef = useRef(shouldPin);
  shouldPinRef.current = shouldPin;
  const [viewH, setViewH] = useState(0);
  const [tail, setTail] = useState<'fill' | number>(0);
  const tailRef = useRef(tail);
  tailRef.current = tail;
  const tailSpace = tail === 'fill' ? viewH : tail;

  const last = messages[messages.length - 1];
  const writingId = loading && last?.role === 'assistant' && last.content !== '' ? last.id : null;
  const lastUserId = [...messages].reverse().find((m) => m.role === 'user' && !m.context)?.id ?? null;

  const neededH = () => pinRoom(lastUserYRef.current, Spacing.md, viewH);
  const pin = () => {
    pendingRef.current = false;
    scrollRef.current?.scrollTo({ y: pinOffset(lastUserYRef.current, Spacing.md), animated: true });
  };
  const settleTail = () => {
    const next = tailAfterReply(threadEndRef.current, lastUserYRef.current, Spacing.md, viewH);
    if (next !== tailRef.current) setTail(next);
  };

  useEffect(() => {
    if (!writingId || pinnedIdRef.current === writingId) return;
    pinnedIdRef.current = writingId;
    if (!shouldPinRef.current()) return;
    setTail('fill');
    // Room already there: no new content size is coming to wait for.
    if (contentHRef.current >= neededH()) pin();
    else pendingRef.current = true;
  }, [writingId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (loading || tailRef.current === 0) return;
    settleTail();
  }, [loading]); // eslint-disable-line react-hooks/exhaustive-deps

  // The screen's height changed (first layout, or the keyboard closing) while
  // a pin waits: the room it needs moved, and no content change may follow.
  useEffect(() => {
    if (pendingRef.current && contentHRef.current >= neededH()) pin();
  }, [viewH]); // eslint-disable-line react-hooks/exhaustive-deps

  // A new turn, or another chat opened: no tail, no scroll waiting.
  const reset = useCallback(() => {
    pendingRef.current = false;
    pinnedIdRef.current = null;
    setTail(0);
  }, []);

  return {
    tailSpace,
    reset,
    // A kept sheet (closed while Drona works) is hidden with display: none and
    // lays out at 0 height; keep the last real height so a reply finishing out
    // of sight still gets the tail it needs when the sheet comes back.
    onScrollLayout: (e: LayoutChangeEvent) => {
      const h = e.nativeEvent.layout.height;
      if (h > 0) setViewH(h);
    },
    onContentSizeChange: (_w: number, h: number) => {
      contentHRef.current = h;
      if (pendingRef.current && h >= neededH()) pin();
    },
    // onLayout for the tail space. The reply's last rows (copy button,
    // sources) land after loading ends and move the tail down, so a finished
    // reply's tail is worked out again each time it moves.
    onTailLayout: (e: LayoutChangeEvent) => {
      threadEndRef.current = e.nativeEvent.layout.y;
      if (!loading && tailRef.current !== 0) settleTail();
    },
    // onLayout for a message row: only the latest question is measured.
    userLayout: (id: string) => (id === lastUserId
      ? (e: LayoutChangeEvent) => { lastUserYRef.current = e.nativeEvent.layout.y; }
      : undefined),
  };
}

// ─── Chat Screen ─────────────────────────────────────────────────────────────
function ChatGlass({ children }: React.PropsWithChildren) {
  const { mode } = useTheme();
  const dark = mode === 'dark';
  return (
    <View style={s.chatGlass}>
      <BlurView
        pointerEvents="none"
        tint={mode}
        intensity={45}
        style={[s.glassSurface, dark ? s.glassDark : s.glassLight]}
      />
      {children}
    </View>
  );
}

function ChatScreen({
  onBack,
  onSaveRoutine,
  // When set, the chat opens on this topic (lib/coachTopic): a fresh chat in
  // which Drona speaks first. onTopicOpened tells the sheet it was used, so a
  // trip back to the menu and into chat again does not open it twice.
  topic,
  onTopicOpened,
  // When set, the chat opens on a change Drona offered in the food box.
  seed,
  onSeedOpened,
  // Clerk user id (null for guests). Keys the persisted conversation store so
  // chat survives the sheet unmount and never leaks across accounts.
  userId,
  // When provided, this chat is opened from an ACTIVE workout. The live
  // session (which lives only in memory until the workout is saved, so the
  // coach's DB tools can't see it) is injected as the opening turn of every
  // request, the greeting is tailored to where the user is, and quick-question
  // chips are shown. Null/undefined \u2192 ordinary coach chat. Workout chats are
  // intentionally ephemeral, so persistence is disabled in that mode.
  workoutContext,
  // Set alongside a LIVE workoutContext: applies the coach's
  // edit_active_workout operations to the session on screen. Its presence is
  // what unlocks live_workout mode — without a way to apply an edit there's no
  // point offering the tool, and a coach that can't change anything must not
  // be told it can.
  onApplyWorkoutEdit,
  // Paywall v3: closes the coach sheet and opens the /upgrade paywall. Set
  // for free-tier users; the kind determines which paywall headline the
  // /upgrade screen shows ('cap' = ran out of daily messages; 'pro' = asked
  // for a Pro-only generate/refine flow the free tier doesn't include).
  onRequestUpgrade,
}: {
  onBack: () => void;
  onSaveRoutine: (name: string) => void;
  topic?: CoachTopic;
  onTopicOpened?: (topic: CoachTopic) => void;
  seed?: CoachSeed;
  onSeedOpened?: (seed: CoachSeed) => void;
  userId: string | null;
  workoutContext?: WorkoutCoachContext | null;
  onApplyWorkoutEdit?: (ops: CoachWorkoutEditOp[]) => CoachEditApplyResult;
  onRequestUpgrade?: (kind: 'cap' | 'pro') => void;
}) {
  const { C } = useTheme();
  const supabase = useSupabaseClient();
  const router = useRouter();
  const closeCoach = useContext(CoachCloseContext);
  const coachSessionId = useContext(CoachSessionIdContext);
  const approval = useDronaApproval(userId);
  const [showChatSettings, setShowChatSettings] = useState(false);
  // Consent is only for the successfully completed reply to an explicit
  // typed message. It lives in memory and is consumed at most once.
  const [autoTurn, setAutoTurn] = useState<{
    messageId: string; owner: string; text: string; revision: number;
  } | null>(null);
  const consumedAutoTurn = useRef<string | null>(null);
  // Clerk getToken \u2014 used directly to authenticate the streaming SSE fetch.
  // Falls back to null in guest mode (no Clerk key).
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const clerkAuth = hasClerkKey ? require('@clerk/clerk-expo').useAuth() : null;
  const getToken: ((opts?: { skipCache?: boolean }) => Promise<string | null>) | null = clerkAuth?.getToken ?? null;
  // The starter (visible greeting) the chat opens on. Tailored to workout mode.
  const makeStarter = (): ChatMessage =>
    workoutContext
      ? { id: WORKOUT_STARTER_ID, role: 'assistant', content: workoutCoachStarter(workoutContext) }
      : {
          id: '1',
          role: 'assistant',
          content: tr('I\'m Drona AI. Ask me anything about your training, recovery, or progression. Or say "create a workout" and I\'ll build one for you.'),
        };
  // Persisted conversation state (lib/coachConversations). Disabled in workout
  // mode, where the chat is intentionally ephemeral and re-seeded per open.
  const {
    messages, setMessages, markStarted, startNewChat,
    conversations, activeId, openConversation, deleteConversation, persistMessages, hydrated,
  } = useCoachConversation({
    userId,
    enabled: !workoutContext,
    makeStarter,
  });
  // Pending edit_active_workout cards, keyed to the assistant turn that
  // produced them. Held here rather than on the message because ChatMessage is
  // the persisted shape and these are live-session-only; the in-workout chat is
  // ephemeral anyway. Usually at most one: the tool ends the turn.
  const [edits, setEdits] = useState<
    { messageId: string; edit: CoachWorkoutEdit; result: CoachEditApplyResult | null }[]
  >([]);
  // Foods and meals Drona offered to save. Same shape as `edits` and for the
  // same reason: the card is attached to the message that proposed it, so a
  // conversation with two proposals keeps them straight.
  const [creates, setCreates] = useState<
    { messageId: string; cardKey: string; create: CoachFoodCreate; result: CoachFoodCreateResult | null; busy: boolean }[]
  >([]);
  // Drona's schedule changes and outside workouts (change_schedule,
  // log_outside_workout). Same shape and reason as `creates`: each card stays
  // with the message that proposed it, and nothing is written until its tap.
  const [schedules, setSchedules] = useState<
    { id: string; messageId: string; schedule: CoachSchedule; today: string; result: ScheduleApplyResult | null; busy: boolean }[]
  >([]);
  const [outsides, setOutsides] = useState<
    { id: string; messageId: string; log: CoachWorkoutLog; today: string; routineMatched: boolean; result: OutsideWorkoutResult | null; busy: boolean }[]
  >([]);
  // A day's own workout (plan_day_workout): same shape as `schedules`.
  const [dayPlans, setDayPlans] = useState<
    { id: string; messageId: string; plan: CoachDayWorkout; today: string; result: ScheduleApplyResult | null; busy: boolean }[]
  >([]);
  const [appActions, setAppActions] = useState<Record<string, {
    owner: string; action: CoachAppAction | null; cardKey: string; status?: 'done' | 'dismissed'; automatic?: boolean;
  }>>({});
  // Cards on screen, by key (lib/chatCards). A stored card not in here is one
  // to bring back: the app was closed, or another chat was opened.
  const liveCardKeysRef = useRef<Set<string>>(new Set());
  const appCardKeysRef = useRef<Set<string>>(new Set());
  const [restoreTick, setRestoreTick] = useState(0);
  // App action cards are dropped when the chat on screen changes. Their keys
  // go too, so they come back from the stored chat when it is opened again.
  const clearAppCards = useCallback(() => {
    for (const k of appCardKeysRef.current) liveCardKeysRef.current.delete(k);
    appCardKeysRef.current.clear();
    setAppActions({});
    setRestoreTick((n) => n + 1);
  }, []);
  const { flushNow } = useSync();
  // Both kinds, not just 'live': the review chat opens from the finish sheet
  // with the session still unsaved and still editable, so a coach without the
  // tool there could promise a change it can't make. Same hole, other door.
  const canEditWorkout = !!onApplyWorkoutEdit && !!workoutContext;
  // Re-seed the chat whenever a fresh workout snapshot arrives (the user
  // reopened the coach after logging more sets). Identity is stable within a
  // single open \u2014 the workout screen snapshots once per open \u2014 so this only
  // fires on a genuine reopen, never wiping an in-progress conversation.
  // Proposed edits are dropped with it: they were written against the old
  // snapshot's numbering, and the coach will re-propose against the new one.
  useEffect(() => {
    if (!workoutContext) return;
    setMessages([{ id: WORKOUT_STARTER_ID, role: 'assistant', content: workoutCoachStarter(workoutContext) }]);
    setEdits([]);
    setCreates([]);
    setSchedules([]);
    setOutsides([]);
    setDayPlans([]);
    setInput('');
  }, [workoutContext]);
  const [input, setInput] = useState('');
  // Photos and PDFs waiting to go with the next message (lib/chatAttach).
  const [pendingFiles, setPendingFiles] = useState<PendingChatFile[]>([]);
  const pendingFilesRef = useRef(pendingFiles);
  pendingFilesRef.current = pendingFiles;
  const [loading, setLoading] = useState(false);
  // The last turn ended in an error, for the "couldn't finish" notice.
  const [turnFailed, setTurnFailed] = useState(false);
  useCoachBusy(loading, turnFailed);
  const toast = useToast();
  // P4: a coach-proposed nutrition-target change (from the propose_targets
  // terminal tool). Transient, not persisted: it is an action prompt that sits
  // above the input until the user applies or dismisses it. applyPhaseTargets
  // writes only the fields present, leaving the rest of the profile untouched.
  const [targetProposal, setTargetProposal] = useState<
    null | { messageId: string; calories: number; protein_g: number; carb_g?: number; fat_g?: number; rationale?: string }
  >(null);
  // What became of each target card, so Drona can be told (cardReports). In
  // memory only: the card itself does not outlive the screen either.
  const targetCardsRef = useRef<{ messageId: string; card: StoredCard }[]>([]);
  const settleTargetCard = useCallback((messageId: string, status: 'done' | 'dismissed') => {
    targetCardsRef.current = targetCardsRef.current.map((t) =>
      (t.messageId === messageId ? { ...t, card: { ...t.card, status } } : t));
  }, []);
  const showTargets = useCallback((messageId: string, input: Record<string, unknown>) => {
    if (typeof input.calories !== 'number') return;
    // Clamp: the tool schema's minimum/maximum only steer the model, and
    // these numbers go straight to user_profiles on Apply.
    const c = clampDiet({
      calories: Math.round(Number(input.calories)),
      protein_g: Math.round(Number(input.protein_g ?? 0)),
      carb_g: input.carb_g != null ? Math.round(Number(input.carb_g)) : undefined,
      fat_g: input.fat_g != null ? Math.round(Number(input.fat_g)) : undefined,
    });
    // The numbers on the card, not the ones asked for: those are what it saves.
    targetCardsRef.current = [
      ...targetCardsRef.current.filter((t) => t.messageId !== messageId),
      { messageId, card: { key: `${messageId}#targets`, name: TARGETS_CARD, input: { ...c } } },
    ];
    setTargetProposal({
      messageId,
      calories: c.calories!,
      protein_g: c.protein_g!,
      carb_g: c.carb_g,
      fat_g: c.fat_g,
      rationale: typeof input.rationale === 'string' ? input.rationale : undefined,
    });
  }, []);
  const [applyingTargets, setApplyingTargets] = useState(false);
  // Free tier: null while OK; set to which kind of 402 hit when the server
  // rejects. 'cap' = daily allowance spent; 'pro' = asked for a Pro-only
  // flow (plan/refine) — the banner and the /upgrade route need to know
  // which so the paywall pitches the right headline. Not persisted: the
  // rolling window means a fresh open may have slots again, and the server
  // re-answers regardless.
  const [capHit, setCapHit] = useState<null | 'cap' | 'pro'>(null);
  const scrollRef = useRef<ScrollView>(null);
  // The very first reply needs no pin: the hero folds away and the thread
  // starts at the top anyway. This reads heroVisible as the first words land;
  // the hero only hides after its fold (setHeroVisible(false) on a timer), so
  // it is still true then. Hiding it sooner would pin the first reply too.
  const questionPin = useQuestionPin(scrollRef, messages, loading,
    () => stage === 'chat' && !(heroVisible && !workoutContext));
  // Tracks the in-flight stream so we can abort it on screen dismiss /
  // unmount and avoid late callbacks firing into an unmounted component
  // (also stops burning Anthropic tokens after the user has left).
  const streamRef = useRef<{ abort: () => void } | null>(null);
  useEffect(() => {
    return () => {
      streamRef.current?.abort();
      streamRef.current = null;
    };
  }, []);
  // The typewriter and the assistant bubble of the turn in flight, so Stop can
  // freeze the text where it is and drop a bubble that never got a word.
  const typewriterRef = useRef<ReturnType<typeof createTypewriter> | null>(null);
  const pendingAssistantIdRef = useRef<string | null>(null);
  // Latest messages for Stop, which must save the cut-short turn before a
  // switch in the same tap replaces them.
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  // Long-press target (copy / select text) and the "Past chats" overlay.
  const [sheetTarget, setSheetTarget] = useState<MessageSheetTarget | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const searchChats = useCallback((q: string) => searchConversations(userId, q), [userId]);
  // Registered only while the overlay is up, so it lands after the sheet's own
  // handler and wins: hardware back closes the list, not the whole chat.
  useEffect(() => {
    if (!showHistory) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setShowHistory(false);
      return true;
    });
    return () => sub.remove();
  }, [showHistory]);

  // The user's routines by id and name, for Drona's schedule and outside
  // workout cards: the shared cache first, else one read.
  // `wanted`: routine names Drona used. One the cache lacks (a routine made
  // since it was written) costs one read rather than a card that cannot apply.
  const loadRoutineRefs = useCallback(async (wanted: string[] = []): Promise<RoutineRef[]> => {
    if (!userId) return [];
    const cached = (readCache<RoutineRef[]>('routines', userId) ?? []).filter((r) => typeof r?.id === 'string');
    if (cached.length > 0 && wanted.every((n) => !!matchRoutine(n, cached))) return cached;
    if (!supabase) return cached;
    try {
      const { data, error } = await supabase.from('routines').select('id, name').eq('user_id', userId);
      // A failed read keeps what the cache had rather than calling every routine missing.
      return error || !data ? cached : (data as RoutineRef[]);
    } catch {
      return cached;
    }
  }, [userId, supabase]);

  // Put one of Drona's confirm cards under its message. Two callers: the live
  // stream (`restored` false: the card is also stored on the message), and a
  // stored chat coming back (lib/chatCards). A stored card that was used comes
  // back as it was, done. One not used yet is built again from the tool call
  // with today's date, so a day that has passed says so and cannot be applied.
  const mountCard = useCallback((messageId: string, card: StoredCard, restored: boolean) => {
    const { key, name, input } = card;
    const used = restored && !!card.status;
    const kept = (card.kept ?? null) as Record<string, any> | null;
    const store = () => { if (!restored) setMessages((prev) => withCard(prev, messageId, { key, name, input })); };
    if (name === 'propose_app_action') {
      if (!userId || workoutContext) return;
      const action = used && kept?.action ? (kept.action as CoachAppAction) : parseCoachAppAction(input, localDayISO());
      appCardKeysRef.current.add(key);
      setAppActions((prev) => ({ ...prev, [messageId]: { owner: userId, action, cardKey: key, status: card.status, automatic: used && kept?.automatic === true } }));
      store();
      return;
    }
    // Drona built a food or meal out of what the user said. Attach a
    // confirm card; nothing reaches My Meals or the diary until it is
    // tapped. Available in every chat, including the one opened mid-set:
    // a shake between sets is still food.
    if (name === 'create_custom_food' || name === 'create_custom_meal') {
      if (used) {
        // No record of what it showed: leave it out rather than offer a
        // second save.
        if (!kept?.create || !kept.result) return;
        setCreates((prev) => [...prev, { messageId, cardKey: key, create: kept.create, result: kept.result, busy: false }]);
        return;
      }
      const create = parseCoachFoodCreate(name, input);
      // A proposal we cannot act on (no calories, no items) stays as plain
      // text rather than becoming a card with a dead button.
      if (!create) return;
      if (!restored) {
        track('drona_food_create_proposed', {
          kind: create.kind,
          item_count: create.lines.length,
          kcal: create.totals.kcal,
          log_now: create.logNow,
          estimated: create.estimated.length > 0 || create.lines.some((l) => l.estimated),
        });
      }
      setCreates((prev) => [...prev, { messageId, cardKey: key, create, result: null, busy: false }]);
      store();
      return;
    }
    // Drona changed a day of the plan, or read a session done elsewhere.
    // Both attach a confirm card; nothing is saved until it is tapped. The
    // user's routines are needed first, to show the card with real names.
    if (name === 'change_schedule' || name === 'log_outside_workout' || name === 'plan_day_workout') {
      if (used) {
        if (!kept?.result) return;
        if (name === 'plan_day_workout' && kept.plan) {
          setDayPlans((prev) => [...prev, { id: key, messageId, plan: kept.plan, today: kept.today, result: kept.result, busy: false }]);
        } else if (name === 'change_schedule' && kept.schedule) {
          setSchedules((prev) => [...prev, { id: key, messageId, schedule: kept.schedule, today: kept.today, result: kept.result, busy: false }]);
        } else if (name === 'log_outside_workout' && kept.log) {
          setOutsides((prev) => [...prev, { id: key, messageId, log: kept.log, today: kept.today, routineMatched: !!kept.routineMatched, result: kept.result, busy: false }]);
        }
        return;
      }
      const today = localDayISO();
      const wanted = (name === 'change_schedule'
        ? (Array.isArray(input.changes) ? input.changes : []).map((c) => (c as { routine_name?: unknown })?.routine_name)
        : name === 'plan_day_workout' ? [input.based_on_routine] : [input.routine_name])
        .filter((n): n is string => typeof n === 'string' && n.trim().length > 0)
        .map((n) => n.trim());
      void loadRoutineRefs(wanted).then((routines) => {
        if (name === 'plan_day_workout') {
          const plan = parseCoachDayWorkout(input, routines, today);
          if (!plan) return;
          if (!restored) {
            track('drona_day_workout_proposed', {
              exercises: plan.workout.exercises.length,
              based_on_routine: !!plan.base,
              days_ahead: Math.round((Date.parse(plan.day) - Date.parse(today)) / 86_400_000),
              problem: !!plan.problem,
            });
          }
          setDayPlans((prev) => [...prev, { id: key, messageId, plan, today, result: null, busy: false }]);
          store();
          return;
        }
        if (name === 'change_schedule') {
          const schedule = parseCoachSchedule(input, routines, today);
          if (!schedule) return;
          if (!restored) {
            track('drona_schedule_proposed', {
              days: schedule.changes.length,
              actions: schedule.changes.map((c) => c.action).join(','),
              problem: !!schedule.problem,
            });
          }
          setSchedules((prev) => [...prev, { id: key, messageId, schedule, today, result: null, busy: false }]);
          store();
          return;
        }
        const log = parseCoachWorkoutLog(input, today);
        if (!log) return;
        const routineMatched = !!log.routineName && !!matchRoutine(log.routineName, routines);
        if (!restored) {
          track('drona_outside_workout_proposed', {
            exercises: log.exercises.length,
            sets: log.exercises.reduce((n, e) => n + e.sets.length, 0),
            source_app: log.sourceApp,
            routine_matched: routineMatched,
            days_ago: Math.round((Date.parse(today) - Date.parse(log.day)) / 86_400_000),
            problem: !!log.problem,
          });
        }
        setOutsides((prev) => [...prev, { id: key, messageId, log, today, routineMatched, result: null, busy: false }]);
        store();
      });
    }
  }, [userId, workoutContext, loadRoutineRefs, setMessages]);
  const mountCardRef = useRef(mountCard);
  mountCardRef.current = mountCard;

  // Bring back the stored cards of the chat on screen (the app was closed, or
  // a past chat was opened). The workout chat is never stored.
  useEffect(() => {
    if (workoutContext) return;
    for (const { messageId, card } of cardsToRestore(messages, liveCardKeysRef.current)) {
      // An app action needs the account; it waits for the next pass.
      if (card.name === 'propose_app_action' && !userId) continue;
      liveCardKeysRef.current.add(card.key);
      mountCard(messageId, card, true);
    }
  }, [messages, restoreTick, workoutContext, mountCard, userId]);

  // Set by a suggestion chip right before it calls handleSend; any other
  // override reads as 'auto'. Openings (topic, review) report 'opening'.
  const sendTriggerRef = useRef<'chip' | 'auto'>('auto');
  // An opening means Drona speaks first: no user bubble. A topic's hidden
  // context starts the chat over as its first turn. The workout review adds
  // no turn: its recap already rides in the workout opener, so Drona's reply
  // just follows the review greeting.
  const handleSend = useCallback(async (override?: string, opening?: ChatOpening) => {
    const opens = !!opening;
    const topicMsg = opening?.kind === 'topic' ? opening.message : null;
    const text = topicMsg ? topicMsg.content : opens ? '' : (override ?? input).trim();
    // Files in the box go with a typed send only (a chip's prompt leaves them).
    const files = opens || override != null ? [] : pendingFiles;
    if (loading || (!text && !opens && files.length === 0)) return;
    setAutoTurn(null);
    const requestedApproval = getDronaApproval(userId);
    const mayGrantAuto = !!userId && !opens && override == null && !files.length && !!text
      && requestedApproval.ready && requestedApproval.mode !== 'always_ask';

    // Lock the persisted conversation to this in-progress one so a late disk
    // hydrate can't overwrite it with a stale stored conversation.
    markStarted();

    const userMsg: ChatMessage | null = opens
      ? topicMsg
      : { id: Date.now().toString(), role: 'user', content: text, ...(files.length ? { files: sentFiles(files) } : {}) };
    // Create an empty placeholder assistant message that streams will fill.
    const assistantId = (Date.now() + 1).toString();
    const placeholder: ChatMessage = {
      id: assistantId, role: 'assistant', content: '',
      thinkingPhase: tr('Thinking'),
    };
    // What the chat holds before this turn. A topic starts from nothing.
    const fresh = !!topicMsg;
    const before = fresh ? [] : messages;
    const added = userMsg ? [userMsg] : [];
    setMessages(prev => (fresh ? [...added, placeholder] : [...prev, ...added, placeholder]));
    pendingAssistantIdRef.current = assistantId;
    // The last turn's typewriter is still referenced. Until this turn's own
    // exists (after the token fetch), Stop must see nothing, not the previous
    // reply's text.
    typewriterRef.current = null;
    // A chip or an option sends its own words: what is typed in the box stays.
    if (!opens && override == null) setInput('');
    if (files.length) setPendingFiles([]);
    Keyboard.dismiss();
    questionPin.reset();
    setLoading(true);
    setTurnFailed(false);
    const askedAt = Date.now();
    track('coach_message_sent', {
      chars: text.length,
      turn: before.filter((m) => m.role === 'user' && !m.context).length + 1,
      mode: workoutContext ? 'live_workout' : 'chat',
      // Chips, the auto-review and insight prompts all arrive as `override`;
      // the ref tells them apart. 'typed' is the user's own words.
      trigger: opens ? 'opening' : override == null ? 'typed' : sendTriggerRef.current,
      ...(files.length ? { photos: files.filter((f) => f.kind === 'image').length, pdfs: files.filter((f) => f.kind === 'pdf').length } : {}),
    });
    sendTriggerRef.current = 'auto';

    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 100);

    // In workout mode, the live session goes first as a synthetic user turn
    // so the coach can see what's happening right now (the in-progress sets
    // only exist in memory — its DB tools can't reach them). The workout
    // greeting is the app's line, not Drona's, so it is never sent: a review
    // then ends on the opener, which is what asks for the review. A topic
    // chat's hidden context stays pinned first (lib/coachTurns).
    // An older turn that carried files goes back as words with a note; only
    // this turn's files are sent (as `attachments`).
    const allMessages = sentTurns([...before.map((m) => (m.files?.length ? { ...m, content: turnTextWithFiles(m.content, m.files) } : m)), ...added], {
      maxTurns: MAX_SENT_MESSAGES,
      workoutOpener: workoutContext ? workoutCoachOpener(workoutContext) : null,
      skipIds: [WORKOUT_STARTER_ID],
    });

    // Demo / fallback path: hit only when the live coach is unreachable.
    //   - !isSupabaseConfigured: guest/demo build, no backend at all.
    //   - !getToken: Supabase is configured but Clerk isn't (or user is
    //     signed out). The edge function would 401 on us, so use the mock
    //     directly instead of letting callAICoach surface an
    //     AICoachUnavailableError to the user.
    if (!isSupabaseConfigured || !getToken) {
      try {
        const reply = !getToken
          ? { text: getMockResponse(text), citations: [] as Citation[] }
          : await callAICoach(allMessages, supabase);
        // Stopped while waiting: Stop has already cleaned up this turn.
        if (pendingAssistantIdRef.current !== assistantId) return;
        setMessages(prev => prev.map(m =>
          m.id === assistantId
            ? { ...m, content: reply.text, citations: reply.citations.length > 0 ? reply.citations : undefined }
            : m
        ));
      } catch (err: any) {
        if (pendingAssistantIdRef.current !== assistantId) return;
        const errText = err instanceof AICoachUnavailableError
          ? err.message
          : tr('Drona AI is currently unavailable. Try again in a moment.');
        setMessages(prev => prev.map(m => m.id === assistantId ? { ...m, content: errText } : m));
        setTurnFailed(true);
      }
      setLoading(false);
      return;
    }

    // Streaming path. Auth header is the current Clerk token.
    const { token, timedOut: tokenTimedOut } = await turnToken(getToken);
    // Stopped while the token was being fetched: Stop has already cleaned up
    // this turn, so starting the stream now would bill tokens for a reply that
    // lands in a bubble that no longer exists.
    if (pendingAssistantIdRef.current !== assistantId) return;
    if (!token) {
      setMessages(prev => prev.map(m =>
        m.id === assistantId ? { ...m, content: noTokenLine(tokenTimedOut) } : m
      ));
      setTurnFailed(true);
      setLoading(false);
      return;
    }

    // Abort any prior in-flight stream before starting a new one — the
    // user-facing guard above prevents this in practice (loading=true
    // disables the send button), but cheap insurance against any future
    // code path that lets a second send slip through.
    streamRef.current?.abort();

    // Typewriter buffer — decouples server arrival from UI display so even
    // if the server delivers in chunky bursts the user sees smooth typing.
    // This is how ChatGPT/Claude.ai/Perplexity all do it: the network is
    // bursty, the animation is smooth.
    const typewriter = createTypewriter(assistantId, setMessages, { holdFirstLine: opens });
    typewriterRef.current = typewriter;
    // Per-invocation flag: did the live `structured` event already deliver this
    // turn's workout edit? Guards the onDone fallback against a double card.
    let handledEdit = false;
    let handledAppAction = false;
    // This turn's confirm cards, in the order Drona sent them (lib/chatCards).
    let cardSeq = 0;
    const showCard = (name: string, input: Record<string, unknown>) => {
      const key = cardKey(assistantId, cardSeq++);
      liveCardKeysRef.current.add(key);
      mountCardRef.current(assistantId, { key, name, input }, false);
    };
    const showAppAction = (payload: Record<string, unknown>) => {
      if (!userId || workoutContext || handledAppAction) return;
      handledAppAction = true;
      showCard('propose_app_action', payload);
    };
    // An opening: Drona's "let me check your numbers" line before his first
    // tool call would sit above the greeting he writes once he has them, so
    // it is dropped and the bubble shows what he is checking instead. Only
    // once, only a short single line, and only one that says it is looking
    // something up: a bare greeting written before the tools stays.
    let narrationChecked = !opens;
    // The placeholder starts on 'Thinking', so the first words must clear it.
    let phaseShown = true;
    streamRef.current = callAICoachStreaming(allMessages, token, {
      // Words arriving end any lookup in progress: the orb goes back to
      // writing. Drona often writes a line, looks something up, then writes
      // on, so the status must clear on words, not only before the first.
      onDelta: (chunk) => {
        // Only after a status set one: a state write per chunk would re-render
        // the whole thread for nothing.
        if (phaseShown) {
          phaseShown = false;
          setMessages(prev => prev.map(m =>
            m.id === assistantId && m.thinkingPhase ? { ...m, thinkingPhase: undefined } : m
          ));
        }
        typewriter.append(chunk);
      },
      // One handler for both terminal tools this chat can receive. They are
      // mutually exclusive by `name`: propose_targets (nutrition change, P4)
      // and edit_active_workout (live-session edit). The merge that brought
      // live_workout in briefly left these as two separate onStructured keys
      // on the same object literal, where the second silently shadowed the
      // first and target proposals stopped rendering.
      onStructured: ({ name, input }) => {
        if (pendingAssistantIdRef.current !== assistantId) return;
        if (name === 'propose_app_action') {
          showAppAction(input);
          return;
        }
        // Live-workout edits: the coach emitted edit_active_workout, which
        // ends its turn. Attach a confirm card to this assistant message;
        // nothing changes on the workout screen until the user taps Apply.
        if (name === 'edit_active_workout') {
          if (!canEditWorkout) return;
          const edit = parseCoachWorkoutEdit(input);
          if (!edit) return;
          handledEdit = true;
          track('coach_workout_edit_proposed', { ops_count: edit.operations.length });
          setEdits(prev => [...prev, { messageId: assistantId, edit, result: null }]);
          return;
        }
        // Food and meal saves, day changes, outside workouts: a confirm card
        // under this reply, kept with it (mountCard, lib/chatCards).
        if (isKeptTool(name)) {
          showCard(name, input);
          return;
        }
        // P4: the coach proposed a nutrition-target change. Surface it as an
        // apply card above the input (the assistant's one-line intent still
        // streams into the bubble above it).
        if (name === 'propose_targets' && typeof input.calories === 'number') {
          showTargets(assistantId, input);
        }
      },
      onStatus: (phase, payload) => {
        if (phase === 'tool_use' && !narrationChecked) {
          narrationChecked = true;
          if (isOpeningNarration(typewriter.text())) typewriter.clear();
          else typewriter.release();
        }
        // Translate server phase tokens into friendly UI labels. The labels
        // show up under the spinner while the message bubble is still empty.
        let label = tr('Thinking');
        if (phase === 'tool_use') {
          const tools = Array.isArray((payload as { tools?: unknown }).tools)
            ? ((payload as { tools: string[] }).tools)
            : [];
          if (tools.some(t => t === 'draw_form_picture')) label = tr('Drawing it for you');
          else if (tools.some(t => t.includes('exercise_history'))) label = tr('Looking up your sets');
          else if (tools.some(t => t.includes('recent_workouts'))) label = tr('Pulling your recent workouts');
          else if (tools.some(t => t.includes('workout_detail'))) label = tr('Reviewing that workout');
          else if (tools.some(t => t.includes('muscle_volume'))) label = tr('Checking your volume trends');
          else if (tools.some(t => t.includes('exercise_catalog'))) label = tr('Finding the right exercise');
          else if (tools.some(t => t.includes('query_sql'))) label = tr('Querying your training data');
          else label = tr('Checking your data');
        }
        setMessages(prev => prev.map(m =>
          // Set even mid-reply: a lookup after the first line lifts the orb again.
          m.id === assistantId ? { ...m, thinkingPhase: label } : m
        ));
        phaseShown = true;
      },
      onDone: ({ citations, structured }) => {
        if (pendingAssistantIdRef.current !== assistantId) return;
        if (structured?.name === 'propose_app_action') showAppAction(structured.input);
        // Defensive fallback, mirroring the generate screens: if the live
        // `structured` event was missed, the same payload rides the done event.
        if (canEditWorkout && !handledEdit && structured?.name === 'edit_active_workout') {
          const edit = parseCoachWorkoutEdit(structured.input);
          if (edit) {
            track('coach_workout_edit_proposed', { ops_count: edit.operations.length });
            setEdits(prev => [...prev, { messageId: assistantId, edit, result: null }]);
          }
        }
        typewriter.finish(() => {
          // Attach citations only AFTER the typewriter has finished animating
          // everything — feels weird if citations appear before the response
          // text has finished typing.
          setMessages(prev => prev.map(m =>
            m.id === assistantId
              ? { ...m, citations: citations && citations.length > 0 ? citations : undefined }
              : m
          ));
          if (mayGrantAuto && userId && pendingAssistantIdRef.current === assistantId &&
              AppState.currentState === 'active' && (coachSessionId == null || coachSessions.get(coachSessionId)?.visible)) {
            setAutoTurn({ messageId: assistantId, owner: userId, text, revision: requestedApproval.revision });
          }
          setLoading(false);
          streamRef.current = null;
        });
        track('coach_response_received', {
          latency_ms: Date.now() - askedAt,
          citations: citations?.length ?? 0,
          mode: workoutContext ? 'live_workout' : 'chat',
        });
      },
      onRestart: () => typewriter.clear(),
      onError: (errStr, info) => {
        typewriter.fail(fileTurnError(errStr, coachErrorMessage(''), files.length > 0));
        // The files come back to the box, so a retry needs no new pick
        // (unless new ones were added meanwhile).
        if (files.length) setPendingFiles((prev) => (prev.length ? prev : files));
        track('coach_failed', { latency_ms: Date.now() - askedAt, mode: workoutContext ? 'live_workout' : 'chat', ...failureProps(info) });
        setTurnFailed(true);
        setLoading(false);
        streamRef.current = null;
      },
      // Paywall v3: the free tier's daily allowance ran out (or a Pro-only
      // flow was requested). Drona delivers the cap in his own voice inside
      // the bubble, and the upgrade banner appears above the input. Kind
      // is stored so the banner's CTA opens the paywall with the right
      // context (cap → "coach who never runs out" copy; pro → Pro-feature copy).
      onCapHit: (kind) => {
        typewriter.fail(
          kind === 'cap'
            ? tr("That's my three for today. Free coaching resets tomorrow. Or go unlimited and I'll answer everything, and reprogram your week as you train.")
            : tr('Full plan generation is an Overload Pro feature. Your current plan is yours to keep; fresh programming is my paid work.'),
        );
        // The moment a free user hits the wall. Paired with paywall_viewed
        // this is the whole "does the cap actually sell Pro?" question.
        track('limit_reached', { feature: 'coach', kind });
        setCapHit(kind);
        setLoading(false);
        streamRef.current = null;
      },
    }, {
      // Live workout: ask for the mode that carries edit_active_workout. Only
      // when we can actually apply the result — a review chat (session already
      // over) and the ordinary coach chat both stay plain chat mode.
      ...(canEditWorkout ? { mode: LIVE_WORKOUT_MODE } : {}),
      appActions: !!userId && !workoutContext,
      actionApprovalReceipts: mayGrantAuto,
      // Phase 1: persist this turn server-side under the active conversation
      // (ordinary chat only; the in-workout chat stays ephemeral, so no id).
      conversationId: workoutContext ? undefined : ensureActiveConversationId(userId),
      clientMsgId: workoutContext ? undefined : userMsg?.id,
      ...(opens ? { openedByApp: true } : {}),
      ...(files.length ? { attachments: attachmentsPayload(files) } : {}),
      cards: cardReports([...before, ...added], {
        canShow: (c) => c.name !== 'propose_app_action' || !!parseCoachAppAction(c.input, localDayISO()),
        extra: [
          ...targetCardsRef.current.map((t) => ({ ...t, gone: targetProposal?.messageId !== t.messageId })),
          ...edits.map((e) => ({
            messageId: e.messageId,
            card: { key: `${e.messageId}#edit`, name: 'edit_active_workout', input: { operations: e.edit.operations },
              ...(e.result ? { status: 'done' as const, kept: { result: e.result } } : {}) },
          })),
        ],
      }),
      freshToken: freshTokenFrom(getToken),
    });
  }, [input, pendingFiles, loading, messages, supabase, getToken, workoutContext, canEditWorkout, markStarted, setMessages, userId, loadRoutineRefs, coachSessionId, edits, targetProposal]);

  const micAvailable = useMicAvailable();
  const [micBusy, setMicBusy] = useState(false);
  const draft = useMicDraft(input, setInput, { max: 500, tail: 150 }); // the words as they talk

  // The paperclip (lib/chatAttach): a photo from the camera or gallery, or a
  // PDF, sent with the next message. Behind CHAT_ATTACH_FLAG until the
  // ai-coach function that reads them is live; on in a dev build.
  const [attachFlag, setAttachFlag] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void getFlagVariant(CHAT_ATTACH_FLAG, CHAT_ATTACH_FLAG_FALLBACK).then((r) => { if (alive) setAttachFlag(r.variant); });
    return () => { alive = false; };
  }, []);
  // Only what this binary can do: no photo picker in builds up to 1.0.6, a PDF on all.
  const canPhoto = canAttachPhoto();
  const canPdf = canAttachPdf();
  const attachOn = (__DEV__ || attachShows(attachFlag)) && (canPhoto || canPdf);
  const addFile = useCallback(async (source: 'camera' | 'library' | 'pdf') => {
    try {
      const f = source === 'pdf' ? await attachPdf() : await attachPhoto(source);
      if (!f) return;
      const fits = canAddFile(pendingFilesRef.current, f.bytes);
      if (fits !== 'ok') {
        discardChatFiles([f]);
        toast.info(fits === 'too_many' ? ATTACH_COPY.tooMany : ATTACH_COPY.tooLarge);
        return;
      }
      setPendingFiles((prev) => [...prev, f]);
      haptics.tap();
    } catch (e) {
      if (e instanceof FileTooLargeError) {
        toast.info(ATTACH_COPY.tooLarge);
        return;
      }
      if (e instanceof CameraDeniedError) {
        Alert.alert(ATTACH_COPY.cameraOff, undefined, [
          { text: 'OK', style: 'cancel' },
          { text: tr('Open Settings'), onPress: () => void Linking.openSettings() },
        ]);
        return;
      }
      toast.info(ATTACH_COPY.failed);
    }
  }, [toast]);
  const openAttachMenu = useCallback(() => {
    Keyboard.dismiss();
    if (pendingFilesRef.current.length >= CHAT_ATTACH_MAX_FILES) {
      toast.info(ATTACH_COPY.tooMany);
      return;
    }
    const choices: Array<[string, 'camera' | 'library' | 'pdf']> = [
      ...(canPhoto ? [[ATTACH_COPY.camera, 'camera'], [ATTACH_COPY.library, 'library']] as Array<[string, 'camera' | 'library']> : []),
      ...(canPdf ? [[ATTACH_COPY.document, 'pdf']] as Array<[string, 'pdf']> : []),
    ];
    // One choice (a build with no photo picker): no menu, open it.
    if (choices.length === 1) {
      void addFile(choices[0][1]);
      return;
    }
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions(
        { options: [...choices.map((c) => c[0]), ATTACH_COPY.cancel], cancelButtonIndex: choices.length },
        (i) => { if (i < choices.length) void addFile(choices[i][1]); },
      );
    } else {
      Alert.alert(ATTACH_COPY.menuTitle, undefined, [
        ...choices.map(([text, src]) => ({ text, onPress: () => void addFile(src) })),
        { text: ATTACH_COPY.cancel, style: 'cancel' as const },
      ], { cancelable: true });
    }
  }, [addFile, toast, canPhoto, canPdf]);
  const removeFile = useCallback((id: string) => {
    setPendingFiles((prev) => {
      const gone = prev.filter((f) => f.id === id);
      discardChatFiles(gone);
      return prev.filter((f) => f.id !== id);
    });
  }, []);
  const roundSlot = chatRoundSlot({ loading, hasSendable: hasSendable(input, pendingFiles), micAvailable, micBusy, queue: true });
  // Words typed while Drona replies wait for the reply to end, then go (chatRoundSlot queue).
  const [queuedSend, setQueuedSend] = useState(false);
  // The files in the box when they queued. A failed reply puts its own files
  // back in the box; those were never approved for the queued words, so the
  // queue is let go and the box waits for their own tap.
  const queuedFilesRef = useRef<typeof pendingFiles | null>(null);
  const queueSend = useCallback((on: boolean) => {
    queuedFilesRef.current = on ? pendingFiles : null;
    setQueuedSend(on);
  }, [pendingFiles]);
  useEffect(() => {
    if (!queuedSend) return;
    if (!hasSendable(input, pendingFiles) || pendingFiles !== queuedFilesRef.current) { queueSend(false); return; }
    if (!loading) { queueSend(false); handleSend(); }
  }, [queuedSend, loading, input, pendingFiles, handleSend, queueSend]);

  // Stop generating. Aborts the request (no more tokens billed), keeps whatever
  // the coach had already said, and drops the bubble if he had not started.
  // The user's turn stays: the API merges consecutive user turns, so the next
  // send is still well-formed.
  const handleStop = useCallback(() => {
    setAutoTurn(null);
    // A stop is a stop: words waiting for the reply to end stay in the box.
    queuedFilesRef.current = null;
    setQueuedSend(false);
    if (!loading) return;
    // A reply cut short is not read aloud.
    skipReadAloudFor(pendingAssistantIdRef.current);
    streamRef.current?.abort();
    streamRef.current = null;
    const shown = typewriterRef.current?.stop() ?? '';
    typewriterRef.current = null;
    const id = pendingAssistantIdRef.current;
    pendingAssistantIdRef.current = null;
    // Save the turn as it stands, straight to the store, before anything else
    // in this tap can switch chats. `shown` is the typewriter's full text
    // (typed plus buffered), which state may not have caught up to yet.
    if (id) {
      const kept = messagesRef.current
        .map(m => (m.id === id ? { ...m, content: shown } : m))
        .filter(m => !(m.id === id && m.content === ''));
      // A topic stopped before Drona said a word leaves only its hidden turn:
      // nothing to read, so the chat goes back to the greeting and is not
      // kept as a past chat.
      if (kept.length > 0 && kept.every(m => m.context)) {
        persistMessages([]);
        setMessages([makeStarter()]);
      } else {
        persistMessages(kept);
        if (!shown) setMessages(prev => prev.filter(m => !(m.id === id && m.content === '')));
      }
    }
    setLoading(false);
    haptics.tick();
    track('coach_generation_stopped', {
      mode: workoutContext ? 'live_workout' : 'chat',
      had_partial: shown.length > 0,
    });
  }, [loading, setMessages, workoutContext, persistMessages]);

  // What a message reads as on the clipboard / in the selection sheet: the
  // coach's markdown markers dropped, the user's own words untouched.
  const plainTextOf = useCallback(
    (msg: ChatMessage) => (msg.role === 'assistant' ? coachPlainText(msg.content) : msg.content),
    [],
  );
  // Long press on a bubble goes straight to selecting part of it. Copying the
  // whole message is the icon under the bubble, one tap, no menu. Nothing for
  // the streaming placeholder, which has no words yet.
  const openSelectSheet = useCallback((msg: ChatMessage) => {
    if (!msg.content) return;
    haptics.medium();
    track('coach_message_select_opened', {
      role: msg.role,
      surface: workoutContext ? 'live_workout' : 'chat',
    });
    setSheetTarget({
      role: msg.role,
      text: plainTextOf(msg),
      surface: workoutContext ? 'live_workout' : 'chat',
    });
  }, [workoutContext, plainTextOf]);

  // P4: apply a coach-proposed target change. Writes only the provided fields
  // to user_profiles (the machine-read layer the Nutrition screen + FUEL card
  // read), so the change reflects on their next focus of those screens.
  const applyTargetProposal = useCallback(async () => {
    if (!targetProposal || applyingTargets) return;
    if (!isSupabaseConfigured || !supabase || !userId) {
      toast.info(tr('Sign in to update your targets'));
      setTargetProposal(null);
      return;
    }
    setApplyingTargets(true);
    // Pin the proposal we are submitting. If a NEWER propose_targets streams
    // in while this one is in flight, an unconditional setTargetProposal(null)
    // on success would discard that newer, never-applied card. Clear only if
    // the card is still the one we submitted.
    const submitted = targetProposal;
    try {
      // Tagged: the plan log records this as Drona's chat, not a manual edit.
      await applyPhaseTargets(withChangeSource(supabase, 'chat'), userId, {
        calories: submitted.calories,
        protein_g: submitted.protein_g,
        carb_g: submitted.carb_g,
        fat_g: submitted.fat_g,
      });
      track('coach_targets_applied', {
        calories: submitted.calories ?? null,
        protein_g: submitted.protein_g ?? null,
        has_rationale: !!submitted.rationale,
      });
      toast.success(tr('Targets updated'));
      settleTargetCard(submitted.messageId, 'done');
      setTargetProposal((cur) => (cur === submitted ? null : cur));
    } catch (e) {
      console.warn('[targets] apply failed:', e);
      toast.error(tr("Couldn't update your targets"));
    } finally {
      setApplyingTargets(false);
    }
  }, [targetProposal, applyingTargets, supabase, userId, toast, settleTargetCard]);

  // Review mode: Drona opens the chat with his review of the session, so the
  // user doesn't have to type and no question appears in their name. The
  // recap rides in the workout opener. Fires exactly once per snapshot — the
  // ref latches the snapshot we've already kicked off, and the
  // `messages.length === 1` guard means we only fire while just the starter is
  // present (right after the reset effect above runs). A genuine reopen brings
  // a new snapshot object, which clears the latch and reviews afresh.
  const reviewSentForRef = useRef<WorkoutCoachContext | null>(null);
  useEffect(() => {
    if (workoutContext?.kind !== 'review') return;
    if (reviewSentForRef.current === workoutContext) return;
    if (loading || messages.length !== 1) return;
    reviewSentForRef.current = workoutContext;
    handleSend(undefined, { kind: 'review' });
  }, [workoutContext, messages, loading, handleSend]);

  // Topic: opened from something in the app (a Coach noticed card, a Drona
  // card, readiness). Always a fresh chat, so the topic never lands in the
  // middle of an old conversation, and Drona speaks first from the hidden
  // context. Waits for the stored chats to load: starting a conversation
  // before that would let the next write replace every past chat. Skipped in
  // workout mode (it has its own opener).
  const openedTopicRef = useRef<CoachTopic | null>(null);
  useEffect(() => {
    if (workoutContext || !topic) return;
    if (openedTopicRef.current === topic) return;
    if (!hydrated || loading) return;
    openedTopicRef.current = topic;
    onTopicOpened?.(topic);
    clearAppCards();
    startNewChat();
    handleSend(undefined, {
      kind: 'topic',
      message: {
        id: Date.now().toString(),
        role: 'user',
        content: coachTopicContext(topic),
        context: { title: topic.title },
      },
    });
  }, [topic, workoutContext, hydrated, loading, startNewChat, handleSend, onTopicOpened]);

  // Seed: opened from a change Drona offered in the food box (lib/coachSeed).
  // A fresh chat with those two turns already in it; nothing is sent. The card
  // comes back from its message like any stored one. Waits as a topic does.
  const openedSeedRef = useRef<CoachSeed | null>(null);
  useEffect(() => {
    if (workoutContext || !seed || openedSeedRef.current === seed) return;
    if (!hydrated || loading) return;
    openedSeedRef.current = seed;
    onSeedOpened?.(seed);
    clearAppCards();
    startNewChat();
    markStarted();
    const turns = seedTurns(seed, Date.now());
    setMessages(turns);
    if (seed.card.name === TARGETS_CARD) showTargets(turns[1].id, seed.card.input);
    track('food_box_card_opened', { card: seed.card.name });
  }, [seed, workoutContext, hydrated, loading, clearAppCards, startNewChat, markStarted, setMessages, showTargets, onSeedOpened]);

  // Apply one proposed edit to the live session. The screen owns the actual
  // mutation (and the toast); we only record what came back so a card whose
  // ops were all refused can say why instead of looking like it worked.
  const appliedRef = useRef<Set<string>>(new Set());
  const handleApplyEdit = useCallback((messageId: string) => {
    const entry = edits.find((e) => e.messageId === messageId);
    if (!entry || entry.result || !onApplyWorkoutEdit) return;
    if (appliedRef.current.has(messageId)) return;
    appliedRef.current.add(messageId);
    const result = onApplyWorkoutEdit(entry.edit.operations);
    setEdits((prev) => prev.map((e) => (e.messageId === messageId ? { ...e, result } : e)));
  }, [edits, onApplyWorkoutEdit]);

  // Save (and maybe log) one proposed food. Guarded against a double tap the
  // same way the workout edit is: a second tap would create a second row in My
  // Meals, which is a duplicate the user then has to find and delete.
  const creatingRef = useRef<Set<string>>(new Set());
  const handleApplyCreate = useCallback(async (messageId: string) => {
    const entry = creates.find((e) => e.messageId === messageId);
    if (!entry || entry.result || !supabase) return;
    if (creatingRef.current.has(messageId)) return;
    creatingRef.current.add(messageId);
    setCreates((prev) => prev.map((e) => (e.messageId === messageId ? { ...e, busy: true } : e)));
    const result = await applyCoachFoodCreate(supabase, entry.create, getLogMeal());
    if (result.error && !result.savedMealId) {
      // Nothing was written, so let them try again rather than stranding the
      // card on a transient network failure.
      creatingRef.current.delete(messageId);
    }
    track('drona_food_create_applied', {
      kind: entry.create.kind,
      logged: result.logged,
      ok: !result.error,
    });
    setCreates((prev) =>
      prev.map((e) => (e.messageId === messageId ? { ...e, result, busy: false } : e))
    );
    // Used (anything but a failure that wrote nothing): kept as done, so it
    // can never be saved a second time after a restart.
    if (!(result.error && !result.savedMealId)) {
      setMessages((prev) => withCardDone(prev, entry.cardKey, 'done', { create: entry.create, result }));
    }
  }, [creates, supabase]);

  // Apply Drona's schedule card: the server checks and saves the days and
  // remakes today's pick, which goes straight to the dashboard (the coach
  // sheet sits over it and never takes its focus). One tap only.
  const schedulingRef = useRef<Set<string>>(new Set());
  const handleApplySchedule = useCallback(async (cardId: string) => {
    const entry = schedules.find((e) => e.id === cardId);
    if (!entry || (entry.result && !entry.result.error) || entry.schedule.problem) return;
    if (schedulingRef.current.has(cardId)) return;
    schedulingRef.current.add(cardId);
    setSchedules((prev) => prev.map((e) => (e.id === cardId ? { ...e, busy: true } : e)));
    const tz = deviceTimeZone();
    const { suggestion, error } = tz
      ? await requestPlanChange(supabase, userId, tz, planChangesForRequest(entry.schedule))
      : { suggestion: null, error: tr('Your phone did not say its time zone, so nothing changed.') };
    // Only a pick the server saved goes to the dashboard: an unsaved one could
    // be replaced by the next read. Without it, Home picks it up on its next open.
    const pickShown = !!suggestion && !!userId && suggestion.day === localDayISO();
    if (pickShown) {
      writeCache('todayPick', userId!, { row: suggestion! });
      announceTodayPick(suggestion!);
    }
    // After an error the card can be tapped again: it sets the same days to the same thing.
    if (error) schedulingRef.current.delete(cardId);
    track('drona_schedule_applied', { days: entry.schedule.changes.length, ok: !error });
    setSchedules((prev) => prev.map((e) => (e.id === cardId ? { ...e, busy: false, result: { error, pickShown } } : e)));
    if (!error) {
      setMessages((prev) => withCardDone(prev, cardId, 'done', { schedule: entry.schedule, today: entry.today, result: { error: null, pickShown } }));
    }
  }, [schedules, supabase, userId]);

  // Apply a day's own workout: saved for that day only, never into the routine.
  const dayPlanningRef = useRef<Set<string>>(new Set());
  const handleApplyDayPlan = useCallback(async (cardId: string) => {
    const entry = dayPlans.find((e) => e.id === cardId);
    if (!entry || (entry.result && !entry.result.error) || entry.plan.problem) return;
    if (dayPlanningRef.current.has(cardId)) return;
    dayPlanningRef.current.add(cardId);
    setDayPlans((prev) => prev.map((e) => (e.id === cardId ? { ...e, busy: true } : e)));
    const tz = deviceTimeZone();
    const { suggestion, error } = tz
      ? await requestPlanChange(supabase, userId, tz, [dayWorkoutChange(entry.plan)])
      : { suggestion: null, error: tr('Your phone did not say its time zone, so nothing changed.') };
    // The plan row is saved even when today's pick could not be: tell the
    // dashboard to read today's plan again either way, so the card shows it now.
    const isToday = entry.plan.day === localDayISO();
    const pickShown = !!suggestion && !!userId && suggestion.day === localDayISO();
    if (pickShown) {
      writeCache('todayPick', userId!, { row: suggestion! });
      announceTodayPick(suggestion!);
    }
    if (!error && isToday) announceTodayPlan();
    if (error) dayPlanningRef.current.delete(cardId);
    track('drona_day_workout_applied', { ok: !error, based_on_routine: !!entry.plan.base });
    // A day ahead never shows on today's card; today's shows now (announced above).
    setDayPlans((prev) => prev.map((e) => (e.id === cardId ? { ...e, busy: false, result: { error, pickShown: isToday ? true : pickShown } } : e)));
    if (!error) {
      setMessages((prev) => withCardDone(prev, cardId, 'done', { plan: entry.plan, today: entry.today, result: { error: null, pickShown: isToday ? true : pickShown } }));
    }
  }, [dayPlans, supabase, userId]);

  // Save a session done elsewhere: queued exactly like a finished workout, so
  // History, stats and the TODAY rotation see it the same way.
  const outsideRef = useRef<Set<string>>(new Set());
  const handleApplyOutside = useCallback(async (cardId: string) => {
    const entry = outsides.find((e) => e.id === cardId);
    if (!entry || (entry.result && !entry.result.error) || entry.log.problem) return;
    if (outsideRef.current.has(cardId)) return;
    if (!userId) {
      setOutsides((prev) => prev.map((e) => (e.id === cardId ? { ...e, result: { error: tr('Sign in to save workouts to History.') } } : e)));
      return;
    }
    outsideRef.current.add(cardId);
    setOutsides((prev) => prev.map((e) => (e.id === cardId ? { ...e, busy: true } : e)));
    let error: string | null = null;
    // Saved now, or found saved already: either way this card is used.
    let settled = true;
    try {
      // One id per session, so the same session tapped twice (a new chat, a
      // restart) is caught here instead of saved, and earning XP, twice.
      const clientId = stableClientId(outsideSessionKey(entry.log));
      const queuedAlready = getPendingWorkouts(userId).some((w) => w.clientId === clientId);
      const check = queuedAlready || !supabase
        ? { data: null, error: null }
        : await supabase.from('workouts').select('id').eq('client_id', clientId).maybeSingle();
      if (queuedAlready || check.data) throw new AlreadySaved();
      // Could not tell: saving now could count the session (and its XP) twice.
      if (check.error) throw new Error('could not check History');
      const routines = entry.log.routineName ? await loadRoutineRefs([entry.log.routineName]) : [];
      const routine = entry.log.routineName ? matchRoutine(entry.log.routineName, routines) : null;
      const queued: PendingWorkout = buildOutsideWorkoutEntry(entry.log, {
        clientId,
        ownerId: userId,
        now: new Date(),
        routineId: routine?.id ?? null,
        catalogDef: (n) => findCatalogExerciseByName(n, userId),
      });
      await enqueueWorkout(userId, queued);
      void flushNow();
    } catch (e) {
      if (e instanceof AlreadySaved) {
        error = tr('This session is already in your History.');
      } else {
        error = tr('Could not save it just now. Try again.');
        settled = false;
        outsideRef.current.delete(cardId);
      }
    }
    track('drona_outside_workout_saved', { ok: !error, linked: entry.routineMatched });
    setOutsides((prev) => prev.map((e) => (e.id === cardId ? { ...e, busy: false, result: { error } } : e)));
    if (settled) {
      setMessages((prev) => withCardDone(prev, cardId, 'done', {
        log: entry.log, today: entry.today, routineMatched: entry.routineMatched, result: { error },
      }));
    }
  }, [outsides, userId, loadRoutineRefs, flushNow]);

  const claimAutomatic = useCallback((messageId: string, rule: DronaApprovalRule | null) => {
    if (!autoTurn || autoTurn.messageId !== messageId || autoTurn.owner !== userId ||
        consumedAutoTurn.current === messageId || loading || showChatSettings || showHistory ||
        AppState.currentState !== 'active' || pendingAssistantIdRef.current !== messageId ||
        messagesRef.current.at(-1)?.id !== messageId ||
        (coachSessionId != null && !coachSessions.get(coachSessionId)?.visible)) return false;
    const current = getDronaApproval(userId);
    if (current.revision !== autoTurn.revision || !mayAutoApplyDronaAction(current.mode, autoTurn.text, rule)) return false;
    consumedAutoTurn.current = messageId;
    return true;
  }, [autoTurn, userId, loading, showChatSettings, showHistory, coachSessionId]);

  useEffect(() => {
    if (!autoTurn) return;
    const { messageId } = autoTurn;
    const food = creates.find((entry) => entry.messageId === messageId && !entry.result && !entry.busy &&
      entry.create.estimated.length === 0 && entry.create.lines.every((line) => !line.estimated));
    if (food && claimAutomatic(messageId, {
      ...DRONA_AUTO_RULES.food, exactSubjects: [food.create.name, ...food.create.lines.map((line) => line.name)],
    })) {
      void handleApplyCreate(messageId);
      return;
    }
    const edit = edits.find((entry) => entry.messageId === messageId && !entry.result);
    if (edit && edit.edit.operations.every((op) => op.action !== 'remove' && op.action !== 'replace') &&
        claimAutomatic(messageId, DRONA_AUTO_RULES.workoutEdit)) {
      handleApplyEdit(messageId);
      return;
    }
    const schedule = schedules.find((entry) => entry.messageId === messageId && !entry.result && !entry.busy &&
      !entry.schedule.problem && entry.schedule.changes.every((change) => change.action !== 'clear'));
    if (schedule && claimAutomatic(messageId, DRONA_AUTO_RULES.schedule)) {
      void handleApplySchedule(schedule.id);
      return;
    }
    const day = dayPlans.find((entry) => entry.messageId === messageId && !entry.result && !entry.busy && !entry.plan.problem);
    if (day && claimAutomatic(messageId, DRONA_AUTO_RULES.schedule)) {
      void handleApplyDayPlan(day.id);
      return;
    }
    const workout = outsides.find((entry) => entry.messageId === messageId && !entry.result && !entry.busy && !entry.log.problem);
    if (workout && claimAutomatic(messageId, DRONA_AUTO_RULES.workoutLog)) {
      void handleApplyOutside(workout.id);
      return;
    }
    if (targetProposal?.messageId === messageId && !applyingTargets &&
        claimAutomatic(messageId, DRONA_AUTO_RULES.nutritionTargets)) {
      void applyTargetProposal();
    }
  }, [autoTurn, claimAutomatic, creates, edits, schedules, dayPlans, outsides, targetProposal, applyingTargets,
    handleApplyCreate, handleApplyEdit, handleApplySchedule, handleApplyDayPlan, handleApplyOutside, applyTargetProposal]);

  // ─── Drona orb ─────────────────────────────────────────────────────────
  // One orb, three moments (design: claude.ai/artifact/Xx75Wa3C26qtRSKj7kUwzn).
  //  1. Empty chat: the orb sits big in the hero and breathes.
  //  2. First message: it stays big and says what Drona is doing.
  //  3. Words arrive: it flies to the dock and stays there for the chat.
  // In the dock it lives inside the input while you read, and lifts big above
  // it while you wait. Big while waiting, small while reading. Everything here
  // is derived from `messages` + `loading`, so a reopened chat lands right.
  const { mode: themeMode } = useTheme();
  const orbColor = signalOrbColor(themeMode);
  const userTurns = messages.reduce((n, m) => n + (m.role === 'user' ? 1 : 0), 0);
  const lastMsg = messages[messages.length - 1];
  // Waiting: no words yet, or Drona stopped mid-reply to look something up
  // (thinkingPhase is set by status events and cleared by the next words).
  const pendingMsg = loading && lastMsg?.role === 'assistant' && (lastMsg.content === '' || !!lastMsg.thinkingPhase)
    ? lastMsg : null;
  const writingMsg = loading && lastMsg?.role === 'assistant' && lastMsg.content !== '' && !lastMsg.thinkingPhase
    ? lastMsg : null;
  // The workout chat has no hero: its opener is a real message about the set.
  const stage: 'empty' | 'first' | 'chat' = workoutContext
    ? 'chat'
    : userTurns === 0 ? 'empty' : userTurns === 1 && pendingMsg && pendingMsg.content === '' ? 'first' : 'chat';
  const statusLabel = pendingMsg?.thinkingPhase ?? tr('Thinking');
  const lifted = stage === 'chat' && !!pendingMsg;
  // A reply that just finished shows the orb's tick for a moment.
  const [showTick, setShowTick] = useState(false);
  const wasLoadingRef = useRef(false);
  useEffect(() => {
    const finished = wasLoadingRef.current && !loading;
    wasLoadingRef.current = loading;
    if (!finished) return;
    setShowTick(true);
    const t = setTimeout(() => setShowTick(false), 1600);
    return () => clearTimeout(t);
  }, [loading]);
  // Drona's state as a Signal Orb shape. Resting and writing are the
  // listening sphere: calm when idle, rippling while you type, rippling hard
  // while words land.
  const orbShape: SignalOrbState = pendingMsg
    ? (statusLabel === tr('Thinking') ? 'thinking' : 'searching')
    : writingMsg ? 'listening' : showTick ? 'done' : 'listening';
  const orbLevel = writingMsg ? 0.85 : input.trim() ? 0.55 : 0.12;

  // Dock geometry, in the input wrapper's coordinates. The orb layer is a child
  // of that wrapper, so a growing multiline input or the keyboard moving the
  // sheet carries it along for free.
  const wrapRef = useRef<View>(null);
  const heroOrbRef = useRef<View>(null);
  const wrapWidthRef = useRef(0);
  const boxLayoutRef = useRef<{ x: number; y: number; h: number } | null>(null);
  const [layoutTick, setLayoutTick] = useState(0);
  const liftedRef = useRef(lifted);
  liftedRef.current = lifted;
  const dockTarget = useCallback((): { x: number; y: number; s: number } | null => {
    const b = boxLayoutRef.current;
    if (!b || !wrapWidthRef.current) return null;
    if (liftedRef.current) return { x: wrapWidthRef.current / 2, y: LIFT_CENTER_Y, s: LIFT_ORB };
    return fieldOrbTarget(b);
  }, []);

  const cx = useSharedValue(0);
  const cy = useSharedValue(0);
  const sz = useSharedValue(FIELD_ORB);
  const dockO = useSharedValue(0);
  const heroLeave = useSharedValue(0);
  const heroH = useSharedValue(0);
  const fieldW = useSharedValue(stage === 'chat' ? FIELD_ORB : 0);
  const liftSpace = useSharedValue(0);
  const liftLabelO = useSharedValue(0);
  const auraO = useSharedValue(0);
  const auraBreath = useSharedValue(1);
  const [heroVisible, setHeroVisible] = useState(stage !== 'chat');
  const dockPlacedRef = useRef(false);
  const flightRef = useRef(false);
  const prevStageRef = useRef(stage);

  // Stage changes. Declared before the placement effect so a hero flight
  // claims the dock before placement would snap it.
  useEffect(() => {
    const prev = prevStageRef.current;
    prevStageRef.current = stage;
    fieldW.value = withTiming(stage === 'chat' ? FIELD_ORB : 0, { duration: 450, easing: ORB_EASE });
    if (stage !== 'chat') {
      // New chat: the hero owns the orb again.
      dockO.value = 0;
      dockPlacedRef.current = false;
      heroLeave.value = 0;
      setHeroVisible(true);
      // The old thread's scroll offset would cut the hero's top off.
      scrollRef.current?.scrollTo({ y: 0, animated: false });
      return;
    }
    if (prev !== 'first') {
      setHeroVisible(false);
      return;
    }
    // First words arrived: the hero orb hands over to the dock orb at the
    // exact spot it sits, then the dock orb flies down while the hero folds.
    flightRef.current = true;
    const fold = () => {
      flightRef.current = false;
      heroLeave.value = withTiming(1, { duration: 520, easing: ORB_EASE });
      setTimeout(() => setHeroVisible(false), 560);
    };
    const hero = heroOrbRef.current;
    const wrap = wrapRef.current;
    if (!hero || !wrap) { fold(); return; }
    hero.measureInWindow((hx, hy, hw, hh) => {
      wrap.measureInWindow((wx, wy) => {
        const t = dockTarget();
        if (t && hw > 0) {
          cx.value = hx + hw / 2 - wx;
          cy.value = hy + hh / 2 - wy;
          sz.value = HERO_ORB;
          dockO.value = 1;
          dockPlacedRef.current = true;
          cx.value = withTiming(t.x, ORB_FLIGHT);
          cy.value = withTiming(t.y, ORB_FLIGHT);
          sz.value = withTiming(t.s, ORB_FLIGHT);
        }
        fold();
      });
    });
  }, [stage]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep the dock orb on its slot: lift while waiting, back into the input
  // while reading, and follow the input as it grows.
  useEffect(() => {
    if (stage !== 'chat' || flightRef.current) return;
    const t = dockTarget();
    if (!t) return;
    if (!dockPlacedRef.current) {
      cx.value = t.x;
      cy.value = t.y;
      sz.value = t.s;
      dockPlacedRef.current = true;
      dockO.value = withTiming(1, { duration: 300 });
      return;
    }
    cx.value = withTiming(t.x, ORB_FLIGHT);
    cy.value = withTiming(t.y, ORB_FLIGHT);
    sz.value = withTiming(t.s, ORB_FLIGHT);
  }, [stage, lifted, layoutTick, dockTarget]); // eslint-disable-line react-hooks/exhaustive-deps

  // While lifted: room under the last message, the status label, and a soft
  // light rising from the bottom of the sheet.
  useEffect(() => {
    liftSpace.value = withTiming(lifted ? LIFT_SPACE : 0, { duration: 600, easing: ORB_EASE });
    liftLabelO.value = withTiming(lifted ? 1 : 0, { duration: lifted ? 450 : 200 });
    auraO.value = withTiming(lifted ? 1 : 0, { duration: 800 });
    auraBreath.value = lifted
      ? withRepeat(withSequence(withTiming(0.7, { duration: 1600 }), withTiming(1, { duration: 1600 })), -1)
      : withTiming(1, { duration: 300 });
    // Only the first wait scrolls down to the orb. A lookup after the reply
    // has started leaves the reader where they are. pendingMsg is read
    // outside the deps on purpose: lifted flips in the same render that sets
    // it, so this render's value is the one that lifted.
    if (lifted && pendingMsg?.content === '') {
      const a = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
      const b = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 650);
      return () => { clearTimeout(a); clearTimeout(b); };
    }
  }, [lifted]); // eslint-disable-line react-hooks/exhaustive-deps

  // A new chat starts with no tail space.
  useEffect(() => { if (stage !== 'chat') questionPin.reset(); }, [stage, questionPin.reset]);

  const dockStyle = useAnimatedStyle(() => ({
    opacity: dockO.value,
    transform: [
      { translateX: cx.value - DOCK_WEB / 2 },
      { translateY: cy.value - DOCK_WEB / 2 },
      { scale: (sz.value * 0.72) / SIGNAL_ORB_SPHERE / DOCK_WEB },
    ],
  }));
  const heroStyle = useAnimatedStyle(() => (heroLeave.value > 0
    ? { height: heroH.value * (1 - heroLeave.value), opacity: 1 - Math.min(1, heroLeave.value * 1.6) }
    : { height: 'auto' as const, opacity: 1 }));
  const heroOrbStyle = useAnimatedStyle(() => ({ opacity: heroLeave.value > 0 ? 0 : 1 }));
  const fieldSlotStyle = useAnimatedStyle(() => ({
    width: fieldW.value,
    marginLeft: -4 * (fieldW.value / FIELD_ORB),
    marginRight: -8 + 8 * (fieldW.value / FIELD_ORB),
  }));
  const liftSpaceStyle = useAnimatedStyle(() => ({ height: liftSpace.value }));
  const liftLabelStyle = useAnimatedStyle(() => ({
    opacity: liftLabelO.value,
    transform: [{ translateY: (1 - liftLabelO.value) * 6 }],
  }));
  const auraStyle = useAnimatedStyle(() => ({ opacity: auraO.value * auraBreath.value }));
  const [auraSize, setAuraSize] = useState({ w: 0, h: 0 });
  const userBubbleBg = themeMode === 'light' ? mixHex(C.background, C.foreground, 0.07) : C.muted;

  // Note: keyboard avoidance is handled by AICoachModal's sheet sizing — the
  // parent shrinks the sheet and lifts it via marginBottom (both platforms)
  // so the input naturally sits above the keyboard. No KeyboardAvoidingView
  // here (it doesn't work reliably inside a transparent Modal).
  return (
    // Swiping steps back through the coach flow. Close dismisses the entire sheet.
    <EdgeSwipeBack onBack={onBack} enabled={!showHistory}>
      {/* Lift light: a soft glow rising from the bottom while Drona works.
          First child, so it paints under the thread and the input. */}
      <Animated.View
        pointerEvents="none"
        style={[s.aura, auraStyle]}
        onLayout={(e) => setAuraSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
      >
        {auraSize.w > 0 && <DronaAura width={auraSize.w} height={auraSize.h} mode={themeMode} fadeTo={C.background} />}
      </Animated.View>

      {workoutContext ? (
        <View style={[s.screenHeader, { borderColor: stage === 'chat' ? C.borderSubtle : 'transparent' }]}>
          <TouchableOpacity onPress={onBack} style={[s.backBtn, { backgroundColor: C.muted }]} hitSlop={8} accessibilityRole="button" accessibilityLabel={tr('Back')}>
            <Icon name="arrow-left" size={16} color={C.foreground} />
          </TouchableOpacity>
          <Text style={[s.screenTitle, { color: C.foreground }]}>{tr('Drona AI · Live session')}</Text>
        </View>
      ) : (
        <View style={s.chatHeader}>
          <ChatGlass>
            <TouchableOpacity
              onPress={() => {
                Keyboard.dismiss();
                track('coach_history_opened', { conversations: conversations.length });
                setShowHistory(true);
              }}
              style={s.headerBtn}
              accessibilityRole="button"
              accessibilityLabel={tr('Your chats')}
            >
              <Icon name="panel-left" size={19} color={C.foreground} />
            </TouchableOpacity>
          </ChatGlass>
          <View style={{ flex: 1 }} />
          <ChatGlass>
            <ReadAloudToggle messages={messages} loading={loading} failed={turnFailed} style={s.headerBtn} />
            {userId && (
              <TouchableOpacity
                onPress={() => { Keyboard.dismiss(); setShowChatSettings(true); }}
                style={s.headerBtn}
                accessibilityRole="button"
                accessibilityLabel={tr('Drona chat settings')}
                accessibilityValue={{ text: DRONA_APPROVAL_OPTIONS.find((option) => option.mode === approval.mode)?.label }}
              >
                <Icon name="settings" size={18} color={C.foreground} />
              </TouchableOpacity>
            )}
            {messages.length > 1 && (
              <TouchableOpacity
                onPress={() => {
                  track('coach_new_chat_started', { messages_count: messages.length });
                  handleStop();
                  clearAppCards();
                  startNewChat();
                }}
                style={s.headerBtn}
                accessibilityRole="button"
                accessibilityLabel={tr('Start a new chat')}
              >
                <Icon name="edit" size={18} color={C.foreground} />
              </TouchableOpacity>
            )}
          </ChatGlass>
          <ChatGlass>
            <TouchableOpacity
              onPress={closeCoach ?? onBack}
              style={s.headerBtn}
              accessibilityRole="button"
              accessibilityLabel={tr('Close Drona AI')}
            >
              <Icon name="x" size={21} color={C.foreground} />
            </TouchableOpacity>
          </ChatGlass>
        </View>
      )}

      {/* Messages. Wrapped so a right swipe that starts on the thread goes
          back too (EdgeSwipeBack): an iOS scroll view claims every drag. */}
      <BackSwipeScroll>
      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        contentContainerStyle={s.chatMessages}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        // Dragging the thread puts the keyboard away, as in other chat apps;
        // iOS otherwise keeps it up through a scroll.
        keyboardDismissMode="on-drag"
        onLayout={questionPin.onScrollLayout}
        onContentSizeChange={questionPin.onContentSizeChange}
      >
        {/* Hero: the empty chat and the first wait. Folds away (height to 0)
            once the first words arrive and the orb has left for the dock. */}
        {heroVisible && !workoutContext && (
          <Animated.View
            style={[s.hero, heroStyle]}
            onLayout={(e) => { if (heroLeave.value === 0) heroH.value = e.nativeEvent.layout.height; }}
          >
            <Animated.View ref={heroOrbRef} collapsable={false} style={[s.heroOrbSlot, heroOrbStyle]} pointerEvents="none">
              <View style={s.heroOrbCanvas}>
                <SignalOrb
                  size={HERO_WEB}
                  state={orbShape}
                  level={orbLevel}
                  particles={2200}
                  color={orbColor}
                  paused={showHistory}
                />
              </View>
            </Animated.View>
            <View style={s.heroText}>
              {stage === 'empty' ? (
                <Animated.View key="greet" entering={FadeIn.duration(300)} style={s.heroTextInner}>
                  <Text style={[s.heroEyebrow, { color: C.textDim }]}>{tr('COACH DRONA')}</Text>
                  <Text style={[s.heroGreeting, { color: C.foreground }]}>{tr('What are we working on today?')}</Text>
                </Animated.View>
              ) : stage === 'first' ? (
                <Animated.View key="status" entering={FadeIn.duration(350)} style={s.heroTextInner}>
                  <PulsingStatus label={statusLabel} color={C.foreground} style={s.heroStatus} />
                </Animated.View>
              ) : null /* folding away: the words have started */}
            </View>
            {stage === 'empty' && (
              <View style={s.heroChips}>
                {HERO_PROMPTS.map((prompt) => (
                  <TouchableOpacity
                    key={prompt}
                    disabled={micBusy} // a send now would throw away what they are saying
                    onPress={() => { sendTriggerRef.current = 'chip'; handleSend(prompt); }}
                    style={[s.heroChip, { backgroundColor: C.card, borderColor: C.borderSubtle, opacity: micBusy ? 0.4 : 1 }]}
                    activeOpacity={0.7}
                    accessibilityRole="button"
                  >
                    <Text style={[s.heroChipText, { color: C.foreground }]}>{prompt}</Text>
                    <Icon name="arrow-up-right" size={13} color={C.textDim} />
                  </TouchableOpacity>
                ))}
              </View>
            )}
          </Animated.View>
        )}

        {messages.map((msg, idx) => {
          // The ordinary chat's stored greeting is replaced by the hero.
          if (idx === 0 && !workoutContext && msg.role === 'assistant') return null;
          // A topic's hidden context: Drona reads it, the chat never shows it.
          if (msg.context) return null;
          // A workout edit proposed on this turn renders under its bubble, so
          // the coach's sentence and the change it describes stay together.
          const edit = edits.find((e) => e.messageId === msg.id);
          // The coach is told to precede the tool call with a short line, but
          // it may emit the tool alone. Then the card IS the message: an empty
          // bubble would otherwise sit above it stuck on "Thinking".
          const create = creates.find((c) => c.messageId === msg.id)
            ?? schedules.find((c) => c.messageId === msg.id)
            ?? dayPlans.find((c) => c.messageId === msg.id)
            ?? outsides.find((c) => c.messageId === msg.id);
          const proposal = appActions[msg.id];
          const hasAppAction = !!proposal && proposal.owner === userId;
          const appAction = hasAppAction ? proposal.action : null;
          const bubbleOnlyHoldsTheCard = msg.role === 'assistant' && msg.content === ''
            && (!!edit || !!create || hasAppAction);
          // A reply with no words yet: the orb says what Drona is doing, so
          // the thread shows nothing until the first word lands.
          if (msg.role === 'assistant' && msg.content === '' && !edit && !create && !hasAppAction) return null;
          // No copy icon under a reply still being written: it would copy half
          // a sentence. It appears the moment the turn finishes.
          // While a turn runs, its assistant bubble is always the last message.
          // Derived from state, so render never reads a mutable ref.
          const streaming = loading && idx === messages.length - 1 && msg.role === 'assistant';
          return (
            <View
              key={msg.id}
              onLayout={questionPin.userLayout(msg.id)}
            >
              {!bubbleOnlyHoldsTheCard && (
              <>
              <Pressable
                onLongPress={() => openSelectSheet(msg)}
                delayLongPress={350}
                accessibilityHint={tr('Press and hold to select text')}
                style={
                  msg.role === 'user'
                    ? [s.chatBubble, s.userBubble, { backgroundColor: userBubbleBg }]
                    // Drona's replies are plain text on the page, no box.
                    : s.assistantPlain
                }
              >
                {msg.role === 'assistant' ? (
                  // Markdown-flavored rendering: bold, bullet lists, citation pills
                  <MessageContent
                    content={msg.content}
                    citations={msg.citations}
                    textColor={C.foreground}
                    streaming={streaming}
                    // Only the newest reply's options can be tapped; the tap is their message.
                    onChoose={!loading && !micBusy && idx === messages.length - 1 ? (text) => handleSend(text) : undefined}
                  />
                ) : (
                  <>
                    {msg.files && msg.files.length > 0 && <SentFiles files={msg.files} />}
                    {msg.content.trim() !== '' && (
                      <Text style={[s.chatText, { color: C.foreground }]}>{msg.content}</Text>
                    )}
                  </>
                )}
                {msg.role === 'assistant' && msg.citations && msg.citations.length > 0 && (
                  <CitationList citations={msg.citations} />
                )}
              </Pressable>
              {!!msg.content && !streaming && (
                <View style={[s.msgActions, msg.role === 'user' ? s.msgActionsRight : s.msgActionsLeft]}>
                  <MessageCopyButton
                    text={plainTextOf(msg)}
                    role={msg.role}
                    surface={workoutContext ? 'live_workout' : 'chat'}
                    onFallback={() => openSelectSheet(msg)}
                  />
                </View>
              )}
              </>
              )}
              {hasAppAction && (
                appAction && userId ? (
                  <AppActionCard
                    key={`${userId}:${proposal.cardKey}`}
                    action={appAction}
                    initialStatus={proposal.status}
                    initialAutomatic={proposal.automatic}
                    onSettled={(st, automatic, said) => setMessages((prev) =>
                      withCardDone(prev, proposal.cardKey, st, { action: appAction, automatic, ...(said ? { said } : {}) }))}
                    db={supabase}
                    userId={userId}
                    claimAutomatic={() => claimAutomatic(msg.id, dronaAppActionApproval(appAction))}
                    onOpen={(route, resumeChat) => {
                      if (resumeChat && coachSessionId != null && typeof route !== 'string' &&
                          (route.pathname === '/upgrade' || route.pathname === '/food-photo' || route.pathname === '/form-check') &&
                          coachSessions.suspend(coachSessionId)) {
                        router.push({ pathname: route.pathname, params: { ...route.params, dronaSession: String(coachSessionId) } });
                      } else {
                        (closeCoach ?? onBack)();
                        router.push(route);
                      }
                    }}
                  />
                ) : (
                  <Text accessibilityLiveRegion="polite" style={{ color: C.textMuted }}>
                    {tr('Drona couldn’t prepare this action. Check the details and ask again.')}
                  </Text>
                )
              )}
              {edit && (
                <WorkoutEditCard
                  edit={edit.edit}
                  result={edit.result}
                  onApply={() => handleApplyEdit(msg.id)}
                />
              )}
              {creates.filter((c) => c.messageId === msg.id).map((c, i) => (
                <FoodCreateCard
                  key={i}
                  create={c.create}
                  result={c.result}
                  busy={c.busy}
                  fallbackMeal={getLogMeal()}
                  onApply={() => void handleApplyCreate(msg.id)}
                />
              ))}
              {schedules.filter((c) => c.messageId === msg.id).map((c) => (
                <ScheduleChangeCard
                  key={c.id}
                  schedule={c.schedule}
                  today={c.today}
                  result={c.result}
                  busy={c.busy}
                  onApply={() => void handleApplySchedule(c.id)}
                />
              ))}
              {dayPlans.filter((c) => c.messageId === msg.id).map((c) => (
                <DayWorkoutCard
                  key={c.id}
                  plan={c.plan}
                  today={c.today}
                  result={c.result}
                  busy={c.busy}
                  onApply={() => void handleApplyDayPlan(c.id)}
                />
              ))}
              {outsides.filter((c) => c.messageId === msg.id).map((c) => (
                <OutsideWorkoutCard
                  key={c.id}
                  log={c.log}
                  today={c.today}
                  routineMatched={c.routineMatched}
                  result={c.result}
                  busy={c.busy}
                  onApply={() => void handleApplyOutside(c.id)}
                />
              ))}
            </View>
          );
        })}
        {/* The question pin's tail space sits right under the thread, above
            the lifted orb's room, so the orb's room shrinking away never
            moves the point it measures from. */}
        <View style={{ height: questionPin.tailSpace }} onLayout={questionPin.onTailLayout} />
        {/* Room for the lifted orb, so it never sits on the last message. */}
        <Animated.View style={liftSpaceStyle} />
      </ScrollView>
      </BackSwipeScroll>

      {/* Quick-question chips (workout mode only). Shown until the user's
          first turn — a single tap beats typing mid-set. Hidden once the
          conversation is underway to keep the sheet clean. */}
      {workoutContext && workoutContext.kind === 'live' && messages.length <= 1 && !loading && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          // flexGrow:0 stops the horizontal ScrollView from expanding to fill
          // the column's vertical space (which would stretch the chips into
          // tall ovals). It then hugs the chip height.
          style={s.suggestionScroll}
          contentContainerStyle={s.suggestionRow}
        >
          {workoutCoachSuggestions(workoutContext).map((sugg) => (
            <TouchableOpacity
              key={sugg}
              disabled={micBusy} // a send now would throw away what they are saying
              onPress={() => { sendTriggerRef.current = 'chip'; handleSend(sugg); }}
              style={[s.suggestionChip, { backgroundColor: C.primarySubtle, borderColor: C.primaryBorder, opacity: micBusy ? 0.4 : 1 }]}
              activeOpacity={0.7}
            >
              <Text style={[s.suggestionChipText, { color: C.accentText }]}>{sugg}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      )}

      {/* Free-tier cap banner (paywall v3): appears when today's allowance
          is spent. The 3 filled pips make the limit visible and fair; the
          CTA opens the reusable /upgrade paywall with chat context. */}
      {capHit && onRequestUpgrade && (
        <View style={[s.capBanner, { backgroundColor: C.primarySubtle, borderColor: C.primaryBorder }]}>
          {capHit === 'cap' && (
            <View style={s.capMeterRow}>
              <View style={[s.capPip, { backgroundColor: C.primary }]} />
              <View style={[s.capPip, { backgroundColor: C.primary }]} />
              <View style={[s.capPip, { backgroundColor: C.primary }]} />
              <Text style={[s.capMeterText, { color: C.textMuted }]}>{tr('3 of 3 free messages used')}</Text>
            </View>
          )}
          <TouchableOpacity
            onPress={() => onRequestUpgrade(capHit)}
            style={[s.capCta, { backgroundColor: C.accent }]}
            accessibilityRole="button"
            accessibilityLabel={tr('Start my 7 days free')}
          >
            <Text style={[s.capCtaText, { color: C.primaryFg }]}>{tr('Start my 7 days free')}</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* P4: coach-proposed target change. Sits above the input as an apply
          card; nothing changes until the user taps Apply. */}
      {targetProposal && (
        <View style={{ marginHorizontal: Spacing.lg, marginBottom: Spacing.sm, padding: Spacing.md, borderRadius: Radius.lg, borderWidth: 1, backgroundColor: C.card, borderColor: C.primaryBorder, gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Icon name="target" size={13} color={C.accentText} />
            <Text style={{ color: C.accentText, fontSize: FontSize.xs, fontWeight: FontWeight.semibold, letterSpacing: 0.3 }}>{tr('NEW TARGETS')}</Text>
          </View>
          <Text style={{ color: C.foreground, fontSize: FontSize.base, fontWeight: FontWeight.semibold }}>
            {[`${targetProposal.calories} kcal`, tr('{n}g protein', { n: targetProposal.protein_g }),
              targetProposal.carb_g != null ? tr('{n}g carb', { n: targetProposal.carb_g }) : null,
              targetProposal.fat_g != null ? tr('{n}g fat', { n: targetProposal.fat_g }) : null].filter(Boolean).join(' · ')}
          </Text>
          {targetProposal.rationale && (
            <Text style={{ color: C.mutedFg, fontSize: FontSize.sm, lineHeight: 19 }}>{targetProposal.rationale}</Text>
          )}
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 4 }}>
            <TouchableOpacity
              onPress={() => { track('coach_targets_dismissed'); settleTargetCard(targetProposal.messageId, 'dismissed'); setTargetProposal(null); }}
              disabled={applyingTargets}
              style={{ flex: 1, alignItems: 'center', paddingVertical: 10, borderRadius: Radius.lg, backgroundColor: C.muted }}
            >
              <Text style={{ color: C.mutedFg, fontSize: FontSize.sm, fontWeight: FontWeight.medium }}>{tr('Dismiss')}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={applyTargetProposal}
              disabled={applyingTargets}
              style={{ flex: 1, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 6, paddingVertical: 10, borderRadius: Radius.lg, backgroundColor: C.accent, opacity: applyingTargets ? 0.6 : 1 }}
            >
              <Icon name="check" size={14} color={C.primaryFg} />
              <Text style={{ color: C.primaryFg, fontSize: FontSize.sm, fontWeight: FontWeight.semibold }}>{tr('Apply')}</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* Input. Also the orb's dock: the orb layer below is positioned in this
          wrapper's coordinates, inside the field while reading and lifted
          above it while waiting. */}
      <View
        ref={wrapRef}
        collapsable={false}
        style={[s.chatInputWrap, { borderTopWidth: 0 }]}
        onLayout={(e) => {
          wrapWidthRef.current = e.nativeEvent.layout.width;
          setLayoutTick((n) => n + 1);
        }}
      >
        <View
          style={[s.chatInputBox, { backgroundColor: C.inputBg, borderColor: C.border }]}
          onLayout={(e) => {
            const { x, y, height } = e.nativeEvent.layout;
            boxLayoutRef.current = { x, y, h: height };
            setLayoutTick((n) => n + 1);
          }}
        >
          {pendingFiles.length > 0 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.attachStrip} contentContainerStyle={s.attachStripRow} keyboardShouldPersistTaps="handled">
              {pendingFiles.map((f) => (
                <View key={f.id} style={[s.attachChip, { backgroundColor: C.muted, borderColor: C.border }]}>
                  {f.kind === 'image' ? (
                    <Image source={{ uri: f.uri }} style={s.attachThumb} />
                  ) : (
                    <View style={s.attachDoc}>
                      <Icon name="file-text" size={14} color={C.textSecondary} />
                      <Text numberOfLines={1} style={[s.attachDocName, { color: C.foreground }]}>{f.name ?? tr('PDF')}</Text>
                    </View>
                  )}
                  <Pressable
                    onPress={() => removeFile(f.id)}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={ATTACH_COPY.removeLabel}
                    style={[s.attachRemove, { backgroundColor: C.foreground }]}
                  >
                    <Icon name="x" size={10} color={C.background} />
                  </Pressable>
                </View>
              ))}
            </ScrollView>
          )}
          <View style={s.chatInputRow}>
            <Animated.View style={[s.fieldOrbSlot, fieldSlotStyle]} />
            {attachOn && (
              <Pressable
                onPress={openAttachMenu}
                disabled={loading}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={ATTACH_COPY.attachLabel}
                style={[s.attachBtn, { opacity: loading ? 0.4 : 1 }]}
              >
                <Icon name="paperclip" size={18} color={C.textSecondary} />
              </Pressable>
            )}
            <TextInput
              value={draft.value}
              onChangeText={draft.onChangeText}
              placeholder={writingMsg ? tr('Drona AI is writing') : workoutContext ? tr('Ask about this set, a swap, form…') : tr('Ask Drona AI anything')}
              placeholderTextColor={C.textMuted}
              style={[s.chatInput, { color: C.foreground }]}
              multiline
              maxLength={500}
              onSubmitEditing={() => { if (!draft.drafting) { if (loading) queueSend(true); else handleSend(); } }}
              blurOnSubmit
            />
            {/* One round button (lib/chatAttach chatRoundSlot): the mic while
                there is nothing to send, send once there is, stop while Drona
                replies. Words typed while he replies wait and go when he is
                done (a clock while they wait; tap it to keep them). A clip in
                progress keeps the mic. */}
            {roundSlot === 'queue' ? (
              <>
              {/* Stop stays within reach while words wait to be sent. */}
              <TouchableOpacity
                onPress={handleStop}
                style={[s.sendBtn, { backgroundColor: C.foreground, marginRight: 6 }]}
                accessibilityRole="button"
                accessibilityLabel={tr('Stop generating')}
                hitSlop={6}
              >
                <View style={[s.stopSquare, { backgroundColor: C.background }]} />
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => { haptics.tick(); queueSend(!queuedSend); }}
                style={[s.sendBtn, { backgroundColor: queuedSend ? C.muted : C.primary }]}
                accessibilityRole="button"
                accessibilityLabel={queuedSend ? tr('Sends when Drona finishes. Tap to hold it.') : tr('Send when Drona finishes')}
                hitSlop={6}
              >
                <Icon name={queuedSend ? 'clock' : 'arrow-up'} size={17} color={queuedSend ? C.textMuted : C.primaryFg} />
              </TouchableOpacity>
              </>
            ) : roundSlot === 'stop' ? (
              <TouchableOpacity
                onPress={handleStop}
                style={[s.sendBtn, { backgroundColor: C.foreground }]}
                accessibilityRole="button"
                accessibilityLabel={tr('Stop generating')}
                hitSlop={6}
              >
                <View style={[s.stopSquare, { backgroundColor: C.background }]} />
              </TouchableOpacity>
            ) : roundSlot === 'mic' ? (
              <MicButton
                purpose="chat"
                size={36}
                disabled={loading}
                onBusyChange={setMicBusy}
                onLive={draft.onLive}
                onText={draft.onText}
              />
            ) : (
              <TouchableOpacity
                onPress={() => handleSend()}
                disabled={!hasSendable(input, pendingFiles)}
                style={[
                  s.sendBtn,
                  { backgroundColor: hasSendable(input, pendingFiles) ? C.primary : C.muted },
                ]}
                accessibilityRole="button"
                accessibilityLabel={tr('Send')}
              >
                <Icon name="arrow-up" size={17} color={hasSendable(input, pendingFiles) ? C.primaryFg : C.textMuted} />
              </TouchableOpacity>
            )}
          </View>
        </View>
        <MedicalDisclaimer variant="line" style={{ marginTop: Spacing.sm }} />

        {/* What Drona is doing, under the lifted orb. */}
        <Animated.View style={[s.liftLabel, liftLabelStyle]} pointerEvents="none">
          {lifted && <PulsingStatus label={statusLabel} color={C.foreground} style={s.liftLabelText} />}
        </Animated.View>
        {/* The dock orb. Mounted from the start (hidden, paused) so the page
            is warm when the hero hands over; it moves and scales, never
            resizes. */}
        <Animated.View style={[s.dockOrb, dockStyle]} pointerEvents="none">
          <SignalOrb
            size={DOCK_WEB}
            state={orbShape}
            level={orbLevel}
            // In the input the orb is drawn at a quarter size: fewer, bolder,
            // brighter dots keep it readable there.
            particles={lifted || stage !== 'chat' ? 2200 : 650}
            brightness={lifted || stage !== 'chat' ? 1 : 1.8}
            color={orbColor}
            paused={stage !== 'chat' || showHistory}
          />
        </Animated.View>
      </View>


      {/* Past chats: a drawer over the whole chat, header included, so the
          thread underneath stays mounted and nothing is re-seeded. */}
      <ChatDrawer
        visible={showHistory}
        conversations={conversations}
        activeId={activeId}
        search={searchChats}
        onClose={() => setShowHistory(false)}
        onNew={() => {
          track('coach_new_chat_started', { messages_count: messages.length, from: 'history' });
          handleStop();
          clearAppCards();
          startNewChat();
          setShowHistory(false);
        }}
        onOpen={(id) => {
          track('coach_conversation_opened', { is_active: id === activeId });
          // A reply still streaming belongs to the thread being left.
          handleStop();
          clearAppCards();
          openConversation(id);
          questionPin.reset();
          setShowHistory(false);
          setTimeout(() => scrollRef.current?.scrollToEnd({ animated: false }), 50);
        }}
        onDelete={(id) => {
          track('coach_conversation_deleted', { was_active: id === activeId });
          if (id === activeId) handleStop();
          deleteConversation(id);
        }}
      />

      {showChatSettings && (
        <DronaChatSettings mode={approval.mode} ready={approval.ready}
          onChange={approval.setMode} onClose={() => setShowChatSettings(false)} />
      )}
      <SelectTextSheet target={sheetTarget} onClose={() => setSheetTarget(null)} />
    </EdgeSwipeBack>
  );
}

// The "why" under a generated workout or plan shows 2 lines. Drona is asked
// for 25 words, but an older reply or a refine can run long, so a tap opens
// the rest instead of losing it behind the ellipsis.
function BriefRationale({ text, color }: { text: string; color: string }) {
  const [open, setOpen] = useState(false);
  // A refine swaps the text: start it closed again.
  useEffect(() => setOpen(false), [text]);
  return (
    <Text
      style={[s.rationaleText, { color }]}
      numberOfLines={open ? undefined : 2}
      onPress={() => setOpen((o) => !o)}
      suppressHighlighting
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      accessibilityHint={open ? undefined : tr('Shows the rest')}
    >
      {text}
    </Text>
  );
}

// One exercise of a built plan, the same row as Today's preview: the form clip
// (it plays while on screen), the name, then sets, reps and rest. A tap on the
// tile or the name opens the exercise drawer (the clip large, the coach's tip,
// the steps, YouTube), so a new user can see what the exercise is before they
// keep it or swap it.
function PlanExerciseRow({ ex, index, first, onSwap }: { ex: GeneratedExercise; index: number; first: boolean; onSwap?: () => void }) {
  const { C } = useTheme();
  // A reply can leave reps out; then the row says the sets alone.
  const metaText = [ex.reps ? `${ex.sets} × ${ex.reps}` : `${ex.sets} sets`, ex.rest ? `${ex.rest} rest` : null].filter(Boolean).join(' · ');
  const spoken = [
    ex.reps ? `${ex.name}, ${ex.sets} sets of ${ex.reps}` : `${ex.name}, ${ex.sets} sets`,
    ex.rest ? `rest ${ex.rest}` : null,
    ex.planned ? `swapped from ${ex.planned.name}` : null,
    ex.note ? 'has a coaching tip' : null,
  ].filter(Boolean).join(', ');
  const details = { muscleGroup: ex.new_exercise?.muscle_group ?? null, cue: ex.note || null, from: 'plan' as const };
  return (
    <ClipRow style={[s.exRow, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: C.borderSubtle }]}>
      {(live) => (
        <>
          <ExerciseClipThumb
            exercise={ex}
            subject={details}
            size={44}
            live={live}
            fallback={
              // No clip yet: the step number, and a tap still opens the drawer.
              <View style={[s.exNoClip, { backgroundColor: C.muted }]}>
                <Text style={[s.exIndex, { color: C.textSecondary }]}>{index + 1}</Text>
                <FormLinkMark />
              </View>
            }
          />
          <Pressable
            onPress={() => openExerciseDetails(ex, details)}
            style={({ pressed }) => [s.exMain, { opacity: pressed ? 0.6 : 1 }]}
            accessibilityRole="button"
            accessibilityLabel={spoken}
            accessibilityHint={tr("Opens how to do it and the coach's tip")}
          >
            <Text style={[s.exName, { color: C.foreground }]}>{ex.name}</Text>
            {ex.planned ? (
              <Text style={[s.exMeta, { color: C.accentText }]}>{tr('Swapped from {name}', { name: ex.planned.name })}</Text>
            ) : null}
            <Text style={[s.exMeta, { color: C.textMuted }]}>{metaText}</Text>
          </Pressable>
          {onSwap ? (
            // Same button as Today's preview: lit once this one is swapped.
            <TouchableOpacity
              onPress={onSwap}
              style={[s.exSwapBtn, { backgroundColor: ex.planned ? C.primaryMuted : C.closeBtn }]}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={tr('Swap {name}', { name: ex.name })}
            >
              <Icon name="shuffle" size={12} color={ex.planned ? C.accentText : C.foreground} />
            </TouchableOpacity>
          ) : null}
        </>
      )}
    </ClipRow>
  );
}

// ─── WorkoutCard (Phase 2.5) ─────────────────────────────────────────────────
// Shared renderer for a single generated workout. Used standalone by
// GenerateWorkoutScreen and as the inner-day card by GeneratePlanScreen.
// Surfaces the coach's `rationale` (workout mode) or the day-level `note`
// (plan mode), plus any per-exercise `note` cues like "RIR 2",
// "hams-focused", or "last set to failure".
function WorkoutCard({
  workout,
  workoutNote,
  showRationale = true,
  animated = false,
  delayMs = 0,
  onSwapExercise,
}: {
  workout: GeneratedWorkout;
  workoutNote?: string;
  showRationale?: boolean;
  animated?: boolean;
  delayMs?: number;
  /** A swap button on each exercise (a built plan, before it is saved). */
  onSwapExercise?: (index: number) => void;
}) {
  const { C } = useTheme();
  const exerciseCountLabel = (workout.exercises.length === 1 ? tr('{n} exercise', { n: workout.exercises.length }) : tr('{n} exercises', { n: workout.exercises.length }));
  // An estimate, so it keeps its ~.
  const durationLabel = workout.estimated_duration_min ? tr(' · ~{estimated_duration_min} min', { estimated_duration_min: workout.estimated_duration_min }) : '';
  // One line under the title: the day's theme, or its focus. A tap opens a
  // longer one; the card is the only place the day note is shown.
  const subLine = workoutNote ?? workout.focus ?? null;
  const [subOpen, setSubOpen] = useState(false);
  const Wrapper: any = animated ? Animated.View : View;
  const wrapperProps: any = animated
    ? { entering: FadeInDown.delay(delayMs).duration(300) }
    : {};
  return (
    <Wrapper
      {...wrapperProps}
      style={[s.resultCard, { backgroundColor: C.card, borderColor: C.borderSubtle }]}
    >
      <View style={s.dayHead}>
        <Text style={[s.dayTitle, { color: C.foreground }]} numberOfLines={1}>{workout.name}</Text>
        <Text style={[s.dayCount, { color: C.textMuted }]}>{exerciseCountLabel}{durationLabel}</Text>
      </View>
      {subLine ? (
        <Text
          style={[s.daySub, { color: C.textMuted }]}
          numberOfLines={subOpen ? undefined : 1}
          onPress={() => setSubOpen((o) => !o)}
          suppressHighlighting
          accessibilityRole="button"
          accessibilityState={{ expanded: subOpen }}
          accessibilityHint={subOpen ? undefined : tr('Shows the rest')}
        >
          {subLine}
        </Text>
      ) : null}

      {showRationale && workout.rationale && (
        <View style={s.whyBlock}>
          <BriefRationale text={workout.rationale} color={C.textSecondary} />
        </View>
      )}

      <View style={s.exList}>
        {workout.exercises.map((ex, ei) => (
          <PlanExerciseRow key={ei} ex={ex} index={ei} first={ei === 0} onSwap={onSwapExercise ? () => onSwapExercise(ei) : undefined} />
        ))}
      </View>
    </Wrapper>
  );
}

// Build the textual recap of a generated plan/workout that we append as the
// "assistant" turn before a refinement, so the model can see what it last
// produced and refine accordingly without us re-implementing tool-result
// plumbing on the client.
function workoutToText(w: GeneratedWorkout): string {
  const lines: string[] = [];
  lines.push(`Name: ${w.name}`);
  if (w.focus) lines.push(`Focus: ${w.focus}`);
  if (w.estimated_duration_min) lines.push(`Estimated duration: ${w.estimated_duration_min} min`);
  if (w.rationale) lines.push(`Rationale: ${w.rationale}`);
  lines.push(`Exercises:`);
  for (const ex of w.exercises) {
    const tail = ex.note ? ` — ${ex.note}` : '';
    lines.push(`  - ${ex.name}: ${ex.sets}×${ex.reps} (${ex.rest})${tail}`);
  }
  return lines.join('\n');
}

function planToText(p: GeneratedPlan): string {
  const lines: string[] = [];
  lines.push(`[Previously generated plan]`);
  lines.push(`Name: ${p.name}`);
  if (p.split_type) lines.push(`Split: ${p.split_type}`);
  if (p.days_per_week) lines.push(`Days/week: ${p.days_per_week}`);
  if (p.rationale) lines.push(`Rationale: ${p.rationale}`);
  for (const w of p.workouts) {
    lines.push('');
    if (w.note) lines.push(`Day note: ${w.note}`);
    lines.push(workoutToText(w));
  }
  return lines.join('\n');
}

// Recap of the active program, sent as the synthetic opener when refining it so
// the model reasons about the live state (mirrors planToText for plans).
function programToText(p: GeneratedProgram): string {
  const lines: string[] = [];
  lines.push(`[Current program]`);
  lines.push(`Title: ${p.title}`);
  if (p.objective) lines.push(`Objective: ${p.objective}`);
  if (p.goal) lines.push(`Goal: ${p.goal}`);
  if (p.target_weight_kg) lines.push(`Target weight: ${p.target_weight_kg} kg`);
  if (p.target_date) lines.push(`Target date: ${p.target_date}`);
  if (p.start_date) lines.push(`Start date: ${p.start_date}`);
  p.phases.forEach((ph, i) => {
    lines.push('');
    lines.push(`Phase ${i + 1}: ${ph.name} (${ph.duration_weeks}w)`);
    const d = ph.diet;
    const macros = [
      d.calories != null ? `${d.calories} kcal` : null,
      d.protein_g != null ? `${d.protein_g}g protein` : null,
      d.carb_g != null ? `${d.carb_g}g carb` : null,
      d.fat_g != null ? `${d.fat_g}g fat` : null,
    ].filter(Boolean).join(', ');
    if (macros) lines.push(`  Diet: ${macros}`);
    // Same reason as the Week line: without it a refine about anything else
    // would drop the long-run Sunday the user already settled.
    if (ph.fuel_days !== undefined) lines.push(`  Fuel days: ${fuelDaysText(ph.fuel_days)}`);
    // Same again for the step and cardio goals the user already agreed to.
    if (ph.activity) lines.push(`  Activity: ${activityText(ph.activity)}`);
    // And for what the phase is judged on, so a refine about calories keeps
    // the hero metric and its targets.
    if (ph.job_text) lines.push(`  Job: ${ph.job_text}`);
    if (ph.metrics && ph.metrics.length > 0) lines.push(`  Metrics: ${metricsText(ph.metrics)}`);
    if (ph.diet_directive) lines.push(`  Diet note: ${ph.diet_directive}`);
    if (ph.training_block) {
      const b = ph.training_block;
      const t = [b.split_type, b.days_per_week ? `${b.days_per_week}d/wk` : null, b.emphasis]
        .filter(Boolean).join(', ');
      if (t) lines.push(`  Training: ${t}`);
      // The schedule the user sees on the phase card. generate_program
      // requires a week_pattern, so a recap without it forced every refine
      // to invent a new week, even a refine that was only about calories.
      const week = weekPatternFor(b);
      if (week) lines.push(`  Week: ${weekPatternText(week)}`);
    }
    if (ph.training_directive) lines.push(`  Training note: ${ph.training_directive}`);
    if (ph.readiness_directive) lines.push(`  Readiness: ${ph.readiness_directive}`);
  });
  return lines.join('\n');
}

// ─── Generate Plan Screen ────────────────────────────────────────────────────
function GeneratePlanScreen({
  onBack,
  onSaveRoutines,
  onRequestUpgrade,
  seed,
  phaseId,
  phaseNumber,
  autoStart,
  signup,
  saving,
  backRef,
}: {
  onBack: () => void;
  onSaveRoutines: (routines: GeneratedWorkout[]) => void;
  onRequestUpgrade?: (kind: 'cap' | 'pro') => void;
  // When present (from the Goal & Plan screen "Build workout split"), pre-seeds
  // the form + prompt so the generated split matches a specific program phase.
  seed?: { goal?: string; days?: string; note?: string };
  // The phase being built. Sent with the request so a free user's first
  // phase-1 build is let through by the server. Also keys the draft
  // (lib/phaseDraft.ts): a built plan is kept on the device until Save, so
  // leaving this screen, closing the sheet or opening the paywall never
  // throws it away, and the next visit opens straight on it.
  phaseId?: string;
  // The phase's number as people read it (1 = first): the title and Save say
  // which phase these workouts are for.
  phaseNumber?: number;
  // Skip the form and build at once (the post-sign-up build and the
  // dashboard's "Build phase 1"). Ignored when a draft is waiting.
  autoStart?: boolean;
  // Sign-up's phase 1 build (lib/signupBuild.ts): no way into the coach menu.
  // Back on the plan opens Drona to change it, and Continue saves it.
  signup?: boolean;
  // Sign-up's Continue is saving: both buttons wait, Continue says so.
  saving?: boolean;
  // Filled with this screen's Back, so the sheet's Android back does the same.
  backRef?: React.MutableRefObject<(() => void) | null>;
}) {
  const { C } = useTheme();
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const clerkAuth = hasClerkKey ? require('@clerk/clerk-expo').useAuth() : null;
  const getToken: ((opts?: { skipCache?: boolean }) => Promise<string | null>) | null = clerkAuth?.getToken ?? null;

  const [goal, setGoal] = useState(seed?.goal ?? '');
  const [days, setDays] = useState(seed?.days ?? '4 days');
  const [sessionLength, setSessionLength] = useState('45-60 min');
  // Open on the range that holds the saved session length (onboarding asks
  // it), so a Build tap with the dropdown untouched keeps the user's number:
  // the server lets a saved time inside the form's range win. Until a pick,
  // only; a user's own choice is never overwritten by this late read.
  const planSupabase = useSupabaseClient();
  const sessionPicked = useRef(false);
  // The saved time, so a custom one no range holds ("15 min") is in the list.
  const [savedSessionMinutes, setSavedSessionMinutes] = useState<number | null>(null);
  const clerkUserId: string | null = clerkAuth?.userId ?? null;
  // The saved time's read: until it is 'ok', the dropdown's default range is
  // not sent (lib/sessionLength.formSessionRange), or a saved 20 would become
  // the default's 60. A failed read sends nothing either.
  const [sessionRead, setSessionRead] = useState<'pending' | 'ok' | 'failed' | 'none'>(
    () => (!isSupabaseConfigured || !clerkUserId ? 'none' : 'pending'),
  );
  useEffect(() => {
    if (!isSupabaseConfigured || !planSupabase || !clerkUserId) { setSessionRead('none'); return; }
    let live = true;
    loadProfileRow(planSupabase, clerkUserId)
      .then((row) => {
        if (!live) return;
        setSavedSessionMinutes(sessionMinutesValue(row?.session_minutes));
        if (!sessionPicked.current) setSessionLength(coachFormSessionOption(row?.session_minutes));
        setSessionRead('ok');
      })
      .catch(() => { if (live) setSessionRead('failed'); });
    return () => { live = false; };
  }, [planSupabase, clerkUserId]);
  const [level, setLevel] = useState<'Beginner' | 'Intermediate' | 'Advanced'>('Intermediate');
  const [loading, setLoading] = useState(false);
  // Kept for back-compat with the runGeneration signature; the inline
  // refine UI it used to drive has been replaced by the conversational
  // RefineChatScreen, so `refining` only ever transitions to true now
  // if a future caller passes isRefine=true to runGeneration.
  const [refining, setRefining] = useState(false);
  const [coachIntent, setCoachIntent] = useState('');
  // What the orb says on the wait screen.
  const [genStatus, setGenStatus] = useState<GenStatus>(GEN_START);
  // Day count from the plan skeleton, for "Filling in day 2 of 4".
  const planDaysRef = useRef(0);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [result, setResult] = useState<GeneratedPlan | null>(null);
  useCoachBusy(loading || refining, !!errorText, !!result);
  // True while the phase draft is being read, so the form never flashes
  // before a waiting draft (or an auto build) takes the screen.
  const [restoring, setRestoring] = useState(!!phaseId);
  // Toggled by the "Refine with AI" button on the result view. When true
  // (and result is non-null), we mount RefineChatScreen instead of the
  // result card. The chat hands back the updated plan via onRefined,
  // at which point we clear this flag and the result card re-renders
  // with the refined version.
  const [showRefineChat, setShowRefineChat] = useState(false);
  // Toggled by the "Or chat with Coach Drona to refine" button on the
  // form view. When true (and result is null), we mount RefineChatScreen
  // in 'discuss' kind so the user can talk through the plan with Coach
  // Drona before generation. When Drona emits generate_plan, the same
  // onRefined callback flows into the result card with the Save button.
  // Reuses the refine machinery — same backend mode, same structured
  // output handling — just a different opener and starter.
  const [showDiscussChat, setShowDiscussChat] = useState(false);
  // Conversation history (carries across refinements). Stored in a ref so
  // mid-stream callbacks read the latest value without re-binding.
  const conversationRef = useRef<{ role: string; content: string }[]>([]);
  // Abort handle for the in-flight stream. Cancelled on screen dismiss /
  // unmount so a backgrounded request doesn't keep burning tokens and
  // late callbacks don't land on an unmounted component.
  const streamRef = useRef<{ abort: () => void } | null>(null);
  useEffect(() => {
    return () => {
      streamRef.current?.abort();
      streamRef.current = null;
    };
  }, []);
  // Each run takes a number and Stop bumps it. Whatever a run does after an
  // await first checks it still owns the screen, so a run stopped during the
  // token fetch (or the guest demo timer) never starts a stream nobody wants
  // or pops a result card for a build the user cancelled.
  const runIdRef = useRef(0);
  // Stop generating: abort the request and drop back to the form with the
  // fields as they were. Nothing has been saved, so there is nothing to undo.
  // If the structured result had already landed, the result card shows.
  const handleStopGeneration = () => {
    runIdRef.current += 1;
    streamRef.current?.abort();
    streamRef.current = null;
    setLoading(false);
    setRefining(false);
    setCoachIntent('');
    haptics.tick();
    track('coach_generation_stopped', { mode: 'generate_plan', had_partial: coachIntent.length > 0 });
  };

  // The form's range, once it can be trusted: picked by the user, or opened on
  // their saved time. Before that, the prompt names no range and the server
  // keeps the saved time (sessionTime.sessionCap).
  const formSession = formSessionRange({ picked: sessionPicked.current, read: sessionRead, value: sessionLength });
  const buildInitialPrompt = () =>
    // An automatic build has no form answers, so it asks Drona to use what
    // the profile already says rather than the form's defaults.
    autoStart && seed?.note ? phaseBuildPrompt(seed.note) :
    // Gate on the NOTE, not just `seed`: the note is the entire substance of a
    // phase-seeded build (it carries the split + cadence). Without it this
    // branch would emit "Design my training split. undefined Keep sessions..."
    // — strictly worse than the generic branch, which at least has goal + days.
    seed?.note
      // Phase-seeded build: the note carries the phase's exact split + cadence
      // (which may be a multi-day rotation, not a weekly count), so follow it
      // rather than imposing a "${days}/week" that would misrepresent it.
      ? `Design my training split. ${seed.note} ${formSession ? `Keep sessions about ${formSession}` : 'Keep my saved session length (45-60 minutes if none is saved)'}, ${level} level. Match that split and cadence exactly, do not convert it into a generic fixed number of days per week. Use my training data for exercise selection, volume, and progression. Give each day a short "note" with its theme. Before calling generate_plan, write one short sentence (5-15 words) signaling your intent.`
      : `Design a multi-day training plan for me. Goal: ${goal || 'general fitness'}. ${days}/week, ${formSession ? `${formSession} sessions` : 'sessions at my saved length (45-60 minutes if none is saved)'}, ${level} level. Use my training data to choose appropriate volume, exercise selection, and progression. Give each day a short "note" with its theme. Before calling generate_plan, write one short sentence (5-15 words) signaling your intent.`;

  const runGeneration = async (
    conversation: { role: string; content: string }[],
    isRefine: boolean,
  ) => {
    const runId = ++runIdRef.current;
    setErrorText(null);
    setCoachIntent('');
    setGenStatus(GEN_START);
    if (isRefine) setRefining(true);
    else setLoading(true);

    // Guest fallback (no Supabase / no Clerk): minimal mock so the demo UI still works.
    if (!isSupabaseConfigured || !getToken) {
      setTimeout(() => {
        if (runIdRef.current !== runId) return;
        setResult({
          name: 'Demo Plan',
          rationale: tr('Demo plan (guest mode). Sign in to get a real coach-designed plan that uses your training data.'),
          split_type: 'Push/Pull/Legs',
          days_per_week: 3,
          workouts: [
            {
              name: 'Push Day', note: tr('Chest-led, RIR 1-2'),
              exercises: [
                { name: 'Bench Press', sets: 4, reps: '6-8', rest: '120s', note: tr('Top set heavy, RIR 1') },
                { name: 'Incline DB Press', sets: 3, reps: '8-12', rest: '90s', note: tr('Hams of the chest, push hard') },
              ],
            },
            {
              name: 'Pull Day', note: tr('Back volume + biceps'),
              exercises: [
                { name: 'Pull-ups', sets: 4, reps: '6-10', rest: '120s' },
                { name: 'Barbell Row', sets: 3, reps: '8-10', rest: '90s', note: tr('Strict, no body english') },
              ],
            },
          ],
        });
        setLoading(false);
        setRefining(false);
      }, 600);
      return;
    }

    const { token, timedOut: tokenTimedOut } = await turnToken(getToken!);
    if (runIdRef.current !== runId) return;
    if (!token) {
      setErrorText(noTokenLine(tokenTimedOut));
      setLoading(false);
      setRefining(false);
      return;
    }

    // Per-invocation flag: did the live `structured` SSE event fire and
    // get handled here, or did the stream end without it? Lets the onDone
    // fallback know whether to ALSO write conversationRef. Using a
    // closure variable instead of a ref because it's stream-scoped, not
    // component-scoped — each runGeneration call gets its own.
    let handledStructured = false;

    // Cancel any prior stream before opening a new one. Belt-and-suspenders
    // — `loading`/`refining` flags already gate the UI, but this prevents
    // any future code path that bypasses them from leaking concurrent
    // streams.
    streamRef.current?.abort();
    streamRef.current = callAICoachStreaming(
      conversation,
      token,
      {
        onDelta: (chunk) => setCoachIntent((prev) => prev + chunk),
        onStatus: (phase, payload) => {
          const next = genStatusFor(phase, payload);
          if (next && runIdRef.current === runId) setGenStatus(next);
        },
        // The plan's shape lands first (~5s), then each day fills in.
        onPlanSkeleton: (sk) => {
          if (runIdRef.current !== runId) return;
          planDaysRef.current = sk.days.length;
          setGenStatus({ label: tr('Laying out your week'), state: 'thinking' });
        },
        onPlanDay: (index) => {
          if (runIdRef.current !== runId) return;
          const total = planDaysRef.current;
          setGenStatus({
            label: total > 0 ? tr('Filling in day {min} of {total}', { min: Math.min(index + 1, total), total }) : tr('Filling in your days'),
            state: 'searching',
          });
        },
        onStructured: ({ name, input }) => {
          if (name === 'generate_plan') {
            handledStructured = true;
            const p = structuredToPlan(input);
            setResult(p);
            conversationRef.current = [
              ...conversation,
              { role: 'assistant', content: planToText(p) },
            ];
            // Loading/refining flags stay set until `done` — `structured`
            // arrives before stream finalization, so flipping flags here
            // would let a quick second refine overlap streams.
          }
        },
        onDone: ({ structured }) => {
          // Defensive fallback if the live `structured` event was missed
          // (e.g. mid-stream reconnect). The previous version checked
          // `!result` from the closure, which is stale on refine turns
          // (already truthy) — so the card updated but conversationRef
          // silently stayed on the previous plan, sending stale context
          // on the next refine. Use the per-call flag instead.
          if (!handledStructured && structured?.name === 'generate_plan') {
            const p = structuredToPlan(structured.input);
            setResult(p);
            conversationRef.current = [
              ...conversation,
              { role: 'assistant', content: planToText(p) },
            ];
          }
          setLoading(false);
          setRefining(false);
          streamRef.current = null;
        },
        onRestart: () => { setCoachIntent(''); planDaysRef.current = 0; },
        onError: (err) => {
          setErrorText(err);
          setLoading(false);
          setRefining(false);
          streamRef.current = null;
        },
        // Plan generation is Pro, so a free user 402s here. Without this the
        // 402 fell through to the generic "Something broke on my end", which
        // reads as a crash for what is really an upgrade prompt. callAICoach-
        // Streaming only routes 402s when onCapHit is present.
        onCapHit: (kind) => {
          setLoading(false);
          setRefining(false);
          streamRef.current = null;
          onRequestUpgrade?.(kind);
        },
      },
      // phaseId only on a fresh build: each request carrying it spends one of a
      // free user's 3 phase-1 tries. (Refine runs through RefineChatScreen in
      // refine_plan mode; with the phase id it spends one of the free user's
      // 40 refine turns on that draft instead, try_claim_free_phase_refine.)
      {
        forceTool: 'generate_plan',
        phaseId: isRefine ? undefined : phaseId,
        freshToken: freshTokenFrom(getToken),
      },
    );
  };

  const handleGenerate = async () => {
    const prompt = buildInitialPrompt();
    conversationRef.current = [{ role: 'user', content: prompt }];
    await runGeneration(conversationRef.current, false);
  };

  // On open: a waiting draft wins (it is what the user built and has not
  // saved); else an automatic build starts. Runs once per phase.
  const openedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!phaseId) { setRestoring(false); return; }
    if (openedFor.current === phaseId) return;
    openedFor.current = phaseId;
    let alive = true;
    readPhaseDraft(phaseId).then(async (d) => {
      if (!alive) return;
      setRestoring(false);
      if (d) {
        setResult(d.plan);
        conversationRef.current = [{ role: 'assistant', content: planToText(d.plan) }];
        track('phase_draft_restored', { source: d.source, workouts: d.plan.workouts.length, age_hours: Math.round((Date.now() - d.builtAt) / 3600000) });
        return;
      }
      if (autoStart && seed?.note) void handleGenerate();
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phaseId]);

  // Every plan this screen holds for a phase is kept as its draft, refined
  // versions included, until Save clears it (handleSaveRoutines).
  useEffect(() => {
    if (phaseId && result) void writePhaseDraft(phaseId, result, 'build');
  }, [phaseId, result]);

  // Swap an exercise on the built plan before it is saved, like Today's
  // preview (lib/planSwap.ts). The swap is the plan's: the draft keeps it and
  // Save writes it. Guests have no catalog, so they get no swap button.
  const [swapping, setSwapping] = useState<{ day: number; index: number } | null>(null);
  const swapCatalog = useSwapCatalog(!!result, !!swapping, phaseId, !!result, phaseId);
  const openPlanSwap = (day: number, index: number) => {
    track('plan_swap_opened', { signup: !!signup, swapped_already: !!result?.workouts[day]?.exercises[index]?.planned });
    setSwapping({ day, index });
  };

  // Sign-up: the film tour on top says where this build stands.
  const signupState = signup ? signupBuildStateOf({ building: loading || restoring, hasPlan: !!result, failed: !!errorText }) : null;
  useEffect(() => {
    if (signup) reportSignupBuild(signupState);
  }, [signup, signupState]);
  useEffect(() => () => { if (signup) reportSignupBuild(null); }, [signup]);

  // Opens the Drona chat on this plan.
  const openRefine = () => setShowRefineChat(true);

  // Sign-up: Back never reaches the coach menu (lib/signupBuild.ts).
  const signupBack = () => {
    // Saving: the sheet closes by itself once the routines land.
    if (saving) return;
    const step = signupPlanBack({ hasPlan: !!result, refineOpen: showRefineChat, building: loading || refining, swapOpen: !!swapping });
    if (step === 'close_swap') setSwapping(null);
    else if (step === 'open_refine') { track('signup_plan_refine_opened', { from: 'back' }); openRefine(); }
    else if (step === 'close_refine') setShowRefineChat(false);
    else if (step === 'close_sheet') onBack();
  };
  // The sheet's Android back asks this screen first: always on sign-up, and
  // anywhere while a swap list is open (back returns to the plan).
  // Set after each commit, never during render (a render that is thrown away
  // must not leave its handler behind). Cleared when the screen goes.
  const signupBackRef = useRef(signupBack);
  signupBackRef.current = signupBack;
  useEffect(() => {
    if (!backRef) return;
    backRef.current = signup ? () => signupBackRef.current() : swapping ? () => setSwapping(null) : null;
  });
  useEffect(() => () => { if (backRef) backRef.current = null; }, [backRef]);

  // ── Discuss chat (pre-generate conversational) ──────────────────────────
  // Mounted instead of the form when the user taps "Or chat with Coach
  // Drona to refine" without having generated a plan yet. Coach Drona
  // probes priorities, can pull training data, and on user confirmation
  // emits generate_plan. The structured output flows into setResult via
  // onRefined, dropping the user on the result card with the Save All
  // Routines button — same finish line as form-based generation.
  if (!result && showDiscussChat) {
    return (
      <RefineChatScreen
        kind="discuss"
        mode="refine_plan"
        phaseId={phaseId}
        onRequestUpgrade={onRequestUpgrade}
        onBack={() => setShowDiscussChat(false)}
        onRefined={(next) => {
          const p = next as GeneratedPlan;
          setResult(p);
          setShowDiscussChat(false);
          // Seed the conversation ref so a follow-up "Refine with AI"
          // from the result card has the just-built plan as the assistant
          // turn it can reason about.
          conversationRef.current = [
            { role: 'assistant', content: planToText(p) },
          ];
        }}
      />
    );
  }

  // ── Refine chat (conversational) ────────────────────────────────────────
  // Same pattern as GenerateWorkoutScreen — mounted instead of the
  // result card when the user taps "Refine with AI". Each visit seeds
  // the chat with the CURRENT plan so re-entering refine after a
  // successful iteration uses the refined version as context.
  if (result && showRefineChat) {
    return (
      <RefineChatScreen
        kind="refine"
        mode="refine_plan"
        plan={result}
        phaseId={phaseId}
        onRequestUpgrade={onRequestUpgrade}
        onBack={() => setShowRefineChat(false)}
        onRefined={(next) => {
          setResult(next as GeneratedPlan);
          setShowRefineChat(false);
        }}
      />
    );
  }

  // ── Swap list for one exercise (lib/planSwap.ts) ─────────────────────────
  const swapEx = result && swapping ? result.workouts[swapping.day]?.exercises[swapping.index] : null;
  if (result && swapping && swapEx) {
    const { day, index } = swapping;
    const workout = result.workouts[day];
    return (
      <ExerciseSwapList
        from={swapFromFor(swapEx, swapCatalog.exercises)}
        original={swapEx.planned ? swapFromFor(swapEx.planned, swapCatalog.exercises) : null}
        exercises={swapCatalog.exercises}
        doneIds={swapCatalog.doneIds}
        kit={swapCatalog.kit}
        ruledOut={swapCatalog.ruledOut}
        excludeIds={swapExcludeIds(workout, index, swapCatalog.exercises)}
        scopeNote={tr('It saves with your plan.')}
        backLabel={tr('Back to the plan')}
        emptyNote={tr('No close match for this one. Keep it, or ask Drona AI to change it.')}
        onPick={(row, tier) => {
          track('plan_exercise_swapped', {
            signup: !!signup, tier, done_before: swapCatalog.doneIds.has(row.id), tagged: !!row.swap_pattern,
            // Which lift was the plan's and which is theirs. Without it a check
            // of the saved plan blames Drona for the person's own pick.
            planned: (swapEx.planned ?? swapEx).name, to: row.created_by ? 'own exercise' : row.name,
            ruled_out: !!breaks(row, swapCatalog.ruledOut),
          });
          haptics.selection();
          const next = swapPlanExercise(result, day, index, row);
          setResult(next);
          conversationRef.current = [{ role: 'assistant', content: planToText(next) }];
          setSwapping(null);
        }}
        onRestore={() => {
          track('plan_swap_undone', { signup: !!signup });
          const next = restorePlanExercise(result, day, index);
          setResult(next);
          conversationRef.current = [{ role: 'assistant', content: planToText(next) }];
          setSwapping(null);
        }}
        onBack={() => setSwapping(null)}
      />
    );
  }

  // ── Result view ─────────────────────────────────────────────────────────
  // No KeyboardAvoidingView here — there is no TextInput on this screen,
  // and the parent AICoachModal already handles iOS keyboard avoidance
  // for any chat sub-screens via its sheet's marginBottom.
  if (result) {
    return (
      <View style={{ flex: 1 }}>
        <View style={[s.screenHeader, { borderColor: C.borderSubtle }]}>
          <TouchableOpacity
            // A phase plan is a draft: Back leaves it waiting instead of
            // dropping the user on an empty form (one way plans were lost).
            onPress={() => {
              if (signup) { signupBack(); return; }
              if (phaseId) { onBack(); return; }
              setResult(null); setShowRefineChat(false); conversationRef.current = [];
            }}
            disabled={saving}
            style={[s.backBtn, { backgroundColor: C.muted }, saving && { opacity: 0.4 }]}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={signup ? tr('Change these with Drona AI') : tr('Back')}
          >
            <Icon name="arrow-left" size={16} color={C.foreground} />
          </TouchableOpacity>
          <SparkleIcon size={16} color={C.accentText} />
          <Text style={[s.screenTitle, { color: C.foreground }]}>
            {phaseId && phaseNumber ? tr('Phase {phaseNumber} workouts', { phaseNumber }) : tr('Your Plan')}
          </Text>
        </View>
        <ClipScrollView contentContainerStyle={{ padding: Spacing.xl, paddingBottom: 24, gap: 16 }}>
          {/* Plan header + plan-level rationale (the "why" for the whole program) */}
          <Animated.View
            entering={FadeInDown.duration(300)}
            style={[s.resultCard, { backgroundColor: C.card, borderColor: C.borderSubtle }]}
          >
            <Text style={[s.planTitle, { color: C.foreground }]}>{result.name}</Text>
            {(result.split_type || result.days_per_week) && (
              <Text style={[s.planMeta, { color: C.textMuted }]}>
                {[
                  result.split_type,
                  result.days_per_week ? `${result.days_per_week} day${result.days_per_week === 1 ? '' : 's'} a week` : null,
                ].filter(Boolean).join(' · ')}
              </Text>
            )}
            {result.rationale && (
              <View style={s.whyBlock}>
                <BriefRationale text={result.rationale} color={C.textSecondary} />
              </View>
            )}
          </Animated.View>

          {/* Per-day workout cards — rationale is plan-level, so suppress here */}
          {result.workouts.map((workout, wi) => (
            <WorkoutCard
              key={wi}
              workout={workout}
              workoutNote={workout.note}
              showRationale={false}
              animated
              delayMs={(wi + 1) * 80}
              onSwapExercise={swapCatalog.available && !refining && !saving ? (ei) => openPlanSwap(wi, ei) : undefined}
            />
          ))}

          {errorText && (
            <View style={[s.errorBanner, { backgroundColor: C.muted }]}>
              <Icon name="alert-circle" size={14} color={C.textMuted} />
              <Text style={[s.errorBannerText, { color: C.mutedFg }]}>{errorText}</Text>
            </View>
          )}
        </ClipScrollView>

        {/*
          Action row: "Refine with AI" (secondary) opens RefineChatScreen
          to iterate on the plan conversationally; "Save All Routines"
          (primary) commits each day as a routine. Stacked vertically in
          the same s.refineWrap container the inline refine input used
          to live inside.
        */}
        <View style={[s.refineWrap, { backgroundColor: C.background, borderColor: C.borderSubtle }]}>
          <TouchableOpacity
            onPress={() => { if (signup) track('signup_plan_refine_opened', { from: 'button' }); openRefine(); }}
            disabled={refining || saving}
            style={[s.secondaryBtn, { backgroundColor: C.muted }, (refining || saving) && { opacity: 0.6 }]}
          >
            <Icon name="message-circle" size={14} color={C.mutedFg} />
            <Text style={[s.secondaryBtnText, { color: C.mutedFg }]}>{signup ? tr('Change something with Drona AI') : phaseId ? tr('Talk it through with Drona AI') : tr('Refine with AI')}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => onSaveRoutines(result.workouts)}
            disabled={refining || saving}
            style={[[s.primaryBtn, { backgroundColor: C.accent }], (refining || saving) && { opacity: 0.6 }]}
          >
            {saving
              ? <ActivityIndicator size="small" color={C.primaryFg} />
              : <Icon name="check" size={16} color={C.primaryFg} />}
            <Text style={[s.primaryBtnText, { color: C.primaryFg }]}>{saving ? tr('Saving your workouts…') : signup ? tr('Continue') : phaseId ? (phaseNumber ? tr('Save phase {phaseNumber} workouts', { phaseNumber }) : tr('Save these workouts')) : tr('Save All Routines')}</Text>
          </TouchableOpacity>
          {signup ? (
            <Text style={[s.draftNote, { color: C.textMuted }]}>
              {tr('Change them any time with Drona AI.')}
            </Text>
          ) : phaseId ? (
            <Text style={[s.draftNote, { color: C.textMuted }]}>
              {tr('Nothing is saved until you tap Save. I keep this draft for you.')}
            </Text>
          ) : (
            <Text style={[s.draftNote, { color: C.textMuted }]}>
              {tr('Change them any time with Drona AI.')}
            </Text>
          )}
        </View>
      </View>
    );
  }

  // Reading the draft: a quiet frame, never the form.
  if (restoring) return <View style={{ flex: 1 }} />;

  // ── Loading state (first generation only — refinement now happens in a
  // separate RefineChatScreen mounted via showRefineChat, not over the card).
  if (loading) {
    return (
      <View style={{ flex: 1 }}>
        <View style={[s.screenHeader, { borderColor: C.borderSubtle }]}>
          {/* Sign-up: the plan is on its way, so no Back (lib/signupBuild.ts). */}
          {!signup && (
            <TouchableOpacity onPress={onBack} style={[s.backBtn, { backgroundColor: C.muted }]} hitSlop={8} accessibilityRole="button" accessibilityLabel={tr('Back')}>
              <Icon name="arrow-left" size={16} color={C.foreground} />
            </TouchableOpacity>
          )}
          <SparkleIcon size={16} color={C.accentText} />
          {/* A phase build says what is being built, so the wait is not a mystery. */}
          <Text style={[s.screenTitle, { color: C.foreground }]}>{phaseId ? buildWaitTitle(phaseNumber) : tr('Generating…')}</Text>
        </View>
        <View style={s.loadingWrap}>
          <OrbStage
            state={genStatus.state}
            label={genStatus.label}
            detail={coachIntent || (phaseId ? buildWaitDetail(phaseNumber) : tr('Drona AI is designing your plan'))}
          />
          {!signup && (
          <TouchableOpacity
            onPress={handleStopGeneration}
            style={[s.loadingStopBtn, { borderColor: C.border }]}
            accessibilityRole="button"
            accessibilityLabel={tr('Stop generating')}
          >
            <View style={[s.stopSquare, { backgroundColor: C.foreground }]} />
            <Text style={[s.loadingStopText, { color: C.foreground }]}>{tr('Stop')}</Text>
          </TouchableOpacity>
          )}
        </View>
      </View>
    );
  }

  // ── Form ────────────────────────────────────────────────────────────────
  return (
    <View style={{ flex: 1 }}>
      <View style={[s.screenHeader, { borderColor: C.borderSubtle }]}>
        <TouchableOpacity onPress={onBack} style={[s.backBtn, { backgroundColor: C.muted }]} hitSlop={8} accessibilityRole="button" accessibilityLabel={tr('Back')}>
          <Icon name="arrow-left" size={16} color={C.foreground} />
        </TouchableOpacity>
        <SparkleIcon size={16} color={C.accentText} />
        <Text style={[s.screenTitle, { color: C.foreground }]}>{tr('Generate Plan')}</Text>
      </View>

      <ScrollView contentContainerStyle={s.formContent}>
        {/* Goal */}
        <View style={s.formField}>
          <View style={s.formLabelRow}>
            <Icon name="target" size={12} color={C.mutedFg} />
            <Text style={[s.formLabel, { color: C.mutedFg }]}>{tr('Your Goal')}</Text>
          </View>
          <TextInput
            value={goal}
            onChangeText={setGoal}
            placeholder={tr('e.g. Build muscle, lose fat, get stronger...')}
            placeholderTextColor={C.textMuted}
            style={[s.formInput, { backgroundColor: C.inputBg, color: C.foreground, borderColor: C.border }]}
          />
        </View>

        {/* Days + Session Length. For a phase-seeded build the cadence comes
            from the phase (which may be a rotation, not a weekly count), so the
            Days/Week picker is replaced by a read-only "follows your phase". */}
        <View style={s.formRow}>
          <View style={[s.formField, { flex: 1 }]}>
            <View style={s.formLabelRow}>
              <Icon name="calendar" size={12} color={C.mutedFg} />
              <Text style={[s.formLabel, { color: C.mutedFg }]}>{seed?.note ? tr('Cadence') : tr('Days/Week')}</Text>
            </View>
            {/* Same `seed?.note` condition buildInitialPrompt uses, so the
                picker never claims "follows your phase" while the prompt is
                actually sending the generic days-based request. */}
            {seed?.note ? (
              <View style={[s.formInput, { backgroundColor: C.inputBg, borderColor: C.border, justifyContent: 'center' }]}>
                <Text style={{ color: C.mutedFg, fontSize: FontSize.sm }}>{tr('Follows your phase')}</Text>
              </View>
            ) : (
              <DropdownPicker options={DAYS_OPTIONS} value={days} onSelect={setDays} />
            )}
          </View>
          <View style={[s.formField, { flex: 1 }]}>
            <View style={s.formLabelRow}>
              <Icon name="clock" size={12} color={C.mutedFg} />
              <Text style={[s.formLabel, { color: C.mutedFg }]}>{tr('Session Length')}</Text>
            </View>
            <DropdownPicker
              options={coachFormSessionChoices(savedSessionMinutes)}
              value={sessionLength}
              onSelect={(v) => { sessionPicked.current = true; setSessionLength(v); }}
            />
          </View>
        </View>

        {/* Experience Level */}
        <View style={s.formField}>
          <View style={s.formLabelRow}>
            <SparkleIcon size={12} color={C.mutedFg} />
            <Text style={[s.formLabel, { color: C.mutedFg }]}>{tr('Experience Level')}</Text>
          </View>
          <View style={[s.levelRow, { borderColor: C.border }]}>
            {(['Beginner', 'Intermediate', 'Advanced'] as const).map((lv) => (
              <TouchableOpacity
                key={lv}
                onPress={() => setLevel(lv)}
                style={[
                  s.levelBtn,
                  level === lv && { backgroundColor: C.primary },
                  { borderColor: C.border },
                ]}
              >
                <Text style={[
                  s.levelBtnText,
                  { color: C.mutedFg },
                  level === lv && { color: C.primaryFg, fontWeight: FontWeight.semibold },
                ]}>{tr(lv)}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        {errorText && (
          <View style={[s.errorBanner, { backgroundColor: C.muted }]}>
            <Icon name="alert-circle" size={14} color={C.textMuted} />
            <Text style={[s.errorBannerText, { color: C.mutedFg }]}>{errorText}</Text>
          </View>
        )}

        {/* Generate button */}
        <TouchableOpacity
          onPress={handleGenerate}
          disabled={loading}
          style={[[s.primaryBtn, { backgroundColor: C.accent }]]}
        >
          <SparkleIcon size={16} color={C.primaryFg} />
          <Text style={[s.primaryBtnText, { color: C.primaryFg }]}>{tr('Generate Plan')}</Text>
        </TouchableOpacity>

        {/* Chat alternative — opens the discuss flow (RefineChatScreen in
            discuss kind). Coach Drona probes priorities, optionally pulls
            training data, and emits generate_plan on confirmation — at
            which point the user lands on the result card with the Save
            All Routines button. */}
        <TouchableOpacity
          onPress={() => setShowDiscussChat(true)}
          style={[s.secondaryBtn, { backgroundColor: C.muted }]}
        >
          <Icon name="message-circle" size={14} color={C.mutedFg} />
          <Text style={[s.secondaryBtnText, { color: C.mutedFg }]}>{tr('Or chat with Drona AI to refine')}</Text>
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}

// ─── Generate Program Screen ─────────────────────────────────────────────────
/**
 * The program the user already follows, when the program chat is opened to
 * CHANGE it (Goal & Plan's "Adjust with Drona"): Drona's greeting says where
 * they are instead of offering to build a new program. The server already
 * reads the active program into every mode's context; this only sets the
 * conversation's opening.
 */
export interface ExistingProgramOpener {
  title: string;
  phaseName: string;
  /** The week inside the phase, when the phase is the one running now. */
  week: number | null;
  weeks: number | null;
}

// Coach designs a scheduled multi-week program through conversation
// (discuss_program), emits it via generate_program, and the user reviews the
// phase timeline and taps Apply. Apply (handleSaveProgram in the parent)
// persists the program + phases and points the machine-read nutrition targets at
// the active phase. Mirrors GeneratePlanScreen's discuss-then-result shape.
function GenerateProgramScreen({
  onBack,
  onApply,
  onRequestUpgrade,
  initialDraft,
  existing,
}: {
  onBack: () => void;
  onApply: (program: GeneratedProgram) => void;
  onRequestUpgrade?: (kind: 'cap' | 'pro') => void;
  initialDraft?: string;
  existing?: ExistingProgramOpener;
}) {
  const { C } = useTheme();
  const [result, setResult] = useState<GeneratedProgram | null>(null);
  // Its chat (RefineChatScreen) reports busy; this adds that a program exists.
  useCoachBusy(false, false, !!result);
  const [showRefine, setShowRefine] = useState(false);
  // A NEW program starts with the question screens (components/program/
  // GoalIntake), then the chat opens on the answers and Drona proposes the
  // phases and asks to confirm. Changing a program, or a typed request,
  // goes straight to the chat. 'asking': on the questions. 'skipped': the
  // open chat. Answers: the chat, sent with them.
  const [intake, setIntake] = useState<'asking' | 'skipped' | GoalIntakeAnswers>(
    () => (existing || initialDraft ? 'skipped' : 'asking'),
  );
  // The last answers, so Back from the chat or the program reopens them on review.
  // Intended: Back leaves the chat, and "Ask Drona to plan it" then starts a
  // fresh one on the (maybe changed) answers. The old talk is not carried over.
  const [lastAnswers, setLastAnswers] = useState<GoalIntakeAnswers | undefined>(undefined);
  // The plan is written in kg; its sentences are shown in the person's unit.
  const planUnits = useUnits();
  const intakeSend = useMemo(
    () => (typeof intake === 'object' ? { text: goalIntakeMessage(intake), shown: goalIntakeSummary(intake) } : undefined),
    [intake],
  );

  if (!result && intake === 'asking') {
    return (
      <GoalIntake
        initial={lastAnswers}
        onBack={onBack}
        onSkip={() => setIntake('skipped')}
        onDone={(answers) => { setLastAnswers(answers); setIntake(answers); }}
      />
    );
  }

  // Discuss first: talk it through, coach emits generate_program → result card.
  if (!result) {
    return (
      <RefineChatScreen
        kind="discuss"
        mode="refine_program"
        onBack={lastAnswers ? () => setIntake('asking') : onBack}
        onRefined={(next) => setResult(next as GeneratedProgram)}
        onRequestUpgrade={onRequestUpgrade}
        initialDraft={initialDraft}
        existing={existing}
        autoSend={intakeSend}
      />
    );
  }

  // Iterate on the emitted program before applying.
  if (showRefine) {
    return (
      <RefineChatScreen
        kind="refine"
        mode="refine_program"
        program={result}
        onBack={() => setShowRefine(false)}
        onRefined={(next) => { setResult(next as GeneratedProgram); setShowRefine(false); }}
        onRequestUpgrade={onRequestUpgrade}
      />
    );
  }

  // The draft reads like onboarding's plan reveal: the name and its numbers,
  // the weight curve when there is a weight to move, the road of phases
  // (components/program/ProgramRoad, shared with onboarding), and Drona's why.
  const totalWeeks = result.phases.reduce((n, p) => n + p.duration_weeks, 0);
  const unit = lastAnswers?.unit ?? planUnits.body;
  const nowKg = lastAnswers?.currentKg ?? null;
  const goalKg = result.target_weight_kg ?? null;
  const endDate = result.target_date
    ? new Date(`${result.target_date}T00:00:00`).toLocaleDateString(locale('en-US'), { month: 'short', day: 'numeric' })
    : null;
  const showCurve = nowKg != null && goalKg != null && endDate != null && Math.abs(goalKg - nowKg) >= 1;
  const draftSub = [
    totalWeeks > 0 ? `${totalWeeks} weeks` : null,
    `${result.phases.length} ${result.phases.length === 1 ? 'phase' : 'phases'}`,
    goalKg != null ? `${nowKg != null ? `${formatIntakeWeight(nowKg, unit)} to ` : 'target '}${formatIntakeWeight(goalKg, unit)}` : null,
    endDate ? `by ${endDate}` : null,
  ].filter(Boolean).join(' · ');

  return (
    <View style={{ flex: 1 }}>
      <View style={[s.screenHeader, { borderColor: C.borderSubtle }]}>
        <TouchableOpacity
          onPress={() => { setResult(null); if (lastAnswers) setIntake('asking'); }}
          style={[s.backBtn, { backgroundColor: C.muted }]}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={tr('Back')}
        >
          <Icon name="arrow-left" size={16} color={C.foreground} />
        </TouchableOpacity>
        <SparkleIcon size={16} color={C.accentText} />
        <Text style={[s.screenTitle, { color: C.foreground }]}>{tr('Your Program')}</Text>
      </View>
      <ScrollView contentContainerStyle={{ padding: Spacing.xl, paddingBottom: 24 }}>
        <Animated.View entering={FadeInDown.duration(300)}>
          <Text style={[s.draftTitle, { color: C.foreground }]}>{textInUnits(result.title, planUnits, 'body')}</Text>
          {draftSub !== '' && <Text style={[s.draftSub, { color: C.textMuted }]}>{draftSub}</Text>}
        </Animated.View>

        {showCurve && (
          <Animated.View entering={FadeInDown.delay(80).duration(400)} style={{ marginTop: Spacing.lg }}>
            <ProjectedCurve
              direction={goalKg! < nowKg! ? 'loss' : 'gain'}
              startLabel={tr('Now · {nowKg}', { nowKg: formatIntakeWeight(nowKg!, unit) })}
              endLabel={`${endDate} · ${formatIntakeWeight(goalKg!, unit)}`}
            />
          </Animated.View>
        )}

        <ProgramRoad program={result} delay={140} openFirst />

        {result.rationale ? (
          <Animated.View
            entering={FadeInDown.delay(260).duration(400)}
            style={[s.draftCoach, { backgroundColor: C.primaryMuted, borderColor: C.primaryBorder }]}
          >
            <View style={[s.draftCoachIcon, { backgroundColor: C.muted }]}>
              <SparkleIcon size={12} color={C.accentText} />
            </View>
            <View style={{ flex: 1 }}>
              <ClampedText lines={4} style={[s.draftCoachText, { color: C.foreground }]} text={textInUnits(result.rationale, planUnits, 'body')} />
              <Text style={[s.draftCoachSig, { color: C.accentText }]}>{tr('WHY THIS PROGRAM')}</Text>
            </View>
          </Animated.View>
        ) : null}
      </ScrollView>

      <View style={[s.refineWrap, { backgroundColor: C.background, borderColor: C.borderSubtle }]}>
        <TouchableOpacity
          onPress={() => setShowRefine(true)}
          style={[s.secondaryBtn, { backgroundColor: C.muted }]}
        >
          <Icon name="message-circle" size={14} color={C.mutedFg} />
          <Text style={[s.secondaryBtnText, { color: C.mutedFg }]}>{tr('Refine with Drona AI')}</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => onApply(result)} style={[s.primaryBtn, { backgroundColor: C.accent }]}>
          <Icon name="check" size={16} color={C.primaryFg} />
          <Text style={[s.primaryBtnText, { color: C.primaryFg }]}>{tr('Apply Program')}</Text>
        </TouchableOpacity>
        <Text style={[s.draftNote, { color: C.textMuted }]}>
          {tr('Change it any time with Drona AI.')}
        </Text>
      </View>
    </View>
  );
}

// ─── Generate Workout Screen ─────────────────────────────────────────────────
function GenerateWorkoutScreen({
  onBack,
  onSaveRoutine,
  onRequestUpgrade,
}: {
  onBack: () => void;
  onSaveRoutine: (workout: GeneratedWorkout) => void;
  onRequestUpgrade?: (kind: 'cap' | 'pro') => void;
}) {
  const { C } = useTheme();
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const clerkAuth = hasClerkKey ? require('@clerk/clerk-expo').useAuth() : null;
  const getToken: ((opts?: { skipCache?: boolean }) => Promise<string | null>) | null = clerkAuth?.getToken ?? null;

  const [focus, setFocus] = useState('');
  const [duration, setDuration] = useState('45 min');
  // Starts on the equipment they have (hooks/useKit), until they pick.
  const [pickedEquipment, setEquipment] = useState<string | null>(null);
  const kit = useKit(true);
  const equipment = pickedEquipment ?? formAnswer(kit);
  const [loading, setLoading] = useState(false);
  // Kept for back-compat with the runGeneration signature; the inline
  // refine UI it used to drive has been replaced by the conversational
  // RefineChatScreen, so `refining` only ever transitions to true now
  // if a future caller passes isRefine=true to runGeneration.
  const [refining, setRefining] = useState(false);
  const [coachIntent, setCoachIntent] = useState('');
  // What the orb says on the wait screen.
  const [genStatus, setGenStatus] = useState<GenStatus>(GEN_START);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [result, setResult] = useState<GeneratedWorkout | null>(null);
  useCoachBusy(loading || refining, !!errorText, !!result);
  // Toggled by the "Refine with AI" button on the result view. When true
  // (and result is non-null), we mount RefineChatScreen instead of the
  // result card. The chat hands back the updated workout via onRefined,
  // at which point we clear this flag and the result card re-renders
  // with the refined version.
  const [showRefineChat, setShowRefineChat] = useState(false);
  // Pre-generate discuss flow — see GeneratePlanScreen for the rationale.
  // Lets the user talk through the workout with Coach Drona before any
  // structured output exists, ending at the same Save Routine button as
  // form-based generation.
  const [showDiscussChat, setShowDiscussChat] = useState(false);
  // Conversation history (carries across refinements). A ref so async
  // streaming callbacks read the latest value without re-binding on each turn.
  const conversationRef = useRef<{ role: string; content: string }[]>([]);
  // See the matching block in GeneratePlanScreen — abort handle for the
  // in-flight stream, cancelled on unmount / dismiss.
  const streamRef = useRef<{ abort: () => void } | null>(null);
  useEffect(() => {
    return () => {
      streamRef.current?.abort();
      streamRef.current = null;
    };
  }, []);
  // Each run takes a number and Stop bumps it. Whatever a run does after an
  // await first checks it still owns the screen, so a run stopped during the
  // token fetch (or the guest demo timer) never starts a stream nobody wants
  // or pops a result card for a build the user cancelled.
  const runIdRef = useRef(0);
  // Stop generating: abort the request and drop back to the form with the
  // fields as they were. Nothing has been saved, so there is nothing to undo.
  // If the structured result had already landed, the result card shows.
  const handleStopGeneration = () => {
    runIdRef.current += 1;
    streamRef.current?.abort();
    streamRef.current = null;
    setLoading(false);
    setRefining(false);
    setCoachIntent('');
    haptics.tick();
    track('coach_generation_stopped', { mode: 'generate_workout', had_partial: coachIntent.length > 0 });
  };

  const buildInitialPrompt = () =>
    `Design a workout for me. Focus: ${focus || 'full body'}. Time available: ${duration}. Equipment: ${equipment}. Use my training data (volume trends, recent workouts, PRs) and pick exercises that fit my goal and experience. Before calling generate_workout, write one short sentence (5-15 words) signaling your intent.`;

  const runGeneration = async (
    conversation: { role: string; content: string }[],
    isRefine: boolean,
  ) => {
    const runId = ++runIdRef.current;
    setErrorText(null);
    setCoachIntent('');
    setGenStatus(GEN_START);
    if (isRefine) setRefining(true);
    else setLoading(true);

    // Guest fallback: minimal mock so the UI demos without a real backend.
    if (!isSupabaseConfigured || !getToken) {
      setTimeout(() => {
        if (runIdRef.current !== runId) return;
        setResult({
          name: focus || 'Workout',
          rationale: tr('Demo workout (guest mode). Sign in to get a real coach-designed session that uses your training data.'),
          focus: focus || tr('Full body'),
          exercises: [
            { name: 'Bench Press', sets: 4, reps: '8-10', rest: '90s', note: tr('Top set close to failure (RIR 1).') },
            { name: 'Squat', sets: 4, reps: '6-8', rest: '120s', note: tr('Heavy, depth over weight.') },
            { name: 'Row', sets: 3, reps: '10-12', rest: '90s' },
          ],
        });
        setLoading(false);
        setRefining(false);
      }, 600);
      return;
    }

    const { token, timedOut: tokenTimedOut } = await turnToken(getToken!);
    if (runIdRef.current !== runId) return;
    if (!token) {
      setErrorText(noTokenLine(tokenTimedOut));
      setLoading(false);
      setRefining(false);
      return;
    }

    // Same per-invocation flag + abort discipline as GeneratePlanScreen.
    let handledStructured = false;
    streamRef.current?.abort();
    streamRef.current = callAICoachStreaming(
      conversation,
      token,
      {
        onDelta: (chunk) => setCoachIntent((prev) => prev + chunk),
        onStatus: (phase, payload) => {
          const next = genStatusFor(phase, payload);
          if (next && runIdRef.current === runId) setGenStatus(next);
        },
        onStructured: ({ name, input }) => {
          if (name === 'generate_workout') {
            handledStructured = true;
            const w = structuredToWorkout(input);
            setResult(w);
            conversationRef.current = [
              ...conversation,
              { role: 'assistant', content: workoutToText(w) },
            ];
            // Flags stay set until `done` — see GeneratePlanScreen for the
            // overlapping-stream reasoning.
          }
        },
        onDone: ({ structured }) => {
          // Defensive fallback if the live 'structured' event was missed.
          // Use the per-call flag, NOT a stale `!result` closure (which is
          // truthy on refine turns and would leave conversationRef pointed
          // at the previous workout — next refine would send stale context).
          if (!handledStructured && structured?.name === 'generate_workout') {
            const w = structuredToWorkout(structured.input);
            setResult(w);
            conversationRef.current = [
              ...conversation,
              { role: 'assistant', content: workoutToText(w) },
            ];
          }
          setLoading(false);
          setRefining(false);
          streamRef.current = null;
        },
        onRestart: () => setCoachIntent(''),
        onError: (err) => {
          setErrorText(err);
          setLoading(false);
          setRefining(false);
          streamRef.current = null;
        },
        // Same as the plan generator: a free user's 402 is an upgrade prompt,
        // not a failure. Without onCapHit it renders as "Something broke".
        onCapHit: (kind) => {
          setLoading(false);
          setRefining(false);
          streamRef.current = null;
          onRequestUpgrade?.(kind);
        },
      },
      { forceTool: 'generate_workout', freshToken: freshTokenFrom(getToken) },
    );
  };

  const handleGenerate = async () => {
    const prompt = buildInitialPrompt();
    conversationRef.current = [{ role: 'user', content: prompt }];
    await runGeneration(conversationRef.current, false);
  };

  // ── Discuss chat (pre-generate conversational) ──────────────────────────
  // Mounted instead of the form when the user taps "Or chat with Coach
  // Drona to refine" without having generated a workout yet. Same machine
  // as the refine chat — Coach Drona probes priorities and emits
  // generate_workout on confirmation. The structured output drops the
  // user on the result card with the Save Routine button.
  if (!result && showDiscussChat) {
    return (
      <RefineChatScreen
        kind="discuss"
        mode="refine_workout"
        onRequestUpgrade={onRequestUpgrade}
        onBack={() => setShowDiscussChat(false)}
        onRefined={(next) => {
          const w = next as GeneratedWorkout;
          setResult(w);
          setShowDiscussChat(false);
          conversationRef.current = [
            { role: 'assistant', content: workoutToText(w) },
          ];
        }}
      />
    );
  }

  // ── Refine chat (conversational) ────────────────────────────────────────
  // Mounted instead of the result card whenever the user taps "Refine
  // with AI". The chat seeds itself with the CURRENT workout (so
  // re-entering refine after a successful iteration uses the refined
  // version as context, not the original). On successful refine, the
  // result state is replaced and we pop back to the card.
  if (result && showRefineChat) {
    return (
      <RefineChatScreen
        kind="refine"
        mode="refine_workout"
        workout={result}
        onRequestUpgrade={onRequestUpgrade}
        onBack={() => setShowRefineChat(false)}
        onRefined={(next) => {
          setResult(next as GeneratedWorkout);
          setShowRefineChat(false);
        }}
      />
    );
  }

  // ── Result view ─────────────────────────────────────────────────────────
  // No KeyboardAvoidingView — see GeneratePlanScreen for rationale.
  if (result) {
    return (
      <View style={{ flex: 1 }}>
        <View style={[s.screenHeader, { borderColor: C.borderSubtle }]}>
          <TouchableOpacity
            onPress={() => { setResult(null); setShowRefineChat(false); conversationRef.current = []; }}
            style={[s.backBtn, { backgroundColor: C.muted }]}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={tr('Back')}
          >
            <Icon name="arrow-left" size={16} color={C.foreground} />
          </TouchableOpacity>
          <SparkleIcon size={16} color={C.accentText} />
          <Text style={[s.screenTitle, { color: C.foreground }]}>{tr('Your Workout')}</Text>
        </View>
        <ClipScrollView contentContainerStyle={{ padding: Spacing.xl, paddingBottom: 24, gap: 16 }}>
          <WorkoutCard workout={result} animated />
          {errorText && (
            <View style={[s.errorBanner, { backgroundColor: C.muted }]}>
              <Icon name="alert-circle" size={14} color={C.textMuted} />
              <Text style={[s.errorBannerText, { color: C.mutedFg }]}>{errorText}</Text>
            </View>
          )}
        </ClipScrollView>

        {/*
          Action row: "Refine with AI" (secondary) opens RefineChatScreen
          to iterate conversationally; "Save as Routine" (primary)
          commits the current workout. Stacked vertically — the same
          s.refineWrap container the inline refine input used to live
          inside, so spacing/borders stay consistent with the prior
          layout.
        */}
        <View style={[s.refineWrap, { backgroundColor: C.background, borderColor: C.borderSubtle }]}>
          <TouchableOpacity
            onPress={() => setShowRefineChat(true)}
            disabled={refining}
            style={[s.secondaryBtn, { backgroundColor: C.muted }, refining && { opacity: 0.6 }]}
          >
            <Icon name="message-circle" size={14} color={C.mutedFg} />
            <Text style={[s.secondaryBtnText, { color: C.mutedFg }]}>{tr('Refine with AI')}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => onSaveRoutine(result)}
            disabled={refining}
            style={[[s.primaryBtn, { backgroundColor: C.accent }], refining && { opacity: 0.6 }]}
          >
            <Icon name="check" size={16} color={C.primaryFg} />
            <Text style={[s.primaryBtnText, { color: C.primaryFg }]}>{tr('Save as Routine')}</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  // ── Loading state ───────────────────────────────────────────────────────
  if (loading) {
    return (
      <View style={{ flex: 1 }}>
        <View style={[s.screenHeader, { borderColor: C.borderSubtle }]}>
          <TouchableOpacity onPress={onBack} style={[s.backBtn, { backgroundColor: C.muted }]} hitSlop={8} accessibilityRole="button" accessibilityLabel={tr('Back')}>
            <Icon name="arrow-left" size={16} color={C.foreground} />
          </TouchableOpacity>
          <SparkleIcon size={16} color={C.accentText} />
          <Text style={[s.screenTitle, { color: C.foreground }]}>{tr('Generating…')}</Text>
        </View>
        <View style={s.loadingWrap}>
          <OrbStage
            state={genStatus.state}
            label={genStatus.label}
            detail={coachIntent || tr('Drona AI is designing your workout')}
          />
          <TouchableOpacity
            onPress={handleStopGeneration}
            style={[s.loadingStopBtn, { borderColor: C.border }]}
            accessibilityRole="button"
            accessibilityLabel={tr('Stop generating')}
          >
            <View style={[s.stopSquare, { backgroundColor: C.foreground }]} />
            <Text style={[s.loadingStopText, { color: C.foreground }]}>{tr('Stop')}</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  // ── Form ────────────────────────────────────────────────────────────────
  return (
    <View style={{ flex: 1 }}>
      <View style={[s.screenHeader, { borderColor: C.borderSubtle }]}>
        <TouchableOpacity onPress={onBack} style={[s.backBtn, { backgroundColor: C.muted }]} hitSlop={8} accessibilityRole="button" accessibilityLabel={tr('Back')}>
          <Icon name="arrow-left" size={16} color={C.foreground} />
        </TouchableOpacity>
        <SparkleIcon size={16} color={C.accentText} />
        <Text style={[s.screenTitle, { color: C.foreground }]}>{tr('Generate Workout')}</Text>
      </View>

      <ScrollView contentContainerStyle={s.formContent}>
        {/* Focus Area */}
        <View style={s.formField}>
          <View style={s.formLabelRow}>
            <Icon name="target" size={12} color={C.mutedFg} />
            <Text style={[s.formLabel, { color: C.mutedFg }]}>{tr('Focus Area')}</Text>
          </View>
          <TextInput
            value={focus}
            onChangeText={setFocus}
            placeholder={tr('e.g. Chest & shoulders, legs, full body...')}
            placeholderTextColor={C.textMuted}
            style={[s.formInput, { backgroundColor: C.inputBg, color: C.foreground, borderColor: C.border }]}
          />
          {/* Quick picks */}
          <View style={s.quickPicks}>
            {FOCUS_PICKS.map((pick) => (
              <TouchableOpacity
                key={pick}
                onPress={() => setFocus(pick)}
                style={[
                  s.quickPick,
                  { borderColor: C.border },
                  focus === pick && { backgroundColor: C.primary, borderColor: C.primary },
                ]}
              >
                <Text style={[
                  s.quickPickText,
                  { color: C.mutedFg },
                  focus === pick && { color: C.primaryFg },
                ]}>{tr(pick)}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        {/* Duration + Equipment */}
        <View style={s.formRow}>
          <View style={[s.formField, { flex: 1 }]}>
            <View style={s.formLabelRow}>
              <Icon name="clock" size={12} color={C.mutedFg} />
              <Text style={[s.formLabel, { color: C.mutedFg }]}>{tr('Duration')}</Text>
            </View>
            <DropdownPicker options={DURATION_OPTIONS} value={duration} onSelect={setDuration} />
          </View>
          <View style={[s.formField, { flex: 1 }]}>
            <View style={s.formLabelRow}>
              <Icon name="tool" size={12} color={C.mutedFg} />
              <Text style={[s.formLabel, { color: C.mutedFg }]}>{tr('Equipment')}</Text>
            </View>
            <DropdownPicker options={EQUIPMENT_OPTIONS} value={equipment} onSelect={setEquipment} />
          </View>
        </View>

        {errorText && (
          <View style={[s.errorBanner, { backgroundColor: C.muted }]}>
            <Icon name="alert-circle" size={14} color={C.textMuted} />
            <Text style={[s.errorBannerText, { color: C.mutedFg }]}>{errorText}</Text>
          </View>
        )}

        {/* Generate button */}
        <TouchableOpacity
          onPress={handleGenerate}
          disabled={loading}
          style={[[s.primaryBtn, { backgroundColor: C.accent }]]}
        >
          <SparkleIcon size={16} color={C.primaryFg} />
          <Text style={[s.primaryBtnText, { color: C.primaryFg }]}>{tr('Generate Workout')}</Text>
        </TouchableOpacity>

        {/* Chat alternative — opens the discuss flow. See the matching
            block in GeneratePlanScreen. */}
        <TouchableOpacity
          onPress={() => setShowDiscussChat(true)}
          style={[s.secondaryBtn, { backgroundColor: C.muted }]}
        >
          <Icon name="message-circle" size={14} color={C.mutedFg} />
          <Text style={[s.secondaryBtnText, { color: C.mutedFg }]}>{tr('Or chat with Drona AI first')}</Text>
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}

// isPureAffirmative (the refine safety net that forces the terminal tool)
// lives in lib/coachAffirm.ts, with its tests.

// ─── Refine Chat Screen ──────────────────────────────────────────────────────
// Conversational refinement of a just-generated workout or plan. Opens from
// the result view's "Refine with AI" button. Seeds the chat with a tailored
// starter asking what's not quite working, then lets the user iterate via
// normal chat turns. The backend (refine_workout / refine_plan modes) is
// instructed to probe priorities, optionally pull training data, and ASK
// EXPLICIT CONFIRMATION before emitting the refined structured output. When
// the model finally calls generate_workout / generate_plan, we hand the new
// result back to the parent screen, which dismisses the chat and updates
// the result card.
//
// State design: the chat is intentionally short-lived. Each visit gets a
// fresh conversation seeded with the CURRENT state of the workout/plan —
// re-opening refine after a successful round trip starts a new chat with
// the refined workout as context, not the original. This matches user
// intent ("refine the thing I'm looking at right now") and keeps the
// conversation focused on the next round of changes.
function RefineChatScreen({
  kind = 'refine',
  mode,
  workout,
  plan,
  program,
  onBack,
  onRefined,
  onRequestUpgrade,
  initialDraft,
  existing,
  phaseId,
  autoSend,
}: {
  // 'refine' — iterating on an already-generated workout/plan (workout or
  // plan must be provided). 'discuss' — talking with Coach Drona BEFORE any
  // workout/plan exists, to clarify priorities; on confirmation she emits
  // the terminal tool and the same onRefined callback fires with the newly
  // generated structured output. Both kinds use the same backend mode
  // (refine_workout / refine_plan) because refine modes already expose
  // both read tools and the matching terminal tool — exactly what discuss
  // needs.
  kind?: 'refine' | 'discuss';
  mode: 'refine_workout' | 'refine_plan' | 'refine_program';
  workout?: GeneratedWorkout;
  plan?: GeneratedPlan;
  program?: GeneratedProgram;
  onBack: () => void;
  // Caller updates its `result` state with this and pops back to the
  // result view. The parent decides whether to remount the chat (next
  // "Refine with AI" tap) with the new state as context.
  onRefined: (next: GeneratedWorkout | GeneratedPlan | GeneratedProgram) => void;
  // Free-tier 402 handler: a Pro-only mode (or a spent daily cap) routes here so
  // the caller can open the paywall instead of surfacing a generic error.
  onRequestUpgrade?: (kind: 'cap' | 'pro') => void;
  // Typed into the box on open, NOT sent: the user reads it and taps send
  // (e.g. the goal sheet's "Change my whole plan with Drona").
  initialDraft?: string;
  // Discuss-program opened to change the program the user already follows.
  existing?: ExistingProgramOpener;
  // The program phase whose plan is being talked through. Sent so the server
  // can let a free user discuss the phase 1 draft they were given for free.
  phaseId?: string;
  // Sent on open as the user's first turn (the goal intake's answers): text
  // goes to Drona, shown is the short line the bubble shows instead.
  autoSend?: { text: string; shown: string };
}) {
  const { C } = useTheme();
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const clerkAuth = hasClerkKey ? require('@clerk/clerk-expo').useAuth() : null;
  const getToken: ((opts?: { skipCache?: boolean }) => Promise<string | null>) | null = clerkAuth?.getToken ?? null;

  // Pre-compute the recap and the tailored starter. These live as the
  // first two conversation turns (synthetic user recap, then assistant
  // starter) so the model sees the live state on every request. We keep
  // them out of `messages` to avoid rendering the verbose recap inside
  // the chat UI — the user already sees the workout/plan card on the
  // screen they came from, no need to duplicate it.
  // In 'discuss' kind there's no existing workout/plan, so recap is null
  // and the synthetic opener is reframed as "discuss before build" instead
  // of "here's the recap, refine it."
  const recapText = kind === 'discuss'
    ? null
    : mode === 'refine_program'
      ? programToText(program!)
      : mode === 'refine_plan'
        ? planToText(plan!)
        : workoutToText(workout!);

  const starterText = (() => {
    if (kind === 'discuss') {
      if (mode === 'refine_program' && existing) {
        const where = existing.week != null && existing.weeks != null
          ? tr('{phaseName}, week {week} of {weeks}', { phaseName: existing.phaseName, week: existing.week, weeks: existing.weeks })
          : existing.phaseName;
        return tr("You're in {where}. What would you like to change?", { where });
      }
      if (mode === 'refine_program' && autoSend) {
        return tr("I'm Drona AI. I have your answers. I'll shape the phases with you before I build anything.");
      }
      if (mode === 'refine_program') {
        return tr("I'm Drona AI. Let's build a program toward your goal. Tell me what you're chasing, your timeline if you have one, how many days a week you can train, and anything I should work around. When you're set, I'll lay out the phases.");
      }
      return mode === 'refine_plan'
        ? tr("I'm Drona AI. Let's talk through your plan before I build it. Tell me what matters most — goal, days per week, session length, exercise preferences, recovery, equipment, anything else on your mind. When you're set, I'll build it.")
        : tr("I'm Drona AI. Let's talk through your workout before I build it. Tell me what you're after — target muscles, intensity, equipment, time you've got, anything else. When you're set, I'll build it.");
    }
    if (mode === 'refine_program') {
      return tr('You\'re looking at "{title}". Before I rework it: what\'s not fitting? Could be the targets, a phase length, the training focus, the timeline, or how it handles recovery.', { title: program!.title });
    }
    return mode === 'refine_plan'
      ? (plan!.split_type
          ? tr('You\'re looking at "{name}" — a {split_type} structure{x}. Before I tweak it: what\'s not quite hitting the mark? Could be the split, volume per session, exercise selection, time, equipment, or recovery between sessions.', { name: plan!.name, split_type: plan!.split_type, x: plan!.days_per_week ? tr(' over {n} days/week', { n: plan!.days_per_week }) : '' })
          : tr('You\'re looking at "{name}". Before I tweak it: what\'s not quite hitting the mark? Could be the structure, volume, exercises, time, equipment, or recovery.', { name: plan!.name }))
      : (workout!.focus
          ? tr('You\'re looking at "{name}" — {focus}. Before I tweak it: what\'s not quite right? Could be exercise selection, volume, sets or reps, rest, time, or something specific you want different.', { name: workout!.name, focus: lc(workout!.focus) })
          : tr('You\'re looking at "{name}". Before I tweak it: what\'s not quite right? Exercise selection, volume, sets or reps, rest, time — what\'s on your mind?', { name: workout!.name }));
  })();

  // Messages rendered in the chat. Starts with just the assistant
  // starter; the recap is sent as a synthetic user message at the API
  // layer but never displayed in the UI.
  const [messages, setMessages] = useState<ChatMessage[]>([
    { id: 'starter', role: 'assistant', content: starterText },
  ]);
  const [input, setInput] = useState(initialDraft ?? '');
  const [loading, setLoading] = useState(false);
  const [turnFailed, setTurnFailed] = useState(false);
  useCoachBusy(loading, turnFailed);
  const refineMicAvailable = useMicAvailable();
  const [micBusy, setMicBusy] = useState(false);
  const draft = useMicDraft(input, setInput, { max: 500, tail: 150 }); // the words as they talk
  const refineSlot = chatRoundSlot({ loading, hasSendable: hasSendable(input, []), micAvailable: refineMicAvailable, micBusy });
  const closeSheet = useContext(CoachCloseContext);
  const scrollRef = useRef<ScrollView>(null);
  // See ChatScreen: a reply types in under its question at the top.
  const questionPin = useQuestionPin(scrollRef, messages, loading);
  // Stable abort handle — refine turns can run long when the model
  // decides to fetch the user's volume series before proposing changes.
  const streamRef = useRef<{ abort: () => void } | null>(null);
  // Latch so onRefined fires exactly once per stream even when the
  // structured payload arrives in BOTH the live `structured` event and
  // the `done` fallback. Without this, a clean stream would double-fire
  // (caller pops twice → likely a no-op the second time but unsafe).
  const refinedFiredRef = useRef(false);
  // Buffer for the live `structured` payload. We do NOT pop the screen the
  // instant it arrives — that would unmount RefineChatScreen mid-stream and
  // the cleanup effect above would abort the still-running request, killing
  // the promised "finish the closing text, then transition" flow. Instead we
  // stash it here and apply it from onDone's typewriter-finish callback.
  const pendingStructuredRef = useRef<{ name: string; input: Record<string, unknown> } | null>(null);
  useEffect(() => {
    return () => {
      streamRef.current?.abort();
      streamRef.current = null;
    };
  }, []);
  // See ChatScreen: what Stop needs to freeze the turn in flight.
  const typewriterRef = useRef<ReturnType<typeof createTypewriter> | null>(null);
  const pendingAssistantIdRef = useRef<string | null>(null);
  const [sheetTarget, setSheetTarget] = useState<MessageSheetTarget | null>(null);
  // User bubbles that show a short line instead of what was sent (autoSend).
  const shownRef = useRef(new Map<string, string>());
  const inputRef = useRef<TextInput>(null);

  // Translate a terminal-tool emission into the right shape and hand it
  // up. Guards against double-fire (live + done) and against tool-name
  // mismatch (the model picking generate_workout in refine_plan mode is
  // theoretically possible — we just ignore it).
  const handleStructured = useCallback((name: string, input: Record<string, unknown>) => {
    if (refinedFiredRef.current) return;
    if (mode === 'refine_workout' && name === 'generate_workout') {
      refinedFiredRef.current = true;
      onRefined(structuredToWorkout(input));
    } else if (mode === 'refine_plan' && name === 'generate_plan') {
      refinedFiredRef.current = true;
      onRefined(structuredToPlan(input));
    } else if (mode === 'refine_program' && name === 'generate_program') {
      refinedFiredRef.current = true;
      onRefined(structuredToProgram(input));
    }
  }, [mode, onRefined]);

  const handleSend = useCallback(async (override?: { text: string; shown?: string }) => {
    const text = (override?.text ?? input).trim();
    if (!text || loading) return;

    const userMsg: ChatMessage = { id: Date.now().toString(), role: 'user', content: text };
    if (override?.shown) shownRef.current.set(userMsg.id, override.shown);
    const assistantId = (Date.now() + 1).toString();
    const placeholder: ChatMessage = {
      id: assistantId, role: 'assistant', content: '',
      thinkingPhase: tr('Thinking'),
    };
    setMessages(prev => [...prev, userMsg, placeholder]);
    pendingAssistantIdRef.current = assistantId;
    // The last turn's typewriter is still referenced. Until this turn's own
    // exists (after the token fetch), Stop must see nothing, not the previous
    // reply's text.
    typewriterRef.current = null;
    setInput('');
    Keyboard.dismiss();
    questionPin.reset();
    setLoading(true);
    setTurnFailed(false);
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 100);

    // Build the API conversation. Order matters: the synthetic opener
    // (user) primes the model with the live state and intent; the starter
    // (assistant) is what the user actually saw on the screen; the rest
    // of `messages` is the real chat history (excluding the seeded
    // starter, which is already represented); then the new user turn.
    // The synthetic opener differs by kind: refine pastes the existing
    // plan/workout as a recap; discuss explicitly tells the model there's
    // nothing yet and to probe before emitting the terminal tool.
    // For discuss kind, the system-prompt DISCUSS_BEHAVIOR carries the full
    // probe-propose-confirm-emit policy — so the synthetic opener stays
    // short and just states the intent. Stuffing instructions into the
    // user turn risks the model treating them as user-supplied (and
    // therefore optional) overrides. For refine kind, the opener carries
    // the recap because the model needs the live state of the workout/plan.
    const syntheticOpener = kind === 'discuss'
      ? (mode === 'refine_program' && existing
          ? `I already follow my program "${existing.title}" and I'm in ${existing.phaseName}. I want to change part of it. Let's discuss the change before you lay out the updated phases.`
          : mode === 'refine_program'
          ? "I want to build a scheduled multi-week program toward my goal. Let's discuss it before you lay out the phases."
          : mode === 'refine_plan'
            ? "I want to build a new training plan. Let's discuss what should be in it before you write it."
            : "I want to build a new workout. Let's discuss what should be in it before you write it.")
      : `Here's my current ${mode === 'refine_program' ? 'program' : mode === 'refine_plan' ? 'plan' : 'workout'}. I'd like to refine it.\n\n${recapText}`;

    const apiMessages = [
      { role: 'user' as const, content: syntheticOpener },
      { role: 'assistant' as const, content: starterText },
      ...messages.slice(1).map((m) => ({ role: m.role, content: m.content })),
      { role: userMsg.role, content: userMsg.content },
    ];

    // Safety net for over-conversational models: if this turn is a pure
    // affirmation ("yes", "go ahead", "do it", etc.) AND the user has
    // already had at least one substantive turn in this chat, force the
    // terminal tool on the next stream. Without this, the model
    // sometimes ignores the system prompt and writes the refined workout
    // as text in the chat — which the user can't save. The first-user-
    // turn guard prevents forcing when the user opens refine and
    // immediately types "yes" (no priorities expressed yet → forcing
    // would just regenerate the same workout). messages[0] is the
    // assistant starter, so prior user turns = users-in-history > 0
    // BEFORE we added userMsg.
    const priorUserTurns = messages.filter((m) => m.role === 'user').length;
    const shouldForceTool = isPureAffirmative(text) && priorUserTurns >= 1;
    // The terminal tool the model will call for THIS mode (refine/discuss
    // both map plan→generate_plan, workout→generate_workout).
    const isProgram = mode === 'refine_program';
    const wantsPlan = mode === 'refine_plan';
    const forceToolName: 'generate_workout' | 'generate_plan' | 'generate_program' =
      isProgram ? 'generate_program' : wantsPlan ? 'generate_plan' : 'generate_workout';
    // The mode actually sent to the edge function: discuss kind translates
    // to discuss_* (different system-prompt branch with no recap
    // assumption — fixes the "no access to tool" hallucination the model
    // produced when refine_plan was used with no recap). Refine kind
    // passes the mode through unchanged.
    const effectiveMode: 'refine_workout' | 'refine_plan' | 'discuss_workout' | 'discuss_plan' | 'discuss_program' | 'refine_program' =
      kind === 'discuss'
        ? (isProgram ? 'discuss_program' : wantsPlan ? 'discuss_plan' : 'discuss_workout')
        : mode;

    // Guest / no-Clerk: degrade to a notice in-chat. We can't refine
    // without the live coach. The Generate screens have their own mock
    // result so the user still gets to demo the rest of the flow.
    if (!isSupabaseConfigured || !getToken) {
      setTimeout(() => {
        setMessages(prev => prev.map(m =>
          m.id === assistantId
            ? { ...m, content: tr('Refine needs the live coach. Sign in to iterate on your workout.') }
            : m
        ));
        setLoading(false);
      }, 400);
      return;
    }

    const { token, timedOut: tokenTimedOut } = await turnToken(getToken);
    // Stopped while the token was being fetched (see ChatScreen).
    if (pendingAssistantIdRef.current !== assistantId) return;
    if (!token) {
      setMessages(prev => prev.map(m =>
        m.id === assistantId ? { ...m, content: noTokenLine(tokenTimedOut) } : m
      ));
      setTurnFailed(true);
      setLoading(false);
      return;
    }

    streamRef.current?.abort();
    const typewriter = createTypewriter(assistantId, setMessages);
    typewriterRef.current = typewriter;
    streamRef.current = callAICoachStreaming(apiMessages, token, {
      onDelta: (chunk) => typewriter.append(chunk),
      onStatus: (phase, payload) => {
        let label = tr('Thinking');
        if (phase === 'tool_use') {
          const tools = Array.isArray((payload as { tools?: unknown }).tools)
            ? ((payload as { tools: string[] }).tools)
            : [];
          if (tools.some(t => t === 'draw_form_picture')) label = tr('Drawing it for you');
          else if (tools.some(t => t.includes('exercise_history'))) label = tr('Looking up your sets');
          else if (tools.some(t => t.includes('recent_workouts'))) label = tr('Pulling your recent workouts');
          else if (tools.some(t => t.includes('workout_detail'))) label = tr('Reviewing that workout');
          else if (tools.some(t => t.includes('muscle_volume'))) label = tr('Checking your volume trends');
          else if (tools.some(t => t.includes('query_sql'))) label = tr('Querying your training data');
          else label = tr('Checking your data');
        } else if (phase === 'refining') {
          label = tr('Thinking');
        }
        setMessages(prev => prev.map(m =>
          m.id === assistantId && m.content === '' ? { ...m, thinkingPhase: label } : m
        ));
      },
      onStructured: ({ name, input }) => {
        // Model emitted the refined output. Buffer it — do NOT pop here, or
        // we'd unmount the screen mid-stream and abort the request. The
        // transition happens from the typewriter-finish callback below, after
        // the assistant's closing text has landed on screen.
        pendingStructuredRef.current = { name, input };
      },
      onDone: ({ structured }) => {
        typewriter.finish(() => {
          setLoading(false);
          streamRef.current = null;
          // Now that the closing text has finished animating, apply the
          // structured payload — preferring the buffered live event, falling
          // back to the one on the `done` frame (e.g. if the live event was
          // missed mid-stream reconnect). Idempotent thanks to refinedFiredRef.
          const finalStructured = pendingStructuredRef.current ?? structured;
          if (finalStructured) {
            handleStructured(finalStructured.name, finalStructured.input);
          }
          pendingStructuredRef.current = null;
        });
      },
      onRestart: () => typewriter.clear(),
      onError: (errStr) => {
        typewriter.fail(errStr);
        setTurnFailed(true);
        setLoading(false);
        streamRef.current = null;
      },
      onCapHit: (capKind) => {
        // Free-tier 402: a Pro-only mode (discuss / refine / program) or a spent
        // daily cap. Route to the paywall instead of a generic "something broke".
        setLoading(false);
        streamRef.current = null;
        if (onRequestUpgrade) {
          onRequestUpgrade(capKind);
        } else {
          typewriter.fail(
            capKind === 'pro'
              ? tr('That one is part of Overload Pro.')
              : tr("That's your free coaching for today. It resets tomorrow."),
          );
        }
      },
    }, {
      mode: effectiveMode,
      ...(phaseId && mode === 'refine_plan' ? { phaseId } : {}),
      // forceTool is the escape hatch for pure-affirmative turns —
      // guarantees the model emits structured output instead of writing
      // the refined workout as text in the chat. Backend accepts both
      // `mode` (system prompt + toolkit) and `force_tool` (tool_choice)
      // simultaneously when the forced tool is in the mode's toolkit,
      // which is true for all refine_*+generate_* and discuss_*+generate_*
      // combinations.
      ...(shouldForceTool ? { forceTool: forceToolName } : {}),
      freshToken: freshTokenFrom(getToken),
    });
  }, [input, loading, messages, getToken, recapText, starterText, mode, kind, handleStructured, onRequestUpgrade, phaseId]);

  // The goal intake's answers go out once, on open.
  const autoSentRef = useRef(false);
  useEffect(() => {
    // Marked sent only when the send can start: a turn still running would
    // make handleSend return without sending, and the answers would be lost.
    if (!autoSend || autoSentRef.current || loading) return;
    autoSentRef.current = true;
    handleSend(autoSend);
  }, [autoSend, handleSend, loading]);

  // Drona has proposed and asked whether to build: one tap builds, one tap
  // opens the box to change something. Only after a question about building
  // (lib/coachAffirm asksToBuild), never a clarifying one, since "Build it" is
  // a pure affirmative and forces generate_program.
  const lastShown = messages[messages.length - 1];
  const showConfirm = !!autoSend && kind === 'discuss' && mode === 'refine_program'
    && !loading && !turnFailed && messages.length > 2
    && lastShown?.role === 'assistant' && asksToBuild(lastShown.content);

  // Stop generating (see ChatScreen.handleStop). One difference: if the
  // terminal tool had already fired, the plan/workout exists server-side and
  // the user was only waiting on the closing sentence, so hand it up rather
  // than throw away a finished build.
  const handleStop = useCallback(() => {
    if (!loading) return;
    streamRef.current?.abort();
    streamRef.current = null;
    const shown = typewriterRef.current?.stop() ?? '';
    typewriterRef.current = null;
    const id = pendingAssistantIdRef.current;
    pendingAssistantIdRef.current = null;
    if (!shown && id) {
      setMessages(prev => prev.filter(m => !(m.id === id && m.content === '')));
    }
    setLoading(false);
    haptics.tick();
    track('coach_generation_stopped', {
      mode: `${kind}_${mode}`,
      had_partial: shown.length > 0,
      had_structured: !!pendingStructuredRef.current,
    });
    const built = pendingStructuredRef.current;
    pendingStructuredRef.current = null;
    if (built) handleStructured(built.name, built.input);
  }, [loading, kind, mode, handleStructured]);

  // See ChatScreen: long press selects, the icon under the bubble copies.
  const plainTextOf = useCallback(
    (msg: ChatMessage) => (msg.role === 'assistant' ? coachPlainText(msg.content) : msg.content),
    [],
  );
  const openSelectSheet = useCallback((msg: ChatMessage) => {
    if (!msg.content) return;
    haptics.medium();
    track('coach_message_select_opened', { role: msg.role, surface: `${kind}_${mode}` });
    setSheetTarget({ role: msg.role, text: plainTextOf(msg), surface: `${kind}_${mode}` });
  }, [kind, mode, plainTextOf]);

  // ─── Drona orb ─────────────────────────────────────────────────────────
  // The same orb as ChatScreen, in its 'chat' stage only: this chat opens on
  // Drona's starter line, so there is no empty hero. The orb sits in the
  // input while you read and lifts big above it while you wait, with the
  // soft light rising from the bottom.
  const { mode: themeMode } = useTheme();
  const orbColor = signalOrbColor(themeMode);
  const lastMsg = messages[messages.length - 1];
  // Waiting: no words yet on the running turn.
  const pendingMsg = loading && lastMsg?.role === 'assistant' && lastMsg.content === '' ? lastMsg : null;
  const writingMsg = loading && lastMsg?.role === 'assistant' && lastMsg.content !== '' ? lastMsg : null;
  const statusLabel = pendingMsg?.thinkingPhase ?? tr('Thinking');
  const lifted = !!pendingMsg;
  const [showTick, setShowTick] = useState(false);
  const wasLoadingRef = useRef(false);
  useEffect(() => {
    const finished = wasLoadingRef.current && !loading;
    wasLoadingRef.current = loading;
    // A new turn ends the last one's tick.
    if (loading) { setShowTick(false); return; }
    if (!finished) return;
    setShowTick(true);
    const tm = setTimeout(() => setShowTick(false), 1600);
    return () => clearTimeout(tm);
  }, [loading]);
  const orbShape: SignalOrbState = pendingMsg
    ? (statusLabel === tr('Thinking') ? 'thinking' : 'searching')
    : writingMsg ? 'listening' : showTick ? 'done' : 'listening';
  const orbLevel = writingMsg ? 0.85 : input.trim() ? 0.55 : 0.12;

  // Dock geometry, in the input wrapper's coordinates (see ChatScreen).
  const wrapWidthRef = useRef(0);
  const boxLayoutRef = useRef<{ x: number; y: number; h: number } | null>(null);
  const [layoutTick, setLayoutTick] = useState(0);
  const cx = useSharedValue(0);
  const cy = useSharedValue(0);
  const sz = useSharedValue(FIELD_ORB);
  const dockO = useSharedValue(0);
  const liftSpace = useSharedValue(0);
  const liftLabelO = useSharedValue(0);
  const auraO = useSharedValue(0);
  const auraBreath = useSharedValue(1);
  const dockPlacedRef = useRef(false);
  useEffect(() => {
    const b = boxLayoutRef.current;
    if (!b || !wrapWidthRef.current) return;
    const tgt = lifted
      ? { x: wrapWidthRef.current / 2, y: LIFT_CENTER_Y, s: LIFT_ORB }
      : fieldOrbTarget(b);
    if (!dockPlacedRef.current) {
      cx.value = tgt.x;
      cy.value = tgt.y;
      sz.value = tgt.s;
      dockPlacedRef.current = true;
      dockO.value = withTiming(1, { duration: 300 });
      return;
    }
    cx.value = withTiming(tgt.x, ORB_FLIGHT);
    cy.value = withTiming(tgt.y, ORB_FLIGHT);
    sz.value = withTiming(tgt.s, ORB_FLIGHT);
  }, [lifted, layoutTick]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    liftSpace.value = withTiming(lifted ? LIFT_SPACE : 0, { duration: 600, easing: ORB_EASE });
    liftLabelO.value = withTiming(lifted ? 1 : 0, { duration: lifted ? 450 : 200 });
    auraO.value = withTiming(lifted ? 1 : 0, { duration: 800 });
    auraBreath.value = lifted
      ? withRepeat(withSequence(withTiming(0.7, { duration: 1600 }), withTiming(1, { duration: 1600 })), -1)
      : withTiming(1, { duration: 300 });
    if (lifted) {
      const a = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
      const b = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 650);
      return () => { clearTimeout(a); clearTimeout(b); };
    }
  }, [lifted]); // eslint-disable-line react-hooks/exhaustive-deps
  const dockStyle = useAnimatedStyle(() => ({
    opacity: dockO.value,
    transform: [
      { translateX: cx.value - DOCK_WEB / 2 },
      { translateY: cy.value - DOCK_WEB / 2 },
      { scale: (sz.value * 0.72) / SIGNAL_ORB_SPHERE / DOCK_WEB },
    ],
  }));
  const liftSpaceStyle = useAnimatedStyle(() => ({ height: liftSpace.value }));
  const liftLabelStyle = useAnimatedStyle(() => ({
    opacity: liftLabelO.value,
    transform: [{ translateY: (1 - liftLabelO.value) * 6 }],
  }));
  const auraStyle = useAnimatedStyle(() => ({ opacity: auraO.value * auraBreath.value }));
  const [auraSize, setAuraSize] = useState({ w: 0, h: 0 });
  const userBubbleBg = themeMode === 'light' ? mixHex(C.background, C.foreground, 0.07) : C.muted;

  // See ChatScreen — keyboard avoidance lives at the AICoachModal sheet
  // level (marginBottom), not via KeyboardAvoidingView.
  return (
    <View style={{ flex: 1 }}>
      {/* Lift light, as in ChatScreen: first child, under the thread. */}
      <Animated.View
        pointerEvents="none"
        style={[s.aura, auraStyle]}
        onLayout={(e) => setAuraSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
      >
        {auraSize.w > 0 && <DronaAura width={auraSize.w} height={auraSize.h} mode={themeMode} fadeTo={C.background} />}
      </Animated.View>

      {/* Header. The orb is Drona's face, so no mark here (as in ChatScreen). */}
      <View style={[s.screenHeader, { borderColor: C.borderSubtle }]}>
        <TouchableOpacity onPress={loading && closeSheet ? closeSheet : onBack} style={[s.backBtn, { backgroundColor: C.muted }]} hitSlop={8} accessibilityRole="button" accessibilityLabel={tr('Back')}>
          <Icon name="arrow-left" size={16} color={C.foreground} />
        </TouchableOpacity>
        <Text style={[s.screenTitle, { color: C.foreground }]}>
          {kind === 'discuss'
            ? mode === 'refine_program' ? tr('Discuss Program') : mode === 'refine_plan' ? tr('Discuss Plan') : tr('Discuss Workout')
            : mode === 'refine_program' ? tr('Refine Program') : mode === 'refine_plan' ? tr('Refine Plan') : tr('Refine Workout')}
        </Text>
      </View>

      {/* Messages */}
      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        contentContainerStyle={s.chatMessages}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        // Dragging the thread puts the keyboard away, as in other chat apps;
        // iOS otherwise keeps it up through a scroll.
        keyboardDismissMode="on-drag"
        onLayout={questionPin.onScrollLayout}
        onContentSizeChange={questionPin.onContentSizeChange}
      >
        {messages.map((msg, idx) => {
          // See ChatScreen: the running turn's bubble is always the last one.
          const streaming = loading && idx === messages.length - 1 && msg.role === 'assistant';
          // A reply with no words yet: the orb says what Drona is doing.
          if (streaming && msg.content === '') return null;
          // A finished turn that never got a word (no error text either):
          // say so, rather than leave the user's message unanswered.
          const noReply = msg.role === 'assistant' && msg.content === '';
          return (
          <View key={msg.id} onLayout={questionPin.userLayout(msg.id)}>
            <Pressable
              onLongPress={() => openSelectSheet(msg)}
              delayLongPress={350}
              accessibilityHint={tr('Press and hold to select text')}
              style={
                msg.role === 'user'
                  ? [s.chatBubble, s.userBubble, { backgroundColor: userBubbleBg }]
                  // Drona's replies are plain text on the page, no box.
                  : s.assistantPlain
              }
            >
              {noReply ? (
                <Text style={[s.chatText, { color: C.textMuted }]}>{tr('No reply came back. Send it again.')}</Text>
              ) : msg.role === 'assistant' ? (
                <MessageContent
                  content={msg.content}
                  citations={msg.citations}
                  textColor={C.foreground}
                  streaming={streaming}
                />
              ) : (
                <Text style={[s.chatText, { color: C.foreground }]}>{shownRef.current.get(msg.id) ?? msg.content}</Text>
              )}
              {msg.role === 'assistant' && msg.citations && msg.citations.length > 0 && (
                <CitationList citations={msg.citations} />
              )}
            </Pressable>
            {!!msg.content && !streaming && (
              <View style={[s.msgActions, msg.role === 'user' ? s.msgActionsRight : s.msgActionsLeft]}>
                <MessageCopyButton
                  text={plainTextOf(msg)}
                  role={msg.role}
                  surface={`${kind}_${mode}`}
                  onFallback={() => openSelectSheet(msg)}
                />
              </View>
            )}
          </View>
          );
        })}
        <View style={{ height: questionPin.tailSpace }} onLayout={questionPin.onTailLayout} />
        {/* Room for the lifted orb, so it never sits on the last message. */}
        <Animated.View style={liftSpaceStyle} />
      </ScrollView>

      {showConfirm && (
        <Animated.View entering={FadeInDown.duration(250)} style={s.confirmRow}>
          <TouchableOpacity
            disabled={micBusy} // a send now would throw away what they are saying
            onPress={() => { haptics.tap(); track('goal_intake_build_tapped'); handleSend({ text: BUILD_IT }); }}
            style={[s.confirmBtn, { backgroundColor: C.accent, opacity: micBusy ? 0.4 : 1 }]}
            accessibilityRole="button"
            accessibilityLabel={tr('Build this program')}
          >
            <Icon name="check" size={14} color={C.primaryFg} />
            <Text style={[s.confirmText, { color: C.primaryFg }]}>{tr('Build it')}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => { haptics.tap(); inputRef.current?.focus(); }}
            style={[s.confirmBtn, { backgroundColor: C.muted }]}
            accessibilityRole="button"
            accessibilityLabel={tr('Change something before building')}
          >
            <Icon name="edit-2" size={13} color={C.foreground} />
            <Text style={[s.confirmText, { color: C.foreground }]}>{tr('Change something')}</Text>
          </TouchableOpacity>
        </Animated.View>
      )}

      {/* Input. Also the orb's dock (see ChatScreen). */}
      <View
        collapsable={false}
        style={[s.chatInputWrap, { borderTopWidth: 0 }]}
        onLayout={(e) => {
          wrapWidthRef.current = e.nativeEvent.layout.width;
          setLayoutTick((n) => n + 1);
        }}
      >
        <View
          style={[s.chatInputBox, s.chatInputRow, { backgroundColor: C.inputBg, borderColor: C.border }]}
          onLayout={(e) => {
            const { x, y, height } = e.nativeEvent.layout;
            boxLayoutRef.current = { x, y, h: height };
            setLayoutTick((n) => n + 1);
          }}
        >
          <View style={[s.fieldOrbSlot, { width: FIELD_ORB, marginLeft: -4, marginRight: 0 }]} />
          <TextInput
            ref={inputRef}
            value={draft.value}
            onChangeText={draft.onChangeText}
            placeholder={writingMsg ? tr('Drona AI is writing') : tr('Tell me what to change')}
            placeholderTextColor={C.textMuted}
            style={[s.chatInput, { color: C.foreground }]}
            multiline
            maxLength={500}
            onSubmitEditing={() => { if (!draft.drafting) handleSend(); }}
            blurOnSubmit
          />
          {/* One round button, as in the main chat (lib/chatAttach chatRoundSlot). */}
          {refineSlot === 'mic' ? (
            <MicButton purpose="chat" size={36} disabled={loading} onBusyChange={setMicBusy} onLive={draft.onLive} onText={draft.onText} />
          ) : refineSlot === 'stop' ? (
            <TouchableOpacity
              onPress={handleStop}
              style={[s.sendBtn, { backgroundColor: C.foreground }]}
              accessibilityRole="button"
              accessibilityLabel={tr('Stop generating')}
              hitSlop={6}
            >
              <View style={[s.stopSquare, { backgroundColor: C.background }]} />
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              onPress={() => handleSend()}
              disabled={!input.trim()}
              style={[
                s.sendBtn,
                { backgroundColor: input.trim() ? C.primary : C.muted },
              ]}
              accessibilityRole="button"
              accessibilityLabel={tr('Send')}
            >
              <Icon name="arrow-up" size={17} color={input.trim() ? C.primaryFg : C.textMuted} />
            </TouchableOpacity>
          )}
        </View>
        <MedicalDisclaimer variant="line" style={{ marginTop: Spacing.sm }} />

        {/* What Drona is doing, under the lifted orb. */}
        <Animated.View style={[s.liftLabel, liftLabelStyle]} pointerEvents="none">
          {lifted && <PulsingStatus label={statusLabel} color={C.foreground} style={s.liftLabelText} />}
        </Animated.View>
        <Animated.View style={[s.dockOrb, dockStyle]} pointerEvents="none">
          <SignalOrb
            size={DOCK_WEB}
            state={orbShape}
            level={orbLevel}
            particles={lifted ? 2200 : 650}
            brightness={lifted ? 1 : 1.8}
            color={orbColor}
          />
        </Animated.View>
      </View>

      <SelectTextSheet target={sheetTarget} onClose={() => setSheetTarget(null)} />
    </View>
  );
}

/**
 * A routine batch that did not fully save. `failed` are indexes into the
 * batch. `someSaved` says whether the routine rows went in: if not, nothing
 * saved; if so, every routine exists and the failed ones are missing links.
 */
class RoutineBatchError extends Error {
  constructor(readonly failed: number[], readonly someSaved: boolean, readonly cause: unknown, readonly savedIds: string[] = []) {
    super((cause as { message?: string } | null)?.message ?? tr('Failed to create routine'));
  }
  get code(): string | undefined {
    return (this.cause as { code?: string } | null)?.code;
  }
}

// ─── Main Modal ──────────────────────────────────────────────────────────────
export interface AICoachModalProps {
  visible: boolean;
  onClose: () => void;
  /** Something drawn above the sheet owns Android back for now (the sign-up
   *  tour), so the sheet's handler stands aside instead of consuming it. */
  deferHardwareBack?: boolean;
  /** Which surface opened the sheet (dashboard hero, insight, in-workout...). Analytics only. */
  source?: string;
  onRoutineCreated?: () => void;
  // Fires AFTER saveProgram resolves, not at close. The Apply flow closes the
  // modal first and persists in the background, so a caller that refetches in
  // onClose reads the DB before the new program lands and renders stale data.
  onProgramApplied?: () => void;
  initialScreen?: Screen;
  // When set (a Coach noticed card, a Drona card, readiness...), the chat
  // opens fresh on this topic and Drona speaks first (lib/coachTopic). Pass
  // initialScreen="chat" alongside it. Used once per object: pass a new one
  // for each tap, and a stale one left set is not opened again.
  initialTopic?: CoachTopic;
  // When set (the Nutrition screen's food box), the chat opens fresh on the
  // change card Drona offered there (lib/coachSeed). Used once per object.
  initialSeed?: CoachSeed;
  // When set (from the Goal & Plan screen "Build workout split"), pre-seeds the
  // plan generator's form + prompt to a specific program phase. Pass
  // initialScreen="plan" alongside it.
  planSeed?: { goal?: string; days?: string; note?: string };
  // Build at once instead of showing the plan form (a waiting phase draft
  // still opens first). Pass with planSeed + linkRoutinesToPhaseId.
  planAutoStart?: boolean;
  // Sign-up's phase 1 build (lib/signupBuild.ts): the plan screen has no way
  // into the coach menu. Back opens Drona to change the plan; Continue saves it.
  signupBuild?: boolean;
  // When set, the program chat opens with this typed in, unsent (the goal
  // sheet's "Change my whole plan with Drona"). Pass initialScreen="program".
  programDraft?: string;
  // When set, the program chat opens to CHANGE this program (Goal & Plan's
  // "Adjust with Drona"): Drona's greeting names the phase and asks what to
  // change, instead of offering to build a new program.
  programExisting?: ExistingProgramOpener;
  // When set, routines saved from this session are linked to the program phase
  // (routines.program_phase_id), so the Goal & Plan screen shows the phase's
  // split as built. Paired with planSeed for a "Build workout split" flow.
  linkRoutinesToPhaseId?: string;
  /** That phase's number as people read it (1 = first), for the build screen's words. */
  linkRoutinesPhaseNumber?: number;
  // When set, the chat screen runs in in-workout mode: the live session is
  // injected as context, the greeting is tailored, quick-question chips show,
  // and the chat's back arrow closes the sheet (there's no menu detour
  // mid-workout). Callers pass initialScreen="chat" alongside this.
  workoutContext?: WorkoutCoachContext | null;
  // Applies a coach-proposed change (swap / add / drop / retarget) to the live
  // session, returning what actually landed. Passing this is what lets the
  // coach change the workout at all: without it the edit tool isn't offered,
  // so the coach is never in a position to promise a change it can't make.
  onApplyWorkoutEdit?: (ops: CoachWorkoutEditOp[]) => CoachEditApplyResult;
}

/** What the session store holds for a sheet: its props minus the opener's visibility. */
export type CoachSheetProps = Omit<AICoachModalProps, 'visible' | 'onClose'>;

/** Every coach sheet, open or kept (lib/coachSessions). CoachSheetHost renders them. */
export const coachSessions = createCoachSessionStore<CoachSheetProps>();

// A topic opens its chat once. The latch outlives a sheet: a fresh sheet is
// mounted per open now, and an opener may leave a used topic set.
const usedTopics = new WeakSet<CoachTopic>();
const usedSeeds = new WeakSet<CoachSeed>();

/**
 * The coach sheet itself. Mounted by CoachSheetHost, one per session: `visible`
 * is whether it shows, `kept` whether it stays mounted out of sight while
 * Drona works. Openers use AICoachModal below, which is unchanged for them.
 */
export function CoachSheet({
  sessionId,
  kept,
  visible,
  onClose,
  deferHardwareBack,
  onRoutineCreated,
  onProgramApplied,
  initialScreen = 'menu',
  initialTopic,
  initialSeed,
  planSeed,
  planAutoStart,
  signupBuild,
  programDraft,
  programExisting,
  linkRoutinesToPhaseId,
  linkRoutinesPhaseNumber,
  workoutContext,
  onApplyWorkoutEdit,
  source,
}: AICoachModalProps & { sessionId: number; kept: boolean }) {
  const { C } = useTheme();
  // Here, not in AICoachModal: the ready banner shows a kept sheet again with
  // no opener (coachSessions.show).
  useBodyPause(visible);
  const { user } = useClerkUser();
  const supabase = useSupabaseClient();
  const toast = useToast();
  const [screen, setScreen] = useState<Screen>(initialScreen);
  // Phase 3 gate. Calls get_coach_access_status. Cached at the hook layer
  // so opening/closing the modal is free after the first fetch. While
  // loading, render the gate's spinner instead of the menu — flashing a
  // menu the user can't use would be worse than waiting 100ms.
  const { access, loading: accessLoading, refresh: refreshAccess } = useCoachAccess();
  // Ask the gate, don't re-derive. Duplicating the state test here is what
  // produced the empty-sheet bug: this said 'free' is not allowed, the gate
  // said it is, so the modal deferred to a gate that rendered null.
  const accessAllowed = isCoachContentAllowed(access, accessLoading);
  // Manual paywall — opened by the upgrade banner on trialing users' menu.
  // Closing returns to the menu; a successful purchase calls refreshAccess
  // (state → 'paid') which makes the banner disappear on the next render.
  const [showPaywall, setShowPaywall] = useState(false);
  // Reset paywall flag whenever the modal closes/reopens, so stale state
  // from a previous session doesn't auto-show it the next time around.
  useEffect(() => {
    if (!visible) setShowPaywall(false);
  }, [visible]);
  // Re-check entitlement each time the sheet is opened. This screen is rendered
  // with visible={false} rather than unmounted, so without this it can show the
  // access it fetched once, hours ago — including "Free plan · N messages left"
  // to someone who has since paid.
  useEffect(() => {
    if (visible) void refreshAccess();
  }, [visible, refreshAccess]);

  // The topic the chat already opened on: one topic, one opening (usedTopics).
  const markTopicUsed = useCallback((t: CoachTopic) => {
    usedTopics.add(t);
  }, []);
  const markSeedUsed = useCallback((x: CoachSeed) => {
    usedSeeds.add(x);
  }, []);

  const coachOpenedAt = useRef(Date.now());
  useEffect(() => {
    if (!visible) return;
    coachOpenedAt.current = Date.now();
    track('coach_opened', {
      source: source ?? 'unknown',
      initial_screen: initialScreen,
      has_workout_context: !!workoutContext,
      workout_kind: workoutContext?.kind ?? null,
      // Name kept for dashboard continuity: it now means "opened on a topic".
      has_initial_prompt: !!initialTopic,
      topic_source: initialTopic?.source ?? null,
      has_plan_seed: !!planSeed,
      access_state: access.state,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per open
  }, [visible]);
  // Sub-frame double-tap guard — modal closes immediately on save, so the
  // visible-button block goes away fast, but the close animation leaves a tiny
  // window where a second tap could fire before React re-renders.
  const inFlightRef = useRef(false);
  // Sign-up's Continue: the plan shows "Saving..." until the routines land
  // (lib/routineSave.ts), and only then does the sheet close into the paywall.
  const [planSaving, setPlanSaving] = useState(false);
  // The last failed sign-up save, so Continue on the same plan resumes it
  // instead of writing the routines that did save a second time.
  const failedSaveRef = useRef<FailedSave<GeneratedWorkout> | null>(null);
  // Read when a save starts or fails, never from the render a toast's Retry
  // closed over: that render may be from before the sheet closed.
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  // A sign-up save that landed keeps Continue locked until the sheet has
  // closed: during the close a second tap would start a whole second save.
  // Only the [visible] effect below lets go of it, so it relies on close()
  // hiding the sheet: coachSessions.close always does (lib/coachSessions).
  const lockUntilHiddenRef = useRef(false);
  // A closed sheet has no plan on screen to resume, and no Continue to guard.
  useEffect(() => {
    if (visible) return;
    failedSaveRef.current = null;
    if (lockUntilHiddenRef.current) {
      lockUntilHiddenRef.current = false;
      inFlightRef.current = false;
      setPlanSaving(false);
    }
  }, [visible]);
  // Which save owns inFlightRef / planSaving. A stalled save lets go of them;
  // when it settles later, it must not clear them under a newer save.
  const saveRunRef = useRef(0);
  // Routines a failed save could neither remove nor unlink (dropRoutines).
  const leftoverRoutinesRef = useRef(new Set<string>());

  // Keyboard avoidance for the modal sheet. A transparent <Modal> does NOT
  // resize when the keyboard appears — on iOS the modal never resizes, and on
  // Android this sheet lives inside a <Modal> (a separate window) which, under
  // SDK 54's always-on edge-to-edge, the activity's adjustResize never reaches.
  // So a nested KeyboardAvoidingView would just add padding BELOW the visible
  // window and the input would stay hidden behind the keyboard. The reliable
  // fix (already used by analytics.tsx's BottomDrawer) is to track keyboard
  // height ourselves and physically lift the sheet via marginBottom.
  const insets = useSafeAreaInsets();
  const [kbHeight, setKbHeight] = useState(0);
  useEffect(() => {
    if (!visible) { setKbHeight(0); return; }
    const showEvt = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvt = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvt, (e) => {
      setKbHeight(keyboardCover(e));
    });
    const hideSub = Keyboard.addListener(hideEvt, () => setKbHeight(0));
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [visible]);
  // Full screen: Drona opens as a page, not a bottom sheet. The sheet fills the window (flex: 1) and is lifted by the
  // keyboard height on BOTH platforms. The old code only lifted on iOS,
  // assuming Android's adjustResize would shift the input up, but with
  // edge-to-edge always on in SDK 54 the window is never resized for the
  // keyboard, so without the lift the input stays behind the keyboard.
  const sheetMarginBottom = kbHeight;

  // What the sub-screens report (useCoachBusy), summed for the store.
  const busyReportsRef = useRef(new Map<string, BusyState>());
  const [activity, setActivity] = useState<BusyState>({ busy: false, failed: false, result: false });
  const reportBusy = useCallback<BusyReport>((key, state) => {
    const m = busyReportsRef.current;
    if (state) m.set(key, state); else m.delete(key);
    const sum: BusyState = { busy: false, failed: false, result: false };
    m.forEach((v) => {
      sum.busy = sum.busy || v.busy;
      sum.failed = sum.failed || v.failed;
      sum.result = sum.result || v.result;
    });
    setActivity((a) => (a.busy === sum.busy && a.failed === sum.failed && a.result === sum.result ? a : sum));
  }, []);
  useEffect(() => {
    coachSessions.report(sessionId, { screen, ...activity });
  }, [sessionId, screen, activity]);

  // A kept sheet (closed while Drona works) slides down and fades, then is
  // tucked out of sight (display: none) while staying mounted. Brought back,
  // it slides up again. An idle sheet unmounts and plays its own exit.
  const away = useSharedValue(0);
  const [tucked, setTucked] = useState(false);
  useEffect(() => {
    if (visible) {
      setTucked(false);
      away.value = withTiming(0, { duration: 240, easing: Easing.out(Easing.cubic) });
      return;
    }
    if (!kept) return;
    away.value = withTiming(1, { duration: 200, easing: Easing.in(Easing.cubic) }, (done) => {
      if (done) runOnJS(setTucked)(true);
    });
  }, [visible, kept, away]);
  const awayStyle = useAnimatedStyle(() => ({
    opacity: 1 - away.value,
    transform: [{ translateY: away.value * 140 }],
  }));

  // The plan screen's own Back on sign-up's build, for Android back.
  const planBackRef = useRef<(() => void) | null>(null);

  // Back from a screen (lib/coachBack.ts). The menu only when the sheet
  // opened on it: a page button that opened this screen gets its page back.
  // While busy, back closes the sheet (leaving would abort Drona's work), and
  // the store keeps it.
  const goBack = () => {
    const to = coachBackAction({
      openedOn: initialScreen,
      screen,
      busy: activity.busy,
      workoutChat: screen === 'chat' && !!workoutContext,
    });
    if (to === 'close') handleClose();
    else setScreen('menu');
  };

  const router = useRouter();

  const handleClose = () => {
    track('coach_closed', {
      screen,
      seconds_open: Math.round((Date.now() - coachOpenedAt.current) / 1000),
      kept: activity.busy,
    });
    onClose();
  };

  // Sign-in path for the gate's unauthenticated state. Close the coach sheet,
  // then route to the auth screen so the blocked flow is actually completable
  // (otherwise the gate's only CTA just dismisses — a dead end). When Clerk
  // isn't configured there's no auth screen to reach, so just close.
  const handleRequestSignIn = () => {
    handleClose();
    if (hasClerkKey) router.push('/(auth)');
  };

  // Paywall v3: free-tier upgrade path. Close the sheet, open the reusable
  // /upgrade paywall with the given context headline. (The sheet must close
  // first — it's a root-Portal overlay, so it would otherwise float above
  // the pushed route.) `pro_feature` was added after review flagged that
  // "cap_chat" was misused for Pro-feature blocks: a user tapping Plan /
  // Workout on the coach menu (or hitting pro_required in chat) hasn't run
  // out of messages, they've asked for something Pro-only.
  const handleRequestUpgrade = (
    context: 'cap_chat' | 'cap_parse' | 'milestone' | 'pro_feature',
  ) => {
    // The one funnel for the cap banner, the free meter, the Pro-gated menu
    // items and the generator 402s.
    track('upgrade_prompt_tapped', { feature: 'coach', context, screen });
    handleClose();
    router.push({ pathname: '/upgrade', params: { context } });
  };

  // <Portal> has no onRequestClose, so route the Android hardware back button.
  // Mirror the on-screen affordances instead of always closing the whole
  // sheet: hardware back goes where the visible back arrow goes (goBack: the
  // menu if the sheet opened on it, else close). Re-subscribes when the relevant
  // state changes so the handler never acts on a stale screen.
  // One "back" for the whole sheet: Android's back button and gesture, and on
  // iOS the left-edge swipe on every page but the chat (which has its own).
  const systemBack = () => {
    // Sign-up's build: the plan screen decides, and never the menu.
    // While Drona is working (a refine reply streaming), back waits: leaving
    // the chat would abort the reply and lose that conversation.
    if (signupBuild && accessAllowed && screen === 'plan') { if (!activity.busy && !planSaving) planBackRef.current?.(); return; }
    // A plan's exercise swap list is open: back returns to the plan.
    if (accessAllowed && screen === 'plan' && planBackRef.current) { planBackRef.current(); return; }
    // Gate or menu owns the modal → close it entirely (nothing to lose).
    if (!accessAllowed || screen === 'menu') { handleClose(); return; }
    // Paywall overlay (trialing upgrade) → dismiss back to the menu.
    if (showPaywall) { setShowPaywall(false); return; }
    // Chat opened from an active workout has no menu to return to — its
    // back arrow closes, so match that.
    if (screen === 'chat' && workoutContext) { handleClose(); return; }
    // chat / plan / workout / program → what the on-screen Back does.
    goBack();
  };
  // The handlers below read the latest systemBack, never one from a stale render.
  const systemBackRef = useRef(systemBack);
  systemBackRef.current = systemBack;

  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (deferHardwareBack) return false;
      systemBackRef.current();
      return true;
    });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, accessAllowed, screen, initialScreen, showPaywall, workoutContext, activity.busy, deferHardwareBack, signupBuild, planSaving]);

  // Live-workout edit: hand the operations to the workout screen, then get out
  // of the way. Anything that actually landed is on the screen behind this
  // sheet, so closing IS the confirmation; the screen raises the toast. If
  // every operation was refused we stay put, and the card explains why.
  const handleApplyWorkoutEdit = onApplyWorkoutEdit
    ? (ops: CoachWorkoutEditOp[]): CoachEditApplyResult => {
      const result = onApplyWorkoutEdit(ops);
      if (result.applied > 0) handleClose();
      return result;
    }
    : undefined;

  // phaseId is passed in rather than read off the prop, because callers run
  // AFTER handleClose() has told the Goal & Plan screen to clear buildPhaseId.
  // Reading the prop there yields nothing — that is what silently disabled the
  // rebuild unlink and let duplicate splits stack up under a phase.
  // Find or create each exercise of one saved routine and write its link rows.
  // Throws the first failure, after every write has finished (landed or not).
  const linkRoutineExercises = async (routineId: string, workout: GeneratedWorkout) => {
    // Resolve all exercises in parallel — each one does select + optional insert + link insert.
    // Drops save time from N*(2-3) sequential round trips to ~3 round trips total.
    // allSettled, not all: every link write has finished (landed or failed)
    // before this returns, so the caller drops the Goal & Plan cache only
    // after the links are in, and no screen keeps a read from midway.
    const linked = await Promise.allSettled(workout.exercises.map(async (ex, i) => {
      // Case-insensitive find, oldest row first — .single() would error when a
      // global library row and a same-named custom both match (legal scopes
      // under migration 0037's unique indexes). Escaped so % and _ in the
      // name are literal (see ilikeExact for *).
      // It also returns how the row is measured, so a time on a lift stays in
      // the cue rather than landing in a target column nothing shows. A row
      // with no metric_type predates the column and is weight_reps.
      const findByName = async (): Promise<{ id: string; metricType: string } | undefined> => {
        const { data } = await supabase
          .from('exercises')
          .select('id, metric_type')
          .ilike('name', ilikeExact(ex.name))
          .order('created_at', { ascending: true })
          .limit(1);
        const row = data?.[0];
        return row ? { id: row.id, metricType: row.metric_type ?? 'weight_reps' } : undefined;
      };

      let found = await findByName();
      if (!found) {
        // A Drona-invented exercise carries its own template (muscle group,
        // equipment, how it is measured); anything else keeps the bare insert,
        // which takes the table default. The stored metric_type is read back
        // rather than assumed, so the fit check sees what the row holds.
        // Only reached when no row has this name: if the user already owns an
        // exercise called this, findByName reused it above and Drona's
        // template is ignored on purpose, so their own settings win.
        const { data: newEx, error: insErr } = await supabase
          .from('exercises')
          .insert(planExerciseInsert(ex))
          .select('id, metric_type')
          .single();
        // 23505: lost the create race to another session — take the winner.
        found = newEx?.id
          ? { id: newEx.id, metricType: newEx.metric_type ?? 'weight_reps' }
          : insErr?.code === '23505' ? await findByName() : undefined;
      }
      const exerciseId = found?.id;
      const metricType = found?.metricType;
      if (!exerciseId) return;

      const link = (targetColumns: boolean) => withChangeSource(supabase, 'chat').from('routine_exercises').insert({
        routine_id: routineId,
        exercise_id: exerciseId,
        sets: ex.sets,
        rest_seconds: parseInt(ex.rest) || 60,
        order: i,
        // Phase 2.5 (from PR #6): persist the coach's per-exercise cue
        // (e.g. "RIR 2", "Hams-focused"). Routines created via the editor
        // don't set this. A time or distance target ("45s", "5km") goes to
        // its own column; planRepsAndNote only names that column when set.
        ...planRepsAndNote(ex.reps, ex.note, { targetColumns, metricType }),
      });
      // A database from before the target columns: save the target in the cue
      // instead, as the app did before they existed.
      const linkErr = await writeWithTargetFallback(link);
      if (linkErr) throw linkErr;
    }));
    const failed = linked.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (failed) throw failed.reason;
  };

  // phaseId is passed in rather than read off the prop, because callers run
  // AFTER handleClose() has told the Goal & Plan screen to clear buildPhaseId.
  // Reading the prop there yields nothing — that is what silently disabled the
  // rebuild unlink and let duplicate splits stack up under a phase.
  //
  // Every routine of the batch goes in ONE insert (the ids are made here, so
  // no reply order has to be trusted), then all their exercises link side by
  // side. A split used to save one routine after another, each waiting on the
  // last. Throws a RoutineBatchError naming which routines did not save fully.
  const insertRoutinesToBackend = async (workouts: GeneratedWorkout[], phaseId = linkRoutinesToPhaseId, claim?: PhaseClaim) => {
    const clerkId = user?.id;
    if (!isSupabaseConfigured || !clerkId) {
      for (const workout of workouts) {
        const routineId = `guest-r-${Date.now()}`;
        addGuestRoutine({
          id: routineId,
          user_id: 'guest',
          name: workout.name,
          description: undefined as any,
          color: undefined as any,
          created_at: new Date().toISOString(),
          routine_exercises: workout.exercises.map((ex, i) => {
            const def = planExerciseInsert(ex);
            // A library exercise: how it is measured comes from the device's
            // catalog, as the signed-in branch reads it from the row. Without it
            // a guest's "Plank 45s" would store a time no screen shows.
            const lib = ex.new_exercise ? null : findCatalogExerciseByName(ex.name, null);
            const metricType = def.metric_type ?? lib?.metric_type;
            return {
              id: `gre-${Date.now()}-${i}`,
              exercise_id: `gex-${Date.now()}-${i}`,
              order: i,
              sets: ex.sets,
              rest_seconds: parseInt(ex.rest) || 60,
              // Parity with the authenticated branch — guest users keep
              // their cues too. Otherwise the routine renders without
              // notes the moment they save it.
              ...planRepsAndNote(ex.reps, ex.note, { metricType }),
              exercises: {
                id: `gex-${Date.now()}-${i}`,
                name: ex.name,
                muscle_group: lib?.muscle_group ?? def.muscle_group,
                category: lib?.category ?? def.category,
                ...(metricType ? { metric_type: metricType } : {}),
              },
            };
          }),
        });
      }
      return;
    }
    // The phase link is written IN the insert, not as a follow-up update. As a
    // separate step it could fail after the routine had saved, and the save
    // then reported success while the phase still had no routines, so the
    // Goal screen and the dashboard asked to build the split again. Throwing
    // from a follow-up would be worse: the batch Retry re-inserts the routine.
    // One row each, one write, so the routines and their links land or fail
    // together. (It was split out once for PostgREST schema-cache lag on a
    // then-new column; program_phase_id has been live since migration 0096.)
    const rows = workouts.map((w) => ({ id: newClientId(), user_id: clerkId, name: w.name, program_phase_id: phaseId ?? null }));
    const insertQ = withChangeSource(supabase, 'chat').from('routines').insert(rows);
    const { error } = await (claim?.signal ? insertQ.abortSignal(claim.signal) : insertQ);
    // Aborted (or failed) after a newer save took the phase: that save
    // reports. The abort may have come after the server took the insert, so
    // take these rows back out in case they landed.
    if (error && claim && !claim.isLatest()) {
      await dropRoutines(rows.map((r) => r.id));
      throw new SupersededSave();
    }
    // Nothing saved: every routine is still to do.
    if (error) throw new RoutineBatchError(workouts.map((_, i) => i), false, error);
    // A newer save of this phase started while this insert was on its way: it
    // has cleared (or will clear) the phase for its own split. Take these rows
    // back out, or the phase would hold two splits (lib/routineSave.ts).
    if (claim && !claim.isLatest()) {
      await dropRoutines(rows.map((r) => r.id));
      throw new SupersededSave();
    }
    // A routine linked to a phase changes what the Goal & Plan screens show.
    if (phaseId && clerkId) invalidateUserProgram(clerkId);
    // allSettled, not all: every link write has finished before the Goal &
    // Plan cache is dropped again below, so no screen keeps a snapshot read
    // while the links were still landing.
    const linked = await Promise.allSettled(workouts.map((w, i) => linkRoutineExercises(rows[i].id, w)));
    if (phaseId && clerkId) invalidateUserProgram(clerkId);
    const failedAt = linked.flatMap((r, i) => (r.status === 'rejected' ? [i] : []));
    if (failedAt.length > 0) {
      // A routine whose exercises did not all link is deleted, or at worst
      // unlinked from the phase (then it stays in Routines, half empty), so a
      // Retry (or Continue) writes it again whole and the phase never holds a
      // second, half-empty copy.
      await dropRoutines(failedAt.map((i) => rows[i].id));
      const savedIds = rows.filter((_, i) => !failedAt.includes(i)).map((r) => r.id);
      throw new RoutineBatchError(failedAt, savedIds.length > 0, (linked[failedAt[0]] as PromiseRejectedResult).reason, savedIds);
    }
  };

  // Rows this save wrote and then gave up on. Deleted (routine_exercises
  // cascades on delete, schema.sql); if the delete fails, at least unlinked
  // from the phase so they never count as its split. If both fail, they are
  // kept in leftoverRoutinesRef, and the next try clears them before writing
  // (clearLeftoversFirst). Never throws: the caller is already failing.
  const dropRoutines = (ids: string[]): Promise<boolean> => (supabase
    ? dropUnfinished(ids, {
      remove: async (x) => (await withChangeSource(supabase, 'chat').from('routines').delete().in('id', x)).error,
      unlink: async (x) => (await supabase.from('routines').update({ program_phase_id: null }).in('id', x)).error,
      leftovers: leftoverRoutinesRef.current,
      onBothFailed: (count, err) => {
        console.warn('[routine-save] could not remove or unlink unfinished routines:', err.message);
        track('coach_routines_cleanup_failed', { count, error: scrubErrorMessage(err.message ?? ''), error_code: err.code ?? null });
      },
    })
    : Promise.resolve(true));

  const handleSaveRoutine = (workout: GeneratedWorkout) => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    // Captured before handleClose() for the same reason as handleSaveRoutines.
    const phaseId = linkRoutinesToPhaseId;
    track('coach_routines_saved', { count: 1, linked_to_phase: !!phaseId, is_retry: false, exercise_count: workout.exercises?.length ?? null });
    handleClose();
    toast.info(tr('Saving “{name}”…', { name: workout.name }));
    insertRoutinesToBackend([workout], phaseId)
      .then(() => {
        toast.success(tr('Routine saved'));
        onRoutineCreated?.();
      })
      .catch((err) => {
        // Log the real failure — a swallowed error here made "couldn't save"
        // undiagnosable (and once masked a save that had actually succeeded
        // on retry). Keep the toast short but carry the error's own message.
        console.warn('[routine-save] failed:', err?.message ?? err, err?.code ?? '');
        toast.error(tr("Couldn't save “{name}”{x}", { name: workout.name, x: err?.message ? ` (${String(err.message).slice(0, 80)})` : '' }), {
          action: { label: tr('Retry'), onPress: () => handleSaveRoutine(workout) },
        });
      })
      .finally(() => {
        inFlightRef.current = false;
      });
  };

  const handleSaveRoutines = (planWorkouts: GeneratedWorkout[], retry = false, planKeyGiven?: readonly GeneratedWorkout[]) => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    // This save now owns the phase: an older save still on its way backs out,
    // and its requests not yet sent are aborted.
    const claim: PhaseClaim = linkRoutinesToPhaseId ? claimPhaseSave(linkRoutinesToPhaseId) : { isLatest: () => true };
    // `retry` is how this call was made (the toast's Retry); `isRetry` is what
    // the save does: skip the unlink, because it already went through. A
    // Continue after a failure on the same plan resumes too (resumeFailedSave).
    const { workouts, isRetry } = resumeFailedSave(failedSaveRef.current, planWorkouts, retry);
    // A fresh save of a changed plan after a failure: what the failed try
    // saved goes too (cleared before this save writes), not left as copies.
    for (const id of staleSavedIds(failedSaveRef.current, workouts, isRetry)) leftoverRoutinesRef.current.add(id);
    // Capture the phase BEFORE handleClose(): closing tells the Goal & Plan
    // screen to reset its buildPhaseId, and reading the prop after that is a
    // staleness question we should not have to reason about.
    const phaseId = linkRoutinesToPhaseId;
    // Sign-up: closing the sheet goes on to the dashboard, so the sheet stays open
    // on "Saving..." until the routines are on the server (lib/routineSave.ts).
    // Only while the sheet shows: a Retry from the toast after the sheet has
    // closed (a stalled save that failed later) has no sheet to wait in.
    const sheetShown = visibleRef.current;
    const signupSave = !!signupBuild && !!phaseId && sheetShown;
    const runId = ++saveRunRef.current;
    const release = () => {
      if (saveRunRef.current !== runId || lockUntilHiddenRef.current) return;
      inFlightRef.current = false;
      if (signupSave) setPlanSaving(false);
    };
    track('coach_routines_saved', { count: workouts.length, linked_to_phase: !!linkRoutinesToPhaseId, is_retry: isRetry });
    if (signupSave) setPlanSaving(true);
    else toast.info(workouts.length > 1 ? tr('Saving {n} routines…', { n: workouts.length }) : tr('Saving “{name}”…', { name: workouts[0]?.name }));
    void runRoutineSave({
      count: workouts.length,
      phaseId: phaseId ?? null,
      isRetry,
      signup: signupSave,
      // A sheet that is already gone (a Retry from the toast) is not closed
      // again: its opener's onClose has run once already.
      close: sheetShown ? handleClose : () => {},
      // "Rebuild split" REPLACES a phase's split, so clear the phase's
      // previous routines first. Without this, the old routines keep their
      // program_phase_id and every rebuild stacks another full set under the
      // phase on the Goal & Plan screen.
      //
      // Unlink rather than delete: the routines stay in the Routines tab and
      // any workout history pointing at them stays intact. They just stop
      // claiming to be this phase's current split.
      //
      // Skipped on Retry — the earlier items of this batch already saved AND
      // linked, so unlinking here would strip the work that just succeeded.
      // Retry passes unlinkDone as isRetry: a failure INSIDE the unlink must
      // retry as a fresh attempt (unlink again), because nothing has saved
      // yet, whereas a failure in the save loop must NOT unlink again.
      unlink: !!phaseId && !isRetry && supabase
        ? async () => {
          // .select() so we get the affected rows back: supabase-js RESOLVES
          // with { error } instead of throwing, so a bare try/catch here would
          // swallow a failed unlink and silently leave the duplicates behind.
          if (!claim.isLatest()) throw new SupersededSave();
          const unlinkQ = supabase
            .from('routines')
            .update({ program_phase_id: null })
            .eq('program_phase_id', phaseId)
            .select('id');
          const { data: cleared, error: unlinkErr } = await (claim.signal ? unlinkQ.abortSignal(claim.signal) : unlinkQ);
          // Aborted because a newer save took the phase: it reports for both.
          if (unlinkErr && !claim.isLatest()) throw new SupersededSave();
          if (unlinkErr) {
            // Surface it: continuing would stack a second full split under the
            // phase, which is exactly the bug this unlink exists to prevent.
            console.warn('[routine-save] unlink of prior split failed:', unlinkErr.message, unlinkErr.code ?? '');
            throw unlinkErr;
          }
          console.log(`[routine-save] cleared ${cleared?.length ?? 0} prior routine(s) from phase ${phaseId}`);
          if (user?.id) invalidateUserProgram(user.id);
        }
        : null,
      insert: async () => {
        if (!claim.isLatest()) throw new SupersededSave();
        // Never a second copy beside rows an earlier try could not clear.
        await clearLeftoversFirst(leftoverRoutinesRef.current, dropRoutines);
        await insertRoutinesToBackend(workouts, phaseId, claim);
      },
      // The sheet has closed; do not hold its buttons on a save that may never
      // end. A save started after this one owns the phase (claimPhaseSave):
      // this one backs out before its insert, or takes its rows back out once
      // the insert lands. Left open: a request already on the wire when the
      // newer save starts (its signal aborts only what has not left yet).
      // Only sign-up waits in the sheet; other saves closed it at the start.
      onStalled: signupSave ? release : undefined,
      onSaved: () => {
        // A stalled save landing late must not wipe a newer save's failure.
        if (saveRunRef.current === runId) {
          failedSaveRef.current = null;
          // Held while the sheet shows; its hide lets go (lockUntilHiddenRef).
          lockUntilHiddenRef.current = holdLockUntilHidden(signupSave, visibleRef.current);
          // A backstop in case the sheet is ever kept on screen after close():
          // the save has landed, so Continue must not stay on "Saving..." for good.
          if (lockUntilHiddenRef.current) {
            setTimeout(() => {
              if (!lockUntilHiddenRef.current || saveRunRef.current !== runId) return;
              lockUntilHiddenRef.current = false;
              inFlightRef.current = false;
              setPlanSaving(false);
            }, 5000);
          }
        }
        toast.success(workouts.length > 1 ? tr('Saved {n} routines', { n: workouts.length }) : tr('Routine saved'));
        // The draft has done its job: the phase's workouts are real now. Not
        // when a newer save of the phase has started: its draft may be the
        // only copy left if that save fails.
        if (phaseId && claim.isLatest()) {
          void clearPhaseDraft(phaseId);
          void clearPhaseOwed(user?.id);
          track('phase_draft_saved', { workouts: workouts.length });
        }
        onRoutineCreated?.();
      },
      onFailed: (err: any, unlinkDone) => {
        // Log the real failure — a swallowed error here made "couldn't save"
        // undiagnosable, and a transport-level throw on attempt 1 once left
        // this toast on screen while the Retry quietly succeeded behind it.
        // Retry replays only the routines that did not save, never one that
        // already committed (that would duplicate it). An unlink failure, or
        // the routine insert failing, saved nothing: every routine is left.
        const failed: number[] = err instanceof RoutineBatchError ? err.failed : workouts.map((_, i) => i);
        const first = failed[0] ?? 0;
        console.warn(
          `[routine-save] batch failed at ${first + 1}/${workouts.length} (“${workouts[first]?.name}”):`,
          err?.message ?? err,
          err?.code ?? '',
        );
        const remaining = failed.map((i) => workouts[i]);
        // Keyed to the plan on screen. A Retry or a resumed Continue saved a
        // subset of that plan, so it keeps the key of the failure it resumed;
        // a fresh save is keyed to the plan it was given.
        const planKey = failedPlanKey(planKeyGiven, failedSaveRef.current, workouts, planWorkouts, retry);
        // Only while the plan is on screen: a late failure after a stall closed
        // the sheet has no Continue to resume.
        const savedIds = [
          ...(planKey === failedSaveRef.current?.workouts ? failedSaveRef.current.savedIds ?? [] : []),
          ...(err instanceof RoutineBatchError ? err.savedIds : []),
        ];
        if (signupSave && visibleRef.current) failedSaveRef.current = { workouts: planKey, remaining, unlinkDone, savedIds };
        // Refresh to surface whatever did save before the failure.
        if (err instanceof RoutineBatchError && err.someSaved) onRoutineCreated?.();
        toast.error(
          tr("Couldn't save “{name}” ({first}/{n}){x}", { name: workouts[first]?.name, first: first + 1, n: workouts.length, x: err?.message ? ` — ${String(err.message).slice(0, 60)}` : '' }),
          // A newer save of the phase since this one failed: it owns the split
          // now, and this Retry would add old routines to it.
          { action: { label: tr('Retry'), onPress: () => { if (claim.isLatest()) handleSaveRoutines(remaining, unlinkDone, planKey); } } },
        );
      },
      track,
    }).finally(release);
  };

  // Apply a coach-designed program: persist it + its phases and point the
  // machine-read nutrition targets at the active phase (saveProgram). The
  // Nutrition screen and dashboard FUEL card pick up the new targets on their
  // next focus refetch, once this sheet closes. Program creation is Pro /
  // signed-in only (the edge function already gates the discuss flow).
  const handleSaveProgram = (program: GeneratedProgram) => {
    if (inFlightRef.current) return;
    const clerkId = user?.id;
    if (!isSupabaseConfigured || !supabase || !clerkId) {
      toast.info(tr('Sign in to save your program'));
      return;
    }
    inFlightRef.current = true;
    track('coach_program_applied', {
      phases: program.phases?.length ?? null,
      has_target_weight: program.target_weight_kg != null,
      has_target_date: !!program.target_date,
    });
    handleClose();
    toast.info(tr('Setting up your program…'));
    saveProgram(withChangeSource(supabase, 'chat'), clerkId, program)
      .then(({ metricsSaved }) => {
        // The program is saved either way; say when its metrics are not, so
        // the Goal screen's missing hero is not a surprise.
        if (metricsSaved) toast.success(tr('Program set. Your targets are updated.'));
        else toast.info(tr('Program set. Its phase metrics did not save; rebuild with Drona AI to add them.'));
        onProgramApplied?.();
      })
      .catch((err) => {
        console.warn('[program-save] failed:', err?.message ?? err, err?.code ?? '');
        toast.error(tr("Couldn't save your program{x}", { x: err?.message ? ` (${String(err.message).slice(0, 80)})` : '' }), {
          action: { label: tr('Retry'), onPress: () => handleSaveProgram(program) },
        });
      })
      .finally(() => {
        inFlightRef.current = false;
      });
  };

  return (
    <Portal>
      {(visible || kept) && (
        /*
          Rendered in the app's own window via <Portal>, not RN's <Modal> (a
          separate Android Dialog window that edge-to-edge insets by the nav
          bar, leaving a gap below bottom sheets). The page fills the screen
          (flex: 1), so there is no backdrop to tap: the menu, the gate and
          the paywall each have their own close button. The page itself is a
          plain View so inner ScrollViews keep their pan gestures.
        */
      <Animated.View
        // A kept sheet (closed while Drona works) stays mounted, so its stream
        // and state live on, but takes no space, touches or screen reader.
        style={[s.backdrop, { backgroundColor: C.overlay }, awayStyle, !visible && tucked && s.keptHidden]}
        pointerEvents={visible ? 'auto' : 'none'}
        accessibilityElementsHidden={!visible}
        importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}
      >
        <CoachBusyContext.Provider value={reportBusy}>
        <CoachCloseContext.Provider value={handleClose}>
        <CoachSessionIdContext.Provider value={sessionId}>
        <SheetSlide outMs={200}>
        <View
          style={[
            s.modalContainer,
            {
              backgroundColor: C.background,
              flex: 1,
              marginBottom: sheetMarginBottom,
              // Full screen: clear the status bar / notch ourselves.
              paddingTop: insets.top,
              // Flush to the screen bottom now (portal, not a nav-bar-inset
              // Modal window), so pad content past the gesture/nav bar. With
              // the keyboard up the page sits on the keyboard, so no pad.
              paddingBottom: kbHeight > 0 ? 0 : insets.bottom,
            },
          ]}
        >
          {/* iOS gives this full-screen sheet no swipe back. The chat has
              its own (EdgeSwipeBack); every other page gets the left-edge
              swipe here, doing what Android's back does. */}
          <EdgeBackStrip
            onBack={() => systemBackRef.current()}
            enabled={visible && !deferHardwareBack && !(accessAllowed && screen === 'chat')}
          />
          {/*
            Gate first. When the user isn't paid/trialing the gate owns the
            entire modal body — including its own header — and the menu
            header + screen dispatch below are skipped. When the gate is
            cleared (paid/trialing), we fall through to the existing flow.
          */}
          {!accessAllowed ? (
            <CoachAccessGate
              access={access}
              loading={accessLoading}
              refresh={refreshAccess}
              supabase={supabase}
              onClose={handleClose}
              onRequestSignIn={hasClerkKey ? handleRequestSignIn : undefined}
            />
          ) : showPaywall ? (
            /* Upgrade path for trialing users — owns the modal body
               while open. Close returns to the menu; a successful purchase
               flips access.state to 'paid' and we drop back to the menu
               on the next render. */
            <Paywall
              supabase={supabase}
              onClose={() => setShowPaywall(false)}
              onPurchased={async () => {
                await refreshAccess();
                setShowPaywall(false);
              }}
            />
          ) : (
            <>
              {/* Close/handle for menu */}
              {screen === 'menu' && (
                <View style={s.menuHeader}>
                  <TouchableOpacity
                    onPress={handleClose}
                    style={[s.closeCircle, { backgroundColor: C.muted }]}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={tr('Close Drona AI')}
                  >
                    <Icon name="x" size={16} color={C.foreground} />
                  </TouchableOpacity>
                  <View style={s.menuHeaderTitle}>
                    <SparkleIcon size={16} color={C.accentText} />
                    <Text style={[s.menuHeaderText, { color: C.foreground }]}>Drona AI</Text>
                  </View>
                  <View style={{ width: 32 }} />
                </View>
              )}

              {/* Upgrade affordance for trialing users. Sits between the
                  header and the option cards — non-intrusive, but visible
                  every time they open the menu so converting before the
                  trial ends feels natural. Hidden for 'paid' users (no
                  upgrade path) and for non-menu screens (avoid clutter
                  during chat/plan/workout sessions). */}
              {screen === 'menu' && access.state === 'trialing' && (
                <TouchableOpacity
                  onPress={() => setShowPaywall(true)}
                  style={[s.upgradeBanner, { backgroundColor: C.primarySubtle, borderColor: C.primaryBorder }]}
                  activeOpacity={0.85}
                >
                  <View style={s.upgradeBannerLeft}>
                    <SparkleIcon size={14} color={C.accentText} />
                    <Text style={[s.upgradeBannerText, { color: C.foreground }]} numberOfLines={1}>
                      {typeof access.daysLeft === 'number'
                        ? (Math.ceil(access.daysLeft) === 1 ? tr('Trial · {max} day left', { max: Math.max(0, Math.ceil(access.daysLeft)) }) : tr('Trial · {max} days left', { max: Math.max(0, Math.ceil(access.daysLeft)) }))
                        : tr('Trial active')}
                    </Text>
                  </View>
                  <View style={s.upgradeBannerRight}>
                    {/* Stay a calm "X days left" chip until the trial's final
                        week; only then push the explicit Upgrade CTA. */}
                    {typeof access.daysLeft === 'number' && access.daysLeft <= 7 && (
                      <Text style={[s.upgradeBannerCta, { color: C.accentText }]}>{tr('Upgrade')}</Text>
                    )}
                    <Icon
                      name="chevron-right"
                      size={14}
                      color={typeof access.daysLeft === 'number' && access.daysLeft <= 7 ? C.accentText : C.textMuted}
                    />
                  </View>
                </TouchableOpacity>
              )}

              {/* Free-tier meter (paywall v3): how much of today's coach
                  allowance is left, with the upgrade path one tap away.
                  Mirrors the trialing banner above so the menu always states
                  the user's standing in one quiet line. */}
              {screen === 'menu' && access.state === 'free' && (
                <TouchableOpacity
                  onPress={() => handleRequestUpgrade('cap_chat')}
                  style={[s.upgradeBanner, { backgroundColor: C.primarySubtle, borderColor: C.primaryBorder }]}
                  activeOpacity={0.85}
                >
                  <View style={s.upgradeBannerLeft}>
                    <SparkleIcon size={14} color={C.accentText} />
                    {/* Kept short so the "Go unlimited" CTA always fits beside
                        it on narrow screens — "coach messages" is redundant
                        inside the coach modal anyway. */}
                    <Text style={[s.upgradeBannerText, { color: C.foreground }]} numberOfLines={1}>
                      {typeof access.messagesLeft === 'number'
                        ? access.messagesLeft > 0
                          ? (access.messagesLeft === 1 ? tr('Free plan · {messagesLeft} message left', { messagesLeft: access.messagesLeft }) : tr('Free plan · {messagesLeft} messages left', { messagesLeft: access.messagesLeft }))
                          : tr('Free plan · no messages left')
                        : tr('Free plan')}
                    </Text>
                  </View>
                  <View style={s.upgradeBannerRight}>
                    <Text style={[s.upgradeBannerCta, { color: C.accentText }]}>{tr('Go unlimited')}</Text>
                    <Icon name="chevron-right" size={14} color={C.accentText} />
                  </View>
                </TouchableOpacity>
              )}

              {screen === 'menu' && (
                <MenuScreen
                  onNavigate={(next) => {
                    // Free tier is chat-only: the plan / workout generators
                    // are Pro, so those menu items open the paywall with the
                    // Pro-feature headline (not the "ran out of messages"
                    // headline — the user hasn't hit any cap here).
                    track('coach_menu_option_selected', { option: next, access_state: access.state, blocked: access.state === 'free' && next !== 'chat' });
                    if (access.state === 'free' && next !== 'chat') {
                      handleRequestUpgrade('pro_feature');
                      return;
                    }
                    // Drona is already on this one (closed mid-build, or
                    // done and unseen): show that sheet, not a second one.
                    if (coachSessions.pickScreen(sessionId, next)) return;
                    setScreen(next);
                  }}
                />
              )}
              {screen === 'chat' && (
                <ChatScreen
                  // The edge swipe follows the same path as Android Back.
                  onBack={goBack}
                  onSaveRoutine={(name) => handleSaveRoutine({ name, exercises: [] })}
                  topic={initialTopic && !usedTopics.has(initialTopic) ? initialTopic : undefined}
                  onTopicOpened={markTopicUsed}
                  seed={initialSeed && !usedSeeds.has(initialSeed) ? initialSeed : undefined}
                  onSeedOpened={markSeedUsed}
                  userId={user?.id ?? null}
                  workoutContext={workoutContext}
                  onApplyWorkoutEdit={handleApplyWorkoutEdit}
                  onRequestUpgrade={
                    access.state === 'free'
                      ? (kind) =>
                          handleRequestUpgrade(kind === 'pro' ? 'pro_feature' : 'cap_chat')
                      : undefined
                  }
                />
              )}
              {screen === 'plan' && (
                <GeneratePlanScreen
                  // Sign-up: the plan's Back closes the sheet (only with no
                  // plan to show), never the menu.
                  onBack={signupBuild ? handleClose : goBack}
                  signup={signupBuild}
                  saving={planSaving}
                  backRef={planBackRef}
                  onSaveRoutines={handleSaveRoutines}
                  seed={planSeed}
                  phaseId={linkRoutinesToPhaseId}
                  phaseNumber={linkRoutinesPhaseNumber}
                  autoStart={planAutoStart}
                  onRequestUpgrade={(kind) =>
                    handleRequestUpgrade(kind === 'pro' ? 'pro_feature' : 'cap_chat')
                  }
                />
              )}
              {screen === 'workout' && (
                <GenerateWorkoutScreen
                  onBack={goBack}
                  onSaveRoutine={handleSaveRoutine}
                  onRequestUpgrade={(kind) =>
                    handleRequestUpgrade(kind === 'pro' ? 'pro_feature' : 'cap_chat')
                  }
                />
              )}
              {screen === 'program' && (
                <GenerateProgramScreen
                  onBack={goBack}
                  onApply={handleSaveProgram}
                  initialDraft={programDraft}
                  existing={programExisting}
                  onRequestUpgrade={(kind) =>
                    handleRequestUpgrade(kind === 'pro' ? 'pro_feature' : 'cap_chat')
                  }
                />
              )}
            </>
          )}
        </View>
        </SheetSlide>
        </CoachSessionIdContext.Provider>
        </CoachCloseContext.Provider>
        </CoachBusyContext.Provider>
      </Animated.View>
      )}
    </Portal>
  );
}

/**
 * What screens render to open Drona. It draws nothing itself: it hands its
 * props to the session store, and CoachSheetHost (app root) draws the sheet.
 * So the sheet outlives this component. Close it, leave the screen, and a
 * build still running finishes, then says so (lib/readyNotice).
 *
 * Same props as before, so no opener changed: `visible` true opens a sheet
 * (or brings back a kept one of the same kind), false hides it.
 */
export function AICoachModal({ visible, onClose, ...props }: AICoachModalProps) {
  // Stable for the store, which uses it to tell openers apart.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const close = useCallback(() => closeRef.current(), []);
  // Callbacks go to the store as stable wrappers over the latest ones, so a
  // re-render with fresh inline callbacks is "no change" (lib/coachSessions).
  const latestRef = useRef(props);
  latestRef.current = props;
  const wrappersRef = useRef(new Map<string, (...args: unknown[]) => unknown>());
  const stable = withStableCallbacks(props, latestRef, wrappersRef.current);
  const stableRef = useRef(stable);
  stableRef.current = stable;
  const idRef = useRef<number | null>(null);

  useEffect(() => {
    if (!visible) return;
    const id = coachSessions.open(stableRef.current, close);
    idRef.current = id;
    return () => {
      idRef.current = null;
      coachSessions.release(id, close);
    };
  }, [visible, close]);

  // Fresh props reach the open sheet (a refreshed program, a new topic).
  useEffect(() => {
    if (visible && idRef.current != null) coachSessions.update(idRef.current, stable, close);
  });

  return null;
}

// ─── Styles ──────────────────────────────────────────────────────────────────
const s = StyleSheet.create({
  backdrop: { flex: 1 },
  keptHidden: { display: 'none' },
  modalContainer: {
    // Full screen: flex 1, lifted by the keyboard height (see kbHeight in
    // CoachSheet). Do NOT add a static height here.
    overflow: 'hidden',
  },

  // Menu header
  menuHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.xl,
    paddingTop: Spacing.lg,
    paddingBottom: Spacing.md,
  },
  closeCircle: {
    width: 32, height: 32, borderRadius: 16,
    alignItems: 'center', justifyContent: 'center',
  },
  menuHeaderTitle: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
  },
  menuHeaderText: {
    fontSize: FontSize.lg, fontWeight: FontWeight.bold,
  },

  // Upgrade banner — appears between the menu header and the option cards
  // for trialing users only. Tapping opens the in-modal paywall.
  upgradeBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginHorizontal: Spacing.xl,
    marginTop: Spacing.sm,
    marginBottom: Spacing.md,
    paddingVertical: 10,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.lg,
    borderWidth: 1,
  },
  upgradeBannerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    // Take the leftover width and give it up first: the status line may be
    // long, but the CTA on the right must never be pushed off-screen.
    flex: 1,
    minWidth: 0,
  },
  upgradeBannerText: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.semibold,
    flexShrink: 1,
  },
  upgradeBannerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    flexShrink: 0,
    // Breathing room so the CTA never collides with the status line.
    marginLeft: Spacing.sm,
  },
  upgradeBannerCta: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
  },

  // Menu content
  menuContent: {
    flex: 1,
    paddingHorizontal: Spacing.xl,
    paddingTop: Spacing.xxxl,
  },
  menuCenter: {
    alignItems: 'center',
    marginBottom: Spacing.xxxl,
  },
  menuIconWrap: {
    width: 64, height: 64, borderRadius: 32,
    alignItems: 'center', justifyContent: 'center',
    marginBottom: Spacing.lg,
  },
  menuTitle: {
    fontSize: FontSize.lg, fontWeight: FontWeight.bold,
    marginBottom: 4,
  },
  menuSub: {
    fontSize: FontSize.base,
  },

  // Option cards
  optionCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    padding: Spacing.lg,
    borderRadius: Radius.xl,
    borderWidth: 1,
    marginBottom: 12,
  },
  optionIconWrap: {
    width: 44, height: 44, borderRadius: 22,
    alignItems: 'center', justifyContent: 'center',
  },
  optionTitle: {
    fontSize: FontSize.base, fontWeight: FontWeight.semibold,
    marginBottom: 2,
  },
  optionSub: {
    fontSize: FontSize.sm,
  },

  // Screen header
  screenHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 32 + Spacing.lg * 2 + 1,
    paddingHorizontal: Spacing.xl,
    paddingVertical: Spacing.lg,
    borderBottomWidth: 1,
  },
  backBtn: {
    width: 32, height: 32, borderRadius: 16,
    alignItems: 'center', justifyContent: 'center',
  },
  // Keep the original 65pt row, with a full 44pt target per action.
  chatHeader: {
    height: 32 + Spacing.lg * 2 + 1,
    paddingHorizontal: Spacing.lg,
    flexDirection: 'row', alignItems: 'center', gap: 10,
  },
  chatGlass: {
    flexDirection: 'row', borderRadius: 22,
    shadowColor: '#000', shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.09, shadowRadius: 6,
  },
  glassSurface: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: 22, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth,
  },
  glassLight: {
    backgroundColor: 'rgba(255,255,255,0.72)', borderColor: 'rgba(0,0,0,0.12)',
  },
  glassDark: {
    backgroundColor: 'rgba(255,255,255,0.10)', borderColor: 'rgba(255,255,255,0.20)',
  },
  headerBtn: {
    width: 44, height: 44, backgroundColor: 'transparent',
    alignItems: 'center', justifyContent: 'center',
  },
  // The copy icon under a bubble. Pulled in 2px on the bubble's side so the
  // glyph optically lines up with the bubble edge rather than its padding.
  msgActions: { flexDirection: 'row', alignItems: 'center', marginTop: 2 },
  msgActionsLeft: { alignSelf: 'flex-start', marginLeft: -2 },
  msgActionsRight: { alignSelf: 'flex-end', marginRight: -2 },
  // The Stop glyph: a filled square, the convention every chat app shares
  stopSquare: { width: 12, height: 12, borderRadius: 3 },
  loadingStopBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    marginTop: Spacing.md,
    paddingHorizontal: 16, paddingVertical: 9,
    borderRadius: Radius.full, borderWidth: 1,
  },
  loadingStopText: { fontSize: FontSize.sm, fontWeight: FontWeight.semibold },
  screenTitle: {
    fontSize: FontSize.lg, fontWeight: FontWeight.bold,
  },
  // Program draft, laid out like onboarding's plan reveal.
  draftTitle: { fontSize: 26, lineHeight: 32, fontWeight: FontWeight.bold, letterSpacing: -0.3 },
  draftSub: { fontSize: FontSize.md, lineHeight: 21, marginTop: Spacing.xs },
  draftCoach: { flexDirection: 'row', gap: Spacing.md, borderRadius: Radius.xl, borderWidth: 1, padding: Spacing.lg, marginTop: Spacing.xl },
  draftCoachIcon: { width: 24, height: 24, borderRadius: Radius.sm, alignItems: 'center', justifyContent: 'center' },
  draftCoachText: { fontSize: FontSize.base, lineHeight: 21 },
  draftCoachSig: { fontSize: FontSize.xs, fontWeight: FontWeight.bold, letterSpacing: 0.6, marginTop: Spacing.sm },
  // Goal intake chat: Build it / Change something under Drona's proposal.
  confirmRow: {
    flexDirection: 'row', gap: 8,
    paddingHorizontal: Spacing.xl, paddingBottom: Spacing.sm,
  },
  confirmBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    height: 44, borderRadius: Radius.full,
  },
  confirmText: { fontSize: FontSize.md, fontWeight: FontWeight.semibold },

  // Chat
  chatMessages: {
    padding: Spacing.xl,
    paddingBottom: 20,
    gap: 12,
  },
  chatBubble: {
    maxWidth: '85%',
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.md,
    borderRadius: Radius.xl,
  },
  userBubble: {
    alignSelf: 'flex-end',
    borderBottomRightRadius: 4,
  },
  assistantBubble: {
    alignSelf: 'flex-start',
    borderBottomLeftRadius: 4,
    borderWidth: 1,
  },
  chatText: {
    fontSize: FontSize.base,
    lineHeight: 20,
  },
  // Drona's reply in the coach chat: plain text on the page, full width.
  assistantPlain: {
    alignSelf: 'stretch',
    paddingVertical: 2,
  },

  // Drona orb (ChatScreen). See the geometry constants above ChatScreen.
  aura: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 340,
  },
  hero: {
    alignItems: 'center',
    paddingTop: Spacing.xl,
    overflow: 'hidden',
  },
  heroOrbSlot: {
    width: HERO_ORB,
    height: HERO_ORB,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // The canvas is wider than the slot (glow room) and hangs centered on it.
  heroOrbCanvas: {
    position: 'absolute',
    left: (HERO_ORB - HERO_WEB) / 2,
    top: (HERO_ORB - HERO_WEB) / 2,
  },
  heroText: {
    // A floor, not a fixed height: the greeting wraps to two lines on a
    // narrower iPhone or with larger text, and a fixed 64 let the prompt cards
    // below cover its second line.
    minHeight: 64,
    alignSelf: 'stretch',
    marginTop: Spacing.sm,
  },
  heroTextInner: {
    alignItems: 'center',
  },
  heroEyebrow: {
    fontSize: 11,
    fontWeight: FontWeight.semibold,
    letterSpacing: 0.6,
    marginBottom: 6,
  },
  heroGreeting: {
    fontSize: 22,
    lineHeight: 27,
    fontWeight: FontWeight.semibold,
    letterSpacing: -0.4,
    textAlign: 'center',
  },
  heroStatus: {
    fontSize: 16,
    fontWeight: FontWeight.medium,
    marginTop: 10,
  },
  heroChips: {
    alignSelf: 'stretch',
    gap: 8,
    marginTop: Spacing.md,
    marginBottom: Spacing.sm,
  },
  heroChip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
    borderRadius: 14,
    borderWidth: 1,
  },
  heroChipText: {
    flex: 1,
    fontSize: FontSize.base,
  },
  // The orb's spot inside the input. Height matches the send button; width
  // animates open once the orb moves in.
  fieldOrbSlot: {
    height: 36,
  },
  dockOrb: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: DOCK_WEB,
    height: DOCK_WEB,
  },
  liftLabel: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: LIFT_CENTER_Y + LIFT_ORB / 2 + 4,
    height: 22,
    alignItems: 'center',
  },
  liftLabelText: {
    fontSize: FontSize.md,
    fontWeight: FontWeight.medium,
  },
  // Markdown rendering primitives
  mdList: {
    gap: 4,
  },
  mdBulletRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    paddingLeft: 2,
  },
  mdBulletDot: {
    fontSize: FontSize.base,
    lineHeight: 20,
    fontWeight: FontWeight.bold,
    width: 10,
  },
  mdNumber: {
    fontSize: FontSize.base,
    lineHeight: 20,
    fontWeight: FontWeight.semibold,
    minWidth: 16,
    fontVariant: ['tabular-nums'],
  },
  mdHeading: {
    fontSize: FontSize.lg,
    lineHeight: 22,
    fontWeight: FontWeight.bold,
    marginTop: 4,
  },
  citationList: {
    marginTop: Spacing.md,
    paddingTop: Spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255,255,255,0.08)',
    gap: 6,
  },
  citationHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginBottom: 2,
  },
  citationHeaderText: {
    fontSize: 10,
    fontWeight: FontWeight.semibold,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  citationPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: Radius.md,
  },
  citationN: {
    fontSize: 11,
    fontWeight: FontWeight.bold,
    fontVariant: ['tabular-nums'],
    minWidth: 22,
  },
  citationTitle: {
    fontSize: 12,
    lineHeight: 15,
    fontWeight: FontWeight.semibold,
  },
  citationMeta: {
    fontSize: 10,
    marginTop: 1,
  },
  // Free-tier cap banner (paywall v3)
  capBanner: {
    marginHorizontal: Spacing.xl,
    marginBottom: Spacing.sm,
    borderWidth: 1,
    borderRadius: Radius.lg,
    padding: Spacing.md,
    gap: Spacing.sm,
  },
  capMeterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  capPip: { width: 22, height: 5, borderRadius: 3 },
  capMeterText: { fontSize: FontSize.xs, marginLeft: 4 },
  capCta: {
    backgroundColor: Colors.primary,
    borderRadius: Radius.full,
    paddingVertical: Spacing.sm + 2,
    alignItems: 'center',
  },
  capCtaText: {
    color: Colors.primaryFg,
    fontSize: FontSize.md,
    fontWeight: FontWeight.bold,
  },

  chatInputWrap: {
    paddingHorizontal: Spacing.xl,
    paddingVertical: Spacing.md,
    borderTopWidth: 1,
  },
  chatInputBox: {
    borderWidth: 1,
    borderRadius: Radius.xl,
    paddingHorizontal: Spacing.md,
    paddingVertical: 6,
  },
  chatInputRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
  },
  // The paperclip, left of the words. Same height as the round button.
  attachBtn: { width: 28, height: 36, alignItems: 'center', justifyContent: 'center' },
  attachStrip: { flexGrow: 0, marginTop: 4, marginBottom: 2 },
  attachStripRow: { gap: 8, paddingTop: 6, paddingRight: 6 },
  attachChip: { height: 56, borderRadius: Radius.md, borderWidth: 1, overflow: 'visible', justifyContent: 'center' },
  attachThumb: { width: 56, height: 54, borderRadius: Radius.md },
  attachDoc: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, maxWidth: 180 },
  attachDocName: { fontSize: 12, flexShrink: 1 },
  attachRemove: { position: 'absolute', top: -6, right: -6, width: 18, height: 18, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  sentFiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 6, justifyContent: 'flex-end' },
  sentThumb: { width: 120, height: 120, borderRadius: Radius.md },
  sentDoc: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 8, borderRadius: Radius.md, borderWidth: 1, maxWidth: 200 },
  chatInput: {
    flex: 1,
    fontSize: FontSize.base,
    maxHeight: 100,
    // One line is as tall as the round button beside it, with the words in the
    // middle. Android centers them; iOS starts at the top, so padding does it.
    minHeight: 36,
    paddingVertical: Platform.OS === 'ios' ? 9 : 6,
    textAlignVertical: 'center',
    includeFontPadding: false,
  },
  sendBtn: {
    width: 36, height: 36, borderRadius: 18,
    alignItems: 'center', justifyContent: 'center',
  },

  // In-workout quick-question chips (above the input, workout mode only)
  suggestionScroll: {
    flexGrow: 0,
  },
  suggestionRow: {
    paddingHorizontal: Spacing.xl,
    paddingVertical: Spacing.sm,
    gap: 8,
    alignItems: 'center',
  },
  suggestionChip: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: Radius.full,
    borderWidth: 1,
  },
  suggestionChipText: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.semibold,
  },

  // In-workout edit card (edit_active_workout confirm step)
  editCard: {
    marginTop: 8,
    marginBottom: 4,
    padding: Spacing.lg,
    borderRadius: Radius.lg,
    borderWidth: 1,
    gap: 10,
    alignSelf: 'flex-start',
    maxWidth: '92%',
  },
  editCardHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  editCardTitle: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.bold,
    letterSpacing: 0.3,
    textTransform: 'uppercase',
  },
  editCardSummary: {
    fontSize: FontSize.sm,
    lineHeight: 20,
  },
  editOpList: { gap: 6 },
  editOpRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  editOpDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    marginTop: 7,
  },
  editOpText: {
    flex: 1,
    fontSize: FontSize.sm,
    lineHeight: 19,
  },
  editSkipList: { gap: 4 },
  editSkipText: {
    fontSize: FontSize.xs,
    lineHeight: 17,
  },
  editApplyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
    borderRadius: Radius.md,
    marginTop: 2,
  },
  editApplyText: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.bold,
    color: Colors.primaryFg,
  },

  // Forms
  formContent: {
    padding: Spacing.xl,
    paddingBottom: 40,
    gap: 20,
  },
  formField: {
    gap: 8,
  },
  formLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  formLabel: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.medium,
  },
  formInput: {
    height: 48,
    borderRadius: Radius.lg,
    paddingHorizontal: Spacing.lg,
    fontSize: FontSize.base,
    borderWidth: 1,
  },
  formRow: {
    flexDirection: 'row',
    gap: 12,
  },
  quickPicks: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 4,
  },
  quickPick: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: Radius.full,
    borderWidth: 1,
  },
  quickPickText: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.medium,
  },

  // Level buttons
  levelRow: {
    flexDirection: 'row',
    borderRadius: Radius.lg,
    overflow: 'hidden',
    borderWidth: 1,
  },
  levelBtn: {
    flex: 1,
    paddingVertical: 12,
    alignItems: 'center',
    borderRightWidth: 1,
  },
  levelBtnText: {
    fontSize: FontSize.base,
  },

  // Dropdown
  dropdownBtn: {
    height: 48,
    borderRadius: Radius.lg,
    paddingHorizontal: Spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
  },
  dropdownText: {
    fontSize: FontSize.base,
  },
  dropdownList: {
    position: 'absolute',
    top: 52,
    left: 0,
    right: 0,
    borderRadius: Radius.lg,
    borderWidth: 1,
    zIndex: 100,
    overflow: 'hidden',
  },
  dropdownItem: {
    paddingHorizontal: Spacing.lg,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  dropdownItemText: {
    fontSize: FontSize.base,
  },

  // Primary button
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 52,
    borderRadius: Radius.xl,
    backgroundColor: Colors.primary,
  },
  primaryBtnText: {
    fontSize: FontSize.base,
    fontWeight: FontWeight.bold,
    color: Colors.primaryFg,
  },

  // Secondary button
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 48,
    borderRadius: Radius.xl,
  },
  secondaryBtnText: {
    fontSize: FontSize.base,
    fontWeight: FontWeight.medium,
  },

  // Result cards
  resultCard: {
    borderRadius: Radius.xl,
    borderWidth: 1,
    padding: Spacing.lg,
  },
  resultCardTitle: {
    fontSize: FontSize.lg,
    fontWeight: FontWeight.bold,
    marginBottom: 2,
  },
  resultExRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderTopWidth: 1,
  },
  resultActions: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    paddingHorizontal: Spacing.xl,
    paddingVertical: Spacing.lg,
    paddingBottom: 40,
    borderTopWidth: 1,
  },

  // ── Phase 2.5: generated card extras (rationale callout, exercise notes,
  //              refine chat strip, loading + error states) ────────────────
  rationaleCallout: {
    marginTop: Spacing.xs,
    marginBottom: Spacing.sm,
    padding: Spacing.md,
    borderRadius: Radius.md,
    borderWidth: 1,
    gap: 6,
  },
  rationaleHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  rationaleHeaderText: {
    fontSize: 10,
    fontWeight: FontWeight.bold,
    letterSpacing: 0.6,
  },
  rationaleText: {
    fontSize: FontSize.sm,
    lineHeight: 18,
  },
  // ── Compact plan: one line per exercise, details on tap ──────────────────
  planTitle: { fontSize: FontSize.xl, fontWeight: FontWeight.bold, letterSpacing: -0.3 },
  planMeta: { fontSize: FontSize.sm, marginTop: 4 },
  whyBlock: { marginTop: Spacing.md },
  dayHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: Spacing.md },
  dayTitle: { flex: 1, fontSize: FontSize.md, fontWeight: FontWeight.bold },
  dayCount: { fontSize: FontSize.xs, fontWeight: FontWeight.medium },
  daySub: { fontSize: FontSize.sm, marginTop: 2 },
  exList: { marginTop: Spacing.md },
  exRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  exNoClip: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  exMain: { flex: 1, minWidth: 0 },
  exSwapBtn: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  exIndex: { fontSize: FontSize.sm, fontWeight: FontWeight.semibold, fontVariant: ['tabular-nums'] },
  exName: { fontSize: FontSize.base, fontWeight: FontWeight.semibold },
  exMeta: { fontSize: FontSize.sm, marginTop: 2, fontVariant: ['tabular-nums'] },
  planMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 2,
    marginBottom: Spacing.sm,
  },
  planMetaText: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.medium,
  },
  draftNote: {
    fontSize: FontSize.xs,
    textAlign: 'center',
  },
  refineWrap: {
    paddingHorizontal: Spacing.xl,
    paddingTop: Spacing.md,
    paddingBottom: 30,
    borderTopWidth: 1,
    gap: 10,
  },
  refineInputBox: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 6,
    borderWidth: 1,
    borderRadius: Radius.xl,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  refineInput: {
    flex: 1,
    fontSize: FontSize.sm,
    maxHeight: 80,
    paddingVertical: 6,
  },
  loadingWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: Spacing.xl,
    gap: Spacing.md,
  },
  loadingHeader: {
    fontSize: FontSize.base,
    fontWeight: FontWeight.semibold,
  },
  loadingIntent: {
    fontSize: FontSize.sm,
    textAlign: 'center',
    fontStyle: 'italic',
    maxWidth: 280,
    lineHeight: 18,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    padding: 10,
    borderRadius: Radius.md,
  },
  errorBannerText: {
    fontSize: FontSize.sm,
    flex: 1,
  },
});
