import React, { useState, useEffect, useRef, useCallback, useMemo, Suspense } from 'react';
import { TopNavbar } from '../shared/ui/TopNavbar';
import { Sidebar } from '../shared/ui/Sidebar';
import { ToastStack, ToastItem } from '../shared/ui/ToastStack';
import { AnalyzerView, PersistedTrimState } from '../features/analyzer/ui/AnalyzerView';
import { QueueView } from '../features/queue/ui/QueueView';
import { LibraryView } from '../features/library/ui/LibraryView';
import { MediaModal } from '../features/player/ui/MediaModal';
import { AudioPlayerBar, RepeatMode } from '../features/player/ui/AudioPlayerBar';
import { ResumePromptBridge } from '../features/player/ui/CustomVideoPlayer';

const SettingsView = React.lazy(() =>
  import('../features/settings/ui/SettingsView').then((m) => ({ default: m.SettingsView }))
);
const AboutView = React.lazy(() =>
  import('../features/settings/ui/AboutView').then((m) => ({ default: m.AboutView }))
);
const LyricsStage = React.lazy(() =>
  import('../features/player/ui/LyricsStage').then((m) => ({ default: m.LyricsStage }))
);
import { PlatformService, DownloadProgressEvent, EngineStatusInfo } from '../infrastructure/platform/platform';
import { DownloadEmaTracker } from '../features/queue/domain/downloadEma';
import { saveMediaIsMusic } from '../infrastructure/storage/playbackProgress';
import { getAdjacentTask } from '../features/player/domain/playerNavigation';
import { normalizeMediaPathKey } from '../infrastructure/storage/customPlaylists';
import { extractRawErrorMessage } from '../features/playlist-import/domain/importErrors';
import { validateMediaUrl } from '../features/analyzer/domain/supportedPlatforms';
import { LanguageProvider } from './providers/LanguageContext';
import { normalizeLanguage, translations } from '../shared/i18n/translations';
import { CUSTOM_SETTINGS_I18N } from '../shared/i18n/customSettingsI18n';
import {
  AuthPromptTarget,
  detectAuthPromptTarget,
  localizeAppError,
} from '../shared/lib/errorMessages';
import {
  buildCustomThemeCssVars,
  CUSTOM_THEME_VAR_KEYS,
  isLightHexColor,
  normalizeThemeMode,
  resolveTheme,
  ResolvedTheme,
  sanitizeCustomTheme,
  sanitizeSavedCustomThemes,
  ThemeMode,
} from '../shared/lib/theme';
import {
  getWalkthroughStepTab,
  WALKTHROUGH_SAMPLE_URL,
  WALKTHROUGH_STEPS,
  WelcomeWalkthrough,
} from '../features/onboarding/ui/WelcomeWalkthrough';
import {
  clampUiZoom,
  DEFAULT_UI_ZOOM,
  loadUiZoom,
  saveUiZoom,
  stepUiZoom,
} from '../shared/lib/uiZoom';
import { joinDownloadPath } from '../features/analyzer/domain/playlist';
import { deriveFallbackTitleFromUrl } from '../features/analyzer/domain/batchUrls';
import { movePendingTaskStep, movePendingTaskToTop } from '../features/queue/domain/queueOrder';
import {
  VideoMetadata,
  DownloadTask,
  AppSettings,
  PlatformType,
  ActiveTab,
  DownloadFormat,
  VideoQuality,
  VideoCodec,
  Language
} from '../shared/types';
import { STORAGE_KEYS } from '../shared/constants/storageKeys';
import {
  DEFAULT_SERVER_URL,
  MAX_PERSISTED_QUEUE_TASKS,
} from '../shared/constants/app';

const SETTINGS_STORAGE_KEY = STORAGE_KEYS.settings;
const QUEUE_STORAGE_KEY = STORAGE_KEYS.queueTasks;

