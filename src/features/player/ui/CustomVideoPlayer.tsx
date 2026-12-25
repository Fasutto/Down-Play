import React, { Suspense, useState, useRef, useEffect, useLayoutEffect, useCallback } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  RotateCw,
  Volume2,
  Volume1,
  VolumeX,
  PictureInPicture2,
  Maximize,
  Minimize,
  Loader2,
  AlertCircle,
  ExternalLink,
  SkipBack,
  SkipForward,
  Music,
  Film,
  X,
  Subtitles,
  Mic2
} from 'lucide-react';
import { useLanguage } from '../../../app/providers/LanguageContext';
import {
  VttCue,
  SubtitleStyleConfig,
  DEFAULT_SUBTITLE_STYLE,
  parseVttCues,
  loadSubtitleStyle,
  saveSubtitleStyle,
  loadSavedSubtitleState,
  saveSubtitleState
} from '../domain/subtitleStyle';
import { SubtitleOverlay } from './SubtitleOverlay';
import { PlayerSettingsMenu, SettingsMenuView } from './PlayerSettingsMenu';
import { ResumePlaybackMode } from '../../../shared/types';
import { PlatformService, SidecarSubtitle } from '../../../infrastructure/platform/platform';
import { loadSavedPlayerVolume, savePlayerVolume } from '../../../infrastructure/storage/playerVolume';
import {
  loadPlaybackPosition,
  savePlaybackPosition,
  clearPlaybackPosition,
  shouldPromptResume,
  formatResumeTime
} from '../../../infrastructure/storage/playbackProgress';
import { TitleTooltip } from '../../../shared/ui/TitleTooltip';
import { isEditableShortcutTarget } from '../../../shared/lib/keyboard';
import { useTimelineScrubber } from '../hooks/useTimelineScrubber';
import { formatDuration } from '../../analyzer/domain/timeRange';
import {
  canUseAudioLyricsMode,
  shouldHideVideoSurface,
  shouldRenderVideoSubtitles,
  resolveInitialLyricsMode
} from '../domain/videoAudioMode';

const LyricsStage = React.lazy(() =>
  import('./LyricsStage').then((m) => ({ default: m.LyricsStage }))
);

export interface ResumePromptBridge {
  promptTime: number | null;
  onContinue: () => void;
  onStartOver: () => void;
  onDismiss: () => void;
}

interface CustomVideoPlayerProps {
  src: string;
  filePath?: string;
  title?: string;
  channel?: string;
  poster?: string;
  mediaKey?: string;
  isAudio?: boolean;
  initialShowLyrics?: boolean;
  onLyricsModeChange?: (active: boolean) => void;
  isMinimized?: boolean;
  externalVideoRef?: React.MutableRefObject<HTMLVideoElement | null>;
  enterFullscreenRef?: React.MutableRefObject<(() => void) | null>;
  skipResumePrompt?: boolean;
  snapshotGetterRef?: React.MutableRefObject<(() => { currentTime: number; isPlaying: boolean }) | null>;
  onResumePromptChange?: (bridge: ResumePromptBridge) => void;
  resumePlayback?: ResumePlaybackMode;
  isMusic?: boolean;
  autoPlay?: boolean;
  onEnded?: () => void;
  onPrevious?: () => void;
  onNext?: () => void;
  onOpenExternal?: () => void;
  className?: string;
}

const PROGRESS_SAVE_INTERVAL_MS = 3000;

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;
const FRAME_STEP_SECONDS = 1 / 30;

