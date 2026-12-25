export interface LyricsModeTaskLike {
  format?: string;
  filePath?: string;
}

export function canUseAudioLyricsMode(task: LyricsModeTaskLike | null | undefined): boolean {
  return Boolean(task?.filePath && (task.format === 'audio' || task.format === 'video'));
}

export function shouldHideVideoSurface(params: {
  isAudio: boolean;
  showLyricsMode: boolean;
}): boolean {
  return params.isAudio || params.showLyricsMode;
}

export function shouldRenderVideoSubtitles(params: {
  isAudio: boolean;
  showLyricsMode: boolean;
  selectedSubLang: string;
  cuesCount: number;
}): boolean {
  return (
    !params.isAudio &&
    !params.showLyricsMode &&
    Boolean(params.selectedSubLang) &&
    params.cuesCount > 0
  );
}

export function resolveInitialLyricsMode(params: {
  canUseLyrics: boolean;
  initialShowLyrics: boolean;
  isPipActive: boolean;
}): boolean {
  return Boolean(params.canUseLyrics && params.initialShowLyrics && !params.isPipActive);
}

export function resolveNextLyricsModeOnTrackChange(params: {
  nextCanUseLyrics: boolean;
  wasShowingLyrics: boolean;
  isPipActive: boolean;
}): boolean {
  return Boolean(params.nextCanUseLyrics && params.wasShowingLyrics && !params.isPipActive);
}
