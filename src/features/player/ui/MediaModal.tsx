import React, { useCallback, useEffect, useRef, useState } from 'react';
import { X, FolderOpen, Film, Music, ChevronLeft, ChevronRight } from 'lucide-react';
import { DownloadTask, ResumePlaybackMode } from '../../../shared/types';
import { CustomVideoPlayer, ResumePromptBridge } from './CustomVideoPlayer';
import { PlatformService } from '../../../infrastructure/platform/platform';
import { useLanguage } from '../../../app/providers/LanguageContext';
import { getAdjacentTask } from '../domain/playerNavigation';
import { resolveMediaIsMusic } from '../../../infrastructure/storage/playbackProgress';
import { TitleTooltip } from '../../../shared/ui/TitleTooltip';
import { buildYouTubeEmbedUrl } from '../../../shared/constants/app';
import { isEditableShortcutTarget } from '../../../shared/lib/keyboard';

interface MediaModalProps {
  task: DownloadTask | null;
  playlist?: DownloadTask[];
  isMinimizedToBar?: boolean;
  initialShowLyrics?: boolean;
  onLyricsModeChange?: (active: boolean) => void;
  streamNonce?: number;
  sharedVideoRef?: React.MutableRefObject<HTMLVideoElement | null>;
  enterFullscreenRef?: React.MutableRefObject<(() => void) | null>;
  skipResumePrompt?: boolean;
  resumePlayback?: ResumePlaybackMode;
  onResumePromptChange?: (bridge: ResumePromptBridge) => void;
  onSelectTask?: (task: DownloadTask) => void;
  onPrevious?: () => void;
  onNext?: () => void;
  onTrackEnded?: () => void;
  onMinimizeToBar: () => void;
  onCloseCompletely: () => void;
  onPlayInSystem: (filePath?: string) => void;
  onOpenLocation: (filePath?: string) => void;
}

