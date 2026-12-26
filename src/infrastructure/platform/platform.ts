import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { openUrl, revealItemInDir } from '@tauri-apps/plugin-opener';
import { PlatformType, VideoMetadata, DownloadTask, PlaylistEntry } from '../../shared/types';

export interface ImportedTrack {
  title: string;
  artist: string;
  album?: string;
  durationSecs?: number;
  coverUrl?: string;
  isrc?: string;
}

export interface ExternalPlaylist {
  source: string;
  title: string;
  coverUrl?: string;
  truncated?: boolean;
  totalTracksHint?: number;
  tracks: ImportedTrack[];
}

export interface ConnectedSite {
  domain: string;
  label: string;
  cookieCount: number;
  updatedAtMs: number;
  source?: 'app' | 'file' | 'browser';
  sourceLabel?: string | null;
}

export interface ConnectedSitesStatus {
  cookiesFile?: string | null;
  sites: ConnectedSite[];
}

export interface CookieTestResult {
  ok: boolean;
  source: string;
  message: string;
}

export interface MatchedTrack {
  index: number;
  source: ImportedTrack;
  matched?: PlaylistEntry;
  alternatives?: PlaylistEntry[];
  confidence: number;
  matchMode: 'audio' | 'video' | string;
}

export interface MatchProgressEvent {
  sessionId: string;
  completed: number;
  total: number;
  item: MatchedTrack;
}

export interface AppUpdateHandle {
  currentVersion: string;
  version: string;
  body?: string;
  date?: string;
  downloadAndInstall: (onProgress?: (percent: number | null) => void) => Promise<void>;
  close: () => Promise<void>;
}

export interface DownloadProgressEvent {
  taskId: string;
  progress: number;
  speed: string;
  eta: string;
  downloadedBytes?: number;
  totalBytes?: number;
  speedBytes?: number;
  stage?: 'downloading' | 'merging';
}

export interface EngineStatusInfo {
  ytDlpVersion: string | null;
  ffmpegReady: boolean;
}

export interface SidecarSubtitle {
  lang: string;
  url: string;
}

export interface SidecarMediaInfo {
  subtitles: SidecarSubtitle[];
  lrcUrl: string | null;
}

export interface LyricsSearchCandidate {
  id: number;
  trackName: string;
  artistName: string;
  albumName?: string;
  duration?: number;
  syncedLyrics: string;
  preview: string;
}

export interface LibraryScanItem {
  id: string;
  title: string;
  fileName: string;
  filePath: string;
  thumbnail: string;
  format: string;
  quality: string;
  ext: string;
  sizeBytes: number;
  createdAt: number;
  folderName?: string | null;
  artist?: string | null;
  playlistIndex?: number | null;
  hasLyrics?: boolean | null;
}

import { DEFAULT_SERVER_URL, DEFAULT_VIDEO_CODEC } from '../../shared/constants/app';

const webAbortControllers = new Map<string, AbortController>();
const webPausedTaskIds = new Set<string>();

async function readSseJsonStream<T = any>(
  response: Response,
  onEvent: (data: T) => void
): Promise<void> {
  if (!response.body) return;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split('\n\n');
    buffer = parts.pop() || '';
    for (const part of parts) {
      const line = part.trim();
      if (!line.startsWith('data: ')) continue;
      let parsed: T;
      try {
        parsed = JSON.parse(line.slice(6)) as T;
      } catch (e) {
        console.warn('Error parsing SSE event:', e);
        continue;
      }
      onEvent(parsed);
    }
  }
}

function resolveSafeServerBase(serverUrl?: string): string {
  if (!serverUrl || serverUrl === DEFAULT_SERVER_URL) return '';
  try {
    const parsed = new URL(serverUrl);
    const isLocalHttp =
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
    const isHttps = parsed.protocol === 'https:';
    if (isLocalHttp || isHttps) {
      return parsed.origin;
    }
  } catch {
    // fallback to relative local API
  }
  return '';
}

