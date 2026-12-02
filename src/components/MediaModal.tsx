import React, { useCallback, useEffect, useState } from 'react';
import { X, FolderOpen, Film, Music, ChevronLeft, ChevronRight } from 'lucide-react';
import { DownloadTask } from '../types';
import { CustomVideoPlayer } from './CustomVideoPlayer';
import { PlatformService } from '../services/platform';
import { useLanguage } from '../i18n/LanguageContext';
import { getAdjacentTask } from '../utils/playerNavigation';
import { loadSavedPlayerVolume, savePlayerVolume } from '../utils/playerVolume';
import { TitleTooltip } from './TitleTooltip';

interface MediaModalProps {
  task: DownloadTask | null;
  playlist?: DownloadTask[];
  onSelectTask?: (task: DownloadTask) => void;
  onClose: () => void;
  onPlayInSystem: (filePath?: string) => void;
  onOpenLocation: (filePath?: string) => void;
}

export const MediaModal: React.FC<MediaModalProps> = ({
  task,
  playlist = [],
  onSelectTask,
  onClose,
  onPlayInSystem,
  onOpenLocation
}) => {
  const { t } = useLanguage();
  const [isMinimizedToPip, setIsMinimizedToPip] = useState(false);

  const hasNavigation = playlist.length > 1 && Boolean(onSelectTask);
  const currentIndex = task
    ? playlist.findIndex(
        (item) => item.id === task.id || (task.filePath && item.filePath === task.filePath)
      )
    : -1;

  const handlePrevious = useCallback(() => {
    if (!onSelectTask) return;
    const prevTask = getAdjacentTask(playlist, task, -1);
    if (prevTask) onSelectTask(prevTask);
  }, [playlist, task, onSelectTask]);

  const handleNext = useCallback(() => {
    if (!onSelectTask) return;
    const nextTask = getAdjacentTask(playlist, task, 1);
    if (nextTask) onSelectTask(nextTask);
  }, [playlist, task, onSelectTask]);

  const stopAllMedia = () => {
    if (document.pictureInPictureElement) {
      const pipEl = document.pictureInPictureElement as HTMLMediaElement;
      if (typeof pipEl.pause === 'function' && !pipEl.paused) {
        pipEl.pause();
      }
      document.exitPictureInPicture().catch(() => {});
    }
    document.querySelectorAll('video, audio').forEach((el) => {
      const media = el as HTMLMediaElement;
      if (!media.paused) media.pause();
    });
  };

  const handleClose = () => {
    if (document.pictureInPictureElement) {
      setIsMinimizedToPip(true);
      return;
    }
    stopAllMedia();
    onClose();
  };

  useEffect(() => {
    stopAllMedia();
    setIsMinimizedToPip(false);
  }, [task?.id]);

  useEffect(() => {
    if (!task) {
      stopAllMedia();
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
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
  }, [task, isMinimizedToPip, hasNavigation, handlePrevious, handleNext]);

  useEffect(() => {
    if (!isMinimizedToPip) return;

    const onLeavePip = (e: Event) => {
      const video = e.target as HTMLVideoElement | null;
      setTimeout(() => {
        if (video && !video.paused) {
          // User clicked "Back to tab" in PiP
          setIsMinimizedToPip(false);
        } else {
          // User closed the PiP window
          stopAllMedia();
          setIsMinimizedToPip(false);
          onClose();
        }
      }, 0);
    };

    document.addEventListener('leavepictureinpicture', onLeavePip, true);
    return () => {
      document.removeEventListener('leavepictureinpicture', onLeavePip, true);
    };
  }, [isMinimizedToPip, onClose]);

  if (!task) return null;

  const extractVideoId = (url?: string): string | null => {
    if (!url) return null;
    const match = url.match(/(?:youtube\.com\/(?:watch\?.*v=|shorts\/|live\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/i);
    return match ? match[1] : null;
  };

  const videoId = extractVideoId(task.url);

  return (
    <div
      onClick={handleClose}
      className={
        isMinimizedToPip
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
            className="hidden sm:flex items-center justify-center w-11 h-11 rounded-full bg-white/[0.08] hover:bg-rose-500 text-white border border-white/15 shadow-xl backdrop-blur-md transition-all active:scale-95 mr-3 flex-shrink-0 sm:absolute sm:right-full"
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

        {/* Reproductor */}
        <div className="relative w-full aspect-video max-h-[calc(92vh-7rem)] bg-black flex items-center justify-center overflow-hidden">
          {task.filePath ? (
            task.format === 'video' ? (
              <CustomVideoPlayer
                src={PlatformService.getStreamUrl(task.filePath)}
                title={task.title}
                poster={task.thumbnail}
                autoPlay
                onEnded={hasNavigation ? handleNext : undefined}
                onPrevious={hasNavigation ? handlePrevious : undefined}
                onNext={hasNavigation ? handleNext : undefined}
                onOpenExternal={() => onPlayInSystem(task.filePath)}
              />
            ) : (
              <div className="flex flex-col items-center justify-center p-8 gap-4 w-full h-full bg-[#0f111a]">
                <div className="w-20 h-20 rounded-2xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center shadow-lg">
                  <Music className="w-9 h-9 text-sky-400" />
                </div>
                <div className="text-center max-w-md px-4">
                  <TitleTooltip
                    as="p"
                    text={task.title}
                    className="text-sm font-semibold truncate"
                    style={{ color: '#f8fafc' }}
                  />
                  <p className="text-xs mt-1" style={{ color: '#94a3b8' }}>{t.mediaModal.localAudioPlayback}</p>
                </div>
                <audio
                  key={task.filePath}
                  controls
                  autoPlay
                  onLoadedMetadata={(e) => {
                    const saved = loadSavedPlayerVolume();
                    e.currentTarget.volume = saved.volume;
                    e.currentTarget.muted = saved.muted;
                  }}
                  onVolumeChange={(e) => {
                    const el = e.currentTarget;
                    const prev = loadSavedPlayerVolume();
                    savePlayerVolume({
                      volume: el.muted ? 0 : el.volume,
                      muted: el.muted || el.volume === 0,
                      lastVolume: el.volume > 0 ? el.volume : prev.lastVolume,
                    });
                  }}
                  onEnded={hasNavigation ? handleNext : undefined}
                  src={PlatformService.getStreamUrl(task.filePath)}
                  className="w-full max-w-md mt-2"
                />
              </div>
            )
          ) : videoId ? (
            <iframe
              src={`https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&rel=0`}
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
              onClick={onClose}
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
            className="hidden sm:flex items-center justify-center w-11 h-11 rounded-full bg-white/[0.08] hover:bg-rose-500 text-white border border-white/15 shadow-xl backdrop-blur-md transition-all active:scale-95 ml-3 flex-shrink-0 sm:absolute sm:left-full"
          >
            <ChevronRight className="w-6 h-6" />
          </button>
        )}
      </div>
    </div>
  );
};

export default MediaModal;
