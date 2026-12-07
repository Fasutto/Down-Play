export function parseTimestampToSeconds(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const parts = trimmed.split(':');
  if (parts.length > 3) return null;

  const nums: number[] = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i].trim();
    if (!/^\d+(?:\.\d+)?$/.test(p)) return null;
    // Only the last component (seconds) may contain decimals; minutes/seconds after first must be < 60
    if (i < parts.length - 1 && p.includes('.')) return null;
    const val = Number(p);
    if (!Number.isFinite(val) || val < 0) return null;
    if (i > 0 && val >= 60) return null;
    nums.push(val);
  }

  if (nums.length === 1) return nums[0];
  if (nums.length === 2) return nums[0] * 60 + nums[1];
  return nums[0] * 3600 + nums[1] * 60 + nums[2];
}

export function formatDuration(seconds: number, padMinutes = false): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return padMinutes ? '00:00' : '0:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  const minsStr = padMinutes ? String(mins).padStart(2, '0') : String(mins);
  return `${minsStr}:${String(secs).padStart(2, '0')}`;
}

export function formatSecondsToTimestamp(seconds: number): string {
  return formatDuration(seconds, false);
}

export type ClipRangeValidation =
  | { valid: true; startSec: number; endSec: number }
  | { valid: false; reason: 'invalid_format' | 'invalid_order' | 'exceeds_duration' };

export function validateClipRange(
  startRaw: string,
  endRaw: string,
  duration?: number
): ClipRangeValidation {
  const startSec = parseTimestampToSeconds(startRaw);
  const endSec = parseTimestampToSeconds(endRaw);
  if (startSec === null || endSec === null) {
    return { valid: false, reason: 'invalid_format' };
  }
  if (endSec <= startSec) {
    return { valid: false, reason: 'invalid_order' };
  }
  if (typeof duration === 'number' && Number.isFinite(duration) && duration > 0 && endSec > duration + 1) {
    return { valid: false, reason: 'exceeds_duration' };
  }
  return { valid: true, startSec, endSec };
}
