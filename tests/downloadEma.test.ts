import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DownloadEmaTracker,
  EMA_TAU_SECONDS,
  computeQueueMetrics,
  formatEtaSeconds,
  formatSpeedBps,
  parseSpeedStringToBps,
} from '../src/features/queue/domain/downloadEma.ts';

test('initializes EMA directly to first valid speed sample without zero lag', () => {
  const tracker = new DownloadEmaTracker();
  const sample = tracker.update({
    taskId: 't1',
    downloadedBytes: 5_000_000,
    totalBytes: 25_000_000,
    speedBytes: 5_000_000,
    nowMs: 1000,
  });

  assert.equal(sample.emaSpeedBps, 5_000_000);
  assert.equal(sample.remainingBytes, 20_000_000);
  assert.equal(sample.etaSeconds, 4);
  assert.equal(sample.formattedSpeed, '5.0 MB/s');
  assert.equal(sample.formattedEta, '00:04');
});

test('computes time-weighted EMA that smooths spikes and dips', () => {
  const tracker = new DownloadEmaTracker();
  tracker.update({
    taskId: 't1',
    downloadedBytes: 10_000_000,
    totalBytes: 100_000_000,
    speedBytes: 10_000_000,
    nowMs: 1000,
  });

  // 1 second later, instantaneous speed drops to 2 MB/s
  const s2 = tracker.update({
    taskId: 't1',
    downloadedBytes: 12_000_000,
    totalBytes: 100_000_000,
    speedBytes: 2_000_000,
    nowMs: 2000,
  });

  const expectedAlpha = 1 - Math.exp(-1 / EMA_TAU_SECONDS);
  const expectedEma = expectedAlpha * 2_000_000 + (1 - expectedAlpha) * 10_000_000;
  assert.ok(Math.abs((s2.emaSpeedBps ?? 0) - expectedEma) < 1);
  assert.ok((s2.emaSpeedBps ?? 0) > 8_500_000);
  assert.equal(s2.remainingBytes, 88_000_000);
});

test('preserves EMA speed across video-to-audio stream switch', () => {
  const tracker = new DownloadEmaTracker();
  tracker.update({
    taskId: 't1',
    downloadedBytes: 40_000_000,
    totalBytes: 40_000_000,
    speedBytes: 8_000_000,
    nowMs: 1000,
  });

  // Audio stream starts at 1 MB of 5 MB
  const audioSample = tracker.update({
    taskId: 't1',
    downloadedBytes: 1_000_000,
    totalBytes: 5_000_000,
    speedBytes: undefined,
    nowMs: 2000,
  });

  assert.equal(audioSample.emaSpeedBps, 8_000_000);
  assert.equal(audioSample.remainingBytes, 4_000_000);
  assert.equal(audioSample.etaSeconds, 0.5);
});

test('derives instantaneous speed from downloadedBytes delta when speedBytes is absent', () => {
  const tracker = new DownloadEmaTracker();
  tracker.update({
    taskId: 't1',
    downloadedBytes: 1_000_000,
    totalBytes: 10_000_000,
    nowMs: 1000,
  });

  const s2 = tracker.update({
    taskId: 't1',
    downloadedBytes: 3_000_000,
    totalBytes: 10_000_000,
    nowMs: 2000,
  });

  assert.equal(s2.emaSpeedBps, 2_000_000);
  assert.equal(s2.etaSeconds, 3.5);
});

test('throttles rapid sub-800ms display flicker and suppresses small upward ETA jitter', () => {
  const tracker = new DownloadEmaTracker();
  const s1 = tracker.update({
    taskId: 't1',
    downloadedBytes: 10_000_000,
    totalBytes: 110_000_000,
    speedBytes: 10_000_000,
    nowMs: 1600,
  });
  assert.equal(s1.formattedSpeed, '10.0 MB/s');
  assert.equal(s1.formattedEta, '00:10');

  // 250ms later within the same 800ms bucket, speed dips slightly -> display holds steady
  const s2 = tracker.update({
    taskId: 't1',
    downloadedBytes: 12_000_000,
    totalBytes: 110_000_000,
    speedBytes: 7_000_000,
    nowMs: 1850,
  });
  assert.equal(s2.formattedSpeed, '10.0 MB/s');
  assert.equal(s2.formattedEta, '00:10');
  assert.ok((s2.etaSeconds ?? 99) <= (s1.etaSeconds ?? 0));
});

