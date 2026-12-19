export interface LrcLine {
  time: number;
  text: string;
}

const TIMESTAMP_RE = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;

export function parseLrc(raw: string): LrcLine[] {
  if (!raw || typeof raw !== 'string') return [];
  const entries: LrcLine[] = [];

  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    TIMESTAMP_RE.lastIndex = 0;
    const times: number[] = [];
    let lastEnd = 0;
    let match: RegExpExecArray | null;
    while ((match = TIMESTAMP_RE.exec(line)) !== null) {
      const mins = Number(match[1]);
      const secs = Number(match[2]);
      const fracRaw = match[3] || '';
      const frac =
        fracRaw.length === 0
          ? 0
          : fracRaw.length === 3
            ? Number(fracRaw) / 1000
            : Number(fracRaw.padEnd(2, '0')) / 100;
      if (Number.isFinite(mins) && Number.isFinite(secs) && secs < 60 && Number.isFinite(frac)) {
        times.push(mins * 60 + secs + frac);
      }
      lastEnd = match.index + match[0].length;
    }

    if (times.length === 0) continue;
    const text = line.slice(lastEnd).replace(TIMESTAMP_RE, '').trim();
    if (!text) continue;

    for (const t of times) {
      entries.push({ time: t, text });
    }
  }

  entries.sort((a, b) => a.time - b.time);
  return entries;
}

export function findActiveLrcIndex(lines: LrcLine[], currentTime: number): number {
  if (lines.length === 0 || !Number.isFinite(currentTime) || currentTime < lines[0].time) {
    return -1;
  }

  let lo = 0;
  let hi = lines.length - 1;
  let ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].time <= currentTime + 0.05) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}
