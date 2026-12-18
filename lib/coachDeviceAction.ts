// A card can only address these operations. Native routes and store URLs are
// selected by the app, never supplied by the model.
const SIMPLE_ACTIONS = {
  sign_out: ['Sign out', 'Sign out of Overload on this device.', 'Sign out'],
  delete_account: ['Delete account', 'Permanently delete your Overload account and its data. Store subscriptions are managed separately.', 'Review deletion'],
  buy_plan: ['Shop Overload plans', 'Review the current price and terms, then confirm in your store.', 'View plans'],
  restore_purchases: ['Restore purchases', 'Check for purchases made with your current store account.', 'Restore purchases'],
  manage_subscription: ['Manage subscription', 'Review or change your renewal in the store where you subscribed.', 'Manage subscription'],
  enable_notifications: ['Enable notifications', 'Your device may ask whether Overload can send notifications.', 'Enable notifications'],
  connect_health: ['Connect health data', 'Choose which health data Overload may read, then sync it here.', 'Connect health'],
  sync_health: ['Sync health data', 'Bring in new data from your connected health app.', 'Sync now'],
  microphone_permission: ['Allow microphone access', 'Your device controls microphone access for voice input.', 'Allow microphone'],
  camera_permission: ['Allow camera access', 'Your device controls camera access for meal photos and Form Check.', 'Allow camera'],
  app_permissions: ['Manage app permissions', 'Review or change Overload permissions in your device settings.', 'Open device settings'],
  import_hevy: ['Import Hevy workouts', 'Choose your Hevy CSV file, then review the workouts and weight unit here.', 'Choose Hevy CSV file'],
  meal_camera: ['Photograph a meal', 'Take or select a photo and review it before adding food to your diary.', 'Open meal camera'],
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
      action.firstName && `First name: ${action.firstName}`,
      action.lastName === '' ? 'Remove last name' : action.lastName && `Last name: ${action.lastName}`,
    ].filter(Boolean);
    return { title: 'Change account name', detail: fields.join(' · '), button: 'Save name' };
  }
  if (action.operation === 'form_camera') {
    return { title: 'Open Form Check', detail: `Set up the camera for ${action.exerciseName}. You decide when to start recording.`, button: 'Open Form Check' };
  }
  const [title, detail, button] = SIMPLE_ACTIONS[action.operation];
  return { title, detail, button };
}
