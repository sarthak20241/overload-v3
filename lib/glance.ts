/**
 * The app's door to its phone widgets and the live workout card
 * (modules/glance, targets/widget). iOS only, and only in a binary built with
 * them: everywhere else each call does nothing.
 */
import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';
import { withWorkoutDone, type WidgetFuel, type WidgetLive, type WidgetNote, type WidgetQuick, type WidgetTraining } from '@/lib/widgetData';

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

/** A tap on a food button of a widget that the app has not handled yet. */
export interface FoodPress {
  /** A fresh uuid for each tap: the send of something said gets it, so a tap logs once. */
  id: string;
  kind: 'undo' | 'voice';
  /** JSON: a FoodUndo (lib/foodGlance.ts) or a WidgetClip. */
  payload: string;
  /** Seconds since 1970. */
  at: number;
}

/** What was said into the widget's mic. */
export interface WidgetClip { path: string; voicedMs: number }

export const clipUri = (press: FoodPress) => `file://${(JSON.parse(press.payload) as WidgetClip).path}`;

interface GlanceNative {
  setWidgets(json: string): void;
  getWidgets(): string | null;
  syncCard(json: string, afterLog: string | null): Promise<boolean>;
  endCard(): Promise<void>;
  pendingActions(): CardAction[];
  ack(id: string): void;
  pendingFood(): FoodPress[];
  ackFood(id: string): void;
  foodSaid(kind: string, text: string, sub: string): void;
  addListener(event: 'onAction' | 'onFood', cb: () => void): { remove(): void };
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
  quick?: WidgetQuick | null;
  note?: WidgetNote | null;
}

// One object for all widgets. Each screen changes its own part; the native side
// draws again only when the text of the whole is new. Read again each time: a tap
// on a widget's button changes it too (targets/widget/_shared/FoodIntents.swift).
function held(n: GlanceNative): WidgetData {
  try {
    return JSON.parse(n.getWidgets() ?? '{}') as WidgetData;
  } catch {
    return {};
  }
}

export function updateWidgets(part: WidgetData): void {
  const n = load();
  if (n) n.setWidgets(JSON.stringify({ ...held(n), ...part }));
}

/** A screen's numbers for today. Not while a food button's tap is on its way to the
 *  diary: an Undo is off the widget's number already, and not yet off the screen's. */
export function updateWidgetFuel(fuel: WidgetFuel): void {
  const n = load();
  if (n && n.pendingFood().length === 0) updateWidgets({ fuel });
}

export function updateWidgetQuick(part: Partial<WidgetQuick>): void {
  const n = load();
  if (n) updateWidgets({ quick: { mic: false, camera: false, ...held(n).quick, ...part } });
}

export const widgetFuel = (): WidgetFuel | null => { const n = load(); return (n && held(n).fuel) ?? null; };

/** A workout was saved: the widgets say so at once. */
export function widgetWorkoutDone(workout: Parameters<typeof withWorkoutDone>[1]): void {
  const n = load();
  const training = n && held(n).training;
  if (training) updateWidgets({ training: withWorkoutDone(training, workout, new Date()) });
}

/** Sign-out: the next person on this phone must not see the last one's day, or keep their voice. */
export function clearWidgets(deleteClip: (uri: string) => void): void {
  for (const p of foodButtons.pending()) {
    if (p.kind === 'voice') deleteClip(clipUri(p));
    foodButtons.ack(p.id);
  }
  updateWidgets({ fuel: null, training: null, live: null, quick: null, note: null });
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
