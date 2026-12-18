import { createContext, useContext, useState, useCallback, useEffect, useMemo, ReactNode, useRef } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Colors, VoltPalette } from '@/constants/theme';
import { type ThemeName, isThemeName, themeMode } from '@/lib/themeNames';

// Dark or light surfaces. Code that asks "is this a dark screen?" reads `mode`.
type ThemeMode = 'dark' | 'light';

const THEME_KEY = 'overload_theme';

/** The saved theme, for code with no screen (lib/workoutAlone). */
export async function readTheme(): Promise<ThemeName> {
  const saved = await AsyncStorage.getItem(THEME_KEY).catch(() => null);
  return isThemeName(saved) ? saved : 'dark';
}

type Palette = typeof Colors.dark | typeof Colors.light | typeof VoltPalette;

interface ThemeContextType {
  // The chosen theme by name.
  theme: ThemeName;
  mode: ThemeMode;
  // Every theme shares identical keys but differs in literal values (statusBar,
  // and the per-theme color hexes), so pin to the union rather than one
  // theme's inferred literal types.
  C: Palette;
  setTheme: (next: ThemeName) => void;
  toggleTheme: () => void;
}

const PALETTES: Record<ThemeName, Palette> = {
  dark: Colors.dark,
  light: Colors.light,
  volt: VoltPalette,
};

const ThemeContext = createContext<ThemeContextType>({
  theme: 'dark',
  mode: 'dark',
  C: Colors.dark,
  setTheme: () => {},
  toggleTheme: () => {},
});

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<ThemeName>('dark');
  // Nothing draws until the saved theme is read, so a light or volt phone
  // never shows one dark frame first. A failed read keeps dark.
  const [ready, setReady] = useState(false);
  // A pick made before the saved theme is read wins over that late read.
  const picked = useRef(false);

  useEffect(() => {
    // A read that never answers must not leave a blank app: draw in dark after 300 ms.
    const cap = setTimeout(() => setReady(true), 300);
    AsyncStorage.getItem(THEME_KEY).then((stored) => {
      // After the 300 ms cap this can still switch dark to light once. That is
      // kept on purpose: the wrong theme for a whole session is worse.
      if (isThemeName(stored) && !picked.current) setThemeState(stored);
    }).catch(() => {}).finally(() => { clearTimeout(cap); setReady(true); });
    return () => clearTimeout(cap);
  }, []);

  const setTheme = useCallback((next: ThemeName) => {
    picked.current = true;
    setThemeState(next);
    AsyncStorage.setItem(THEME_KEY, next).catch(() => {});
  }, []);

  const toggleTheme = useCallback(() => {
    // The write sits outside the updater: React may run an updater twice.
    setTheme(themeMode(theme) === 'dark' ? 'light' : 'dark');
  }, [theme, setTheme]);

  const mode = themeMode(theme);
  const C = PALETTES[theme];

  const value = useMemo(
    () => ({ theme, mode, C, setTheme, toggleTheme }),
    [theme, mode, C, setTheme, toggleTheme],
  );

  return (
    <ThemeContext.Provider value={value}>
      {ready ? children : null}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