test('parses yt-dlp speed strings and formats speed/ETA cleanly', () => {
  assert.equal(parseSpeedStringToBps('5.2MiB/s'), 5.2 * 1024 * 1024);
  assert.equal(parseSpeedStringToBps('500KiB/s'), 500 * 1024);
  assert.equal(parseSpeedStringToBps('2.5MB/s'), 2_500_000);
  assert.equal(parseSpeedStringToBps('Unknown B/s'), undefined);

  assert.equal(formatSpeedBps(0), '0.0 MB/s');
  assert.equal(formatSpeedBps(512_000), '512 KB/s');
  assert.equal(formatSpeedBps(12_500_000), '12.5 MB/s');

  assert.equal(formatEtaSeconds(45), '00:45');
  assert.equal(formatEtaSeconds(125), '02:05');
  assert.equal(formatEtaSeconds(3665), '1:01:05');
});

test('computes aggregate queue speed and remaining time without flip-flop on partial tasks', () => {
  const metrics = computeQueueMetrics([
    { emaSpeedBps: 4_000_000, remainingBytes: 20_000_000, totalBytes: 40_000_000, etaSeconds: 5 },
    { emaSpeedBps: 6_000_000, remainingBytes: 60_000_000, totalBytes: 60_000_000, etaSeconds: 10 },
  ]);

  // Total remaining = 80 MB, total speed = 10 MB/s => 8s
  assert.equal(metrics.totalSpeedBps, 10_000_000);
  assert.equal(metrics.formattedSpeed, '10.0 MB/s');
  assert.equal(metrics.etaSeconds, 8);
  assert.equal(metrics.formattedEta, '00:08');

  // If a 3rd active task just started (remainingBytes undefined) + 1 pending task (avg total = 50 MB):
  // knownRemaining = 80 MB + (1 unknown + 1 pending) * 50 MB = 180 MB @ 10 MB/s => 18s (no drop to single-task fallback!)
  const withStartingAndPending = computeQueueMetrics(
    [
      { emaSpeedBps: 4_000_000, remainingBytes: 20_000_000, totalBytes: 40_000_000, etaSeconds: 5 },
      { emaSpeedBps: 6_000_000, remainingBytes: 60_000_000, totalBytes: 60_000_000, etaSeconds: 10 },
      { emaSpeedBps: undefined, remainingBytes: undefined, totalBytes: undefined, etaSeconds: null },
    ],
    1
  );
  assert.equal(withStartingAndPending.etaSeconds, 18);

  const idle = computeQueueMetrics([]);
  assert.equal(idle.formattedSpeed, '0.0 MB/s');
  assert.equal(idle.formattedEta, '--:--');
});

test('removes task state cleanly', () => {
  const tracker = new DownloadEmaTracker();
  tracker.update({
    taskId: 't1',
    downloadedBytes: 1_000_000,
    totalBytes: 5_000_000,
    speedBytes: 1_000_000,
    nowMs: 1000,
  });
  tracker.remove('t1');

  const next = tracker.update({
    taskId: 't1',
    downloadedBytes: 500_000,
    totalBytes: 5_000_000,
    speedBytes: 2_000_000,
    nowMs: 2000,
  });
  assert.equal(next.emaSpeedBps, 2_000_000);
});

test('Point 2: preserves cumulative totalBytes across video->audio switch and excludes merging from network speed', () => {
  const tracker = new DownloadEmaTracker();
  tracker.update({
    taskId: 'v1',
    downloadedBytes: 300_000_000,
    totalBytes: 300_000_000,
    speedBytes: 10_000_000,
    format: 'video',
    duration: 240,
    nowMs: 1000,
  });

  // Switch to 8 MB audio stream -> totalBytes must be 308 MB (not drop to 8 MB!)
  const audioPass = tracker.update({
    taskId: 'v1',
    downloadedBytes: 2_000_000,
    totalBytes: 8_000_000,
    speedBytes: 10_000_000,
    format: 'video',
    duration: 240,
    nowMs: 2000,
  });
  assert.equal(audioPass.totalBytes, 308_000_000);
  assert.equal(audioPass.remainingBytes, 6_000_000);

  // Entering merging stage sets remainingBytes to 0 and does not inflate active network speed
  const mergingPass = tracker.update({
    taskId: 'v1',
    stage: 'merging',
    nowMs: 3000,
  });
  assert.equal(mergingPass.remainingBytes, 0);
  assert.equal(mergingPass.totalBytes, 308_000_000);

  const rawMetrics = computeQueueMetrics([
    { stage: 'merging', emaSpeedBps: 10_000_000, remainingBytes: 0, totalBytes: 308_000_000 },
    { stage: 'downloading', emaSpeedBps: 5_000_000, remainingBytes: 25_000_000, totalBytes: 50_000_000 },
  ]);
  assert.equal(rawMetrics.totalSpeedBps, 5_000_000);
  assert.equal(rawMetrics.etaSeconds, 5);
});

