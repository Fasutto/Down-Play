const SUPPORTED_DOMAINS = [
  'youtube.com',
  'youtu.be',
  'tiktok.com',
  'instagram.com',
  'instagr.am',
  'facebook.com',
  'fb.watch',
  'fb.com',
  'x.com',
  'twitter.com',
  'twitch.tv',
  'vimeo.com',
  'reddit.com',
  'v.redd.it',
  'redd.it',
  'dailymotion.com',
  'dai.ly',
  'soundcloud.com',
  'kick.com',
  'rumble.com',
  'bilibili.com',
  'b23.tv',
  'threads.net',
  'threads.com',
  'bandcamp.com',
  'streamable.com',
  'loom.com',
  'bsky.app',
] as const;

const SHORTENER_DOMAINS = new Set([
  'youtu.be',
  'fb.watch',
  'dai.ly',
  'v.redd.it',
  'redd.it',
  'b23.tv',
]);

const IGNORED_PATH_SEGMENTS = new Set([
  'home',
  'explore',
  'feed',
  'notifications',
  'messages',
  'settings',
  'search',
]);

function matchesDomain(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

export function isSupportedAutoPasteUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const matchedDomain = SUPPORTED_DOMAINS.find((domain) => matchesDomain(host, domain));
  if (!matchedDomain) {
    return false;
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  const hasPath = cleanPath.length > 0 && cleanPath !== '/';
  const hasSearch = parsed.search.length > 1;

  if (SHORTENER_DOMAINS.has(matchedDomain)) {
    return hasPath;
  }

  if (!hasPath && !hasSearch) {
    return false;
  }

  const firstSegment = cleanPath.replace(/^\/+/, '').split('/')[0]?.toLowerCase() ?? '';
  if (!hasSearch && IGNORED_PATH_SEGMENTS.has(firstSegment) && cleanPath.split('/').filter(Boolean).length === 1) {
    return false;
  }

  return true;
}
