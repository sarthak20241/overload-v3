/**
 * A text box that shows the words as the user talks.
 *
 *   const draft = useMicDraft(text, setText, { max: 500 });
 *   <TextInput value={draft.value} onChangeText={draft.onChangeText} ... />
 *   <MicButton onLive={draft.onLive} onText={draft.onText} ... />
 *
 * The draft is only shown, never stored in the screen's text: the screen's
 * `text` stays what the user typed until the mic is done, so nothing half
 * heard can be sent, and the final words go in once (lib/liveWords.ts).
 */
import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { insertTranscript } from '@/lib/voiceInput';
import { boxWithDraft, draftIsFull, LIVE_COPY } from '@/lib/liveWords';
import { useToast } from '@/components/ui/Toast';

export function useMicDraft(
  text: string,
  setText: Dispatch<SetStateAction<string>>,
  opts: {
    /** The box's own character limit. */
    max?: number;
    /** A one-line box shows the end of a long draft; about this many letters fit. */
    tail?: number;
  } = {},
) {
  const { max, tail = 170 } = opts;
  const [live, setLive] = useState<string | null>(null);
  const liveRef = useRef(live);
  const onLive = useCallback((words: string | null) => {
    liveRef.current = words;
    setLive(words);
  }, []);
  // Told once per clip: past the limit the box stops moving while they talk.
  const toast = useToast();
  const full = draftIsFull(text, live, max);
  useEffect(() => {
    if (full) toast.show({ type: 'info', text: LIVE_COPY.full, durationMs: 4000 });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when it fills up
  }, [full]);
  const onText = useCallback((said: string) => setText((prev) => insertTranscript(prev, said, max)), [setText, max]);
  // While the draft shows, the box holds our words, not the user's: an edit
  // would write the half-heard draft into their text.
  const onChangeText = useCallback((t: string) => {
    if (!liveRef.current) setText(t);
  }, [setText]);
  return {
    value: boxWithDraft(text, live, { max, tail }),
    onChangeText,
    onLive,
    onText,
    /** Words are on screen that are not in `text` yet. */
    drafting: !!live,
  };
}
