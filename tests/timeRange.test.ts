import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatSecondsToTimestamp,
  parseTimestampToSeconds,
  validateClipRange,
} from '../src/features/analyzer/domain/timeRange.ts';

test('parseTimestampToSeconds parses SS, MM:SS, HH:MM:SS and rejects malformed inputs', () => {
  assert.equal(parseTimestampToSeconds('45'), 45);
  assert.equal(parseTimestampToSeconds('1:30'), 90);
  assert.equal(parseTimestampToSeconds('01:02:03'), 3723);
  assert.equal(parseTimestampToSeconds('0:15.5'), 15.5);

  assert.equal(parseTimestampToSeconds(''), null);
  assert.equal(parseTimestampToSeconds('1:75'), null);
  assert.equal(parseTimestampToSeconds('abc'), null);
  assert.equal(parseTimestampToSeconds('-10'), null);
  assert.equal(parseTimestampToSeconds('1:2:3:4'), null);
});

test('formatSecondsToTimestamp formats mm:ss and h:mm:ss', () => {
  assert.equal(formatSecondsToTimestamp(0), '0:00');
  assert.equal(formatSecondsToTimestamp(65), '1:05');
  assert.equal(formatSecondsToTimestamp(3665), '1:01:05');
});

test('validateClipRange validates format, ordering, and duration bounds', () => {
  assert.deepEqual(validateClipRange('0:30', '1:45', 180), {
    valid: true,
    startSec: 30,
    endSec: 105,
  });

  assert.deepEqual(validateClipRange('2:00', '1:30', 180), {
    valid: false,
    reason: 'invalid_order',
  });

  assert.deepEqual(validateClipRange('0:10', '5:00', 180), {
    valid: false,
    reason: 'exceeds_duration',
  });

  assert.deepEqual(validateClipRange('bad', '1:00', 180), {
    valid: false,
    reason: 'invalid_format',
  });
});
