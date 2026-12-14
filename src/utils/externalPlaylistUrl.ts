export type ExternalPlaylistSource = 'spotify' | 'amazon' | 'apple' | 'deezer';

const AMAZON_MUSIC_HOST_RE = /^music\.amazon\.(?:com|es|com\.mx|co\.uk|de|fr|it|co\.jp|ca|com\.br|in|com\.au)$/;

export function detectExternalPlaylistSource(rawUrl: string): ExternalPlaylistSource | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!/^https:\/\//i.test(trimmed)) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  const path = parsed.pathname.toLowerCase();

  if (host === 'open.spotify.com' && (path.includes('/playlist/') || path.includes('/album/'))) {
    return 'spotify';
  }
  if (
    AMAZON_MUSIC_HOST_RE.test(host) &&
    (path.includes('/playlists/') || path.includes('/user-playlists/') || path.includes('/albums/'))
  ) {
    return 'amazon';
  }
  if (host === 'music.apple.com' && (path.includes('/playlist/') || path.includes('/album/'))) {
    return 'apple';
  }
  if (
    (host === 'deezer.com' || host === 'www.deezer.com' || host === 'api.deezer.com') &&
    (path.includes('/playlist/') || path.includes('/album/'))
  ) {
    return 'deezer';
  }

  return null;
}
