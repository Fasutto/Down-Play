export function normalizeDuplicateKey(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\.(mp3|mp4|webm|m4a|mkv|opus|wav)$/i, '')
    .replace(/[\(\[][^\)\]]*[\)\]]/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export interface DuplicateCheckTrackLike {
  index: number;
  source: {
    title: string;
    artist: string;
  };
  matched?: {
    title: string;
  };
}

const LEADING_TRACK_NUM_RE = /^\d{1,4}\s*[-._)]\s*/;

export function buildExistingDuplicateKeySet(existingTitles: string[]): Set<string> {
  const existingKeys = new Set<string>();
  for (const rawTitle of existingTitles) {
    const k = normalizeDuplicateKey(rawTitle);
    if (k.length >= 2) existingKeys.add(k);
    const withoutPrefix = rawTitle.trim().replace(LEADING_TRACK_NUM_RE, '');
    if (withoutPrefix !== rawTitle.trim()) {
      const strippedKey = normalizeDuplicateKey(withoutPrefix);
      if (strippedKey.length >= 2) existingKeys.add(strippedKey);
    }
  }
  return existingKeys;
}

export function isTrackInDuplicateKeySet(
  track: DuplicateCheckTrackLike,
  existingKeys: Set<string>
): boolean {
  if (existingKeys.size === 0) return false;
  const candidates = [
    track.source.title,
    track.source.artist ? `${track.source.artist} ${track.source.title}` : '',
    track.matched?.title || '',
  ];
  for (const cand of candidates) {
    const key = normalizeDuplicateKey(cand);
    if (key.length >= 2 && existingKeys.has(key)) {
      return true;
    }
  }
  return false;
}

export function findDownloadedTrackIndices(
  tracks: DuplicateCheckTrackLike[],
  existingTitles: string[],
  precomputedKeySet?: Set<string>
): Set<number> {
  const existingKeys = precomputedKeySet ?? buildExistingDuplicateKeySet(existingTitles);
  const matchedIndices = new Set<number>();
  if (existingKeys.size === 0) return matchedIndices;

  for (const track of tracks) {
    if (isTrackInDuplicateKeySet(track, existingKeys)) {
      matchedIndices.add(track.index);
    }
  }
  return matchedIndices;
}
