import test from 'node:test';
import assert from 'node:assert/strict';
import { detectExternalPlaylistSource } from '../src/features/playlist-import/domain/externalPlaylistUrl.ts';

test('detectExternalPlaylistSource identifies Spotify, Amazon Music, Apple Music, and Deezer playlists', () => {
  assert.equal(
    detectExternalPlaylistSource('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M'),
    'spotify'
  );
  assert.equal(
    detectExternalPlaylistSource('https://music.amazon.com/playlists/B08ABC123'),
    'amazon'
  );
  assert.equal(
    detectExternalPlaylistSource('https://music.amazon.es/playlists/B08ABC123'),
    'amazon'
  );
  assert.equal(
    detectExternalPlaylistSource('https://music.amazon.com.mx/user-playlists/my-list-id'),
    'amazon'
  );
  assert.equal(
    detectExternalPlaylistSource('https://music.amazon.co.uk/albums/B09XYZ'),
    'amazon'
  );
  assert.equal(
    detectExternalPlaylistSource('https://music.apple.com/us/playlist/todays-hits/pl.f4d106fed2bd41149aaacabb233eb5eb'),
    'apple'
  );
  assert.equal(
    detectExternalPlaylistSource('https://www.deezer.com/es/playlist/908622995'),
    'deezer'
  );
});

test('detectExternalPlaylistSource rejects YouTube, HTTP, and invalid/unrelated URLs', () => {
  assert.equal(detectExternalPlaylistSource('https://www.youtube.com/playlist?list=PL123'), null);
  assert.equal(detectExternalPlaylistSource('http://open.spotify.com/playlist/123'), null);
  assert.equal(detectExternalPlaylistSource('https://open.spotify.com/track/123'), null);
  assert.equal(detectExternalPlaylistSource('https://music.amazon.com/home'), null);
  assert.equal(detectExternalPlaylistSource('not a url'), null);
});
