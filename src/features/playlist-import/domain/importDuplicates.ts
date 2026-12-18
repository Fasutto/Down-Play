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
const CJK_CHAR_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\u1100-\u11ff\u3130-\u318f]/;
const LATIN_CHAR_RE = /[a-zA-Z]/;

function extractBilingualVariantKeys(raw: string): string[] {
  const cleaned = raw
    .replace(/\.(mp3|mp4|webm|m4a|mkv|opus|wav)$/i, '')
    .replace(/[\(\[][^\)\]]*[\)\]]/g, ' ')
    .trim();
  if (!CJK_CHAR_RE.test(cleaned) || !LATIN_CHAR_RE.test(cleaned)) {
    return [];
  }

  const tokens = cleaned.split(/\s+/).filter(Boolean);
  if (tokens.length < 2) return [];

  let firstCjk = -1;
  let lastCjk = -1;
  for (let i = 0; i < tokens.length; i++) {
    if (CJK_CHAR_RE.test(tokens[i])) {
      if (firstCjk === -1) firstCjk = i;
      lastCjk = i;
    }
  }

  const variants: string[] = [];
  const pushVariant = (slice: string[]) => {
    if (slice.length === 0) return;
    const key = normalizeDuplicateKey(slice.join(' '));
    if (key.length >= 4) variants.push(key);
  };

  if (lastCjk >= 0 && lastCjk < tokens.length - 1) {
    pushVariant(tokens.slice(lastCjk + 1));
  }
  if (firstCjk > 0) {
    pushVariant(tokens.slice(0, firstCjk));
  }
  if (firstCjk >= 0 && lastCjk >= firstCjk) {
    const cjkSlice = tokens.slice(firstCjk, lastCjk + 1);
    if (cjkSlice.length < tokens.length) {
      pushVariant(cjkSlice);
    }
  }
  return variants;
}

export function buildExistingDuplicateKeySet(existingTitles: string[]): Set<string> {
  const existingKeys = new Set<string>();
  const addTitle = (title: string) => {
    const k = normalizeDuplicateKey(title);
    if (k.length >= 2) existingKeys.add(k);
    for (const variant of extractBilingualVariantKeys(title)) {
      existingKeys.add(variant);
    }
  };
  for (const rawTitle of existingTitles) {
    addTitle(rawTitle);
    const withoutPrefix = rawTitle.trim().replace(LEADING_TRACK_NUM_RE, '');
    if (withoutPrefix !== rawTitle.trim()) {
      addTitle(withoutPrefix);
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
    if (!cand) continue;
    const key = normalizeDuplicateKey(cand);
    if (key.length >= 2 && existingKeys.has(key)) {
      return true;
    }
    for (const variant of extractBilingualVariantKeys(cand)) {
      if (existingKeys.has(variant)) {
        return true;
      }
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
