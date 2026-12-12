// Exact colors from Figma Make design system
export const Colors = {
  // The dark theme's main action colour (white on black). The neon lime
  // (#c8ff00) is gone. In a component read C.primary from useTheme() instead:
  // the light theme's is near-black.
  primary: '#ffffff',
  primaryFg: '#000000',

  // Sign in with Apple — brand-locked per Apple HIG, theme-independent.
  // The "Sign in with Apple" button must be solid black or solid white;
  // no other variants are HIG-compliant. Kept at the top level (not in
  // light/dark palettes) because the values do not change with theme.
  appleBg: '#000000',
  appleFg: '#ffffff',

  // Dark theme. Black and white: true-black screens, soft charcoal cards with a
  // hairline edge, white type and white main buttons. No accent hue, so colour
  // on a screen is data (macros, status) or Drona's ring of light.
  dark: {
    primary: '#ffffff',
    primaryFg: '#000000',
    // The accent marks the ONE main thing on a screen: the start button,
    // today's session, your progress line. It is a single flat colour. The
    // two-stop "gradient" is the same colour a little deeper, for depth only:
    // never a blend of two hues (a blue to purple blend reads as generic AI art).
    // Not for body text, borders or every button.
    accent: '#ffffff',
    accentFg: '#0b0b0c',
    accentGradient: ['#ffffff', '#d9d7cf'] as const,
    // The top area of a main screen (the "hero"): a lighter surface, top to
    // bottom. The page's sheet, in the background colour, rises over it.
    hero: ['#0c1018', '#171c2a'] as const,
    // The soft colour at the top of every OTHER main screen (HeroWash). Only
    // the dashboard is bold; the rest stay calm so the content leads.
    // Three stops down the WHOLE screen, like a night sky: blue-black at the
    // top, lifting to a soft slate at the foot. Low contrast on purpose.
    heroWash: ['#0c1018', '#161b28', '#3a3b41'] as readonly [string, string, string],
    // The spinning body on the dashboard (BodyHologram): the body's colour and
    // the trained muscles' colour, each empty = the clip's own (light blue body,
    // white glow). The body keeps the clip's blue; trained muscles take a soft
    // violet blue, shaded so their 3D form shows.
    hologramBody: '',
    hologramLit: '#8f7dff',
    background: '#000000',
    foreground: '#ffffff',
    card: '#111112',
    // Cards on a screen that has the full-screen wash (HeroWash): see-through,
    // so they take the colour behind them and do not look like holes in it.
    washCard: 'rgba(255,255,255,0.07)',
    washFill: 'rgba(255,255,255,0.08)',
    // Training days on History: green, light day to big day. heatDay is the month
    // calendar's one, two and three sessions, with heatFg readable on each.
    heat: ['#0e6b35', '#1f9448', '#2fbf5b', '#4ee27a'] as readonly [string, string, string, string],
    heatDay: ['#1f9448', '#2fbf5b', '#4ee27a'] as readonly [string, string, string],
    heatFg: '#04160b',
    cardFg: '#ffffff',
    muted: '#1b1b1d',
    mutedFg: '#a0a0a8',
    border: 'rgba(255,255,255,0.12)',
    borderSubtle: 'rgba(255,255,255,0.08)',
    borderLight: 'rgba(255,255,255,0.10)',
    inputBg: '#1b1b1d',
    elevated: '#18181a',
    navBg: '#141416',
    textMuted: '#8a8a93',
    textDim: '#66666e',
    textSecondary: '#a0a0a8',
    accentText: '#ffffff',
    // Status colors as TEXT. On dark the bright base colors already pass WCAG AA,
    // so these equal the base; the light theme overrides them with darker values.
    successText: '#10b981',
    warningText: '#f59e0b',
    dangerText: '#e0736a',
    primaryMuted: 'rgba(255,255,255,0.08)',
    primarySubtle: 'rgba(255,255,255,0.04)',
    primaryBorder: 'rgba(255,255,255,0.18)',
    circleBg: '#ffffff',
    circleFg: '#000000',
    surfaceHover: '#202022',
    // Theme-aware UI tokens
    handle: 'rgba(255,255,255,0.20)',
    overlay: 'rgba(0,0,0,0.70)',
    closeBtn: 'rgba(255,255,255,0.06)',
    glowBg: 'rgba(255,255,255,0.04)',
    legendDivider: 'rgba(255,255,255,0.10)',
    legendBorder: 'rgba(255,255,255,0.06)',
    statusBar: 'light' as const,
    // Theme-aware macro hues — spread across the wheel (terracotta / teal / gold) so
    // the three read distinct by HUE + VALUE + CVD, not the old near-isoluminant
    // earthy trio. Over-target = oxblood, pulled out of the amber band so "over"
    // never twins protein. Calories = foreground (the ring). Letters P/C/F reinforce.
    macro: { calories: '#6f96e6', protein: '#e0876b', carbs: '#52b9ae', fat: '#d4a73c' },
  },

  // Light theme
  light: {
    primary: '#111112',
    primaryFg: '#ffffff',
    accent: '#111112',
    accentFg: '#ffffff',
    accentGradient: ['#2c2c2f', '#111112'] as const,
    // The first two stops of heroWash, the same as in dark: the dashboard and
    // every other screen share one sky.
    hero: ['#c9d9f2', '#e8e6f3'] as const,
    heroWash: ['#c9d9f2', '#e8e6f3', '#f6e4d8'] as readonly [string, string, string],
    // On a light surface the body is drawn grey, and trained muscles in a calm
    // blue, shaded so their 3D form shows (a flat near-black read as a cut-out).
    hologramBody: '#8a8a93',
    hologramLit: '#3b5bdb',
    background: '#f6f6f4',
    foreground: '#1a1a1a',
    card: '#ffffff',
    washCard: 'rgba(255,255,255,0.6)',
    washFill: 'rgba(255,255,255,0.5)',
    heat: ['#74d68a', '#40c463', '#30a14e', '#216e39'] as readonly [string, string, string, string],
    heatDay: ['#74d68a', '#40c463', '#30a14e'] as readonly [string, string, string],
    heatFg: '#04160b',
    cardFg: '#1a1a1a',
    muted: '#efeee8',
    mutedFg: '#6b6b6b',
    border: 'rgba(0,0,0,0.08)',
    borderSubtle: 'rgba(0,0,0,0.05)',
    borderLight: 'rgba(0,0,0,0.12)',
    inputBg: '#f0efe9',
    elevated: '#ffffff',
    navBg: '#ffffff',
    textMuted: '#6b7280',
    textDim: '#9ca3af',
    textSecondary: '#645d58',
    accentText: '#111112',
    // Darker status-text variants that pass WCAG AA on cream/white (the bright
    // base colors fail: success 2.54, warning 2.15, danger 3.76 on white).
    successText: '#047857',
    warningText: '#b45309',
    dangerText: '#c2371f',
    primaryMuted: 'rgba(0,0,0,0.05)',
    primarySubtle: 'rgba(0,0,0,0.04)',
    primaryBorder: 'rgba(0,0,0,0.16)',
    circleBg: '#ffffff',
    circleFg: '#111112',
    surfaceHover: '#f5f4ef',
    // Theme-aware UI tokens
    handle: 'rgba(0,0,0,0.15)',
    overlay: 'rgba(0,0,0,0.40)',
    closeBtn: 'rgba(0,0,0,0.06)',
    glowBg: 'rgba(0,0,0,0.03)',
    legendDivider: 'rgba(0,0,0,0.10)',
    legendBorder: 'rgba(0,0,0,0.12)',
    statusBar: 'dark' as const,
    // Theme-aware macro hues — terracotta / teal / gold, distinct by HUE + VALUE +
    // CVD and all ≥3:1 on cream/white. Over-target = oxblood (dark crimson), distinct
    // from terracotta by value so "over" never twins protein. Letters P/C/F reinforce.
    macro: { calories: '#2b50a0', protein: '#bf4d34', carbs: '#2c8a80', fat: '#9e7b1f' },
  },

  // Routine / stat accent colors
  routineColors: ['#84cc16', '#06b6d4', '#a855f7', '#f59e0b', '#10b981', '#f97316'],

  // Stat colors (used in dashboard widgets). The canonical data-viz palette:
  // reference these everywhere a metric needs a colour, so e.g. Volume is the
  // SAME colour on the dashboard and on analytics (it previously diverged).
  stat: {
    workouts: '#84cc16',
    streak: '#f97316',
    volume: '#06b6d4',
    muscles: '#a855f7',
    duration: '#a855f7',
    sets: '#10b981',
    readiness: '#14b8a6',
    // Holistic daily-metric accents (keyed by DAILY_METRICS[].colorKey). Categorical.
    hrv: '#8b5cf6',
    resting_hr: '#ef4444',
    sleep: '#6366f1',
    steps: '#84cc16',
    bodyweight: '#10b981',
    active_energy: '#f97316',
  },

  // Profile data-field row-icon accents. Categorical.
  rowIcon: {
    gender: '#a855f7',
    height: '#06b6d4',
    weight: '#10b981',
    goal: '#f59e0b',
    bodyFat: '#ef4444',
    bug: '#f97316',
    rate: '#eab308',
    trainingGoal: '#84cc16',
    experience: '#3b82f6',
    frequency: '#8b5cf6',
    trainingAge: '#ec4899',
    dob: '#14b8a6',
  },

  // @deprecated LEGACY macro palette — use the theme-aware C.macro
  // (Colors.light.macro / Colors.dark.macro) via useTheme instead. These stale
  // values drifted from the live hues and must not gain new call sites.
  macro: {
    calories: '#2c2c26',
    protein: '#b4623c',
    carbs: '#6f7b85',
    fat: '#be9a4a',
  } as Record<string, string>,

  // Paused / warning amber (mini-bar paused badge, workout pause state).
  paused: '#fbbf24',

  // Semantic
  // A calm brick red, not a signal red: the app is quiet, and a warning
  // must not shout. dangerText (per theme) is the readable one for words.
  danger: '#d4574e',
  dangerBg: 'rgba(212,87,78,0.12)',
  success: '#10b981',
  warning: '#f59e0b',
};

