import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Shuffle,
  Repeat,
  Repeat1,
  Volume2,
  Volume1,
  VolumeX,
  FolderOpen,
  Maximize2,
  Music,
  Film,
  X,
  RotateCcw,
  Mic2,
  Loader2
} from 'lucide-react';
import { DownloadTask } from '../types';
import { useLanguage } from '../i18n/LanguageContext';
import { PlatformService } from '../services/platform';
import { getAdjacentTask } from '../utils/playerNavigation';
import { loadSavedPlayerVolume, savePlayerVolume } from '../utils/playerVolume';
import { formatResumeTime, savePlaybackPosition } from '../utils/playbackProgress';
import { parseLrc, findActiveLrcIndex, LrcLine } from '../utils/lrcParser';
import { ResumePromptBridge } from './CustomVideoPlayer';
import { TitleTooltip } from './TitleTooltip';

export type RepeatMode = 'off' | 'all' | 'one';

interface AudioPlayerBarProps {
  task: DownloadTask;
  playlist?: DownloadTask[];
  videoRef: React.MutableRefObject<HTMLVideoElement | null>;
  resumeBridge?: ResumePromptBridge | null;
  isShuffle: boolean;
  onToggleShuffle: () => void;
  repeatMode: RepeatMode;
  onCycleRepeat: () => void;
  onSelectTask?: (task: DownloadTask) => void;
  onMaximize: () => void;
  onClose: () => void;
  onOpenLocation: (filePath?: string) => void;
}

function formatAudioTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function shouldIgnoreBarShortcut(el: HTMLElement | null): boolean {
  if (!el) return false;
  if (el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') {
    return true;
  }
  if (el.tagName === 'INPUT') {
    const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
    // Allow shortcuts when volume slider has focus; ignore text/search/number/checkbox inputs
    return type !== 'range';
  }
  return false;
}

