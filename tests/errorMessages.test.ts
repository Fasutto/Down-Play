import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyAppError,
  detectAuthPromptTarget,
  localizeAppError,
} from '../src/shared/lib/errorMessages.ts';

test('classifies TikTok sensitive/login gate and YouTube auth gate cleanly', () => {
  const tiktokUrl = 'https://www.tiktok.com/@user/video/1234567890';
  assert.equal(
    classifyAppError(
      'This post may not be comfortable for some audiences. Log in for access. Use --cookies-from-browser or --cookies for the authentication.',
      tiktokUrl
    ),
    'ERR_AUTH_REQUIRED'
  );
  assert.equal(classifyAppError("Sign in to confirm you're not a bot"), 'ERR_YT_AUTH_REQUIRED');

  const esMsg = localizeAppError(
    'This post may not be comfortable for some audiences. Log in for access.',
    'es',
    'ERR_GENERIC_DOWNLOAD',
    tiktokUrl
  );
  assert.ok(!/youtube/i.test(esMsg));
  assert.ok(!esMsg.includes('--cookies-from-browser'));
});

test('detectAuthPromptTarget returns site-specific login target', () => {
  assert.deepEqual(
    detectAuthPromptTarget(
      'This post may not be comfortable for some audiences. Log in for access.',
      'https://www.tiktok.com/@user/video/123'
    ),
    {
      domain: 'tiktok.com',
      label: 'TikTok',
      loginUrl: 'https://www.tiktok.com/login',
    }
  );
  assert.equal(
    detectAuthPromptTarget('No internet connection', 'https://www.tiktok.com/@user/video/123'),
    null
  );
});
