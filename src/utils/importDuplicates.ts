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

export function findDownloadedTrackIndices(
  tracks: DuplicateCheckTrackLike[],
  existingTitles: string[]
): Set<number> {
  const existingKeys = new Set<string>();
  for (const rawTitle of existingTitles) {
    const k = normalizeDuplicateKey(rawTitle);
    if (k.length >= 2) existingKeys.add(k);
  }
  const matchedIndices = new Set<number>();
  if (existingKeys.size === 0) return matchedIndices;

  for (const track of tracks) {
    const candidates = [
      track.source.title,
      track.source.artist ? `${track.source.artist} ${track.source.title}` : '',
      track.matched?.title || '',
    ];
    for (const cand of candidates) {
      const key = normalizeDuplicateKey(cand);
      if (key.length >= 2 && existingKeys.has(key)) {
        matchedIndices.add(track.index);
        break;
      }
    }
  }
  return matchedIndices;
}
