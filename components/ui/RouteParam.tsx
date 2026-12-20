import { useEffect } from 'react';
import { useLocalSearchParams } from 'expo-router';

/**
 * Reads one link value (`?today=start`) and hands it to the screen. Draws
 * nothing. For the main tabs: useLocalSearchParams redraws its component on
 * every tab switch, so this small one takes that redraw and the screen does not.
 */
export function RouteParam({ name, onValue }: { name: string; onValue: (value: string | undefined) => void }) {
  const raw = useLocalSearchParams()[name];
  const value = Array.isArray(raw) ? raw[0] : raw;
  // onValue is a state setter, so it stays the same.
  useEffect(() => { onValue(value); }, [value, onValue]);
  return null;
}
