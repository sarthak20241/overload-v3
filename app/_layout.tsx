import { useEffect, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import { Stack } from 'expo-router';
import { ClerkProvider } from '@clerk/clerk-expo';
import * as WebBrowser from 'expo-web-browser';
import { StatusBar } from 'expo-status-bar';
import {
  useFonts,
  SpaceGrotesk_500Medium,
  SpaceGrotesk_700Bold,
} from '@expo-google-fonts/space-grotesk';
import { InterTight_600SemiBold } from '@expo-google-fonts/inter-tight';
import { Inter_400Regular, Inter_600SemiBold } from '@expo-google-fonts/inter';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useClerkUser } from '@/hooks/useClerkUser';
import { isSupabaseConfigured, useSupabaseClient } from '@/lib/supabase';
import { KeyboardInsetSync } from '@/hooks/keyboardCover';
import { WorkoutProvider } from '@/hooks/useWorkout';
import { SPLASH_NAVY } from '@/constants/theme';
import { ThemeProvider, useTheme } from '@/hooks/useTheme';
import { BasicInfoProvider } from '@/hooks/useBasicInfo';
import { PreferencesProvider } from '@/hooks/usePreferences';
import { tokenCache } from '@/lib/clerkToken';
import { hydrateGuestStore } from '@/lib/guestStore';
import { hydrateActiveWorkout } from '@/lib/activeWorkoutPersistence';
import { workoutCardStore } from '@/lib/workoutCardStore';
import { holdSplashForGate, SessionRefreshGate } from '@/components/SessionRefreshGate';
import { FirstOpenUpdateGate } from '@/components/FirstOpenUpdateGate';
import { ClerkSupabaseBridge } from '@/components/ClerkSupabaseBridge';
import { RevenueCatBridge } from '@/components/RevenueCatBridge';
import { SyncProvider } from '@/components/SyncProvider';
import { ToastProvider } from '@/components/ui/Toast';
import { AnalyticsBridge } from '@/components/AnalyticsBridge';
import { PushTaps } from '@/components/push/PushTaps';
import { WorkoutGlance } from '@/components/workout/WorkoutGlance';
import { FoodGlance } from '@/components/nutrition/FoodGlance';
import { posthog } from '@/lib/analytics';
import { ExerciseClipViewer } from '@/components/exercises/ExerciseClipViewer';
import { PortalProvider } from '@/components/ui/Portal';
import { SpotlightProvider } from '@/components/spotlight/SpotlightProvider';
import { CoachSheetHost } from '@/components/ai/CoachSheetHost';
import { PostHogProvider } from 'posthog-react-native';

// Required for OAuth flows to complete when the auth session returns.
// Must run at app boot, before any auth screen mounts.
WebBrowser.maybeCompleteAuthSession();

const publishableKey = process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY ?? '';

// SessionRefreshGate renders nothing until Clerk has loaded and any session
// swap is over (seconds, at most). Keep the native splash over that wait
// instead of a blank screen; the gate hides it when done.
if (publishableKey) holdSplashForGate();

/** What shows where no screen has drawn yet. Without it the bare window is
 *  white: a bright flash between the launch screen and a dark first screen. */
function useBackdrop(): string {
  const { C, mode } = useTheme();
  return mode === 'light' ? C.background : SPLASH_NAVY;
}

function Backdrop() {
  const backgroundColor = useBackdrop();
  return <View style={[StyleSheet.absoluteFill, { backgroundColor }]} pointerEvents="none" />;
}

// Swipe back from anywhere on the screen on iOS, not only the left edge (see
// the note on the screens that use it below).
const FULL_SWIPE = { fullScreenGestureEnabled: true } as const;

