import { STORAGE_KEYS } from '../constants/storageKeys.ts';

export const MIN_UI_ZOOM = 0.7;
export const MAX_UI_ZOOM = 2.0;
export const DEFAULT_UI_ZOOM = 1.0;
export const UI_ZOOM_STEP = 0.1;

export function clampUiZoom(raw: number): number {
  if (!Number.isFinite(raw)) {
    return DEFAULT_UI_ZOOM;
  }
  const clamped = Math.min(MAX_UI_ZOOM, Math.max(MIN_UI_ZOOM, raw));
  return Math.round(clamped * 100) / 100;
}

export function stepUiZoom(current: number, direction: 1 | -1): number {
  return clampUiZoom(current + direction * UI_ZOOM_STEP);
}

export function loadUiZoom(): number {
  try {
    if (typeof localStorage === 'undefined') {
      return DEFAULT_UI_ZOOM;
    }
    const raw = localStorage.getItem(STORAGE_KEYS.uiZoom);
    if (!raw) {
      return DEFAULT_UI_ZOOM;
    }
    return clampUiZoom(parseFloat(raw));
  } catch {
    return DEFAULT_UI_ZOOM;
  }
}

export function saveUiZoom(zoom: number): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEYS.uiZoom, String(clampUiZoom(zoom)));
    }
  } catch {
    // Ignore storage quota / privacy errors
  }
}
