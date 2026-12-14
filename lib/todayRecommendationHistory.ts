import type { SupabaseClient } from '@supabase/supabase-js';
import type { RecommendationSnapshot } from '../supabase/functions/_shared/todayRecommendationHistory';

export type RecommendationVisit = {
  userId: string;
  day: string;
  snapshot: RecommendationSnapshot;
};

type ClientEvent = 'seen' | 'opened' | 'started';
const known = new Set<string>();

export async function recordRecommendationVisit(db: SupabaseClient, visit: RecommendationVisit, event: ClientEvent) {
  const { userId, day, snapshot } = visit;
  const key = JSON.stringify([userId, day, event, snapshot]);
  if (known.has(key)) return;
  if (known.size >= 128) known.delete(known.values().next().value!);
  known.add(key);
  try {
    const { error } = await db.from('today_recommendation_history').upsert(
      { user_id: userId, day, event, snapshot },
      { onConflict: 'user_id,day,event,fingerprint', ignoreDuplicates: true },
    );
    if (!error) return;
  } catch {
    // Network or a database rollout must never block Today or a workout.
  }
  known.delete(key);
}

// Tie Start to the exact card that opened the preview, and consume only when
// WorkoutProvider actually starts a new session (not when navigation is requested).
let pending: { visit: RecommendationVisit; routineId: string; expires: number } | null = null;
export function armRecommendationStart(visit: RecommendationVisit | null, routineId: string) {
  pending = visit ? { visit, routineId, expires: Date.now() + 30_000 } : null;
}
export function consumeRecommendationStart(source: string, routineId: string, ownerId: string | null) {
  const current = pending;
  pending = null;
  if (!current || (source !== 'today_card' && source !== 'widget') || current.routineId !== routineId ||
      current.visit.userId !== ownerId || current.expires < Date.now()) return null;
  return current.visit;
}