function loadPersistedQueue(): DownloadTask[] {
  try {
    const raw = localStorage.getItem(QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .slice(0, MAX_PERSISTED_QUEUE_TASKS)
      .filter((item: DownloadTask) => item.status !== 'completed')
      .map((item: DownloadTask) => {
        if (item.status === 'downloading') {
          return {
            ...item,
            status: 'pending',
            progress: 0,
            speed: undefined,
            eta: undefined,
            stage: undefined
          };
        }
        return item;
      });
  } catch {
    return [];
  }
}

const DEFAULT_SETTINGS: AppSettings = {
  theme: 'system',
  language: 'en',
  downloadPath: '',
  serverUrl: DEFAULT_SERVER_URL,
  maxConcurrentDownloads: 5,
  speedLimit: 'unlimited',
  embedMetadata: true,
  resumePlayback: 'non-music',
  sponsorBlock: 'off',
  cookiesBrowser: 'none'
};

export const App: React.FC = () => {
  const [platform, setPlatform] = useState<PlatformType>('web');
  const [currentTab, setCurrentTab] = useState<ActiveTab>('analyzer');
  const [isLoading, setIsLoading] = useState(false);
  const [currentUrl, setCurrentUrl] = useState('');
  const [metadata, setMetadata] = useState<VideoMetadata | null>(null);
  const [tasks, setTasks] = useState<DownloadTask[]>(loadPersistedQueue);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [engineStatus, setEngineStatus] = useState<EngineStatusInfo | undefined>(undefined);

  // Persistent selections across tabs & editable title
  const [persistedFormat, setPersistedFormat] = useState<DownloadFormat | null>('video');
  const [persistedQuality, setPersistedQuality] = useState<VideoQuality | null>('best');
  const [persistedCodec, setPersistedCodec] = useState<VideoCodec>('VP9');
  const [customTitle, setCustomTitle] = useState<string>('');
  const [persistedTrim, setPersistedTrim] = useState<PersistedTrimState>({
    enabled: false,
    startSec: 0,
    endSec: 0,
    splitChapters: false
  });
  const [playbackSession, setPlaybackSession] = useState<{
    task: DownloadTask;
    playlist: DownloadTask[];
    viewMode: 'modal' | 'bar';
    skipResumePrompt?: boolean;
    streamNonce?: number;
  } | null>(null);
  const [isShuffle, setIsShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState<RepeatMode>('off');
  const [resumeBridge, setResumeBridge] = useState<ResumePromptBridge | null>(null);
  const sharedVideoRef = useRef<HTMLVideoElement | null>(null);
  const mediaEnterFullscreenRef = useRef<(() => void) | null>(null);
  const [lyricsOpen, setLyricsOpen] = useState(false);
  const [selectedLibraryPlaylist, setSelectedLibraryPlaylist] = useState<string | null>(null);
  const [selectedLibraryCustomId, setSelectedLibraryCustomId] = useState<string | null>(null);
  const lyricsStageRef = useRef<HTMLDivElement | null>(null);
  const lyricsActive =
    lyricsOpen &&
    Boolean(playbackSession?.task.filePath) &&
    playbackSession?.viewMode === 'bar';
  const closeLyrics = useCallback(() => {
    if (lyricsStageRef.current && document.fullscreenElement === lyricsStageRef.current) {
      document.exitFullscreen?.().catch(() => {});
    }
    setLyricsOpen(false);
  }, []);
  useEffect(() => {
    if (!playbackSession || !playbackSession.task.filePath) closeLyrics();
  }, [playbackSession, closeLyrics]);
  useEffect(() => {
    document.addEventListener('enterpictureinpicture', closeLyrics, true);
    return () => document.removeEventListener('enterpictureinpicture', closeLyrics, true);
  }, [closeLyrics]);

  const [settings, setSettings] = useState<AppSettings>(() => {
    try {
      const saved = localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        return {
          ...DEFAULT_SETTINGS,
          ...parsed,
          theme: normalizeThemeMode(parsed.theme),
          customTheme: parsed.customTheme ? sanitizeCustomTheme(parsed.customTheme) : undefined,
          savedCustomThemes: sanitizeSavedCustomThemes(parsed.savedCustomThemes),
          language: normalizeLanguage(parsed.language),
        };
      }
    } catch (e) {
      console.warn('Error reading settings from localStorage:', e);
    }
    return DEFAULT_SETTINGS;
  });

  const activeThemeMode = normalizeThemeMode(settings.theme);
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() => {
    const prefersDark =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches;
    return resolveTheme(normalizeThemeMode(settings.theme), prefersDark);
  });

  const [walkthroughOpen, setWalkthroughOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_KEYS.walkthroughDone) !== '1';
    } catch {
      return false;
    }
  });
  const [walkthroughStep, setWalkthroughStep] = useState(0);
  const [walkthroughSampleTaskId, setWalkthroughSampleTaskId] = useState<string | null>(null);
  const [walkthroughLoadError, setWalkthroughLoadError] = useState(false);
  const walkthroughLoadStartedRef = useRef(false);
  const [analyzerAuthPrompt, setAnalyzerAuthPrompt] = useState<{
    url: string;
    target: AuthPromptTarget;
    message: string;
  } | null>(null);
  const [signingInSite, setSigningInSite] = useState(false);

  const runningTaskIdsRef = useRef<Set<string>>(new Set());
  const tasksRef = useRef<DownloadTask[]>(tasks);
  tasksRef.current = tasks;
  const settingsRef = useRef<AppSettings>(settings);
  const emaTrackerRef = useRef<DownloadEmaTracker>(new DownloadEmaTracker());
  const toastTimersRef = useRef<
    Map<
      string,
      { timer: ReturnType<typeof setTimeout> | null; remainingMs: number; startedAt: number }
    >
  >(new Map());
  const toastPausedRef = useRef(false);
  const toastSeqRef = useRef(0);
  const themeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [uiZoom, setUiZoom] = useState<number>(() => loadUiZoom());
  const uiZoomRef = useRef<number>(uiZoom);
  uiZoomRef.current = uiZoom;
  const [zoomHudVisible, setZoomHudVisible] = useState(false);
  const zoomHudTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const updateUiZoom = useCallback((next: number) => {
    const clamped = clampUiZoom(next);
    uiZoomRef.current = clamped;
    setUiZoom(clamped);
    setZoomHudVisible(true);
    if (zoomHudTimerRef.current) {
      clearTimeout(zoomHudTimerRef.current);
    }
    zoomHudTimerRef.current = setTimeout(() => {
      setZoomHudVisible(false);
      zoomHudTimerRef.current = null;
    }, 1200);
  }, []);

  useEffect(() => {
    saveUiZoom(uiZoom);
    void PlatformService.setUiZoom(uiZoom);
  }, [uiZoom]);

  useEffect(() => {
    let wheelAcc = 0;
    let wheelResetTimer: ReturnType<typeof setTimeout> | null = null;

    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.deltaY === 0) return;
      e.preventDefault();
      if (wheelResetTimer) clearTimeout(wheelResetTimer);
      wheelResetTimer = setTimeout(() => {
        wheelAcc = 0;
        wheelResetTimer = null;
      }, 200);

      if (Math.abs(e.deltaY) >= 40) {
        wheelAcc = 0;
        updateUiZoom(stepUiZoom(uiZoomRef.current, e.deltaY < 0 ? 1 : -1));
        return;
      }

      wheelAcc += e.deltaY;
      if (Math.abs(wheelAcc) >= 40) {
        const dir = wheelAcc < 0 ? 1 : -1;
        wheelAcc = 0;
        updateUiZoom(stepUiZoom(uiZoomRef.current, dir));
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd') {
        e.preventDefault();
        updateUiZoom(stepUiZoom(uiZoomRef.current, 1));
      } else if (e.key === '-' || e.code === 'NumpadSubtract') {
        e.preventDefault();
        updateUiZoom(stepUiZoom(uiZoomRef.current, -1));
      } else if (e.key === '0' || e.code === 'Numpad0') {
        e.preventDefault();
        updateUiZoom(DEFAULT_UI_ZOOM);
      }
    };

    window.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKeyDown);
      if (wheelResetTimer) clearTimeout(wheelResetTimer);
      if (zoomHudTimerRef.current) clearTimeout(zoomHudTimerRef.current);
    };
  }, [updateUiZoom]);

  const dismissToast = useCallback((id: string) => {
    const entry = toastTimersRef.current.get(id);
    if (entry?.timer) {
      clearTimeout(entry.timer);
    }
    toastTimersRef.current.delete(id);
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const clearAllToasts = useCallback(() => {
    toastTimersRef.current.forEach((entry) => {
      if (entry.timer) clearTimeout(entry.timer);
    });
    toastTimersRef.current.clear();
    setToasts([]);
  }, []);

  const scheduleToastTimer = useCallback(
    (id: string, delayMs: number) => {
      if (toastPausedRef.current) {
        toastTimersRef.current.set(id, {
          timer: null,
          remainingMs: delayMs,
          startedAt: Date.now()
        });
        return;
      }
      const timer = setTimeout(() => {
        dismissToast(id);
      }, delayMs);
      toastTimersRef.current.set(id, {
        timer,
        remainingMs: delayMs,
        startedAt: Date.now()
      });
    },
    [dismissToast]
  );

  const handleToastPauseChange = useCallback(
    (paused: boolean) => {
      toastPausedRef.current = paused;
      if (paused) {
        const now = Date.now();
        toastTimersRef.current.forEach((entry, id) => {
          if (entry.timer) {
            clearTimeout(entry.timer);
            const elapsed = now - entry.startedAt;
            const remainingMs = Math.max(400, entry.remainingMs - elapsed);
            toastTimersRef.current.set(id, {
              timer: null,
              remainingMs,
              startedAt: now
            });
          }
        });
      } else {
        toastTimersRef.current.forEach((entry, id) => {
          if (!entry.timer) {
            scheduleToastTimer(id, entry.remainingMs);
          }
        });
      }
    },
    [scheduleToastTimer]
  );

  const showToast = useCallback(
    (message: string, type: 'error' | 'success' = 'success') => {
      const id = `toast-${++toastSeqRef.current}-${Date.now()}`;
      const durationMs = type === 'error' ? 60_000 : 4500;
      const item: ToastItem = {
        id,
        message,
        type,
        createdAt: Date.now(),
        durationMs
      };
      setToasts((prev) => {
        const next = [item, ...prev];
        if (next.length > 5) {
          const evicted = next.slice(5);
          evicted.forEach((e) => {
            const entry = toastTimersRef.current.get(e.id);
            if (entry?.timer) clearTimeout(entry.timer);
            toastTimersRef.current.delete(e.id);
          });
        }
        return next.slice(0, 5);
      });
      scheduleToastTimer(id, durationMs);
    },
    [scheduleToastTimer]
  );

  const refreshEngineStatus = useCallback(() => {
    PlatformService.getEngineStatus()
      .then((status) => setEngineStatus(status))
      .catch(() => {});
  }, []);

  // Auto-update: check on launch (nothing is running yet), install and relaunch
  const updateLanguageRef = useRef<string | undefined>(settings.language);
  updateLanguageRef.current = settings.language;
  useEffect(() => {
    if (window.location.hostname === 'localhost' || PlatformService.getPlatform() !== 'tauri') return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const update = await PlatformService.checkForAppUpdate();
        if (!update) return;
        if (cancelled) {
          await update.close().catch(() => {});
          return;
        }
        const tr = translations[normalizeLanguage(updateLanguageRef.current ?? 'en')];
        showToast(tr.about.updateAvailable(update.version), 'success');
        await update.downloadAndInstall();
        await PlatformService.relaunchApp();
      } catch {
        // Silent: manual check remains available in About
      }
    }, 5000);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [showToast]);

  // Persist queue structural changes (not transient progress ticks)
  const queuePersistenceSignature = useMemo(
    () => tasks.map((t) => `${t.id}:${t.status}:${t.filePath || ''}:${t.error || ''}`).join('|'),
    [tasks]
  );

  useEffect(() => {
    try {
      const serializable = tasksRef.current.slice(0, 200).map((t) => ({
        id: t.id,
        url: t.url,
        title: t.title,
        thumbnail: t.thumbnail,
        format: t.format,
        quality: t.quality,
        qualityLabel: t.qualityLabel,
        codec: t.codec,
        outputSubdir: t.outputSubdir,
        customTitle: t.customTitle,
        folderName: t.folderName,
        duration: t.duration,
        clipStart: t.clipStart,
        clipEnd: t.clipEnd,
        splitChapters: t.splitChapters,
        totalBytes: t.totalBytes,
        status: t.status,
        progress: t.status === 'completed' ? 100 : 0,
        filePath: t.filePath,
        error: t.error,
        createdAt: t.createdAt
      }));
      localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(serializable));
    } catch {
      // ignore quota errors
    }
  }, [queuePersistenceSignature]);

  useEffect(() => {
    const flushPendingOnly = () => {
      try {
        const remaining = tasksRef.current
          .filter((t) => t.status !== 'completed')
          .slice(0, 200)
          .map((t) => ({
            id: t.id,
            url: t.url,
            title: t.title,
            thumbnail: t.thumbnail,
            format: t.format,
            quality: t.quality,
            qualityLabel: t.qualityLabel,
            codec: t.codec,
            outputSubdir: t.outputSubdir,
            customTitle: t.customTitle,
            folderName: t.folderName,
            duration: t.duration,
            clipStart: t.clipStart,
            clipEnd: t.clipEnd,
            splitChapters: t.splitChapters,
            totalBytes: t.totalBytes,
            status: t.status === 'downloading' ? 'pending' : t.status,
            progress: 0,
            filePath: t.filePath,
            error: t.error,
            createdAt: t.createdAt
          }));
        localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(remaining));
      } catch {
        // ignore
      }
    };
    window.addEventListener('beforeunload', flushPendingOnly);
    window.addEventListener('pagehide', flushPendingOnly);
    return () => {
      window.removeEventListener('beforeunload', flushPendingOnly);
      window.removeEventListener('pagehide', flushPendingOnly);
    };
  }, []);

  const applyTaskProgress = useCallback((payload: DownloadProgressEvent) => {
    const existingTask = tasksRef.current.find((t) => t.id === payload.taskId);
    const ema = emaTrackerRef.current.update({
      taskId: payload.taskId,
      downloadedBytes: payload.downloadedBytes,
      totalBytes: payload.totalBytes,
      speedBytes: payload.speedBytes,
      speedText: payload.speed,
      etaText: payload.eta,
      stage: payload.stage,
      format: existingTask?.format,
      duration: existingTask?.duration
    });
    setTasks((prev) =>
      prev.map((t) =>
        t.id === payload.taskId && t.status !== 'cancelled' && t.status !== 'paused'
          ? {
              ...t,
              progress: payload.progress,
              speed: ema.formattedSpeed,
              eta: ema.formattedEta,
              emaSpeedBps: ema.emaSpeedBps,
              remainingBytes: ema.remainingBytes,
              totalBytes: ema.totalBytes,
              etaSeconds: ema.etaSeconds,
              stage: payload.stage || 'downloading',
              status: 'downloading'
            }
          : t
      )
    );
  }, []);

  useEffect(() => {
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');

    const updateResolvedTheme = () => {
      setResolvedTheme(resolveTheme(activeThemeMode, mediaQuery.matches));
    };

    updateResolvedTheme();

    const handleChange = () => {
      if (activeThemeMode === 'system') {
        updateResolvedTheme();
      }
    };

    mediaQuery.addEventListener('change', handleChange);
    return () => mediaQuery.removeEventListener('change', handleChange);
  }, [activeThemeMode]);

  useEffect(() => {
    settingsRef.current = settings;
    document.documentElement.lang = normalizeLanguage(settings.language);
    document.body.classList.remove(
      'light-theme',
      'theme-icecream',
      'theme-oled',
      'theme-midnight',
      'theme-forest',
      'theme-amethyst',
      'theme-custom'
    );
    for (const key of CUSTOM_THEME_VAR_KEYS) {
      document.body.style.removeProperty(key);
    }
    if (resolvedTheme === 'light') {
      document.body.classList.add('light-theme');
    } else if (resolvedTheme === 'icecream') {
      document.body.classList.add('light-theme', 'theme-icecream');
    } else if (resolvedTheme === 'oled') {
      document.body.classList.add('theme-oled');
    } else if (resolvedTheme === 'midnight') {
      document.body.classList.add('theme-midnight');
    } else if (resolvedTheme === 'forest') {
      document.body.classList.add('theme-forest');
    } else if (resolvedTheme === 'amethyst') {
      document.body.classList.add('theme-amethyst');
    } else if (resolvedTheme === 'custom') {
      const custom = sanitizeCustomTheme(settings.customTheme);
      const vars = buildCustomThemeCssVars(custom);
      document.body.classList.add('theme-custom');
      if (isLightHexColor(custom.bgApp)) {
        document.body.classList.add('light-theme');
      }
      for (const [k, v] of Object.entries(vars)) {
        document.body.style.setProperty(k, v);
      }
    }
  }, [settings, resolvedTheme]);

  const handleSaveSettings = useCallback((newSettings: AppSettings) => {
    setSettings(newSettings);
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(newSettings));
    } catch (e) {
      console.warn('Error saving settings to localStorage:', e);
    }
  }, []);

  const finalizeTaskComplete = useCallback(
    (taskId: string, filePath?: string, isMusic?: boolean, toastMessage?: string) => {
      runningTaskIdsRef.current.delete(taskId);
      emaTrackerRef.current.completeTask(taskId);
      if (filePath && typeof isMusic === 'boolean') {
        saveMediaIsMusic(filePath, isMusic);
      }
      const savedName = filePath
        ? filePath.split(/[/\\]/).pop()?.replace(/\.[^/.]+$/, '')
        : undefined;
      setTasks((prev) =>
        prev.map((t) =>
          t.id === taskId
            ? {
                ...t,
                progress: 100,
                status: 'completed',
                stage: undefined,
                speed: undefined,
                eta: undefined,
                filePath,
                title: t.title.trim() ? t.title : (savedName || t.title)
              }
            : t
        )
      );
      if (toastMessage) showToast(toastMessage, 'success');
    },
    [showToast]
  );

  const finalizeTaskError = useCallback(
    (taskId: string, error: string, toastMessage?: string) => {
      runningTaskIdsRef.current.delete(taskId);
      emaTrackerRef.current.remove(taskId);
      setTasks((prev) =>
        prev.map((t) =>
          t.id === taskId && t.status !== 'cancelled' && t.status !== 'paused'
            ? { ...t, status: 'error', error, stage: undefined, speed: undefined, eta: undefined }
            : t
        )
      );
      if (toastMessage) showToast(toastMessage, 'error');
    },
    [showToast]
  );

  const finalizeTaskStatus = useCallback((taskId: string, status: 'cancelled' | 'paused') => {
    runningTaskIdsRef.current.delete(taskId);
    emaTrackerRef.current.remove(taskId);
    setTasks((prev) =>
      prev.map((t) => {
        if (t.id !== taskId) return t;
        if (status === 'paused' && t.status === 'cancelled') return t;
        return { ...t, status, stage: undefined, speed: undefined, eta: undefined };
      })
    );
  }, []);

  useEffect(() => {
    const currentPlat = PlatformService.getPlatform();
    setPlatform(currentPlat);

    refreshEngineStatus();
    const unsubEngine = PlatformService.subscribeEngineStatus(() => {
      refreshEngineStatus();
    });

    // Initialize default folder if empty
    PlatformService.getDefaultPath().then((dir) => {
      if (dir) {
        setSettings((prev) => {
          if (!prev.downloadPath) {
            return { ...prev, downloadPath: dir };
          }
          return prev;
        });
      }
    });

    // Desktop (Tauri) background listeners
    const unsub = PlatformService.subscribeDownloadEvents({
      onProgress: (payload) => {
        applyTaskProgress(payload);
      },
      onComplete: ({ taskId, filePath, isMusic }) => {
        const liveT = translations[settingsRef.current.language || 'es'];
        finalizeTaskComplete(taskId, filePath, isMusic, liveT.app.downloadComplete);
      },
      onError: ({ taskId, error }) => {
        const lang = settingsRef.current.language || 'en';
        const failedTask = tasksRef.current.find((t) => t.id === taskId);
        const localized = localizeAppError(error, lang, 'ERR_GENERIC_DOWNLOAD', failedTask?.url);
        finalizeTaskError(taskId, error || localized, localized);
      },
      onCancelled: ({ taskId }) => finalizeTaskStatus(taskId, 'cancelled'),
      onPaused: ({ taskId }) => finalizeTaskStatus(taskId, 'paused'),
    });

    return () => {
      unsubEngine();
      unsub();
    };
  }, [applyTaskProgress, finalizeTaskComplete, finalizeTaskError, finalizeTaskStatus, refreshEngineStatus]);

  const handleSearch = async (url: string, options?: { noPlaylist?: boolean }) => {
    const check = validateMediaUrl(url);
    if (!check.valid) {
      const liveT = translations[settingsRef.current.language || 'es'];
      const msg =
        check.reason === 'empty'
          ? liveT.analyzer.validationEmpty
          : check.reason === 'protocol'
            ? liveT.analyzer.validationProtocol
            : liveT.analyzer.validationInvalidUrl;
      showToast(msg, 'error');
      return;
    }

    setIsLoading(true);
    setCurrentUrl(check.url);
    setAnalyzerAuthPrompt(null);

    try {
      const data = await PlatformService.fetchVideoInfo(check.url, settings.serverUrl, {
        ...options,
        cookiesBrowser: settingsRef.current.cookiesBrowser,
        cookiesFile: settingsRef.current.cookiesFile
      });
      setMetadata(data);
      setCustomTitle(data.title);
      setPersistedFormat('video');
      setPersistedQuality('best');
      if (data.id !== metadata?.id) {
        setPersistedTrim({
          enabled: false,
          startSec: 0,
          endSec: data.duration || 0,
          splitChapters: false
        });
      }

      const liveT = translations[settingsRef.current.language || 'en'];
      if (data.isPlaylist && data.entries) {
        showToast(liveT.analyzer.playlistAnalyzeSuccess(data.entries.length), 'success');
      } else {
        showToast(liveT.app.analyzeSuccess, 'success');
      }
    } catch (err: unknown) {
      const lang = settingsRef.current.language || 'en';
      const raw = extractRawErrorMessage(err, '');
      const localized = localizeAppError(raw, lang, 'ERR_GENERIC_DOWNLOAD', check.url);
      const target = detectAuthPromptTarget(raw, check.url);
      if (target) {
        setAnalyzerAuthPrompt({ url: check.url, target, message: localized });
      }
      showToast(localized, 'error');
    } finally {
      setIsLoading(false);
    }
  };

  const runTask = useCallback(async (task: DownloadTask) => {
    try {
      const targetOutputDir = joinDownloadPath(settingsRef.current.downloadPath, task.outputSubdir);
      await PlatformService.startDownload(
        task,
        targetOutputDir,
        settingsRef.current.serverUrl,
        (data) => {
          applyTaskProgress({ taskId: task.id, ...data });
        },
        (filePath, isMusic) => {
          const liveT = translations[settingsRef.current.language || 'es'];
          finalizeTaskComplete(task.id, filePath, isMusic, liveT.app.downloadCompleteNamed(task.title));
        },
        (error) => {
          const liveT = translations[settingsRef.current.language || 'es'];
          finalizeTaskError(task.id, error, liveT.app.downloadErrorNamed(task.title, error));
        },
        settingsRef.current,
        () => finalizeTaskStatus(task.id, 'cancelled'),
        () => finalizeTaskStatus(task.id, 'paused')
      );
    } catch (err: unknown) {
      runningTaskIdsRef.current.delete(task.id);
      emaTrackerRef.current.remove(task.id);
      const current = tasksRef.current.find((t) => t.id === task.id);
      if (current?.status === 'cancelled' || current?.status === 'paused') return;
      const liveT = translations[settingsRef.current.language || 'es'];
      const msg = extractRawErrorMessage(err, liveT.app.downloadStartError);
      setTasks((prev) =>
        prev.map((t) =>
          t.id === task.id && t.status !== 'cancelled'
            ? { ...t, status: 'error', error: msg, stage: undefined, speed: undefined, eta: undefined }
            : t
        )
      );
      showToast(msg, 'error');
    }
  }, [applyTaskProgress, finalizeTaskComplete, finalizeTaskError, finalizeTaskStatus, showToast]);

  const activeDownloadCount = useMemo(
    () => tasks.reduce((acc, t) => acc + (t.status === 'downloading' ? 1 : 0), 0),
    [tasks]
  );
  const runnablePendingCount = useMemo(
    () =>
      tasks.reduce(
        (acc, t) => acc + (t.status === 'pending' && !runningTaskIdsRef.current.has(t.id) ? 1 : 0),
        0
      ),
    [tasks]
  );

  // Queue Scheduler: Enforces maxConcurrentDownloads (0 = unlimited) without re-running on progress ticks
  useEffect(() => {
    const maxConcurrent = settings.maxConcurrentDownloads ?? 5;
    const availableSlots = maxConcurrent === 0 ? Infinity : maxConcurrent - activeDownloadCount;

    if (availableSlots > 0 && runnablePendingCount > 0) {
      const pendingTasks = tasksRef.current
        .filter((t) => t.status === 'pending' && !runningTaskIdsRef.current.has(t.id))
        .slice(0, availableSlots);

      if (pendingTasks.length === 0) return;

      const startingIds = new Set(pendingTasks.map((t) => t.id));
      for (const id of startingIds) {
        runningTaskIdsRef.current.add(id);
      }

      setTasks((prev) =>
        prev.map((t) => (startingIds.has(t.id) ? { ...t, status: 'downloading' } : t))
      );

      for (const task of pendingTasks) {
        runTask(task);
      }
    }
  }, [activeDownloadCount, runnablePendingCount, settings.maxConcurrentDownloads, runTask]);

  const handleAddDownload = (options: {
    url: string;
    title: string;
    customTitle?: string;
    thumbnail: string;
    duration?: number;
    format: DownloadFormat;
    quality: VideoQuality;
    qualityLabel?: string;
    codec: VideoCodec;
    clipStart?: number;
    clipEnd?: number;
    splitChapters?: boolean;
    subtitleLang?: string;
    outputSubdir?: string;
  }) => {
    const newTask: DownloadTask = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 11)}`,
      url: options.url,
      title: options.title,
      customTitle: options.customTitle,
      thumbnail: options.thumbnail,
      duration: options.duration,
      format: options.format,
      quality: options.quality,
      qualityLabel: options.qualityLabel,
      codec: options.codec,
      clipStart: options.clipStart,
      clipEnd: options.clipEnd,
      splitChapters: options.splitChapters,
      subtitleLang: options.subtitleLang,
      outputSubdir: options.outputSubdir,
      folderName: options.outputSubdir,
      status: 'pending',
      progress: 0,
      createdAt: Date.now()
    };

    setTasks((prev) => [newTask, ...prev]);
    const liveT = translations[settingsRef.current.language || 'en'];
    showToast(liveT.app.addedToQueue, 'success');
    setCurrentTab('queue');
    if (walkthroughOpen && WALKTHROUGH_STEPS[walkthroughStep] === 'analyzer-download') {
      setWalkthroughSampleTaskId(newTask.id);
      const queueIdx = WALKTHROUGH_STEPS.indexOf('queue-wait');
      if (queueIdx >= 0) setWalkthroughStep(queueIdx);
    }
  };

  const handleAddPlaylistDownloads = (options: {
    entries: { url: string; title: string; thumbnail?: string; duration?: number; format?: DownloadFormat; channel?: string; playlistIndex?: number }[];
    playlistTotal?: number;
    format: DownloadFormat;
    quality: VideoQuality;
    qualityLabel?: string;
    codec: VideoCodec;
    subtitleLang?: string;
    outputSubdir: string;
  }) => {
    if (options.entries.length === 0) return;
    const baseTime = Date.now();
    const newTasks: DownloadTask[] = options.entries.map((entry, idx) => {
      const entryFormat = entry.format ?? options.format;
      const trackNumber = entry.playlistIndex ?? (idx + 1);
      return {
        id: `${baseTime}_${idx}_${Math.random().toString(36).slice(2, 9)}`,
        url: entry.url,
        title: entry.title,
        thumbnail: entry.thumbnail || '',
        duration: entry.duration,
        channel: entry.channel,
        playlistIndex: trackNumber,
        format: entryFormat,
        quality: entryFormat === 'audio' ? 'best' : options.quality,
        qualityLabel: entryFormat === 'audio' ? undefined : options.qualityLabel,
        codec: options.codec,
        subtitleLang: entryFormat === 'video' ? options.subtitleLang : undefined,
        outputSubdir: options.outputSubdir,
        folderName: options.outputSubdir,
        status: 'pending',
        progress: 0,
        createdAt: baseTime + idx
      };
    });

    setTasks((prev) => [...newTasks, ...prev]);
    const liveT = translations[settingsRef.current.language || 'es'];
    showToast(liveT.analyzer.playlistAddedToQueue(newTasks.length), 'success');
    setCurrentTab('queue');
  };

  const handleAddBatchDownloads = (options: {
    urls: string[];
    format: DownloadFormat;
    quality: VideoQuality;
    codec: VideoCodec;
  }) => {
    if (options.urls.length === 0) return;
    const baseTime = Date.now();
    const newTasks: DownloadTask[] = options.urls.map((url, idx) => ({
      id: `${baseTime}_batch_${idx}_${Math.random().toString(36).slice(2, 8)}`,
      url,
      title: deriveFallbackTitleFromUrl(url, idx),
      thumbnail: '',
      format: options.format,
      quality: options.quality,
      codec: options.codec,
      status: 'pending',
      progress: 0,
      createdAt: baseTime + idx
    }));

    setTasks((prev) => [...newTasks, ...prev]);
    const liveT = translations[settingsRef.current.language || 'es'];
    showToast(liveT.analyzer.batchAddedToast(newTasks.length), 'success');
    setCurrentTab('queue');
  };

  const handleCancelTask = useCallback((taskId: string) => {
    runningTaskIdsRef.current.delete(taskId);
    emaTrackerRef.current.remove(taskId);
    setTasks((prev) =>
      prev.map((t) =>
        t.id === taskId
          ? { ...t, status: 'cancelled', stage: undefined, speed: undefined, eta: undefined }
          : t
      )
    );
    PlatformService.cancelDownload(taskId).catch(() => {});
  }, []);

  const handlePauseTask = useCallback((taskId: string) => {
    const existing = tasksRef.current.find((t) => t.id === taskId);
    if (!existing || (existing.status !== 'downloading' && existing.status !== 'pending')) return;
    runningTaskIdsRef.current.delete(taskId);
    emaTrackerRef.current.remove(taskId);
    setTasks((prev) =>
      prev.map((t) =>
        t.id === taskId
          ? { ...t, status: 'paused', stage: undefined, speed: undefined, eta: undefined }
          : t
      )
    );
    if (existing.status === 'downloading') {
      PlatformService.pauseDownload(taskId).catch(() => {});
    }
  }, []);

  const handleResumeTask = useCallback((taskId: string) => {
    runningTaskIdsRef.current.delete(taskId);
    emaTrackerRef.current.remove(taskId);
    setTasks((prev) =>
      prev.map((t) =>
        t.id === taskId && t.status === 'paused'
          ? { ...t, status: 'pending', error: undefined, stage: undefined, speed: undefined, eta: undefined }
          : t
      )
    );
  }, []);

  const handlePauseAllTasks = useCallback(() => {
    const downloadingIds: string[] = [];
    setTasks((prev) =>
      prev.map((t) => {
        if (t.status === 'downloading' && t.stage !== 'merging') {
          downloadingIds.push(t.id);
          runningTaskIdsRef.current.delete(t.id);
          emaTrackerRef.current.remove(t.id);
          return { ...t, status: 'paused', stage: undefined, speed: undefined, eta: undefined };
        }
        if (t.status === 'pending') {
          runningTaskIdsRef.current.delete(t.id);
          emaTrackerRef.current.remove(t.id);
          return { ...t, status: 'paused', stage: undefined, speed: undefined, eta: undefined };
        }
        return t;
      })
    );
    downloadingIds.forEach((id) => {
      PlatformService.pauseDownload(id).catch(() => {});
    });
  }, []);

  const handleResumeAllTasks = useCallback(() => {
    setTasks((prev) =>
      prev.map((t) =>
        t.status === 'paused'
          ? { ...t, status: 'pending', error: undefined, stage: undefined, speed: undefined, eta: undefined }
          : t
      )
    );
  }, []);

  const handleCancelAllTasks = useCallback(() => {
    const toCancelIds: string[] = [];
    setTasks((prev) =>
      prev.map((t) => {
        if (t.status === 'downloading' || t.status === 'pending' || t.status === 'paused') {
          toCancelIds.push(t.id);
          runningTaskIdsRef.current.delete(t.id);
          emaTrackerRef.current.remove(t.id);
          return { ...t, status: 'cancelled', stage: undefined, speed: undefined, eta: undefined };
        }
        return t;
      })
    );
    toCancelIds.forEach((id) => {
      PlatformService.cancelDownload(id).catch(() => {});
    });
  }, []);

  const handleSignInForSite = useCallback(
    async (target: AuthPromptTarget, onAfterSignIn?: () => void) => {
      if (signingInSite) return;
      setSigningInSite(true);
      const lang = settingsRef.current.language || 'en';
      const cs = CUSTOM_SETTINGS_I18N[lang] || CUSTOM_SETTINGS_I18N.en;
      try {
        const status = await PlatformService.signInSite(target.loginUrl, target.domain);
        const connected = status.sites.some((s) => s.domain === target.domain);
        if (connected || status.cookiesFile) {
          showToast(cs.siteSignedInToast(target.label), 'success');
          onAfterSignIn?.();
        }
      } catch (err) {
        showToast(localizeAppError(err, lang), 'error');
      } finally {
        setSigningInSite(false);
      }
    },
    [signingInSite, showToast]
  );

  const handleRetryTask = useCallback((taskId: string) => {
    runningTaskIdsRef.current.delete(taskId);
    emaTrackerRef.current.remove(taskId);
    setTasks((prev) =>
      prev.map((t) =>
        t.id === taskId
          ? {
              ...t,
              status: 'pending',
              progress: 0,
              error: undefined,
              stage: undefined,
              speed: undefined,
              eta: undefined
            }
          : t
      )
    );
  }, []);

  const handleRemoveTask = useCallback((taskId: string) => {
    const existing = tasksRef.current.find((t) => t.id === taskId);
    runningTaskIdsRef.current.delete(taskId);
    emaTrackerRef.current.remove(taskId);
    if (existing?.status === 'downloading') {
      PlatformService.cancelDownload(taskId).catch(() => {});
    }
    setTasks((prev) => prev.filter((t) => t.id !== taskId));
  }, []);

  const handleMoveTaskToTop = useCallback((taskId: string) => {
    setTasks((prev) => movePendingTaskToTop(prev, taskId));
  }, []);

  const handleMoveTaskUp = useCallback((taskId: string) => {
    setTasks((prev) => movePendingTaskStep(prev, taskId, -1));
  }, []);

  const handleMoveTaskDown = useCallback((taskId: string) => {
    setTasks((prev) => movePendingTaskStep(prev, taskId, 1));
  }, []);

  const isShuffleRef = useRef(isShuffle);
  isShuffleRef.current = isShuffle;
  const playbackHistoryRef = useRef<DownloadTask[]>([]);
  const playbackForwardRef = useRef<DownloadTask[]>([]);

  const pushPlaybackHistory = useCallback((task: DownloadTask) => {
    const history = playbackHistoryRef.current;
    const last = history[history.length - 1];
    if (
      last &&
      (last.id === task.id || (task.filePath && last.filePath === task.filePath))
    ) {
      return;
    }
    history.push(task);
    if (history.length > 50) {
      history.shift();
    }
  }, []);

  const pickNextShuffleTrack = useCallback(
    (playlist: DownloadTask[], currentTask: DownloadTask): DownloadTask | null => {
      const taskKey = (t: DownloadTask) => t.filePath || t.id;
      const currentKey = taskKey(currentTask);
      const playedKeys = new Set<string>([currentKey]);
      for (const h of playbackHistoryRef.current) {
        playedKeys.add(taskKey(h));
      }
      const unplayed = playlist.filter((item) => !playedKeys.has(taskKey(item)));
      if (unplayed.length > 0) {
        return unplayed[Math.floor(Math.random() * unplayed.length)];
      }
      const fallback = playlist.filter((item) => taskKey(item) !== currentKey);
      if (fallback.length > 0) {
        return fallback[Math.floor(Math.random() * fallback.length)];
      }
      return null;
    },
    []
  );

  const navigatePlaybackTrack = useCallback((delta: -1 | 1) => {
    setPlaybackSession((prev) => {
      if (!prev || prev.playlist.length <= 1) return prev;
      let target: DownloadTask | null = null;
      if (delta === -1) {
        while (playbackHistoryRef.current.length > 0) {
          const candidate = playbackHistoryRef.current.pop()!;
          const isSameAsCurrent =
            candidate.id === prev.task.id ||
            (prev.task.filePath && candidate.filePath === prev.task.filePath);
          if (isSameAsCurrent) continue;
          const matchInPlaylist = prev.playlist.find(
            (item) =>
              item.id === candidate.id ||
              (candidate.filePath && item.filePath === candidate.filePath)
          );
          if (matchInPlaylist) {
            target = matchInPlaylist;
            break;
          }
        }
        if (target) {
          playbackForwardRef.current.push(prev.task);
        } else {
          if (isShuffleRef.current) {
            const el = sharedVideoRef.current;
            if (el) el.currentTime = 0;
            return prev;
          }
          target = getAdjacentTask(prev.playlist, prev.task, -1);
          if (target) {
            playbackForwardRef.current.push(prev.task);
          }
        }
      } else {
        while (playbackForwardRef.current.length > 0) {
          const candidate = playbackForwardRef.current.pop()!;
          const isSameAsCurrent =
            candidate.id === prev.task.id ||
            (prev.task.filePath && candidate.filePath === prev.task.filePath);
          if (isSameAsCurrent) continue;
          const matchInPlaylist = prev.playlist.find(
            (item) =>
              item.id === candidate.id ||
              (candidate.filePath && item.filePath === candidate.filePath)
          );
          if (matchInPlaylist) {
            target = matchInPlaylist;
            break;
          }
        }
        if (!target && isShuffleRef.current) {
          target = pickNextShuffleTrack(prev.playlist, prev.task);
        }
        if (!target) {
          target = getAdjacentTask(prev.playlist, prev.task, 1);
        }
        if (target) {
          pushPlaybackHistory(prev.task);
        }
      }
      if (!target) return prev;
      return {
        ...prev,
        task: target,
        skipResumePrompt: true
      };
    });
  }, [pushPlaybackHistory, pickNextShuffleTrack]);

  const hasActivePlayback = Boolean(playbackSession);
  useEffect(() => {
    PlatformService.setMediaNavShortcutsEnabled(hasActivePlayback).catch(() => {});
  }, [hasActivePlayback]);

  useEffect(() => {
    const unlisten = PlatformService.listenGlobalMediaNav({
      onPrevious: () => navigatePlaybackTrack(-1),
      onNext: () => navigatePlaybackTrack(1),
    });
    return () => {
      unlisten();
      PlatformService.setMediaNavShortcutsEnabled(false).catch(() => {});
    };
  }, [navigatePlaybackTrack]);

  const handleClearCompleted = () => {
    setTasks((prev) => prev.filter((t) => t.status !== 'completed'));
    const liveT = translations[settingsRef.current.language || 'es'];
    showToast(liveT.app.clearedCompleted, 'success');
  };

  const handleClearCancelled = () => {
    setTasks((prev) => prev.filter((t) => t.status !== 'cancelled'));
    const liveT = translations[settingsRef.current.language || 'es'];
    showToast(liveT.app.clearedCancelled, 'success');
  };

  const handleOpenLocation = (filePath?: string) => {
    const targetPath = filePath || settings.downloadPath;
    PlatformService.shareOrOpenFile(targetPath).catch((err) => {
      const liveT = translations[settingsRef.current.language || 'es'];
      showToast(extractRawErrorMessage(err, liveT.common.openFolder), 'error');
    });
  };

  const handlePlayMedia = (task: DownloadTask, playlist?: DownloadTask[], openLyrics = false) => {
    const list = playlist && playlist.length > 0 ? playlist : [task];
    const viewMode = task.format === 'audio' && task.filePath ? 'bar' : 'modal';
    playbackForwardRef.current = [];
    setPlaybackSession((prev) => {
      const sameUnchangedTrack =
        Boolean(prev) &&
        prev!.task.filePath === task.filePath &&
        prev!.task.totalBytes === task.totalBytes &&
        prev!.task.createdAt === task.createdAt;
      return {
        task,
        playlist: list,
        viewMode,
        skipResumePrompt: false,
        streamNonce: sameUnchangedTrack ? prev!.streamNonce : Date.now()
      };
    });
    if (openLyrics && task.filePath) {
      if (document.pictureInPictureElement) {
        document.exitPictureInPicture?.().catch(() => {});
      }
      setLyricsOpen(true);
    }
  };

  const walkthroughSampleTask = useMemo(() => {
    if (walkthroughSampleTaskId) {
      return tasks.find((t) => t.id === walkthroughSampleTaskId) ?? null;
    }
    return tasks.find((t) => t.url.includes('eHHQaoEW30Q')) ?? null;
  }, [tasks, walkthroughSampleTaskId]);

  const walkthroughQueueStatus: 'idle' | 'downloading' | 'completed' | 'error' =
    !walkthroughSampleTask
      ? 'idle'
      : walkthroughSampleTask.status === 'completed'
        ? 'completed'
        : walkthroughSampleTask.status === 'error' || walkthroughSampleTask.status === 'cancelled'
          ? 'error'
          : 'downloading';

  const walkthroughQueueProgress = walkthroughSampleTask?.progress ?? 0;

  const markWalkthroughDone = useCallback(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.walkthroughDone, '1');
    } catch {
      // ignore
    }
  }, []);

  const dismissWalkthrough = useCallback(() => {
    markWalkthroughDone();
    setWalkthroughOpen(false);
  }, [markWalkthroughDone]);

  const finishWalkthrough = useCallback(() => {
    markWalkthroughDone();
    setWalkthroughOpen(false);
    setCurrentTab('library');
    const sample = walkthroughSampleTask;
    if (sample && sample.status === 'completed' && sample.filePath) {
      handlePlayMedia(sample, [sample]);
    }
  }, [markWalkthroughDone, walkthroughSampleTask]);

  const triggerWalkthroughSampleLoad = useCallback(async () => {
    setCurrentTab('analyzer');
    setWalkthroughLoadError(false);
    try {
      await handleSearch(WALKTHROUGH_SAMPLE_URL, { noPlaylist: true });
    } catch {
      setWalkthroughLoadError(true);
    }
  }, []);

  useEffect(() => {
    if (!walkthroughOpen) return;
    const stepId = WALKTHROUGH_STEPS[walkthroughStep];
    if (stepId === 'analyzer-load') {
      if (metadata && currentUrl.includes('eHHQaoEW30Q') && !isLoading) {
        const formatIdx = WALKTHROUGH_STEPS.indexOf('analyzer-format');
        if (formatIdx >= 0) setWalkthroughStep(formatIdx);
        return;
      }
      if (!walkthroughLoadStartedRef.current && !isLoading) {
        walkthroughLoadStartedRef.current = true;
        void triggerWalkthroughSampleLoad();
      }
    }
  }, [walkthroughOpen, walkthroughStep, metadata, currentUrl, isLoading, triggerWalkthroughSampleLoad]);

  const handleTrackEnded = useCallback(() => {
    if (repeatMode === 'one') {
      const el = sharedVideoRef.current;
      if (el) {
        el.currentTime = 0;
        el.play().catch(() => {});
      }
      return;
    }

    setPlaybackSession((prev) => {
      if (!prev || prev.playlist.length <= 1) return prev;
      const currentIdx = prev.playlist.findIndex(
        (item) =>
          item.id === prev.task.id ||
          (prev.task.filePath && item.filePath === prev.task.filePath)
      );
      if (prev.viewMode === 'bar') {
        const atLast = currentIdx === prev.playlist.length - 1;
        if (repeatMode === 'off' && !isShuffle && atLast) {
          return prev;
        }
      }
      let nextTask: DownloadTask | null = null;
      while (playbackForwardRef.current.length > 0) {
        const candidate = playbackForwardRef.current.pop()!;
        const isSameAsCurrent =
          candidate.id === prev.task.id ||
          (prev.task.filePath && candidate.filePath === prev.task.filePath);
        if (isSameAsCurrent) continue;
        const matchInPlaylist = prev.playlist.find(
          (item) =>
            item.id === candidate.id ||
            (candidate.filePath && item.filePath === candidate.filePath)
        );
        if (matchInPlaylist) {
          nextTask = matchInPlaylist;
          break;
        }
      }
      if (!nextTask && isShuffle && prev.playlist.length > 1) {
        nextTask = pickNextShuffleTrack(prev.playlist, prev.task);
      }
      if (!nextTask) {
        nextTask = getAdjacentTask(prev.playlist, prev.task, 1);
      }
      if (!nextTask) return prev;
      pushPlaybackHistory(prev.task);
      return {
        ...prev,
        task: nextTask,
        skipResumePrompt: true
      };
    });
  }, [repeatMode, isShuffle, pushPlaybackHistory, pickNextShuffleTrack]);

  const [, setQueueTick] = useState(0);
  useEffect(() => {
    if (activeDownloadCount === 0) return;
    const id = setInterval(() => {
      setQueueTick((n) => (n + 1) % 10000);
    }, 1000);
    return () => clearInterval(id);
  }, [activeDownloadCount]);

  const activeLanguage: Language = normalizeLanguage(settings.language);
  const activeT = translations[activeLanguage];
  const activeDownloading = tasks.filter((t) => t.status === 'downloading');
  const queueMetrics = emaTrackerRef.current.getStabilizedQueueMetrics(tasks);
  const globalSpeed =
    queueMetrics.formattedSpeed ||
    activeDownloading.find((t) => t.speed)?.speed ||
    (activeDownloading.length > 0 ? activeT.common.downloading : '0.0 MB/s');
  const globalEta =
    queueMetrics.formattedEta ||
    activeDownloading.find((t) => t.eta)?.eta ||
    (activeDownloading.length > 0 ? activeT.common.calculating : '--:--');
  const pendingCount = tasks.filter((t) => t.status === 'downloading' || t.status === 'pending').length;
  const completedKey = tasks
    .filter((t) => t.status === 'completed')
    .map((t) => `${t.id}:${t.filePath || ''}:${t.title}`)
    .join('|');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const completedTasks = useMemo(() => tasks.filter((t) => t.status === 'completed'), [completedKey]);

  const handleChangeLanguage = useCallback((lang: Language) => {
    handleSaveSettings({ ...settingsRef.current, language: lang });
  }, []);

  const handleSelectTheme = (nextTheme: ThemeMode) => {
    document.body.classList.add('theme-transition');
    if (themeTimerRef.current) {
      clearTimeout(themeTimerRef.current);
    }
    themeTimerRef.current = setTimeout(() => {
      document.body.classList.remove('theme-transition');
      themeTimerRef.current = null;
    }, 380);
    handleSaveSettings({ ...settingsRef.current, theme: nextTheme });
  };

  return (
    <LanguageProvider language={activeLanguage} onChangeLanguage={handleChangeLanguage}>
      <div className="h-screen w-screen bg-[var(--bg-app)] text-[var(--text-primary)] flex flex-col overflow-hidden select-none font-sans">
        {/* Zoom HUD */}
        {zoomHudVisible && (
          <div className="fixed top-14 left-1/2 -translate-x-1/2 z-50 animate-fade-in">
            <button
              type="button"
              onClick={() => updateUiZoom(DEFAULT_UI_ZOOM)}
              title="Reset zoom (Ctrl+0)"
              className="px-3 py-1 rounded-full bg-[var(--bg-card)] border border-[var(--border-subtle)] shadow-2xl text-xs font-mono font-semibold text-[var(--text-primary)] hover:border-rose-500/50 transition-colors"
            >
              {Math.round(uiZoom * 100)}%
            </button>
          </div>
        )}

        {/* Toast Notification Stack */}
        <ToastStack
          toasts={toasts}
          onDismiss={dismissToast}
          onClearAll={clearAllToasts}
          onPauseChange={handleToastPauseChange}
        />

        {/* Modern Compact Custom Title Bar */}
        <TopNavbar
          platform={platform}
          globalSpeed={globalSpeed}
          theme={activeThemeMode}
          onSelectTheme={handleSelectTheme}
        />

        {/* Main Workspace Layout */}
        <div className="flex-1 flex overflow-hidden">
          {/* Navigation Sidebar */}
          <Sidebar
            currentTab={currentTab}
            onSelectTab={(tab) => {
              setCurrentTab(tab);
              if (lyricsOpen) closeLyrics();
            }}
            queueCount={pendingCount}
            engineStatus={engineStatus}
          />

          {/* Dynamic Viewport Container */}
          <div className="flex-1 relative overflow-hidden flex flex-col">
          <main className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 relative">
            <div className="max-w-6xl mx-auto">
              {currentTab === 'analyzer' && (
                <AnalyzerView
                  metadata={metadata}
                  currentUrl={currentUrl}
                  isLoading={isLoading}
                  onSearch={handleSearch}
                  onAddDownload={handleAddDownload}
                  onAddPlaylistDownloads={handleAddPlaylistDownloads}
                  onAddBatchDownloads={handleAddBatchDownloads}
                  cookiesBrowser={settings.cookiesBrowser}
                  cookiesFile={settings.cookiesFile}
                  downloadPath={settings.downloadPath}
                  onUpdatePath={(path) => handleSaveSettings({ ...settings, downloadPath: path })}
                  format={persistedFormat}
                  onFormatChange={setPersistedFormat}
                  quality={persistedQuality}
                  onQualityChange={setPersistedQuality}
                  codec={persistedCodec}
                  onCodecChange={setPersistedCodec}
                  customTitle={customTitle}
                  onCustomTitleChange={setCustomTitle}
                  trimState={persistedTrim}
                  onTrimStateChange={setPersistedTrim}
                  authPrompt={analyzerAuthPrompt}
                  signingInSite={signingInSite}
                  onSignInForAuthPrompt={() => {
                    if (!analyzerAuthPrompt) return;
                    const retryUrl = analyzerAuthPrompt.url;
                    void handleSignInForSite(analyzerAuthPrompt.target, () => {
                      setAnalyzerAuthPrompt(null);
                      void handleSearch(retryUrl);
                    });
                  }}
                  onDismissAuthPrompt={() => setAnalyzerAuthPrompt(null)}
                />
              )}

              {currentTab === 'queue' && (
                <QueueView
                  tasks={tasks}
                  queueSpeed={globalSpeed}
                  queueEta={globalEta}
                  maxConcurrentDownloads={settings.maxConcurrentDownloads}
                  onClearCompleted={handleClearCompleted}
                  onClearCancelled={handleClearCancelled}
                  onCancelTask={handleCancelTask}
                  onPauseTask={handlePauseTask}
                  onResumeTask={handleResumeTask}
                  onCancelAllTasks={handleCancelAllTasks}
                  onPauseAllTasks={handlePauseAllTasks}
                  onResumeAllTasks={handleResumeAllTasks}
                  onRetryTask={handleRetryTask}
                  onRemoveTask={handleRemoveTask}
                  onMoveTaskToTop={handleMoveTaskToTop}
                  onMoveTaskUp={handleMoveTaskUp}
                  onMoveTaskDown={handleMoveTaskDown}
                  onOpenLocation={handleOpenLocation}
                  onPlayMedia={handlePlayMedia}
                  onGoToAnalyzer={() => setCurrentTab('analyzer')}
                  onSignInAndRetry={(task, target) => {
                    void handleSignInForSite(target, () => handleRetryTask(task.id));
                  }}
                />
              )}

              {currentTab === 'library' && (
                <LibraryView
                  completedTasks={completedTasks}
                  downloadPath={settings.downloadPath}
                  onOpenLocation={handleOpenLocation}
                  onPlayMedia={handlePlayMedia}
                  onGoToAnalyzer={() => setCurrentTab('analyzer')}
                  onUpdatePath={(path) => handleSaveSettings({ ...settings, downloadPath: path })}
                  selectedPlaylistFolder={selectedLibraryPlaylist}
                  onSelectPlaylistFolder={setSelectedLibraryPlaylist}
                  selectedCustomId={selectedLibraryCustomId}
                  onSelectCustomId={setSelectedLibraryCustomId}
                  onFileDeleted={(deletedPath) => {
                    const norm = normalizeMediaPathKey(deletedPath);
                    setTasks((prev) =>
                      prev.filter((t) => !t.filePath || normalizeMediaPathKey(t.filePath) !== norm)
                    );
                    setPlaybackSession((prev) => {
                      if (!prev) return null;
                      const isCurrent = prev.task.filePath && normalizeMediaPathKey(prev.task.filePath) === norm;
                      if (isCurrent) return null;
                      return {
                        ...prev,
                        playlist: prev.playlist.filter(
                          (t) => !t.filePath || normalizeMediaPathKey(t.filePath) !== norm
                        )
                      };
                    });
                  }}
                />
              )}

              {currentTab === 'settings' && (
                <Suspense fallback={null}>
                  <SettingsView
                    settings={settings}
                    theme={activeThemeMode}
                    resolvedTheme={resolvedTheme}
                    onSelectTheme={handleSelectTheme}
                    onSave={handleSaveSettings}
                    onShowToast={showToast}
                    onEngineUpdated={refreshEngineStatus}
                    onStartWalkthrough={() => {
                      walkthroughLoadStartedRef.current = false;
                      setWalkthroughLoadError(false);
                      setWalkthroughSampleTaskId(null);
                      setWalkthroughStep(0);
                      setWalkthroughOpen(true);
                    }}
                  />
                </Suspense>
              )}

              {currentTab === 'about' && (
                <Suspense fallback={null}>
                  <AboutView />
                </Suspense>
              )}
            </div>
          </main>
          {lyricsActive && playbackSession && (
            <Suspense fallback={null}>
              <LyricsStage
                ref={lyricsStageRef}
                track={playbackSession.task}
                videoRef={sharedVideoRef}
                resumePromptTime={resumeBridge?.promptTime ?? null}
                onPrevious={
                  playbackSession.playlist.length > 1
                    ? () => navigatePlaybackTrack(-1)
                    : undefined
                }
                onNext={
                  playbackSession.playlist.length > 1
                    ? () => navigatePlaybackTrack(1)
                    : undefined
                }
                onClose={closeLyrics}
                onSwitchToVideo={
                  playbackSession.task.format === 'video'
                    ? (wasFullscreen) => {
                        setLyricsOpen(false);
                        setPlaybackSession((prev) =>
                          prev ? { ...prev, viewMode: 'modal' } : null
                        );
                        if (wasFullscreen) {
                          requestAnimationFrame(() => {
                            mediaEnterFullscreenRef.current?.();
                          });
                        } else if (document.fullscreenElement) {
                          document.exitFullscreen().catch(() => {});
                        }
                      }
                    : undefined
                }
              />
            </Suspense>
          )}
          </div>
        </div>

        {/* Bottom Docked Audio / Minimized Video Control Bar (shares live <video> for 0ms gap) */}
        {playbackSession && playbackSession.viewMode === 'bar' && (
          <AudioPlayerBar
            task={playbackSession.task}
            playlist={playbackSession.playlist}
            videoRef={sharedVideoRef}
            resumeBridge={resumeBridge}
            isShuffle={isShuffle}
            onToggleShuffle={() => setIsShuffle((s) => !s)}
            repeatMode={repeatMode}
            onCycleRepeat={() =>
              setRepeatMode((r) => (r === 'off' ? 'all' : r === 'all' ? 'one' : 'off'))
            }
            onSelectTask={(nextTask) =>
              setPlaybackSession((prev) => {
                if (!prev) return null;
                playbackForwardRef.current = [];
                pushPlaybackHistory(prev.task);
                return {
                  ...prev,
                  task: nextTask,
                  skipResumePrompt: false
                };
              })
            }
            onPrevious={() => navigatePlaybackTrack(-1)}
            onNext={() => navigatePlaybackTrack(1)}
            onMaximize={() => {
              const wasLyricsOpen = lyricsOpen;
              if (lyricsStageRef.current && document.fullscreenElement === lyricsStageRef.current) {
                document.exitFullscreen?.().catch(() => {});
              }
              setPlaybackSession((prev) =>
                prev
                  ? {
                      ...prev,
                      viewMode: 'modal'
                    }
                  : null
              );
              if (wasLyricsOpen) {
                requestAnimationFrame(() => {
                  mediaEnterFullscreenRef.current?.();
                });
              }
            }}
            onClose={() => {
              playbackHistoryRef.current = [];
              playbackForwardRef.current = [];
              setResumeBridge(null);
              setPlaybackSession(null);
            }}
            onOpenLocation={(path) => path && PlatformService.shareOrOpenFile(path)}
            lyricsOpen={lyricsOpen}
            onToggleLyrics={() => {
              if (lyricsOpen) {
                closeLyrics();
              } else {
                if (document.pictureInPictureElement) {
                  document.exitPictureInPicture?.().catch(() => {});
                }
                setLyricsOpen(true);
              }
            }}
          />
        )}

        {/* Persistent In-App Media Stage (CSS-hidden when minimized to bar so audio never pauses) */}
        {playbackSession && (
          <MediaModal
            task={playbackSession.task}
            playlist={playbackSession.playlist}
            isMinimizedToBar={playbackSession.viewMode === 'bar'}
            initialShowLyrics={lyricsOpen}
            onLyricsModeChange={(active) => setLyricsOpen(active)}
            streamNonce={playbackSession.streamNonce}
            sharedVideoRef={sharedVideoRef}
            enterFullscreenRef={mediaEnterFullscreenRef}
            skipResumePrompt={playbackSession.skipResumePrompt}
            resumePlayback={settings.resumePlayback ?? 'non-music'}
            onResumePromptChange={setResumeBridge}
            onSelectTask={(nextTask) =>
              setPlaybackSession((prev) => {
                if (!prev) return null;
                playbackForwardRef.current = [];
                pushPlaybackHistory(prev.task);
                return {
                  ...prev,
                  task: nextTask,
                  skipResumePrompt: false
                };
              })
            }
            onPrevious={() => navigatePlaybackTrack(-1)}
            onNext={() => navigatePlaybackTrack(1)}
            onTrackEnded={handleTrackEnded}
            onMinimizeToBar={() =>
              setPlaybackSession((prev) =>
                prev
                  ? {
                      ...prev,
                      viewMode: 'bar'
                    }
                  : null
              )
            }
            onCloseCompletely={() => {
              playbackHistoryRef.current = [];
              playbackForwardRef.current = [];
              setResumeBridge(null);
              setPlaybackSession(null);
            }}
            onPlayInSystem={(path) => {
              if (path) {
                PlatformService.playFile(path).catch((err) => {
                  const liveT = translations[settingsRef.current.language || 'es'];
                  showToast(extractRawErrorMessage(err, liveT.app.downloadStartError), 'error');
                });
              }
            }}
            onOpenLocation={(path) => path && PlatformService.shareOrOpenFile(path)}
          />
        )}
        <WelcomeWalkthrough
          open={walkthroughOpen}
          stepIndex={walkthroughStep}
          language={normalizeLanguage(settings.language)}
          onChangeLanguage={(lang) => handleSaveSettings({ ...settings, language: lang })}
          analyzerLoading={isLoading}
          analyzerLoadError={walkthroughLoadError}
          queueDownloadStatus={walkthroughQueueStatus}
          queueDownloadProgress={walkthroughQueueProgress}
          onStepChange={(nextIdx) => {
            const clamped = Math.max(0, Math.min(WALKTHROUGH_STEPS.length - 1, nextIdx));
            const nextStepId = WALKTHROUGH_STEPS[clamped];
            const targetTab = getWalkthroughStepTab(nextStepId);
            if (targetTab) setCurrentTab(targetTab);
            if (nextStepId === 'analyzer-load') {
              walkthroughLoadStartedRef.current = false;
              setWalkthroughLoadError(false);
            }
            setWalkthroughStep(clamped);
          }}
          onDismiss={dismissWalkthrough}
          onFinish={finishWalkthrough}
          onRetryLoadSample={() => {
            walkthroughLoadStartedRef.current = false;
            setWalkthroughLoadError(false);
            void triggerWalkthroughSampleLoad();
          }}
        />
      </div>
    </LanguageProvider>
  );
};

export default App;
