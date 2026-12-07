import React, { useState, useEffect, useRef, useCallback, useMemo, Suspense } from 'react';
import { TopNavbar } from './components/TopNavbar';
import { Sidebar } from './components/Sidebar';
import { AnalyzerView } from './components/AnalyzerView';
import { QueueView } from './components/QueueView';
import { LibraryView } from './components/LibraryView';
import { MediaModal } from './components/MediaModal';
import { AudioPlayerBar, RepeatMode } from './components/AudioPlayerBar';
import { ResumePromptBridge } from './components/CustomVideoPlayer';

const SettingsView = React.lazy(() =>
  import('./components/SettingsView').then((m) => ({ default: m.SettingsView }))
);
const AboutView = React.lazy(() =>
  import('./components/AboutView').then((m) => ({ default: m.AboutView }))
);
const LyricsStage = React.lazy(() =>
  import('./components/LyricsStage').then((m) => ({ default: m.LyricsStage }))
);
import { PlatformService, DownloadProgressEvent, EngineStatusInfo } from './services/platform';
import { DownloadEmaTracker } from './utils/downloadEma';
import { saveMediaIsMusic } from './utils/playbackProgress';
import { getAdjacentTask } from './utils/playerNavigation';
import { LanguageProvider } from './i18n/LanguageContext';
import { translations } from './i18n/translations';
import { getNextTheme, normalizeThemeMode, resolveTheme, ResolvedTheme } from './utils/theme';
import { joinDownloadPath } from './utils/playlist';
import { deriveFallbackTitleFromUrl } from './utils/batchUrls';
import { movePendingTaskStep, movePendingTaskToTop } from './utils/queueOrder';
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
} from './types';
import { CheckCircle2, AlertTriangle, X } from 'lucide-react';
import { STORAGE_KEYS } from './utils/storageKeys';
import {
  DEFAULT_SERVER_URL,
  DEFAULT_VIDEO_CODEC,
  MAX_PERSISTED_QUEUE_TASKS,
} from './constants/app';

const SETTINGS_STORAGE_KEY = STORAGE_KEYS.settings;
const QUEUE_STORAGE_KEY = STORAGE_KEYS.queueTasks;

