/** When this account was last asked for feedback, or sent some. On this phone. */
import AsyncStorage from '@react-native-async-storage/async-storage';

const key = (userId: string) => `overload.feedback.v1.${userId}`;

/** A failed read answers "just now": better no ask than one on every open. */
export async function readFeedbackAt(userId: string): Promise<number | null> {
  try {
    const raw = await AsyncStorage.getItem(key(userId));
    const at = raw ? Number(raw) : null;
    return at != null && Number.isFinite(at) ? at : null;
  } catch {
    return Date.now();
  }
}

export async function writeFeedbackAt(userId: string, at = Date.now()): Promise<void> {
  try {
    await AsyncStorage.setItem(key(userId), String(at));
  } catch {
    // Worst case they are asked once more.
  }
}
