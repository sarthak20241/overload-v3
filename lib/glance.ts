/**
 * The app's door to its phone widgets and the live workout card
 * (modules/glance, targets/widget). iOS only, and only in a binary built with
 * them: everywhere else each call does nothing.
 */
import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';
import { withWorkoutDone, type WidgetFuel, type WidgetLive, type WidgetTraining } from '@/lib/widgetData';

/** A press on a button of the card that the app has not handled yet. */
export interface CardAction {
  id: string;
  kind: 'log' | 'reps' | 'restAdd' | 'restSkip' | 'next';
  sessionId: string;
  setKey: string;
  value: number;
  /** Seconds since 1970. */
  at: number;
}

interface GlanceNative {
  setWidgets(json: string): void;
  getWidgets(): string | null;
  syncCard(json: string, afterLog: string | null): Promise<boolean>;
  endCard(): Promise<void>;
  pendingActions(): CardAction[];
  ack(id: string): void;
  addListener(event: 'onAction', cb: () => void): { remove(): void };
}

let native: GlanceNative | null | undefined;
function load(): GlanceNative | null {
  if (native === undefined) {
    native = Platform.OS === 'ios' ? requireOptionalNativeModule<GlanceNative>('Glance') : null;
  }
  return native;
}

/** This binary has the widgets and the card. */
export const glanceAvailable = () => load() != null;

interface WidgetData {
  theme?: string;
  fuel?: WidgetFuel | null;
  training?: WidgetTraining | null;
  live?: WidgetLive | null;
}

// One object for all widgets. Each screen changes its own part; the native side
// draws again only when the text of the whole is new.
let data: WidgetData | null = null;

function held(n: GlanceNative): WidgetData {
  try {
    data ??= JSON.parse(n.getWidgets() ?? '{}') as WidgetData;
  } catch {
    data = {};
  }
  return data;
}

export function updateWidgets(part: WidgetData): void {
  const n = load();
  if (!n) return;
  data = { ...held(n), ...part };
  n.setWidgets(JSON.stringify(data));
}

/** A workout was saved: the widgets say so at once. */
export function widgetWorkoutDone(workout: Parameters<typeof withWorkoutDone>[1]): void {
  const n = load();
  const training = n && held(n).training;
  if (training) updateWidgets({ training: withWorkoutDone(training, workout, new Date()) });
}

/** Sign-out: the next person on this phone must not see the last one's day. */
export function clearWidgets(): void {
  updateWidgets({ fuel: null, training: null, live: null });
}

export const card = {
  sync: async (json: string, afterLog: string | null) => (await load()?.syncCard(json, afterLog).catch(() => false)) ?? true,
  end: async () => { await load()?.endCard().catch(() => {}); },
  pending: (): CardAction[] => load()?.pendingActions() ?? [],
  ack: (id: string) => load()?.ack(id),
  onAction: (cb: () => void): (() => void) => {
    const sub = load()?.addListener('onAction', cb);
    return () => sub?.remove();
  },
};