test('Point 3: estimates pending tasks using session history and duration proportionality', () => {
  const tracker = new DownloadEmaTracker();

  // Completed 100s video of 100 MB (1 MB/s of media duration)
  tracker.update({
    taskId: 'done1',
    downloadedBytes: 100_000_000,
    totalBytes: 100_000_000,
    speedBytes: 10_000_000,
    format: 'video',
    duration: 100,
    nowMs: 1000,
  });
  tracker.completeTask('done1');

  // Active 50s video (50 MB total, 10 MB left) + Pending 300s video (should estimate ~300 MB!)
  const activeSnap = tracker.update({
    taskId: 'act1',
    downloadedBytes: 40_000_000,
    totalBytes: 50_000_000,
    speedBytes: 10_000_000,
    format: 'video',
    duration: 50,
    nowMs: 2000,
  });

  const q = tracker.getStabilizedQueueMetrics(
    [
      {
        id: 'act1',
        status: 'downloading',
        format: 'video',
        duration: 50,
        emaSpeedBps: activeSnap.emaSpeedBps,
        remainingBytes: activeSnap.remainingBytes,
        totalBytes: activeSnap.totalBytes,
      },
      {
        id: 'pend_long',
        status: 'pending',
        format: 'video',
        duration: 300,
      },
    ],
    2000
  );

  // Remaining = ~10 MB (+3 MB audio allowance) + 300 MB pending = 313 MB @ 10 MB/s => ~31.3s
  assert.ok(q.etaSeconds !== null && q.etaSeconds >= 30 && q.etaSeconds <= 33);
});

test('Points 1 & 4: holds queue speed steady during slot warm-up and suppresses global ETA jitter within 1.2s buckets', () => {
  const tracker = new DownloadEmaTracker();

  // TCP slow-start warm-up: 200 KB/s initial tick quickly ramps to 10 MB/s within 2.5s
  tracker.update({
    taskId: 'slowstart',
    downloadedBytes: 100_000,
    totalBytes: 100_000_000,
    speedBytes: 200_000,
    nowMs: 1000,
  });
  const ramped = tracker.update({
    taskId: 'slowstart',
    downloadedBytes: 6_000_000,
    totalBytes: 100_000_000,
    speedBytes: 10_000_000,
    nowMs: 1800,
  });
  assert.ok((ramped.emaSpeedBps ?? 0) > 6_000_000);

  // Global queue: 2 tasks @ 5 MB/s each = 10 MB/s, 200 MB remaining => 20s
  const q1 = tracker.getStabilizedQueueMetrics(
    [
      { id: 'a', status: 'downloading', emaSpeedBps: 5_000_000, remainingBytes: 100_000_000, totalBytes: 100_000_000 },
      { id: 'b', status: 'downloading', emaSpeedBps: 5_000_000, remainingBytes: 100_000_000, totalBytes: 100_000_000 },
    ],
    2400
  );
  assert.equal(q1.formattedEta, '00:20');

  // 400ms later (same 1200ms display bucket), task 'b' finishes & task 'c' starts warming up (no speed/size yet)
  const q2 = tracker.getStabilizedQueueMetrics(
    [
      { id: 'a', status: 'downloading', emaSpeedBps: 5_000_000, remainingBytes: 98_000_000, totalBytes: 100_000_000 },
      { id: 'c', status: 'downloading', emaSpeedBps: undefined, remainingBytes: undefined, totalBytes: undefined },
    ],
    2800
  );
  // Display stays steady inside bucket, and smoothed speed doesn't collapse by 50% during warm-up
  assert.equal(q2.formattedEta, '00:20');
  assert.ok(q2.totalSpeedBps > 9_500_000);
});
