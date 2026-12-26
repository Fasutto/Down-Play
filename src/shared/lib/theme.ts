export type ThemeMode =
  | 'light'
  | 'icecream'
  | 'dark'
  | 'oled'
  | 'midnight'
  | 'forest'
  | 'amethyst'
  | 'custom'
  | 'system';
export type ResolvedTheme =
  | 'light'
  | 'icecream'
  | 'dark'
  | 'oled'
  | 'midnight'
  | 'forest'
  | 'amethyst'
  | 'custom';

export interface CustomThemeConfig {
  bgApp: string;
  bgSurface: string;
  textPrimary: string;
  accent: string;
}

export interface SavedCustomTheme {
  id: string;
  name: string;
  theme: CustomThemeConfig;
}

export const DEFAULT_CUSTOM_THEME: CustomThemeConfig = {
  bgApp: '#12131f',
  bgSurface: '#1c1e30',
  textPrimary: '#f8fafc',
  accent: '#f97316',
};

export const BUILTIN_THEME_PALETTES: Record<
  Exclude<ResolvedTheme, 'custom'>,
  CustomThemeConfig
> = {
  light: { bgApp: '#f8fafc', bgSurface: '#ffffff', textPrimary: '#0f172a', accent: '#e11d48' },
  icecream: { bgApp: '#f5f3eb', bgSurface: '#fcfbf7', textPrimary: '#222624', accent: '#e38ca6' },
  dark: { bgApp: '#0f111a', bgSurface: '#151826', textPrimary: '#f1f5f9', accent: '#f43f5e' },
  oled: { bgApp: '#000000', bgSurface: '#08080b', textPrimary: '#fafafa', accent: '#f43f5e' },
  midnight: { bgApp: '#060913', bgSurface: '#0c1222', textPrimary: '#f0f9ff', accent: '#06b6d4' },
  forest: { bgApp: '#09110e', bgSurface: '#101d18', textPrimary: '#ecfdf5', accent: '#10b981' },
  amethyst: { bgApp: '#110c1a', bgSurface: '#1a1228', textPrimary: '#f5f3ff', accent: '#8b5cf6' },
};

export const CUSTOM_THEME_VAR_KEYS = [
  '--bg-app',
  '--bg-sidebar',
  '--bg-card',
  '--bg-card-subtle',
  '--border-subtle',
  '--text-primary',
  '--text-secondary',
  '--accent-pink',
  '--accent-pink-hover',
  '--accent-soft',
  '--accent-text',
  '--accent-text-light',
  '--accent-border',
  '--accent-glow',
  '--scrollbar-thumb',
  '--scrollbar-thumb-hover',
] as const;

export const THEME_CYCLE: readonly ThemeMode[] = [
  'light',
  'icecream',
  'dark',
  'oled',
  'midnight',
  'forest',
  'amethyst',
  'custom',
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

const HEX_6_RE = /^#[0-9a-fA-F]{6}$/;
const HEX_3_RE = /^#[0-9a-fA-F]{3}$/;

export function parseHexInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const withHash = trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
  if (HEX_6_RE.test(withHash)) return withHash.toLowerCase();
  if (HEX_3_RE.test(withHash)) {
    const r = withHash[1];
    const g = withHash[2];
    const b = withHash[3];
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return null;
}

export function normalizeHexColor(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('#')) return fallback;
  return parseHexInput(trimmed) ?? fallback;
}

export function sanitizeCustomTheme(raw: unknown): CustomThemeConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_CUSTOM_THEME };
  }
  const obj = raw as Record<string, unknown>;
  return {
    bgApp: normalizeHexColor(obj.bgApp, DEFAULT_CUSTOM_THEME.bgApp),
    bgSurface: normalizeHexColor(obj.bgSurface, DEFAULT_CUSTOM_THEME.bgSurface),
    textPrimary: normalizeHexColor(obj.textPrimary, DEFAULT_CUSTOM_THEME.textPrimary),
    accent: normalizeHexColor(obj.accent, DEFAULT_CUSTOM_THEME.accent),
  };
}

export function sanitizeSavedCustomThemes(raw: unknown): SavedCustomTheme[] {
  if (!Array.isArray(raw)) return [];
  const out: SavedCustomTheme[] = [];
  const seenIds = new Set<string>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const obj = entry as Record<string, unknown>;
    const id = typeof obj.id === 'string' ? obj.id.trim().slice(0, 64) : '';
    const name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 48) : '';
    if (!id || !name || seenIds.has(id)) continue;
    seenIds.add(id);
    out.push({
      id,
      name,
      theme: sanitizeCustomTheme(obj.theme),
    });
    if (out.length >= 24) break;
  }
  return out;
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const norm = normalizeHexColor(hex, '#000000');
  return {
    r: parseInt(norm.slice(1, 3), 16),
    g: parseInt(norm.slice(3, 5), 16),
    b: parseInt(norm.slice(5, 7), 16),
  };
}

export function rgbToHexColor(r: number, g: number, b: number): string {
  const clampByte = (v: number) =>
    Math.max(0, Math.min(255, Math.round(Number.isFinite(v) ? v : 0)));
  return `#${clampByte(r).toString(16).padStart(2, '0')}${clampByte(g)
    .toString(16)
    .padStart(2, '0')}${clampByte(b).toString(16).padStart(2, '0')}`;
}

