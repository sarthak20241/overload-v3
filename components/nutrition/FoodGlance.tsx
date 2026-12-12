/**
 * Does what the food buttons on the iPhone widgets ask, and tells the widgets
 * what they can offer (the mic, the camera, today's usual foods). Renders nothing.
 *
 * Lives at the root: iOS can start the closed app, in the background, for one tap.
 * The widget has already changed by itself (targets/widget/_shared/FoodIntents.swift).
 * Here the diary is written, and the true numbers go back.
 *
 * A tap logs once, also when the app is stopped half way: its id is the id of the
 * diary row (a usual food) or of the send (something said), and the second write of
 * the same id does nothing (lib/foodGlance runPresses).
 */
import { useCallback, useEffect, useRef } from 'react';
import { AppState, Platform } from 'react-native';
import * as Application from 'expo-application';
import { useMicAvailable } from '@/components/voice/MicButton';
import { useClerkUser } from '@/hooks/useClerkUser';
import { useCoachAccess } from '@/hooks/useCoachAccess';
import { getFlagVariant, track } from '@/lib/analytics';
import { withBackgroundTime } from '@/lib/backgroundTime';
import { addPending, markAddedByDrona, removePending } from '@/lib/autoLog';
import { diaryChanged, parseMeal, readDayTotals, undoEntries, ymd } from '@/lib/dietData';
import { failedNote, heardNothing, runPresses, voiceAnswer, withWaiting, type FoodUndo } from '@/lib/foodGlance';
import { fetchHistory, relogLines } from '@/lib/foodPatternsData';
import { FOOD_PHOTO_FLAG, photoLoggingAllowed } from '@/lib/foodPhoto';
import { foodButtons, glanceAvailable, updateWidgetQuick, updateWidgets, widgetFuel, type FoodPress } from '@/lib/glance';
import { readLogDayPhrase } from '@/lib/logDay';
import { isDropped } from '@/lib/netRetry';
import { setPendingParse } from '@/lib/pendingParse';
import { noteFoodLogged } from '@/lib/pushRegistration';
import { useSupabaseClient } from '@/lib/supabase';
import { deleteClip, transcribeClip } from '@/lib/voiceTranscribe';
import { buildWidgetFoods, mealAt, type WidgetFood, type WidgetNote } from '@/lib/widgetData';

/** iOS gives a closed app about 30 seconds. The server goes on without us. */
const VOICE_BUDGET_MS = 40_000;
/** Something said long ago is not what they ate now. */
const CLIP_MAX_AGE_MS = 10 * 60_000;
const FOODS_FRESH_MS = 30 * 60_000;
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

  // Read again when they are old, or when food was logged in the app since.
  const foodsAt = useRef({ at: 0, eaten: '' });
  const sendFoods = useCallback(async () => {
    const { supabase: db, userId: who } = auth.current;
    if (!db || !who || !(await foodButtons.inUse())) return;
    foodsAt.current = { at: Date.now(), eaten: JSON.stringify(widgetFuel()?.eaten) };
    const now = new Date();
    const history = await fetchHistory(db, ymd(now));
    if (history && auth.current.userId === who) updateWidgetQuick({ foods: buildWidgetFoods(history, now) });
  }, []);

  // ── The taps. ──────────────────────────────────────────────────────────────
  const busy = useRef(false);
  const run = useCallback(async () => {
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
          if (db && who) return handle(db, press, here);
          // The phone signs in again by itself after a lapse: a tap waits for that.
          // A real sign-out drops it (lib/glance clearWidgets).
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
    if (wrote) {
      diaryChanged(); // The screens behind read the day again.
      await sendFoods().catch(() => {});
    }
  }, [sendFoods]);

  useEffect(() => foodButtons.onPress(() => void run()), [run]);
  useEffect(() => { if (isLoaded) void run(); }, [isLoaded, userId, run]);
  useEffect(() => {
    if (!userId) return;
    void sendFoods().catch(() => {});
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'inactive') return;
      if (s === 'active') void run();
      const { at, eaten } = foodsAt.current;
      if (Date.now() - at > FOODS_FRESH_MS || eaten !== JSON.stringify(widgetFuel()?.eaten)) {
        void withBackgroundTime(sendFoods).catch(() => {});
      }
    });
    return () => sub.remove();
  }, [userId, run, sendFoods]);

  return null;
}

/** The message in the widget; after the mic, also on the live card. */
function say(press: FoodPress, note: WidgetNote | null): void {
  updateWidgets({ note });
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

interface Clip { path: string; voicedMs: number }
const clipUri = (press: FoodPress) => `file://${(JSON.parse(press.payload) as Clip).path}`;

/** True when the diary changed. */
async function handle(db: Supa, press: FoodPress, here: () => boolean): Promise<boolean> {
  const at = new Date(press.at * 1000);
  const payload = JSON.parse(press.payload) as unknown;
  switch (press.kind) {
    case 'add': {
      const line = JSON.parse((payload as WidgetFood).line) as Parameters<typeof relogLines>[1][number];
      const { error } = await relogLines(db, [line], line.meal_type, at, 'pattern', press.id);
      track('widget_food_used', { kind: 'usual', ok: !error, meal_type: line.meal_type });
      if (error) throw new Error(error);
      return true;
    }
    case 'undo': {
      const { error } = await undoEntries(db, (payload as FoodUndo).ids);
      track('widget_food_used', { kind: 'undo', ok: !error });
      if (error) throw new Error(error);
      return true;
    }
    case 'voice': return hear(db, press, payload as Clip, at, here);
  }
}

async function hear(db: Supa, press: FoodPress, clip: Clip, at: Date, here: () => boolean): Promise<boolean> {
  const uri = clipUri(press);
  if (Date.now() - at.getTime() > CLIP_MAX_AGE_MS) {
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
  }
}
