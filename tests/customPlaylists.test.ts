import test from 'node:test';
import assert from 'node:assert/strict';
import {
  loadCustomPlaylists,
  saveCustomPlaylists,
  createCustomPlaylist,
  renameCustomPlaylist,
  deleteCustomPlaylist,
  addFileToPlaylist,
  removeFileFromPlaylist,
  pruneMissingFiles,
  type StorageAdapter
} from '../src/infrastructure/storage/customPlaylists.ts';

function createMemoryStorage(): StorageAdapter {
  const data = new Map<string, string>();
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => {
      data.set(k, v);
    }
  };
}

test('CRUD operations work cleanly with deduplicated tracks and persistence', () => {
  const store = createMemoryStorage();
  let list = loadCustomPlaylists(store);
  assert.equal(list.length, 0);

  const res = createCustomPlaylist(list, 'Favorites', 'C:\\Music\\track1.mp3');
  assert.ok(res.created);
  list = res.playlists;
  assert.equal(list.length, 1);

  // Deduplicates normalized path variants
  list = addFileToPlaylist(list, res.created.id, 'c:/music/track1.mp3');
  assert.equal(list[0].filePaths.length, 1);

  list = addFileToPlaylist(list, res.created.id, 'C:\\Music\\track2.mp3');
  assert.equal(list[0].filePaths.length, 2);

  list = renameCustomPlaylist(list, res.created.id, 'Workout Mix');
  assert.equal(list[0].name, 'Workout Mix');

  list = removeFileFromPlaylist(list, res.created.id, 'c:/music/track1.mp3');
  assert.deepEqual(list[0].filePaths, ['C:\\Music\\track2.mp3']);

  saveCustomPlaylists(list, store);
  const reloaded = loadCustomPlaylists(store);
  assert.equal(reloaded[0].name, 'Workout Mix');

  const afterDelete = deleteCustomPlaylist(reloaded, res.created.id);
  assert.equal(afterDelete.length, 0);
});

test('pruneMissingFiles drops deleted disk files case-insensitively across path separators', () => {
  const { playlists, created } = createCustomPlaylist([], 'Roadtrip', 'C:\\Downloads\\songA.mp3');
  assert.ok(created);
  const withMore = addFileToPlaylist(playlists, created.id, 'C:\\Downloads\\deleted.mp3');
  const pruned = pruneMissingFiles(withMore, ['c:/downloads/songa.mp3']);
  assert.deepEqual(pruned[0].filePaths, ['C:\\Downloads\\songA.mp3']);
});
