import { useRef } from 'react';
import { Alert, Linking, Platform } from 'react-native';
import { router, type Href } from 'expo-router';
import { VisionCamera } from 'react-native-vision-camera';
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadAudio } from '@/components/voice/MicButton';
import { useClerkUser } from '@/hooks/useClerkUser';
import { invalidateCoachAccess } from '@/hooks/useCoachAccess';
import { track, flushAnalytics } from '@/lib/analytics';
import { deleteOverloadAccount } from '@/lib/deleteOverloadAccount';
import { markHealthConnected, requestHealthAuthorization } from '@/lib/healthSync';
import { runHealthSyncAndReadiness } from '@/lib/readinessSync';
import { getPushPermission } from '@/lib/notifications';
import { requestPushPermission } from '@/lib/pushRegistration';
import { ensureIdentity, getCustomerInfo, isPurchasesAvailable, restorePurchases, STORE_ACCOUNT } from '@/lib/revenuecat';
import { signOutAndCleanUp } from '@/lib/signOutCleanup';
import type { DeviceAction } from '@/lib/coachDeviceAction';
import { tr } from '@/lib/i18n';

type DeviceResult =
  | { message: string; settings?: boolean }
  | { route: Href }
  | { cancelled: true };

function confirmDelete(): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(
      tr('Permanently delete your account?'),
      tr('You’ll lose your workouts, meals, goals, and other saved data. Manage any active store subscription separately.'),
      [
        { text: tr('Cancel'), style: 'cancel', onPress: () => resolve(false) },
        { text: tr('Delete account'), style: 'destructive', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

export function useCoachDeviceAction(db: SupabaseClient, userId: string) {
  const { user, signOut, isSignedIn } = useClerkUser();
  const currentAccount = useRef(user?.id);
  currentAccount.current = isSignedIn ? user?.id : undefined;

  return async (action: DeviceAction): Promise<DeviceResult> => {
    function requireCurrentAccount() {
      if (!user || currentAccount.current !== userId || user.id !== userId) {
        throw new Error(tr('Sign in to this account to continue.'));
      }
      return user;
    }

    const account = requireCurrentAccount();
    switch (action.operation) {
      case 'update_account_name':
        await account.update({
          ...(action.firstName === undefined ? {} : { firstName: action.firstName }),
          ...(action.lastName === undefined ? {} : { lastName: action.lastName }),
        });
        return { message: tr('Account name saved.') };
      case 'sign_out':
        track('signed_out', { source: 'drona_chat', is_guest: false });
        await flushAnalytics();
        requireCurrentAccount();
        await signOutAndCleanUp({ userId, supabase: db, clerkSignOut: signOut, throwIfSignOutFails: true });
        router.replace('/(auth)');
        return { message: tr('Signed out.') };
      case 'delete_account':
        if (!(await confirmDelete())) return { cancelled: true };
        await deleteOverloadAccount(db, requireCurrentAccount(), signOut);
        // The account is already gone. Analytics and local cleanup cannot
        // turn a successful delete into a retry or leave the old chat showing.
        try {
          track('account_deleted', { source: 'drona_chat' });
          await flushAnalytics();
        } catch { /* best effort */ }
        try {
          await signOutAndCleanUp({ userId, supabase: db, clerkSignOut: signOut });
        } catch { /* best effort */ }
        router.replace('/(auth)');
        return { message: tr('Account deleted.') };
      case 'buy_plan':
        return { route: { pathname: '/upgrade', params: {
          context: action.plan === 'connect' ? 'connect' : 'drona_chat',
          ...(action.period ? { period: action.period } : {}),
        } } };
      case 'restore_purchases': {
        if (!isPurchasesAvailable()) return { message: tr('Purchases are unavailable in this build.') };
        await ensureIdentity(userId, { required: true });
        requireCurrentAccount();
        const info = await restorePurchases();
        if (!info) throw new Error(tr('The store couldn’t check your purchases. Try again.'));
        if (!Object.values(info.entitlements.active).some((entitlement) => entitlement.isActive)) {
          return { message: tr('No active purchases found on this {STORE_ACCOUNT}.', { STORE_ACCOUNT }) };
        }
        invalidateCoachAccess();
        return { message: tr('The store found your purchase. Overload is refreshing your access.') };
      }
      case 'manage_subscription': {
        let url: string | null | undefined;
        if (isPurchasesAvailable()) {
          await ensureIdentity(userId, { required: true });
          requireCurrentAccount();
          url = (await getCustomerInfo())?.managementURL;
        }
        const fallback = Platform.OS === 'android' ? 'https://play.google.com/store/account/subscriptions'
          : 'https://apps.apple.com/account/subscriptions';
        await Linking.openURL(url?.startsWith('https://') ? url : fallback);
        return { message: tr('Subscription management opened.') };
      }
      case 'enable_notifications': {
        const permission = await getPushPermission();
        if (permission === 'missing') return { message: tr('Notification permission is unavailable on this device.') };
        if (await requestPushPermission(userId)) return { message: tr('Notifications are enabled.') };
        return { message: tr('Notifications are off. You can change access in Settings.'), settings: true };
      }
      case 'connect_health':
      case 'sync_health': {
        const connecting = action.operation === 'connect_health';
        if (connecting && !(await requestHealthAuthorization())) {
          return { message: tr('Health access is unavailable. Check whether your device supports it.'), settings: true };
        }
        requireCurrentAccount();
        if (connecting) await markHealthConnected(userId);
        const { synced, cardio } = await runHealthSyncAndReadiness(db, userId);
        if (synced == null && cardio == null) throw new Error(tr('Health sync couldn’t read from your device. Check health access, then try again.'));
        if ((synced ?? 0) + (cardio ?? 0) > 0) return { message: tr('Health data synced.') };
        return { message: tr('No new health data synced. You can review access in your health app.') };
      }
      case 'microphone_permission': {
        const audio = loadAudio();
        if (!audio) return { message: tr('Microphone permission is unavailable on this device.') };
        const existing = await audio.getRecordingPermissionsAsync();
        const permission = !existing.granted && existing.canAskAgain
          ? await audio.requestRecordingPermissionsAsync() : existing;
        if (permission.granted) return { message: tr('Microphone access is enabled.') };
        return { message: tr('Microphone access is off. You can change it in Settings.'), settings: true };
      }
      case 'camera_permission': {
        if (Platform.OS !== 'ios' && Platform.OS !== 'android') return { message: tr('Camera permission is unavailable on this device.') };
        const status = VisionCamera.cameraPermissionStatus;
        if (status === 'authorized' || (status === 'not-determined' && await VisionCamera.requestCameraPermission())) return { message: tr('Camera access is enabled.') };
        return { message: tr('Camera access is off. You can change it in Settings.'), settings: true };
      }
      case 'app_permissions':
        await Linking.openSettings();
        return { message: tr('Device settings opened.') };
      case 'meal_camera':
        return { route: { pathname: '/food-photo', params: { from: 'drona', ...(action.meal ? { meal: action.meal } : {}) } } };
      case 'form_camera':
        return { route: { pathname: '/form-check', params: { exerciseId: action.exerciseId, name: action.exerciseName } } };
      case 'import_hevy':
        throw new Error(tr('Choose a Hevy CSV file on this card.'));
    }
  };
}
