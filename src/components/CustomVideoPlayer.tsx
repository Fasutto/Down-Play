import React, { useState, useRef, useEffect, useCallback } from 'react';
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
  Gauge,
  AlertCircle,
  ExternalLink,
  SkipBack,
  SkipForward,
  Music,
  X,
  Subtitles,
  Mic2,
  Settings,
  ChevronRight,
  ChevronLeft,
  Check
} from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext';
import {
  VttCue,
  SubtitleStyleConfig,
  DEFAULT_SUBTITLE_STYLE,
  SUB_COLOR_HEX,
  SUB_COLOR_OPTIONS,
  SUB_FONT_FAMILY_OPTIONS,
  SUB_FONT_SIZE_OPTIONS,
  SUB_OPACITY_OPTIONS,
  SUB_FONT_OPACITY_OPTIONS,
  SUB_EDGE_OPTIONS,
  parseVttCues,
  loadSubtitleStyle,
  saveSubtitleStyle,
  hexToRgba,
  getFontFamilyCss,
  getEdgeTextShadow,
  formatSubtitleLangLabel,
  loadSavedSubtitleState,
  saveSubtitleState
} from '../utils/subtitleStyle';
import { ResumePlaybackMode } from '../types';
import { PlatformService, SidecarSubtitle } from '../services/platform';
import { loadSavedPlayerVolume, savePlayerVolume } from '../utils/playerVolume';
import {
  loadPlaybackPosition,
  savePlaybackPosition,
  clearPlaybackPosition,
  shouldPromptResume,
  formatResumeTime
} from '../utils/playbackProgress';
import { TitleTooltip } from './TitleTooltip';
import { LyricsStage } from './LyricsStage';
import { useSyncedLyrics } from '../hooks/useSyncedLyrics';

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
  isMinimized?: boolean;
  externalVideoRef?: React.MutableRefObject<HTMLVideoElement | null>;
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

