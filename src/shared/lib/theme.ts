export type ThemeMode = 'light' | 'icecream' | 'dark' | 'oled' | 'midnight' | 'forest' | 'amethyst' | 'system';
export type ResolvedTheme = 'light' | 'icecream' | 'dark' | 'oled' | 'midnight' | 'forest' | 'amethyst';

export const THEME_CYCLE: readonly ThemeMode[] = [
  'light',
  'icecream',
  'dark',
  'oled',
  'midnight',
  'forest',
  'amethyst',
  'system',
];

export function getNextTheme(current: ThemeMode): ThemeMode {
  const index = THEME_CYCLE.indexOf(current);
  const nextIndex = (index + 1) % THEME_CYCLE.length;
  return THEME_CYCLE[nextIndex];
}

export function resolveTheme(theme: ThemeMode, prefersDark: boolean): ResolvedTheme {
  if (theme === 'system') {
    return prefersDark ? 'dark' : 'light';
  }
  return theme;
}

export function normalizeThemeMode(raw?: string | null): ThemeMode {
  if (raw && THEME_CYCLE.includes(raw as ThemeMode)) {
    return raw as ThemeMode;
  }
  return 'system';
}
