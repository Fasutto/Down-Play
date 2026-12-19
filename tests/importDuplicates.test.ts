import test from 'node:test';
import assert from 'node:assert/strict';
import { findDownloadedTrackIndices, normalizeDuplicateKey } from '../src/features/playlist-import/domain/importDuplicates.ts';

test('normalizeDuplicateKey normalizes accents, extensions, and parentheticals', () => {
  assert.equal(normalizeDuplicateKey('Canción Bonita (Official Video).mp4'), 'cancion bonita');
  assert.equal(normalizeDuplicateKey('TWICE - What is Love.mp3'), 'twice what is love');
});

test('findDownloadedTrackIndices matches existing local files by source or matched title', () => {
  const tracks = [
    { index: 0, source: { title: 'Strategy', artist: 'TWICE' }, matched: { title: 'Strategy (Audio)' } },
    { index: 1, source: { title: 'TT', artist: 'TWICE' }, matched: { title: 'TWICE - TT M/V' } },
    { index: 2, source: { title: 'Brand New Song', artist: 'Artist' }, matched: { title: 'Brand New Song' } },
  ];
  const existing = ['01 - TWICE - Strategy.mp3', 'TWICE - TT M/V.mp4'];
  const dupes = findDownloadedTrackIndices(tracks, existing);
  assert.equal(dupes.has(0), true);
  assert.equal(dupes.has(1), true);
  assert.equal(dupes.has(2), false);
});