function isTextEntryElement(el: HTMLElement | null): boolean {
  if (!el) return false;
  if (el.isContentEditable || el.tagName === 'TEXTAREA') return true;
  if (el.tagName === 'INPUT') {
    const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
    return !['range', 'button', 'checkbox', 'radio'].includes(type);
  }
  return false;
}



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
  isMinimized = false,
  externalVideoRef,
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
  const pendingSwapRef = useRef<{ time: number; play: boolean } | null>(null);
  const timelineRef = useRef<HTMLDivElement>(null);
  const [audioPipSrc, setAudioPipSrc] = useState<string | null>(null);
  const [showAudioLyrics, setShowAudioLyrics] = useState(initialShowLyrics);
  const prevMinimizedRef = useRef(isMinimized);
  const audioLyrics = useSyncedLyrics({
    task: filePath ? { filePath, title: title || '', format: isAudio ? 'audio' : 'video', channel } : null,
    videoRef,
    enabled: isAudio && !isMinimized && showAudioLyrics && Boolean(filePath)
  });
  useEffect(() => {
    if (!isAudio) {
      setShowAudioLyrics(false);
    } else if (prevMinimizedRef.current && !isMinimized && initialShowLyrics && !document.pictureInPictureElement) {
      setShowAudioLyrics(true);
    }
    prevMinimizedRef.current = isMinimized;
  }, [isAudio, isMinimized, initialShowLyrics]);
  const hideControlsTimerRef = useRef<NodeJS.Timeout | null>(null);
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
type SettingsMenuView =
  | null
  | 'main'
  | 'subtitles'
  | 'speed'
  | 'sub-options'
  | 'sub-opt:fontFamily'
  | 'sub-opt:fontColor'
  | 'sub-opt:fontSize'
  | 'sub-opt:bgColor'
  | 'sub-opt:bgOpacity'
  | 'sub-opt:windowColor'
  | 'sub-opt:windowOpacity'
  | 'sub-opt:edgeStyle'
  | 'sub-opt:fontOpacity';

  const [settingsView, setSettingsView] = useState<SettingsMenuView>(null);
  const [availableSubs, setAvailableSubs] = useState<SidecarSubtitle[]>([]);
  const [selectedSubLang, setSelectedSubLang] = useState<string>('');
  const lastSubLangRef = useRef<string>('');
  const [subCues, setSubCues] = useState<VttCue[]>([]);
  const [subtitleStyle, setSubtitleStyle] = useState<SubtitleStyleConfig>(loadSubtitleStyle);
  const [dragSubPos, setDragSubPos] = useState<{ x: number; y: number } | null>(null);
  const subBoxRef = useRef<HTMLDivElement | null>(null);
  const [videoResolution, setVideoResolution] = useState<string>('');

  const updateSubtitleStyle = useCallback((patch: Partial<SubtitleStyleConfig>) => {
    setSubtitleStyle((prev) => {
      const next = { ...prev, ...patch };
      saveSubtitleStyle(next);
      return next;
    });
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

  const handleSubtitlePointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.preventDefault();
    const containerRect = containerRef.current?.getBoundingClientRect();
    const boxRect = subBoxRef.current?.getBoundingClientRect();
    if (!containerRect || !boxRect || containerRect.width <= 0 || containerRect.height <= 0) return;

    const offsetX = e.clientX - (boxRect.left + boxRect.width / 2);
    const offsetY = e.clientY - (boxRect.top + boxRect.height / 2);
    const halfW = Math.min(48, ((boxRect.width / 2) / containerRect.width) * 100 + 1.5);
    const halfH = Math.min(48, ((boxRect.height / 2) / containerRect.height) * 100 + 1.5);
    let latestPos: { x: number; y: number } | null = null;

    const onMove = (ev: PointerEvent) => {
      const rawX = ((ev.clientX - offsetX - containerRect.left) / containerRect.width) * 100;
      const rawY = ((ev.clientY - offsetY - containerRect.top) / containerRect.height) * 100;
      const x = Math.max(halfW, Math.min(100 - halfW, rawX));
      const y = Math.max(halfH, Math.min(100 - halfH, rawY));
      latestPos = { x, y };
      setDragSubPos({ x, y });
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      setDragSubPos(null);
      if (latestPos) {
        updateSubtitleStyle({
          posX: Math.round(latestPos.x * 10) / 10,
          posY: Math.round(latestPos.y * 10) / 10
        });
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }, [updateSubtitleStyle]);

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

  // Formateador de segundos a mm:ss o hh:mm:ss
  const formatTime = (seconds: number): string => {
    if (isNaN(seconds) || seconds < 0) return '00:00';
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = Math.floor(seconds % 60);

    if (hrs > 0) {
      return `${hrs}:${mins < 10 ? '0' : ''}${mins}:${secs < 10 ? '0' : ''}${secs}`;
    }
    return `${mins < 10 ? '0' : ''}${mins}:${secs < 10 ? '0' : ''}${secs}`;
  };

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
    setShowControls(true);
    if (hideControlsTimerRef.current) {
      clearTimeout(hideControlsTimerRef.current);
    }
    if (isPlaying && !isDraggingTimeline && settingsView === null) {
      hideControlsTimerRef.current = setTimeout(() => {
        setShowControls(false);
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

  const effectiveSrc = isAudio && audioPipSrc ? audioPipSrc : src;

  const audioPipInflightRef = useRef<Map<string, Promise<string | null>>>(new Map());

  const getOrPrepareAudioPip = useCallback((path: string): Promise<string | null> => {
    const cached = audioPipCacheRef.current.get(path);
    if (cached) return Promise.resolve(cached);
    const inflight = audioPipInflightRef.current.get(path);
    if (inflight) return inflight;
    const promise = PlatformService.prepareAudioPipVideo(path)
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

  useEffect(() => {
    if (!isAudio || !filePath) {
      setAudioPipSrc(null);
      return;
    }
    const cached = audioPipCacheRef.current.get(filePath);
    if (cached && (isPipActive || document.pictureInPictureElement === videoRef.current)) {
      setAudioPipSrc(cached);
      return;
    }
    setAudioPipSrc(null);
    let cancelled = false;
    getOrPrepareAudioPip(filePath).then((url) => {
      if (cancelled || !url) return;
      const vid = videoRef.current;
      if (vid && (document.pictureInPictureElement === vid || isPipActive)) {
        pendingSwapRef.current = { time: vid.currentTime || 0, play: !vid.paused };
        setAudioPipSrc(url);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isAudio, filePath, src, getOrPrepareAudioPip]);

  // Función Picture-in-Picture (single-<video> native PiP with cached MP4 cover for audio)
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
        const pipUrl = filePath ? await getOrPrepareAudioPip(filePath) : null;

        if (pipUrl && filePath) {
          audioPipCacheRef.current.set(filePath, pipUrl);
          let loadedOk = true;
          if (audioPipSrc !== pipUrl) {
            pendingSwapRef.current = { time: video.currentTime || 0, play: !video.paused };
            setAudioPipSrc(pipUrl);
            loadedOk = await new Promise<boolean>((resolve) => {
              let done = false;
              const cleanup = () => {
                video.removeEventListener('loadedmetadata', onOk);
                video.removeEventListener('error', onErr);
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
              video.addEventListener('loadedmetadata', onOk);
              video.addEventListener('error', onErr);
              setTimeout(() => {
                if (done) return;
                done = true;
                cleanup();
                resolve(false);
              }, 3000);
              video.src = pipUrl;
              video.load();
            });
          }
          if (loadedOk && !video.error && video.requestPictureInPicture) {
            await video.requestPictureInPicture();
            setIsPipActive(true);
            triggerFeedback('pip', t.player.pipLabel);
            resetHideTimer();
            return;
          }
          audioPipCacheRef.current.delete(filePath);
          setAudioPipSrc(null);
          setHasError(false);
          video.src = src;
          video.load();
        }
        {
          const canvas = pipCanvasRef.current;
          const pipVid = pipVideoRef.current;
          if (!canvas || !pipVid || typeof canvas.captureStream !== 'function') return;
          await drawAudioPipCanvas(poster, title);
          pipStreamRef.current?.getTracks().forEach((tr) => tr.stop());
          const stream = canvas.captureStream(1);
          pipStreamRef.current = stream;
          pipVid.srcObject = stream;
          await pipVid.play();
          if (pipVid.requestPictureInPicture) {
            await pipVid.requestPictureInPicture();
            setIsPipActive(true);
            triggerFeedback('pip', t.player.pipLabel);
          }
        }
      } else if (video.requestPictureInPicture) {
        await video.requestPictureInPicture();
        setIsPipActive(true);
        triggerFeedback('pip', t.player.pipLabel);
      }
    } catch (err) {
      console.warn('Picture-in-Picture error:', err);
    }
    resetHideTimer();
  };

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
    setCurrentTime(video.currentTime);

    if (resumePromptRef.current === null && mediaKey) {
      const now = Date.now();
      if (now - lastSavedAtRef.current >= PROGRESS_SAVE_INTERVAL_MS) {
        lastSavedAtRef.current = now;
        savePlaybackPosition(mediaKey, video.currentTime, video.duration);
      }
    }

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

    if (pendingSwapRef.current) {
      const pending = pendingSwapRef.current;
      pendingSwapRef.current = null;
      video.currentTime = pending.time;
      setCurrentTime(pending.time);
      if (pending.play && video.paused) {
        video.play().catch(() => {});
      }
      return;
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
  const calculateTimelinePosition = (e: React.MouseEvent<HTMLDivElement> | MouseEvent): number => {
    if (!timelineRef.current || !duration) return 0;
    const rect = timelineRef.current.getBoundingClientRect();
    const pos = (e.clientX - rect.left) / rect.width;
    return Math.max(0, Math.min(pos, 1));
  };

  const handleTimelineMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    setIsDraggingTimeline(true);
    const video = videoRef.current;
    const pos = calculateTimelinePosition(e);
    const newTime = pos * duration;
    setCurrentTime(newTime);
    if (video) {
      video.currentTime = newTime;
    }

    const onMouseMove = (moveEvent: MouseEvent) => {
      const movePos = calculateTimelinePosition(moveEvent);
      const dragTime = movePos * duration;
      setCurrentTime(dragTime);
      if (video) {
        video.currentTime = dragTime;
      }
    };

    const onMouseUp = () => {
      setIsDraggingTimeline(false);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  };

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
      if (isTextEntryElement(e.target as HTMLElement | null)) {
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
          if (e.ctrlKey || e.metaKey || e.altKey || isAudio || availableSubs.length === 0) break;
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
  }, [isMinimized, togglePlay, toggleMute, handleResumeContinue, seekRelative, seekToPercent, stepFrame, changeSpeed, playbackRate, volume, isMuted, isPipSupported, isAudio, availableSubs, selectedSubLang]);

  // Sincronizar Picture-in-Picture events del elemento video
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const onEnterPip = () => {
      setIsPipActive(true);
      setShowAudioLyrics(false);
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

  // Sync audio canvas PiP with main audio element
  useEffect(() => {
    const pipVid = pipVideoRef.current;
    const mainVid = videoRef.current;
    if (!pipVid || !mainVid) return;

    const onPipPlay = () => {
      if (isAudio && mainVid.paused) mainVid.play().catch(() => {});
    };
    const onPipPause = () => {
      if (isAudio && !mainVid.paused && !mainVid.ended) mainVid.pause();
    };
    const onPipLeave = () => {
      pipStreamRef.current?.getTracks().forEach((tr) => tr.stop());
      pipStreamRef.current = null;
      pipVid.srcObject = null;
      setIsPipActive(false);
    };
    const onMainPlay = () => {
      if (isAudio && document.pictureInPictureElement === pipVid && pipVid.paused) {
        pipVid.play().catch(() => {});
      }
    };
    const onMainPause = () => {
      if (isAudio && document.pictureInPictureElement === pipVid && !pipVid.paused) {
        pipVid.pause();
      }
    };

    pipVid.addEventListener('play', onPipPlay);
    pipVid.addEventListener('pause', onPipPause);
    pipVid.addEventListener('leavepictureinpicture', onPipLeave);
    mainVid.addEventListener('play', onMainPlay);
    mainVid.addEventListener('pause', onMainPause);

    return () => {
      pipVid.removeEventListener('play', onPipPlay);
      pipVid.removeEventListener('pause', onPipPause);
      pipVid.removeEventListener('leavepictureinpicture', onPipLeave);
      mainVid.removeEventListener('play', onMainPlay);
      mainVid.removeEventListener('pause', onMainPause);
    };
  }, [isAudio]);

  useEffect(() => {
    if (isAudio && isPipActive) {
      drawAudioPipCanvas(poster, title);
    }
  }, [isAudio, isPipActive, poster, title, drawAudioPipCanvas]);

  useEffect(() => {
    return () => {
      pipStreamRef.current?.getTracks().forEach((tr) => tr.stop());
    };
  }, []);

  // Porcentaje de progreso jugado y búfer
  const progressPercent = duration > 0 ? (currentTime / duration) * 100 : 0;
  const bufferedPercent = duration > 0 ? (bufferedEnd / duration) * 100 : 0;

  return (
    <div
      ref={containerRef}
      onMouseMove={resetHideTimer}
      onMouseEnter={resetHideTimer}
      onMouseLeave={() => {
        if (isPlaying && settingsView === null) setShowControls(false);
      }}
      className={`dark-surface relative w-full h-full bg-black flex items-center justify-center select-none overflow-hidden group ${
        !showControls && isPlaying ? 'cursor-none' : 'cursor-default'
      } ${className}`}
    >
      {/* Elemento Video / Audio */}
      <video
        ref={bindVideoRef}
        src={effectiveSrc}
        poster={isAudio ? undefined : poster}
        autoPlay={autoPlay && resumePromptTime === null}
        playsInline
        preload="auto"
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
          if (audioPipSrc) {
            if (filePath) audioPipCacheRef.current.delete(filePath);
            setAudioPipSrc(null);
            setHasError(false);
            setIsBuffering(false);
            return;
          }
          setIsBuffering(false);
          setIsPlaying(false);
          setHasError(true);
        }}
        className={isAudio ? 'w-px h-px opacity-0 pointer-events-none absolute' : 'w-full h-full object-contain pointer-events-none'}
      >
      </video>

      {/* Custom YouTube-style Subtitle Overlay */}
      {!isAudio && selectedSubLang && subCues.length > 0 && (() => {
        const activeCues = subCues.filter((c) => currentTime >= c.start && currentTime <= c.end);
        if (activeCues.length === 0) return null;
        const winBg = hexToRgba(SUB_COLOR_HEX[subtitleStyle.windowColor], subtitleStyle.windowOpacity);
        const cueBg = hexToRgba(SUB_COLOR_HEX[subtitleStyle.bgColor], subtitleStyle.bgOpacity);
        const textCol = hexToRgba(SUB_COLOR_HEX[subtitleStyle.fontColor], subtitleStyle.fontOpacity);
        const fontPx = Math.round((isFullscreen ? 24 : 16) * (subtitleStyle.fontSize / 100));
        const activePos = dragSubPos ?? (subtitleStyle.posX != null && subtitleStyle.posY != null
          ? { x: subtitleStyle.posX, y: subtitleStyle.posY }
          : null);
        let effectiveY = activePos?.y;
        if (activePos && !dragSubPos && (showControls || !isPlaying)) {
          const containerH = containerRef.current?.clientHeight || 0;
          const boxH = subBoxRef.current?.offsetHeight || 40;
          const maxSafeY = containerH > 0
            ? Math.max(10, ((containerH - 96 - boxH / 2) / containerH) * 100)
            : 76;
          effectiveY = Math.min(activePos.y, maxSafeY);
        }
        return (
          <div
            ref={subBoxRef}
            onPointerDown={handleSubtitlePointerDown}
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => {
              e.stopPropagation();
              updateSubtitleStyle({ posX: undefined, posY: undefined });
            }}
            className={`absolute z-20 max-w-[85%] text-center px-3 py-1.5 rounded-lg pointer-events-auto select-none cursor-grab active:cursor-grabbing ${
              activePos
                ? (dragSubPos ? '' : 'transition-[top] duration-200')
                : `${showControls || !isPlaying ? 'bottom-24' : 'bottom-6'} transition-[bottom] duration-200`
            }`}
            style={
              activePos
                ? {
                    left: `${activePos.x}%`,
                    top: `${effectiveY}%`,
                    width: 'max-content',
                    maxWidth: '85%',
                    transform: 'translate(-50%, -50%)',
                    backgroundColor: winBg
                  }
                : {
                    left: '50%',
                    width: 'max-content',
                    maxWidth: '85%',
                    transform: 'translateX(-50%)',
                    backgroundColor: winBg
                  }
            }
          >
            {activeCues.map((cue, i) => (
              <div key={`${cue.start}_${i}`} className="leading-snug">
                <span
                  className="inline px-2 py-0.5 rounded whitespace-pre-wrap"
                  style={{
                    backgroundColor: cueBg,
                    color: textCol,
                    fontFamily: getFontFamilyCss(subtitleStyle.fontFamily),
                    fontVariant: subtitleStyle.fontFamily === 'small-caps' ? 'small-caps' : 'normal',
                    fontSize: `${fontPx}px`,
                    textShadow: getEdgeTextShadow(subtitleStyle.edgeStyle)
                  }}
                >
                  {cue.text}
                </span>
              </div>
            ))}
          </div>
        );
      })()}

      <canvas ref={pipCanvasRef} width={480} height={480} className="hidden" />
      <video ref={pipVideoRef} muted playsInline className="hidden" />

      {/* Vista de miniatura cuando el archivo maximizado es audio */}
      {isAudio && !hasError && (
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

      {/* Capa de letra sincronizada (audio maximizado) */}
      {isAudio && !hasError && showAudioLyrics && (
        <LyricsStage
          embedded
          track={{ title: title || '', thumbnail: poster, channel }}
          lyrics={audioLyrics}
          videoRef={videoRef}
        />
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
        className={`player-controls-bar absolute top-0 inset-x-0 z-30 p-4 bg-gradient-to-b from-black/80 via-black/40 to-transparent flex items-center justify-between pointer-events-auto transition-opacity duration-300 ${
          showControls || !isPlaying ? 'opacity-100' : 'opacity-0 pointer-events-none'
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
                onClick={() => {
                  const next = !showAudioLyrics;
                  if (next && (isPipActive || document.pictureInPictureElement)) {
                    document.exitPictureInPicture?.().catch(() => {});
                    setIsPipActive(false);
                  }
                  setShowAudioLyrics(next);
                }}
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
            {/* Botón rápido Subtítulos (CC) */}
            {!isAudio && availableSubs.length > 0 && (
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
            <div className="relative">
              <button
                type="button"
                onClick={() => setSettingsView((v) => (v === null ? 'main' : null))}
                className={`w-9 h-8 rounded-lg flex items-center justify-center transition-all border ${
                  settingsView !== null
                    ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                    : 'bg-white/5 hover:bg-white/15 text-slate-300 hover:text-white border-white/5'
                }`}
                title={t.player.settingsTitle}
                aria-label={t.player.settingsTitle}
              >
                <Settings className={`w-4 h-4 transition-transform duration-200 ${settingsView !== null ? 'rotate-45' : ''}`} />
              </button>

              {settingsView !== null && (
                <div className="absolute bottom-11 right-0 w-72 bg-[#101726]/95 border border-white/15 rounded-xl shadow-2xl backdrop-blur-xl z-50 overflow-hidden text-xs text-white">
                  {settingsView === 'main' && (
                    <div className="py-1.5">
                      {!isAudio && (
                        <button
                          type="button"
                          onClick={() => setSettingsView('subtitles')}
                          className="w-full px-3.5 py-2.5 flex items-center justify-between hover:bg-white/10 transition-colors"
                        >
                          <span className="flex items-center gap-2.5 font-medium">
                            <Subtitles className="w-4 h-4 text-slate-300" />
                            <span>{t.player.subtitlesMenuLabel}</span>
                          </span>
                          <span className="flex items-center gap-1 text-slate-300">
                            <span className="truncate max-w-[100px]">
                              {selectedSubLang ? formatSubtitleLangLabel(selectedSubLang) : t.player.ccOff}
                            </span>
                            <ChevronRight className="w-3.5 h-3.5" />
                          </span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setSettingsView('speed')}
                        className="w-full px-3.5 py-2.5 flex items-center justify-between hover:bg-white/10 transition-colors"
                      >
                        <span className="flex items-center gap-2.5 font-medium">
                          <Gauge className="w-4 h-4 text-slate-300" />
                          <span>{t.player.speedMenuLabel}</span>
                        </span>
                        <span className="flex items-center gap-1 text-slate-300">
                          <span>{playbackRate === 1 ? t.player.normalSpeed : `${playbackRate}x`}</span>
                          <ChevronRight className="w-3.5 h-3.5" />
                        </span>
                      </button>
                      {!isAudio && (
                        <div className="w-full px-3.5 py-2.5 flex items-center justify-between text-slate-300">
                          <span className="font-medium text-white">{t.player.qualityMenuLabel}</span>
                          <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-white/10 text-white">
                            {videoResolution || 'Auto'}
                          </span>
                        </div>
                      )}
                    </div>
                  )}

                  {settingsView === 'subtitles' && (
                    <div>
                      <div className="px-3 py-2.5 border-b border-white/10 flex items-center justify-between">
                        <button
                          type="button"
                          onClick={() => setSettingsView('main')}
                          className="flex items-center gap-1.5 font-semibold hover:text-rose-300 transition-colors"
                        >
                          <ChevronLeft className="w-4 h-4" />
                          <span>{t.player.subtitlesMenuLabel}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setSettingsView('sub-options')}
                          className="text-[11px] underline text-slate-300 hover:text-white transition-colors"
                        >
                          {t.player.subOptionsBtn}
                        </button>
                      </div>
                      <div className="py-1 max-h-60 overflow-y-auto">
                        <button
                          type="button"
                          onClick={() => {
                            applySubtitleSelection('');
                            setSettingsView(null);
                          }}
                          className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-white/10 transition-colors text-left"
                        >
                          <Check className={`w-3.5 h-3.5 ${!selectedSubLang ? 'opacity-100 text-rose-400' : 'opacity-0'}`} />
                          <span>{t.player.ccOff}</span>
                        </button>
                        {availableSubs.length === 0 ? (
                          <div className="px-3.5 py-2 text-[11px] text-slate-400">{t.player.subNoTracks}</div>
                        ) : (
                          availableSubs.map((sub) => (
                            <button
                              key={sub.lang}
                              type="button"
                              onClick={() => {
                                applySubtitleSelection(sub.lang);
                                setSettingsView(null);
                              }}
                              className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-white/10 transition-colors text-left"
                            >
                              <Check className={`w-3.5 h-3.5 ${selectedSubLang === sub.lang ? 'opacity-100 text-rose-400' : 'opacity-0'}`} />
                              <span>{formatSubtitleLangLabel(sub.lang)}</span>
                            </button>
                          ))
                        )}
                      </div>
                    </div>
                  )}

                  {settingsView === 'speed' && (
                    <div>
                      <div className="px-3 py-2.5 border-b border-white/10 flex items-center">
                        <button
                          type="button"
                          onClick={() => setSettingsView('main')}
                          className="flex items-center gap-1.5 font-semibold hover:text-rose-300 transition-colors"
                        >
                          <ChevronLeft className="w-4 h-4" />
                          <span>{t.player.speedMenuLabel}</span>
                        </button>
                      </div>
                      <div className="py-1 max-h-60 overflow-y-auto">
                        {SPEED_OPTIONS.map((rate) => (
                          <button
                            key={rate}
                            type="button"
                            onClick={() => changeSpeed(rate)}
                            className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-white/10 transition-colors text-left"
                          >
                            <Check className={`w-3.5 h-3.5 ${playbackRate === rate ? 'opacity-100 text-rose-400' : 'opacity-0'}`} />
                            <span>{rate === 1 ? t.player.normalSpeed : `${rate}x`}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {settingsView === 'sub-options' && (
                    <div>
                      <div className="px-3 py-2.5 border-b border-white/10 flex items-center">
                        <button
                          type="button"
                          onClick={() => setSettingsView('subtitles')}
                          className="flex items-center gap-1.5 font-semibold hover:text-rose-300 transition-colors"
                        >
                          <ChevronLeft className="w-4 h-4" />
                          <span>{t.player.subOptionsBtn}</span>
                        </button>
                      </div>
                      <div className="py-1 max-h-64 overflow-y-auto">
                        {(
                          [
                            ['sub-opt:fontFamily', t.player.subFontFamily, SUB_FONT_FAMILY_OPTIONS.find((o) => o.value === subtitleStyle.fontFamily)?.label],
                            ['sub-opt:fontColor', t.player.subFontColor, SUB_COLOR_OPTIONS.find((o) => o.value === subtitleStyle.fontColor)?.label],
                            ['sub-opt:fontSize', t.player.subFontSize, `${subtitleStyle.fontSize}%`],
                            ['sub-opt:bgColor', t.player.subBgColor, SUB_COLOR_OPTIONS.find((o) => o.value === subtitleStyle.bgColor)?.label],
                            ['sub-opt:bgOpacity', t.player.subBgOpacity, `${subtitleStyle.bgOpacity}%`],
                            ['sub-opt:windowColor', t.player.subWindowColor, SUB_COLOR_OPTIONS.find((o) => o.value === subtitleStyle.windowColor)?.label],
                            ['sub-opt:windowOpacity', t.player.subWindowOpacity, `${subtitleStyle.windowOpacity}%`],
                            ['sub-opt:edgeStyle', t.player.subEdgeStyle, SUB_EDGE_OPTIONS.find((o) => o.value === subtitleStyle.edgeStyle)?.label],
                            ['sub-opt:fontOpacity', t.player.subFontOpacity, `${subtitleStyle.fontOpacity}%`]
                          ] as [SettingsMenuView, string, string | undefined][]
                        ).map(([viewKey, label, val]) => (
                          <button
                            key={String(viewKey)}
                            type="button"
                            onClick={() => setSettingsView(viewKey)}
                            className="w-full px-3.5 py-2 flex items-center justify-between hover:bg-white/10 transition-colors text-left"
                          >
                            <span>{label}</span>
                            <span className="flex items-center gap-1 text-slate-300">
                              <span className="truncate max-w-[110px]">{val}</span>
                              <ChevronRight className="w-3.5 h-3.5" />
                            </span>
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => {
                            setSubtitleStyle(DEFAULT_SUBTITLE_STYLE);
                            saveSubtitleStyle(DEFAULT_SUBTITLE_STYLE);
                          }}
                          className="w-full px-3.5 py-2 text-left text-rose-300 hover:bg-white/10 transition-colors border-t border-white/10 mt-1"
                        >
                          {t.player.subReset}
                        </button>
                      </div>
                    </div>
                  )}

                  {settingsView.startsWith('sub-opt:') && (() => {
                    const key = settingsView.slice('sub-opt:'.length) as keyof SubtitleStyleConfig;
                    const titleMap: Record<string, string> = {
                      fontFamily: t.player.subFontFamily,
                      fontColor: t.player.subFontColor,
                      fontSize: t.player.subFontSize,
                      bgColor: t.player.subBgColor,
                      bgOpacity: t.player.subBgOpacity,
                      windowColor: t.player.subWindowColor,
                      windowOpacity: t.player.subWindowOpacity,
                      edgeStyle: t.player.subEdgeStyle,
                      fontOpacity: t.player.subFontOpacity
                    };
                    const items: { value: string | number; label: string }[] =
                      key === 'fontFamily'
                        ? SUB_FONT_FAMILY_OPTIONS
                        : key === 'fontColor' || key === 'bgColor' || key === 'windowColor'
                          ? SUB_COLOR_OPTIONS
                          : key === 'fontSize'
                            ? SUB_FONT_SIZE_OPTIONS.map((v) => ({ value: v, label: `${v}%` }))
                            : key === 'bgOpacity' || key === 'windowOpacity'
                              ? SUB_OPACITY_OPTIONS.map((v) => ({ value: v, label: `${v}%` }))
                              : key === 'fontOpacity'
                                ? SUB_FONT_OPACITY_OPTIONS.map((v) => ({ value: v, label: `${v}%` }))
                                : SUB_EDGE_OPTIONS;
                    return (
                      <div>
                        <div className="px-3 py-2.5 border-b border-white/10 flex items-center">
                          <button
                            type="button"
                            onClick={() => setSettingsView('sub-options')}
                            className="flex items-center gap-1.5 font-semibold hover:text-rose-300 transition-colors"
                          >
                            <ChevronLeft className="w-4 h-4" />
                            <span>{titleMap[key]}</span>
                          </button>
                        </div>
                        <div className="py-1 max-h-60 overflow-y-auto">
                          {items.map((opt) => (
                            <button
                              key={String(opt.value)}
                              type="button"
                              onClick={() => {
                                updateSubtitleStyle({ [key]: opt.value } as Partial<SubtitleStyleConfig>);
                                setSettingsView('sub-options');
                              }}
                              className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-white/10 transition-colors text-left"
                            >
                              <Check className={`w-3.5 h-3.5 ${subtitleStyle[key] === opt.value ? 'opacity-100 text-rose-400' : 'opacity-0'}`} />
                              <span>{opt.label}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}
            </div>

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
