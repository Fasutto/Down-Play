import type { VideoMetadata } from '../types';

export interface VideoQualityOption {
  value: string;
  label: string;
  displayHeight: number;
}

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

  const seen = new Map<string, VideoQualityOption>();

  for (const format of formats) {
    if (!format.hasVideo || format.ext === 'mhtml') continue;

    const { width, height } = parseDimensions(format);
    if (!height || height <= 0) continue;

    const displayHeight = width && width < height ? width : height;
    const value = String(height);

    if (!seen.has(value)) {
      seen.set(value, {
        value,
        label: formatQualityLabel(displayHeight),
        displayHeight,
      });
    }
  }

  const sorted = Array.from(seen.values()).sort((a, b) => {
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
