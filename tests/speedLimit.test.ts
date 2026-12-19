import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSpeedLimit, serializeSpeedLimit } from '../src/features/queue/domain/speedLimit.ts';

test('parses unlimited and empty speed limits', () => {
  assert.deepEqual(parseSpeedLimit(undefined), { isUnlimited: true, amount: '', unit: 'mb' });
  assert.deepEqual(parseSpeedLimit(''), { isUnlimited: true, amount: '', unit: 'mb' });
  assert.deepEqual(parseSpeedLimit('unlimited'), { isUnlimited: true, amount: '', unit: 'mb' });
});

test('parses mb, kb, M, K and decimal speed limits', () => {
  assert.deepEqual(parseSpeedLimit('5mb'), { isUnlimited: false, amount: '5', unit: 'mb' });
  assert.deepEqual(parseSpeedLimit('12.5mb'), { isUnlimited: false, amount: '12.5', unit: 'mb' });
  assert.deepEqual(parseSpeedLimit('500kb'), { isUnlimited: false, amount: '500', unit: 'kb' });
  assert.deepEqual(parseSpeedLimit('10M'), { isUnlimited: false, amount: '10', unit: 'mb' });
  assert.deepEqual(parseSpeedLimit('250K'), { isUnlimited: false, amount: '250', unit: 'kb' });
});

test('serializes speed limit cleanly and falls back to unlimited on invalid/zero input', () => {
  assert.equal(serializeSpeedLimit(true, '10', 'mb'), 'unlimited');
  assert.equal(serializeSpeedLimit(false, '', 'mb'), 'unlimited');
  assert.equal(serializeSpeedLimit(false, '0', 'mb'), 'unlimited');
  assert.equal(serializeSpeedLimit(false, '-5', 'kb'), 'unlimited');
  assert.equal(serializeSpeedLimit(false, '10', 'mb'), '10mb');
  assert.equal(serializeSpeedLimit(false, ' 2.5 ', 'mb'), '2.5mb');
  assert.equal(serializeSpeedLimit(false, '500', 'kb'), '500kb');
});
