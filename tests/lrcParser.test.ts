import test from 'node:test';
import assert from 'node:assert/strict';
import { findActiveLrcIndex, parseLrc } from '../src/features/player/domain/lrcParser.ts';

test('parseLrc parses timestamps, multi-tag lines, and skips metadata headers', () => {
  const sample = `[ar:Artist]
[ti:Song]
[00:05.50]First line
[00:12.00][01:02.250]Chorus line
[00:20]Second verse
`;

  const parsed = parseLrc(sample);
  assert.equal(parsed.length, 4);
  assert.deepEqual(parsed[0], { time: 5.5, text: 'First line' });
  assert.deepEqual(parsed[1], { time: 12, text: 'Chorus line' });
  assert.deepEqual(parsed[2], { time: 20, text: 'Second verse' });
  assert.deepEqual(parsed[3], { time: 62.25, text: 'Chorus line' });
});

test('findActiveLrcIndex performs binary search for current playback time', () => {
  const lines = parseLrc(`[00:05.00]Line 1\n[00:10.00]Line 2\n[00:20.00]Line 3`);
  assert.equal(findActiveLrcIndex(lines, 1.0), -1);
  assert.equal(findActiveLrcIndex(lines, 5.0), 0);
  assert.equal(findActiveLrcIndex(lines, 14.2), 1);
  assert.equal(findActiveLrcIndex(lines, 99.0), 2);
  assert.equal(findActiveLrcIndex([], 10), -1);
});
