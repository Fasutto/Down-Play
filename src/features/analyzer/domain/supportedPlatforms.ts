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

const VALID_MEDIA_URL_REGEX =
  /^https?:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}(?::\d{1,5})?(?:[/?#][^\s]*)?$/i;

export type MediaUrlValidationReason = 'empty' | 'protocol' | 'invalid';

function matchesDomain(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

function hasMediaResourcePath(parsed: URL, matchedDomain?: string): boolean {
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  const hasPath = cleanPath.length > 0 && cleanPath !== '/';
  const hasSearch = parsed.search.length > 1;

  if (matchedDomain && SHORTENER_DOMAINS.has(matchedDomain)) {
    return hasPath;
  }

  if (!hasPath && !hasSearch) {
    return false;
  }

  const firstSegment = cleanPath.replace(/^\/+/, '').split('/')[0]?.toLowerCase() ?? '';
  if (
    !hasSearch &&
    IGNORED_PATH_SEGMENTS.has(firstSegment) &&
    (firstSegment === 'feed' || cleanPath.split('/').filter(Boolean).length === 1)
  ) {
    return false;
  }

  return true;
}

export function validateMediaUrl(
  raw: string
): { valid: true; url: string } | { valid: false; reason: MediaUrlValidationReason } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: false, reason: 'empty' };
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    return { valid: false, reason: 'protocol' };
  }
  if (/\s/.test(trimmed) || !VALID_MEDIA_URL_REGEX.test(trimmed)) {
    return { valid: false, reason: 'invalid' };
  }
  try {
    const parsed = new URL(trimmed);
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
      return { valid: false, reason: 'invalid' };
    }
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const matchedDomain = SUPPORTED_DOMAINS.find((domain) => matchesDomain(host, domain));
    if (!hasMediaResourcePath(parsed, matchedDomain)) {
      return { valid: false, reason: 'invalid' };
    }
    return { valid: true, url: trimmed };
  } catch {
    return { valid: false, reason: 'invalid' };
  }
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

  return hasMediaResourcePath(parsed, matchedDomain);
}
