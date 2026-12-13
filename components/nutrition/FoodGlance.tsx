/**
 * Does what the food buttons on the iPhone widgets ask, and tells the widgets
 * what they can offer (the mic, the camera). Renders nothing.
 *
 * Lives at the root: iOS can start the closed app, in the background, for one tap.
 * The widget has already changed by itself (targets/widget/_shared/FoodIntents.swift).
 * Here the diary is written, and the true numbers go back.
 *
 * Something said logs once, also when the app is stopped half way: the tap's id is
 * the id of the send, and the server writes one id once.
 */
import { useCallback, useEffect, useRef } from 'react';
import { AppState, Platform } from 'react-native';
import * as Application from 'expo-application';
import { useMicAvailable } from '@/components/voice/MicButton';
import { useClerkUser } from '@/hooks/useClerkUser';
import { useCoachAccess } from '@/hooks/useCoachAccess';
import { getFlagVariant, track } from '@/lib/analytics';
import { addPending, markAddedByDrona, removePending } from '@/lib/autoLog';
import { diaryChanged, parseMeal, readDayTotals, undoEntries, ymd } from '@/lib/dietData';
import { failedNote, heardNothing, runPresses, voiceAnswer, withAdded, withWaiting, type FoodUndo } from '@/lib/foodGlance';
import { FOOD_PHOTO_FLAG, photoLoggingAllowed } from '@/lib/foodPhoto';
import { clipUri, foodButtons, glanceAvailable, updateWidgetQuick, updateWidgets, widgetFuel, type FoodPress, type MicFault, type WidgetClip } from '@/lib/glance';
import { readLogDayPhrase } from '@/lib/logDay';
import { isDropped } from '@/lib/netRetry';
import { setPendingParse } from '@/lib/pendingParse';
import { noteFoodLogged } from '@/lib/pushRegistration';
import { useSupabaseClient } from '@/lib/supabase';
import { deleteClip, transcribeClip } from '@/lib/voiceTranscribe';
import { mealAt, type WidgetNote } from '@/lib/widgetData';

/** iOS gives a closed app about 30 seconds. The server goes on without us. */
const VOICE_BUDGET_MS = 40_000;
/** Something said long ago is not what they ate now. */
const CLIP_MAX_AGE_MS = 10 * 60_000;
const SIGNED_OUT = 'signed out';

export function FoodGlance() {
  return glanceAvailable() ? <Bridge /> : null;
}

type Supa = NonNullable<ReturnType<typeof useSupabaseClient>>;

function Bridge() {
  const supabase = useSupabaseClient();
  const { user, isLoaded, isSignedIn } = useClerkUser();
  const userId = isSignedIn ? user?.id ?? null : null;
  const auth = useRef({ supabase, isLoaded, userId });
  auth.current = { supabase, isLoaded, userId };

  // ── What the widgets can offer. ────────────────────────────────────────────
  const mic = useMicAvailable();
  const { access } = useCoachAccess();
  const accessKnown = access.state !== 'unknown';
  useEffect(() => {
    if (!isLoaded) return;
    // A guest, or someone who signed out: the button opens the app.
    if (!userId) updateWidgets({ quick: null, note: null });
    else if (accessKnown) updateWidgetQuick({ mic });
  }, [isLoaded, userId, accessKnown, mic]);

  useEffect(() => {
    if (!userId) return;
    void getFlagVariant(FOOD_PHOTO_FLAG, 'off').then((r) => {
      if (!r.fromFlag || auth.current.userId !== userId) return; // Not read: what the widget has stays.
      updateWidgetQuick({
        camera: photoLoggingAllowed({ flag: r.variant, os: Platform.OS, version: Application.nativeApplicationVersion, dev: __DEV__ }),
      });
    });
  }, [userId]);

  // ── The taps. ──────────────────────────────────────────────────────────────
  const busy = useRef(false);
  const again = useRef(false);
  const run = useCallback(async () => {
    again.current = busy.current;
    if (busy.current || !auth.current.isLoaded) return;
    busy.current = true;
    let wrote = false;
    try {
      const { supabase: db, userId: who } = auth.current;
      // The person can sign out while a tap is on its way: then nothing of theirs is shown.
      const here = () => auth.current.userId === who;
      wrote = await runPresses<FoodPress>({
        pending: foodButtons.pending,
        ack: foodButtons.ack,
        dropped: (detail) => detail === SIGNED_OUT || isDropped(detail),
        handle: async (press) => {
          // Only for our numbers. The widget has already told the person.
          if (press.kind === 'fault') {
            let why: Partial<MicFault> = {};
            // Not readable: still counted, and never a message on the widget.
            try { why = JSON.parse(press.payload); } catch { /* as above */ }
            track('widget_food_used', { kind: 'voice', ok: false, result: 'mic_not_started', step: why.step, code: why.code, domain: why.domain, other_audio: why.otherAudio });
            return false;
          }
          if (db && who && here()) return handle(db, press, here);
          // The phone signs in again by itself after a lapse: an Undo waits for that.
          // A real sign-out drops it (lib/glance clearWidgets).
          // Something said does not wait, on purpose: held for later, it could go in
          // when they no longer expect it. They are told at once, and can say it again.
          if (press.kind !== 'voice') throw new Error(SIGNED_OUT);
          deleteClip(clipUri(press));
          say(press, heardNothing('signed_out', Date.now()));
          return false;
        },
        totals: async (waiting) => { if (db && who) await sendTotals(db, waiting, here); },
        failed: (press) => here() && say(press, failedNote('That did not go in', 'Tap to open your log', Date.now())),
      });
    } finally {
      busy.current = false;
    }
    if (wrote) diaryChanged(); // The screens behind read the day again.
    // A tap, a sign-in or the app coming back while this ran.
    if (again.current) void run();
  }, []);

  useEffect(() => foodButtons.onPress(() => void run()), [run]);
  useEffect(() => { if (isLoaded) void run(); }, [isLoaded, userId, run]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') void run(); });
    return () => sub.remove();
  }, [run]);

  return null;
}

