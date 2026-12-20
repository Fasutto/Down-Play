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

export function formatSecondsToTimestamp(seconds: number, includeMs = false): string {
  if (!includeMs) {
    return formatDuration(seconds, false);
  }
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00.000';
  const totalMs = Math.round(seconds * 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const msStr = String(ms).padStart(3, '0');
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${msStr}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}.${msStr}`;
}

export interface TimeParts {
  hours: number;
  minutes: number;
  seconds: number;
  ms: number;
}

export function splitSecondsToParts(totalSeconds: number): TimeParts {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) {
    return { hours: 0, minutes: 0, seconds: 0, ms: 0 };
  }
  const totalMs = Math.round(totalSeconds * 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  return { hours, minutes, seconds, ms };
}

export function partsToSeconds(parts: TimeParts): number {
  const h = Math.max(0, Math.floor(parts.hours || 0));
  const m = Math.max(0, Math.min(59, Math.floor(parts.minutes || 0)));
  const s = Math.max(0, Math.min(59, Math.floor(parts.seconds || 0)));
  const ms = Math.max(0, Math.min(999, Math.floor(parts.ms || 0)));
  return Number((h * 3600 + m * 60 + s + ms / 1000).toFixed(3));
}

export type ClipRangeValidation =
  | { valid: true; startSec: number; endSec: number }
  | { valid: false; reason: 'invalid_format' | 'invalid_order' | 'exceeds_duration' };

export function validateClipSeconds(
  startSec: number,
  endSec: number,
  duration?: number
): ClipRangeValidation {
  if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || startSec < 0 || endSec < 0) {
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
  return validateClipSeconds(startSec, endSec, duration);
}
