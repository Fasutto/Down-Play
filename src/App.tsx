import React, { useState, useEffect, useRef, useCallback } from 'react';
import { TopNavbar } from './components/TopNavbar';
import { Sidebar } from './components/Sidebar';
import { AnalyzerView } from './components/AnalyzerView';
import { QueueView } from './components/QueueView';
import { LibraryView } from './components/LibraryView';
import { SettingsView } from './components/SettingsView';
import { AboutView } from './components/AboutView';
import { MediaModal } from './components/MediaModal';
import { PlatformService, DownloadProgressEvent } from './services/platform';
import { DownloadEmaTracker, computeQueueMetrics } from './utils/downloadEma';
import { LanguageProvider } from './i18n/LanguageContext';
import { translations } from './i18n/translations';
import { getNextTheme, normalizeThemeMode, resolveTheme, ResolvedTheme } from './utils/theme';
import { joinDownloadPath } from './utils/playlist';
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

const SETTINGS_STORAGE_KEY = 'yt_studio_settings';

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

const DEFAULT_SETTINGS: AppSettings = {
  theme: 'system',
  language: 'es',
  downloadPath: '',
  serverUrl: 'http://localhost:4000',
  autoOpenFolder: true,
  defaultFormat: 'video',
  defaultQuality: 'best',
  defaultCodec: 'H264',
  defaultProfile: 'best',
  maxConcurrentDownloads: 5,
  speedLimit: 'unlimited',
  embedMetadata: true,
  embedThumbnails: true
};