export class PlatformService {
  public static getPlatform(): PlatformType {
    return isTauri() ? 'tauri' : 'web';
  }

  public static subscribeDownloadEvents(handlers: {
    onProgress: (data: DownloadProgressEvent) => void;
    onComplete: (data: { taskId: string; filePath: string; isMusic?: boolean }) => void;
    onError: (data: { taskId: string; error: string }) => void;
    onCancelled?: (data: { taskId: string }) => void;
    onPaused?: (data: { taskId: string }) => void;
  }): () => void {
    if (isTauri()) {
      const unlistenPromises = [
        listen<DownloadProgressEvent>('download-progress', (e) =>
          handlers.onProgress(e.payload)
        ),
        listen<{ taskId: string; filePath: string; isMusic?: boolean }>('download-complete', (e) =>
          handlers.onComplete(e.payload)
        ),
        listen<{ taskId: string; error: string }>('download-error', (e) =>
          handlers.onError(e.payload)
        ),
        listen<{ taskId: string }>('download-cancelled', (e) =>
          handlers.onCancelled?.(e.payload)
        ),
        listen<{ taskId: string }>('download-paused', (e) =>
          handlers.onPaused?.(e.payload)
        )
      ];
      return () => {
        unlistenPromises.forEach((p) => p.then((unlisten) => unlisten()).catch(() => {}));
      };
    }

    return () => {};
  }

  public static subscribeEngineStatus(onUpdated: () => void): () => void {
    if (!isTauri()) return () => {};
    const unlistenPromise = listen('engine-status-updated', () => onUpdated());
    return () => {
      unlistenPromise.then((unlisten) => unlisten()).catch(() => {});
    };
  }

  public static subscribeLibraryThumbUpdates(
    onUpdates: (updates: { filePath: string; thumbnail: string }[]) => void
  ): () => void {
    if (!isTauri()) return () => {};
    const unlistenPromise = listen<{ filePath: string; thumbnail: string }[]>(
      'library-thumbs-ready',
      (event) => {
        if (Array.isArray(event.payload) && event.payload.length > 0) {
          onUpdates(event.payload);
        }
      }
    );
    return () => {
      unlistenPromise.then((unlisten) => unlisten()).catch(() => {});
    };
  }

  public static async getEngineStatus(): Promise<EngineStatusInfo> {
    if (isTauri()) {
      try {
        return await invoke<EngineStatusInfo>('get_engine_status');
      } catch {
        return { ytDlpVersion: null, ffmpegReady: false };
      }
    }
    try {
      const res = await fetch('/api/engine-status');
      if (res.ok) {
        return await res.json();
      }
    } catch {
      // ignore
    }
    return { ytDlpVersion: null, ffmpegReady: false };
  }

  public static async updateEngine(): Promise<string> {
    if (isTauri()) {
      return await invoke<string>('update_yt_dlp');
    }
    const res = await fetch('/api/update-engine', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Could not update yt-dlp');
    }
    return data.message || '';
  }

