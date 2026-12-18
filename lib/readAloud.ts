/**
 * Read-aloud in Drona AI chat: which reply is read, and when it is silenced.
 *
 * Only a reply that starts arriving while the user is there is read, as it
 * streams (components/voice/ReadAloudToggle feeds it to the streaming voice).
 * A reply already on screen is never read: the chat opening, a saved chat
 * loading, or read-aloud being turned on. Stop, an error or the mic silence a
 * reply once, and it stays silent. A new question stops the old voice.
 *
 * No imports, so Deno tests it (lib/readAloud.test.ts).
 */

export interface ReadAloudState {
  /** The reply seen arriving (loading) while read-aloud was on. */
  liveId: string | null;
  /** Replies not to read: silenced, or on screen when it was turned on. */
  skipped: Set<string>;
}

export function readAloudStart(): ReadAloudState {
  return { liveId: null, skipped: new Set() };
}

/** Turning it on reads the next reply, not the one on screen. */
export function readAloudTurnedOn(st: ReadAloudState, lastId: string | null | undefined) {
  if (lastId) skip(st, lastId);
}

function skip(st: ReadAloudState, id: string) {
  st.skipped.add(id);
  // A session's worth: the oldest go first.
  if (st.skipped.size > 50) st.skipped.delete(st.skipped.values().next().value as string);
}

export function readAloudStep(
  st: ReadAloudState,
  p: { on: boolean; loading: boolean; lastId: string; lastRole: string; failed: boolean; micActive: boolean; stopped: boolean },
): 'restart' | 'feed' | 'reset' | 'none' {
  if (!p.on) return 'none';
  if (p.lastRole !== 'assistant') {
    // The user asked again while Drona's voice may still play: stop it, once.
    if (p.lastRole === 'user' && st.liveId !== null) {
      st.liveId = null;
      return 'reset';
    }
    return 'none';
  }
  if (st.skipped.has(p.lastId)) return 'none';
  // A reply counts only once it is seen arriving. A new one starts the
  // voice clean ('restart': reset, then feed), so nothing of the last reply
  // plays on or mixes into it.
  let fresh = false;
  if (p.loading && st.liveId !== p.lastId) {
    st.liveId = p.lastId;
    fresh = true;
  }
  if (st.liveId !== p.lastId) return 'none';
  if (p.stopped || p.micActive || (p.failed && !p.loading)) {
    skip(st, p.lastId);
    return 'reset';
  }
  return fresh ? 'restart' : 'feed';
}
