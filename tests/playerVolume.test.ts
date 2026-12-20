import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampVolume,
  loadSavedPlayerVolume,
  savePlayerVolume,
} from '../src/infrastructure/storage/playerVolume.ts';

test('saves and loads persisted player volume and mute state', () => {
  const map = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  };

  assert.deepEqual(loadSavedPlayerVolume(mockStorage), {
    volume: 1,
    muted: false,
    lastVolume: 1,
  });

  savePlayerVolume({ volume: 0.35, muted: false, lastVolume: 0.35 }, mockStorage);
  assert.deepEqual(loadSavedPlayerVolume(mockStorage), {
    volume: 0.35,
    muted: false,
    lastVolume: 0.35,
  });

  savePlayerVolume({ volume: 0, muted: true, lastVolume: 0.35 }, mockStorage);
  assert.deepEqual(loadSavedPlayerVolume(mockStorage), {
    volume: 0,
    muted: true,
    lastVolume: 0.35,
  });

  assert.equal(clampVolume(1.5), 1);
  assert.equal(clampVolume(-0.2), 0);
});
