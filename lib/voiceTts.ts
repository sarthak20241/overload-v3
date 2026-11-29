/**
 * Talk mode's voice: one sentence of Drona's reply sent to the speak edge
 * function, its WAV written to the cache folder for expo-audio to play.
 *
 * Null for anything but a WAV back (busy, the day's cap, no network, an old
 * server): the talk screen then says that sentence with the phone's own
 * voice, so a talk never stops because the voice failed. An expired Clerk
 * token gets one retry with a fresh one, as every call does. The screen
 * deletes each file once it has played (deleteSpeech).
 */
import { File, Paths } from 'expo-file-system';
import { sendWithFreshTokenRetry } from '@/lib/authRetry';
import { getFreshSupabaseAccessToken, getSupabaseAccessToken } from '@/lib/supabase';
import { wavSeconds } from '@/lib/talkMode';

// expo/fetch reads the body as bytes natively (React Native's fetch would
// go through a Blob).
const expoFetch = require('expo/fetch').fetch as typeof globalThis.fetch;

/** A sentence takes about 3 s on Google's side; this leaves room for a slow
 *  connection, and past it the phone's voice is quicker anyway. */
const SPEAK_TIMEOUT_MS = 9000;

let seq = 0;

export async function speechFile(text: string, signal?: AbortSignal): Promise<{ uri: string; seconds: number } | null> {
  if (signal?.aborted) return null;
  const token = await getSupabaseAccessToken();
  if (!token) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SPEAK_TIMEOUT_MS);
  const onCancel = () => controller.abort();
  signal?.addEventListener('abort', onCancel, { once: true });
  try {
    const send = (t: string) =>
      expoFetch(`${process.env.EXPO_PUBLIC_SUPABASE_URL}/functions/v1/speak?forceFunctionRegion=us-east-1`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json', 'x-region': 'us-east-1' },
        body: JSON.stringify({ text }),
        signal: controller.signal,
      });
    const res = await sendWithFreshTokenRetry(send, token, getFreshSupabaseAccessToken);
    if (res.status !== 200 || !(res.headers.get('content-type') ?? '').includes('audio/wav')) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length < 44 || signal?.aborted) return null;
    const file = new File(Paths.cache, `talk-${Date.now()}-${seq++}.wav`);
    file.create({ overwrite: true });
    file.write(bytes);
    return { uri: file.uri, seconds: wavSeconds(bytes.length) };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onCancel);
  }
}

export function deleteSpeech(uri: string | null | undefined) {
  if (!uri) return;
  try {
    const f = new File(uri);
    if (f.exists) f.delete();
  } catch {
    // Already gone; the OS clears the cache folder on its own anyway.
  }
}
