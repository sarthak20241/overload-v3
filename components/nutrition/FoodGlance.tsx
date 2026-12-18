/**
 * Does what the food buttons on the widgets ask, and tells the widgets what they can
 * offer (the mic, the camera). Renders nothing.
 *
 * Lives at the root: iOS can start the closed app, in the background, for one tap. (Android
 * starts it with no screens: then lib/foodPresses runs alone.) The widget has already changed
 * by itself (targets/widget/_shared/FoodIntents.swift, modules/glance FoodBox.kt). Here the
 * diary is written, and the true numbers go back.
 */
import { useCallback, useEffect, useRef } from 'react';
import { AppState, Platform } from 'react-native';
import * as Application from 'expo-application';
import { useMicAvailable } from '@/components/voice/MicButton';
import { useClerkUser } from '@/hooks/useClerkUser';
import { useCoachAccess } from '@/hooks/useCoachAccess';
import { getFlagVariant } from '@/lib/analytics';
import { FOOD_PHOTO_FLAG, photoLoggingAllowed } from '@/lib/foodPhoto';
import { doFoodPresses } from '@/lib/foodPresses';
import { foodButtons, glanceAvailable, updateWidgetQuick, updateWidgets } from '@/lib/glance';
import { hostGlance } from '@/lib/glanceHosts';
import { useSupabaseClient } from '@/lib/supabase';

export function FoodGlance() {
  return glanceAvailable() ? <Bridge /> : null;
}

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
  const running = useRef<Promise<void> | null>(null);
  const again = useRef(false);
  const run = useCallback((): Promise<void> => {
    if (!auth.current.isLoaded) return Promise.resolve();
    again.current = !!running.current; // A tap, a sign-in or the app coming back while this ran.
    running.current ??= (async () => {
      do {
        again.current = false;
        const { supabase: db, userId: who } = auth.current;
        // The person can sign out while a tap is on its way: then nothing of theirs is shown.
        await doFoodPresses({ db: who ? db : null, here: () => auth.current.userId === who });
      } while (again.current);
    })().finally(() => { running.current = null; });
    return running.current;
  }, []);

  useEffect(() => foodButtons.onPress(() => void run()), [run]);
  useEffect(() => hostGlance('food', run), [run]);
  useEffect(() => { if (isLoaded) void run(); }, [isLoaded, userId, run]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') void run(); });
    return () => sub.remove();
  }, [run]);

  return null;
}
