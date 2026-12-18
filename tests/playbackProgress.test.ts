import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearPlaybackPosition,
  formatResumeTime,
  loadPlaybackPosition,
  normalizeMediaKey,
  resolveMediaIsMusic,
  saveMediaIsMusic,
  savePlaybackPosition,
  shouldPromptResume,
} from '../src/infrastructure/storage/playbackProgress.ts';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

test('shouldPromptResume enforces off / non-music / on modes and time thresholds', () => {
  // Off never prompts
  assert.equal(
    shouldPromptResume({ mode: 'off', savedTime: 120, duration: 600, isMusic: false }),
    false
  );

  // Non-music skips music items, prompts regular videos
  assert.equal(
    shouldPromptResume({ mode: 'non-music', savedTime: 120, duration: 600, isMusic: true }),
    false
  );
  assert.equal(
    shouldPromptResume({ mode: 'non-music', savedTime: 120, duration: 600, isMusic: false }),
    true
  );

  // On prompts for both music and non-music
  assert.equal(
    shouldPromptResume({ mode: 'on', savedTime: 45, duration: 240, isMusic: true }),
    true
  );

  // Autoplay transition (skipPrompt: true) never triggers resume prompt even in 'on' mode
  assert.equal(
    shouldPromptResume({ mode: 'on', savedTime: 120, duration: 600, isMusic: false, skipPrompt: true }),
    false
  );

  // Too early (< 10s) does not prompt
  assert.equal(
    shouldPromptResume({ mode: 'on', savedTime: 9.5, duration: 600, isMusic: false }),
    false
  );

  // Near end (>= 95% or < 10s left) does not prompt
  assert.equal(
    shouldPromptResume({ mode: 'on', savedTime: 575, duration: 600, isMusic: false }),
    false
  );
  assert.equal(
    shouldPromptResume({ mode: 'on', savedTime: 52, duration: 60, isMusic: false }),
    false
  );
});

test('saves, loads, normalizes paths, and auto-clears near-end playback progress', () => {
  const originalStorage = (globalThis as any).localStorage;
  (globalThis as any).localStorage = createMemoryStorage();
  try {
    const winPath = 'C:\\Users\\Demo\\Downloads\\Video One.mp4';
    const posixAlias = 'c:/users/demo/downloads/video one.mp4';

    assert.equal(normalizeMediaKey(winPath), normalizeMediaKey(posixAlias));

    savePlaybackPosition(winPath, 145, 600);
    const loaded = loadPlaybackPosition(posixAlias);
    assert.ok(loaded);
    assert.equal(loaded.currentTime, 145);
    assert.equal(loaded.duration, 600);

    // Near-end write clears progress automatically
    savePlaybackPosition(winPath, 592, 600);
    assert.equal(loadPlaybackPosition(winPath), null);

    // Explicit clear works cleanly
    savePlaybackPosition(winPath, 42, 300);
    assert.ok(loadPlaybackPosition(winPath));
    clearPlaybackPosition(winPath);
    assert.equal(loadPlaybackPosition(winPath), null);
  } finally {
    (globalThis as any).localStorage = originalStorage;
  }
});

test('resolveMediaIsMusic uses audio format and recorded yt-dlp tag only (no title heuristics)', () => {
  const originalStorage = (globalThis as any).localStorage;
  (globalThis as any).localStorage = createMemoryStorage();
  try {
    const oldMusicLikeFile = 'C:\\Downloads\\Artist - Official Music Video (4K).mp4';
    const newlyTaggedMusic = 'C:\\Downloads\\New Song.mp4';
    const newlyTaggedTalk = 'C:\\Downloads\\Tech Podcast Ep 12.mp4';

    // Pre-existing untagged video stays non-music (no title guessing)
    assert.equal(resolveMediaIsMusic(oldMusicLikeFile, 'video'), false);

    // Audio format is always music
    assert.equal(resolveMediaIsMusic(oldMusicLikeFile, 'audio'), true);

    // Newly downloaded videos respect yt-dlp tag
    saveMediaIsMusic(newlyTaggedMusic, true);
    saveMediaIsMusic(newlyTaggedTalk, false);
    assert.equal(resolveMediaIsMusic(newlyTaggedMusic, 'video'), true);
    assert.equal(resolveMediaIsMusic(newlyTaggedTalk, 'video'), false);
  } finally {
    (globalThis as any).localStorage = originalStorage;
  }
});

test('formatResumeTime formats mm:ss and h:mm:ss cleanly', () => {
  assert.equal(formatResumeTime(75), '1:15');
  assert.equal(formatResumeTime(3665), '1:01:05');
});
