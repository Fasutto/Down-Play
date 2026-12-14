export interface EmaProgressInput {
  taskId: string;
  downloadedBytes?: number;
  totalBytes?: number;
  speedBytes?: number;
  speedText?: string;
  etaText?: string;
  stage?: 'downloading' | 'merging';
  format?: 'video' | 'audio';
  duration?: number;
  nowMs?: number;
}

export interface EmaProgressResult {
  emaSpeedBps: number | undefined;
  remainingBytes: number | undefined;
  totalBytes: number | undefined;
  etaSeconds: number | null;
  formattedSpeed: string;
  formattedEta: string;
}

interface TaskEmaState {
  startedAtMs: number;
  emaSpeedBps?: number;
  smoothedEtaSeconds?: number;
  lastTimestampMs: number;
  lastDownloadedBytes?: number;
  lastStreamTotalBytes?: number;
  cumulativePrevStreamsBytes: number;
  lastDisplayMs?: number;
  displayedSpeed?: string;
  displayedEta?: string;
  format?: 'video' | 'audio';
  duration?: number;
  stage?: 'downloading' | 'merging';
}

interface HistoricalTaskSample {
  bytes: number;
  duration?: number;
  format?: 'video' | 'audio';
}

interface QueueSmootherState {
  smoothedSpeedBps?: number;
  smoothedEtaSeconds?: number;
  lastUpdateMs?: number;
  lastDisplayMs?: number;
  displayedSpeed: string;
  displayedEta: string;
  lastWorkloadCount: number;
}

export const EMA_TAU_SECONDS = 8.0;
const ETA_TAU_SECONDS = 5.0;
const MIN_ALPHA = 0.01;
const MAX_ALPHA = 0.3;
const DISPLAY_UPDATE_INTERVAL_MS = 800;

const WARMUP_WINDOW_MS = 2500;
const QUEUE_SPEED_TAU_SECONDS = 10.0;
const QUEUE_WARMUP_DECAY_TAU_SECONDS = 25.0;
const QUEUE_ETA_TAU_SECONDS = 10.0;
const QUEUE_DISPLAY_INTERVAL_MS = 1200;
const MAX_HISTORY_SAMPLES = 200;
const VIDEO_AUDIO_PASS_ALLOWANCE = 0.06;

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

export function computeMedian(values: number[]): number | undefined {
  const valid = values.filter((v) => Number.isFinite(v) && v > 0).sort((a, b) => a - b);
  if (valid.length === 0) return undefined;
  const mid = Math.floor(valid.length / 2);
  if (valid.length % 2 === 1) {
    return valid[mid];
  }
  return (valid[mid - 1] + valid[mid]) / 2;
}

function estimateTaskBytesFromHistory(
  task: { duration?: number; format?: 'video' | 'audio' },
  samples: HistoricalTaskSample[],
  fallbackBytes?: number
): number | undefined {
  if (samples.length > 0) {
    const formatMatches = task.format
      ? samples.filter((s) => s.format === task.format)
      : [];
    const pool = formatMatches.length > 0 ? formatMatches : samples;

    if (typeof task.duration === 'number' && Number.isFinite(task.duration) && task.duration >= 5) {
      const rateSamples = pool
        .filter((s) => typeof s.duration === 'number' && Number.isFinite(s.duration) && s.duration >= 5)
        .map((s) => s.bytes / s.duration!);
      const medianRate = computeMedian(rateSamples);
      if (medianRate !== undefined) {
        return medianRate * task.duration;
      }
    }

    const medianSize = computeMedian(pool.map((s) => s.bytes));
    if (medianSize !== undefined) {
      return medianSize;
    }
  }

  return fallbackBytes;
}

export interface QueueTaskSnapshot {
  id?: string;
  status?: 'pending' | 'downloading' | 'paused' | 'completed' | 'error' | 'cancelled';
  stage?: 'downloading' | 'merging';
  format?: 'video' | 'audio';
  duration?: number;
  emaSpeedBps?: number;
  remainingBytes?: number;
  totalBytes?: number;
  etaSeconds?: number | null;
}

