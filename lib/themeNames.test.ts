import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { THEME_NAMES, isThemeName, themeLabel, themeMode } from './themeNames.ts';

Deno.test('a stored theme name is kept, anything else keeps the default', () => {
  assertEquals(isThemeName('dark'), true);
  assertEquals(isThemeName('light'), true);
  assertEquals(isThemeName('volt'), true);
  assertEquals(isThemeName('graphite'), false);
  assertEquals(isThemeName('neon'), false);
  assertEquals(isThemeName(null), false);
});

Deno.test('each theme says if its screens are dark or light', () => {
  assertEquals(themeMode('dark'), 'dark');
  assertEquals(themeMode('light'), 'light');
  assertEquals(themeMode('volt'), 'dark');
});

Deno.test('every theme has its own word in the Appearance row', () => {
  const labels = THEME_NAMES.map(themeLabel);
  assertEquals(new Set(labels).size, THEME_NAMES.length);
});
