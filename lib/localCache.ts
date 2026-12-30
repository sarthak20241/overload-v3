/**
 * Stale-while-revalidate read cache for signed-in screens.
 *
 * Each main screen reads its last-known data from here synchronously (after a
 * one-time hydrate) so it renders instantly and keeps working with no signal,
 * then revalidates against Supabase in the background. On a network failure the
 * screen keeps the cached data instead of blanking or hanging.
 *
 * Server-authoritative: a successful revalidate overwrites the cached entity
 * wholesale (unlike the guest store, reads have no local writes to preserve).
 * Keyed per Clerk user so accounts never see each other's data on one device.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

export type CacheEntity =
  | 'routines'
  | 'exercises'
  | 'catalog'
  /** Catalog + own exercises with ids and swap tags (useSwapCatalog). */
  | 'swapCatalog'
  | 'dashboardWorkouts'
  | 'historyWorkouts'
  /** History's older months, beside the 90 days above (a year in one entry is big). */
  | 'historyYearWorkouts'
  | 'analyticsWorkouts'
  | 'profileXp'
  | 'profile'
  | 'prevPerf'
  | 'nutritionTargets'
  | 'dayNutrition'
  | 'activeProgram'
  | 'todayPick'
  /** Today's own workout from Drona (planned_days.workout), beside todayPick. */
  | 'todayPlan'
  | 'foodHistory'
  /** The days the Analytics nutrition card showed last. */
  | 'nutritionTrend';

const ENTITIES: CacheEntity[] = [
  'routines',
  'exercises',
  'catalog',
  'swapCatalog',
  'dashboardWorkouts',
  'historyWorkouts',
  'historyYearWorkouts',
  'analyticsWorkouts',
  'profileXp',
  'profile',
  'prevPerf',
  'nutritionTargets',
  'dayNutrition',
  'activeProgram',
  'todayPick',
  'todayPlan',
  'foodHistory',
  'nutritionTrend',
];
const KEY = (entity: CacheEntity, userId: string) => `cache_${entity}_v1::${userId}`;

const _mem: Record<string, unknown> = {};
const _hydrated: Record<string, boolean> = {};

/** Last-known cached value for an entity, or null if nothing is cached yet. */
export function readCache<T>(entity: CacheEntity, userId: string | null | undefined): T | null {
  if (!userId) return null;
  const k = KEY(entity, userId);
  return k in _mem ? (_mem[k] as T) : null;
}

/** Overwrite the cached value for an entity (fire-and-forget persist). */
export function writeCache<T>(entity: CacheEntity, userId: string | null | undefined, data: T): void {
  if (!userId) return;
  const k = KEY(entity, userId);
  _mem[k] = data;
  AsyncStorage.setItem(k, JSON.stringify(data)).catch(() => {});
}

/**
 * What the dashboard paints from. hydrateCache reads these first, and a caller
 * that names its entities waits for those alone: the 180 days of Analytics
 * workouts, History and the two catalogs are big to parse, and the first
 * screen needs none of them.
 */
export const FIRST_SCREEN_ENTITIES: CacheEntity[] = [
  'dashboardWorkouts',
  'profileXp',
  'profile',
  'routines',
  'exercises',
  'activeProgram',
  'todayPick',
  'todayPlan',
  'nutritionTargets',
  'dayNutrition',
];

const _loads: Record<string, Promise<void>> = {};
// Bumped by clearUserCache: a read begun before it must not write after it.
const _gen: Record<string, number> = {};
const _stats: Record<string, { first_ms: number | null; all_ms: number | null }> = {};

/** One entity from disk into memory. One read per key, however many callers. */
function loadEntity(entity: CacheEntity, userId: string): Promise<void> {
  const k = KEY(entity, userId);
  if (!_loads[k]) {
    const gen = _gen[userId] ?? 0;
    _loads[k] = (async () => {
      try {
        const raw = await AsyncStorage.getItem(k);
        // Not after a sign-out cleared this key in the middle of the read.
        if ((_gen[userId] ?? 0) !== gen) return;
        // Don't clobber a value written in memory before hydration finished.
        if (raw != null && !(k in _mem)) _mem[k] = JSON.parse(raw);
      } catch {
        // corrupt / missing → leave unset
      }
    })();
  }
  return _loads[k];
}

const _all: Record<string, Promise<void>> = {};

/** Every entity: the first screen's, then (one turn later) the rest. */
function loadAll(userId: string): Promise<void> {
  if (!_all[userId]) {
    const began = Date.now();
    const stats = (_stats[userId] = { first_ms: null, all_ms: null } as { first_ms: number | null; all_ms: number | null });
    const first = Promise.all(FIRST_SCREEN_ENTITIES.map((e) => loadEntity(e, userId))).then(() => {
      stats.first_ms = Date.now() - began;
    });
    const mine = (_all[userId] = first
      // A turn of the event loop, so the first screen paints before the big parses.
      .then(() => new Promise<void>((resolve) => setTimeout(resolve, 0)))
      .then(() => Promise.all(
        ENTITIES.filter((e) => !FIRST_SCREEN_ENTITIES.includes(e)).map((e) => loadEntity(e, userId)),
      ))
      .then(() => {
        // Not after a sign-out cleared this user in the middle of the read.
        if (_all[userId] !== mine) return;
        stats.all_ms = Date.now() - began;
        _hydrated[userId] = true;
      }));
  }
  return _all[userId];
}

/**
 * Load a user's cached entities from disk into memory. Call (and await) before
 * the first synchronous readCache so an offline cold start has data.
 * Idempotent; only the first call per user hits disk. With `only`, the wait
 * ends when those entities are in memory (the rest keep loading).
 */
export async function hydrateCache(
  userId: string | null | undefined,
  only?: CacheEntity[],
): Promise<void> {
  if (!userId || _hydrated[userId]) return;
  const all = loadAll(userId);
  if (only) await Promise.all(only.map((e) => loadEntity(e, userId)));
  else await all;
}

/** How long the disk read took this launch: the first screen's part, and all. */
export function hydrateStats(userId: string | null | undefined): { first_ms: number | null; all_ms: number | null } | null {
  return userId ? _stats[userId] ?? null : null;
}

/**
 * Remove a workout id from every workout-list cache (dashboard/history/
 * analytics) so deleting it doesn't resurrect the row (and its derived stats)
 * the next time those screens paint from cache offline.
 */
export function evictWorkoutFromCaches(
  userId: string | null | undefined,
  workoutId: string,
): void {
  if (!userId) return;
  const entities: CacheEntity[] = ['dashboardWorkouts', 'historyWorkouts', 'historyYearWorkouts', 'analyticsWorkouts'];
  for (const entity of entities) {
    const cached = readCache<any[]>(entity, userId);
    if (cached) writeCache(entity, userId, cached.filter((w) => w?.id !== workoutId));
  }
}

/** Drop a user's cache from memory + disk (e.g. on sign-out / account switch). */
export async function clearUserCache(userId: string | null | undefined): Promise<void> {
  if (!userId) return;
  _hydrated[userId] = false;
  delete _all[userId];
  _gen[userId] = (_gen[userId] ?? 0) + 1;
  delete _stats[userId];
  for (const entity of ENTITIES) delete _loads[KEY(entity, userId)];
  await Promise.all(
    ENTITIES.map(async (entity) => {
      const k = KEY(entity, userId);
      delete _mem[k];
      try {
        await AsyncStorage.removeItem(k);
      } catch {
        // ignore
      }
    }),
  );
}
