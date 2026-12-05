import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { openUrl, revealItemInDir } from '@tauri-apps/plugin-opener';
import { PlatformType, VideoMetadata, DownloadTask } from '../types';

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

const webAbortControllers = new Map<string, AbortController>();

function resolveSafeServerBase(serverUrl?: string): string {
  if (!serverUrl || serverUrl === 'http://localhost:4000') return '';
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
        )
      ];
      return () => {
        unlistenPromises.forEach((p) => p.then((unlisten) => unlisten()).catch(() => {}));
      };
    }

    return () => {};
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

  public static async cancelDownload(taskId: string): Promise<void> {
    if (isTauri()) {
      await invoke('cancel_download', { taskId }).catch(() => {});
      return;
    }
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
    options?: { noPlaylist?: boolean; cookiesBrowser?: string }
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
    },
    onCancelled?: () => void
  ): Promise<void> {
    if (this.getPlatform() === 'tauri') {
      await invoke('start_download', {
        options: {
          taskId: task.id,
          url: task.url,
          outputDir,
          format: task.format,
          quality: task.quality,
          codec: task.codec || 'H264',
          speedLimit: settings?.speedLimit,
          embedMetadata: settings?.embedMetadata,
          customTitle: task.customTitle,
          sponsorBlock: settings?.sponsorBlock,
          cookiesBrowser: settings?.cookiesBrowser,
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
          codec: task.codec || 'H264',
          outputDir,
          speedLimit: settings?.speedLimit,
          embedMetadata: settings?.embedMetadata,
          customTitle: task.customTitle,
          sponsorBlock: settings?.sponsorBlock,
          cookiesBrowser: settings?.cookiesBrowser,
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
          if (line.startsWith('data: ')) {
            try {
              const data = JSON.parse(line.slice(6));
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
            } catch (e) {
              console.warn('Error parsing SSE event:', e);
            }
          }
        }
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        if (onCancelled) onCancelled();
        return;
      }
      throw err;
    } finally {
      webAbortControllers.delete(task.id);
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

  public static async getLocalLibrary(dirPath: string): Promise<any[]> {
    if (this.getPlatform() === 'tauri') {
      try {
        return await invoke<any[]>('scan_library_folder', { dirPath });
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

  public static getStreamUrl(filePath: string): string {
    if (!filePath) return '';
    if (this.getPlatform() === 'tauri') {
      const encoded = encodeURIComponent(filePath);
      return navigator.userAgent.includes('Windows')
        ? `http://local-media.localhost/file/${encoded}`
        : `local-media://file/${encoded}`;
    }
    return `/api/stream?path=${encodeURIComponent(filePath)}`;
  }
}
