export const LYRICS_OFFSET_STORAGE_PREFIX = 'downplay.lyrics.offset:';
export const MIN_LYRICS_OFFSET_SECS = -30;
export const MAX_LYRICS_OFFSET_SECS = 30;
export const LYRICS_OFFSET_STEP_SECS = 0.5;

export function clampLyricsOffset(offsetSecs: number): number {
  if (!Number.isFinite(offsetSecs)) return 0;
  const rounded = Math.round(offsetSecs * 10) / 10;
  if (Object.is(rounded, -0)) return 0;
  return Math.min(MAX_LYRICS_OFFSET_SECS, Math.max(MIN_LYRICS_OFFSET_SECS, rounded));
}

export function formatLyricsOffset(offsetSecs: number): string {
  const value = clampLyricsOffset(offsetSecs);
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(1)}s`;
}

export function loadLyricsOffset(mediaPath: string | null | undefined): number {
  const key = mediaPath?.trim();
  if (!key) return 0;
  try {
    if (typeof localStorage === 'undefined') return 0;
    const raw = localStorage.getItem(`${LYRICS_OFFSET_STORAGE_PREFIX}${key}`);
    if (!raw) return 0;
    return clampLyricsOffset(Number(raw));
  } catch {
    return 0;
  }
}

export function saveLyricsOffset(mediaPath: string | null | undefined, offsetSecs: number): number {
  const clamped = clampLyricsOffset(offsetSecs);
  const key = mediaPath?.trim();
  if (!key) return clamped;
  try {
    if (typeof localStorage !== 'undefined') {
      if (clamped === 0) {
        localStorage.removeItem(`${LYRICS_OFFSET_STORAGE_PREFIX}${key}`);
      } else {
        localStorage.setItem(`${LYRICS_OFFSET_STORAGE_PREFIX}${key}`, String(clamped));
      }
    }
  } catch {
    // Ignore storage errors
  }
  return clamped;
}
