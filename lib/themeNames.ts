// The app's themes by name. `dark` (white on black) is the default. `volt` is
// a trial theme: black screens, an electric blue top, lime for the main action.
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
  return theme === 'dark' ? 'Dark' : theme === 'light' ? 'Light' : 'Volt';
}
