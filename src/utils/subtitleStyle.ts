export interface VttCue {
  start: number;
  end: number;
  text: string;
}

function parseVttTime(raw: string): number | null {
  const clean = raw.trim().replace(',', '.');
  const parts = clean.split(':');
  if (parts.length === 2) {
    const m = Number(parts[0]);
    const s = Number(parts[1]);
    return Number.isFinite(m) && Number.isFinite(s) ? m * 60 + s : null;
  }
  if (parts.length === 3) {
    const h = Number(parts[0]);
    const m = Number(parts[1]);
    const s = Number(parts[2]);
    return Number.isFinite(h) && Number.isFinite(m) && Number.isFinite(s)
      ? h * 3600 + m * 60 + s
      : null;
  }
  return null;
}

export function parseVttCues(raw: string): VttCue[] {
  if (!raw || typeof raw !== 'string') return [];
  const cues: VttCue[] = [];
  let start: number | null = null;
  let end: number | null = null;
  let lines: string[] = [];

  const flush = () => {
    if (start !== null && end !== null && end > start && lines.length > 0) {
      const text = lines
        .join('\n')
        .replace(/<[^>]+>/g, '')
        .trim();
      if (text) cues.push({ start, end, text });
    }
    start = null;
    end = null;
    lines = [];
  };

  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      flush();
      continue;
    }
    if (line === 'WEBVTT' || line.startsWith('Kind:') || line.startsWith('Language:') || line.startsWith('NOTE')) {
      continue;
    }
    const arrowIdx = line.indexOf('-->');
    if (arrowIdx !== -1) {
      flush();
      const left = line.slice(0, arrowIdx).trim();
      const right = line.slice(arrowIdx + 3).trim().split(/\s+/)[0] || '';
      start = parseVttTime(left);
      end = parseVttTime(right);
      continue;
    }
    if (start !== null) {
      lines.push(line);
    }
  }
  flush();
  cues.sort((a, b) => a.start - b.start || a.end - b.end);
  return cues;
}

export function findActiveVttCues(cues: VttCue[], currentTime: number): VttCue[] {
  if (!cues.length || !Number.isFinite(currentTime)) return [];
  let lo = 0;
  let hi = cues.length - 1;
  let upper = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cues[mid].start <= currentTime) {
      upper = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (upper < 0) return [];
  const active: VttCue[] = [];
  for (let i = upper; i >= 0; i--) {
    const c = cues[i];
    if (currentTime - c.start > 60) break;
    if (currentTime >= c.start && currentTime <= c.end) {
      active.push(c);
    }
  }
  active.reverse();
  return active;
}

export type SubFontFamily =
  | 'mono-serif'
  | 'prop-serif'
  | 'mono-sans'
  | 'prop-sans'
  | 'casual'
  | 'cursive'
  | 'small-caps';

export type SubColor =
  | 'white'
  | 'yellow'
  | 'green'
  | 'cyan'
  | 'blue'
  | 'magenta'
  | 'red'
  | 'black';

export type SubFontSize = 50 | 75 | 100 | 150 | 200 | 300 | 400;
export type SubOpacity = 0 | 25 | 50 | 75 | 100;
export type SubFontOpacity = 25 | 50 | 75 | 100;
export type SubEdgeStyle = 'none' | 'drop-shadow' | 'raised' | 'depressed' | 'outline';

export interface SubtitleStyleConfig {
  fontFamily: SubFontFamily;
  fontColor: SubColor;
  fontSize: SubFontSize;
  bgColor: SubColor;
  bgOpacity: SubOpacity;
  windowColor: SubColor;
  windowOpacity: SubOpacity;
  edgeStyle: SubEdgeStyle;
  fontOpacity: SubFontOpacity;
  posX?: number;
  posY?: number;
}

export const DEFAULT_SUBTITLE_STYLE: SubtitleStyleConfig = {
  fontFamily: 'prop-sans',
  fontColor: 'white',
  fontSize: 150,
  bgColor: 'black',
  bgOpacity: 75,
  windowColor: 'black',
  windowOpacity: 0,
  edgeStyle: 'none',
  fontOpacity: 100
};

const STORAGE_KEY = 'downplay_subtitle_style';

export function loadSubtitleStyle(): SubtitleStyleConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SUBTITLE_STYLE;
    return { ...DEFAULT_SUBTITLE_STYLE, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_SUBTITLE_STYLE;
  }
}

export function saveSubtitleStyle(style: SubtitleStyleConfig): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(style));
  } catch {
    // ignore
  }
}

export const SUB_COLOR_HEX: Record<SubColor, string> = {
  white: '#ffffff',
  yellow: '#ffff00',
  green: '#00ff00',
  cyan: '#00ffff',
  blue: '#0000ff',
  magenta: '#ff00ff',
  red: '#ff0000',
  black: '#000000'
};

export const SUB_COLOR_OPTIONS: { value: SubColor; label: string }[] = [
  { value: 'white', label: 'White' },
  { value: 'yellow', label: 'Yellow' },
  { value: 'green', label: 'Green' },
  { value: 'cyan', label: 'Cyan' },
  { value: 'blue', label: 'Blue' },
  { value: 'magenta', label: 'Magenta' },
  { value: 'red', label: 'Red' },
  { value: 'black', label: 'Black' }
];

