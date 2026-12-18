import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getAdjacentTask,
  getWrappedIndex,
} from '../src/features/player/domain/playerNavigation.ts';
import type { DownloadTask } from '../src/shared/types/index.ts';

function makeTask(id: string): DownloadTask {
  return {
    id,
    url: `https://example.com/${id}`,
    title: `Video ${id}`,
    thumbnail: '',
    format: 'video',
    quality: '1080',
    status: 'completed',
    progress: 100,
    filePath: `C:\\Downloads\\${id}.mp4`,
    createdAt: 1000,
  };
}

test('getWrappedIndex wraps forward from last to first and backward from first to last', () => {
  assert.equal(getWrappedIndex(0, 1, 3), 1);
  assert.equal(getWrappedIndex(2, 1, 3), 0);
  assert.equal(getWrappedIndex(0, -1, 3), 2);
  assert.equal(getWrappedIndex(1, -1, 3), 0);
  assert.equal(getWrappedIndex(0, 1, 0), -1);
});

test('getAdjacentTask navigates next/prev across the set and wraps around', () => {
  const items = [makeTask('a'), makeTask('b'), makeTask('c')];

  assert.equal(getAdjacentTask(items, items[0], 1)?.id, 'b');
  assert.equal(getAdjacentTask(items, items[2], 1)?.id, 'a');
  assert.equal(getAdjacentTask(items, items[0], -1)?.id, 'c');
  assert.equal(getAdjacentTask(items, items[1], -1)?.id, 'a');

  // Single item set returns null (no navigation needed)
  assert.equal(getAdjacentTask([items[0]], items[0], 1), null);
  assert.equal(getAdjacentTask([], items[0], 1), null);
});
