// The app's themes by name. `dark` (white on black) is the default. `volt` is
// a choice: black screens, an electric blue sky, lime for each main button.
import { tr } from './i18n.ts';
export const THEME_NAMES = ['dark', 'light', 'volt'] as const;
export type ThemeName = (typeof THEME_NAMES)[number];

/** True for a stored value that names a theme. An unknown value keeps the default. */
export function isThemeName(value: unknown): value is ThemeName {
  return typeof value === 'string' && (THEME_NAMES as readonly string[]).includes(value);
}

/** Dark or light surfaces. */
export function themeMode(theme: ThemeName): 'dark' | 'light' {
  return theme === 'light' ? 'light' : 'dark';
}

/** The word the Appearance row shows for a theme. */
export function themeLabel(theme: ThemeName): string {
  return theme === 'dark' ? tr('Dark') : theme === 'light' ? tr('Light') : tr('Volt');
}
