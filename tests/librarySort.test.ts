import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeLibrarySortMode,
  sortLibraryItems,
  sortPlaylistGroups,
} from '../src/features/library/domain/librarySort.ts';

test('normalizeLibrarySortMode falls back to newest for invalid values', () => {
  assert.equal(normalizeLibrarySortMode('playlist'), 'playlist');
  assert.equal(normalizeLibrarySortMode('newest'), 'newest');
  assert.equal(normalizeLibrarySortMode('oldest'), 'oldest');
  assert.equal(normalizeLibrarySortMode('name'), 'name');
  assert.equal(normalizeLibrarySortMode('size'), 'size');
  assert.equal(normalizeLibrarySortMode('unknown'), 'newest');
  assert.equal(normalizeLibrarySortMode(null), 'newest');
});

test('sortLibraryItems sorts by newest, oldest, name, and size', () => {
  const sample = [
    { title: 'Beta', createdAt: 200, totalBytes: 500 },
    { title: 'Alpha', createdAt: 100, totalBytes: 3000 },
    { title: 'Gamma', createdAt: 300, totalBytes: 100 },
  ];

  assert.deepEqual(
    sortLibraryItems(sample, 'newest').map((i) => i.title),
    ['Gamma', 'Beta', 'Alpha'],
  );
  assert.deepEqual(
    sortLibraryItems(sample, 'oldest').map((i) => i.title),
    ['Alpha', 'Beta', 'Gamma'],
  );
  assert.deepEqual(
    sortLibraryItems(sample, 'name').map((i) => i.title),
    ['Alpha', 'Beta', 'Gamma'],
  );
  assert.deepEqual(
    sortLibraryItems(sample, 'size').map((i) => i.title),
    ['Alpha', 'Beta', 'Gamma'],
  );
});

test('sortPlaylistGroups keeps single downloads last and sorts items inside each group', () => {
  const groups = [
    {
      isSingle: true,
      name: 'Single Downloads',
      items: [{ title: 'Zed', createdAt: 999, totalBytes: 99999 }],
    },
    {
      isSingle: false,
      name: 'Chill',
      items: [
        { title: 'Track B', createdAt: 100, totalBytes: 200 },
        { title: 'Track A', createdAt: 400, totalBytes: 50 },
      ],
    },
    {
      isSingle: false,
      name: 'Acoustic',
      items: [{ title: 'Song 1', createdAt: 200, totalBytes: 1000 }],
    },
  ];

  const byOldest = sortPlaylistGroups(groups, 'oldest');
  assert.deepEqual(byOldest.map((g) => g.name), ['Chill', 'Acoustic', 'Single Downloads']);
  assert.deepEqual(byOldest[0].items.map((i) => i.title), ['Track B', 'Track A']);

  const byName = sortPlaylistGroups(groups, 'name');
  assert.deepEqual(byName.map((g) => g.name), ['Acoustic', 'Chill', 'Single Downloads']);
  assert.deepEqual(byName[1].items.map((i) => i.title), ['Track A', 'Track B']);

  const bySize = sortPlaylistGroups(groups, 'size');
  assert.deepEqual(bySize.map((g) => g.name), ['Acoustic', 'Chill', 'Single Downloads']);
});

test('sortPlaylistGroups preserves original playlistIndex order under playlist mode while newest/oldest sort strictly by date', () => {
  const groups = [
    {
      isSingle: false,
      name: 'My Playlist',
      items: [
        { title: 'Third Song', createdAt: 100, totalBytes: 300, playlistIndex: 3 },
        { title: 'First Song', createdAt: 300, totalBytes: 100, playlistIndex: 1 },
        { title: 'Second Song', createdAt: 500, totalBytes: 200, playlistIndex: 2 },
      ],
    },
  ];
  assert.deepEqual(
    sortPlaylistGroups(groups, 'playlist')[0].items.map((i) => i.title),
    ['First Song', 'Second Song', 'Third Song'],
  );
  assert.deepEqual(
    sortPlaylistGroups(groups, 'newest')[0].items.map((i) => i.title),
    ['Second Song', 'First Song', 'Third Song'],
  );
  assert.deepEqual(
    sortPlaylistGroups(groups, 'oldest')[0].items.map((i) => i.title),
    ['Third Song', 'First Song', 'Second Song'],
  );
});
