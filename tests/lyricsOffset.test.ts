import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampLyricsOffset,
  formatLyricsOffset,
  MAX_LYRICS_OFFSET_SECS,
  MIN_LYRICS_OFFSET_SECS,
} from '../src/infrastructure/storage/lyricsOffset.ts';

test('clampLyricsOffset clamps bounds and normalizes float noise', () => {
  assert.equal(clampLyricsOffset(0.5 + 0.5 + 0.5), 1.5);
  assert.equal(clampLyricsOffset(-0.0), 0);
  assert.equal(clampLyricsOffset(Number.NaN), 0);
  assert.equal(clampLyricsOffset(100), MAX_LYRICS_OFFSET_SECS);
  assert.equal(clampLyricsOffset(-100), MIN_LYRICS_OFFSET_SECS);
});

test('formatLyricsOffset formats signed tenths of seconds', () => {
  assert.equal(formatLyricsOffset(0), '0.0s');
  assert.equal(formatLyricsOffset(1.5), '+1.5s');
  assert.equal(formatLyricsOffset(-0.5), '-0.5s');
});
