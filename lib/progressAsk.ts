/**
 * When the app asks for a progress photo, and in which words.
 *
 *  goal     the before photo. Once for everyone who has no photo yet, with or without a
 *           plan, and once per new plan. Never twice in two weeks. A new account sees it
 *           as the first popup, right after the dashboard guide (PhotoAsk `first`).
 *  due      four weeks since the last one. Only for a person who has photos,
 *           and two times at most until they add another.
 *  weigh-in one line after a weigh-in, every two weeks at most, and three times
 *           at most until they add a photo.
 *
 * Pure, so lib/progressAsk.test.ts runs it. What was asked is kept per account
 * on the phone (lib/progressPhotoStore readAsks / writeAsks).
 */
import { dayNumber, gapText, type ProgressPhoto } from './progressPhotos';
import { tr } from './i18n.ts';

export const DUE_DAYS = 28;
/** Between two "due" asks, and between two weigh-in lines. */
export const GAP_DAYS = 14;
export const MAX_DUE = 2;
export const MAX_WEIGH_IN = 3;
/** A plan older than this did not just start. */
export const GOAL_START_DAYS = 14;

/** How often we asked since the newest photo (null: they had none). */
interface Count { photo: string | null; day: string; times: number }
/** `goal`: the plan it was asked for ('none' without one). `goalDay`: when. */
export interface Asks { goal?: string; goalDay?: string; due?: Count; weighIn?: Count }
export type PhotoAskKind = 'goal' | 'due';

interface Facts {
  photos: ProgressPhoto[];
  asks: Asks;
  /** Their local day, YYYY-MM-DD. */
  today: string;
}

const localDay = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const newest = (photos: ProgressPhoto[]) => photos.reduce<ProgressPhoto | null>((a, p) => (!a || p.addedAt > a.addedAt ? p : a), null);
const lastDay = (photos: ProgressPhoto[]) => photos.reduce((a, p) => (p.day > a ? p.day : a), '');
const daysSince = (day: string, today: string) => dayNumber(today) - dayNumber(day);

/** Days since they last did something here: an old photo added today counts as today. */
function quietDays({ photos, today }: Facts): number {
  const last = newest(photos);
  if (!last) return Infinity;
  const added = localDay(last.addedAt);
  const taken = lastDay(photos);
  return daysSince(added > taken ? added : taken, today);
}

const spent = (c: Count | undefined, f: Facts, max: number): boolean =>
  !!c && (daysSince(c.day, f.today) < GAP_DAYS || (c.photo === (newest(f.photos)?.id ?? null) && c.times >= max));

const counted = (c: Count | undefined, f: Facts): Count => {
  const photo = newest(f.photos)?.id ?? null;
  return { photo, day: f.today, times: c && c.photo === photo ? c.times + 1 : 1 };
};

/** The popup for the dashboard, if one is due today. */
export function photoAsk(f: Facts & { program: { id: string; startDate: string } | null }): PhotoAskKind | null {
  const quiet = quietDays(f);
  const { program } = f;
  if (f.photos.length === 0 && !f.asks.goal) return 'goal';
  const justAsked = !!f.asks.goalDay && daysSince(f.asks.goalDay, f.today) < GAP_DAYS;
  if (program && !justAsked && f.asks.goal !== program.id && daysSince(program.startDate, f.today) < GOAL_START_DAYS && quiet >= GAP_DAYS) return 'goal';
  if (f.photos.length > 0 && quiet >= DUE_DAYS && !spent(f.asks.due, f, MAX_DUE)) return 'due';
  return null;
}

/** Whether "add a photo" may stand beside this weigh-in. */
export const weighInAsk = (f: Facts): boolean => quietDays(f) >= GAP_DAYS && !spent(f.asks.weighIn, f, MAX_WEIGH_IN);

/** The asks after one was shown. The goal's ask also counts as a "due" one: never both for the same photo in a row. */
export function asked(kind: PhotoAskKind | 'weighIn', f: Facts, programId?: string): Asks {
  if (kind === 'weighIn') return { ...f.asks, weighIn: counted(f.asks.weighIn, f) };
  const due = f.photos.length > 0 ? counted(f.asks.due, f) : f.asks.due;
  return { ...f.asks, due, ...(kind === 'goal' ? { goal: programId ?? 'none', goalDay: f.today } : {}) };
}

/** Said only while there is no photo yet: later a person can sync them, and let their own AI see them. */
export const PRIVATE_LINE = tr('Saved on your phone. Only for your eyes.');

/** Few words: the picture on the card says the rest. `saved`: the small line about where a
 *  before photo goes. With photos already there it leaves out "only for your eyes": they can
 *  be synced, and shared with the person's own AI. */
export function photoAskWords(kind: PhotoAskKind, photos: ProgressPhoto[], today: string): { title: string; line: string; saved: string | null } {
  if (kind === 'goal') return { title: tr('Your before photo'), line: tr("You'll want it later."), saved: photos.length ? tr('Saved on your phone.') : PRIVATE_LINE };
  return { title: tr('{photos} later', { photos: gapText(lastDay(photos), today) }), line: tr('See what changed.'), saved: null };
}
