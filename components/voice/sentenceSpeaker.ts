/**
 * Drona's streaming voice (lib/speakerCore.ts) with the real voice file
 * calls: Google's voice through the speak function (lib/voiceTts.ts).
 */
import { createSentenceSpeaker as createCore, stopAllSpeakers, type SpeakerAudio, type SpeakerSpeech } from '@/lib/speakerCore';
import { deleteSpeech, speechFile } from '@/lib/voiceTts';

export { stopAllSpeakers };

export function createSentenceSpeaker(deps: {
  audio: unknown;
  speech: unknown;
  onSpeaking?: () => void;
  onFinished?: () => void;
}) {
  return createCore({
    audio: (deps.audio ?? null) as SpeakerAudio | null,
    speech: (deps.speech ?? null) as SpeakerSpeech | null,
    fetchFile: speechFile,
    deleteFile: deleteSpeech,
    onSpeaking: deps.onSpeaking,
    onFinished: deps.onFinished,
  });
}
