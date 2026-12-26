import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canUseAudioLyricsMode,
  shouldHideVideoSurface,
  shouldRenderVideoSubtitles,
  resolveInitialLyricsMode,
  resolveNextLyricsModeOnTrackChange
} from '../src/features/player/domain/videoAudioMode.ts';

test('canUseAudioLyricsMode allows local audio and video files only', () => {
  assert.equal(canUseAudioLyricsMode({ format: 'video', filePath: 'C:/vid/clip.mp4' }), true);
  assert.equal(canUseAudioLyricsMode({ format: 'audio', filePath: 'C:/music/song.mp3' }), true);
  assert.equal(canUseAudioLyricsMode({ format: 'video', filePath: '' }), false);
  assert.equal(canUseAudioLyricsMode({ format: 'video' }), false);
  assert.equal(canUseAudioLyricsMode({ format: 'image', filePath: 'C:/pic/a.png' }), false);
  assert.equal(canUseAudioLyricsMode(null), false);
});

test('shouldHideVideoSurface hides video for audio tracks or when lyrics mode is active', () => {
  assert.equal(shouldHideVideoSurface({ isAudio: true, showLyricsMode: false }), true);
  assert.equal(shouldHideVideoSurface({ isAudio: true, showLyricsMode: true }), true);
  assert.equal(shouldHideVideoSurface({ isAudio: false, showLyricsMode: true }), true);
  assert.equal(shouldHideVideoSurface({ isAudio: false, showLyricsMode: false }), false);
});

test('shouldRenderVideoSubtitles disables subtitles while in audio/lyrics mode', () => {
  assert.equal(
    shouldRenderVideoSubtitles({
      isAudio: false,
      showLyricsMode: false,
      selectedSubLang: 'es',
      cuesCount: 10
    }),
    true
  );
  assert.equal(
    shouldRenderVideoSubtitles({
      isAudio: false,
      showLyricsMode: true,
      selectedSubLang: 'es',
      cuesCount: 10
    }),
    false
  );
  assert.equal(
    shouldRenderVideoSubtitles({
      isAudio: true,
      showLyricsMode: false,
      selectedSubLang: 'es',
      cuesCount: 10
    }),
    false
  );
  assert.equal(
    shouldRenderVideoSubtitles({
      isAudio: false,
      showLyricsMode: false,
      selectedSubLang: '',
      cuesCount: 10
    }),
    false
  );
  assert.equal(
    shouldRenderVideoSubtitles({
      isAudio: false,
      showLyricsMode: false,
      selectedSubLang: 'es',
      cuesCount: 0
    }),
    false
  );
});

test('resolveInitialLyricsMode respects capability, initial flag, and PiP state', () => {
  assert.equal(
    resolveInitialLyricsMode({ canUseLyrics: true, initialShowLyrics: true, isPipActive: false }),
    true
  );
  assert.equal(
    resolveInitialLyricsMode({ canUseLyrics: true, initialShowLyrics: true, isPipActive: true }),
    false
  );
  assert.equal(
    resolveInitialLyricsMode({ canUseLyrics: false, initialShowLyrics: true, isPipActive: false }),
    false
  );
  assert.equal(
    resolveInitialLyricsMode({ canUseLyrics: true, initialShowLyrics: false, isPipActive: false }),
    false
  );
});

test('resolveNextLyricsModeOnTrackChange preserves lyrics mode across mixed playlists', () => {
  assert.equal(
    resolveNextLyricsModeOnTrackChange({
      nextCanUseLyrics: true,
      wasShowingLyrics: true,
      isPipActive: false
    }),
    true
  );
  assert.equal(
    resolveNextLyricsModeOnTrackChange({
      nextCanUseLyrics: true,
      wasShowingLyrics: true,
      isPipActive: true
    }),
    false
  );
  assert.equal(
    resolveNextLyricsModeOnTrackChange({
      nextCanUseLyrics: false,
      wasShowingLyrics: true,
      isPipActive: false
    }),
    false
  );
  assert.equal(
    resolveNextLyricsModeOnTrackChange({
      nextCanUseLyrics: true,
      wasShowingLyrics: false,
      isPipActive: false
    }),
    false
  );
});