export const App: React.FC = () => {
  const [platform, setPlatform] = useState<PlatformType>('web');
  const [currentTab, setCurrentTab] = useState<ActiveTab>('analyzer');
  const [isLoading, setIsLoading] = useState(false);
  const [currentUrl, setCurrentUrl] = useState('');
  const [metadata, setMetadata] = useState<VideoMetadata | null>(null);
  const [tasks, setTasks] = useState<DownloadTask[]>([]);
  const [toast, setToast] = useState<{ message: string; type: 'error' | 'success' } | null>(null);

  // Persistent selections across tabs & editable title
  const [persistedFormat, setPersistedFormat] = useState<DownloadFormat | null>('video');
  const [persistedQuality, setPersistedQuality] = useState<VideoQuality | null>('best');
  const [persistedCodec, setPersistedCodec] = useState<VideoCodec>('H264');
  const [customTitle, setCustomTitle] = useState<string>('');
  const [previewModalTask, setPreviewModalTask] = useState<DownloadTask | null>(null);
  const [previewPlaylist, setPreviewPlaylist] = useState<DownloadTask[]>([]);

  const [settings, setSettings] = useState<AppSettings>(() => {
    try {
      const saved = localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        return {
          ...DEFAULT_SETTINGS,
          ...parsed,
          theme: normalizeThemeMode(parsed.theme),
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
  const settingsRef = useRef<AppSettings>(settings);
  const emaTrackerRef = useRef<DownloadEmaTracker>(new DownloadEmaTracker());

  const applyTaskProgress = useCallback((payload: DownloadProgressEvent) => {
    const ema = emaTrackerRef.current.update({
      taskId: payload.taskId,
      downloadedBytes: payload.downloadedBytes,
      totalBytes: payload.totalBytes,
      speedBytes: payload.speedBytes,
      speedText: payload.speed,
      etaText: payload.eta,
    });
    setTasks((prev) =>
      prev.map((t) =>
        t.id === payload.taskId
          ? {
              ...t,
              progress: payload.progress,
              speed: ema.formattedSpeed,
              eta: ema.formattedEta,
              emaSpeedBps: ema.emaSpeedBps,
              remainingBytes: ema.remainingBytes,
              totalBytes: ema.totalBytes,
              etaSeconds: ema.etaSeconds,
              status: 'downloading',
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

  const showToast = (message: string, type: 'error' | 'success' = 'success') => {
    setToast({ message, type });
    setTimeout(() => {
      setToast(null);
    }, 4500);
  };

  const handleSaveSettings = (newSettings: AppSettings) => {
    setSettings(newSettings);
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(newSettings));
    } catch (e) {
      console.warn('Error saving settings to localStorage:', e);
    }
  };

  useEffect(() => {
    const currentPlat = PlatformService.getPlatform();
    setPlatform(currentPlat);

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

    // Desktop (Electron / Tauri) background listeners
    return PlatformService.subscribeDownloadEvents({
      onProgress: (payload) => {
        applyTaskProgress(payload);
      },
      onComplete: ({ taskId, filePath }) => {
        runningTaskIdsRef.current.delete(taskId);
        emaTrackerRef.current.remove(taskId);
        const savedName = filePath
          ? filePath.split(/[/\\]/).pop()?.replace(/\.[^/.]+$/, '')
          : undefined;
        setTasks((prev) =>
          prev.map((t) =>
            t.id === taskId
              ? { ...t, progress: 100, status: 'completed', filePath, title: savedName || t.title }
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
          prev.map((t) => (t.id === taskId ? { ...t, status: 'error', error } : t))
        );
        const liveT = translations[settingsRef.current.language || 'es'];
        showToast(liveT.app.downloadError(error), 'error');
      }
    });
  }, [applyTaskProgress]);

  const handleSearch = async (url: string, options?: { noPlaylist?: boolean }) => {
    setIsLoading(true);
    setCurrentUrl(url);

    try {
      const data = await PlatformService.fetchVideoInfo(url, settings.serverUrl, options);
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
        // 'ask': user chooses manually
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
        (filePath) => {
          runningTaskIdsRef.current.delete(task.id);
          emaTrackerRef.current.remove(task.id);
          setTasks((prev) =>
            prev.map((t) => (t.id === task.id ? { ...t, progress: 100, status: 'completed', filePath } : t))
          );
          const liveT = translations[settingsRef.current.language || 'es'];
          showToast(liveT.app.downloadCompleteNamed(task.title), 'success');
        },
        (error) => {
          runningTaskIdsRef.current.delete(task.id);
          emaTrackerRef.current.remove(task.id);
          setTasks((prev) =>
            prev.map((t) => (t.id === task.id ? { ...t, status: 'error', error } : t))
          );
          const liveT = translations[settingsRef.current.language || 'es'];
          showToast(liveT.app.downloadErrorNamed(task.title, error), 'error');
        },
        settingsRef.current
      );
    } catch (err: unknown) {
      runningTaskIdsRef.current.delete(task.id);
      emaTrackerRef.current.remove(task.id);
      const liveT = translations[settingsRef.current.language || 'es'];
      const msg = extractErrorMessage(err, liveT.app.downloadStartError);
      setTasks((prev) =>
        prev.map((t) => (t.id === task.id ? { ...t, status: 'error', error: msg } : t))
      );
      showToast(msg, 'error');
    }
  }, [applyTaskProgress]);

  // Queue Scheduler: Enforces maxConcurrentDownloads (0 = unlimited)
  useEffect(() => {
    const maxConcurrent = settings.maxConcurrentDownloads ?? 5;
    const activeTasks = tasks.filter((t) => t.status === 'downloading');
    const availableSlots = maxConcurrent === 0 ? Infinity : maxConcurrent - activeTasks.length;

    if (availableSlots > 0) {
      // Find oldest pending tasks that are not yet running
      const pendingTasks = tasks
        .filter((t) => t.status === 'pending' && !runningTaskIdsRef.current.has(t.id))
        .sort((a, b) => a.createdAt - b.createdAt)
        .slice(0, availableSlots);

      for (const task of pendingTasks) {
        runningTaskIdsRef.current.add(task.id);
        setTasks((prev) =>
          prev.map((t) => (t.id === task.id ? { ...t, status: 'downloading' } : t))
        );
        runTask(task);
      }
    }
  }, [tasks, settings.maxConcurrentDownloads, runTask]);

  const handleAddDownload = (options: {
    url: string;
    title: string;
    thumbnail: string;
    format: DownloadFormat;
    quality: VideoQuality;
    qualityLabel?: string;
    codec: VideoCodec;
  }) => {
    const newTask: DownloadTask = {
      id: `${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
      url: options.url,
      title: options.title,
      thumbnail: options.thumbnail,
      format: options.format,
      quality: options.quality,
      qualityLabel: options.qualityLabel,
      codec: options.codec,
      status: 'pending',
      progress: 0,
      createdAt: Date.now()
    };

    setTasks((prev) => [newTask, ...prev]);
    const liveT = translations[settingsRef.current.language || 'es'];
    showToast(liveT.app.addedToQueue, 'success');
    setCurrentTab('queue'); // Switch to queue to watch progress
  };

  const handleAddPlaylistDownloads = (options: {
    entries: { url: string; title: string; thumbnail?: string }[];
    format: DownloadFormat;
    quality: VideoQuality;
    qualityLabel?: string;
    codec: VideoCodec;
    outputSubdir: string;
  }) => {
    if (options.entries.length === 0) return;
    const baseTime = Date.now();
    const newTasks: DownloadTask[] = options.entries.map((entry, idx) => ({
      id: `${baseTime}_${idx}_${Math.random().toString(36).substr(2, 7)}`,
      url: entry.url,
      title: entry.title,
      thumbnail: entry.thumbnail || '',
      format: options.format,
      quality: options.quality,
      qualityLabel: options.qualityLabel,
      codec: options.codec,
      outputSubdir: options.outputSubdir,
      status: 'pending',
      progress: 0,
      createdAt: baseTime + idx,
    }));

    setTasks((prev) => [...newTasks.reverse(), ...prev]);
    const liveT = translations[settingsRef.current.language || 'es'];
    showToast(liveT.analyzer.playlistAddedToQueue(newTasks.length), 'success');
    setCurrentTab('queue');
  };

  const handleClearCompleted = () => {
    setTasks((prev) => prev.filter((t) => t.status === 'downloading' || t.status === 'pending'));
    const liveT = translations[settingsRef.current.language || 'es'];
    showToast(liveT.app.clearedCompleted, 'success');
  };

  const handleOpenLocation = (filePath?: string) => {
    const targetPath = filePath || settings.downloadPath;
    PlatformService.shareOrOpenFile(targetPath).catch((err) => {
      const liveT = translations[settingsRef.current.language || 'es'];
      showToast(extractErrorMessage(err, liveT.common.openFolder), 'error');
    });
  };

  const handlePlayMedia = (task: DownloadTask, playlist?: DownloadTask[]) => {
    // Only open the in-app player so it plays directly inside the application offline
    setPreviewModalTask(task);
    setPreviewPlaylist(playlist && playlist.length > 0 ? playlist : [task]);
  };

  const activeLanguage: Language = settings.language || 'es';
  const activeT = translations[activeLanguage];
  const activeDownloading = tasks.filter((t) => t.status === 'downloading');
  const queueMetrics = computeQueueMetrics(activeDownloading);
  const globalSpeed =
    queueMetrics.formattedSpeed ||
    activeDownloading.find((t) => t.speed)?.speed ||
    (activeDownloading.length > 0 ? activeT.common.downloading : '0.0 MB/s');
  const pendingCount = tasks.filter((t) => t.status === 'downloading' || t.status === 'pending').length;
  const completedTasks = tasks.filter((t) => t.status === 'completed');

  const handleChangeLanguage = (lang: Language) => {
    handleSaveSettings({ ...settingsRef.current, language: lang });
  };

  const handleToggleTheme = () => {
    const nextTheme = getNextTheme(normalizeThemeMode(settingsRef.current.theme));
    handleSaveSettings({ ...settingsRef.current, theme: nextTheme });
  };

  return (
    <LanguageProvider language={activeLanguage} onChangeLanguage={handleChangeLanguage}>
    <div className="h-screen w-screen bg-[var(--bg-app)] text-[var(--text-primary)] flex flex-col overflow-hidden select-none font-sans">
      {/* Toast Notification */}
      {toast && (
        <div className="fixed top-14 right-5 z-50 animate-slide-up">
          <div
            className={`flex items-center gap-3 px-4 py-2.5 rounded-xl shadow-2xl border backdrop-blur-xl ${
              toast.type === 'success'
                ? 'bg-emerald-950/90 border-emerald-500/40 text-emerald-200'
                : 'bg-rose-950/90 border-rose-500/40 text-rose-200'
            }`}
          >
            {toast.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            )}
            <span className="text-xs font-semibold">{toast.message}</span>
            <button
              onClick={() => setToast(null)}
              className="text-white/60 hover:text-white transition ml-2"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Modern Compact Custom Title Bar */}
      <TopNavbar
        platform={platform}
        globalSpeed={globalSpeed}
      />

      {/* Main Workspace Layout */}
      <div className="flex-1 flex overflow-hidden">
        {/* Navigation Sidebar */}
        <Sidebar
          currentTab={currentTab}
          onSelectTab={setCurrentTab}
          queueCount={pendingCount}
          theme={activeThemeMode}
          onToggleTheme={handleToggleTheme}
        />

        {/* Dynamic Viewport Container */}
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
                maxConcurrentDownloads={settings.maxConcurrentDownloads}
                onClearCompleted={handleClearCompleted}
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
              />
            )}

            {currentTab === 'settings' && (
              <SettingsView
                settings={settings}
                theme={activeThemeMode}
                resolvedTheme={resolvedTheme}
                onToggleTheme={handleToggleTheme}
                onSave={handleSaveSettings}
                platform={platform}
                onShowToast={showToast}
              />
            )}

            {currentTab === 'about' && (
              <AboutView />
            )}
          </div>
        </main>
      </div>

      {/* In-App / System Media Playback Modal */}
      {previewModalTask && (
        <MediaModal
          task={previewModalTask}
          playlist={previewPlaylist}
          onSelectTask={(nextTask) => setPreviewModalTask(nextTask)}
          onClose={() => {
            setPreviewModalTask(null);
            setPreviewPlaylist([]);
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