// Opaquely mix two hex colours (t = 0 → a, t = 1 → b). Use for "a lighter/darker
// shade of this data hue on this surface" instead of stacking translucent layers:
// an alpha of a colour drawn OVER that same solid colour is a pixel-identical
// no-op, and stacked translucency needs per-theme hand tuning.
// Volt (owner's reference: black, electric blue, lime). Dark screens like
// `dark`; the sky at the top of every screen is electric blue, and lime marks
// the ONE main thing (C.accent: Start, the bar's play button, send). Everything
// else that is picked or pressed stays white, as in `dark` (C.primary), so the
// lime is never spent on chips, tabs or switches. Everything not listed here is
// the dark theme's value.
export const VoltPalette = {
  ...Colors.dark,
  accent: '#eeff00',
  accentFg: '#0a0c10',
  accentGradient: ['#eeff00', '#cfde00'] as readonly [string, string],
  hero: ['#4a2fff', '#2f1cc4'] as readonly [string, string],
  // The dashboard's blue on every screen: its first two stops equal C.hero.
  heroWash: ['#4a2fff', '#2f1cc4', '#1a1270'] as readonly [string, string, string],
  // The spinning body keeps its own rendered colours: lime on the lit muscles
  // looked harsh on the blue, and so would `dark`'s violet.
  hologramBody: '',
  hologramLit: '',
  // Greys lifted so small text reads on the blue top as well as on black.
  textSecondary: '#dcdcf5',
  mutedFg: '#c6c8e0',
  textMuted: '#b9bbd6',
  textDim: '#8d90aa',
  // Data colours tuned to the blue and lime: lime, violet, cyan, orange.
  macro: { calories: '#9a8cff', protein: '#eeff00', carbs: '#5ad1ff', fat: '#ff9d5c' },
  card: '#0d0f16',
  muted: '#161a26',
  inputBg: '#161a26',
  elevated: '#12141d',
  navBg: '#0a0c10',
  surfaceHover: '#1b2030',
};

