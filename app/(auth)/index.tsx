import { useEffect, useRef, useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  KeyboardAvoidingView, Platform, ScrollView, Dimensions,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { HeroWash } from '@/components/ui/HeroWash';
import { Ionicons } from '@expo/vector-icons';
import { Icon } from '@/components/ui/Icon';
import Animated, { FadeInDown, FadeInUp } from 'react-native-reanimated';
import { Colors, Radius, FontSize, FontWeight, Spacing } from '@/constants/theme';
import { PostHogMaskView } from 'posthog-react-native';
import { track } from '@/lib/analytics';
import { useTheme } from '@/hooks/useTheme';
import { useClerkUser } from '@/hooks/useClerkUser';
import * as WebBrowser from 'expo-web-browser';
import { setGuestMode, getGuestMode } from '@/lib/guestMode';
import { getGuestWorkouts, getGuestRoutines } from '@/lib/guestStore';
import { claimAuthEvent, clearSSOMethod, noteSSOMethod } from '@/lib/authEventOnce';
import { classifySSO, isNewSSOAccount, shouldReloadSSO, ssoDetail, ssoErrorCopy, SIGN_IN_INCOMPLETE_COPY, type SSOOutcome } from '@/lib/ssoOutcome';
import { authFailProps, authModeSwitch, initialAuthMode, localCheck, pendingEmailSignUp } from '@/lib/authResume';
import { OrbLoader } from '@/components/ui/OrbLoader';
import { tr } from '@/lib/i18n';

function useWarmUpBrowser() {
  useEffect(() => {
    void WebBrowser.warmUpAsync();
    return () => { void WebBrowser.coolDownAsync(); };
  }, []);
}

const hasClerkKey = !!process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY;
const { width: SCREEN_WIDTH } = Dimensions.get('window');

type Mode = 'login' | 'register' | 'forgot' | 'verify' | 'reset' | 'mfa';
type SecondFactorStrategy = 'totp' | 'phone_code' | 'backup_code';

function GoogleIcon() {
  return (
    <View style={googleStyles.wrap}>
      <View style={googleStyles.row}>
        <View style={[googleStyles.half, { backgroundColor: '#4285F4' }]} />
        <View style={[googleStyles.half, { backgroundColor: '#34A853' }]} />
      </View>
      <View style={googleStyles.row}>
        <View style={[googleStyles.half, { backgroundColor: '#FBBC05' }]} />
        <View style={[googleStyles.half, { backgroundColor: '#EA4335' }]} />
      </View>
      <View style={googleStyles.center}>
        <Text style={googleStyles.letter}>G</Text>
      </View>
    </View>
  );
}

const googleStyles = StyleSheet.create({
  wrap: { width: 18, height: 18, borderRadius: 9, overflow: 'hidden', position: 'relative' },
  row: { flexDirection: 'row', height: 9 },
  half: { flex: 1 },
  center: {
    position: 'absolute', top: 2, left: 2, right: 2, bottom: 2,
    backgroundColor: '#fff', borderRadius: 7,
    alignItems: 'center', justifyContent: 'center',
  },
  letter: { fontSize: 9, fontWeight: '700', color: '#4285F4', marginTop: -1 },
});

function useClerkAuth() {
  if (!hasClerkKey) {
    return { signIn: null, signUp: null, startSSOFlow: null, setSignInActive: null, setSignUpActive: null, signInLoaded: false, signUpLoaded: false };
  }
  const { useSignIn, useSignUp, useSSO } = require('@clerk/clerk-expo');
  const si = useSignIn();
  const su = useSignUp();
  const sso = useSSO();
  return {
    signIn: si.signIn, setSignInActive: si.setActive, signInLoaded: si.isLoaded,
    signUp: su.signUp, setSignUpActive: su.setActive, signUpLoaded: su.isLoaded,
    startSSOFlow: sso.startSSOFlow,
  };
}

export default function AuthScreen() {
  useWarmUpBrowser();
  const router = useRouter();
  const { C } = useTheme();
  const { signIn, setSignInActive, signInLoaded, signUp, setSignUpActive, signUpLoaded, startSSOFlow } = useClerkAuth();
  const { isSignedIn, isLoaded: clerkLoaded } = useClerkUser();

  // Onboarding hands a new person over with ?mode=register. Opening on Log in
  // sent them to the wrong tab (lib/authResume.ts initialAuthMode).
  const params = useLocalSearchParams<{ mode?: string }>();
  const [mode, setMode] = useState<Mode>(() => initialAuthMode(params.mode));
  const openedTracked = useRef(false);
  useEffect(() => {
    if (openedTracked.current) return;
    openedTracked.current = true;
    track('auth_screen_opened', { mode: initialAuthMode(params.mode), from: params.mode ? 'onboarding' : 'other' });
  }, [params.mode]);
  // Only someone already in guest mode is offered the way back into it.
  const [wasGuest, setWasGuest] = useState(false);
  useEffect(() => {
    let alive = true;
    getGuestMode().then((g) => { if (alive) setWasGuest(g); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  // Which second factor we're prompting for once a login hits needs_second_factor,
  // plus a masked identifier (e.g. "+1 ••• ••• 1234") to show for phone_code.
  const [secondFactorStrategy, setSecondFactorStrategy] = useState<SecondFactorStrategy>('totp');
  const [mfaPhoneHint, setMfaPhoneHint] = useState('');
  // Which phone factor to text — required by Clerk when an account has more
  // than one verified phone number registered as a second factor.
  const [mfaPhoneId, setMfaPhoneId] = useState<string | undefined>(undefined);
  const [showPass, setShowPass] = useState(false);
  // Non-error "use this method instead" nudge, set when we detect (on email
  // blur) that the typed email is registered with an OAuth provider / email
  // code rather than a password. Kept separate from `error` so it reads as a
  // helpful hint, not a failure.
  const [methodHint, setMethodHint] = useState('');
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [appleLoading, setAppleLoading] = useState(false);
  const [error, setError] = useState('');

  // Single derived flag that any auth handler should respect. Each per-button
  // state (loading, googleLoading, appleLoading) still controls its own
  // spinner so the right button shows feedback, but `authBusy` is the
  // disabled-state for every auth entry point. Without this, a user can
  // tap Apple, see the in-app browser open, tap back to the auth screen,
  // and then tap Google — racing the shared `error` state and creating
  // two overlapping Clerk sign-in attempts.
  const authBusy = loading || googleLoading || appleLoading;

  // Android can restart the app while the user is away reading the sign-up
  // code email. This screen's state lives only in memory, so it came back
  // empty in 'login' mode and the code step was lost (seen 2026-11-27). Clerk
  // keeps the unfinished sign-up on its client, so ask it once, when it has
  // loaded, and reopen the code step. "Cancel" there still goes back to the
  // sign-up form.
  const resumeChecked = useRef(false);
  useEffect(() => {
    if (resumeChecked.current || !signUpLoaded) return;
    resumeChecked.current = true;
    const pending = pendingEmailSignUp(signUp);
    if (!pending) return;
    setEmail(pending.email);
    if (pending.firstName) setName(pending.firstName);
    setCode('');
    setMode('verify');
    track('signup_resumed', { method: 'email' });
  }, [signUpLoaded, signUp]);

  // Once Clerk reports a signed-in user, route them into the app.
  // Covers OAuth (where setActive may resolve before createdSessionId is
  // returned synchronously) and any case where someone lands here with a
  // live session.
  useEffect(() => {
    if (clerkLoaded && isSignedIn) {
      // A real session takes precedence over any lingering guest flag. If it
      // WAS set, this is a guest becoming an account: the conversion metric,
      // with the local data volume that was at stake.
      void getGuestMode().then((wasGuest) => {
        if (wasGuest) {
          track('guest_converted', {
            guest_workout_count: getGuestWorkouts().length,
            guest_routine_count: getGuestRoutines().length,
          });
        }
        return setGuestMode(false);
      });
      router.replace('/(app)');
    }
  }, [clerkLoaded, isSignedIn, router]);

  // Misconfigured build: EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY is missing, so no
  // ClerkProvider was mounted at the root. Render an explicit error screen
  // with no auth form, no SSO buttons, and no "Continue as guest" fallthrough
  // — the entire screen is informational. We hit this on a TestFlight build
  // where EAS env vars weren't configured: the form rendered, every Clerk
  // call was skipped, and `router.replace('/(app)')` ran anyway, letting
  // any email+password into the app as a fake guest. Failing loudly here
  // means future misconfigurations surface as a visible error, not a silent
  // bypass. Placed AFTER every hook so React's rules-of-hooks ordering is
  // preserved across renders (hasClerkKey is a build-time constant so the
  // branch taken never changes between mounts).
  if (!hasClerkKey) {
    return (
      <SafeAreaView style={[styles.safeArea, { backgroundColor: C.background }]}>
        <HeroWash fade />
        <View style={styles.misconfigContainer}>
          <Text style={[styles.logoText, { color: C.foreground }]}>
            {tr('OVER')}<Text style={{ color: C.accentText }}>{tr('LOAD')}</Text>
          </Text>
          <View style={[styles.misconfigCard, { backgroundColor: C.elevated, borderColor: 'rgba(212,87,78,0.30)' }]}>
            <Icon name="alert-triangle" size={32} color={Colors.danger} />
            <Text style={[styles.misconfigTitle, { color: C.foreground }]}>
              {tr('Build misconfigured')}
            </Text>
            <Text style={[styles.misconfigBody, { color: C.textMuted }]}>
              {tr('This build is missing required authentication keys. Please contact')}{' '}
              <Text style={{ color: C.accentText, fontWeight: FontWeight.semibold }}>
                {tr('support@tryoverload.app')}
              </Text>
              .
            </Text>
          </View>
        </View>
      </SafeAreaView>
    );
  }

  // Password and OAuth sign-ins both land here when Clerk asks for a second
  // factor. Pick one we can prompt for (TOTP needs no prep, phone_code needs
  // an SMS dispatched first, backup_code is the fallback) and hand off to the
  // 'mfa' step. False when the account has no factor this screen supports.
  const startSecondFactor = async (attempt: any): Promise<boolean> => {
    const factors: any[] = attempt?.supportedSecondFactors ?? [];
    const chosen =
      factors.find((f) => f.strategy === 'totp') ??
      factors.find((f) => f.strategy === 'phone_code') ??
      factors.find((f) => f.strategy === 'backup_code');
    if (!chosen) return false;
    if (chosen.strategy === 'phone_code') {
      await signIn!.prepareSecondFactor({ strategy: 'phone_code', phoneNumberId: chosen.phoneNumberId });
    }
    setSecondFactorStrategy(chosen.strategy);
    setMfaPhoneHint(chosen.safeIdentifier ?? '');
    setMfaPhoneId(chosen.phoneNumberId);
    setCode('');
    setMode('mfa');
    return true;
  };

  const handleSubmit = async () => {
    // Belt-and-suspenders against the bypass we hit on TestFlight: a build
    // shipped without EAS env vars had hasClerkKey === false, every mode
    // branch below skipped its Clerk block, and the unconditional
    // `router.replace('/(app)')` calls handed any email+password through
    // into the app with no real session. The screen now renders an error
    // placeholder above this function (so this is unreachable from the UI),
    // but we refuse here too so a hot-reload or upstream regression can't
    // re-open the hole.
    if (!hasClerkKey) {
      setError(tr('This build is misconfigured. Please contact support@tryoverload.app'));
      return;
    }
    if (!signInLoaded || !signUpLoaded) return;
    if (authBusy) return;
    setError('');
    setMethodHint('');
    setLoading(true);

    try {
      if (mode === 'login') {
        // Checked here so an empty form never reaches Clerk as form_param_nil.
        if (!email.trim()) throw localCheck(tr('Enter your email'));
        if (!password) throw localCheck(tr('Enter your password'));
        const result = await signIn!.create({ identifier: email, password });
        if (result.status !== 'complete' || !result.createdSessionId) {
          // create() didn't throw but the attempt isn't finished. The status
          // tells us why, so surface something the user can act on instead of
          // a dead-end "try again".
          if (result.status === 'needs_second_factor') {
            // Password checked out; the account has 2FA.
            if (!(await startSecondFactor(result))) {
              throw new Error(
                tr('This account requires two-factor authentication, but no supported method is available. Please sign in with Google.')
              );
            }
            return;
          }
          if (result.status === 'needs_first_factor') {
            // Password wasn't a valid first factor — almost always because the
            // account was created with "Continue with Google"/Apple and has no
            // password set. We only learn the real methods here (after a genuine
            // sign-in attempt), so surface the nudge now rather than probing the
            // account's existence up front. Shown as an info hint, not a hard
            // error, since there's a clear next step.
            const factors: any[] = result.supportedFirstFactors ?? [];
            if (factors.some((f) => f.strategy === 'oauth_google')) {
              setMethodHint(tr('This email is registered with Google. Tap "Continue with Google" above.'));
            } else if (factors.some((f) => f.strategy === 'oauth_apple')) {
              setMethodHint(tr('This email is registered with Apple. Tap "Continue with Apple" above.'));
            } else {
              setMethodHint(tr('This account signs in with an email code. Use "Forgot password?" below.'));
            }
            return;
          }
          track('auth_failed', { method: 'password', reason: 'incomplete', detail: `signIn=${result.status}` });
          setError(SIGN_IN_INCOMPLETE_COPY);
          return;
        }
        await setSignInActive!({ session: result.createdSessionId });
        track('signed_in', { method: 'password' });
        router.replace('/(app)');
      } else if (mode === 'register') {
        if (!name.trim()) throw localCheck(tr('Please enter your name'));
        // Matches Clerk's instance-side minimum (Configure → User & authentication
        // → Password → Minimum password length = 8). Keeping these in sync means
        // the app rejects too-short passwords locally instead of round-tripping
        // to Clerk only to surface the same error.
        if (password.length < 8) throw localCheck(tr('Password must be at least 8 characters'));
        const parts = name.trim().split(/\s+/);
        const firstName = parts[0];
        const lastName = parts.length > 1 ? parts.slice(1).join(' ') : undefined;
        track('signup_started', { method: 'email' });
        const result = await signUp!.create({ emailAddress: email, password, firstName, lastName });
        if (result.status === 'complete' && result.createdSessionId) {
          await setSignUpActive!({ session: result.createdSessionId });
          track('signed_up', { method: 'email', email_verification: false });
          router.replace('/(app)');
        } else {
          // Email verification required — send code and switch to verify mode.
          await signUp!.prepareEmailAddressVerification({ strategy: 'email_code' });
          setCode('');
          setMode('verify');
        }
      } else if (mode === 'verify') {
        if (!code.trim()) throw localCheck(tr('Enter the 6-digit code from your email'));
        const result = await signUp!.attemptEmailAddressVerification({ code: code.trim() });
        if (result.status !== 'complete' || !result.createdSessionId) {
          throw new Error(tr('Verification failed. Please check the code and try again.'));
        }
        await setSignUpActive!({ session: result.createdSessionId });
        track('signed_up', { method: 'email', email_verification: true });
        router.replace('/(app)');
      } else if (mode === 'forgot') {
        // Step 1 of Clerk's reset_password_email_code flow: create the
        // sign-in attempt, which emails the user a 6-digit code. Move to the
        // 'reset' step where they enter that code + a new password — the old
        // flow stopped here and bounced to login, so the reset never finished.
        if (!email.trim()) throw localCheck(tr('Enter your email'));
        await signIn!.create({ strategy: 'reset_password_email_code', identifier: email });
        setCode('');
        setPassword('');
        setMode('reset');
      } else if (mode === 'reset') {
        // Step 2: verify the code AND set the new password in one call.
        // attemptFirstFactor returns status 'complete' with a session on
        // success, which logs the user straight in.
        if (!code.trim()) throw localCheck(tr('Enter the 6-digit code from your email'));
        if (password.length < 8) throw localCheck(tr('New password must be at least 8 characters'));
        const result = await signIn!.attemptFirstFactor({
          strategy: 'reset_password_email_code',
          code: code.trim(),
          password,
        });
        if (result.status !== 'complete' || !result.createdSessionId) {
          throw new Error(tr('Reset failed. Check the code and try again.'));
        }
        await setSignInActive!({ session: result.createdSessionId });
        router.replace('/(app)');
      } else if (mode === 'mfa') {
        // Second step of a 2FA login. attemptSecondFactor verifies the code
        // for whichever strategy we entered with (TOTP / SMS / backup code)
        // and returns a complete session on success.
        if (!code.trim()) {
          throw new Error(
            secondFactorStrategy === 'backup_code'
              ? tr('Enter one of your backup codes')
              : tr('Enter your 6-digit authentication code')
          );
        }
        const result = await signIn!.attemptSecondFactor({
          strategy: secondFactorStrategy,
          code: code.trim(),
        });
        if (result.status !== 'complete' || !result.createdSessionId) {
          throw new Error(tr('Verification failed. Please check the code and try again.'));
        }
        await setSignInActive!({ session: result.createdSessionId });
        router.replace('/(app)');
      }
    } catch (err: any) {
      const props = authFailProps(mode, err);
      // Wrong tab (an email with no account on Log in, or one that already
      // has an account on Register): move them over with the email kept.
      const moveTo = authModeSwitch(mode, props.reason);
      track('auth_failed', moveTo ? { ...props, moved_to: moveTo.mode } : props);
      if (moveTo) {
        setMode(moveTo.mode);
        setMethodHint(moveTo.hint);
        return;
      }
      setError(err?.errors?.[0]?.longMessage || err?.message || tr('Something went wrong'));
    } finally {
      setLoading(false);
    }
  };

  const handleResendCode = async () => {
    if (!hasClerkKey || !signUp) return;
    setError('');
    try {
      await signUp.prepareEmailAddressVerification({ strategy: 'email_code' });
      setError('');
    } catch (err: any) {
      setError(err.errors?.[0]?.longMessage || err.message || tr('Could not resend code'));
    }
  };

  // Re-send the password-reset code (used from the 'reset' step). Re-creates
  // the sign-in attempt, which dispatches a fresh email_code.
  const handleResendResetCode = async () => {
    if (!hasClerkKey || !signIn) return;
    setError('');
    try {
      await signIn.create({ strategy: 'reset_password_email_code', identifier: email });
    } catch (err: any) {
      setError(err.errors?.[0]?.longMessage || err.message || tr('Could not resend code'));
    }
  };

  // Re-send the SMS second-factor code (only meaningful for phone_code; TOTP
  // and backup codes have nothing to dispatch).
  const handleResendMfaCode = async () => {
    if (!hasClerkKey || !signIn || secondFactorStrategy !== 'phone_code') return;
    setError('');
    try {
      await signIn.prepareSecondFactor({ strategy: 'phone_code', phoneNumberId: mfaPhoneId });
    } catch (err: any) {
      setError(err.errors?.[0]?.longMessage || err.message || tr('Could not resend code'));
    }
  };

  // Google and Apple both use Clerk's web-based OAuth, so no native module or
  // entitlement is required. The user signs in via the in-app browser, which
  // redirects back to `overload://sso-callback`, and Clerk creates the
  // session. Each provider must be enabled in the Clerk Dashboard (Configure →
  // SSO Connections), and Apple also needs its Services ID in the Apple
  // Developer Portal.
  //
  // The redirect is the exact native-scheme callback on Clerk's mobile SSO
  // allowlist. makeRedirectUri in a dev client can produce an exp://host:port
  // URL that is NOT allowlisted, which makes Clerk return no external
  // verification URL ("Missing external verification redirect URL for SSO
  // flow"). That case throws; it never reaches the no-session branch below.
  // This app only ships as a dev client / standalone build (native health
  // modules rule out Expo Go), so the custom scheme is always valid.
  //
  // startSSOFlow resolves with no session in several states (lib/ssoOutcome.ts
  // names them). The user sees a coach line; the Clerk detail goes to
  // analytics and the console.
  const runSSO = async (strategy: 'oauth_google' | 'oauth_apple', provider: 'Google' | 'Apple') => {
    const method = provider === 'Google' ? 'google' : 'apple';
    // startSSOFlow returns at once with no session, and never opens the
    // browser, while Clerk's sign-in and sign-up resources are still loading.
    if (!signInLoaded || !signUpLoaded) {
      track('auth_failed', { method, reason: 'not_ready' });
      setError(ssoErrorCopy({ kind: 'not_ready' }, provider)!);
      return;
    }
    const setBusy = provider === 'Google' ? setGoogleLoading : setAppleLoading;
    setBusy(true);
    setError('');
    setMethodHint('');
    try {
      // sso-callback may report this sign-in first (Android); it needs the provider.
      noteSSOMethod(method);
      const result = await startSSOFlow({ strategy, redirectUrl: 'overload://sso-callback' });
      let outcome: SSOOutcome = classifySSO(result);
      let state = result;
      let reloaded = false;
      if (shouldReloadSSO(outcome) && result.signIn) {
        // The browser came back but Clerk's answer had no session and no
        // reason. Read the attempt once more before calling it a failure.
        await new Promise((r) => setTimeout(r, 1000));
        const signInNow = await result.signIn.reload();
        state = { ...result, createdSessionId: null, signIn: signInNow };
        outcome = classifySSO(state);
        reloaded = true;
      }

      if (outcome.kind === 'session') {
        await result.setActive!({ session: outcome.sessionId });
        // runSSO reports this one itself; the callback must not reuse the note.
        clearSSOMethod();
        if (claimAuthEvent(outcome.sessionId)) {
          if (isNewSSOAccount(state)) track('signed_up', { method, email_verification: false, after_reload: reloaded || undefined });
          else track('signed_in', { method, after_reload: reloaded || undefined });
        }
        router.replace('/(app)');
        return;
      }
      if (outcome.kind === 'cancelled') {
        clearSSOMethod();
        return;
      }
      if (outcome.kind === 'second_factor' && (await startSecondFactor(state.signIn))) return;

      const detail = ssoDetail(state);
      track('auth_failed', { method, reason: outcome.kind, detail, after_reload: reloaded || undefined });
      console.warn(`[auth] ${provider} sign-in ended without a session: ${outcome.kind} (${detail})`);
      setError(ssoErrorCopy(outcome, provider) ?? ssoErrorCopy({ kind: 'no_session' }, provider)!);
    } catch (err: any) {
      track('auth_failed', authFailProps(method, err));
      setError(err.errors?.[0]?.longMessage || err.message || tr('{provider} sign-in failed', { provider }));
    } finally {
      setBusy(false);
    }
  };

  const handleApple = () => {
    if (!hasClerkKey || !startSSOFlow || authBusy) return;
    void runSSO('oauth_apple', 'Apple');
  };

  const handleGoogle = () => {
    if (!hasClerkKey || !startSSOFlow || authBusy) return;
    void runSSO('oauth_google', 'Google');
  };

  return (
    <>
    <SafeAreaView style={[styles.safeArea, { backgroundColor: C.background }]}>
      <HeroWash fade />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={{ flex: 1 }}
      >
        <ScrollView
          keyboardDismissMode="on-drag"
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Background glow */}
          <View
            style={[
              styles.bgGlow,
              { backgroundColor: C.accentText, opacity: 0.04 },
            ]}
          />

          {/* Logo */}
          <Animated.View entering={FadeInUp.delay(0).duration(500)} style={styles.logoContainer}>
            <Text style={[styles.logoText, { color: C.foreground }]}>
              {tr('OVER')}<Text style={{ color: C.accentText }}>{tr('LOAD')}</Text>
            </Text>
            <Text style={[styles.logoSub, { color: C.textMuted }]}>
              {tr('For your next fitness goal')}
            </Text>
          </Animated.View>

          {/* Card. Everything in it can carry an email, a name or a sign-in
              code, so session replay paints it over. The rest of the app's
              text stays readable in replays (see lib/analytics.ts). */}
          <PostHogMaskView>
            <Animated.View
              entering={FadeInDown.delay(100).duration(500)}
              style={[
                styles.card,
                {
                  backgroundColor: C.elevated,
                  borderColor: C.borderLight,
                },
              ]}
            >
              {/* Mode tabs */}
              {(mode === 'login' || mode === 'register') && (
                <View style={[styles.tabs, { backgroundColor: C.muted }]}>
                  {(['login', 'register'] as Mode[]).map((m) => (
                    <TouchableOpacity
                      key={m}
                      onPress={() => { setMode(m); setError(''); setMethodHint(''); }}
                      style={[
                        styles.tab,
                        mode === m && { backgroundColor: C.primary },
                      ]}
                      activeOpacity={0.7}
                    >
                      <Text style={[
                        styles.tabText,
                        { color: mode === m ? C.primaryFg : C.textSecondary },
                      ]}>
                        {m === 'login' ? tr('Sign In') : tr('Register')}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              )}

              {/* Forgot header */}
              {mode === 'forgot' && (
                <View style={{ marginBottom: Spacing.xxl }}>
                  <Text style={[styles.sectionTitle, { color: C.foreground }]}>{tr('Reset Password')}</Text>
                  <Text style={[styles.sectionSub, { color: C.mutedFg }]}>
                    {tr("We'll email you a 6-digit reset code")}
                  </Text>
                </View>
              )}

              {/* Reset header (enter code + new password) */}
              {mode === 'reset' && (
                <View style={{ marginBottom: Spacing.xxl }}>
                  <Text style={[styles.sectionTitle, { color: C.foreground }]}>{tr('Set a New Password')}</Text>
                  <Text style={[styles.sectionSub, { color: C.mutedFg }]}>
                    {tr('Enter the 6-digit code we sent to {email} and choose a new password', { email: email || 'your email' })}
                  </Text>
                </View>
              )}

              {/* Verify header */}
              {mode === 'verify' && (
                <View style={{ marginBottom: Spacing.xxl }}>
                  <Text style={[styles.sectionTitle, { color: C.foreground }]}>{tr('Verify Your Email')}</Text>
                  <Text style={[styles.sectionSub, { color: C.mutedFg }]}>
                    {tr('Enter the 6-digit code we sent to {email}', { email: email || 'your email' })}
                  </Text>
                </View>
              )}

              {/* MFA header (second factor after a password login) */}
              {mode === 'mfa' && (
                <View style={{ marginBottom: Spacing.xxl }}>
                  <Text style={[styles.sectionTitle, { color: C.foreground }]}>{tr('Two-Step Verification')}</Text>
                  <Text style={[styles.sectionSub, { color: C.mutedFg }]}>
                    {secondFactorStrategy === 'totp'
                      ? tr('Enter the 6-digit code from your authenticator app')
                      : secondFactorStrategy === 'phone_code'
                      ? tr('Enter the code we texted to {mfaPhoneHint}', { mfaPhoneHint: mfaPhoneHint || 'your phone' })
                      : tr('Enter one of your backup codes')}
                  </Text>
                </View>
              )}

              {/* Apple — iOS only. App Store Review Guideline 4.8 requires
                  Sign in with Apple whenever another third-party social login
                  (Google here) is offered on iOS. */}
              {(mode === 'login' || mode === 'register') && hasClerkKey && Platform.OS === 'ios' && (
                <TouchableOpacity
                  onPress={handleApple}
                  disabled={authBusy}
                  style={[
                    styles.appleBtn,
                    { backgroundColor: Colors.appleBg, borderColor: Colors.appleBg },
                    // Dim only when *another* auth flow holds the lock — keep
                    // this button fully opaque while it's the one in flight so
                    // its spinner reads naturally against the Apple black.
                    authBusy && !appleLoading && { opacity: 0.5 },
                  ]}
                  activeOpacity={0.7}
                >
                  {appleLoading ? (
                    <OrbLoader size="small" color={Colors.appleFg} />
                  ) : (
                    <>
                      {/* Exception to the project's Feather-icons-at-24px convention.
                          Feather has no Apple-logo glyph (it's a UI-primitive set,
                          not a brand-icon set), and Apple HIG mandates the official
                          Apple logo on the Sign in with Apple button — substituting
                          any other shape would violate the button's brand contract.
                          Size 18 keeps the logo proportional to the 14pt button
                          label per HIG; 24 would visually overpower the text. */}
                      <Ionicons name="logo-apple" size={18} color={Colors.appleFg} style={{ marginTop: -2 }} />
                      <Text style={[styles.appleText, { color: Colors.appleFg }]}>
                        {tr('Continue with Apple')}
                      </Text>
                    </>
                  )}
                </TouchableOpacity>
              )}

              {/* Google */}
              {(mode === 'login' || mode === 'register') && hasClerkKey && (
                <TouchableOpacity
                  onPress={handleGoogle}
                  disabled={authBusy}
                  style={[
                    styles.googleBtn,
                    {
                      borderColor: C.border,
                      // Solid muted fill (not the near-transparent glowBg) so
                      // the Google button has the same visual weight as the
                      // solid-black Apple button — keeps the two SSO options
                      // looking like a unified pair instead of one solid,
                      // one ghost. Theme-aware on purpose: the app renders in
                      // dark mode (useTheme defaults to 'dark'), and the label
                      // uses C.foreground — pinning the fill to a light token
                      // here produces white-on-cream text.
                      backgroundColor: C.muted,
                    },
                    // Dim only when *another* auth flow holds the lock —
                    // mirrors the Apple button so the visual cue is consistent.
                    authBusy && !googleLoading && { opacity: 0.5 },
                  ]}
                  activeOpacity={0.7}
                >
                  {googleLoading ? (
                    <OrbLoader size="small" color={C.textMuted} />
                  ) : (
                    <>
                      <GoogleIcon />
                      <Text style={[styles.googleText, { color: C.foreground }]}>
                        {tr('Continue with Google')}
                      </Text>
                    </>
                  )}
                </TouchableOpacity>
              )}

              {/* Divider */}
              {(mode === 'login' || mode === 'register') && hasClerkKey && (
                <View style={styles.divider}>
                  <View style={[styles.dividerLine, { backgroundColor: C.borderLight }]} />
                  <Text style={[styles.dividerText, { color: C.textMuted }]}>{tr('OR')}</Text>
                  <View style={[styles.dividerLine, { backgroundColor: C.borderLight }]} />
                </View>
              )}

              {/* Name input (register) */}
              {mode === 'register' && (
                <View style={[styles.inputWrap, { backgroundColor: C.muted, borderColor: C.border }]}>
                  <Icon name="user" size={15} color={C.textMuted} style={styles.inputIcon} />
                  <TextInput
                    placeholder={tr('Your name')}
                    placeholderTextColor={C.textMuted}
                    value={name}
                    onChangeText={setName}
                    textContentType="name"
                    autoComplete="name"
                    accessibilityLabel={tr('Your name')}
                    style={[styles.input, { color: C.foreground }]}
                  />
                </View>
              )}

              {/* Email */}
              {mode !== 'verify' && mode !== 'reset' && mode !== 'mfa' && (
                <View style={[styles.inputWrap, { backgroundColor: C.muted, borderColor: C.border }]}>
                  <Icon name="mail" size={15} color={C.textMuted} style={styles.inputIcon} />
                  <TextInput
                    placeholder={tr('Email address')}
                    placeholderTextColor={C.textMuted}
                    value={email}
                    onChangeText={(t) => { setEmail(t); if (methodHint) setMethodHint(''); }}
                    keyboardType="email-address"
                    autoCapitalize="none"
                    textContentType="emailAddress"
                    autoComplete="email"
                    accessibilityLabel={tr('Email address')}
                    style={[styles.input, { color: C.foreground }]}
                  />
                </View>
              )}

              {/* Verification code (reset) — shown above the new password so the
                  step reads top-to-bottom: code first, then the new password. */}
              {mode === 'reset' && (
                <View style={[styles.inputWrap, { backgroundColor: C.muted, borderColor: C.border }]}>
                  <Icon name="key" size={15} color={C.textMuted} style={styles.inputIcon} />
                  <TextInput
                    placeholder="123456"
                    placeholderTextColor={C.textMuted}
                    value={code}
                    onChangeText={setCode}
                    keyboardType="number-pad"
                    autoCapitalize="none"
                    maxLength={6}
                    textContentType="oneTimeCode"
                    autoComplete="sms-otp"
                    accessibilityLabel={tr('Reset code')}
                    style={[styles.input, { color: C.foreground, letterSpacing: 4 }]}
                  />
                </View>
              )}

              {/* Password */}
              {(mode === 'login' || mode === 'register' || mode === 'reset') && (
                <View style={[styles.inputWrap, { backgroundColor: C.muted, borderColor: C.border }]}>
                  <Icon name="lock" size={15} color={C.textMuted} style={styles.inputIcon} />
                  <TextInput
                    placeholder={mode === 'reset' ? tr('New password') : tr('Password')}
                    placeholderTextColor={C.textMuted}
                    value={password}
                    onChangeText={setPassword}
                    secureTextEntry={!showPass}
                    textContentType={mode === 'register' || mode === 'reset' ? 'newPassword' : 'password'}
                    autoComplete={mode === 'register' || mode === 'reset' ? 'password-new' : 'password'}
                    accessibilityLabel={mode === 'reset' ? tr('New password') : tr('Password')}
                    style={[styles.input, { color: C.foreground }]}
                  />
                  <TouchableOpacity onPress={() => setShowPass(!showPass)} style={styles.eyeBtn}>
                    <Icon name={showPass ? 'eye-off' : 'eye'} size={15} color={C.textMuted} />
                  </TouchableOpacity>
                </View>
              )}

              {/* Verification code */}
              {mode === 'verify' && (
                <View style={[styles.inputWrap, { backgroundColor: C.muted, borderColor: C.border }]}>
                  <Icon name="key" size={15} color={C.textMuted} style={styles.inputIcon} />
                  <TextInput
                    placeholder="123456"
                    placeholderTextColor={C.textMuted}
                    value={code}
                    onChangeText={setCode}
                    keyboardType="number-pad"
                    autoCapitalize="none"
                    maxLength={6}
                    textContentType="oneTimeCode"
                    autoComplete="sms-otp"
                    accessibilityLabel={tr('Verification code')}
                    style={[styles.input, { color: C.foreground, letterSpacing: 4 }]}
                  />
                </View>
              )}

              {/* MFA code (second factor). Backup codes are alphanumeric, so only
                  the TOTP / SMS strategies get the numeric 6-digit treatment. */}
              {mode === 'mfa' && (
                <View style={[styles.inputWrap, { backgroundColor: C.muted, borderColor: C.border }]}>
                  <Icon name="shield" size={15} color={C.textMuted} style={styles.inputIcon} />
                  <TextInput
                    placeholder={secondFactorStrategy === 'backup_code' ? tr('Backup code') : '123456'}
                    placeholderTextColor={C.textMuted}
                    value={code}
                    onChangeText={setCode}
                    keyboardType={secondFactorStrategy === 'backup_code' ? 'default' : 'number-pad'}
                    autoCapitalize="none"
                    maxLength={secondFactorStrategy === 'backup_code' ? undefined : 6}
                    textContentType="oneTimeCode"
                    autoComplete="one-time-code"
                    accessibilityLabel={tr('Authentication code')}
                    style={[styles.input, { color: C.foreground, letterSpacing: secondFactorStrategy === 'backup_code' ? 0 : 4 }]}
                  />
                </View>
              )}

              {/* Method nudge (e.g. "this email uses Google") — informational,
                  only on the Sign In / Register tabs and only when no hard error
                  is competing for attention. Gated to those tabs so it can't
                  bleed onto the reset / 2FA screens. Register shows it after a
                  Log in with an email that has no account moved them there. */}
              {(mode === 'login' || mode === 'register') && !!methodHint && !error && (
                <View style={styles.infoBox}>
                  <Icon name="info" size={14} color="#60a5fa" />
                  <Text style={styles.infoText}>{methodHint}</Text>
                </View>
              )}

              {/* Error */}
              {!!error && (
                <View style={styles.errorBox}>
                  <Icon name="alert-circle" size={14} color={Colors.danger} />
                  <Text style={styles.errorText}>{error}</Text>
                </View>
              )}

              {/* Forgot link */}
              {mode === 'login' && (
                <TouchableOpacity
                  onPress={() => { setMode('forgot'); setError(''); }}
                  style={{ alignSelf: 'flex-end', marginBottom: 4 }}
                >
                  <Text style={[styles.forgotText, { color: C.mutedFg }]}>{tr('Forgot password?')}</Text>
                </TouchableOpacity>
              )}

              {/* Submit button */}
              <TouchableOpacity
                onPress={handleSubmit}
                disabled={authBusy}
                style={[[styles.submitBtn, { backgroundColor: C.primary }], authBusy && { opacity: 0.6 }]}
                activeOpacity={0.85}
              >
                {loading ? (
                  <OrbLoader size="small" color={C.primaryFg} />
                ) : (
                  <>
                    <Text style={[styles.submitText, { color: C.primaryFg }]}>
                      {mode === 'login' ? tr('Sign In')
                        : mode === 'register' ? tr('Create Account')
                        : mode === 'verify' ? tr('Verify Email')
                        : mode === 'reset' ? tr('Reset Password')
                        : mode === 'mfa' ? tr('Verify')
                        : tr('Send Reset Code')}
                    </Text>
                    <Icon name="arrow-right" size={15} color={C.primaryFg} />
                  </>
                )}
              </TouchableOpacity>

              {/* Verify: resend + cancel */}
              {mode === 'verify' && (
                <View style={{ alignItems: 'center', marginTop: Spacing.md, gap: Spacing.sm }}>
                  <TouchableOpacity onPress={handleResendCode}>
                    <Text style={[styles.forgotText, { color: C.mutedFg }]}>{tr('Resend code')}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => { setMode('register'); setError(''); setCode(''); }}>
                    <Text style={[styles.forgotText, { color: C.textMuted }]}>{tr('Cancel')}</Text>
                  </TouchableOpacity>
                </View>
              )}

              {/* Reset: resend code + back to login */}
              {mode === 'reset' && (
                <View style={{ alignItems: 'center', marginTop: Spacing.md, gap: Spacing.sm }}>
                  <TouchableOpacity onPress={handleResendResetCode}>
                    <Text style={[styles.forgotText, { color: C.mutedFg }]}>{tr('Resend code')}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => { setMode('login'); setError(''); setCode(''); }}>
                    <Text style={[styles.forgotText, { color: C.textMuted }]}>{tr('Back to Sign In')}</Text>
                  </TouchableOpacity>
                </View>
              )}

              {/* MFA: resend (SMS only) + back to login */}
              {mode === 'mfa' && (
                <View style={{ alignItems: 'center', marginTop: Spacing.md, gap: Spacing.sm }}>
                  {secondFactorStrategy === 'phone_code' && (
                    <TouchableOpacity onPress={handleResendMfaCode}>
                      <Text style={[styles.forgotText, { color: C.mutedFg }]}>{tr('Resend code')}</Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity onPress={() => { setMode('login'); setError(''); setCode(''); setPassword(''); }}>
                    <Text style={[styles.forgotText, { color: C.textMuted }]}>{tr('Back to Sign In')}</Text>
                  </TouchableOpacity>
                </View>
              )}

              {/* Back to login */}
              {mode === 'forgot' && (
                <TouchableOpacity
                  onPress={() => { setMode('login'); setError(''); }}
                  style={{ alignItems: 'center', marginTop: Spacing.md }}
                >
                  <Text style={[styles.forgotText, { color: C.mutedFg }]}>{tr('Back to Sign In')}</Text>
                </TouchableOpacity>
              )}
            </Animated.View>
          </PostHogMaskView>

          {/* Guest: closed to new people (2026-10-31). A guest's plan never
              reaches an account, and phase 1 can only be built for one. Someone
              already in guest mode who lands here can still go back to it. */}
          {wasGuest && (mode === 'login' || mode === 'register') && (
            <Animated.View entering={FadeInDown.delay(200).duration(500)} style={{ alignItems: 'center', marginTop: Spacing.lg }}>
              <TouchableOpacity onPress={async () => {
                track('guest_mode_entered', { mode });
                await setGuestMode(true);
                router.replace('/(app)');
              }}>
                <Text style={[styles.guestText, { color: C.textMuted }]}>{tr('Continue as guest')}</Text>
              </TouchableOpacity>
            </Animated.View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
    </>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  scroll: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: Spacing.xl,
    paddingVertical: Spacing.xxxl,
  },
  bgGlow: {
    position: 'absolute',
    top: -150,
    left: SCREEN_WIDTH / 2 - 192,
    width: 384,
    height: 384,
    borderRadius: 192,
  },
  logoContainer: { alignItems: 'center', marginBottom: 40 },
  logoText: {
    fontSize: 40,
    fontWeight: FontWeight.black,
    letterSpacing: -1,
  },
  logoSub: {
    fontSize: FontSize.sm,
    marginTop: 4,
    letterSpacing: 0.5,
  },
  card: {
    borderRadius: Radius.xxl,
    borderWidth: 1,
    padding: Spacing.xxl,
  },
  tabs: {
    flexDirection: 'row',
    borderRadius: Radius.xl,
    padding: 4,
    marginBottom: Spacing.xxl,
  },
  tab: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: Radius.lg,
    alignItems: 'center',
  },
  tabText: {
    fontSize: FontSize.base,
    fontWeight: FontWeight.semibold,
  },
  sectionTitle: { fontSize: FontSize.lg, fontWeight: FontWeight.bold },
  sectionSub: { fontSize: FontSize.xs, marginTop: 4 },
  googleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingVertical: 14,
    borderRadius: Radius.xl,
    borderWidth: 1,
    // Matched to appleBtn so the two SSO options share identical geometry.
    marginBottom: Spacing.md,
  },
  // Matched to appleText so both SSO buttons read with the same weight.
  googleText: { fontSize: FontSize.base, fontWeight: FontWeight.semibold },
  appleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingVertical: 14,
    borderRadius: Radius.xl,
    borderWidth: 1,
    marginBottom: Spacing.md,
  },
  appleText: { fontSize: FontSize.base, fontWeight: FontWeight.semibold },
  divider: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: Spacing.lg,
  },
  dividerLine: { flex: 1, height: 1 },
  dividerText: { fontSize: 10, letterSpacing: 0.8, textTransform: 'uppercase' },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: Radius.xl,
    borderWidth: 1,
    paddingHorizontal: Spacing.lg,
    marginBottom: Spacing.md,
    height: 52,
  },
  inputIcon: { marginRight: Spacing.md },
  input: { flex: 1, fontSize: FontSize.base },
  eyeBtn: { padding: 4 },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: 'rgba(212,87,78,0.10)',
    borderWidth: 1,
    borderColor: 'rgba(212,87,78,0.20)',
    borderRadius: Radius.md,
    padding: Spacing.md,
    marginBottom: Spacing.md,
  },
  errorText: { color: Colors.danger, fontSize: FontSize.sm, flex: 1 },
  infoBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: 'rgba(96,165,250,0.10)',
    borderWidth: 1,
    borderColor: 'rgba(96,165,250,0.22)',
    borderRadius: Radius.md,
    padding: Spacing.md,
    marginBottom: Spacing.md,
  },
  infoText: { color: '#93c5fd', fontSize: FontSize.sm, flex: 1 },
  forgotText: { fontSize: FontSize.sm },
  submitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: Colors.primary,
    paddingVertical: 14,
    borderRadius: Radius.xl,
    marginTop: 4,
  },
  submitText: {
    fontSize: FontSize.base,
    fontWeight: FontWeight.bold,
    color: Colors.primaryFg,
  },
  guestText: { fontSize: FontSize.base },
  // Misconfigured-build error screen. Centered card with the same
  // border-radius / padding scale as the auth card so it reads as part of
  // the same surface, plus a red-tinted border to mark it as a fault state.
  misconfigContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.xl,
    gap: Spacing.xxl,
  },
  misconfigCard: {
    borderRadius: Radius.xxl,
    borderWidth: 1,
    padding: Spacing.xxl,
    alignItems: 'center',
    gap: Spacing.md,
    maxWidth: 360,
  },
  misconfigTitle: {
    fontSize: FontSize.lg,
    fontWeight: FontWeight.bold,
    textAlign: 'center',
  },
  misconfigBody: {
    fontSize: FontSize.sm,
    textAlign: 'center',
    lineHeight: 20,
  },
});