export class DownloadEmaTracker {
  private readonly states = new Map<string, TaskEmaState>();
  private readonly history = new Map<string, HistoricalTaskSample>();
  private queueState: QueueSmootherState = {
    displayedSpeed: '0.0 MB/s',
    displayedEta: '--:--',
    lastWorkloadCount: 0,
  };

  private recordHistory(
    taskId: string,
    bytes: number,
    format?: 'video' | 'audio',
    duration?: number
  ): void {
    if (!Number.isFinite(bytes) || bytes < 32_768) return;
    const existing = this.history.get(taskId);
    const mergedBytes = Math.max(existing?.bytes ?? 0, bytes);
    const mergedFormat = format ?? existing?.format;
    const mergedDuration =
      typeof duration === 'number' && duration > 0 ? duration : existing?.duration;

    if (!existing && this.history.size >= MAX_HISTORY_SAMPLES) {
      const oldestKey = this.history.keys().next().value;
      if (oldestKey !== undefined) {
        this.history.delete(oldestKey);
      }
    }

    this.history.set(taskId, {
      bytes: mergedBytes,
      format: mergedFormat,
      duration: mergedDuration,
    });
  }

  public update(input: EmaProgressInput): EmaProgressResult {
    const nowMs = input.nowMs ?? Date.now();
    const prev = this.states.get(input.taskId);
    const startedAtMs = prev?.startedAtMs ?? nowMs;
    const format = input.format ?? prev?.format;
    const duration = input.duration ?? prev?.duration;
    const stage = input.stage ?? prev?.stage ?? 'downloading';

    if (stage === 'merging') {
      const cumulativeTotal =
        prev !== undefined
          ? prev.cumulativePrevStreamsBytes + (prev.lastStreamTotalBytes ?? prev.lastDownloadedBytes ?? 0)
          : input.totalBytes;
      if (cumulativeTotal !== undefined && cumulativeTotal > 0) {
        this.recordHistory(input.taskId, cumulativeTotal, format, duration);
      }
      const prevSpeed = prev?.displayedSpeed || (prev?.emaSpeedBps ? formatSpeedBps(prev.emaSpeedBps) : '0.0 MB/s');
      this.states.set(input.taskId, {
        startedAtMs,
        emaSpeedBps: prev?.emaSpeedBps,
        smoothedEtaSeconds: 0,
        lastTimestampMs: nowMs,
        lastDownloadedBytes: prev?.lastDownloadedBytes,
        lastStreamTotalBytes: prev?.lastStreamTotalBytes,
        cumulativePrevStreamsBytes: prev?.cumulativePrevStreamsBytes ?? 0,
        lastDisplayMs: nowMs,
        displayedSpeed: prevSpeed,
        displayedEta: '',
        format,
        duration,
        stage: 'merging',
      });
      return {
        emaSpeedBps: prev?.emaSpeedBps,
        remainingBytes: 0,
        totalBytes: cumulativeTotal && cumulativeTotal > 0 ? cumulativeTotal : prev?.lastStreamTotalBytes,
        etaSeconds: 0,
        formattedSpeed: prevSpeed,
        formattedEta: '',
      };
    }

    const hasDownloaded =
      typeof input.downloadedBytes === 'number' &&
      Number.isFinite(input.downloadedBytes) &&
      input.downloadedBytes >= 0;
    const hasTotal =
      typeof input.totalBytes === 'number' &&
      Number.isFinite(input.totalBytes) &&
      input.totalBytes > 0;

    // Detect video -> audio second-pass stream switch (downloaded resets significantly)
    const isStreamReset = Boolean(
      prev &&
        hasDownloaded &&
        prev.lastDownloadedBytes !== undefined &&
        input.downloadedBytes! < prev.lastDownloadedBytes * 0.5
    );

    const cumulativePrevStreamsBytes = isStreamReset
      ? (prev?.cumulativePrevStreamsBytes ?? 0) +
        Math.max(prev?.lastStreamTotalBytes ?? 0, prev?.lastDownloadedBytes ?? 0)
      : (prev?.cumulativePrevStreamsBytes ?? 0);

    const effectiveStreamTotal = hasTotal
      ? input.totalBytes
      : isStreamReset
        ? undefined
        : prev?.lastStreamTotalBytes;

    const cumulativeTotalBytes =
      effectiveStreamTotal !== undefined
        ? cumulativePrevStreamsBytes + effectiveStreamTotal
        : cumulativePrevStreamsBytes > 0
          ? cumulativePrevStreamsBytes
          : undefined;

    if (cumulativeTotalBytes !== undefined && cumulativeTotalBytes > 0) {
      this.recordHistory(input.taskId, cumulativeTotalBytes, format, duration);
    }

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
      !isStreamReset &&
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
        const isWarmupRamp =
          nowMs - startedAtMs <= WARMUP_WINDOW_MS && instSpeed > emaSpeedBps * 1.5;
        if (isWarmupRamp) {
          emaSpeedBps = 0.65 * instSpeed + 0.35 * emaSpeedBps;
        } else {
          // Clamp extreme transient burst spikes (>4x current EMA) so one TCP flush doesn't whip speed
          const clampedInst = Math.min(instSpeed, emaSpeedBps * 4);
          const rawAlpha = 1 - Math.exp(-dtSec / EMA_TAU_SECONDS);
          const alpha = Math.min(MAX_ALPHA, Math.max(MIN_ALPHA, rawAlpha));
          emaSpeedBps = alpha * clampedInst + (1 - alpha) * emaSpeedBps;
        }
      }
    }

    const remainingBytes =
      effectiveStreamTotal !== undefined && hasDownloaded
        ? Math.max(0, effectiveStreamTotal - input.downloadedBytes!)
        : undefined;

    const rawEtaSeconds =
      remainingBytes !== undefined && emaSpeedBps !== undefined && emaSpeedBps > 0
        ? remainingBytes / emaSpeedBps
        : null;

    let smoothedEtaSeconds: number | undefined = prev?.smoothedEtaSeconds;
    if (rawEtaSeconds !== null) {
      const isWarmupCorrection =
        nowMs - startedAtMs <= WARMUP_WINDOW_MS &&
        smoothedEtaSeconds !== undefined &&
        rawEtaSeconds < smoothedEtaSeconds * 0.6;
      if (smoothedEtaSeconds === undefined || isStreamReset || dtSec <= 0 || isWarmupCorrection) {
        smoothedEtaSeconds = rawEtaSeconds;
      } else {
        const expectedCountdown = Math.max(0, smoothedEtaSeconds - dtSec);
        const etaAlpha = Math.min(0.35, Math.max(0.02, 1 - Math.exp(-dtSec / ETA_TAU_SECONDS)));
        const blended = etaAlpha * rawEtaSeconds + (1 - etaAlpha) * expectedCountdown;
        // Suppress tiny upward 1-2s jitter unless raw ETA genuinely rose significantly
        if (blended > smoothedEtaSeconds && rawEtaSeconds - smoothedEtaSeconds < 2.5) {
          smoothedEtaSeconds = expectedCountdown;
        } else {
          smoothedEtaSeconds = blended;
        }
      }
    }

    const etaSeconds = smoothedEtaSeconds ?? null;

    const nextFormattedSpeed =
      emaSpeedBps !== undefined
        ? formatSpeedBps(emaSpeedBps)
        : input.speedText || '0.0 MB/s';

    const nextFormattedEta =
      etaSeconds !== null
        ? formatEtaSeconds(etaSeconds)
        : input.etaText || '';

    const currentBucket = Math.floor(nowMs / DISPLAY_UPDATE_INTERVAL_MS);
    const prevBucket =
      prev?.lastDisplayMs !== undefined
        ? Math.floor(prev.lastDisplayMs / DISPLAY_UPDATE_INTERVAL_MS)
        : undefined;

    const shouldRefreshDisplay =
      prevBucket === undefined ||
      !prev?.displayedSpeed ||
      (etaSeconds !== null && !prev?.displayedEta) ||
      isStreamReset ||
      currentBucket > prevBucket;

    const formattedSpeed = shouldRefreshDisplay
      ? nextFormattedSpeed
      : prev.displayedSpeed!;
    const formattedEta = shouldRefreshDisplay
      ? nextFormattedEta
      : prev.displayedEta || nextFormattedEta;

    this.states.set(input.taskId, {
      startedAtMs,
      emaSpeedBps,
      smoothedEtaSeconds,
      lastTimestampMs: nowMs,
      lastDownloadedBytes: hasDownloaded ? input.downloadedBytes : prev?.lastDownloadedBytes,
      lastStreamTotalBytes: hasTotal ? input.totalBytes : effectiveStreamTotal,
      cumulativePrevStreamsBytes,
      lastDisplayMs: shouldRefreshDisplay ? nowMs : prev?.lastDisplayMs,
      displayedSpeed: formattedSpeed,
      displayedEta: formattedEta,
      format,
      duration,
      stage: 'downloading',
    });

    return {
      emaSpeedBps,
      remainingBytes,
      totalBytes: cumulativeTotalBytes,
      etaSeconds,
      formattedSpeed,
      formattedEta,
    };
  }

  /**
   * Finalizes a completed task: retains its total byte size and duration in session history
   * for future pending-task estimates, while freeing active per-task EMA state.
   */
  public completeTask(taskId: string): void {
    const prev = this.states.get(taskId);
    if (prev) {
      const finalBytes =
        prev.cumulativePrevStreamsBytes +
        Math.max(prev.lastStreamTotalBytes ?? 0, prev.lastDownloadedBytes ?? 0);
      if (finalBytes > 0) {
        this.recordHistory(taskId, finalBytes, prev.format, prev.duration);
      }
      this.states.delete(taskId);
    }
  }

  /**
   * Removes a task completely (e.g., on cancel/error or full reset) so partial failed tasks
   * do not skew session size history.
   */
  public remove(taskId: string): void {
    this.states.delete(taskId);
    this.history.delete(taskId);
  }

  /**
   * Computes smoothed, display-bucketed global queue speed and ETA across all active,
   * warming-up, merging, and pending tasks, leveraging historical session sizes & durations.
   */
  public getStabilizedQueueMetrics(
    tasks: QueueTaskSnapshot[],
    nowMs = Date.now()
  ): {
    totalSpeedBps: number;
    formattedSpeed: string;
    etaSeconds: number | null;
    formattedEta: string;
  } {
    const activeTasks = tasks.filter((t) =>
      t.status ? t.status === 'downloading' : true
    );
    const pendingTasks = tasks.filter((t) => t.status === 'pending');

    if (activeTasks.length === 0) {
      this.queueState = {
        displayedSpeed: '0.0 MB/s',
        displayedEta: '--:--',
        lastWorkloadCount: 0,
      };
      return {
        totalSpeedBps: 0,
        formattedSpeed: '0.0 MB/s',
        etaSeconds: null,
        formattedEta: '--:--',
      };
    }

    const qPrev = this.queueState;
    const dtSec =
      qPrev.lastUpdateMs !== undefined
        ? Math.max(0, (nowMs - qPrev.lastUpdateMs) / 1000)
        : 0;

    // Collect historical samples + any active/completed tasks carrying totalBytes
    const historyPool: HistoricalTaskSample[] = Array.from(this.history.values());
    for (const t of tasks) {
      if (
        typeof t.totalBytes === 'number' &&
        t.totalBytes >= 32_768 &&
        (!t.id || !this.history.has(t.id))
      ) {
        historyPool.push({
          bytes: t.totalBytes,
          duration: t.duration,
          format: t.format,
        });
      }
    }

    let measuredNetworkSpeedBps = 0;
    let warmingUpOrMergingSlots = 0;
    let mergingCount = 0;

    for (const task of activeTasks) {
      const isMerging = task.stage === 'merging';
      if (isMerging) {
        mergingCount += 1;
        warmingUpOrMergingSlots += 1;
        continue;
      }

      const taskState = task.id ? this.states.get(task.id) : undefined;
      const isInWarmup =
        !task.emaSpeedBps ||
        task.emaSpeedBps <= 0 ||
        (taskState !== undefined && nowMs - taskState.startedAtMs <= WARMUP_WINDOW_MS);

      if (isInWarmup) {
        warmingUpOrMergingSlots += 1;
      }
      if (typeof task.emaSpeedBps === 'number' && task.emaSpeedBps > 0) {
        measuredNetworkSpeedBps += task.emaSpeedBps;
      }
    }

    let smoothedSpeedBps = qPrev.smoothedSpeedBps;
    if (measuredNetworkSpeedBps > 0) {
      if (smoothedSpeedBps === undefined || dtSec <= 0) {
        smoothedSpeedBps = measuredNetworkSpeedBps;
      } else {
        // Hold bandwidth steady during slot turnover when a new video is still connecting/extracting
        const tau =
          measuredNetworkSpeedBps < smoothedSpeedBps && warmingUpOrMergingSlots > 0
            ? QUEUE_WARMUP_DECAY_TAU_SECONDS
            : QUEUE_SPEED_TAU_SECONDS;
        const alpha = Math.min(0.25, Math.max(0.01, 1 - Math.exp(-dtSec / tau)));
        smoothedSpeedBps = alpha * measuredNetworkSpeedBps + (1 - alpha) * smoothedSpeedBps;
      }
    }

    const effectiveSpeedBps = smoothedSpeedBps ?? measuredNetworkSpeedBps;

    // Fallback byte size if history is still empty
    const knownRemainingValues = activeTasks
      .filter((t) => t.stage !== 'merging' && typeof t.remainingBytes === 'number' && t.remainingBytes >= 0)
      .map((t) => t.remainingBytes!);
    const fallbackTaskBytes = computeMedian(knownRemainingValues);

    let totalRemainingBytes = 0;
    let sizedOrEstimatedCount = 0;
    let maxFallbackEta: number | null = null;

    for (const task of activeTasks) {
      if (task.stage === 'merging') {
        continue;
      }
      if (typeof task.remainingBytes === 'number' && task.remainingBytes >= 0) {
        let taskRem = task.remainingBytes;
        const internal = task.id ? this.states.get(task.id) : undefined;
        // Include modest audio-pass allowance while still downloading the first (video) stream
        if (
          task.format === 'video' &&
          (!internal || internal.cumulativePrevStreamsBytes === 0) &&
          typeof task.totalBytes === 'number' &&
          task.totalBytes > 0
        ) {
          taskRem += task.totalBytes * VIDEO_AUDIO_PASS_ALLOWANCE;
        }
        totalRemainingBytes += taskRem;
        sizedOrEstimatedCount += 1;
      } else {
        const est = estimateTaskBytesFromHistory(task, historyPool, fallbackTaskBytes);
        if (est !== undefined && est > 0) {
          totalRemainingBytes += est;
          sizedOrEstimatedCount += 1;
        }
      }

      if (typeof task.etaSeconds === 'number' && Number.isFinite(task.etaSeconds)) {
        maxFallbackEta =
          maxFallbackEta === null ? task.etaSeconds : Math.max(maxFallbackEta, task.etaSeconds);
      }
    }

    for (const pending of pendingTasks) {
      const est = estimateTaskBytesFromHistory(pending, historyPool, fallbackTaskBytes);
      if (est !== undefined && est > 0) {
        totalRemainingBytes += est;
        sizedOrEstimatedCount += 1;
      }
    }

    let rawEtaSeconds: number | null = null;
    if (sizedOrEstimatedCount > 0 && effectiveSpeedBps > 0) {
      rawEtaSeconds =
        totalRemainingBytes / effectiveSpeedBps +
        (mergingCount > 0 && pendingTasks.length > 0 ? 1.5 : 0);
    } else if (mergingCount > 0 && pendingTasks.length === 0 && totalRemainingBytes === 0) {
      rawEtaSeconds =
        qPrev.smoothedEtaSeconds !== undefined
          ? Math.max(1, qPrev.smoothedEtaSeconds - dtSec)
          : 2;
    } else if (maxFallbackEta !== null) {
      rawEtaSeconds = maxFallbackEta;
    }

    const workloadCount = activeTasks.length + pendingTasks.length;
    const workloadExpanded =
      qPrev.lastWorkloadCount > 0 && workloadCount > qPrev.lastWorkloadCount;

    let smoothedEtaSeconds = qPrev.smoothedEtaSeconds;
    if (rawEtaSeconds !== null) {
      if (
        smoothedEtaSeconds === undefined ||
        dtSec <= 0 ||
        (workloadExpanded && rawEtaSeconds > smoothedEtaSeconds)
      ) {
        smoothedEtaSeconds = rawEtaSeconds;
      } else {
        const expectedCountdown = Math.max(0, smoothedEtaSeconds - dtSec);
        const etaAlpha = Math.min(
          0.22,
          Math.max(0.015, 1 - Math.exp(-dtSec / QUEUE_ETA_TAU_SECONDS))
        );
        const blended = etaAlpha * rawEtaSeconds + (1 - etaAlpha) * expectedCountdown;
        const upwardDeadband = Math.max(4.0, smoothedEtaSeconds * 0.06);
        if (blended > smoothedEtaSeconds && rawEtaSeconds - smoothedEtaSeconds < upwardDeadband) {
          smoothedEtaSeconds = expectedCountdown;
        } else {
          smoothedEtaSeconds = blended;
        }
      }
    }

    const etaSeconds = smoothedEtaSeconds ?? null;
    const nextFormattedSpeed =
      effectiveSpeedBps > 0 ? formatSpeedBps(effectiveSpeedBps) : '';
    const nextFormattedEta =
      etaSeconds !== null ? formatEtaSeconds(etaSeconds) : '';

    const currentBucket = Math.floor(nowMs / QUEUE_DISPLAY_INTERVAL_MS);
    const prevBucket =
      qPrev.lastDisplayMs !== undefined
        ? Math.floor(qPrev.lastDisplayMs / QUEUE_DISPLAY_INTERVAL_MS)
        : undefined;

    const shouldRefreshDisplay =
      prevBucket === undefined ||
      workloadExpanded ||
      (!qPrev.displayedSpeed && Boolean(nextFormattedSpeed)) ||
      ((!qPrev.displayedEta || qPrev.displayedEta === '--:--') && Boolean(nextFormattedEta)) ||
      currentBucket > prevBucket;

    const formattedSpeed = shouldRefreshDisplay ? nextFormattedSpeed : qPrev.displayedSpeed;
    const formattedEta = shouldRefreshDisplay ? nextFormattedEta : qPrev.displayedEta;

    this.queueState = {
      smoothedSpeedBps,
      smoothedEtaSeconds,
      lastUpdateMs: nowMs,
      lastDisplayMs: shouldRefreshDisplay ? nowMs : qPrev.lastDisplayMs,
      displayedSpeed: formattedSpeed,
      displayedEta: formattedEta,
      lastWorkloadCount: workloadCount,
    };

    return {
      totalSpeedBps: effectiveSpeedBps,
      formattedSpeed,
      etaSeconds,
      formattedEta,
    };
  }
}

