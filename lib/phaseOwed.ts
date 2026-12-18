/**
 * The note that this account's phase 1 is still to be built (lib/signupNext.ts
 * has the rules). Set when sign-up saves the program, cleared when phase 1's
 * routines are saved. On this phone only: after a reinstall the dashboard's
 * "Build phase 1" card (components/program/BuildSplitPrompt) asks instead.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

const key = (userId: string) => `overload.phase1_owed.${userId}`;

// Accounts whose build was opened since the app started.
const sent = new Set<string>();

export async function markPhaseOwed(userId: string | null | undefined): Promise<void> {
  if (!userId) return;
  try { await AsyncStorage.setItem(key(userId), '1'); } catch { /* the dashboard card still asks */ }
}

export async function readPhaseOwed(userId: string): Promise<boolean> {
  try { return (await AsyncStorage.getItem(key(userId))) === '1'; } catch { return false; }
}

export async function clearPhaseOwed(userId: string | null | undefined): Promise<void> {
  if (!userId) return;
  try { await AsyncStorage.removeItem(key(userId)); } catch { /* the Goal screen clears it on its next read */ }
}

export function markOwedBuildSent(userId: string | null | undefined): void {
  if (userId) sent.add(userId);
}

export function owedBuildSent(userId: string | null | undefined): boolean {
  return !!userId && sent.has(userId);
}
