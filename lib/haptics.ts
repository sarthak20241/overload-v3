import { Platform, Vibration } from 'react-native';

// Centralized haptics for the Pillar D "haptics map". Every call is fire-and-
// forget and swallows errors so an unsupported platform (web, a sim with no
// Taptic Engine, or a dev client built before expo-haptics was added) never
// crashes the UI. Use these named helpers at the meaningful moments rather than
// calling expo-haptics directly.
//
//   tap       — a set is logged / a primary button is pressed (light impact)
//   tick      — one notch of a stepper / picker (selection)
//   selection — a tab or toggle changes (selection)
//   success   — a new PR, a rest timer finishing, a save completing
//   warning   — a destructive confirm (discard / delete)
//   error     — an action failed
//   buzz      — one full vibration, as strong as the phone gives (a big moment)
//   thump     — one short hard hit, much stronger than tap (a beat to feel)

const enabled = Platform.OS === 'ios' || Platform.OS === 'android';

// Lazy + defensive: a custom dev client built before expo-haptics was installed
// has no native module, and requiring it would throw at module-eval time. We
// load it on first use and cache null on failure, so the app boots either way.
type HapticsModule = typeof import('expo-haptics');
let mod: HapticsModule | null | undefined;
const getMod = (): HapticsModule | null => {
  if (mod === undefined) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      mod = require('expo-haptics') as HapticsModule;
    } catch {
      mod = null;
    }
  }
  return mod;
};

const run = (fn: (h: HapticsModule) => Promise<unknown>): void => {
  if (!enabled) return;
  const h = getMod();
  if (!h) return;
  try {
    // Don't await — haptics should never block or surface a rejection.
    fn(h).catch(() => {});
  } catch {
    // ignore (older runtimes can throw synchronously)
  }
};

// iOS notification haptics (Success/Warning/Error) are crisp and distinct. On
// many Android devices they're faint or imperceptible, while impactAsync is
// reliably felt — so on Android we render them as short impact SEQUENCES that
// stay distinguishable from each other and from the light taps/ticks.
const isAndroid = Platform.OS === 'android';

/** A thump on iOS: this many heavy hits, so close together that they feel like one. */
const THUMP_HITS = 3;
const THUMP_GAP_MS = 40;

export const haptics = {
  // The phone's own vibration, not a Taptic tap: expo-haptics' heaviest is 70 of
  // 255 on Android, and on iOS a lone tap can be lost while the engine wakes up.
  // iOS has one fixed length (about 0.4 s).
  buzz: () => {
    if (enabled) Vibration.vibrate(150);
  },
  thump: () => {
    if (isAndroid) {
      Vibration.vibrate(70);
      return;
    }
    const hit = () => run((h) => h.impactAsync(h.ImpactFeedbackStyle.Heavy));
    hit();
    for (let i = 1; i < THUMP_HITS; i++) setTimeout(hit, i * THUMP_GAP_MS);
  },
  tap: () => run((h) => h.impactAsync(h.ImpactFeedbackStyle.Light)),
  medium: () => run((h) => h.impactAsync(h.ImpactFeedbackStyle.Medium)),
  tick: () => run((h) => h.selectionAsync()),
  selection: () => run((h) => h.selectionAsync()),
  // celebratory rising two-pulse
  success: () => {
    if (isAndroid) {
      run((h) => h.impactAsync(h.ImpactFeedbackStyle.Medium));
      setTimeout(() => run((h) => h.impactAsync(h.ImpactFeedbackStyle.Heavy)), 90);
    } else {
      run((h) => h.notificationAsync(h.NotificationFeedbackType.Success));
    }
  },
  // firm "careful" double thud
  warning: () => {
    if (isAndroid) {
      run((h) => h.impactAsync(h.ImpactFeedbackStyle.Heavy));
      setTimeout(() => run((h) => h.impactAsync(h.ImpactFeedbackStyle.Heavy)), 110);
    } else {
      run((h) => h.notificationAsync(h.NotificationFeedbackType.Warning));
    }
  },
  // three sharp hits
  error: () => {
    if (isAndroid) {
      run((h) => h.impactAsync(h.ImpactFeedbackStyle.Heavy));
      setTimeout(() => run((h) => h.impactAsync(h.ImpactFeedbackStyle.Heavy)), 80);
      setTimeout(() => run((h) => h.impactAsync(h.ImpactFeedbackStyle.Heavy)), 160);
    } else {
      run((h) => h.notificationAsync(h.NotificationFeedbackType.Error));
    }
  },
};

export type HapticKind = keyof typeof haptics;
