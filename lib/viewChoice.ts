/**
 * A small saved choice between two or more views of the same data (History:
 * grid or calendar; the Analytics nutrition card: days or weeks). The pick is
 * kept on the phone, so a screen opens in the view the person chose last.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

export function useViewChoice<T extends string>(key: string, options: readonly T[], fallback: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(fallback);
  // A tap made before the saved choice is read wins over that late read.
  const picked = useRef(false);
  useEffect(() => {
    let on = true;
    picked.current = false;
    AsyncStorage.getItem(`view-choice:${key}`)
      .then((v) => { if (on && !picked.current && v && (options as readonly string[]).includes(v)) setValue(v as T); })
      .catch(() => {});
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const pick = useCallback((v: T) => {
    picked.current = true;
    setValue(v);
    AsyncStorage.setItem(`view-choice:${key}`, v).catch(() => {});
  }, [key]);
  return [value, pick];
}
