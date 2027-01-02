/**
 * The lifts the person's plan and injury note say no to (lib/ruledOut), for a
 * swap list. `phaseId` = the phase being built; without one, the phase that is
 * on today. Empty when nothing is ruled out, or when it is not known: no
 * session, no signal.
 *
 * Read while the screen behind a list is open, like the equipment (useKit), so
 * the list does not change under a finger.
 */
import { useEffect, useMemo, useState } from 'react';
import { useSupabaseClient, isSupabaseConfigured } from '@/lib/supabase';
import { useClerkUser } from '@/hooks/useClerkUser';
import { useIsGuestSession } from '@/lib/guestMode';
import { loadProfileRow } from '@/lib/profileReads';
import { loadActiveProgram, peekActiveProgram, type ActiveProgram } from '@/lib/programData';
import { phaseFor } from '@/lib/phasePick';
import { peek } from '@/lib/screenCache';
import { type Rule, rulesFrom } from '@/lib/ruledOut';

type Profile = Record<string, unknown> | null | undefined;

/** One text, so the same words give the same rules object. A line each: a "no" never runs into the next text. */
function wordsOf(profile: Profile, program: ActiveProgram | null | undefined, phaseId?: string): string {
  const phase = phaseId
    ? program?.phases.find((p) => p.id === phaseId)
    : phaseFor(program ?? null, program?.currentPhaseSeq ?? null);
  const note = profile?.injury_notes;
  return [phase?.training_directive, phase?.training_block?.note, typeof note === 'string' ? note : null]
    .filter(Boolean).join('\n');
}

export function useRuledOut(enabled: boolean, phaseId?: string, refreshKey?: unknown): Rule[] {
  const supabase = useSupabaseClient();
  const { user } = useClerkUser();
  const isGuest = useIsGuestSession();
  const userId = isGuest ? null : (user?.id ?? null);
  // Kept with its account: after a switch the last person's words are never used.
  const [read, setRead] = useState<{ userId: string; words: string } | null>(null);

  useEffect(() => {
    if (!enabled || !userId || !isSupabaseConfigured) return;
    let cancelled = false;
    Promise.all([loadProfileRow(supabase, userId), loadActiveProgram(supabase, userId)])
      .then(([profile, program]) => { if (!cancelled) setRead({ userId, words: wordsOf(profile, program, phaseId) }); })
      .catch(() => { /* offline: what we had stands */ });
    return () => { cancelled = true; };
  }, [enabled, userId, phaseId, refreshKey]);

  const words = read && read.userId === userId
    ? read.words
    : userId ? wordsOf(peek<Profile>(`profile:${userId}`), peekActiveProgram(userId), phaseId) : '';
  return useMemo(() => rulesFrom([words]), [words]);
}
