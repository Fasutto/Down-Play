export interface SavedPlayerVolume {
  volume: number;
  muted: boolean;
  lastVolume: number;
}

const VOLUME_STORAGE_KEY = 'downplay_player_volume';

export function clampVolume(value: number, fallback = 1): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(1, value));
}

export function loadSavedPlayerVolume(storage?: Pick<Storage, 'getItem'>): SavedPlayerVolume {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    const raw = store?.getItem(VOLUME_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const muted = Boolean(parsed?.muted);
      const lastVolume = clampVolume(Number(parsed?.lastVolume), 1) || 0.8;
      const volume = muted ? 0 : clampVolume(Number(parsed?.volume), 1);
      return {
        volume,
        muted: muted || volume === 0,
        lastVolume,
      };
    }
  } catch {
    // ignore storage read errors
  }
  return { volume: 1, muted: false, lastVolume: 1 };
}

export function savePlayerVolume(
  state: SavedPlayerVolume,
  storage?: Pick<Storage, 'setItem'>
): void {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    store?.setItem(
      VOLUME_STORAGE_KEY,
      JSON.stringify({
        volume: clampVolume(state.volume, 1),
        muted: Boolean(state.muted),
        lastVolume: clampVolume(state.lastVolume, 1) || 0.8,
      })
    );
  } catch {
    // ignore storage write errors
  }
}