export const CustomVideoPlayer: React.FC<CustomVideoPlayerProps> = ({
  src,
  filePath,
  title,
  channel,
  poster,
  mediaKey,
  isAudio = false,
  initialShowLyrics = false,
  onLyricsModeChange,
  isMinimized = false,
  externalVideoRef,
  enterFullscreenRef,
  skipResumePrompt = false,
  snapshotGetterRef,
  onResumePromptChange,
  resumePlayback = 'non-music',
  isMusic = false,
  autoPlay = true,
  onEnded,
  onPrevious,
  onNext,
  onOpenExternal,
  className = ''
}) => {
  const { t } = useLanguage();
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const pipCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pipVideoRef = useRef<HTMLVideoElement | null>(null);
  const pipStreamRef = useRef<MediaStream | null>(null);
  const audioPipCacheRef = useRef<Map<string, string>>(new Map());
  const audioPipInflightRef = useRef<Map<string, Promise<string | null>>>(new Map());
  const latestFilePathRef = useRef<string | undefined>(filePath);
  latestFilePathRef.current = filePath;
  const syncingPipRef = useRef<boolean>(false);
  const timelineRef = useRef<HTMLDivElement>(null);
  const canUseLyrics = canUseAudioLyricsMode({
    format: isAudio ? 'audio' : 'video',
    filePath
  });
  const [showAudioLyrics, setShowAudioLyrics] = useState(() =>
    resolveInitialLyricsMode({
      canUseLyrics,
      initialShowLyrics,
      isPipActive: Boolean(document.pictureInPictureElement)
    })
  );
  const hideVideoSurface = shouldHideVideoSurface({
    isAudio,
    showLyricsMode: showAudioLyrics
  });
  const prevMinimizedRef = useRef(isMinimized);
  useLayoutEffect(() => {
    if (!canUseLyrics) {
      setShowAudioLyrics(false);
    } else if (isMinimized || prevMinimizedRef.current) {
      setShowAudioLyrics(
        resolveInitialLyricsMode({
          canUseLyrics,
          initialShowLyrics,
          isPipActive: Boolean(document.pictureInPictureElement)
        })
      );
    }
    prevMinimizedRef.current = isMinimized;
  }, [canUseLyrics, isMinimized, initialShowLyrics]);
  const hideControlsTimerRef = useRef<NodeJS.Timeout | null>(null);
  const showControlsRef = useRef(true);
  const lastHideResetAtRef = useRef(0);
  const initialVolumeState = useRef(loadSavedPlayerVolume());
  const lastVolumeRef = useRef<number>(initialVolumeState.current.lastVolume);
  const lastSavedAtRef = useRef<number>(0);

  const bindVideoRef = useCallback(
    (node: HTMLVideoElement | null) => {
      videoRef.current = node;
      if (externalVideoRef) {
        externalVideoRef.current = node;
      }
    },
    [externalVideoRef]
  );

  // Estados de reproducción
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(0);
  const [bufferedEnd, setBufferedEnd] = useState<number>(0);
  const [volume, setVolume] = useState<number>(initialVolumeState.current.volume);
  const [isMuted, setIsMuted] = useState<boolean>(initialVolumeState.current.muted);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [isBuffering, setIsBuffering] = useState<boolean>(false);
  const [hasError, setHasError] = useState<boolean>(false);

  const computeInitialPrompt = () => {
    const saved = loadPlaybackPosition(mediaKey);
    if (
      saved &&
      shouldPromptResume({
        mode: resumePlayback,
        savedTime: saved.currentTime,
        duration: saved.duration,
        isMusic,
        skipPrompt: skipResumePrompt
      })
    ) {
      return saved.currentTime;
    }
    return null;
  };

  const [resumePromptTime, setResumePromptTime] = useState<number | null>(computeInitialPrompt);
  const resumePromptRef = useRef<number | null>(resumePromptTime);
  resumePromptRef.current = resumePromptTime;

  useEffect(() => {
    if (!snapshotGetterRef) return;
    snapshotGetterRef.current = () => {
      const el = videoRef.current;
      return {
        currentTime: el?.currentTime ?? 0,
        isPlaying: Boolean(el && !el.paused && !el.ended && !hasError)
      };
    };
    return () => {
      snapshotGetterRef.current = null;
    };
  }, [snapshotGetterRef, hasError]);

  // Only reset playback state when the actual media source/file changes (NOT when toggling modal <-> bar)
  useEffect(() => {
    const saved = loadPlaybackPosition(mediaKey);
    const shouldAsk =
      saved !== null &&
      shouldPromptResume({
        mode: resumePlayback,
        savedTime: saved.currentTime,
        duration: saved.duration,
        isMusic,
        skipPrompt: skipResumePrompt
      });
    const nextPrompt = shouldAsk ? saved.currentTime : null;
    resumePromptRef.current = nextPrompt;
    setResumePromptTime(nextPrompt);

    setHasError(false);
    setCurrentTime(0);
    setDuration(0);
    setBufferedEnd(0);
    setIsBuffering(false);
    setIsPlaying(false);
    lastSavedAtRef.current = 0;

    if (videoRef.current) {
      videoRef.current.volume = volume;
      videoRef.current.muted = isMuted;
    }

    const activeKey = mediaKey;
    return () => {
      const videoEl = videoRef.current;
      if (
        videoEl &&
        activeKey &&
        resumePromptRef.current === null &&
        videoEl.currentTime > 0 &&
        !videoEl.ended
      ) {
        savePlaybackPosition(activeKey, videoEl.currentTime, videoEl.duration);
      }
    };
  }, [src, mediaKey]);

  // Estados de interfaz y visualización
  const [showControls, setShowControls] = useState<boolean>(true);
  const [isDraggingTimeline, setIsDraggingTimeline] = useState<boolean>(false);
  const [hoverTimelineTime, setHoverTimelineTime] = useState<number | null>(null);
  const [hoverTimelinePos, setHoverTimelinePos] = useState<number>(0);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [isPipActive, setIsPipActive] = useState<boolean>(false);
  const [isPipSupported, setIsPipSupported] = useState<boolean>(true);
  const [settingsView, setSettingsView] = useState<SettingsMenuView>(null);
  const [availableSubs, setAvailableSubs] = useState<SidecarSubtitle[]>([]);
  const [selectedSubLang, setSelectedSubLang] = useState<string>('');
  const lastSubLangRef = useRef<string>('');
  const [subCues, setSubCues] = useState<VttCue[]>([]);
  const [subtitleStyle, setSubtitleStyle] = useState<SubtitleStyleConfig>(loadSubtitleStyle);
  const [videoResolution, setVideoResolution] = useState<string>('');

  const updateSubtitleStyle = useCallback((patch: Partial<SubtitleStyleConfig>) => {
    setSubtitleStyle((prev) => {
      const next = { ...prev, ...patch };
      saveSubtitleStyle(next);
      return next;
    });
  }, []);

  const resetSubtitleStyle = useCallback(() => {
    setSubtitleStyle(DEFAULT_SUBTITLE_STYLE);
    saveSubtitleStyle(DEFAULT_SUBTITLE_STYLE);
  }, []);

  const applySubtitleSelection = useCallback((lang: string) => {
    setSelectedSubLang(lang);
    if (lang) {
      lastSubLangRef.current = lang;
    }
    saveSubtitleState({
      enabled: Boolean(lang),
      preferredLang: lang || lastSubLangRef.current
    });
  }, []);

  useEffect(() => {
    let active = true;
    setAvailableSubs([]);
    setSelectedSubLang('');
    lastSubLangRef.current = '';
    setSettingsView(null);
    setVideoResolution('');
    if (isAudio || !filePath) return;

    PlatformService.getSidecarMedia(filePath).then((info) => {
      if (!active) return;
      const subs = info.subtitles || [];
      setAvailableSubs(subs);
      if (subs.length > 0) {
        const saved = loadSavedSubtitleState();
        const pref = saved.preferredLang.trim().toLowerCase();
        const prefPrimary = pref.split(/[-_]/)[0];
        const matched =
          (pref && subs.find((s) => s.lang.toLowerCase() === pref)) ||
          (prefPrimary && subs.find((s) => s.lang.toLowerCase().split(/[-_]/)[0] === prefPrimary)) ||
          subs[0];
        lastSubLangRef.current = matched.lang;
        if (saved.enabled) {
          setSelectedSubLang(matched.lang);
        }
      }
    });

    return () => {
      active = false;
    };
  }, [filePath, isAudio]);

  useEffect(() => {
    let cancelled = false;
    if (!selectedSubLang) {
      setSubCues([]);
      return;
    }
    lastSubLangRef.current = selectedSubLang;
    const target = availableSubs.find((s) => s.lang === selectedSubLang);
    if (!target) {
      setSubCues([]);
      return;
    }

    fetch(target.url)
      .then((res) => (res.ok ? res.text() : ''))
      .then((vttText) => {
        if (cancelled) return;
        setSubCues(vttText.trim() ? parseVttCues(vttText) : []);
      })
      .catch(() => {
        if (!cancelled) setSubCues([]);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedSubLang, availableSubs]);

  // Feedback visual central (Flash action indicator para acciones secundarias: adelantar, atrasar, volumen, pip)
  const [actionFeedback, setActionFeedback] = useState<{
    id: number;
    type: 'rewind' | 'forward' | 'volume' | 'pip';
    label?: string;
  } | null>(null);
  const feedbackTimerRef = useRef<NodeJS.Timeout | null>(null);

  const triggerFeedback = useCallback((type: 'rewind' | 'forward' | 'volume' | 'pip', label?: string) => {
    setActionFeedback({ id: Date.now(), type, label });
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = setTimeout(() => {
      setActionFeedback(null);
    }, 750);
  }, []);

  const formatTime = (seconds: number): string => formatDuration(seconds, true);

  // Comprobar soporte de Picture-in-Picture
  useEffect(() => {
    const supported = !!(
      document.pictureInPictureEnabled ||
      (HTMLVideoElement.prototype as any).requestPictureInPicture
    );
    setIsPipSupported(supported);
  }, []);

  // Control de ocultar controles tras inactividad
  const resetHideTimer = useCallback(() => {
    if (!showControlsRef.current) {
      showControlsRef.current = true;
      setShowControls(true);
    }
    const now = Date.now();
    if (hideControlsTimerRef.current && now - lastHideResetAtRef.current < 200) {
      return;
    }
    lastHideResetAtRef.current = now;
    if (hideControlsTimerRef.current) {
      clearTimeout(hideControlsTimerRef.current);
      hideControlsTimerRef.current = null;
    }
    if (isPlaying && !isDraggingTimeline && settingsView === null) {
      hideControlsTimerRef.current = setTimeout(() => {
        showControlsRef.current = false;
        setShowControls(false);
        hideControlsTimerRef.current = null;
      }, 2500);
    }
  }, [isPlaying, isDraggingTimeline, settingsView]);

  useEffect(() => {
    resetHideTimer();
    return () => {
      if (hideControlsTimerRef.current) clearTimeout(hideControlsTimerRef.current);
    };
  }, [resetHideTimer]);

  // Manejadores de Play / Pause
  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video || resumePromptRef.current !== null) return;

    if (video.paused || video.ended) {
      video.play().catch(() => {});
      setIsPlaying(true);
    } else {
      video.pause();
      setIsPlaying(false);
    }
  }, []);

  const handleResumeContinue = useCallback(() => {
    const targetTime = resumePromptRef.current;
    const video = videoRef.current;
    resumePromptRef.current = null;
    setResumePromptTime(null);
    if (video && targetTime !== null) {
      const safeTarget =
        video.duration > 0 ? Math.min(targetTime, Math.max(0, video.duration - 1)) : targetTime;
      video.currentTime = safeTarget;
      setCurrentTime(safeTarget);
      video.play().catch(() => {});
    }
  }, []);

  const handleResumeStartOver = useCallback(() => {
    const video = videoRef.current;
    resumePromptRef.current = null;
    setResumePromptTime(null);
    clearPlaybackPosition(mediaKey);
    if (video) {
      video.currentTime = 0;
      setCurrentTime(0);
      video.play().catch(() => {});
    }
  }, [mediaKey]);

  const handleResumeDismiss = useCallback(() => {
    resumePromptRef.current = null;
    setResumePromptTime(null);
  }, []);

  useEffect(() => {
    onResumePromptChange?.({
      promptTime: resumePromptTime,
      onContinue: handleResumeContinue,
      onStartOver: handleResumeStartOver,
      onDismiss: handleResumeDismiss
    });
  }, [resumePromptTime, handleResumeContinue, handleResumeStartOver, handleResumeDismiss, onResumePromptChange]);

  // Adelantar y atrasar tiempo
  const seekRelative = useCallback((seconds: number) => {
    const video = videoRef.current;
    if (!video) return;

    const newTime = Math.max(0, Math.min(video.currentTime + seconds, video.duration || 0));
    video.currentTime = newTime;
    setCurrentTime(newTime);

    if (seconds > 0) {
      triggerFeedback('forward', `+${seconds}s`);
    } else {
      triggerFeedback('rewind', `${seconds}s`);
    }
    resetHideTimer();
  }, [resetHideTimer, triggerFeedback]);

  // Manejo de volumen y mute
  const handleVolumeChange = (newVolume: number) => {
    const video = videoRef.current;
    if (!video) return;

    const clamped = Math.max(0, Math.min(newVolume, 1));
    video.volume = clamped;
    video.muted = clamped === 0;
    setVolume(clamped);
    setIsMuted(clamped === 0);
    if (clamped > 0) {
      lastVolumeRef.current = clamped;
    }
    savePlayerVolume({
      volume: clamped,
      muted: clamped === 0,
      lastVolume: lastVolumeRef.current,
    });
    triggerFeedback('volume', `${Math.round(clamped * 100)}%`);
    resetHideTimer();
  };

  const toggleMute = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;

    const currentlyMuted = video.muted || isMuted || volume === 0;
    if (currentlyMuted) {
      const restored = lastVolumeRef.current > 0 ? lastVolumeRef.current : 0.8;
      video.muted = false;
      video.volume = restored;
      setVolume(restored);
      setIsMuted(false);
      savePlayerVolume({
        volume: restored,
        muted: false,
        lastVolume: restored,
      });
      triggerFeedback('volume', `${Math.round(restored * 100)}%`);
    } else {
      if (volume > 0) {
        lastVolumeRef.current = volume;
      }
      video.muted = true;
      video.volume = 0;
      setVolume(0);
      setIsMuted(true);
      savePlayerVolume({
        volume: 0,
        muted: true,
        lastVolume: lastVolumeRef.current,
      });
      triggerFeedback('volume', t.player.muted);
    }
    resetHideTimer();
  }, [isMuted, volume, resetHideTimer, triggerFeedback, t.player.muted]);

  const teardownAudioPipElements = useCallback(() => {
    pipStreamRef.current?.getTracks().forEach((tr) => tr.stop());
    pipStreamRef.current = null;
    const pipVid = pipVideoRef.current;
    if (pipVid) {
      pipVid.pause();
      pipVid.srcObject = null;
      pipVid.remove();
      pipVideoRef.current = null;
    }
    pipCanvasRef.current = null;
  }, []);

  const ensureAudioPipElements = useCallback(() => {
    if (!pipCanvasRef.current) {
      const canvas = document.createElement('canvas');
      canvas.width = 480;
      canvas.height = 480;
      pipCanvasRef.current = canvas;
    }
    if (!pipVideoRef.current) {
      const pipVid = document.createElement('video');
      pipVid.muted = true;
      pipVid.playsInline = true;
      pipVid.className = 'w-px h-px opacity-0 pointer-events-none absolute';
      containerRef.current?.appendChild(pipVid);
      pipVideoRef.current = pipVid;
    }
    return { canvas: pipCanvasRef.current, pipVid: pipVideoRef.current };
  }, []);

  const drawAudioPipCanvas = useCallback(async (imgUrl?: string, trackTitle?: string) => {
    const canvas = pipCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#171926');
    grad.addColorStop(1, '#0b0d14');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    if (imgUrl) {
      const drawn = await new Promise<boolean>((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          const scale = Math.max(w / img.width, h / img.height);
          const dw = img.width * scale;
          const dh = img.height * scale;
          ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
          resolve(true);
        };
        img.onerror = () => resolve(false);
        img.src = imgUrl;
      });
      if (drawn) return;
    }

    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.font = 'bold 26px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText((trackTitle || 'Audio').slice(0, 32), w / 2, h / 2, w - 48);
  }, []);

  const getOrPrepareAudioPip = useCallback((path: string, dur?: number): Promise<string | null> => {
    const cached = audioPipCacheRef.current.get(path);
    if (cached) return Promise.resolve(cached);
    const inflight = audioPipInflightRef.current.get(path);
    if (inflight) return inflight;
    const promise = PlatformService.prepareAudioPipVideo(path, dur)
      .then((url) => {
        if (url) audioPipCacheRef.current.set(path, url);
        return url;
      })
      .finally(() => {
        audioPipInflightRef.current.delete(path);
      });
    audioPipInflightRef.current.set(path, promise);
    return promise;
  }, []);

  // Pre-warm finite-duration video-only PiP MP4 in background so PiP opens instantly without "LIVE"
  useEffect(() => {
    if (!isAudio || !filePath || audioPipCacheRef.current.has(filePath)) return;
    const timer = setTimeout(() => {
      const dur = videoRef.current?.duration;
      void getOrPrepareAudioPip(filePath, dur && Number.isFinite(dur) ? dur : undefined);
    }, 800);
    return () => clearTimeout(timer);
  }, [isAudio, filePath, duration, getOrPrepareAudioPip]);

  const loadPipVideoFile = useCallback(async (pipVid: HTMLVideoElement, pipUrl: string, time: number, rate: number): Promise<boolean> => {
    pipStreamRef.current?.getTracks().forEach((tr) => tr.stop());
    pipStreamRef.current = null;
    pipVid.srcObject = null;
    pipVid.src = pipUrl;
    pipVid.load();
    const loadedOk = await new Promise<boolean>((resolve) => {
      let done = false;
      const cleanup = () => {
        pipVid.removeEventListener('loadedmetadata', onOk);
        pipVid.removeEventListener('error', onErr);
      };
      const onOk = () => {
        if (done) return;
        done = true;
        cleanup();
        resolve(true);
      };
      const onErr = () => {
        if (done) return;
        done = true;
        cleanup();
        resolve(false);
      };
      pipVid.addEventListener('loadedmetadata', onOk);
      pipVid.addEventListener('error', onErr);
      setTimeout(() => {
        if (done) return;
        done = true;
        cleanup();
        resolve(false);
      }, 3000);
    });
    if (!loadedOk || pipVid.error) return false;
    syncingPipRef.current = true;
    pipVid.playbackRate = rate;
    pipVid.currentTime = Math.max(0, Math.min(time, pipVid.duration || time));
    setTimeout(() => {
      syncingPipRef.current = false;
    }, 150);
    return true;
  }, []);

  // Función Picture-in-Picture (muted finite-duration video for audio so playback never cuts and never shows LIVE)
  const togglePictureInPicture = async () => {
    const video = videoRef.current;
    if (!video) return;

    try {
      if (document.pictureInPictureElement) {
        if (document.exitPictureInPicture) {
          await document.exitPictureInPicture();
        }
        setIsPipActive(false);
        resetHideTimer();
        return;
      }

      if (isAudio) {
        if (showAudioLyrics) setShowAudioLyrics(false);
        const requestedPath = filePath;
        const { canvas, pipVid } = ensureAudioPipElements();
        if (!pipVid.requestPictureInPicture) {
          teardownAudioPipElements();
          return;
        }

        const pipUrl = requestedPath ? await getOrPrepareAudioPip(requestedPath, video.duration) : null;
        if (requestedPath !== latestFilePathRef.current) return;

        let ready = false;
        if (pipUrl) {
          ready = await loadPipVideoFile(pipVid, pipUrl, video.currentTime || 0, video.playbackRate || 1);
          if (!ready && requestedPath) {
            audioPipCacheRef.current.delete(requestedPath);
          }
        }

        if (!ready) {
          if (typeof canvas.captureStream !== 'function') {
            teardownAudioPipElements();
            return;
          }
          pipVid.removeAttribute('src');
          await drawAudioPipCanvas(poster, title);
          pipStreamRef.current?.getTracks().forEach((tr) => tr.stop());
          const stream = canvas.captureStream(1);
          pipStreamRef.current = stream;
          pipVid.srcObject = stream;
        }

        syncingPipRef.current = true;
        pipVid.muted = video.muted;
        pipVid.volume = video.volume;
        setTimeout(() => {
          syncingPipRef.current = false;
        }, 150);
        await pipVid.play();
        await pipVid.requestPictureInPicture();
        if (video.paused && !pipVid.paused) {
          pipVid.pause();
        }
        setIsPipActive(true);
        triggerFeedback('pip', t.player.pipLabel);
      } else if (video.requestPictureInPicture) {
        if (showAudioLyrics) {
          setShowAudioLyrics(false);
          onLyricsModeChange?.(false);
        }
        await video.requestPictureInPicture();
        setIsPipActive(true);
        triggerFeedback('pip', t.player.pipLabel);
      }
    } catch (err) {
      console.warn('Picture-in-Picture error:', err);
    }
    resetHideTimer();
  };

  const toggleLyricsMode = useCallback(() => {
    if (!canUseLyrics) return;
    const next = !showAudioLyrics;
    if (next && (isPipActive || document.pictureInPictureElement)) {
      document.exitPictureInPicture?.().catch(() => {});
      setIsPipActive(false);
    }
    setShowAudioLyrics(next);
    onLyricsModeChange?.(next);
  }, [canUseLyrics, showAudioLyrics, isPipActive, onLyricsModeChange]);

  // Pantalla Completa
  const toggleFullscreen = () => {
    const container = containerRef.current;
    if (!container) return;

    if (!document.fullscreenElement) {
      container.requestFullscreen?.().catch(() => {});
      setIsFullscreen(true);
    } else {
      document.exitFullscreen?.().catch(() => {});
      setIsFullscreen(false);
    }
    resetHideTimer();
  };

  useEffect(() => {
    if (!enterFullscreenRef) return;
    enterFullscreenRef.current = () => {
      const container = containerRef.current;
      if (!container) return;
      if (document.fullscreenElement !== container) {
        container.requestFullscreen?.().catch(() => {});
        setIsFullscreen(true);
      }
      resetHideTimer();
    };
    return () => {
      enterFullscreenRef.current = null;
    };
  }, [enterFullscreenRef]);

  // Cambio de velocidad
  const changeSpeed = useCallback((rate: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.playbackRate = rate;
    setPlaybackRate(rate);
    setSettingsView(null);
    resetHideTimer();
  }, [resetHideTimer]);

  const seekToPercent = useCallback((percent: number) => {
    const video = videoRef.current;
    if (!video) return;
    const total = video.duration || duration;
    if (!total || isNaN(total)) return;
    const newTime = Math.max(0, Math.min(percent * total, total));
    video.currentTime = newTime;
    setCurrentTime(newTime);
    resetHideTimer();
  }, [duration, resetHideTimer]);

  const stepFrame = useCallback((direction: -1 | 1) => {
    const video = videoRef.current;
    if (!video) return;
    if (!video.paused) {
      video.pause();
      setIsPlaying(false);
    }
    const total = video.duration || Infinity;
    const newTime = Math.max(0, Math.min(video.currentTime + direction * FRAME_STEP_SECONDS, total));
    video.currentTime = newTime;
    setCurrentTime(newTime);
    resetHideTimer();
  }, [resetHideTimer]);

  // Eventos del video element
  const handleTimeUpdate = () => {
    const video = videoRef.current;
    if (!video || isDraggingTimeline) return;

    if (resumePromptRef.current === null && mediaKey) {
      const now = Date.now();
      if (now - lastSavedAtRef.current >= PROGRESS_SAVE_INTERVAL_MS) {
        lastSavedAtRef.current = now;
        savePlaybackPosition(mediaKey, video.currentTime, video.duration);
      }
    }

    if (isMinimized) return;

    setCurrentTime(video.currentTime);

    // Actualizar búfer
    if (video.buffered && video.buffered.length > 0) {
      for (let i = 0; i < video.buffered.length; i++) {
        if (video.buffered.start(i) <= video.currentTime && video.currentTime <= video.buffered.end(i)) {
          setBufferedEnd(video.buffered.end(i));
          break;
        }
      }
    }
  };

  const handleLoadedMetadata = () => {
    const video = videoRef.current;
    if (!video) return;
    video.playbackRate = playbackRate;
    video.volume = volume;
    video.muted = isMuted;
    const total = video.duration || 0;
    setDuration(total);
    if (video.videoHeight > 0) {
      const h = video.videoHeight;
      setVideoResolution(h >= 2160 ? `${h}p (4K)` : `${h}p`);
    }

    if (resumePromptRef.current !== null) {
      if (
        !shouldPromptResume({
          mode: resumePlayback,
          savedTime: resumePromptRef.current,
          duration: total,
          isMusic,
          skipPrompt: skipResumePrompt
        })
      ) {
        resumePromptRef.current = null;
        setResumePromptTime(null);
        if (autoPlay && video.paused) {
          video.play().catch(() => {});
        }
      } else {
        video.pause();
        setIsPlaying(false);
      }
      return;
    }

    if (autoPlay && video.paused) {
      video.play().catch(() => {});
    } else if (!autoPlay && !video.paused) {
      video.pause();
      setIsPlaying(false);
    }
  };

  // Barra de progreso (Scrubber)
  const seekFromScrubber = useCallback((newTime: number) => {
    setCurrentTime(newTime);
    const video = videoRef.current;
    if (video) {
      video.currentTime = newTime;
    }
  }, []);

  const handleDragStart = useCallback(() => setIsDraggingTimeline(true), []);
  const handleDragEnd = useCallback(() => setIsDraggingTimeline(false), []);

  const { handleMouseDown: handleTimelineMouseDown } = useTimelineScrubber({
    timelineRef,
    duration,
    onSeek: seekFromScrubber,
    onDragStart: handleDragStart,
    onDragEnd: handleDragEnd,
  });

  const handleTimelineMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!timelineRef.current || !duration) return;
    const rect = timelineRef.current.getBoundingClientRect();
    const pos = (e.clientX - rect.left) / rect.width;
    const clampedPos = Math.max(0, Math.min(pos, 1));
    setHoverTimelinePos(clampedPos * 100);
    setHoverTimelineTime(clampedPos * duration);
  };

  const handleTimelineMouseLeave = () => {
    setHoverTimelineTime(null);
  };

  // Doble click para adelantar/atrasar y clic para reproducir/pausar
  const handleVideoClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('.player-controls-bar')) return;
    if (settingsView !== null) {
      setSettingsView(null);
      return;
    }
    togglePlay();
  };

  const handleVideoDoubleClick = () => {
    toggleFullscreen();
  };

  // Atajos de teclado (desactivados mientras está minimizado en la barra inferior)
  useEffect(() => {
    if (isMinimized) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      // Ignorar si el usuario está escribiendo en un input de texto (pero permitir sliders type="range")
      if (isEditableShortcutTarget(e.target as HTMLElement | null)) {
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (resumePromptRef.current !== null) {
        if (e.code === 'KeyM' || e.key.toLowerCase() === 'm') {
          e.preventDefault();
          toggleMute();
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          handleResumeContinue();
          return;
        }
        if (e.key === ' ' || e.key.toLowerCase() === 'k') {
          e.preventDefault();
        }
        return;
      }

      if (e.code === 'KeyM' || e.key.toLowerCase() === 'm') {
        e.preventDefault();
        toggleMute();
        return;
      }

      if (!e.shiftKey && /^[0-9]$/.test(e.key)) {
        e.preventDefault();
        seekToPercent(Number(e.key) / 10);
        return;
      }

      if (e.code === 'Comma' || e.key === ',' || e.key === '<') {
        e.preventDefault();
        if (e.shiftKey) {
          const prevRate = [...SPEED_OPTIONS].reverse().find((r) => r < playbackRate) ?? SPEED_OPTIONS[0];
          changeSpeed(prevRate);
        } else {
          stepFrame(-1);
        }
        return;
      }

      if (e.code === 'Period' || e.key === '.' || e.key === '>') {
        e.preventDefault();
        if (e.shiftKey) {
          const nextRate = SPEED_OPTIONS.find((r) => r > playbackRate) ?? SPEED_OPTIONS[SPEED_OPTIONS.length - 1];
          changeSpeed(nextRate);
        } else {
          stepFrame(1);
        }
        return;
      }

      switch (e.key.toLowerCase()) {
        case ' ':
        case 'k':
          e.preventDefault();
          togglePlay();
          break;
        case 'arrowleft':
          e.preventDefault();
          seekRelative(-5);
          break;
        case 'j':
          e.preventDefault();
          seekRelative(-10);
          break;
        case 'arrowright':
          e.preventDefault();
          seekRelative(5);
          break;
        case 'l':
          if (e.shiftKey) {
            if (e.ctrlKey || e.metaKey || e.altKey || !canUseLyrics) break;
            e.preventDefault();
            toggleLyricsMode();
            break;
          }
          e.preventDefault();
          seekRelative(10);
          break;
        case 'arrowup':
          e.preventDefault();
          handleVolumeChange(volume + 0.05);
          break;
        case 'arrowdown':
          e.preventDefault();
          handleVolumeChange(volume - 0.05);
          break;
        case 'p':
          if (e.shiftKey) break;
          e.preventDefault();
          if (isPipSupported) togglePictureInPicture();
          break;
        case 'f':
          e.preventDefault();
          toggleFullscreen();
          break;
        case 'c': {
          if (
            e.ctrlKey ||
            e.metaKey ||
            e.altKey ||
            isAudio ||
            showAudioLyrics ||
            availableSubs.length === 0
          ) {
            break;
          }
          e.preventDefault();
          if (selectedSubLang) {
            applySubtitleSelection('');
          } else {
            const candidate = lastSubLangRef.current && availableSubs.some((s) => s.lang === lastSubLangRef.current)
              ? lastSubLangRef.current
              : availableSubs[0]?.lang || '';
            if (candidate) {
              applySubtitleSelection(candidate);
            }
          }
          break;
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isMinimized, togglePlay, toggleMute, handleResumeContinue, seekRelative, seekToPercent, stepFrame, changeSpeed, playbackRate, volume, isMuted, isPipSupported, isAudio, canUseLyrics, showAudioLyrics, toggleLyricsMode, availableSubs, selectedSubLang]);

  // Sincronizar Picture-in-Picture events del elemento video
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const onEnterPip = () => {
      setIsPipActive(true);
      setShowAudioLyrics(false);
      onLyricsModeChange?.(false);
    };
    const onLeavePip = () => {
      setIsPipActive(false);
      if (!video.paused) {
        PlatformService.focusAppWindow();
      }
    };

    video.addEventListener('enterpictureinpicture', onEnterPip);
    video.addEventListener('leavepictureinpicture', onLeavePip);

    return () => {
      video.removeEventListener('enterpictureinpicture', onEnterPip);
      video.removeEventListener('leavepictureinpicture', onLeavePip);
    };
  }, []);

  // Sync audio PiP element with main audio element (play/pause/seek/rate)
  useEffect(() => {
    const pipVid = pipVideoRef.current;
    const mainVid = videoRef.current;
    if (!isAudio || !pipVid || !mainVid) return;

    const onPipPlay = () => {
      if (isAudio && mainVid.paused) mainVid.play().catch(() => {});
    };
    const onPipPause = () => {
      if (isAudio && !mainVid.paused && !mainVid.ended) mainVid.pause();
    };
    const onPipSeeked = () => {
      if (syncingPipRef.current || !pipVid.src || pipVid.srcObject) return;
      if (Math.abs(mainVid.currentTime - pipVid.currentTime) > 0.4) {
        syncingPipRef.current = true;
        mainVid.currentTime = pipVid.currentTime;
        setCurrentTime(pipVid.currentTime);
        setTimeout(() => {
          syncingPipRef.current = false;
        }, 150);
      }
    };
    const onPipLeave = () => {
      teardownAudioPipElements();
      setIsPipActive(false);
      if (!mainVid.paused) {
        PlatformService.focusAppWindow();
      }
    };
    const onMainPlay = () => {
      if (isAudio && document.pictureInPictureElement === pipVid) {
        if (pipVid.src && !pipVid.srcObject && Math.abs(pipVid.currentTime - mainVid.currentTime) > 0.5) {
          syncingPipRef.current = true;
          pipVid.currentTime = mainVid.currentTime;
          setTimeout(() => {
            syncingPipRef.current = false;
          }, 150);
        }
        if (pipVid.paused) pipVid.play().catch(() => {});
      }
    };
    const onMainPause = () => {
      if (isAudio && document.pictureInPictureElement === pipVid && !pipVid.paused) {
        pipVid.pause();
      }
    };
    const onMainSeeked = () => {
      if (syncingPipRef.current) return;
      if (isAudio && document.pictureInPictureElement === pipVid && pipVid.src && !pipVid.srcObject) {
        if (Math.abs(pipVid.currentTime - mainVid.currentTime) > 0.4) {
          syncingPipRef.current = true;
          pipVid.currentTime = mainVid.currentTime;
          setTimeout(() => {
            syncingPipRef.current = false;
          }, 150);
        }
      }
    };
    const onMainRateChange = () => {
      if (isAudio && document.pictureInPictureElement === pipVid) {
        pipVid.playbackRate = mainVid.playbackRate;
      }
    };
    const onPipVolumeChange = () => {
      if (syncingPipRef.current || !isAudio || document.pictureInPictureElement !== pipVid) return;
      if (mainVid.muted !== pipVid.muted || mainVid.volume !== pipVid.volume) {
        syncingPipRef.current = true;
        mainVid.muted = pipVid.muted;
        mainVid.volume = pipVid.volume;
        setTimeout(() => {
          syncingPipRef.current = false;
        }, 150);
      }
    };
    const onMainVolumeChange = () => {
      if (syncingPipRef.current || !isAudio || document.pictureInPictureElement !== pipVid) return;
      if (pipVid.muted !== mainVid.muted || pipVid.volume !== mainVid.volume) {
        syncingPipRef.current = true;
        pipVid.muted = mainVid.muted;
        pipVid.volume = mainVid.volume;
        setTimeout(() => {
          syncingPipRef.current = false;
        }, 150);
      }
    };

    pipVid.addEventListener('play', onPipPlay);
    pipVid.addEventListener('pause', onPipPause);
    pipVid.addEventListener('seeked', onPipSeeked);
    pipVid.addEventListener('volumechange', onPipVolumeChange);
    pipVid.addEventListener('leavepictureinpicture', onPipLeave);
    mainVid.addEventListener('play', onMainPlay);
    mainVid.addEventListener('pause', onMainPause);
    mainVid.addEventListener('seeked', onMainSeeked);
    mainVid.addEventListener('ratechange', onMainRateChange);
    mainVid.addEventListener('volumechange', onMainVolumeChange);

    return () => {
      pipVid.removeEventListener('play', onPipPlay);
      pipVid.removeEventListener('pause', onPipPause);
      pipVid.removeEventListener('seeked', onPipSeeked);
      pipVid.removeEventListener('volumechange', onPipVolumeChange);
      pipVid.removeEventListener('leavepictureinpicture', onPipLeave);
      mainVid.removeEventListener('play', onMainPlay);
      mainVid.removeEventListener('pause', onMainPause);
      mainVid.removeEventListener('seeked', onMainSeeked);
      mainVid.removeEventListener('ratechange', onMainRateChange);
      mainVid.removeEventListener('volumechange', onMainVolumeChange);
    };
  }, [isAudio, isPipActive, teardownAudioPipElements]);

  // Update audio PiP visual when switching tracks while PiP stays open
  useEffect(() => {
    const pipVid = pipVideoRef.current;
    const mainVid = videoRef.current;
    if (!isAudio || !isPipActive || !pipVid || document.pictureInPictureElement !== pipVid) return;

    let cancelled = false;
    if (pipVid.srcObject && pipCanvasRef.current) {
      drawAudioPipCanvas(poster, title).then(() => {
        if (cancelled) return;
        const track = pipStreamRef.current?.getVideoTracks()[0] as
          | (MediaStreamTrack & { requestFrame?: () => void })
          | undefined;
        track?.requestFrame?.();
      });
    } else if (filePath && mainVid) {
      const dur = Number.isFinite(mainVid.duration) && mainVid.duration > 0 ? mainVid.duration : undefined;
      getOrPrepareAudioPip(filePath, dur).then(async (pipUrl) => {
        if (cancelled || !pipUrl || document.pictureInPictureElement !== pipVid) return;
        const ok = await loadPipVideoFile(pipVid, pipUrl, mainVid.currentTime || 0, mainVid.playbackRate || 1);
        if (!cancelled && ok && !mainVid.paused && pipVid.paused) {
          pipVid.play().catch(() => {});
        }
      });
    }
    return () => {
      cancelled = true;
    };
  }, [isAudio, isPipActive, filePath, poster, title, duration, getOrPrepareAudioPip, loadPipVideoFile, drawAudioPipCanvas]);

  // MediaSession integration: enables Next, Previous, Seek -10s/+10s and Scrubbing in PiP & OS controls
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    try {
      ms.metadata = new MediaMetadata({
        title: title || 'Down-Play',
        artist: channel || '',
        artwork: poster ? [{ src: poster }] : [],
      });
    } catch {
      // ignore invalid artwork URL
    }

    const safeSetHandler = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        // unsupported action in this WebView
      }
    };

    safeSetHandler('play', () => {
      const vid = videoRef.current;
      if (vid && vid.paused) vid.play().catch(() => {});
    });
    safeSetHandler('pause', () => {
      const vid = videoRef.current;
      if (vid && !vid.paused) vid.pause();
    });
    safeSetHandler('previoustrack', onPrevious ? () => onPrevious() : null);
    safeSetHandler('nexttrack', onNext ? () => onNext() : null);
    safeSetHandler('seekbackward', (details) => {
      seekRelative(-(details.seekOffset ?? 10));
    });
    safeSetHandler('seekforward', (details) => {
      seekRelative(details.seekOffset ?? 10);
    });
    safeSetHandler('seekto', (details) => {
      const vid = videoRef.current;
      if (!vid || details.seekTime == null || !Number.isFinite(details.seekTime)) return;
      const target = Math.max(0, Math.min(details.seekTime, vid.duration || details.seekTime));
      vid.currentTime = target;
      setCurrentTime(target);
    });

    return () => {
      safeSetHandler('previoustrack', null);
      safeSetHandler('nexttrack', null);
      safeSetHandler('seekbackward', null);
      safeSetHandler('seekforward', null);
      safeSetHandler('seekto', null);
    };
  }, [title, channel, poster, onPrevious, onNext, seekRelative]);

  useEffect(() => {
    if (!('mediaSession' in navigator) || typeof navigator.mediaSession.setPositionState !== 'function') return;
    if (!Number.isFinite(duration) || duration <= 0) return;
    try {
      navigator.mediaSession.setPositionState({
        duration,
        playbackRate: playbackRate || 1,
        position: Math.max(0, Math.min(currentTime, duration)),
      });
    } catch {
      // ignore out-of-range position updates
    }
  }, [duration, currentTime, playbackRate]);

  useEffect(() => {
    return () => {
      teardownAudioPipElements();
    };
  }, [teardownAudioPipElements]);

  // Porcentaje de progreso jugado y búfer
  const progressPercent = duration > 0 ? (currentTime / duration) * 100 : 0;
  const bufferedPercent = duration > 0 ? (bufferedEnd / duration) * 100 : 0;

  return (
    <div
      ref={containerRef}
      onMouseMove={resetHideTimer}
      onMouseEnter={resetHideTimer}
      onMouseLeave={() => {
        if (isPlaying && !isDraggingTimeline && settingsView === null) {
          if (hideControlsTimerRef.current) {
            clearTimeout(hideControlsTimerRef.current);
            hideControlsTimerRef.current = null;
          }
          lastHideResetAtRef.current = 0;
          showControlsRef.current = false;
          setShowControls(false);
        }
      }}
      className={`dark-surface relative w-full h-full bg-black flex items-center justify-center select-none overflow-hidden group ${
        !showControls && isPlaying ? 'cursor-none' : 'cursor-default'
      } ${className}`}
    >
      {/* Elemento Video / Audio */}
      <video
        ref={bindVideoRef}
        src={src}
        poster={isAudio ? undefined : poster}
        autoPlay={autoPlay && resumePromptTime === null}
        playsInline
        preload="metadata"
        onPlay={() => setIsPlaying(true)}
        onPause={() => {
          setIsPlaying(false);
          const video = videoRef.current;
          if (video && resumePromptRef.current === null && mediaKey && !video.ended) {
            savePlaybackPosition(mediaKey, video.currentTime, video.duration);
          }
        }}
        onVolumeChange={() => {
          const video = videoRef.current;
          if (!video) return;
          const mutedNow = video.muted || video.volume === 0;
          setIsMuted(mutedNow);
          setVolume(mutedNow ? 0 : video.volume);
          if (video.volume > 0) {
            lastVolumeRef.current = video.volume;
          }
        }}
        onWaiting={() => setIsBuffering(true)}
        onPlaying={() => setIsBuffering(false)}
        onTimeUpdate={handleTimeUpdate}
        onLoadedMetadata={handleLoadedMetadata}
        onEnded={() => {
          setIsPlaying(false);
          clearPlaybackPosition(mediaKey);
          if (onEnded) onEnded();
        }}
        onError={() => {
          setIsBuffering(false);
          setIsPlaying(false);
          setHasError(true);
        }}
        className={hideVideoSurface ? 'w-px h-px opacity-0 pointer-events-none absolute' : 'w-full h-full object-contain pointer-events-none'}
      >
      </video>

      {/* Custom YouTube-style Subtitle Overlay */}
      {shouldRenderVideoSubtitles({
        isAudio,
        showLyricsMode: showAudioLyrics,
        selectedSubLang,
        cuesCount: subCues.length
      }) && (
        <SubtitleOverlay
          cues={subCues}
          currentTime={currentTime}
          subtitleStyle={subtitleStyle}
          isFullscreen={isFullscreen}
          controlsVisible={showControls || !isPlaying}
          containerRef={containerRef}
          onUpdateStyle={updateSubtitleStyle}
        />
      )}

      {/* Vista de miniatura cuando el archivo maximizado es audio */}
      {isAudio && !hasError && !showAudioLyrics && (
        <div className="w-full h-full flex items-center justify-center bg-[#0b0d14] pointer-events-none select-none overflow-hidden">
          {poster ? (
            <img
              src={poster}
              alt={title || ''}
              className="w-full h-full object-contain"
            />
          ) : (
            <div className="w-24 h-24 rounded-3xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center shadow-2xl">
              <Music className="w-11 h-11 text-sky-400" />
            </div>
          )}
        </div>
      )}

      {/* Capa de interacción directa con el video (click y doble click) */}
      {!hasError && (
        <div
          onClick={handleVideoClick}
          onDoubleClick={handleVideoDoubleClick}
          className="absolute inset-0 z-10"
        />
      )}

      {/* Capa de letra sincronizada (audio o modo audio/letras en video) */}
      {canUseLyrics && !hasError && showAudioLyrics && (
        <Suspense fallback={null}>
          <LyricsStage
            embedded
            track={{
              filePath,
              title: title || '',
              format: isAudio ? 'audio' : 'video',
              thumbnail: poster,
              channel
            }}
            videoRef={videoRef}
            onToggleFullscreen={toggleFullscreen}
          />
        </Suspense>
      )}

      {/* Prompt para continuar reproducción donde se dejó */}
      {resumePromptTime !== null && !hasError && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute inset-0 z-40 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
        >
          <div className="relative px-5 py-4 rounded-2xl bg-[#101726]/95 border border-white/15 shadow-2xl text-center space-y-3 max-w-xs w-full animate-fade-in">
            <button
              type="button"
              onClick={handleResumeDismiss}
              title={t.common.close}
              aria-label={t.common.close}
              className="absolute top-2.5 right-2.5 w-7 h-7 rounded-lg bg-white/[0.06] hover:bg-white/[0.15] text-slate-400 hover:text-white flex items-center justify-center transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
            <div className="w-10 h-10 mx-auto rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-400">
              <RotateCcw className="w-5 h-5" />
            </div>
            <p className="text-sm font-semibold text-white">
              {t.player.resumePromptQuestion(formatResumeTime(resumePromptTime))}
            </p>
            <div className="flex items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={handleResumeContinue}
                className="flex-1 px-4 py-2 rounded-xl bg-rose-500 hover:bg-rose-600 text-white text-xs font-semibold transition-colors shadow-lg shadow-rose-500/25"
              >
                {t.player.resumeContinue}
              </button>
              <button
                type="button"
                onClick={handleResumeStartOver}
                className="flex-1 px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-white text-xs font-medium transition-colors"
              >
                {t.player.resumeStartOver}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mensaje de Error y Fallback al Reproductor Externo */}
      {hasError && (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center p-6 bg-[#0a0e19]/95 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-rose-500/10 border border-rose-500/20 flex items-center justify-center text-rose-400">
            <AlertCircle className="w-6 h-6" />
          </div>
          <div className="max-w-md">
            <h4 className="text-sm font-bold text-white">{t.player.unsupportedTitle}</h4>
            <p className="text-xs text-slate-400 mt-1 leading-relaxed">
              {t.player.unsupportedDesc}
            </p>
          </div>
          {onOpenExternal && (
            <button
              onClick={onOpenExternal}
              className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-semibold text-xs flex items-center gap-2 shadow-lg transition cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>{t.player.openWithSystemPlayer}</span>
            </button>
          )}
        </div>
      )}

      {/* Spinner de Buffering */}
      {isBuffering && (
        <div className="absolute inset-0 z-20 flex items-center justify-center pointer-events-none">
          <div className="w-16 h-16 rounded-full bg-black/60 backdrop-blur-md border border-white/10 flex items-center justify-center shadow-2xl">
            <Loader2 className="w-8 h-8 text-rose-500 animate-spin" />
          </div>
        </div>
      )}

      {/* Indicador de Acción Flotante Central (Feedback visual solo para acciones secundarias: adelantar, atrasar, volumen, pip) */}
      {actionFeedback && (
        <div
          key={actionFeedback.id}
          className="absolute inset-0 z-20 flex items-center justify-center pointer-events-none animate-action-feedback"
        >
          <div className="px-5 py-4 rounded-2xl bg-black/75 backdrop-blur-md border border-white/15 flex items-center gap-3 text-white shadow-2xl transition-all">
            {actionFeedback.type === 'forward' && (
              <>
                <RotateCw className="w-7 h-7 text-rose-400" />
                <span className="font-bold text-sm tracking-wide font-mono">{actionFeedback.label}</span>
              </>
            )}
            {actionFeedback.type === 'rewind' && (
              <>
                <RotateCcw className="w-7 h-7 text-rose-400" />
                <span className="font-bold text-sm tracking-wide font-mono">{actionFeedback.label}</span>
              </>
            )}
            {actionFeedback.type === 'volume' && (
              <>
                {volume === 0 || isMuted ? (
                  <VolumeX className="w-7 h-7 text-rose-400" />
                ) : (
                  <Volume2 className="w-7 h-7 text-rose-400" />
                )}
                <span className="font-bold text-sm tracking-wide font-mono">{actionFeedback.label}</span>
              </>
            )}
            {actionFeedback.type === 'pip' && (
              <>
                <PictureInPicture2 className="w-7 h-7 text-rose-400" />
                <span className="font-bold text-sm tracking-wide">{actionFeedback.label}</span>
              </>
            )}
          </div>
        </div>
      )}

      {/* Contenedor Superior: Título & Estado PiP */}
      <div
        className={`player-controls-bar absolute top-0 inset-x-0 z-30 p-4 bg-gradient-to-b from-black/80 via-black/40 to-transparent flex items-center justify-between pointer-events-none transition-opacity duration-300 ${
          showControls || !isPlaying ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <div className="min-w-0 pr-4">
          {title && (
            <TitleTooltip
              as="p"
              text={title}
              className="text-sm font-semibold text-white/90 truncate drop-shadow-md"
            />
          )}
        </div>
        {isPipActive && (
          <div className="px-2.5 py-1 rounded-full bg-rose-500/20 border border-rose-500/40 text-rose-400 text-xs font-semibold flex items-center gap-1.5 shadow-lg backdrop-blur-md animate-pulse">
            <PictureInPicture2 className="w-3.5 h-3.5" />
            <span>{t.player.pipActiveBadge}</span>
          </div>
        )}
      </div>

      {/* Barra de Controles Inferior Completa */}
      <div
        className={`player-controls-bar absolute bottom-0 inset-x-0 z-30 p-3 sm:p-4 bg-gradient-to-t from-black/95 via-black/80 to-transparent flex flex-col gap-2.5 pointer-events-auto transition-opacity duration-300 ${
          showControls || !isPlaying ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Barra de Progreso Interactiva (Timeline Scrubber) */}
        <div
          ref={timelineRef}
          onMouseDown={handleTimelineMouseDown}
          onMouseMove={handleTimelineMouseMove}
          onMouseLeave={handleTimelineMouseLeave}
          className="relative group/timeline h-3 flex items-center cursor-pointer w-full py-2"
        >
          {/* Tooltip de tiempo al pasar el mouse por la barra */}
          {hoverTimelineTime !== null && (
            <div
              className="absolute -top-7 transform -translate-x-1/2 px-2 py-0.5 rounded bg-black/90 backdrop-blur-md text-[11px] font-mono text-white border border-white/10 pointer-events-none shadow-lg z-40"
              style={{ left: `${hoverTimelinePos}%` }}
            >
              {formatTime(hoverTimelineTime)}
            </div>
          )}

          {/* Línea base de la barra */}
          <div className="relative w-full h-1.5 group-hover/timeline:h-2 bg-white/20 rounded-full overflow-hidden transition-all duration-150">
            {/* Progreso del Búfer cargado */}
            <div
              className="absolute top-0 bottom-0 left-0 bg-white/30 rounded-full transition-all"
              style={{ width: `${bufferedPercent}%` }}
            />
            {/* Progreso reproducido con gradiente vibrante */}
            <div
              className="absolute top-0 bottom-0 left-0 bg-gradient-to-r from-rose-500 to-red-500 rounded-full shadow-[0_0_10px_rgba(244,63,94,0.6)]"
              style={{ width: `${progressPercent}%` }}
            />
          </div>

          {/* Marcador deslizador (Scrubber Thumb) */}
          <div
            className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-white shadow-md border border-rose-500 transform scale-0 group-hover/timeline:scale-100 transition-transform pointer-events-none"
            style={{ left: `${progressPercent}%` }}
          />
        </div>

        {/* Fila de Botones y Controles Principales */}
        <div className="flex items-center justify-between gap-2 text-white">
          {/* Grupo Izquierdo: Play/Pause, Anterior/Siguiente, Volumen, Tiempo */}
          <div className="flex items-center gap-1.5 sm:gap-2.5">
            {/* Botón Play / Pause */}
            <button
              type="button"
              onClick={togglePlay}
              className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 active:scale-95 text-white flex items-center justify-center transition-all shadow-sm border border-white/5"
              title={isPlaying ? t.player.pauseTitle : t.player.playTitle}
            >
              {isPlaying ? (
                <Pause className="w-4 h-4 fill-current" />
              ) : (
                <Play className="w-4 h-4 fill-current ml-0.5" />
              )}
            </button>

            {(onPrevious || onNext) && (
              <div className="flex items-center rounded-full bg-white/10 border border-white/5 overflow-hidden">
                {onPrevious && (
                  <button
                    type="button"
                    onClick={onPrevious}
                    className="w-8 h-9 hover:bg-white/15 active:scale-95 text-slate-200 hover:text-white flex items-center justify-center transition-all"
                    title={t.player.previousTitle}
                    aria-label={t.player.previousTitle}
                  >
                    <SkipBack className="w-4 h-4 fill-current" />
                  </button>
                )}
                {onNext && (
                  <button
                    type="button"
                    onClick={onNext}
                    className="w-8 h-9 hover:bg-white/15 active:scale-95 text-slate-200 hover:text-white flex items-center justify-center transition-all"
                    title={t.player.nextTitle}
                    aria-label={t.player.nextTitle}
                  >
                    <SkipForward className="w-4 h-4 fill-current" />
                  </button>
                )}
              </div>
            )}

            {/* Control y Barra de Volumen */}
            <div className="flex items-center gap-1.5 ml-0.5 sm:ml-1 group/volume relative">
              <button
                type="button"
                onClick={toggleMute}
                className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 text-slate-200 hover:text-white flex items-center justify-center transition-colors border border-white/5"
                title={isMuted ? t.player.unmuteTitle : t.player.muteTitle}
              >
                {isMuted || volume === 0 ? (
                  <VolumeX className="w-4 h-4 text-rose-400" />
                ) : volume < 0.5 ? (
                  <Volume1 className="w-4 h-4" />
                ) : (
                  <Volume2 className="w-4 h-4" />
                )}
              </button>

              {/* Slider de Volumen continuo */}
              <div className="w-16 sm:w-24 flex items-center">
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.02"
                  value={isMuted ? 0 : volume}
                  onChange={(e) => handleVolumeChange(parseFloat(e.target.value))}
                  className="w-full h-1.5 bg-white/25 hover:bg-white/35 rounded-lg appearance-none cursor-pointer accent-rose-500 transition-all"
                  title={t.player.volumeTitle(Math.round((isMuted ? 0 : volume) * 100))}
                />
              </div>
            </div>

            {/* Tiempo Transcurrido / Total */}
            <div className="flex items-center text-xs font-mono text-slate-300 px-2.5 h-9 rounded-full bg-white/10 border border-white/5 select-none">
              <span className="text-white font-semibold">{formatTime(currentTime)}</span>
              <span className="mx-1 text-slate-400">/</span>
              <span className="text-slate-300">{formatTime(duration)}</span>
            </div>
          </div>

          {/* Grupo Derecho: Subtítulos CC, Selector de Velocidad, Picture-in-Picture, Pantalla Completa */}
          <div className="flex items-center gap-1.5 sm:gap-2">
            {/* Letra sincronizada (audio) */}
            {isAudio && filePath && (
              <button
                type="button"
                onClick={toggleLyricsMode}
                className={`px-2.5 h-8 rounded-lg text-xs font-semibold flex items-center gap-1 transition-all border ${
                  showAudioLyrics
                    ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                    : 'bg-white/5 hover:bg-white/15 text-slate-300 hover:text-white border-white/5'
                }`}
                title={t.player.lyricsTitle}
                aria-label={t.player.lyricsTitle}
              >
                <Mic2 className="w-3.5 h-3.5" />
              </button>
            )}
            {/* Cambio instantáneo Video ↔ Audio/Letras */}
            {!isAudio && filePath && (
              <button
                type="button"
                onClick={toggleLyricsMode}
                className={`px-2.5 h-8 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all border ${
                  showAudioLyrics
                    ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                    : 'bg-white/5 hover:bg-white/15 text-slate-300 hover:text-white border-white/5'
                }`}
                title={showAudioLyrics ? t.player.switchToVideoTitle : t.player.switchToAudioTitle}
                aria-label={showAudioLyrics ? t.player.switchToVideoTitle : t.player.switchToAudioTitle}
              >
                {showAudioLyrics ? (
                  <>
                    <Film className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{t.player.switchToVideoLabel}</span>
                  </>
                ) : (
                  <>
                    <Mic2 className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{t.player.switchToAudioLabel}</span>
                  </>
                )}
              </button>
            )}
            {/* Botón rápido Subtítulos (CC) */}
            {!isAudio && !showAudioLyrics && availableSubs.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  if (selectedSubLang) {
                    applySubtitleSelection('');
                  } else {
                    applySubtitleSelection(lastSubLangRef.current || availableSubs[0].lang);
                  }
                }}
                className={`px-2.5 h-8 rounded-lg text-xs font-mono font-semibold flex items-center gap-1 transition-all border ${
                  selectedSubLang
                    ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                    : 'bg-white/5 hover:bg-white/15 text-slate-300 hover:text-white border-white/5'
                }`}
                title={t.player.ccTitle}
              >
                <Subtitles className="w-3.5 h-3.5" />
                <span>CC</span>
              </button>
            )}

            {/* Menú de Configuración (Subtítulos, Velocidad, Calidad) */}
            <PlayerSettingsMenu
              settingsView={settingsView}
              setSettingsView={setSettingsView}
              isAudio={isAudio}
              availableSubs={availableSubs}
              selectedSubLang={selectedSubLang}
              onSelectSubtitle={applySubtitleSelection}
              playbackRate={playbackRate}
              speedOptions={SPEED_OPTIONS}
              onChangeSpeed={changeSpeed}
              videoResolution={videoResolution}
              subtitleStyle={subtitleStyle}
              onUpdateSubtitleStyle={updateSubtitleStyle}
              onResetSubtitleStyle={resetSubtitleStyle}
            />

            {/* Botón Picture-in-Picture */}
            {isPipSupported && (
              <button
                type="button"
                onClick={togglePictureInPicture}
                className={`w-9 h-9 rounded-xl flex items-center justify-center transition-all border ${
                  isPipActive
                    ? 'bg-rose-600 text-white border-rose-400 shadow-md shadow-rose-600/30'
                    : 'bg-white/10 hover:bg-white/20 active:scale-95 text-slate-200 hover:text-white border-white/5'
                }`}
                title={t.player.pipTitle}
              >
                <PictureInPicture2 className="w-4 h-4" />
              </button>
            )}

            {/* Botón Pantalla Completa */}
            <button
              type="button"
              onClick={toggleFullscreen}
              className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 active:scale-95 text-slate-200 hover:text-white flex items-center justify-center transition-all border border-white/5"
              title={isFullscreen ? t.player.exitFullscreenTitle : t.player.fullscreenTitle}
            >
              {isFullscreen ? (
                <Minimize className="w-4 h-4" />
              ) : (
                <Maximize className="w-4 h-4" />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default CustomVideoPlayer;
