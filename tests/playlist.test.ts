import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPlaylistQualityOptions,
  formatPlaylistTrackTitle,
  hasVideoAndPlaylistParams,
  joinDownloadPath,
  sanitizeFolderName,
} from '../src/features/analyzer/domain/playlist.ts';

test('sanitizeFolderName removes invalid filesystem characters and trims trailing dots', () => {
  assert.equal(sanitizeFolderName('Pop Music: Top 50 / 2026?'), 'Pop Music Top 50 2026');
  assert.equal(sanitizeFolderName('  My <Playlist> | "Best" ... '), 'My Playlist Best');
  assert.equal(sanitizeFolderName('***'), 'Playlist');
  assert.equal(sanitizeFolderName(''), 'Playlist');
});

test('joinDownloadPath joins with OS-matching separator without duplicates', () => {
  assert.equal(
    joinDownloadPath('C:\\Users\\luisc\\Downloads\\', 'My Playlist'),
    'C:\\Users\\luisc\\Downloads\\My Playlist'
  );
  assert.equal(
    joinDownloadPath('/home/user/Downloads/', 'My Playlist'),
    '/home/user/Downloads/My Playlist'
  );
  assert.equal(joinDownloadPath('C:\\Users\\luisc\\Downloads', ''), 'C:\\Users\\luisc\\Downloads');
  assert.equal(joinDownloadPath('C:\\Users\\luisc\\Downloads', '..'), 'C:\\Users\\luisc\\Downloads\\Playlist');
  assert.equal(joinDownloadPath('/home/user/Downloads', '../etc'), '/home/user/Downloads/..etc');
});

test('hasVideoAndPlaylistParams detects watch URLs that also include a list parameter', () => {
  assert.equal(
    hasVideoAndPlaylistParams('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL12345'),
    true
  );
  assert.equal(
    hasVideoAndPlaylistParams('https://youtu.be/dQw4w9WgXcQ?list=PL12345'),
    true
  );
  assert.equal(
    hasVideoAndPlaylistParams('https://www.youtube.com/playlist?list=PL12345'),
    false
  );
  assert.equal(
    hasVideoAndPlaylistParams('https://www.youtube.com/watch?v=dQw4w9WgXcQ'),
    false
  );
});

test('buildPlaylistQualityOptions returns standard batch quality options', () => {
  const opts = buildPlaylistQualityOptions('Best');
  assert.equal(opts[0].value, 'best');
  assert.equal(opts[0].label, 'Best');
  assert.ok(opts.some((o) => o.value === '1080' && o.label === '1080p Full HD'));
  assert.ok(opts.some((o) => o.value === '720' && o.label === '720p HD'));
});

test('formatPlaylistTrackTitle zero-pads track numbers and avoids double prefixing', () => {
  assert.equal(formatPlaylistTrackTitle(1, 12, 'Blinding Lights'), '01 - Blinding Lights');
  assert.equal(formatPlaylistTrackTitle(12, 12, 'Nightcall'), '12 - Nightcall');
  assert.equal(formatPlaylistTrackTitle(5, 120, 'Track Five'), '005 - Track Five');
  assert.equal(formatPlaylistTrackTitle(3, 10, '03 - Already Numbered'), '03 - Already Numbered');
});
