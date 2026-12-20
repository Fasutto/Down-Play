import type { VideoMetadata } from '../../../shared/types';

export interface VideoQualityOption {
  value: string;
  label: string;
  displayHeight: number;
}

const STANDARD_TIERS = [4320, 2160, 1440, 1080, 720, 480, 360, 240, 144] as const;

function parseDimensions(format: NonNullable<VideoMetadata['formats']>[number]): {
  width?: number;
  height?: number;
} {
  if (typeof format.height === 'number' && format.height > 0) {
    return {
      width: typeof format.width === 'number' && format.width > 0 ? format.width : undefined,
      height: format.height,
    };
  }

  const res = format.resolution?.trim() ?? '';
  const whMatch = res.match(/^(\d+)x(\d+)$/i);
  if (whMatch) {
    const w = Number(whMatch[1]);
    const h = Number(whMatch[2]);
    if (w > 0 && h > 0) return { width: w, height: h };
  }

  const pMatch = res.match(/^(\d+)p$/i);
  if (pMatch) {
    const h = Number(pMatch[1]);
    if (h > 0) return { height: h };
  }

  return {};
}

export function parseFormatNoteHeight(formatNote?: string): number | undefined {
  if (!formatNote) return undefined;
  const match = formatNote.trim().match(/(?:^|\b)(\d{3,4})p(?:\d+|\b)/i);
  if (!match) return undefined;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function inferUltrawideTier(width: number, height: number): number {
  const nominal16x9Height = (width * 9) / 16;
  let bestTier: number | undefined;
  let bestDiff = Infinity;

  for (const tier of STANDARD_TIERS) {
    const relDiff = Math.abs(nominal16x9Height - tier) / tier;
    if (relDiff <= 0.04 && relDiff < bestDiff) {
      bestDiff = relDiff;
      bestTier = tier;
    }
  }

  return bestTier ?? height;
}

export function formatQualityLabel(displayHeight: number): string {
  if (displayHeight >= 4320) return `${displayHeight}p 8K`;
  if (displayHeight >= 2160) return `${displayHeight}p 4K`;
  if (displayHeight >= 1440) return `${displayHeight}p 2K`;
  if (displayHeight === 1080) return '1080p Full HD';
  if (displayHeight === 720) return '720p HD';
  return `${displayHeight}p`;
}

export function extractVideoQualityOptions(
  formats: VideoMetadata['formats'] | undefined,
  bestLabel: string
): VideoQualityOption[] {
  const bestOption: VideoQualityOption = {
    value: 'best',
    label: bestLabel,
    displayHeight: Number.POSITIVE_INFINITY,
  };

  if (!formats || formats.length === 0) {
    return [bestOption];
  }

  const seen = new Map<string, VideoQualityOption & { fromNote: boolean }>();

  for (const format of formats) {
    if (!format.hasVideo || format.ext === 'mhtml') continue;

    const { width, height } = parseDimensions(format);
    if (!height || height <= 0) continue;

    const noteHeight = parseFormatNoteHeight(format.formatNote);
    let displayHeight: number;
    if (noteHeight !== undefined) {
      displayHeight = noteHeight;
    } else if (width && width < height) {
      displayHeight = width;
    } else if (width && width / height > 1.85) {
      displayHeight = inferUltrawideTier(width, height);
    } else {
      displayHeight = height;
    }

    const value = String(height);
    const existing = seen.get(value);
    if (!existing || (!existing.fromNote && noteHeight !== undefined)) {
      seen.set(value, {
        value,
        label: formatQualityLabel(displayHeight),
        displayHeight,
        fromNote: noteHeight !== undefined,
      });
    }
  }

  const sorted = Array.from(seen.values())
    .map(({ value, label, displayHeight }) => ({ value, label, displayHeight }))
    .sort((a, b) => {
      if (b.displayHeight !== a.displayHeight) {
        return b.displayHeight - a.displayHeight;
      }
      return Number(b.value) - Number(a.value);
    });

  return [bestOption, ...sorted];
}

export function resolveAvailableQuality(
  current: string | null,
  options: VideoQualityOption[]
): string {
  if (current && options.some((opt) => opt.value === current)) {
    return current;
  }
  return 'best';
}