export const MediaModal: React.FC<MediaModalProps> = ({
  task,
  playlist = [],
  isMinimizedToBar = false,
  initialShowLyrics = false,
  onLyricsModeChange,
  streamNonce,
  sharedVideoRef,
  enterFullscreenRef,
  skipResumePrompt = false,
  resumePlayback = 'non-music',
  onResumePromptChange,
  onSelectTask,
  onPrevious,
  onNext,
  onTrackEnded,
  onMinimizeToBar,
  onCloseCompletely,
  onPlayInSystem,
  onOpenLocation
}) => {
  const { t } = useLanguage();
  const [isMinimizedToPip, setIsMinimizedToPip] = useState(false);
  const snapshotGetterRef = useRef<(() => { currentTime: number; isPlaying: boolean }) | null>(null);

  const hasNavigation = playlist.length > 1 && Boolean(onSelectTask || (onPrevious && onNext));
  const currentIndex = task
    ? playlist.findIndex(
        (item) => item.id === task.id || (task.filePath && item.filePath === task.filePath)
      )
    : -1;

  const handlePrevious = useCallback(() => {
    if (onPrevious) {
      onPrevious();
      return;
    }
    if (!onSelectTask) return;
    const prevTask = getAdjacentTask(playlist, task, -1);
    if (prevTask) onSelectTask(prevTask);
  }, [playlist, task, onPrevious, onSelectTask]);

  const handleNext = useCallback(() => {
    if (onNext) {
      onNext();
      return;
    }
    if (!onSelectTask) return;
    const nextTask = getAdjacentTask(playlist, task, 1);
    if (nextTask) onSelectTask(nextTask);
  }, [playlist, task, onNext, onSelectTask]);

  const stopPipAndMedia = () => {
    if (document.pictureInPictureElement) {
      const pipEl = document.pictureInPictureElement as HTMLMediaElement;
      if (typeof pipEl.pause === 'function' && !pipEl.paused) {
        pipEl.pause();
      }
      document.exitPictureInPicture().catch(() => {});
    }
    const videoEl = sharedVideoRef?.current;
    if (videoEl && !videoEl.paused) {
      videoEl.pause();
    }
  };

  const handleClose = useCallback(() => {
    if (document.pictureInPictureElement) {
      setIsMinimizedToPip(true);
      return;
    }
    const snap = snapshotGetterRef.current?.();
    if (task?.filePath && snap?.isPlaying) {
      // Seamless zero-gap handoff: keep the live <video> playing while hiding modal
      if (document.fullscreenElement) {
        document.exitFullscreen?.().catch(() => {});
      }
      onMinimizeToBar();
      return;
    }
    stopPipAndMedia();
    onCloseCompletely();
  }, [task?.filePath, onMinimizeToBar, onCloseCompletely]);

  useEffect(() => {
    if (!document.pictureInPictureElement) {
      setIsMinimizedToPip(false);
    }
  }, [task?.id]);

  useEffect(() => {
    if (!task) {
      stopPipAndMedia();
      return;
    }
    if (isMinimizedToBar) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableShortcutTarget(e.target as HTMLElement | null)) {
        return;
      }
      if (e.key === 'Escape' && !isMinimizedToPip) {
        handleClose();
        return;
      }
      if (hasNavigation && e.shiftKey) {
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
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [task, isMinimizedToBar, isMinimizedToPip, hasNavigation, handlePrevious, handleNext, handleClose]);

  useEffect(() => {
    if (!isMinimizedToPip) return;

    const onLeavePip = (e: Event) => {
      const video = e.target as HTMLVideoElement | null;
      const activeMedia = sharedVideoRef?.current || video;
      setTimeout(() => {
        if (activeMedia && !activeMedia.paused) {
          setIsMinimizedToPip(false);
          PlatformService.focusAppWindow();
        } else {
          stopPipAndMedia();
          setIsMinimizedToPip(false);
          onCloseCompletely();
        }
      }, 0);
    };

    document.addEventListener('leavepictureinpicture', onLeavePip, true);
    return () => {
      document.removeEventListener('leavepictureinpicture', onLeavePip, true);
    };
  }, [isMinimizedToPip, onCloseCompletely]);

  if (!task) return null;

  const extractVideoId = (url?: string): string | null => {
    if (!url) return null;
    const match = url.match(
      /(?:youtube\.com\/(?:watch\?.*v=|shorts\/|live\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/i
    );
    return match ? match[1] : null;
  };

  const videoId = extractVideoId(task.url);

  return (
    <div
      onClick={handleClose}
      className={
        isMinimizedToPip || isMinimizedToBar
          ? 'hidden'
          : 'fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 animate-fade-in'
      }
    >
      <div className="relative w-full sm:w-[80vw] flex items-center justify-center">
        {hasNavigation && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handlePrevious();
            }}
            title={t.player.previousTitle}
            aria-label={t.player.previousTitle}
            className="dark-surface hidden sm:flex items-center justify-center w-11 h-11 rounded-full bg-white/[0.08] hover:bg-rose-500 text-white border border-white/15 shadow-xl backdrop-blur-md transition-all active:scale-95 mr-3 flex-shrink-0 sm:absolute sm:right-full"
          >
            <ChevronLeft className="w-6 h-6" />
          </button>
        )}

        <div
          className="w-full bg-[var(--bg-sidebar)] text-[var(--text-primary)] border border-[var(--border-subtle)] rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="px-5 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              {task.format === 'video' ? (
                <Film className="w-4 h-4 text-rose-400 flex-shrink-0" />
              ) : (
                <Music className="w-4 h-4 text-sky-400 flex-shrink-0" />
              )}
              <TitleTooltip
                as="h3"
                text={task.title}
                className="text-sm font-semibold truncate"
              />
              {hasNavigation && currentIndex >= 0 && (
                <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-white/[0.06] text-slate-400 flex-shrink-0">
                  {currentIndex + 1} / {playlist.length}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={handleClose}
              title={t.mediaModal.closeTitle}
              className="w-7 h-7 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-slate-400 hover:text-white flex items-center justify-center transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Reproductor (video o miniatura de audio con controles completos) */}
          <div className="relative w-full aspect-video max-h-[calc(92vh-7rem)] bg-black flex items-center justify-center overflow-hidden">
            {task.filePath ? (
              <CustomVideoPlayer
                src={PlatformService.getStreamUrl(
                  task.filePath,
                  streamNonce ?? `${task.totalBytes ?? 0}_${task.createdAt ?? 0}`
                )}
                filePath={task.filePath}
                title={task.title}
                channel={task.channel}
                poster={task.thumbnail}
                mediaKey={task.filePath}
                isAudio={task.format === 'audio'}
                initialShowLyrics={initialShowLyrics}
                onLyricsModeChange={onLyricsModeChange}
                isMinimized={isMinimizedToBar}
                externalVideoRef={sharedVideoRef}
                enterFullscreenRef={enterFullscreenRef}
                skipResumePrompt={skipResumePrompt}
                snapshotGetterRef={snapshotGetterRef}
                onResumePromptChange={onResumePromptChange}
                resumePlayback={resumePlayback}
                isMusic={resolveMediaIsMusic(task.filePath, task.format)}
                autoPlay
                onEnded={onTrackEnded}
                onPrevious={hasNavigation ? handlePrevious : undefined}
                onNext={hasNavigation ? handleNext : undefined}
                onOpenExternal={() => onPlayInSystem(task.filePath)}
              />
            ) : videoId ? (
              <iframe
                src={buildYouTubeEmbedUrl(videoId)}
                title={task.title}
                className="w-full h-full border-0"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
              />
            ) : task.thumbnail ? (
              <div className="relative w-full h-full">
                <img src={task.thumbnail} alt={task.title} className="w-full h-full object-cover" />
              </div>
            ) : (
              <div className="text-center p-8 text-slate-500">
                <Film className="w-12 h-12 mx-auto mb-2 opacity-50" />
                <p className="text-xs">{t.mediaModal.noPreview}</p>
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="px-5 py-3 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-slate-400 min-w-0">
              {task.filePath && (
                <span className="truncate max-w-sm font-mono text-[11px]" title={task.filePath}>
                  {task.filePath}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              {task.filePath && (
                <button
                  type="button"
                  onClick={() => onOpenLocation(task.filePath)}
                  className="px-3 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-[var(--border-subtle)] text-xs font-medium flex items-center gap-1.5 transition-colors"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
                  <span>{t.mediaModal.openFolder}</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleClose}
                className="px-3 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-xs font-medium transition-colors"
              >
                {t.mediaModal.close}
              </button>
            </div>
          </div>
        </div>

        {hasNavigation && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleNext();
            }}
            title={t.player.nextTitle}
            aria-label={t.player.nextTitle}
            className="dark-surface hidden sm:flex items-center justify-center w-11 h-11 rounded-full bg-white/[0.08] hover:bg-rose-500 text-white border border-white/15 shadow-xl backdrop-blur-md transition-all active:scale-95 ml-3 flex-shrink-0 sm:absolute sm:left-full"
          >
            <ChevronRight className="w-6 h-6" />
          </button>
        )}
      </div>
    </div>
  );
};

export default MediaModal;
