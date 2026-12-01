import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractVideoQualityOptions,
  resolveAvailableQuality,
} from '../src/utils/videoQuality.ts';

test('extracts real available video qualities sorted descending and filters audio/mhtml', () => {
  const formats = [
    { formatId: 'sb0', resolution: '160x90', ext: 'mhtml', hasVideo: false, hasAudio: false, width: 160, height: 90 },
    { formatId: '251', resolution: 'audio only', ext: 'webm', hasVideo: false, hasAudio: true },
    { formatId: '160', resolution: '256x144', ext: 'mp4', hasVideo: true, hasAudio: false, width: 256, height: 144 },
    { formatId: '136', resolution: '1280x720', ext: 'mp4', hasVideo: true, hasAudio: false, width: 1280, height: 720 },
    { formatId: '247', resolution: '1280x720', ext: 'webm', hasVideo: true, hasAudio: false, width: 1280, height: 720 },
    { formatId: '137', resolution: '1920x1080', ext: 'mp4', hasVideo: true, hasAudio: false, width: 1920, height: 1080 },
    { formatId: '313', resolution: '3840x2160', ext: 'webm', hasVideo: true, hasAudio: false, width: 3840, height: 2160 },
  ];

  const options = extractVideoQualityOptions(formats, 'Máxima');
  assert.deepEqual(
    options.map((o) => ({ value: o.value, label: o.label })),
    [
      { value: 'best', label: 'Máxima' },
      { value: '2160', label: '2160p 4K' },
      { value: '1080', label: '1080p Full HD' },
      { value: '720', label: '720p HD' },
      { value: '144', label: '144p' },
    ]
  );
});

test('handles portrait video dimensions by showing short side while keeping real height value', () => {
  const formats = [
    { formatId: 'v1', resolution: '1080x1920', ext: 'mp4', hasVideo: true, hasAudio: false, width: 1080, height: 1920 },
    { formatId: 'v2', resolution: '720x1280', ext: 'mp4', hasVideo: true, hasAudio: false, width: 720, height: 1280 },
  ];

  const options = extractVideoQualityOptions(formats, 'Best');
  assert.deepEqual(
    options.map((o) => ({ value: o.value, label: o.label })),
    [
      { value: 'best', label: 'Best' },
      { value: '1920', label: '1080p Full HD' },
      { value: '1280', label: '720p HD' },
    ]
  );
});

test('falls back to parsing resolution string when width/height are missing', () => {
  const formats = [
    { formatId: 'f1', resolution: '2560x1440', ext: 'mp4', hasVideo: true, hasAudio: false },
    { formatId: 'f2', resolution: '480p', ext: 'mp4', hasVideo: true, hasAudio: true },
  ];

  const options = extractVideoQualityOptions(formats, 'Best');
  assert.deepEqual(
    options.map((o) => ({ value: o.value, label: o.label })),
    [
      { value: 'best', label: 'Best' },
      { value: '1440', label: '1440p 2K' },
      { value: '480', label: '480p' },
    ]
  );
});

test('resolveAvailableQuality resets to best when current selection is not in available options', () => {
  const options = extractVideoQualityOptions(
    [{ formatId: '18', resolution: '640x360', ext: 'mp4', hasVideo: true, hasAudio: true, width: 640, height: 360 }],
    'Máxima'
  );
  assert.equal(resolveAvailableQuality('1080', options), 'best');
  assert.equal(resolveAvailableQuality('360', options), '360');
  assert.equal(resolveAvailableQuality(null, options), 'best');
});
