export const CUSTOM_PLAYLISTS_STORAGE_KEY = 'downplay_custom_playlists';

export interface CustomPlaylist {
  id: string;
  name: string;
  filePaths: string[];
  createdAt: number;
}

export interface StorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function resolveStorage(adapter?: StorageAdapter): StorageAdapter | null {
  if (adapter) return adapter;
  if (typeof localStorage !== 'undefined') return localStorage;
  return null;
}

export function normalizeMediaPathKey(filePath: string): string {
  return filePath.replace(/\\/g, '/').trim().toLowerCase();
}

export function loadCustomPlaylists(adapter?: StorageAdapter): CustomPlaylist[] {
  const store = resolveStorage(adapter);
  if (!store) return [];
  try {
    const raw = store.getItem(CUSTOM_PLAYLISTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((p) => p && typeof p.id === 'string' && typeof p.name === 'string' && Array.isArray(p.filePaths))
      .map((p) => ({
        id: p.id,
        name: p.name.trim(),
        filePaths: p.filePaths.filter((fp: unknown): fp is string => typeof fp === 'string' && fp.trim().length > 0),
        createdAt: typeof p.createdAt === 'number' ? p.createdAt : Date.now()
      }))
      .filter((p) => p.name.length > 0);
  } catch {
    return [];
  }
}

export function saveCustomPlaylists(playlists: CustomPlaylist[], adapter?: StorageAdapter): void {
  const store = resolveStorage(adapter);
  if (!store) return;
  try {
    store.setItem(CUSTOM_PLAYLISTS_STORAGE_KEY, JSON.stringify(playlists));
  } catch {
    // ignore quota errors
  }
}

export function createCustomPlaylist(
  playlists: CustomPlaylist[],
  name: string,
  initialFilePath?: string
): { playlists: CustomPlaylist[]; created: CustomPlaylist | null } {
  const cleanName = name.trim();
  if (!cleanName) return { playlists, created: null };

  const created: CustomPlaylist = {
    id: `pl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    name: cleanName,
    filePaths: initialFilePath?.trim() ? [initialFilePath.trim()] : [],
    createdAt: Date.now()
  };

  return {
    playlists: [created, ...playlists],
    created
  };
}

export function renameCustomPlaylist(
  playlists: CustomPlaylist[],
  playlistId: string,
  newName: string
): CustomPlaylist[] {
  const cleanName = newName.trim();
  if (!cleanName) return playlists;
  return playlists.map((p) => (p.id === playlistId ? { ...p, name: cleanName } : p));
}

export function deleteCustomPlaylist(playlists: CustomPlaylist[], playlistId: string): CustomPlaylist[] {
  return playlists.filter((p) => p.id !== playlistId);
}

export function addFileToPlaylist(
  playlists: CustomPlaylist[],
  playlistId: string,
  filePath: string
): CustomPlaylist[] {
  const cleanPath = filePath.trim();
  if (!cleanPath) return playlists;
  const targetKey = normalizeMediaPathKey(cleanPath);
  return playlists.map((p) => {
    if (p.id !== playlistId) return p;
    if (p.filePaths.some((fp) => normalizeMediaPathKey(fp) === targetKey)) {
      return p;
    }
    return { ...p, filePaths: [...p.filePaths, cleanPath] };
  });
}

export function removeFileFromPlaylist(
  playlists: CustomPlaylist[],
  playlistId: string,
  filePath: string
): CustomPlaylist[] {
  const targetKey = normalizeMediaPathKey(filePath);
  return playlists.map((p) => {
    if (p.id !== playlistId) return p;
    const filtered = p.filePaths.filter((fp) => normalizeMediaPathKey(fp) !== targetKey);
    return filtered.length === p.filePaths.length ? p : { ...p, filePaths: filtered };
  });
}

export function pruneMissingFiles(
  playlists: CustomPlaylist[],
  existingPaths: Iterable<string>,
  rootDir?: string
): CustomPlaylist[] {
  const existingKeys = new Set<string>();
  for (const p of existingPaths) {
    if (p) existingKeys.add(normalizeMediaPathKey(p));
  }
  const rootPrefix = rootDir
    ? `${normalizeMediaPathKey(rootDir).replace(/\/+$/, '')}/`
    : null;
  let anyChanged = false;
  const next = playlists.map((pl) => {
    const nextPaths = pl.filePaths.filter((fp) => {
      const k = normalizeMediaPathKey(fp);
      if (rootPrefix && !k.startsWith(rootPrefix)) return true;
      return existingKeys.has(k);
    });
    if (nextPaths.length !== pl.filePaths.length) {
      anyChanged = true;
      return { ...pl, filePaths: nextPaths };
    }
    return pl;
  });
  return anyChanged ? next : playlists;
}
