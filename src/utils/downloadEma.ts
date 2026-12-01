export interface EmaProgressInput {
  taskId: string;
  downloadedBytes?: number;
  totalBytes?: number;
  speedBytes?: number;
  speedText?: string;
  etaText?: string;
  nowMs?: number;
}

export interface EmaProgressResult {
  emaSpeedBps: number | undefined;
  remainingBytes: number | undefined;
  etaSeconds: number | null;
  formattedSpeed: string;
  formattedEta: string;
}

interface TaskEmaState {
  emaSpeedBps?: number;
  lastTimestampMs: number;
  lastDownloadedBytes?: number;
}

const EMA_TAU_SECONDS = 3.0;
const MIN_ALPHA = 0.05;
const MAX_ALPHA = 0.5;

export function parseSpeedStringToBps(speedText?: string): number | undefined {
  if (!speedText) return undefined;
  const match = speedText.trim().match(/^([\d.]+)\s*(Ki?B|Mi?B|Gi?B|B)\/s$/i);
  if (!match) return undefined;
  const val = Number(match[1]);
  if (!Number.isFinite(val) || val <= 0) return undefined;

  const unit = match[2].toLowerCase();
  const multipliers: Record<string, number> = {
    b: 1,
    kb: 1000,
    kib: 1024,
    mb: 1000 * 1000,
    mib: 1024 * 1024,
    gb: 1000 * 1000 * 1000,
    gib: 1024 * 1024 * 1024,
  };
  const mult = multipliers[unit];
  return mult ? val * mult : undefined;
}

export function formatSpeedBps(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return '0.0 MB/s';
  if (bps >= 1_000_000_000) return `${(bps / 1_000_000_000).toFixed(2)} GB/s`;
  if (bps >= 1_000_000) return `${(bps / 1_000_000).toFixed(1)} MB/s`;
  if (bps >= 1_000) return `${Math.round(bps / 1_000)} KB/s`;
  return `${Math.round(bps)} B/s`;
}

export function formatEtaSeconds(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '--:--';
  const rounded = Math.ceil(seconds);
  const hrs = Math.floor(rounded / 3600);
  const mins = Math.floor((rounded % 3600) / 60);
  const secs = rounded % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export class DownloadEmaTracker {
  private readonly states = new Map<string, TaskEmaState>();

  public update(input: EmaProgressInput): EmaProgressResult {
    const nowMs = input.nowMs ?? Date.now();
    const prev = this.states.get(input.taskId);

    const hasDownloaded =
      typeof input.downloadedBytes === 'number' &&
      Number.isFinite(input.downloadedBytes) &&
      input.downloadedBytes >= 0;
    const hasTotal =
      typeof input.totalBytes === 'number' &&
      Number.isFinite(input.totalBytes) &&
      input.totalBytes > 0;

    let instSpeed: number | undefined =
      typeof input.speedBytes === 'number' &&
      Number.isFinite(input.speedBytes) &&
      input.speedBytes > 0
        ? input.speedBytes
        : undefined;

    const dtSec = prev ? Math.max(0.001, (nowMs - prev.lastTimestampMs) / 1000) : 0;

    if (
      instSpeed === undefined &&
      prev &&
      hasDownloaded &&
      prev.lastDownloadedBytes !== undefined &&
      input.downloadedBytes! > prev.lastDownloadedBytes &&
      dtSec > 0
    ) {
      instSpeed = (input.downloadedBytes! - prev.lastDownloadedBytes) / dtSec;
    }

    if (instSpeed === undefined) {
      instSpeed = parseSpeedStringToBps(input.speedText);
    }

    let emaSpeedBps = prev?.emaSpeedBps;
    if (instSpeed !== undefined && instSpeed > 0) {
      if (emaSpeedBps === undefined || !prev) {
        emaSpeedBps = instSpeed;
      } else {
        const rawAlpha = 1 - Math.exp(-dtSec / EMA_TAU_SECONDS);
        const alpha = Math.min(MAX_ALPHA, Math.max(MIN_ALPHA, rawAlpha));
        emaSpeedBps = alpha * instSpeed + (1 - alpha) * emaSpeedBps;
      }
    }

    const remainingBytes =
      hasTotal && hasDownloaded
        ? Math.max(0, input.totalBytes! - input.downloadedBytes!)
        : undefined;

    const etaSeconds =
      remainingBytes !== undefined && emaSpeedBps !== undefined && emaSpeedBps > 0
        ? remainingBytes / emaSpeedBps
        : null;

    this.states.set(input.taskId, {
      emaSpeedBps,
      lastTimestampMs: nowMs,
      lastDownloadedBytes: hasDownloaded ? input.downloadedBytes : prev?.lastDownloadedBytes,
    });

    const formattedSpeed =
      emaSpeedBps !== undefined
        ? formatSpeedBps(emaSpeedBps)
        : input.speedText || '0.0 MB/s';

    const formattedEta =
      etaSeconds !== null
        ? formatEtaSeconds(etaSeconds)
        : input.etaText || '';

    return {
      emaSpeedBps,
      remainingBytes,
      etaSeconds,
      formattedSpeed,
      formattedEta,
    };
  }

  public remove(taskId: string): void {
    this.states.delete(taskId);
  }
}

export interface QueueTaskSnapshot {
  emaSpeedBps?: number;
  remainingBytes?: number;
  etaSeconds?: number | null;
}

export function computeQueueMetrics(activeTasks: QueueTaskSnapshot[]): {
  totalSpeedBps: number;
  formattedSpeed: string;
  etaSeconds: number | null;
  formattedEta: string;
} {
  if (activeTasks.length === 0) {
    return {
      totalSpeedBps: 0,
      formattedSpeed: '0.0 MB/s',
      etaSeconds: null,
      formattedEta: '--:--',
    };
  }

  let totalSpeedBps = 0;
  let totalRemainingBytes = 0;
  let allHaveRemaining = true;
  let maxFallbackEta: number | null = null;

  for (const task of activeTasks) {
    if (typeof task.emaSpeedBps === 'number' && task.emaSpeedBps > 0) {
      totalSpeedBps += task.emaSpeedBps;
    }
    if (typeof task.remainingBytes === 'number' && task.remainingBytes >= 0) {
      totalRemainingBytes += task.remainingBytes;
    } else {
      allHaveRemaining = false;
    }
    if (typeof task.etaSeconds === 'number' && Number.isFinite(task.etaSeconds)) {
      maxFallbackEta =
        maxFallbackEta === null ? task.etaSeconds : Math.max(maxFallbackEta, task.etaSeconds);
    }
  }

  let etaSeconds: number | null = null;
  if (allHaveRemaining && totalSpeedBps > 0) {
    etaSeconds = totalRemainingBytes / totalSpeedBps;
  } else if (maxFallbackEta !== null) {
    etaSeconds = maxFallbackEta;
  }

  return {
    totalSpeedBps,
    formattedSpeed: totalSpeedBps > 0 ? formatSpeedBps(totalSpeedBps) : '',
    etaSeconds,
    formattedEta: etaSeconds !== null ? formatEtaSeconds(etaSeconds) : '',
  };
}