  public static async testCookies(cookiesBrowser?: string, cookiesFile?: string): Promise<CookieTestResult> {
    const cleanBrowser = cookiesBrowser && cookiesBrowser !== 'none' ? cookiesBrowser : undefined;
    const cleanFile = cookiesFile?.trim() ? cookiesFile.trim() : undefined;
    if (isTauri()) {
      return await invoke<CookieTestResult>('test_cookies', {
        cookiesBrowser: cleanBrowser,
        cookiesFile: cleanFile
      });
    }
    try {
      const res = await fetch('/api/test-cookies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cookiesBrowser: cleanBrowser, cookiesFile: cleanFile })
      });
      const data = await res.json().catch(() => null);
      if (data && typeof data.ok === 'boolean') {
        return data as CookieTestResult;
      }
    } catch {
      // ignore
    }
    return { ok: false, source: 'none', message: 'Could not reach cookie test endpoint.' };
  }

  public static async cancelDownload(taskId: string): Promise<void> {
    if (isTauri()) {
      await invoke('cancel_download', { taskId }).catch(() => {});
      return;
    }
    webPausedTaskIds.delete(taskId);
    const controller = webAbortControllers.get(taskId);
    if (controller) {
      controller.abort();
      webAbortControllers.delete(taskId);
    }
  }

  public static async pauseDownload(taskId: string): Promise<void> {
    if (isTauri()) {
      await invoke('pause_download', { taskId }).catch(() => {});
      return;
    }
    webPausedTaskIds.add(taskId);
    const controller = webAbortControllers.get(taskId);
    if (controller) {
      controller.abort();
      webAbortControllers.delete(taskId);
    }
  }

  public static async openExternalUrl(url: string): Promise<void> {
    let parsed: URL;
    try {
      parsed = new URL(url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return;
    } catch {
      return;
    }
    if (isTauri()) {
      await openUrl(parsed.toString());
      return;
    }
    window.open(parsed.toString(), '_blank', 'noopener,noreferrer');
  }

  public static minimizeWindow(): void {
    if (isTauri()) {
      getCurrentWindow().minimize().catch(() => {});
    }
  }

  public static maximizeWindow(): void {
    if (isTauri()) {
      getCurrentWindow().toggleMaximize().catch(() => {});
    }
  }

  public static closeWindow(): void {
    if (isTauri()) {
      getCurrentWindow().close().catch(() => {});
    }
  }

  public static async fetchVideoInfo(
    url: string,
    serverUrl?: string,
    options?: { noPlaylist?: boolean; cookiesBrowser?: string; cookiesFile?: string }
  ): Promise<VideoMetadata> {
    const noPlaylist = options?.noPlaylist ?? false;
    const cookiesBrowser =
      options?.cookiesBrowser && options.cookiesBrowser !== 'none'
        ? options.cookiesBrowser
        : undefined;

    if (this.getPlatform() === 'tauri') {
      return await invoke<VideoMetadata>('get_video_info', {
        url,
        noPlaylist,
        cookiesBrowser
      });
    }

    const query = `url=${encodeURIComponent(url)}${noPlaylist ? '&noPlaylist=true' : ''}${
      cookiesBrowser ? `&cookiesBrowser=${encodeURIComponent(cookiesBrowser)}` : ''
    }`;
    const base = resolveSafeServerBase(serverUrl);
    const endpoint = base ? `${base}/api/info?${query}` : `/api/info?${query}`;

    const response = await fetch(endpoint);
    if (!response.ok) {
      const err = await response.json().catch(() => ({ error: 'Error del servidor de extracción' }));
      throw new Error(err.error || 'Error al obtener información del video');
    }
    return await response.json();
  }

  public static async startDownload(
    task: DownloadTask,
    outputDir: string,
    serverUrl?: string,
    onProgress?: (data: Omit<DownloadProgressEvent, 'taskId'>) => void,
    onComplete?: (filePath: string, isMusic?: boolean) => void,
    onError?: (error: string) => void,
    settings?: {
      speedLimit?: string;
      embedMetadata?: boolean;
      sponsorBlock?: string;
      cookiesBrowser?: string;
      cookiesFile?: string;
    },
    onCancelled?: () => void,
    onPaused?: () => void
  ): Promise<void> {
    if (this.getPlatform() === 'tauri') {
      await invoke('start_download', {
        options: {
          taskId: task.id,
          url: task.url,
          outputDir,
          format: task.format,
          quality: task.quality,
          codec: task.codec || DEFAULT_VIDEO_CODEC,
          speedLimit: settings?.speedLimit,
          embedMetadata: settings?.embedMetadata,
          customTitle: task.customTitle,
          title: task.title,
          playlistIndex: task.playlistIndex,
          sponsorBlock: settings?.sponsorBlock,
          cookiesBrowser: settings?.cookiesBrowser,
          cookiesFile: settings?.cookiesFile,
          clipStart: task.clipStart,
          clipEnd: task.clipEnd,
          splitChapters: task.splitChapters,
          subtitleLang: task.subtitleLang
        }
      });
      return;
    }

    const base = resolveSafeServerBase(serverUrl);
    const endpoint = base ? `${base}/api/download` : `/api/download`;
    const controller = new AbortController();
    webAbortControllers.set(task.id, controller);

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          url: task.url,
          format: task.format,
          quality: task.quality,
          codec: task.codec || 'VP9',
          outputDir,
          speedLimit: settings?.speedLimit,
          embedMetadata: settings?.embedMetadata,
          customTitle: task.customTitle,
          title: task.title,
          playlistIndex: task.playlistIndex,
          sponsorBlock: settings?.sponsorBlock,
          cookiesBrowser: settings?.cookiesBrowser,
          cookiesFile: settings?.cookiesFile,
          clipStart: task.clipStart,
          clipEnd: task.clipEnd,
          splitChapters: task.splitChapters,
          subtitleLang: task.subtitleLang
        })
      });

      if (!response.ok) {
        const err = await response.json().catch(() => ({ error: 'Error al contactar con el servidor de descarga' }));
        const msg = err.error || 'Error al iniciar descarga';
        if (onError) onError(msg);
        throw new Error(msg);
      }

      if (!response.body) {
        if (onComplete) onComplete(outputDir);
        return;
      }

      await readSseJsonStream<any>(response, (data) => {
        if (data.type === 'progress' && onProgress) {
          onProgress({
            progress: data.progress,
            speed: data.speed || '',
            eta: data.eta || '',
            downloadedBytes: data.downloadedBytes,
            totalBytes: data.totalBytes,
            speedBytes: data.speedBytes,
            stage: data.stage,
          });
        } else if (data.type === 'complete' && onComplete) {
          onComplete(data.filePath || outputDir, data.isMusic);
        } else if (data.type === 'error' && onError) {
          onError(data.error);
        }
      });
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        if (webPausedTaskIds.delete(task.id)) {
          if (onPaused) onPaused();
        } else if (onCancelled) {
          onCancelled();
        }
        return;
      }
      throw err;
    } finally {
      webAbortControllers.delete(task.id);
      webPausedTaskIds.delete(task.id);
    }
  }

  public static async shareOrOpenFile(filePath: string): Promise<void> {
    if (this.getPlatform() === 'tauri') {
      await revealItemInDir(filePath);
      return;
    }

    const res = await fetch('/api/open-location', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: filePath })
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: 'No se pudo abrir la ubicación' }));
      throw new Error(err.error || 'No se pudo abrir la ubicación');
    }
  }

  public static async playFile(filePath: string): Promise<void> {
    if (this.getPlatform() === 'tauri') {
      await invoke('open_media_file', { path: filePath });
      return;
    }

    await this.shareOrOpenFile(filePath);
  }

  public static async focusAppWindow(): Promise<void> {
    if (isTauri()) {
      await invoke('focus_main_window').catch(() => {});
      return;
    }
    try {
      window.focus();
    } catch {
      // ignore
    }
  }

  public static async prepareAudioPipVideo(filePath: string, durationSecs?: number): Promise<string | null> {
    if (isTauri()) {
      try {
        return await invoke<string | null>('prepare_audio_pip_video', {
          filePath,
          durationSecs:
            durationSecs && Number.isFinite(durationSecs) && durationSecs > 0 ? durationSecs : null
        });
      } catch {
        return null;
      }
    }
    try {
      const res = await fetch('/api/audio-pip-video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: filePath })
      });
      if (!res.ok) return null;
      const data = await res.json();
      return data?.url || null;
    } catch {
      return null;
    }
  }

  public static async deleteMediaFolder(folderPath: string): Promise<void> {
    if (isTauri()) {
      await invoke('delete_media_folder', { folderPath });
      return;
    }
    const res = await fetch('/api/delete-folder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: folderPath })
    });
    if (!res.ok) {
      const msg = await res.text().catch(() => '');
      throw new Error(msg || `HTTP ${res.status}`);
    }
  }

  public static async setUiZoom(scale: number): Promise<void> {
    const applyDomFallback = () => {
      if (typeof document !== 'undefined') {
        document.documentElement.style.fontSize =
          scale === 1 ? '' : `${Math.round(scale * 100)}%`;
      }
    };
    if (isTauri()) {
      try {
        await getCurrentWebview().setZoom(scale);
        if (typeof document !== 'undefined') {
          document.documentElement.style.fontSize = '';
        }
        return;
      } catch {
        applyDomFallback();
        return;
      }
    }
    applyDomFallback();
  }

  public static async getPlaylistOrderJson(dirPath: string): Promise<string> {
    if (isTauri()) {
      return await invoke<string>('get_playlist_order_json', { dirPath });
    }
    const res = await fetch(`/api/playlist-order?dirPath=${encodeURIComponent(dirPath)}`);
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      throw new Error(data?.error || `HTTP ${res.status}`);
    }
    const data = await res.json();
    return typeof data?.json === 'string' ? data.json : '{\n}\n';
  }

  public static async savePlaylistOrderJson(dirPath: string, json: string): Promise<void> {
    if (isTauri()) {
      await invoke('save_playlist_order_json', { dirPath, json });
      return;
    }
    const res = await fetch('/api/playlist-order', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dirPath, json })
    });
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      throw new Error(data?.error || `HTTP ${res.status}`);
    }
  }

  public static async deleteMediaFile(filePath: string): Promise<void> {
    if (isTauri()) {
      await invoke('delete_media_file', { filePath });
      return;
    }
    const res = await fetch('/api/delete-file', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: filePath })
    });
    if (!res.ok) {
      const msg = await res.text().catch(() => '');
      throw new Error(msg || `HTTP ${res.status}`);
    }
  }

  public static async moveMediaFile(filePath: string, targetFolder: string): Promise<string> {
    if (isTauri()) {
      return await invoke<string>('move_media_file', { filePath, targetFolder });
    }
    const res = await fetch('/api/move-file', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: filePath, targetFolder })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    return data.path || filePath;
  }

  public static async pickCookiesFile(dialogTitle = 'Seleccionar cookies.txt'): Promise<string | null> {
    if (isTauri()) {
      const selected = await openDialog({
        directory: false,
        multiple: false,
        title: dialogTitle,
        filters: [{ name: 'Cookies (.txt)', extensions: ['txt'] }]
      });
      return typeof selected === 'string' ? selected : null;
    }
    return null;
  }

  public static async pickDownloadFolder(dialogTitle = 'Seleccionar carpeta de descargas'): Promise<string | null> {
    if (isTauri()) {
      const selected = await openDialog({
        directory: true,
        multiple: false,
        title: dialogTitle
      });
      return typeof selected === 'string' ? selected : null;
    }
    try {
      const res = await fetch('/api/pick-folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: dialogTitle })
      });
      if (res.ok) {
        const data = await res.json();
        return data.path || null;
      }
    } catch {
      // ignore on pure static web
    }
    return null;
  }

  public static async getDefaultPath(): Promise<string> {
    if (isTauri()) {
      try {
        return await invoke<string>('get_default_dir');
      } catch {
        return 'Descargas';
      }
    }
    try {
      const res = await fetch('/api/default-dir');
      if (res.ok) {
        const data = await res.json();
        if (data.path) return data.path;
      }
    } catch {
      // ignore on pure static web
    }
    return 'Descargas';
  }

  public static async getLocalLibrary(dirPath: string): Promise<LibraryScanItem[]> {
    if (this.getPlatform() === 'tauri') {
      try {
        return await invoke<LibraryScanItem[]>('scan_library_folder', { dirPath });
      } catch (e) {
        console.warn('Error reading tauri library:', e);
      }
    }

    try {
      const res = await fetch(`/api/library?dir=${encodeURIComponent(dirPath)}`);
      if (res.ok) {
        return await res.json();
      }
    } catch (e) {
      console.warn('Error fetching /api/library:', e);
    }

    return [];
  }

  public static async getSidecarMedia(filePath: string): Promise<SidecarMediaInfo> {
    if (!filePath) return { subtitles: [], lrcUrl: null };
    if (this.getPlatform() === 'tauri') {
      try {
        return await invoke<SidecarMediaInfo>('find_sidecar_media', { filePath });
      } catch {
        return { subtitles: [], lrcUrl: null };
      }
    }
    try {
      const res = await fetch(`/api/sidecars?path=${encodeURIComponent(filePath)}`);
      if (res.ok) {
        return await res.json();
      }
    } catch {
      // ignore
    }
    return { subtitles: [], lrcUrl: null };
  }

  public static async fetchLyricsForFile(
    filePath: string,
    track?: string,
    artist?: string,
    duration?: number
  ): Promise<string | null> {
    if (!filePath) return null;
    if (this.getPlatform() === 'tauri') {
      try {
        return await invoke<string | null>('fetch_lyrics_for_file', {
          filePath,
          track,
          artist,
          duration
        });
      } catch {
        return null;
      }
    }
    try {
      const qs = new URLSearchParams({ path: filePath });
      if (track) qs.set('track', track);
      if (artist) qs.set('artist', artist);
      if (typeof duration === 'number' && Number.isFinite(duration) && duration > 0) {
        qs.set('duration', String(duration));
      }
      const res = await fetch(`/api/lyrics?${qs.toString()}`);
      if (res.ok) {
        const data = await res.json();
        return data.lrcUrl || null;
      }
    } catch {
      // ignore
    }
    return null;
  }

  public static async searchLyricsCandidates(
    query: string,
    artist?: string
  ): Promise<LyricsSearchCandidate[]> {
    if (!query.trim()) return [];
    if (this.getPlatform() === 'tauri') {
      return await invoke<LyricsSearchCandidate[]>('search_lyrics_candidates', {
        query,
        artist: artist || undefined
      });
    }
    return [];
  }

  public static async saveManualLyricsForFile(
    filePath: string,
    lrcContent: string
  ): Promise<string | null> {
    if (!filePath || !lrcContent.trim()) return null;
    if (this.getPlatform() === 'tauri') {
      return await invoke<string | null>('save_manual_lyrics_for_file', {
        filePath,
        lrcContent
      });
    }
    return null;
  }

  public static async translateLyrics(
    lines: string[],
    targetLang: string
  ): Promise<string[]> {
    if (this.getPlatform() === 'tauri') {
      return await invoke<string[]>('translate_lyrics', {
        lines,
        targetLang
      });
    }
    const res = await fetch('/api/translate-lyrics', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lines, targetLang })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !Array.isArray(data.lines)) {
      throw new Error(data.error || 'Could not translate lyrics');
    }
    return data.lines;
  }

  public static async setMediaNavShortcutsEnabled(enabled: boolean): Promise<void> {
    if (!isTauri()) return;
    await invoke('set_media_nav_shortcuts_enabled', { enabled });
  }

  public static listenGlobalMediaNav(handlers: {
    onPrevious: () => void;
    onNext: () => void;
  }): () => void {
    if (!isTauri()) return () => {};
    const unlistenPromises = [
      listen('global-media-prev', () => handlers.onPrevious()),
      listen('global-media-next', () => handlers.onNext()),
    ];
    return () => {
      unlistenPromises.forEach((p) => p.then((unlisten) => unlisten()).catch(() => {}));
    };
  }

  public static async openAmazonLoginWebview(url: string): Promise<boolean> {
    if (!isTauri()) return false;
    try {
      return await invoke<boolean>('open_amazon_login_webview', { url });
    } catch (err) {
      throw err instanceof Error ? err : new Error(typeof err === 'string' ? err : String(err));
    }
  }

  public static async openSpotifyLoginWebview(url: string): Promise<boolean> {
    if (!isTauri()) return false;
    try {
      return await invoke<boolean>('open_spotify_login_webview', { url });
    } catch (err) {
      throw err instanceof Error ? err : new Error(typeof err === 'string' ? err : String(err));
    }
  }

  public static async openAppleLoginWebview(url: string): Promise<boolean> {
    if (!isTauri()) return false;
    try {
      return await invoke<boolean>('open_apple_login_webview', { url });
    } catch (err) {
      throw err instanceof Error ? err : new Error(typeof err === 'string' ? err : String(err));
    }
  }

  public static async clearWebviewLogins(): Promise<void> {
    if (!isTauri()) return;
    await invoke('clear_webview_logins');
  }

  public static async signInSite(loginUrl: string, domain: string): Promise<ConnectedSitesStatus> {
    if (!isTauri()) return { sites: [] };
    return await invoke<ConnectedSitesStatus>('sign_in_site', { loginUrl, domain });
  }

  public static async getConnectedSites(options?: {
    cookiesBrowser?: string;
    cookiesFile?: string;
  }): Promise<ConnectedSitesStatus> {
    if (!isTauri()) return { sites: [] };
    const cleanBrowser =
      options?.cookiesBrowser && options.cookiesBrowser !== 'none'
        ? options.cookiesBrowser
        : undefined;
    const cleanFile = options?.cookiesFile?.trim() ? options.cookiesFile.trim() : undefined;
    return await invoke<ConnectedSitesStatus>('get_connected_sites', {
      cookiesBrowser: cleanBrowser,
      cookiesFile: cleanFile,
    }).catch(() => ({ sites: [] }));
  }

  public static async signOutSite(domain: string): Promise<ConnectedSitesStatus> {
    if (!isTauri()) return { sites: [] };
    return await invoke<ConnectedSitesStatus>('sign_out_site', { domain }).catch(() => ({ sites: [] }));
  }

  public static async importExternalPlaylist(url: string): Promise<ExternalPlaylist> {
    if (this.getPlatform() === 'tauri') {
      try {
        return await invoke<ExternalPlaylist>('import_external_playlist', { url });
      } catch (err) {
        throw err instanceof Error ? err : new Error(typeof err === 'string' ? err : String(err));
      }
    }
    const res = await fetch('/api/import-playlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url })
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: 'Error importando lista externa' }));
      throw new Error(err.error || 'Error importando lista externa');
    }
    return await res.json();
  }

  public static async parsePlaylistText(
    content: string,
    filename?: string
  ): Promise<ExternalPlaylist> {
    if (this.getPlatform() === 'tauri') {
      try {
        return await invoke<ExternalPlaylist>('parse_playlist_text', { content, filename });
      } catch (err) {
        throw err instanceof Error ? err : new Error(typeof err === 'string' ? err : String(err));
      }
    }
    const res = await fetch('/api/parse-playlist-text', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content, filename })
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: 'Error leyendo el archivo de playlist' }));
      throw new Error(err.error || 'Error leyendo el archivo de playlist');
    }
    return await res.json();
  }

  public static async matchImportedTracks(
    tracks: ImportedTrack[],
    mode: 'audio' | 'video',
    sessionId: string,
    onProgress: (ev: MatchProgressEvent) => void,
    options?: { cookiesBrowser?: string; cookiesFile?: string; signal?: AbortSignal }
  ): Promise<MatchedTrack[]> {
    if (this.getPlatform() === 'tauri') {
      const unlisten = await listen<MatchProgressEvent>('import-match-progress', (e) => {
        if (e.payload?.sessionId === sessionId) {
          onProgress(e.payload);
        }
      });
      try {
        return await invoke<MatchedTrack[]>('match_imported_tracks', {
          tracks,
          mode,
          sessionId,
          cookiesBrowser: options?.cookiesBrowser,
          cookiesFile: options?.cookiesFile?.trim() || undefined
        });
      } catch (err) {
        throw err instanceof Error ? err : new Error(typeof err === 'string' ? err : String(err));
      } finally {
        unlisten();
      }
    }

    const res = await fetch('/api/match-tracks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: options?.signal,
      body: JSON.stringify({
        tracks,
        mode,
        sessionId,
        cookiesBrowser: options?.cookiesBrowser,
        cookiesFile: options?.cookiesFile?.trim() || undefined,
      })
    });
    if (!res.ok || !res.body) {
      const err = await res.json().catch(() => ({ error: 'Error buscando coincidencias' }));
      throw new Error(err.error || 'Error buscando coincidencias');
    }

    let finalMatches: MatchedTrack[] = [];
    let receivedComplete = false;

    await readSseJsonStream<any>(res, (data) => {
      if (data.type === 'progress' && data.item) {
        onProgress({
          sessionId,
          completed: data.completed,
          total: data.total,
          item: data.item
        });
      } else if (data.type === 'complete' && Array.isArray(data.matches)) {
        receivedComplete = true;
        finalMatches = data.matches;
      } else if (data.type === 'error') {
        throw new Error(data.error || 'Error buscando coincidencias');
      }
    });
    if (!receivedComplete && !options?.signal?.aborted) {
      throw new Error('La conexión de búsqueda se cerró antes de terminar.');
    }
    return finalMatches;
  }

  public static async cancelPlaylistImport(sessionId: string): Promise<void> {
    if (!sessionId) return;
    if (this.getPlatform() === 'tauri') {
      await invoke('cancel_playlist_import', { sessionId }).catch(() => {});
      return;
    }
    await fetch('/api/cancel-match', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId })
    }).catch(() => {});
  }

  public static async checkForAppUpdate(): Promise<AppUpdateHandle | null> {
    if (!isTauri()) return null;
    const { check } = await import('@tauri-apps/plugin-updater');
    const update = await check();
    if (!update) return null;
    return {
      currentVersion: update.currentVersion,
      version: update.version,
      body: update.body,
      date: update.date,
      downloadAndInstall: async (onProgress) => {
        let contentLength: number | undefined;
        let downloaded = 0;
        await update.downloadAndInstall((event) => {
          if (event.event === 'Started') {
            contentLength = event.data.contentLength;
            downloaded = 0;
            onProgress?.(contentLength ? 0 : null);
          } else if (event.event === 'Progress') {
            downloaded += event.data.chunkLength;
            if (contentLength && contentLength > 0) {
              onProgress?.(Math.min(100, Math.round((downloaded / contentLength) * 100)));
            } else {
              onProgress?.(null);
            }
          } else if (event.event === 'Finished') {
            onProgress?.(100);
          }
        });
      },
      close: () => update.close()
    };
  }

  public static async relaunchApp(): Promise<void> {
    if (!isTauri()) return;
    const { relaunch } = await import('@tauri-apps/plugin-process');
    await relaunch();
  }

  public static getStreamUrl(filePath: string, cacheKey?: string | number): string {
    if (!filePath) return '';
    const suffix =
      cacheKey !== undefined && cacheKey !== ''
        ? `v=${encodeURIComponent(String(cacheKey))}`
        : '';
    if (this.getPlatform() === 'tauri') {
      const encoded = encodeURIComponent(filePath);
      const base = navigator.userAgent.includes('Windows')
        ? `http://local-media.localhost/file/${encoded}`
        : `local-media://file/${encoded}`;
      return suffix ? `${base}?${suffix}` : base;
    }
    const base = `/api/stream?path=${encodeURIComponent(filePath)}`;
    return suffix ? `${base}&${suffix}` : base;
  }
}
