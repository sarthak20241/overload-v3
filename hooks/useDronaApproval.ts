import { useCallback, useEffect, useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { DEFAULT_DRONA_APPROVAL_MODE, parseDronaApprovalMode, type DronaApprovalMode } from '@/lib/dronaApproval';

type Approval = { mode: DronaApprovalMode; revision: number; ready: boolean };

const INITIAL: Approval = { mode: DEFAULT_DRONA_APPROVAL_MODE, revision: 0, ready: false };
const accounts = new Map<string, Approval>();
const loads = new Map<string, Promise<void>>();
const writes = new Map<string, Promise<void>>();
const subscribers = new Set<() => void>();
const key = (userId: string) => `overload:drona-approval:${userId}`;

function subscribe(listener: () => void) {
  subscribers.add(listener);
  return () => { subscribers.delete(listener); };
}

function set(userId: string, approval: Approval) {
  accounts.set(userId, approval);
  subscribers.forEach((listener) => listener());
}

export function getDronaApproval(userId: string | null | undefined): Approval {
  return (userId && accounts.get(userId)) || INITIAL;
}

function hydrate(userId: string) {
  if (accounts.has(userId) || loads.has(userId)) return;
  const load = AsyncStorage.getItem(key(userId))
    .catch(() => null)
    .then((mode) => set(userId, { ...INITIAL, mode: parseDronaApprovalMode(mode), ready: true }))
    .finally(() => { loads.delete(userId); });
  loads.set(userId, load);
}

export function useDronaApproval(userId: string | null | undefined) {
  const snapshot = useCallback(() => getDronaApproval(userId), [userId]);
  const approval = useSyncExternalStore(subscribe, snapshot);
  useEffect(() => { if (userId) hydrate(userId); }, [userId]);

  const setMode = useCallback(async (mode: DronaApprovalMode) => {
    const current = getDronaApproval(userId);
    if (!userId || !current.ready || current.mode === mode) return;
    const next = { ...current, mode, revision: current.revision + 1 };
    // Update the live permission first so a stricter choice immediately
    // revokes an in-progress reply's permission to apply changes.
    set(userId, next);
    const write = (writes.get(userId) ?? Promise.resolve()).catch(() => {})
      .then(() => AsyncStorage.setItem(key(userId), mode))
      .catch(async (error: unknown) => {
        if (getDronaApproval(userId) === next) {
          set(userId, { ...next, mode: DEFAULT_DRONA_APPROVAL_MODE, revision: next.revision + 1 });
          // A stale Auto Accept on disk must not silently return after relaunch.
          // Serialize the cleanup with any newer selection.
          await AsyncStorage.removeItem(key(userId)).catch(() => {});
        }
        throw error;
      });
    writes.set(userId, write);
    try {
      await write;
    } finally {
      if (writes.get(userId) === write) writes.delete(userId);
    }
  }, [userId]);

  return { ...approval, setMode };
}
