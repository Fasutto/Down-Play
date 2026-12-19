import type { ResumePlaybackMode } from '../../shared/types';

export const PLAYBACK_PROGRESS_KEY = 'downplay_playback_progress';
export const MEDIA_META_KEY = 'downplay_media_meta';

const MAX_PROGRESS_ENTRIES = 500;
const MAX_MEDIA_META_ENTRIES = 1000;
export const MIN_RESUME_SECONDS = 10;
export const MIN_REMAINING_SECONDS = 10;
export const MAX_WATCHED_RATIO = 0.95;

export interface SavedPlaybackEntry {
  currentTime: number;
  duration: number;
  updatedAt: number;
}

interface StoredMediaMetaEntry {
  isMusic: boolean;
  updatedAt: number;
}

let cachedStorageRef: Storage | null = null;
const memoryMapCache = new Map<string, Record<string, any>>();

function getStorage(): Storage | null {
  if (typeof localStorage === 'undefined') return null;
  if (cachedStorageRef !== localStorage) {
    memoryMapCache.clear();
    cachedStorageRef = localStorage;
  }
  return localStorage;
}

export function normalizeMediaKey(filePath: string): string {
  return filePath.trim().replace(/\\/g, '/').toLowerCase();
}

function readJsonMap<T>(storageKey: string): Record<string, T> {
  try {
    const storage = getStorage();
    if (!storage) return {};
    const cached = memoryMapCache.get(storageKey);
    if (cached) return cached as Record<string, T>;

    const raw = storage.getItem(storageKey);
    if (!raw) {
      const empty: Record<string, T> = {};
      memoryMapCache.set(storageKey, empty);
      return empty;
    }
    const parsed = JSON.parse(raw);
    const map: Record<string, T> =
      parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    memoryMapCache.set(storageKey, map);
    return map;
  } catch {
    return {};
  }
}

function writeJsonMap<T extends { updatedAt: number }>(
  storageKey: string,
  map: Record<string, T>,
  maxEntries: number
): void {
  try {
    const storage = getStorage();
    if (!storage) return;
    const entries = Object.entries(map);
    if (entries.length > maxEntries) {
      entries.sort((a, b) => (a[1]?.updatedAt ?? 0) - (b[1]?.updatedAt ?? 0));
      const trimmed = entries.slice(entries.length - maxEntries);
      const nextMap: Record<string, T> = {};
      for (const [k, v] of trimmed) {
        nextMap[k] = v;
      }
      memoryMapCache.set(storageKey, nextMap);
      storage.setItem(storageKey, JSON.stringify(nextMap));
      return;
    }
    memoryMapCache.set(storageKey, map);
    storage.setItem(storageKey, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

export function loadPlaybackPosition(filePath?: string): SavedPlaybackEntry | null {
  if (!filePath || !filePath.trim()) return null;
  const key = normalizeMediaKey(filePath);
  const map = readJsonMap<SavedPlaybackEntry>(PLAYBACK_PROGRESS_KEY);
  const entry = map[key];
  if (
    !entry ||
    typeof entry.currentTime !== 'number' ||
    !Number.isFinite(entry.currentTime) ||
    entry.currentTime < 0
  ) {
    return null;
  }
  return entry;
}

export function clearPlaybackPosition(filePath?: string): void {
  if (!filePath || !filePath.trim()) return;
  const key = normalizeMediaKey(filePath);
  const map = readJsonMap<SavedPlaybackEntry>(PLAYBACK_PROGRESS_KEY);
  if (key in map) {
    delete map[key];
    writeJsonMap(PLAYBACK_PROGRESS_KEY, map, MAX_PROGRESS_ENTRIES);
  }
}

export function savePlaybackPosition(
  filePath: string | undefined,
  currentTime: number,
  duration: number
): void {
  if (!filePath || !filePath.trim()) return;
  if (!Number.isFinite(currentTime) || currentTime < 1) return;

  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
  if (
    safeDuration > 0 &&
    (safeDuration - currentTime < MIN_REMAINING_SECONDS ||
      currentTime / safeDuration >= MAX_WATCHED_RATIO)
  ) {
    clearPlaybackPosition(filePath);
    return;
  }

  const key = normalizeMediaKey(filePath);
  const map = readJsonMap<SavedPlaybackEntry>(PLAYBACK_PROGRESS_KEY);
  map[key] = {
    currentTime,
    duration: safeDuration,
    updatedAt: Date.now()
  };
  writeJsonMap(PLAYBACK_PROGRESS_KEY, map, MAX_PROGRESS_ENTRIES);
}

export function saveMediaIsMusic(filePath: string | undefined, isMusic: boolean): void {
  if (!filePath || !filePath.trim()) return;
  const key = normalizeMediaKey(filePath);
  const map = readJsonMap<StoredMediaMetaEntry>(MEDIA_META_KEY);
  map[key] = {
    isMusic,
    updatedAt: Date.now()
  };
  writeJsonMap(MEDIA_META_KEY, map, MAX_MEDIA_META_ENTRIES);
}

export function resolveMediaIsMusic(
  filePath: string | undefined,
  format: string
): boolean {
  if (format === 'audio') return true;
  if (!filePath || !filePath.trim()) return false;
  const key = normalizeMediaKey(filePath);
  const map = readJsonMap<StoredMediaMetaEntry>(MEDIA_META_KEY);
  return map[key]?.isMusic === true;
}

export function shouldPromptResume({
  mode,
  savedTime,
  duration,
  isMusic,
  skipPrompt = false
}: {
  mode: ResumePlaybackMode;
  savedTime: number;
  duration: number;
  isMusic: boolean;
  skipPrompt?: boolean;
}): boolean {
  if (skipPrompt) return false;
  if (mode === 'off') return false;
  if (mode === 'non-music' && isMusic) return false;
  if (!Number.isFinite(savedTime) || savedTime < MIN_RESUME_SECONDS) return false;
  if (Number.isFinite(duration) && duration > 0) {
    if (duration - savedTime < MIN_REMAINING_SECONDS) return false;
    if (savedTime / duration >= MAX_WATCHED_RATIO) return false;
  }
  return true;
}

export function formatResumeTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}