export function mixHex(a: string, b: string, t: number): string {
  const ch = (hex: string) => {
    const h = hex.replace('#', '');
    const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
    return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)];
  };
  const [ar, ag, ab] = ch(a);
  const [br, bg, bb] = ch(b);
  const mix = (x: number, y: number) => Math.round(x + (y - x) * t);
  return `#${[mix(ar, br), mix(ag, bg), mix(ab, bb)].map((n) => n.toString(16).padStart(2, '0')).join('')}`;
}

// Convert a hex colour + alpha (0–1) to an rgba() string. Use instead of
// hand-writing rgba() literals or `${hex}33`-style suffixes, so tinted fills
// stay derived from a single source colour.
export function colorWithAlpha(hex: string, alpha: number): string {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// Icon size scale. The app's icons are deliberately compact (12 to 16 px inline,
// 20 to 24 px standalone). Draw every icon with <Icon> (components/ui/Icon),
// which snaps any size to its scale, so these are the sizes that reach the screen.
export const IconSize = {
  xs: 12,
  sm: 14,
  md: 16,
  lg: 20,
  xl: 24,
};

export const Spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
};

export const Radius = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  full: 999,
};

export const FontSize = {
  xs: 10,
  sm: 12,
  md: 13,
  base: 14,
  lg: 16,
  xl: 18,
  xxl: 22,
  xxxl: 28,
  display: 36,
  hero: 44, // the single biggest number on a screen (e.g. a day's calorie total)
};

