import test from 'node:test';
import assert from 'node:assert/strict';
import { isSupportedAutoPasteUrl, validateMediaUrl } from '../src/features/analyzer/domain/supportedPlatforms.ts';

test('accepts valid video/media URLs from supported platforms', () => {
  const validUrls = [
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://www.youtube.com/playlist?list=PLMC9KNkIncKtPzgY-5rmhvj7fax8fdxoj',
    'https://youtube.com/shorts/abc123def45',
    'https://youtu.be/dQw4w9WgXcQ',
    'https://music.youtube.com/watch?v=xyz123',
    'https://www.tiktok.com/@user/video/1234567890',
    'https://vm.tiktok.com/ZM12345/',
    'https://www.instagram.com/reel/C123456/',
    'https://instagr.am/p/C123456/',
    'https://www.facebook.com/watch/?v=123456789',
    'https://fb.watch/abc123/',
    'https://x.com/user/status/1234567890',
    'https://twitter.com/user/status/1234567890',
    'https://www.twitch.tv/videos/123456789',
    'https://clips.twitch.tv/SomeClipName',
    'https://vimeo.com/123456789',
    'https://www.reddit.com/r/videos/comments/abc/title/',
    'https://v.redd.it/abc123',
    'https://www.dailymotion.com/video/x8abcde',
    'https://dai.ly/x8abcde',
    'https://soundcloud.com/artist/track',
    'https://kick.com/streamer/videos/123',
    'https://rumble.com/v12345-title.html',
    'https://www.bilibili.com/video/BV1xx411c7mD',
    'https://b23.tv/abc123',
    'https://www.threads.net/@user/post/123',
    'https://www.threads.com/@user/post/123',
    'https://artist.bandcamp.com/track/song',
    'https://streamable.com/abc123',
    'https://www.loom.com/share/abc123',
    'https://bsky.app/profile/user.bsky.social/post/123',
  ];

  for (const url of validUrls) {
    assert.equal(isSupportedAutoPasteUrl(url), true, `Expected ${url} to be supported`);
  }
});

test('rejects unsupported sites, non-http protocols, invalid strings, and bare homepages', () => {
  const rejected = [
    '',
    '   ',
    'not a url',
    'ftp://youtube.com/watch?v=123',
    'file:///C:/videos/test.mp4',
    'https://example.com/video.mp4',
    'https://github.com/yt-dlp/yt-dlp',
    'https://google.com/search?q=youtube',
    'https://notyoutube.com/watch?v=123',
    'https://www.youtube.com/',
    'https://youtube.com',
    'https://x.com/home',
    'https://www.tiktok.com/explore',
    'https://www.instagram.com/feed/',
    'https://youtu.be/',
    'https://fb.watch/',
  ];

  for (const url of rejected) {
    assert.equal(isSupportedAutoPasteUrl(url), false, `Expected "${url}" to be rejected`);
  }
});

test('validateMediaUrl rejects empty, missing protocol, and invalid hosts before calling yt-dlp', () => {
  assert.deepEqual(validateMediaUrl('   '), { valid: false, reason: 'empty' });
  assert.deepEqual(validateMediaUrl('skdjhdjsklfkdjs'), { valid: false, reason: 'protocol' });
  assert.deepEqual(validateMediaUrl('https://skdjhdjsklfkdjs'), { valid: false, reason: 'invalid' });
  assert.deepEqual(validateMediaUrl('https://foo/bar'), { valid: false, reason: 'invalid' });
  assert.deepEqual(validateMediaUrl('https://you tube.com/watch?v=1'), { valid: false, reason: 'invalid' });
  assert.deepEqual(validateMediaUrl('https://youtu.be'), { valid: false, reason: 'invalid' });
  assert.deepEqual(validateMediaUrl('https://youtu.be/'), { valid: false, reason: 'invalid' });
  assert.deepEqual(validateMediaUrl('https://www.youtube.com/'), { valid: false, reason: 'invalid' });
  assert.deepEqual(validateMediaUrl('https://www.youtube.com/feed/subscriptions'), {
    valid: false,
    reason: 'invalid',
  });

  assert.deepEqual(validateMediaUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), {
    valid: true,
    url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  });
  assert.deepEqual(validateMediaUrl('https://vimeo.com/123456789'), {
    valid: true,
    url: 'https://vimeo.com/123456789',
  });
});