function extractErrorMessage(err: unknown, fallback: string): string {
  if (typeof err === 'string' && err.trim()) {
    return err.trim();
  }
  if (err && typeof err === 'object' && 'message' in err) {
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === 'string' && msg.trim()) {
      return msg.trim();
    }
  }
  return fallback;
}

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
  language: 'es',
  downloadPath: '',
  serverUrl: DEFAULT_SERVER_URL,
  autoOpenFolder: true,
  defaultFormat: 'video',
  defaultQuality: 'best',
  defaultCodec: DEFAULT_VIDEO_CODEC,
  defaultProfile: 'best',
  maxConcurrentDownloads: 5,
  speedLimit: 'unlimited',
  embedMetadata: true,
  embedThumbnails: true,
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
  const [toast, setToast] = useState<{ message: string; type: 'error' | 'success' } | null>(null);
  const [engineStatus, setEngineStatus] = useState<EngineStatusInfo | undefined>(undefined);

  // Persistent selections across tabs & editable title
  const [persistedFormat, setPersistedFormat] = useState<DownloadFormat | null>('video');
  const [persistedQuality, setPersistedQuality] = useState<VideoQuality | null>('best');
  const [persistedCodec, setPersistedCodec] = useState<VideoCodec>('VP9');
  const [customTitle, setCustomTitle] = useState<string>('');
  const [playbackSession, setPlaybackSession] = useState<{
    task: DownloadTask;
    playlist: DownloadTask[];
    viewMode: 'modal' | 'bar';
    skipResumePrompt?: boolean;
  } | null>(null);
  const [isShuffle, setIsShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState<RepeatMode>('off');
  const [resumeBridge, setResumeBridge] = useState<ResumePromptBridge | null>(null);
  const sharedVideoRef = useRef<HTMLVideoElement | null>(null);
  const [lyricsOpen, setLyricsOpen] = useState(false);
  const [selectedLibraryPlaylist, setSelectedLibraryPlaylist] = useState<string | null>(null);
  const [selectedLibraryCustomId, setSelectedLibraryCustomId] = useState<string | null>(null);
  const lyricsStageRef = useRef<HTMLDivElement | null>(null);
  const lyricsActive =
    lyricsOpen &&
    Boolean(playbackSession) &&
    playbackSession?.viewMode === 'bar' &&
    playbackSession?.task.format === 'audio';
  const closeLyrics = useCallback(() => {
    if (lyricsStageRef.current && document.fullscreenElement === lyricsStageRef.current) {
      document.exitFullscreen?.().catch(() => {});
    }
    setLyricsOpen(false);
  }, []);
  useEffect(() => {
    if (!playbackSession || playbackSession.task.format !== 'audio') closeLyrics();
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
          theme: normalizeThemeMode(parsed.theme)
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

  const runningTaskIdsRef = useRef<Set<string>>(new Set());
  const tasksRef = useRef<DownloadTask[]>(tasks);
  tasksRef.current = tasks;
  const settingsRef = useRef<AppSettings>(settings);
  const emaTrackerRef = useRef<DownloadEmaTracker>(new DownloadEmaTracker());
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const themeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((message: string, type: 'error' | 'success' = 'success') => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    setToast({ message, type });
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, type === 'error' ? 60_000 : 4500);
  }, []);

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(null);
  }, []);

  const refreshEngineStatus = useCallback(() => {
    PlatformService.getEngineStatus()
      .then((status) => setEngineStatus(status))
      .catch(() => {});
  }, []);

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
    document.documentElement.lang = settings.language || 'es';
    if (resolvedTheme === 'light') {
      document.body.classList.add('light-theme');
    } else {
      document.body.classList.remove('light-theme');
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
                  title: savedName || t.title
                }
              : t
          )
        );
        const liveT = translations[settingsRef.current.language || 'es'];
        showToast(liveT.app.downloadComplete, 'success');
      },
      onError: ({ taskId, error }) => {
        runningTaskIdsRef.current.delete(taskId);
        emaTrackerRef.current.remove(taskId);
        setTasks((prev) =>
          prev.map((t) =>
            t.id === taskId && t.status !== 'cancelled' && t.status !== 'paused'
              ? { ...t, status: 'error', error, stage: undefined, speed: undefined, eta: undefined }
              : t
          )
        );
        const liveT = translations[settingsRef.current.language || 'es'];
        showToast(liveT.app.downloadError(error), 'error');
      },
      onCancelled: ({ taskId }) => {
        runningTaskIdsRef.current.delete(taskId);
        emaTrackerRef.current.remove(taskId);
        setTasks((prev) =>
          prev.map((t) =>
            t.id === taskId
              ? { ...t, status: 'cancelled', stage: undefined, speed: undefined, eta: undefined }
              : t
          )
        );
      },
      onPaused: ({ taskId }) => {
        runningTaskIdsRef.current.delete(taskId);
        emaTrackerRef.current.remove(taskId);
        setTasks((prev) =>
          prev.map((t) =>
            t.id === taskId && t.status !== 'cancelled'
              ? { ...t, status: 'paused', stage: undefined, speed: undefined, eta: undefined }
              : t
          )
        );
      }
    });

    return () => {
      unsubEngine();
      unsub();
    };
  }, [applyTaskProgress, refreshEngineStatus, showToast]);

  const handleSearch = async (url: string, options?: { noPlaylist?: boolean }) => {
    setIsLoading(true);
    setCurrentUrl(url);

    try {
      const data = await PlatformService.fetchVideoInfo(url, settings.serverUrl, {
        ...options,
        cookiesBrowser: settingsRef.current.cookiesBrowser,
        cookiesFile: settingsRef.current.cookiesFile
      });
      setMetadata(data);
      setCustomTitle(data.title);

      // Apply default profile preference
      const profile = settings.defaultProfile || 'best';
      if (profile === 'audio') {
        setPersistedFormat('audio');
        setPersistedQuality('best');
      } else if (profile === 'best') {
        setPersistedFormat('video');
        setPersistedQuality('best');
      } else {
        setPersistedFormat(null);
        setPersistedQuality(null);
      }

      const liveT = translations[settingsRef.current.language || 'es'];
      if (data.isPlaylist && data.entries) {
        showToast(liveT.analyzer.playlistAnalyzeSuccess(data.entries.length), 'success');
      } else {
        showToast(liveT.app.analyzeSuccess, 'success');
      }
    } catch (err: unknown) {
      const liveT = translations[settingsRef.current.language || 'es'];
      showToast(extractErrorMessage(err, liveT.app.analyzeError), 'error');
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
          runningTaskIdsRef.current.delete(task.id);
          emaTrackerRef.current.completeTask(task.id);
          if (filePath && typeof isMusic === 'boolean') {
            saveMediaIsMusic(filePath, isMusic);
          }
          const savedName = filePath
            ? filePath.split(/[/\\]/).pop()?.replace(/\.[^/.]+$/, '')
            : undefined;
          setTasks((prev) =>
            prev.map((t) =>
              t.id === task.id
                ? {
                    ...t,
                    progress: 100,
                    status: 'completed',
                    stage: undefined,
                    speed: undefined,
                    eta: undefined,
                    filePath,
                    title: savedName || t.title
                  }
                : t
            )
          );
          const liveT = translations[settingsRef.current.language || 'es'];
          showToast(liveT.app.downloadCompleteNamed(task.title), 'success');
        },
        (error) => {
          runningTaskIdsRef.current.delete(task.id);
          emaTrackerRef.current.remove(task.id);
          setTasks((prev) =>
            prev.map((t) =>
              t.id === task.id && t.status !== 'cancelled' && t.status !== 'paused'
                ? { ...t, status: 'error', error, stage: undefined, speed: undefined, eta: undefined }
                : t
            )
          );
          const liveT = translations[settingsRef.current.language || 'es'];
          showToast(liveT.app.downloadErrorNamed(task.title, error), 'error');
        },
        settingsRef.current,
        () => {
          runningTaskIdsRef.current.delete(task.id);
          emaTrackerRef.current.remove(task.id);
          setTasks((prev) =>
            prev.map((t) =>
              t.id === task.id
                ? { ...t, status: 'cancelled', stage: undefined, speed: undefined, eta: undefined }
                : t
            )
          );
        },
        () => {
          runningTaskIdsRef.current.delete(task.id);
          emaTrackerRef.current.remove(task.id);
          setTasks((prev) =>
            prev.map((t) =>
              t.id === task.id && t.status !== 'cancelled'
                ? { ...t, status: 'paused', stage: undefined, speed: undefined, eta: undefined }
                : t
            )
          );
        }
      );
    } catch (err: unknown) {
      runningTaskIdsRef.current.delete(task.id);
      emaTrackerRef.current.remove(task.id);
      const current = tasksRef.current.find((t) => t.id === task.id);
      if (current?.status === 'cancelled' || current?.status === 'paused') return;
      const liveT = translations[settingsRef.current.language || 'es'];
      const msg = extractErrorMessage(err, liveT.app.downloadStartError);
      setTasks((prev) =>
        prev.map((t) =>
          t.id === task.id && t.status !== 'cancelled'
            ? { ...t, status: 'error', error: msg, stage: undefined, speed: undefined, eta: undefined }
            : t
        )
      );
      showToast(msg, 'error');
    }
  }, [applyTaskProgress, showToast]);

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
    const liveT = translations[settingsRef.current.language || 'es'];
    showToast(liveT.app.addedToQueue, 'success');
    setCurrentTab('queue');
  };

  const handleAddPlaylistDownloads = (options: {
    entries: { url: string; title: string; thumbnail?: string; duration?: number; format?: DownloadFormat; channel?: string }[];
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
      return {
        id: `${baseTime}_${idx}_${Math.random().toString(36).slice(2, 9)}`,
        url: entry.url,
        title: entry.title,
        thumbnail: entry.thumbnail || '',
        duration: entry.duration,
        channel: entry.channel,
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

  const navigatePlaybackTrack = useCallback((delta: -1 | 1) => {
    setPlaybackSession((prev) => {
      if (!prev || prev.playlist.length <= 1) return prev;
      let target: DownloadTask | null = null;
      if (delta === 1 && isShuffleRef.current) {
        const currentIdx = prev.playlist.findIndex(
          (item) =>
            item.id === prev.task.id ||
            (prev.task.filePath && item.filePath === prev.task.filePath)
        );
        const candidates = prev.playlist.filter((_, idx) => idx !== currentIdx);
        if (candidates.length > 0) {
          target = candidates[Math.floor(Math.random() * candidates.length)];
        }
      }
      if (!target) {
        target = getAdjacentTask(prev.playlist, prev.task, delta);
      }
      if (!target) return prev;
      return {
        ...prev,
        task: target,
        skipResumePrompt: true
      };
    });
  }, []);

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
      showToast(extractErrorMessage(err, liveT.common.openFolder), 'error');
    });
  };

  const handlePlayMedia = (task: DownloadTask, playlist?: DownloadTask[]) => {
    const list = playlist && playlist.length > 0 ? playlist : [task];
    const viewMode = task.format === 'audio' && task.filePath ? 'bar' : 'modal';
    setPlaybackSession({
      task,
      playlist: list,
      viewMode,
      skipResumePrompt: false
    });
  };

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
      if (isShuffle && prev.playlist.length > 1) {
        const candidates = prev.playlist.filter((_, idx) => idx !== currentIdx);
        if (candidates.length > 0) {
          nextTask = candidates[Math.floor(Math.random() * candidates.length)];
        }
      }
      if (!nextTask) {
        nextTask = getAdjacentTask(prev.playlist, prev.task, 1);
      }
      if (!nextTask) return prev;
      return {
        ...prev,
        task: nextTask,
        skipResumePrompt: true
      };
    });
  }, [repeatMode, isShuffle]);

  const [, setQueueTick] = useState(0);
  useEffect(() => {
    if (activeDownloadCount === 0) return;
    const id = setInterval(() => {
      setQueueTick((n) => (n + 1) % 10000);
    }, 1000);
    return () => clearInterval(id);
  }, [activeDownloadCount]);

  const activeLanguage: Language = settings.language || 'es';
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

  const handleToggleTheme = () => {
    document.body.classList.add('theme-transition');
    if (themeTimerRef.current) {
      clearTimeout(themeTimerRef.current);
    }
    themeTimerRef.current = setTimeout(() => {
      document.body.classList.remove('theme-transition');
      themeTimerRef.current = null;
    }, 380);
    const nextTheme = getNextTheme(normalizeThemeMode(settingsRef.current.theme));
    handleSaveSettings({ ...settingsRef.current, theme: nextTheme });
  };

  return (
    <LanguageProvider language={activeLanguage} onChangeLanguage={handleChangeLanguage}>
      <div className="h-screen w-screen bg-[var(--bg-app)] text-[var(--text-primary)] flex flex-col overflow-hidden select-none font-sans">
        {/* Toast Notification */}
        {toast && (
          <div className="fixed top-14 right-5 z-50 animate-slide-up max-w-[min(32rem,calc(100vw-2.5rem))]">
            <div
              className={`dark-surface flex items-start gap-3 px-4 py-2.5 rounded-xl shadow-2xl border backdrop-blur-xl ${
                toast.type === 'success'
                  ? 'bg-emerald-950/90 border-emerald-500/40 text-emerald-200'
                  : 'bg-rose-950/90 border-rose-500/40 text-rose-200'
              }`}
            >
              {toast.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              )}
              <span className="text-xs font-semibold break-words leading-relaxed min-w-0">
                {toast.message}
              </span>
              <button
                onClick={dismissToast}
                className="text-white/60 hover:text-white transition ml-2 shrink-0 mt-0.5"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Modern Compact Custom Title Bar */}
        <TopNavbar platform={platform} globalSpeed={globalSpeed} />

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
            theme={activeThemeMode}
            onToggleTheme={handleToggleTheme}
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
                    const norm = deletedPath.replace(/\\/g, '/').toLowerCase();
                    setTasks((prev) =>
                      prev.filter((t) => !t.filePath || t.filePath.replace(/\\/g, '/').toLowerCase() !== norm)
                    );
                    setPlaybackSession((prev) => {
                      if (!prev) return null;
                      const isCurrent = prev.task.filePath?.replace(/\\/g, '/').toLowerCase() === norm;
                      if (isCurrent) return null;
                      return {
                        ...prev,
                        playlist: prev.playlist.filter(
                          (t) => !t.filePath || t.filePath.replace(/\\/g, '/').toLowerCase() !== norm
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
                    onToggleTheme={handleToggleTheme}
                    onSave={handleSaveSettings}
                    platform={platform}
                    onShowToast={showToast}
                    onEngineUpdated={refreshEngineStatus}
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
                    ? () => {
                        const prev = getAdjacentTask(playbackSession.playlist, playbackSession.task, -1);
                        if (prev) setPlaybackSession((p) => (p ? { ...p, task: prev, skipResumePrompt: false } : null));
                      }
                    : undefined
                }
                onNext={
                  playbackSession.playlist.length > 1
                    ? () => {
                        const next = getAdjacentTask(playbackSession.playlist, playbackSession.task, 1);
                        if (next) setPlaybackSession((p) => (p ? { ...p, task: next, skipResumePrompt: false } : null));
                      }
                    : undefined
                }
                onClose={closeLyrics}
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
              setPlaybackSession((prev) =>
                prev
                  ? {
                      ...prev,
                      task: nextTask,
                      skipResumePrompt: false
                    }
                  : null
              )
            }
            onMaximize={() => {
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
            }}
            onClose={() => {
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
            sharedVideoRef={sharedVideoRef}
            skipResumePrompt={playbackSession.skipResumePrompt}
            resumePlayback={settings.resumePlayback ?? 'non-music'}
            onResumePromptChange={setResumeBridge}
            onSelectTask={(nextTask) =>
              setPlaybackSession((prev) =>
                prev
                  ? {
                      ...prev,
                      task: nextTask,
                      skipResumePrompt: false
                    }
                  : null
              )
            }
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
              setResumeBridge(null);
              setPlaybackSession(null);
            }}
            onPlayInSystem={(path) => {
              if (path) {
                PlatformService.playFile(path).catch((err) => {
                  const liveT = translations[settingsRef.current.language || 'es'];
                  showToast(extractErrorMessage(err, liveT.app.downloadStartError), 'error');
                });
              }
            }}
            onOpenLocation={(path) => path && PlatformService.shareOrOpenFile(path)}
          />
        )}
      </div>
    </LanguageProvider>
  );
};

export default App;