function AppInner() {
  const { C } = useTheme();
  const backdrop = useBackdrop();
  const { isLoaded, isSignedIn, user } = useClerkUser();
  const client = useSupabaseClient();
  const userId = isLoaded && isSignedIn ? user?.id : null;

  useEffect(() => {
    if (!userId || !isSupabaseConfigured) return;
    const recordOpen = async () => {
      try {
        const { error } = await client.rpc('record_granted_pro_app_open');
        if (error) console.warn('[granted Pro] could not record app open', error.code);
      } catch {
        // A later foreground retries when the app is back online.
      }
    };
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void recordOpen();
    });
    if (AppState.currentState === 'active') void recordOpen();
    return () => sub.remove();
  }, [client, userId]);

  return (
    <ToastProvider>
      <BasicInfoProvider>
        <PreferencesProvider>
        <WorkoutProvider>
          {/*
            SyncProvider owns the background flush loop for the offline workout
            queue; it sits below Clerk/Workout so screens and the OfflineBanner
            can read sync state.

            PortalProvider sits inside every context provider our overlays need
            (Theme, Workout, Toast, SafeArea, Clerk) but wraps the navigator, so
            portalled sheets render ON TOP of the tabs in the app's own window —
            flush to the bottom on Android, unlike a separate-window <Modal>.
          */}
          <SyncProvider>
            <PortalProvider>
              <SpotlightProvider>
                <AnalyticsBridge />
                {/* The live workout card on the lock screen. */}
                <WorkoutGlance />
                {/* The food buttons on the phone's widgets. */}
                <FoodGlance />
                {/* Counts taps on our notifications, behind the paywall too. */}
                <PushTaps />
                <StatusBar style={C.statusBar} />
                <Stack screenOptions={{ headerShown: false }}>
                  {/* Draws nothing while it decides where to go. */}
                  <Stack.Screen name="index" options={{ headerShown: false, contentStyle: { backgroundColor: backdrop } }} />
                  <Stack.Screen name="(app)" options={{ headerShown: false }} />
                  <Stack.Screen name="(auth)" options={{ headerShown: false }} />
                  <Stack.Screen name="onboarding" options={{ headerShown: false, animation: 'fade' }} />
                  <Stack.Screen name="upgrade" options={{ headerShown: false, animation: 'fade' }} />
                  {/* FULL_SWIPE: since iOS 26 an iPhone goes back on a right
                      swipe from anywhere on the screen, but react-native-screens
                      turns that off and keeps only the left-edge swipe unless a
                      screen asks for its own full-screen swipe. These pages ask.
                      Not the live workout (its exercise pager is a sideways
                      drag), onboarding or the paywall. */}
                  <Stack.Screen name="invite" options={{ headerShown: false, animation: 'fade', ...FULL_SWIPE }} />
                  <Stack.Screen name="refer" options={{ headerShown: false, animation: 'fade', ...FULL_SWIPE }} />
                  <Stack.Screen name="connect-ai" options={{ headerShown: false, animation: 'fade', ...FULL_SWIPE }} />
                  <Stack.Screen name="goal-plan" options={{ headerShown: false, ...FULL_SWIPE }} />
                  <Stack.Screen name="goal-plan-phase" options={{ headerShown: false, ...FULL_SWIPE }} />
                  <Stack.Screen name="goal-plan-pillar" options={{ headerShown: false, ...FULL_SWIPE }} />
                  <Stack.Screen name="health" options={{ headerShown: false, ...FULL_SWIPE }} />
                  <Stack.Screen name="food-photo" options={{ headerShown: false, ...FULL_SWIPE }} />
                  <Stack.Screen name="form-check" options={{ headerShown: false, ...FULL_SWIPE }} />
                  <Stack.Screen name="sso-callback" options={{ headerShown: false }} />
                  <Stack.Screen name="workout/[id]" options={{ headerShown: false, presentation: 'card', animation: 'slide_from_right' }} />
                  <Stack.Screen name="workout/edit/[id]" options={{ headerShown: false, presentation: 'card', animation: 'slide_from_right', ...FULL_SWIPE }} />
                </Stack>
                {/* Every coach sheet draws here, so one closed (or left) while
                    Drona works keeps going and says when it is ready. */}
                <CoachSheetHost />
                {/* The big form-clip view, opened from any screen or from a chat reply. */}
                <ExerciseClipViewer />
              </SpotlightProvider>
            </PortalProvider>
          </SyncProvider>
        </WorkoutProvider>
        </PreferencesProvider>
      </BasicInfoProvider>
    </ToastProvider>
  );
}

function AppContent() {
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => {
    // Hydrate local stores before rendering: the guest store (data routing) and
    // the active-workout snapshot with its rest clock (so a crashed/killed session
    // can be resumed on first paint).
    Promise.all([hydrateGuestStore(), hydrateActiveWorkout(), workoutCardStore.hydrate()]).finally(() => setHydrated(true));
  }, []);
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <KeyboardInsetSync />
        <ThemeProvider>
          <Backdrop />
          {hydrated ? <AppInner /> : null}
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

export default function RootLayout() {
  // Display face (Space Grotesk) for questions/headlines/big numbers; body/UI
  // stays on the system font. Non-blocking: screens render with the system
  // font for the instant before the load resolves, then re-render. Inter
  // Tight is the sign-up tour's headline face.
  // Tight is the sign-up tour's headline face. Inter (600 + 400) is the
  // onboarding's question and subtitle face.
  useFonts({ SpaceGrotesk_500Medium, SpaceGrotesk_700Bold, InterTight_600SemiBold, Inter_400Regular, Inter_600SemiBold });

  // A fresh store install first catches up to the newest update, before
  // Clerk or anything else starts (components/FirstOpenUpdateGate.tsx).
  const app = !publishableKey ? (
    <AppContent />
  ) : (
    <FirstOpenUpdateGate>
      <ClerkProvider publishableKey={publishableKey} tokenCache={tokenCache}>
        {/* Swaps a nearly expired session for a fresh one before anything
            that reacts to auth mounts (components/SessionRefreshGate.tsx). */}
        <SessionRefreshGate>
          <ClerkSupabaseBridge />
          <RevenueCatBridge />
          <AppContent />
        </SessionRefreshGate>
      </ClerkProvider>
    </FirstOpenUpdateGate>
  );
  // The gates render nothing while they wait. The splash covers that on a cold
  // start, but not after a reload into an update: the launch colour stays.
  const tree = <View style={{ flex: 1, backgroundColor: SPLASH_NAVY }}>{app}</View>;

  // No PostHog key configured (local dev, CI) -> no provider, no network, no
  // session replay. `track()` is already a no-op in that case, so screens need
  // no guards of their own.
  //
  // captureScreens is false because expo-router hides the NavigationContainer
  // PostHog's tracker needs; AnalyticsBridge reports screens instead.
  // captureTouches is false on purpose: raw tap autocapture on a set-logging
  // screen is mostly noise, and session replay already shows the taps.
  if (!posthog) return tree;

  return (
    <PostHogProvider
      client={posthog}
      autocapture={{ captureScreens: false, captureTouches: false }}
    >
      {tree}
    </PostHogProvider>
  );
}