export const FontWeight = {
  regular: '400' as const,
  medium: '500' as const,
  semibold: '600' as const,
  bold: '700' as const,
  black: '900' as const,
};

// Display typeface (Space Grotesk, loaded in the root layout). Reserved for
// display-size type: onboarding questions, big stat numbers, plan headlines.
// Body/UI text stays on the system font. When a FontFamily is applied, do NOT
// also set fontWeight (Android resolves the weight from the family name).
export const FontFamily = {
  display: 'SpaceGrotesk_700Bold',
  displayMedium: 'SpaceGrotesk_500Medium',
  // The sign-up tour's film headlines.
  tourHeadline: 'InterTight_600SemiBold',
  // Onboarding (2026-11-09, owner's pick): Inter SemiBold questions, Inter
  // Regular subtitles. Plainer and easier to read than Space Grotesk.
  onboardingHeading: 'Inter_600SemiBold',
  onboardingBody: 'Inter_400Regular',
};

// Letter-spacing scale. The app tracks titles/big numbers tight and all-caps
// labels wide; naming the values keeps them consistent instead of hand-tuned
// per screen. Use with numbers that also carry tabular figures.
export const LetterSpacing = {
  tight: -0.5, // screen titles, hero/big numbers
  snug: -0.2, // subtitles, large body
  normal: 0,
  label: 0.6, // stat-card labels
  // All-caps labels get only a little air. They used to be 1.5 and 2, and wide
  // tracked capitals on every card made the app look like a template.
  eyebrow: 0.6, // section labels (all-caps)
  caps: 0.8, // greeting / the few wide all-caps lines
};

// Shadow presets
export const Shadow = {
  card: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 3,
    elevation: 2,
  },
  elevated: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.08,
    shadowRadius: 12,
    elevation: 6,
  },
  // The main action button. A plain soft drop shadow: it used to be a lime glow
  // (shadowColor #c8ff00, 0.30, radius 16), which read as a neon effect on dark.
  playBtn: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.18,
    shadowRadius: 10,
    elevation: 4,
  },
};

/** The launch screen's navy. Keep it equal to the splash backgroundColor in
 *  app.json: it fills every moment between the launch screen and the first
 *  real screen, so nothing flashes white in between. */
export const SPLASH_NAVY = '#0d1630';
