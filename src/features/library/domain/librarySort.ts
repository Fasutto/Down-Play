export type LibrarySortMode = 'newest' | 'oldest' | 'name' | 'size';

export const LIBRARY_SORT_STORAGE_KEY = 'downplay.library.sort';

const VALID_SORT_MODES = new Set<LibrarySortMode>(['newest', 'oldest', 'name', 'size']);

export interface SortableLibraryItem {
  title: string;
  createdAt: number;
  totalBytes?: number;
}

export interface SortablePlaylistGroup<T extends SortableLibraryItem = SortableLibraryItem> {
  isSingle: boolean;
  name: string;
  items: T[];
}

export function normalizeLibrarySortMode(raw: string | null | undefined): LibrarySortMode {
  if (raw && VALID_SORT_MODES.has(raw as LibrarySortMode)) {
    return raw as LibrarySortMode;
  }
  return 'newest';
}

export function loadLibrarySortMode(): LibrarySortMode {
  try {
    if (typeof localStorage === 'undefined') return 'newest';
    return normalizeLibrarySortMode(localStorage.getItem(LIBRARY_SORT_STORAGE_KEY));
  } catch {
    return 'newest';
  }
}

export function saveLibrarySortMode(mode: LibrarySortMode): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LIBRARY_SORT_STORAGE_KEY, mode);
    }
  } catch {
    // Ignore storage quota / privacy errors
  }
}

export function sortLibraryItems<T extends SortableLibraryItem>(
  items: readonly T[],
  mode: LibrarySortMode,
): T[] {
  const copy = [...items];
  copy.sort((a, b) => {
    switch (mode) {
      case 'oldest': {
        const diff = (a.createdAt || 0) - (b.createdAt || 0);
        return diff !== 0 ? diff : a.title.localeCompare(b.title);
      }
      case 'name': {
        const cmp = a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true });
        return cmp !== 0 ? cmp : (b.createdAt || 0) - (a.createdAt || 0);
      }
      case 'size': {
        const diff = (b.totalBytes || 0) - (a.totalBytes || 0);
        return diff !== 0 ? diff : a.title.localeCompare(b.title);
      }
      case 'newest':
      default: {
        const diff = (b.createdAt || 0) - (a.createdAt || 0);
        return diff !== 0 ? diff : a.title.localeCompare(b.title);
      }
    }
  });
  return copy;
}

const TRACK_NUMBER_PREFIX_RE = /^(\d{1,4})\s*[-._)]\s*/;

export function extractTrackNumberPrefix(title: string): number | null {
  const match = TRACK_NUMBER_PREFIX_RE.exec(title.trim());
  if (!match) return null;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) ? parsed : null;
}

function sortPlaylistFolderItems<T extends SortableLibraryItem>(
  items: readonly T[],
  mode: LibrarySortMode,
): T[] {
  if (mode === 'newest' && items.length >= 2) {
    const numberedCount = items.reduce(
      (acc, item) => acc + (extractTrackNumberPrefix(item.title) !== null ? 1 : 0),
      0,
    );
    if (numberedCount * 2 >= items.length) {
      return [...items].sort((a, b) => {
        const na = extractTrackNumberPrefix(a.title);
        const nb = extractTrackNumberPrefix(b.title);
        if (na !== null && nb !== null && na !== nb) return na - nb;
        if (na !== null && nb === null) return -1;
        if (na === null && nb !== null) return 1;
        return a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true });
      });
    }
  }
  return sortLibraryItems(items, mode);
}

export function sortPlaylistGroups<T extends SortableLibraryItem, G extends SortablePlaylistGroup<T>>(
  groups: readonly G[],
  mode: LibrarySortMode,
): G[] {
  const copy = groups.map((group) => ({
    ...group,
    items: group.isSingle ? sortLibraryItems(group.items, mode) : sortPlaylistFolderItems(group.items, mode),
  }));

  copy.sort((a, b) => {
    if (a.isSingle !== b.isSingle) return a.isSingle ? 1 : -1;
    switch (mode) {
      case 'oldest': {
        const minA = a.items.length ? Math.min(...a.items.map((i) => i.createdAt || 0)) : 0;
        const minB = b.items.length ? Math.min(...b.items.map((i) => i.createdAt || 0)) : 0;
        return minA !== minB ? minA - minB : a.name.localeCompare(b.name);
      }
      case 'name': {
        const cmp = a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
        if (cmp !== 0) return cmp;
        const maxA = a.items.length ? Math.max(...a.items.map((i) => i.createdAt || 0)) : 0;
        const maxB = b.items.length ? Math.max(...b.items.map((i) => i.createdAt || 0)) : 0;
        return maxB - maxA;
      }
      case 'size': {
        const sumA = a.items.reduce((acc, item) => acc + (item.totalBytes || 0), 0);
        const sumB = b.items.reduce((acc, item) => acc + (item.totalBytes || 0), 0);
        return sumB !== sumA ? sumB - sumA : a.name.localeCompare(b.name);
      }
      case 'newest':
      default: {
        const maxA = a.items.length ? Math.max(...a.items.map((i) => i.createdAt || 0)) : 0;
        const maxB = b.items.length ? Math.max(...b.items.map((i) => i.createdAt || 0)) : 0;
        return maxB !== maxA ? maxB - maxA : a.name.localeCompare(b.name);
      }
    }
  });

  return copy;
}