export const AudioPlayerBar: React.FC<AudioPlayerBarProps> = ({
  task,
  playlist = [],
  videoRef,
  resumeBridge,
  isShuffle,
  onToggleShuffle,
  repeatMode,
  onCycleRepeat,
  onSelectTask,
  onMaximize,
  onClose,
  onOpenLocation
}) => {
  const { t } = useLanguage();
  const timelineRef = useRef<HTMLDivElement>(null);
  const initialVolumeState = useRef(loadSavedPlayerVolume());
  const lastVolumeRef = useRef<number>(initialVolumeState.current.lastVolume);
  const isDraggingRef = useRef(false);
  const activeLrcLineRef = useRef<HTMLButtonElement | null>(null);

  const [showLyrics, setShowLyrics] = useState(false);
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const [lyricsLines, setLyricsLines] = useState<LrcLine[]>([]);
  const [lyricsMissing, setLyricsMissing] = useState(false);

  const [isPlaying, setIsPlaying] = useState<boolean>(() => {
    const el = videoRef.current;
    return Boolean(el && !el.paused && !el.ended);
  });
  const [currentTime, setCurrentTime] = useState<number>(() => videoRef.current?.currentTime ?? 0);
  const [duration, setDuration] = useState<number>(() => {
    const d = videoRef.current?.duration;
    return d && Number.isFinite(d) ? d : 0;
  });
  const [volume, setVolume] = useState<number>(() => {
    const el = videoRef.current;
    if (el) return el.muted ? 0 : el.volume;
    return initialVolumeState.current.volume;
  });
  const [isMuted, setIsMuted] = useState<boolean>(() => {
    const el = videoRef.current;
    if (el) return el.muted || el.volume === 0;
    return initialVolumeState.current.muted;
  });

  const resumePromptTime = resumeBridge?.promptTime ?? null;

  const currentIndex = playlist.findIndex(
    (item) => item.id === task.id || (task.filePath && item.filePath === task.filePath)
  );
  const hasMultiple = playlist.length > 1 && Boolean(onSelectTask);

  // Sync directly with the single persistent <video> element (0ms audio interruption)
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;

    const syncAll = () => {
      if (!isDraggingRef.current) {
        setCurrentTime(el.currentTime || 0);
      }
      const d = el.duration;
      setDuration(d && Number.isFinite(d) ? d : 0);
      setIsPlaying(!el.paused && !el.ended);
      const mutedNow = el.muted || el.volume === 0;
      setIsMuted(mutedNow);
      setVolume(mutedNow ? 0 : el.volume);
      if (el.volume > 0) {
        lastVolumeRef.current = el.volume;
      }
    };

    const onTimeUpdate = () => {
      if (!isDraggingRef.current) {
        setCurrentTime(el.currentTime || 0);
      }
    };
    const onPlay = () => setIsPlaying(true);
    const onPause = () => setIsPlaying(false);
    const onDuration = () => {
      const d = el.duration;
      setDuration(d && Number.isFinite(d) ? d : 0);
    };
    const onVolume = () => {
      const mutedNow = el.muted || el.volume === 0;
      setIsMuted(mutedNow);
      setVolume(mutedNow ? 0 : el.volume);
      if (el.volume > 0) {
        lastVolumeRef.current = el.volume;
      }
    };

    syncAll();

    el.addEventListener('timeupdate', onTimeUpdate);
    el.addEventListener('play', onPlay);
    el.addEventListener('pause', onPause);
    el.addEventListener('loadedmetadata', syncAll);
    el.addEventListener('durationchange', onDuration);
    el.addEventListener('volumechange', onVolume);

    return () => {
      el.removeEventListener('timeupdate', onTimeUpdate);
      el.removeEventListener('play', onPlay);
      el.removeEventListener('pause', onPause);
      el.removeEventListener('loadedmetadata', syncAll);
      el.removeEventListener('durationchange', onDuration);
      el.removeEventListener('volumechange', onVolume);
    };
  }, [videoRef, task.id, task.filePath]);

  const loadLyricsForCurrentTask = useCallback(
    async (allowFetchFallback: boolean) => {
      if (!task.filePath || task.format !== 'audio') {
        setLyricsLines([]);
        setLyricsMissing(true);
        return;
      }
      setLyricsLoading(true);
      setLyricsMissing(false);
      try {
        const sidecars = await PlatformService.getSidecarMedia(task.filePath);
        let lrcUrl = sidecars.lrcUrl;
        if (!lrcUrl && allowFetchFallback) {
          lrcUrl = await PlatformService.fetchLyricsForFile(
            task.filePath,
            task.title,
            undefined,
            duration > 0 ? duration : task.duration
          );
        }
        if (!lrcUrl) {
          setLyricsLines([]);
          setLyricsMissing(true);
          return;
        }
        const res = await fetch(lrcUrl);
        if (!res.ok) {
          setLyricsLines([]);
          setLyricsMissing(true);
          return;
        }
        const raw = await res.text();
        const parsed = parseLrc(raw);
        setLyricsLines(parsed);
        setLyricsMissing(parsed.length === 0);
      } catch {
        setLyricsLines([]);
        setLyricsMissing(true);
      } finally {
        setLyricsLoading(false);
      }
    },
    [task.filePath, task.format, task.title, task.duration, duration]
  );

  useEffect(() => {
    setLyricsLines([]);
    setLyricsMissing(false);
    if (showLyrics && task.format === 'audio' && task.filePath) {
      loadLyricsForCurrentTask(true);
    }
  }, [task.filePath, task.format, showLyrics, loadLyricsForCurrentTask]);

  const activeLrcIndex = useMemo(
    () => findActiveLrcIndex(lyricsLines, currentTime),
    [lyricsLines, currentTime]
  );

  useEffect(() => {
    if (showLyrics && activeLrcIndex >= 0 && activeLrcLineRef.current) {
      activeLrcLineRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [showLyrics, activeLrcIndex]);

  const togglePlay = useCallback(() => {
    const el = videoRef.current;
    if (!el || resumePromptTime !== null) return;
    if (el.paused || el.ended) {
      el.play().catch(() => {});
    } else {
      el.pause();
    }
  }, [videoRef, resumePromptTime]);

  const toggleMute = useCallback(() => {
    const el = videoRef.current;
    if (!el) return;
    const currentlyMuted = el.muted || isMuted || volume === 0;
    if (currentlyMuted) {
      const restored = lastVolumeRef.current > 0 ? lastVolumeRef.current : 0.8;
      el.muted = false;
      el.volume = restored;
      setVolume(restored);
      setIsMuted(false);
      savePlayerVolume({
        volume: restored,
        muted: false,
        lastVolume: restored
      });
    } else {
      if (volume > 0) {
        lastVolumeRef.current = volume;
      }
      el.muted = true;
      el.volume = 0;
      setVolume(0);
      setIsMuted(true);
      savePlayerVolume({
        volume: 0,
        muted: true,
        lastVolume: lastVolumeRef.current
      });
    }
  }, [videoRef, isMuted, volume]);

  const handleVolumeChange = (newVolume: number) => {
    const el = videoRef.current;
    const clamped = Math.max(0, Math.min(newVolume, 1));
    if (el) {
      el.volume = clamped;
      el.muted = clamped === 0;
    }
    setVolume(clamped);
    setIsMuted(clamped === 0);
    if (clamped > 0) {
      lastVolumeRef.current = clamped;
    }
    savePlayerVolume({
      volume: clamped,
      muted: clamped === 0,
      lastVolume: lastVolumeRef.current
    });
  };

  const handlePrevious = useCallback(() => {
    const el = videoRef.current;
    if (el && el.currentTime > 3) {
      el.currentTime = 0;
      setCurrentTime(0);
      return;
    }
    if (!hasMultiple || !onSelectTask) {
      if (el) {
        el.currentTime = 0;
        setCurrentTime(0);
      }
      return;
    }
    const prevTask = getAdjacentTask(playlist, task, -1);
    if (prevTask) onSelectTask(prevTask);
  }, [videoRef, hasMultiple, onSelectTask, playlist, task]);

  const handleNext = useCallback(() => {
    if (!hasMultiple || !onSelectTask) return;
    if (isShuffle && playlist.length > 1) {
      const candidates = playlist.filter((_, idx) => idx !== currentIndex);
      if (candidates.length > 0) {
        const picked = candidates[Math.floor(Math.random() * candidates.length)];
        onSelectTask(picked);
        return;
      }
    }
    const nextTask = getAdjacentTask(playlist, task, 1);
    if (nextTask) onSelectTask(nextTask);
  }, [hasMultiple, onSelectTask, isShuffle, playlist, currentIndex, task]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (shouldIgnoreBarShortcut(e.target as HTMLElement | null)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.code === 'Space' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        togglePlay();
        return;
      }

      if (resumePromptTime !== null && e.key === 'Escape') {
        e.preventDefault();
        resumeBridge?.onDismiss();
        return;
      }

      if (resumePromptTime !== null && e.key === 'Enter') {
        e.preventDefault();
        resumeBridge?.onContinue();
        return;
      }

      if (e.code === 'KeyM' || e.key.toLowerCase() === 'm') {
        e.preventDefault();
        toggleMute();
        return;
      }

      if (hasMultiple && e.shiftKey) {
        const key = e.key.toLowerCase();
        if (key === 'p') {
          e.preventDefault();
          handlePrevious();
        } else if (key === 'n') {
          e.preventDefault();
          handleNext();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [togglePlay, toggleMute, resumePromptTime, resumeBridge, hasMultiple, handlePrevious, handleNext]);

  const calculateTimelineRatio = (e: React.MouseEvent<HTMLDivElement> | MouseEvent): number => {
    if (!timelineRef.current || !duration) return 0;
    const rect = timelineRef.current.getBoundingClientRect();
    return Math.max(0, Math.min((e.clientX - rect.left) / rect.width, 1));
  };

  const handleTimelineMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!duration) return;
    isDraggingRef.current = true;
    const el = videoRef.current;
    const initialPos = calculateTimelineRatio(e) * duration;
    setCurrentTime(initialPos);
    if (el) el.currentTime = initialPos;

    const onMove = (moveEvent: MouseEvent) => {
      const nextTime = calculateTimelineRatio(moveEvent) * duration;
      setCurrentTime(nextTime);
      if (el) el.currentTime = nextTime;
    };
    const onUp = () => {
      isDraggingRef.current = false;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const progressPercent = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const volumePercent = Math.round((isMuted ? 0 : volume) * 100);

  return (
    <div className="relative z-30 flex-shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-sidebar)] text-[var(--text-primary)] px-3 sm:px-5 py-2.5 shadow-2xl select-none">
      {/* Collapsible synced lyrics drawer anchored above the bar */}
      {showLyrics && task.format === 'audio' && (
        <div className="absolute bottom-full right-3 sm:right-5 mb-2 z-40 w-[min(24rem,calc(100vw-1.5rem))] rounded-2xl bg-[var(--bg-card)]/95 backdrop-blur-xl border border-[var(--border-subtle)] shadow-2xl overflow-hidden flex flex-col max-h-72 animate-slide-up">
          <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Mic2 className="w-3.5 h-3.5 text-rose-400 flex-shrink-0" />
              <span className="text-xs font-semibold truncate">{t.player.lyricsTitle}</span>
            </div>
            <div className="flex items-center gap-2 flex-shrink-0">
              {lyricsLines.length > 0 && (
                <span className="text-[10px] text-slate-400 hidden sm:inline">
                  {t.player.lyricsClickToSeek}
                </span>
              )}
              <button
                type="button"
                onClick={() => setShowLyrics(false)}
                title={t.common.close}
                aria-label={t.common.close}
                className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.08] transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="overflow-y-auto px-3 py-3 space-y-1.5 min-h-[7rem]">
            {lyricsLoading ? (
              <div className="py-8 flex flex-col items-center justify-center gap-2 text-xs text-slate-400">
                <Loader2 className="w-5 h-5 text-rose-400 animate-spin" />
                <span>{t.player.lyricsLoading}</span>
              </div>
            ) : lyricsLines.length > 0 ? (
              lyricsLines.map((line, idx) => {
                const isActive = idx === activeLrcIndex;
                return (
                  <button
                    key={`${line.time}_${idx}`}
                    ref={isActive ? activeLrcLineRef : null}
                    type="button"
                    onClick={() => {
                      const el = videoRef.current;
                      if (el) {
                        el.currentTime = line.time;
                        setCurrentTime(line.time);
                      }
                    }}
                    className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs leading-relaxed transition-all ${
                      isActive
                        ? 'bg-rose-500/15 text-rose-400 font-semibold'
                        : 'text-slate-400 hover:text-[var(--text-primary)] hover:bg-white/[0.04]'
                    }`}
                  >
                    {line.text}
                  </button>
                );
              })
            ) : (
              <div className="py-6 text-center space-y-2.5 px-3">
                <p className="text-xs text-slate-400">{t.player.lyricsNotFound}</p>
                {lyricsMissing && task.filePath && (
                  <button
                    type="button"
                    onClick={() => loadLyricsForCurrentTask(true)}
                    className="px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 text-xs font-medium transition-colors"
                  >
                    {t.player.lyricsFetchBtn}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Resume prompt pill docked cleanly above the bar */}
      {resumePromptTime !== null && resumeBridge && (
        <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-3 z-40 px-4 py-2.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] shadow-2xl flex items-center gap-3 animate-slide-up">
          <RotateCcw className="w-4 h-4 text-rose-400 flex-shrink-0" />
          <span className="text-xs font-semibold whitespace-nowrap">
            {t.player.resumePromptQuestion(formatResumeTime(resumePromptTime))}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={resumeBridge.onContinue}
              className="px-3 py-1 rounded-lg bg-rose-500 hover:bg-rose-600 text-white text-xs font-semibold transition-colors"
            >
              {t.player.resumeContinue}
            </button>
            <button
              type="button"
              onClick={resumeBridge.onStartOver}
              className="px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-[var(--border-subtle)] text-xs font-medium transition-colors"
            >
              {t.player.resumeStartOver}
            </button>
            <button
              type="button"
              onClick={resumeBridge.onDismiss}
              title={t.common.close}
              aria-label={t.common.close}
              className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.08] transition-colors ml-0.5"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_minmax(280px,1.5fr)_minmax(0,1fr)] items-center gap-3">
        {/* Left: Track Info */}
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onMaximize}
            title={t.player.maximizeTitle}
            className="w-11 h-11 rounded-lg bg-black/40 border border-[var(--border-subtle)] overflow-hidden flex items-center justify-center flex-shrink-0 group/thumb relative cursor-pointer"
          >
            {task.thumbnail ? (
              <img src={task.thumbnail} alt={task.title} className="w-full h-full object-cover" />
            ) : task.format === 'video' ? (
              <Film className="w-5 h-5 text-rose-400" />
            ) : (
              <Music className="w-5 h-5 text-sky-400" />
            )}
            <div className="absolute inset-0 bg-black/45 opacity-0 group-hover/thumb:opacity-100 transition-opacity flex items-center justify-center text-white">
              <Maximize2 className="w-4 h-4" />
            </div>
          </button>
          <div className="min-w-0">
            <TitleTooltip as="div" text={task.title} className="text-xs font-semibold truncate" />
            <div className="text-[11px] text-slate-400 truncate flex items-center gap-1.5">
              <span>{task.folderName || t.mediaModal.localAudioPlayback}</span>
              {playlist.length > 1 && currentIndex >= 0 && (
                <span className="font-mono opacity-80">
                  • {currentIndex + 1}/{playlist.length}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Center: Playback Controls + Seek Bar */}
        <div className="flex flex-col items-center gap-1.5 w-full max-w-xl mx-auto">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onToggleShuffle}
              disabled={!hasMultiple}
              title={t.player.shuffleTitle}
              className={`relative p-1.5 rounded-lg transition-colors disabled:opacity-35 ${
                isShuffle ? 'text-rose-400' : 'text-slate-400 hover:text-white'
              }`}
            >
              <Shuffle className="w-4 h-4" />
              {isShuffle && (
                <span className="absolute bottom-0 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-rose-400" />
              )}
            </button>

            <button
              type="button"
              onClick={handlePrevious}
              title={t.player.previousTitle}
              aria-label={t.player.previousTitle}
              className="p-1.5 rounded-lg text-slate-300 hover:text-white transition-colors"
            >
              <SkipBack className="w-4 h-4 fill-current" />
            </button>

            <button
              type="button"
              onClick={togglePlay}
              disabled={resumePromptTime !== null}
              title={isPlaying ? t.player.pauseTitle : t.player.playTitle}
              aria-label={isPlaying ? t.player.pauseTitle : t.player.playTitle}
              className="w-9 h-9 rounded-full bg-rose-500 hover:bg-rose-600 text-white flex items-center justify-center shadow-md shadow-rose-500/25 transition-transform active:scale-95 disabled:opacity-60"
            >
              {isPlaying ? (
                <Pause className="w-4 h-4 fill-current" />
              ) : (
                <Play className="w-4 h-4 fill-current ml-0.5" />
              )}
            </button>

            <button
              type="button"
              onClick={handleNext}
              disabled={!hasMultiple}
              title={t.player.nextTitle}
              aria-label={t.player.nextTitle}
              className="p-1.5 rounded-lg text-slate-300 hover:text-white transition-colors disabled:opacity-35"
            >
              <SkipForward className="w-4 h-4 fill-current" />
            </button>

            <button
              type="button"
              onClick={onCycleRepeat}
              title={
                repeatMode === 'one'
                  ? t.player.repeatOneTitle
                  : repeatMode === 'all'
                    ? t.player.repeatAllTitle
                    : t.player.repeatOffTitle
              }
              className={`relative p-1.5 rounded-lg transition-colors ${
                repeatMode !== 'off' ? 'text-rose-400' : 'text-slate-400 hover:text-white'
              }`}
            >
              {repeatMode === 'one' ? (
                <Repeat1 className="w-4 h-4" />
              ) : (
                <Repeat className="w-4 h-4" />
              )}
              {repeatMode !== 'off' && (
                <span className="absolute bottom-0 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-rose-400" />
              )}
            </button>
          </div>

          {/* Seek Bar */}
          <div className="w-full flex items-center gap-2.5">
            <span className="text-[11px] font-mono text-slate-400 w-10 text-right flex-shrink-0">
              {formatAudioTime(currentTime)}
            </span>
            <div
              ref={timelineRef}
              onMouseDown={handleTimelineMouseDown}
              className="flex-1 h-3 flex items-center cursor-pointer group/seek"
            >
              <div className="w-full h-1 group-hover/seek:h-1.5 rounded-full bg-slate-500/25 relative transition-all">
                <div
                  className="h-full bg-rose-500 rounded-full relative"
                  style={{ width: `${progressPercent}%` }}
                >
                  <div className="absolute right-0 top-1/2 -translate-y-1/2 translate-x-1/2 w-3 h-3 rounded-full bg-rose-500 ring-2 ring-white shadow opacity-0 group-hover/seek:opacity-100 transition-opacity" />
                </div>
              </div>
            </div>
            <span className="text-[11px] font-mono text-slate-400 w-10 flex-shrink-0">
              {formatAudioTime(duration)}
            </span>
          </div>
        </div>

        {/* Right: Lyrics, Folder, Volume, Maximize & Close */}
        <div className="flex items-center justify-end gap-1.5 sm:gap-2">
          {task.format === 'audio' && task.filePath && (
            <button
              type="button"
              onClick={() => setShowLyrics((v) => !v)}
              title={t.player.lyricsTitle}
              aria-label={t.player.lyricsTitle}
              className={`p-2 rounded-lg border transition-colors ${
                showLyrics
                  ? 'bg-rose-500/20 border-rose-500/40 text-rose-300'
                  : 'bg-white/[0.04] hover:bg-white/[0.1] border-[var(--border-subtle)] text-slate-300 hover:text-white'
              }`}
            >
              <Mic2 className="w-3.5 h-3.5" />
            </button>
          )}
          {task.filePath && (
            <button
              type="button"
              onClick={() => onOpenLocation(task.filePath)}
              title={t.common.openFolder}
              className="p-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.1] border border-[var(--border-subtle)] text-slate-300 hover:text-white transition-colors"
            >
              <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
            </button>
          )}

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={toggleMute}
              title={isMuted ? t.player.unmuteTitle : t.player.muteTitle}
              className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/[0.06] transition-colors"
            >
              {isMuted || volume === 0 ? (
                <VolumeX className="w-4 h-4 text-rose-400" />
              ) : volume < 0.5 ? (
                <Volume1 className="w-4 h-4" />
              ) : (
                <Volume2 className="w-4 h-4" />
              )}
            </button>
            <input
              type="range"
              min="0"
              max="1"
              step="0.02"
              value={isMuted ? 0 : volume}
              onChange={(e) => handleVolumeChange(parseFloat(e.target.value))}
              title={t.player.volumeTitle(volumePercent)}
              className="w-20 sm:w-24 h-1.5 bg-slate-500/30 hover:bg-slate-500/45 rounded-lg appearance-none cursor-pointer accent-rose-500 transition-all"
            />
          </div>

          <button
            type="button"
            onClick={onMaximize}
            title={t.player.maximizeTitle}
            aria-label={t.player.maximizeTitle}
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/[0.06] transition-colors"
          >
            <Maximize2 className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => {
              const el = videoRef.current;
              if (
                el &&
                task.filePath &&
                resumePromptTime === null &&
                el.currentTime > 0 &&
                !el.ended
              ) {
                savePlaybackPosition(task.filePath, el.currentTime, el.duration);
              }
              if (el && !el.paused) {
                el.pause();
              }
              onClose();
            }}
            title={t.common.close}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};

export default AudioPlayerBar;
