import { useEffect, useRef, useState } from 'react';
import { Text, TextProps } from 'react-native';

interface Props extends TextProps {
  value: number;
  // Format the (fractional, mid-tween) number for display. Defaults to a
  // rounded integer.
  format?: (n: number) => string;
  durationMs?: number;
  // Count up only the first time; a later value shows at once. For a number
  // that answers a tap: the count runs on the JS thread, so while a screen is
  // still drawing it holds the OLD number for up to half a second.
  countOnce?: boolean;
}

// Counts a stat value up to its target on mount (and re-tweens when the value
// changes), extending the dashboard's roll-up feel to stat numbers. Pure JS
// RAF tween in a self-contained component, so a parent re-render (e.g. the
// workout timer ticking) never restarts the animation.
export function AnimatedNumber({ value, format = (n) => String(Math.round(n)), durationMs = 700, countOnce = false, style, ...rest }: Props) {
  const [display, setDisplay] = useState(0);
  const fromRef = useRef(0);
  const rafRef = useRef<number | null>(null);
  const firstRef = useRef(value);
  const snap = countOnce && value !== firstRef.current;
  if (snap) firstRef.current = NaN; // From here on every value shows at once.

  useEffect(() => {
    // Guard against a zero/negative/NaN duration, which would make the RAF loop
    // never reach completion (t never hits 1).
    const safeDurationMs = Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 1;
    const from = fromRef.current;
    const to = value;
    if (from === to || snap) {
      fromRef.current = to;
      setDisplay(to);
      return;
    }
    const start = Date.now();
    const tick = () => {
      const t = Math.min(1, (Date.now() - start) / safeDurationMs);
      const eased = 1 - Math.pow(1 - t, 3); // easeOutCubic
      setDisplay(from + (to - from) * eased);
      if (t < 1) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        fromRef.current = to;
      }
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [value, durationMs, snap]);

  // Tabular figures so the width stays fixed while the value tweens (no wobble).
  return <Text {...rest} style={[{ fontVariant: ['tabular-nums'] }, style]}>{format(snap ? value : display)}</Text>;
}