/** The message in the widget; after the mic, also on the live card. */
function say(press: FoodPress, note: WidgetNote | null): void {
  const fuel = note && withAdded(widgetFuel(), note, ymd(new Date()));
  updateWidgets(fuel ? { note, fuel } : { note });
  if (note && press.kind === 'voice') foodButtons.said(note);
}

async function sendTotals(db: Supa, waiting: FoodPress[], here: () => boolean): Promise<void> {
  const now = new Date();
  const totals = await readDayTotals(db, now);
  const fuel = widgetFuel();
  if (!totals || !fuel || !here()) return;
  const r = Math.round;
  const eaten = { kcal: r(totals.kcal), protein: r(totals.protein_g), carb: r(totals.carb_g), fat: r(totals.fat_g) };
  updateWidgets({
    fuel: { ...fuel, day: ymd(now), eaten: withWaiting(eaten, waiting, ymd(now)) },
  });
}

/** True when the diary changed. */
async function handle(db: Supa, press: FoodPress, here: () => boolean): Promise<boolean> {
  const at = new Date(press.at * 1000);
  const payload = JSON.parse(press.payload) as unknown;
  switch (press.kind) {
    case 'undo': {
      const { error } = await undoEntries(db, (payload as FoodUndo).ids);
      track('widget_food_used', { kind: 'undo', ok: !error });
      if (error) throw new Error(error);
      return true;
    }
    case 'voice': return hear(db, press, payload as WidgetClip, at, here);
    // A button this app does not know (a newer widget): nothing is written.
    default: return false;
  }
}

async function hear(db: Supa, press: FoodPress, clip: WidgetClip, at: Date, here: () => boolean): Promise<boolean> {
  const uri = clipUri(press);
  if (Date.now() - at.getTime() > CLIP_MAX_AGE_MS) {
    // The mic is free again long ago (GlanceStore.voicePhase), and may be on for something new.
    deleteClip(uri);
    return false;
  }
  const started = Date.now();
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), VOICE_BUDGET_MS);
  const done = (result: string, note: WidgetNote) => {
    track('widget_food_used', { kind: 'voice', ok: note.kind === 'added', result, duration_ms: Date.now() - started });
    if (here()) say(press, note);
    else foodButtons.said(heardNothing('signed_out', Date.now())); // Only frees the mic.
  };
  try {
    const heard = await transcribeClip(uri, 'food', stop.signal, clip.voicedMs);
    if (!here()) {
      done('signed_out', heardNothing('signed_out', Date.now()));
      return false;
    }
    if (!heard.ok) {
      done(heard.kind, heardNothing(heard.kind, Date.now()));
      return false;
    }
    // "for tomorrow" names the day, the same as in the food box.
    const named = readLogDayPhrase(heard.text, at);
    const day = named?.date ?? at;
    const text = named?.rest || heard.text;
    const meal = mealAt(at);
    const sent = { client_id: press.id, text, sent_at: Date.now(), log_date: ymd(day) };
    await addPending(sent);
    const res = await parseMeal(db, {
      text, mealHint: meal, autoLog: { clientId: press.id, logDate: sent.log_date }, speed: 'fast', tier: 'quick', signal: stop.signal,
    });
    // Any real answer settles the send; after a lost one, Nutrition looks in the diary.
    if (res.kind !== 'error' && res.kind !== 'sent') await removePending(press.id);
    const { note, keepWords } = voiceAnswer(res, day, new Date());
    if (keepWords && here()) setPendingParse({ text, meal, day });
    const logged = res.kind === 'parsed' ? res.logged : null;
    if (logged && res.kind === 'parsed') {
      markAddedByDrona(logged);
      noteFoodLogged();
      track('meal_logged', {
        method: 'auto', source: 'widget', item_count: res.meal.items.length, meal_type: res.meal.meal_type ?? null,
        kcal: Math.round(res.meal.items.reduce((t, it) => t + (it.kcal ?? 0), 0)), duration_ms: Date.now() - started,
      });
    }
    done(res.kind, note);
    return !!logged;
  } finally {
    clearTimeout(timer);
    deleteClip(uri);
  }
}