export function rgbToHsv(r: number, g: number, b: number): { h: number; s: number; v: number } {
  const rn = Math.max(0, Math.min(255, r)) / 255;
  const gn = Math.max(0, Math.min(255, g)) / 255;
  const bn = Math.max(0, Math.min(255, b)) / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;

  let h = 0;
  if (delta > 0) {
    if (max === rn) {
      h = 60 * (((gn - bn) / delta) % 6);
    } else if (max === gn) {
      h = 60 * ((bn - rn) / delta + 2);
    } else {
      h = 60 * ((rn - gn) / delta + 4);
    }
  }
  if (h < 0) h += 360;

  const s = max === 0 ? 0 : delta / max;
  return { h, s, v: max };
}

export function hsvToRgb(h: number, s: number, v: number): { r: number; g: number; b: number } {
  const hh = ((h % 360) + 360) % 360;
  const ss = Math.max(0, Math.min(1, s));
  const vv = Math.max(0, Math.min(1, v));
  const c = vv * ss;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = vv - c;

  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (hh < 60) {
    r1 = c; g1 = x; b1 = 0;
  } else if (hh < 120) {
    r1 = x; g1 = c; b1 = 0;
  } else if (hh < 180) {
    r1 = 0; g1 = c; b1 = x;
  } else if (hh < 240) {
    r1 = 0; g1 = x; b1 = c;
  } else if (hh < 300) {
    r1 = x; g1 = 0; b1 = c;
  } else {
    r1 = c; g1 = 0; b1 = x;
  }

  return {
    r: Math.round((r1 + m) * 255),
    g: Math.round((g1 + m) * 255),
    b: Math.round((b1 + m) * 255),
  };
}

export function isLightHexColor(hex: string): boolean {
  const { r, g, b } = hexToRgb(hex);
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const lum = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return lum > 0.45;
}

export function mixHexColors(hexA: string, hexB: string, weightB: number): string {
  const w = Math.max(0, Math.min(1, weightB));
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  return rgbToHexColor(
    a.r * (1 - w) + b.r * w,
    a.g * (1 - w) + b.g * w,
    a.b * (1 - w) + b.b * w
  );
}

export function buildCustomThemeCssVars(
  rawConfig: CustomThemeConfig
): Record<(typeof CUSTOM_THEME_VAR_KEYS)[number], string> {
  const cfg = sanitizeCustomTheme(rawConfig);
  const isLight = isLightHexColor(cfg.bgApp);
  const accentRgb = hexToRgb(cfg.accent);
  const textRgb = hexToRgb(cfg.textPrimary);

  const bgSidebar = isLight
    ? mixHexColors(cfg.bgApp, '#000000', 0.05)
    : mixHexColors(cfg.bgApp, '#000000', 0.22);
  const bgCardSubtle = isLight
    ? mixHexColors(cfg.bgSurface, cfg.bgApp, 0.45)
    : mixHexColors(cfg.bgSurface, '#ffffff', 0.06);
  const textSecondary = mixHexColors(cfg.textPrimary, cfg.bgApp, isLight ? 0.36 : 0.4);
  const borderSubtle = `rgba(${textRgb.r}, ${textRgb.g}, ${textRgb.b}, ${isLight ? 0.12 : 0.1})`;
  const accentHover = isLight
    ? mixHexColors(cfg.accent, '#000000', 0.16)
    : mixHexColors(cfg.accent, '#000000', 0.14);
  const accentText = isLight
    ? mixHexColors(cfg.accent, '#000000', 0.18)
    : mixHexColors(cfg.accent, '#ffffff', 0.22);
  const accentTextLight = isLight
    ? mixHexColors(cfg.accent, '#000000', 0.28)
    : mixHexColors(cfg.accent, '#ffffff', 0.42);
  const scrollbarThumb = `rgba(${textRgb.r}, ${textRgb.g}, ${textRgb.b}, ${isLight ? 0.22 : 0.16})`;
  const scrollbarThumbHover = `rgba(${textRgb.r}, ${textRgb.g}, ${textRgb.b}, ${isLight ? 0.38 : 0.3})`;

  return {
    '--bg-app': cfg.bgApp,
    '--bg-sidebar': bgSidebar,
    '--bg-card': cfg.bgSurface,
    '--bg-card-subtle': bgCardSubtle,
    '--border-subtle': borderSubtle,
    '--text-primary': cfg.textPrimary,
    '--text-secondary': textSecondary,
    '--accent-pink': cfg.accent,
    '--accent-pink-hover': accentHover,
    '--accent-soft': `rgba(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b}, ${isLight ? 0.16 : 0.18})`,
    '--accent-text': accentText,
    '--accent-text-light': accentTextLight,
    '--accent-border': `rgba(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b}, 0.55)`,
    '--accent-glow': `rgba(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b}, 0.35)`,
    '--scrollbar-thumb': scrollbarThumb,
    '--scrollbar-thumb-hover': scrollbarThumbHover,
  };
}