export const SUB_FONT_FAMILY_OPTIONS: { value: SubFontFamily; label: string; css: string }[] = [
  { value: 'mono-serif', label: 'Monospaced Serif', css: '"Courier New", Courier, monospace' },
  { value: 'prop-serif', label: 'Proportional Serif', css: 'Georgia, "Times New Roman", serif' },
  { value: 'mono-sans', label: 'Monospaced Sans-Serif', css: '"JetBrains Mono", Consolas, monospace' },
  { value: 'prop-sans', label: 'Proportional Sans-Serif', css: 'Roboto, "Segoe UI", Arial, sans-serif' },
  { value: 'casual', label: 'Casual', css: '"Comic Sans MS", cursive, sans-serif' },
  { value: 'cursive', label: 'Cursive', css: '"Brush Script MT", cursive' },
  { value: 'small-caps', label: 'Small Caps', css: 'Roboto, Arial, sans-serif' }
];

export const SUB_FONT_SIZE_OPTIONS: SubFontSize[] = [50, 75, 100, 150, 200, 300, 400];
export const SUB_OPACITY_OPTIONS: SubOpacity[] = [0, 25, 50, 75, 100];
export const SUB_FONT_OPACITY_OPTIONS: SubFontOpacity[] = [25, 50, 75, 100];
export const SUB_EDGE_OPTIONS: { value: SubEdgeStyle; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'drop-shadow', label: 'Drop shadow' },
  { value: 'raised', label: 'Raised' },
  { value: 'depressed', label: 'Depressed' },
  { value: 'outline', label: 'Outline' }
];

export function hexToRgba(hex: string, opacityPct: number): string {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) || 0;
  const g = parseInt(clean.slice(2, 4), 16) || 0;
  const b = parseInt(clean.slice(4, 6), 16) || 0;
  const a = Math.max(0, Math.min(1, opacityPct / 100));
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

export function getFontFamilyCss(family: SubFontFamily): string {
  return SUB_FONT_FAMILY_OPTIONS.find((o) => o.value === family)?.css || 'sans-serif';
}

export function getEdgeTextShadow(edge: SubEdgeStyle): string {
  switch (edge) {
    case 'drop-shadow':
      return '2px 2px 3px rgba(0,0,0,0.95)';
    case 'raised':
      return '1px 1px 0 rgba(0,0,0,0.9), 2px 2px 0 rgba(0,0,0,0.75)';
    case 'depressed':
      return '-1px -1px 0 rgba(0,0,0,0.9), 1px 1px 0 rgba(255,255,255,0.25)';
    case 'outline':
      return '-1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000';
    default:
      return 'none';
  }
}

export function formatSubtitleLangLabel(code: string, locale = 'en'): string {
  try {
    const dn = new Intl.DisplayNames([locale], { type: 'language' });
    return dn.of(code) || code;
  } catch {
    return code;
  }
}

export function formatSubtitleLanguageName(code: string, uiLang = 'en'): string {
  const trimmed = code.trim();
  if (!trimmed) return code;
  let base = trimmed;
  let suffix = '';
  const origMatch = trimmed.match(/^(.+?)-(orig|auto)$/i);
  if (origMatch) {
    base = origMatch[1];
    suffix = uiLang.toLowerCase().startsWith('es') ? ' (automático)' : ' (auto-generated)';
  }
  let resolved: string | undefined;
  try {
    const dn = new Intl.DisplayNames([uiLang], { type: 'language' });
    resolved = dn.of(base);
    if (!resolved || resolved.toLowerCase() === base.toLowerCase()) {
      const primary = base.split('-')[0];
      if (primary && primary !== base) {
        resolved = dn.of(primary);
      }
    }
  } catch {
    resolved = undefined;
  }
  const label = resolved && resolved.trim() ? resolved.trim() : base.toUpperCase();
  const capitalized = label.charAt(0).toUpperCase() + label.slice(1);
  return `${capitalized}${suffix}`;
}

export interface SavedSubtitleState {
  enabled: boolean;
  preferredLang: string;
}

const SUB_STATE_STORAGE_KEY = 'downplay_subtitle_state';

export function loadSavedSubtitleState(
  storage?: Pick<Storage, 'getItem'>
): SavedSubtitleState {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    const raw = store?.getItem(SUB_STATE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        enabled: parsed?.enabled !== false,
        preferredLang: typeof parsed?.preferredLang === 'string' ? parsed.preferredLang : ''
      };
    }
  } catch {
    // ignore storage read errors
  }
  return { enabled: true, preferredLang: '' };
}

export function saveSubtitleState(
  state: SavedSubtitleState,
  storage?: Pick<Storage, 'setItem'>
): void {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    store?.setItem(
      SUB_STATE_STORAGE_KEY,
      JSON.stringify({
        enabled: Boolean(state.enabled),
        preferredLang: state.preferredLang || ''
      })
    );
  } catch {
    // ignore storage write errors
  }
}
