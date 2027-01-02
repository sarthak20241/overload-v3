// A card can only address these operations. Native routes and store URLs are
// selected by the app, never supplied by the model.
import { tr } from './i18n.ts';
const SIMPLE_ACTIONS = {
  sign_out: [tr('Sign out'), tr('Sign out of Overload on this device.'), tr('Sign out')],
  delete_account: [tr('Delete account'), tr('Permanently delete your Overload account and its data. Store subscriptions are managed separately.'), tr('Review deletion')],
  buy_plan: [tr('Shop Overload plans'), tr('Review the current price and terms, then confirm in your store.'), tr('View plans')],
  restore_purchases: [tr('Restore purchases'), tr('Check for purchases made with your current store account.'), tr('Restore purchases')],
  manage_subscription: [tr('Manage subscription'), tr('Review or change your renewal in the store where you subscribed.'), tr('Manage subscription')],
  enable_notifications: [tr('Enable notifications'), tr('Your device may ask whether Overload can send notifications.'), tr('Enable notifications')],
  connect_health: [tr('Connect health data'), tr('Choose which health data Overload may read, then sync it here.'), tr('Connect health')],
  sync_health: [tr('Sync health data'), tr('Bring in new data from your connected health app.'), tr('Sync now')],
  microphone_permission: [tr('Allow microphone access'), tr('Your device controls microphone access for voice input.'), tr('Allow microphone')],
  camera_permission: [tr('Allow camera access'), tr('Your device controls camera access for meal photos and Form Check.'), tr('Allow camera')],
  app_permissions: [tr('Manage app permissions'), tr('Review or change Overload permissions in your device settings.'), tr('Open device settings')],
  import_hevy: [tr('Import Hevy workouts'), tr('Choose your Hevy CSV file, then review the workouts and weight unit here.'), tr('Choose Hevy CSV file')],
  meal_camera: [tr('Photograph a meal'), tr('Take or select a photo and review it before adding food to your diary.'), tr('Open meal camera')],
} as const;

type SimpleAction = keyof typeof SIMPLE_ACTIONS;
export type DeviceAction =
  | { operation: Exclude<SimpleAction, 'buy_plan' | 'meal_camera'> }
  | { operation: 'buy_plan'; plan?: 'pro' | 'connect'; period?: 'monthly' | 'annual' | 'lifetime' }
  | { operation: 'meal_camera'; meal?: 'breakfast' | 'lunch' | 'dinner' | 'snack' }
  | { operation: 'update_account_name'; firstName?: string; lastName?: string }
  | { operation: 'form_camera'; exerciseId: string; exerciseName: string };

function safeText(value: unknown, max = 80): string | undefined {
  if (typeof value !== 'string' || /[\u0000-\u001F\u007F]/.test(value)) return;
  const trimmed = value.trim();
  if (trimmed && trimmed.length <= max) return trimmed;
}

export function parseDeviceAction(input: Record<string, unknown>): DeviceAction | null {
  const { operation } = input;
  if (operation === 'update_account_name') {
    const firstName = safeText(input.first_name);
    const lastName = input.last_name === '' ? '' : safeText(input.last_name);
    if ((input.first_name != null && firstName === undefined) || (input.last_name != null && lastName === undefined)) return null;
    if (firstName === undefined && lastName === undefined) return null;
    return { operation, ...(firstName === undefined ? {} : { firstName }), ...(lastName === undefined ? {} : { lastName }) };
  }
  if (operation === 'form_camera') {
    const exerciseName = safeText(input.exercise_name, 120);
    const exerciseId = input.id;
    return exerciseName && typeof exerciseId === 'string' &&
      /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(exerciseId)
      ? { operation, exerciseName, exerciseId } : null;
  }
  if (operation === 'buy_plan') {
    const { plan, period } = input;
    if (plan != null && plan !== 'pro' && plan !== 'connect') return null;
    if (period != null && period !== 'monthly' && period !== 'annual' && period !== 'lifetime') return null;
    if (plan === 'pro' && period === 'lifetime') return null;
    const selectedPlan = period === 'lifetime' && plan == null ? 'connect' : plan;
    return { operation, ...(selectedPlan == null ? {} : { plan: selectedPlan }), ...(period == null ? {} : { period }) };
  }
  if (operation === 'meal_camera') {
    const { meal } = input;
    if (meal != null && meal !== 'breakfast' && meal !== 'lunch' && meal !== 'dinner' && meal !== 'snack') return null;
    return { operation, ...(meal == null ? {} : { meal }) };
  }
  if (typeof operation === 'string' && Object.prototype.hasOwnProperty.call(SIMPLE_ACTIONS, operation)) {
    return { operation: operation as Exclude<SimpleAction, 'buy_plan' | 'meal_camera'> };
  }
  return null;
}

export function describeDeviceAction(action: DeviceAction): { title: string; detail: string; button: string } {
  if (action.operation === 'update_account_name') {
    const fields = [
      action.firstName && tr('First name: {firstName}', { firstName: action.firstName }),
      action.lastName === '' ? tr('Remove last name') : action.lastName && tr('Last name: {lastName}', { lastName: action.lastName }),
    ].filter(Boolean);
    return { title: tr('Change account name'), detail: fields.join(' · '), button: tr('Save name') };
  }
  if (action.operation === 'form_camera') {
    return { title: tr('Open Form Check'), detail: tr('Set up the camera for {exerciseName}. You decide when to start recording.', { exerciseName: action.exerciseName }), button: tr('Open Form Check') };
  }
  const [title, detail, button] = SIMPLE_ACTIONS[action.operation];
  return { title, detail, button };
}