export function computeQueueMetrics(
  activeTasks: QueueTaskSnapshot[],
  pendingCount = 0
): {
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
  let knownRemainingBytes = 0;
  let knownRemainingCount = 0;
  let unknownRemainingCount = 0;
  const knownTotalSizes: number[] = [];
  let maxFallbackEta: number | null = null;

  for (const task of activeTasks) {
    if (task.stage === 'merging') {
      continue;
    }
    if (typeof task.emaSpeedBps === 'number' && task.emaSpeedBps > 0) {
      totalSpeedBps += task.emaSpeedBps;
    }
    if (typeof task.totalBytes === 'number' && task.totalBytes > 0) {
      knownTotalSizes.push(task.totalBytes);
    }
    if (typeof task.remainingBytes === 'number' && task.remainingBytes >= 0) {
      knownRemainingBytes += task.remainingBytes;
      knownRemainingCount += 1;
    } else {
      unknownRemainingCount += 1;
    }
    if (typeof task.etaSeconds === 'number' && Number.isFinite(task.etaSeconds)) {
      maxFallbackEta =
        maxFallbackEta === null ? task.etaSeconds : Math.max(maxFallbackEta, task.etaSeconds);
    }
  }

  let etaSeconds: number | null = null;
  if (knownRemainingCount > 0 && totalSpeedBps > 0) {
    const medianTaskBytes =
      computeMedian(knownTotalSizes) ?? knownRemainingBytes / knownRemainingCount;
    const estimatedExtraBytes =
      (unknownRemainingCount + Math.max(0, pendingCount)) * medianTaskBytes;
    etaSeconds = (knownRemainingBytes + estimatedExtraBytes) / totalSpeedBps;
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
