export interface PlaylistQualityOption {
  value: string;
  label: string;
  displayHeight: number;
}

export function sanitizeFolderName(name: string): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '');

  return cleaned || 'Playlist';
}

export function joinDownloadPath(baseDir: string, subdir?: string): string {
  const rawSubdir = (subdir ?? '').trim();
  if (!rawSubdir) return baseDir;
  const cleanSubdir = sanitizeFolderName(rawSubdir);
  if (!baseDir) return cleanSubdir;

  const sep = baseDir.includes('\\') ? '\\' : '/';
  const trimmedBase = baseDir.replace(/[\\/]+$/, '');
  return `${trimmedBase}${sep}${cleanSubdir}`;
}

export function hasVideoAndPlaylistParams(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl.trim());
    const hasList = url.searchParams.has('list') && (url.searchParams.get('list') || '').length > 0;
    if (!hasList) return false;
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    const isShortenerVideo = host === 'youtu.be' && url.pathname.replace(/^\/+/, '').length > 0;
    const hasV = url.searchParams.has('v') && (url.searchParams.get('v') || '').length > 0;
    return hasV || isShortenerVideo;
  } catch {
    return false;
  }
}

export function formatPlaylistTrackTitle(
  index1Based: number,
  totalCount: number,
  rawTitle: string
): string {
  const safeIndex = Math.max(1, Math.floor(index1Based));
  const padWidth = Math.max(2, String(Math.max(safeIndex, totalCount)).length);
  const prefix = String(safeIndex).padStart(padWidth, '0');
  const stripped = rawTitle.trim().replace(/^\d{1,4}\s*[-._)]\s*/, '').trim();
  const baseTitle = stripped || `Track ${prefix}`;
  return `${prefix} - ${baseTitle}`;
}

export function buildPlaylistQualityOptions(bestLabel: string): PlaylistQualityOption[] {
  return [
    { value: 'best', label: bestLabel, displayHeight: Number.POSITIVE_INFINITY },
    { value: '2160', label: '2160p 4K', displayHeight: 2160 },
    { value: '1440', label: '1440p 2K', displayHeight: 1440 },
    { value: '1080', label: '1080p Full HD', displayHeight: 1080 },
    { value: '720', label: '720p HD', displayHeight: 720 },
    { value: '480', label: '480p', displayHeight: 480 },
    { value: '360', label: '360p', displayHeight: 360 },
  ];
}
