/**
 * The app's door to its phone widgets and the live workout card
 * (modules/glance, targets/widget), in a binary built with them: everywhere else
 * each call does nothing.
 */
import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';
import { withWaiting } from '@/lib/foodGlance';
import { withWorkoutDone, type WidgetFuel, type WidgetLive, type WidgetNote, type WidgetQuick, type WidgetTraining } from '@/lib/widgetData';
import { tr } from './i18n.ts';

/** A press on a button of the card that the app has not handled yet. */
export interface CardAction {
  id: string;
  kind: 'log' | 'reps' | 'restAdd' | 'next';
  sessionId: string;
  setKey: string;
  value: number;
  /** Seconds since 1970. */
  at: number;
}

/** A tap on a food button of a widget that the app has not handled yet. */
export interface FoodPress {
  /** A fresh uuid for each tap: the send of something said gets it, so a tap logs once. */
  id: string;
  kind: 'undo' | 'voice' | 'fault';
  /** JSON: a FoodUndo (lib/foodGlance.ts), a WidgetClip or a MicFault. */
  payload: string;
  /** Seconds since 1970. */
  at: number;
}

/** What was said into the widget's mic. */
export interface WidgetClip { path: string; voicedMs: number }

/** Why the widget's mic did not start: the step that failed and the error iOS gave. */
export interface MicFault { step: string; code: number; domain: string; otherAudio: boolean }

/** The file is sent and then deleted, so it must be one the widget's mic made (FoodIntents.swift, FoodVoiceService.kt). Throws when it is not. */
export function clipUri(press: FoodPress): string {
  const { path } = JSON.parse(press.payload) as WidgetClip;
  // A whole path, with no step up: the temp folder's own food file and no other.
  if (!/^\/(?:.*\/)?tmp\/food-[\w-]+\.m4a$/.test(path) || path.split('/').includes('..')) throw new Error('not a widget clip');
  return `file://${path}`;
}

interface GlanceNative {
  mergeWidgets(parts: string): void;
  getWidgets(): string | null;
  homeWidgets(): Promise<string[] | null>;
  syncCard(json: string, afterLog: string | null): Promise<boolean>;
  endCard(): Promise<void>;
  pendingActions(): CardAction[];
  ack(id: string): void;
  pendingFood(): FoodPress[];
  ackFood(id: string): void;
  foodSaid(kind: string, text: string, sub: string): void;
  /** Android only, all four. */
  setRestNote?(json: string | null): Promise<void>;
  canPin?(): Promise<boolean>;
  pin?(kind: string): Promise<boolean>;
  taskDone?(run: string): void;
  addListener(event: 'onAction' | 'onFood', cb: () => void): { remove(): void };
}

let native: GlanceNative | null | undefined;
function load(): GlanceNative | null {
  if (native === undefined) {
    native = Platform.OS === 'ios' || Platform.OS === 'android' ? requireOptionalNativeModule<GlanceNative>('Glance') : null;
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
  quick?: WidgetQuick | null;
  note?: WidgetNote | null;
}

// One object for all widgets. Each screen sends its own part, and the native side puts
// it in: a tap on a widget's button changes the object too, also between two lines of
// this file (targets/widget/_shared/FoodIntents.swift).
function held(n: GlanceNative): WidgetData {
  try {
    return JSON.parse(n.getWidgets() ?? '{}') as WidgetData;
  } catch {
    return {};
  }
}

export function updateWidgets(part: WidgetData): void {
  load()?.mergeWidgets(JSON.stringify(part));
}

/** A screen's numbers for today, less an Undo on the widget that the diary does not have yet. */
export function updateWidgetFuel(fuel: WidgetFuel): void {
  updateWidgets({ fuel: { ...fuel, eaten: withWaiting(fuel.eaten, foodButtons.pending(), fuel.day) } });
}

export function updateWidgetQuick(part: Partial<WidgetQuick>): void {
  const n = load();
  if (n) updateWidgets({ quick: { mic: false, camera: false, ...held(n).quick, ...part } });
}

export const widgetFuel = (): WidgetFuel | null => { const n = load(); return (n && held(n).fuel) ?? null; };

export const widgetTraining = (): WidgetTraining | null => { const n = load(); return (n && held(n).training) ?? null; };

/** Our widgets on this phone, each as "fuel systemMedium". Null: not known. */
export const homeWidgets = async (): Promise<string[] | null> => (await load()?.homeWidgets().catch(() => null)) ?? null;

/** Android: this Home Screen lets an app ask to put a widget on it. */
export const canPinWidget = async (): Promise<boolean> => (await load()?.canPin?.().catch(() => false)) ?? false;

/** The Home Screen asks the person; true when it could. Whether they said yes shows in homeWidgets(). */
export const pinWidget = async (kind: string): Promise<boolean> => (await load()?.pin?.(kind).catch(() => false)) ?? false;

/** Android: the presses of this run are done (lib/glanceTask), so the phone may rest again. */
export const glanceTaskDone = (run: string) => load()?.taskDone?.(run);

/** What the food widgets show now. */
export const widgetQuick = (): WidgetQuick | null => { const n = load(); return (n && held(n).quick) ?? null; };

/** A workout was saved: the widgets say so at once. */
export function widgetWorkoutDone(workout: Parameters<typeof withWorkoutDone>[1]): void {
  const n = load();
  const training = n && held(n).training;
  if (training) updateWidgets({ training: withWorkoutDone(training, workout, new Date()) });
}

/** Sign-out: the next person on this phone must not see the last one's day, or keep their voice. */
export function clearWidgets(deleteClip: (uri: string) => void): void {
  for (const p of foodButtons.pending()) {
    try {
      if (p.kind === 'voice') deleteClip(clipUri(p));
    } catch { /* A tap that can not be read must not keep the rest here. */ }
    foodButtons.ack(p.id);
  }
  updateWidgets({ fuel: null, training: null, live: null, quick: null, note: null });
  // Their voice is gone, so no answer comes: the widget's mic must not go on "thinking".
  foodButtons.said({ kind: 'failed', text: tr('You are signed out'), sub: tr('Tap to sign in'), until: 0 });
  void card.end(); // A workout that still runs is kept; its card comes back with the next set.
}

export const card = {
  sync: async (json: string, afterLog: string | null) => (await load()?.syncCard(json, afterLog).catch(() => false)) ?? true,
  end: async () => { await load()?.endCard().catch(() => {}); },
  /** Android: the words for the end of the rest; null takes them away. */
  restNote: async (note: { atMs: number; title: string; body: string } | null) => {
    await load()?.setRestNote?.(note && JSON.stringify(note)).catch(() => {});
  },
  pending: (): CardAction[] => load()?.pendingActions() ?? [],
  ack: (id: string) => load()?.ack(id),
  onAction: (cb: () => void): (() => void) => {
    const sub = load()?.addListener('onAction', cb);
    return () => sub?.remove();
  },
};

/** The food buttons on the widgets. */
export const foodButtons = {
  pending: (): FoodPress[] => load()?.pendingFood() ?? [],
  ack: (id: string) => load()?.ackFood(id),
  /** The answer to what was said: frees the mic, and the live card shows it. */
  said: (note: WidgetNote) => load()?.foodSaid(note.kind, note.text, note.sub),
  onPress: (cb: () => void): (() => void) => {
    const sub = load()?.addListener('onFood', cb);
    return () => sub?.remove();
  },
};
