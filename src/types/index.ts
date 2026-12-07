export type PlatformType = 'tauri' | 'web';
export type ActiveTab = 'analyzer' | 'queue' | 'library' | 'settings' | 'about';

export interface PlaylistEntry {
  id: string;
  title: string;
  url: string;
  duration?: number;
  thumbnail?: string;
  uploader?: string;
}

export interface VideoChapter {
  title: string;
  startTime: number;
  endTime: number;
}

export interface VideoMetadata {
  id: string;
  title: string;
  thumbnail: string;
  duration: number;
  uploader: string;
  channelAvatar?: string;
  subscribers?: string;
  uploadDate?: string;
  maxResolution?: string;
  bitrate?: string;
  audioInfo?: string;
  contentId?: string;
  tags?: string[];
  chapters?: VideoChapter[];
  availableSubtitles?: string[];
  isPlaylist?: boolean;
  entries?: PlaylistEntry[];
  formats?: {
    formatId: string;
    resolution: string;
    ext: string;
    hasVideo: boolean;
    hasAudio: boolean;
    width?: number;
    height?: number;
    fps?: number;
    formatNote?: string;
  }[];
}

export type DownloadFormat = 'video' | 'audio';
export type VideoQuality = string;
export type VideoCodec = 'AV1' | 'VP9' | 'H264';

export interface DownloadTask {
  id: string;
  url: string;
  title: string;
  thumbnail: string;
  format: DownloadFormat;
  quality: VideoQuality;
  qualityLabel?: string;
  codec?: VideoCodec;
  outputSubdir?: string;
  customTitle?: string;
  folderName?: string;
  duration?: number;
  clipStart?: number;
  clipEnd?: number;
  splitChapters?: boolean;
  subtitleLang?: string;
  stage?: 'downloading' | 'merging';
  status: 'pending' | 'downloading' | 'paused' | 'completed' | 'error' | 'cancelled';
  progress: number;
  totalSize?: string;
  downloadedSize?: string;
  speed?: string;
  eta?: string;
  emaSpeedBps?: number;
  remainingBytes?: number;
  totalBytes?: number;
  etaSeconds?: number | null;
  filePath?: string;
  error?: string;
  channel?: string;
  details?: string;
  createdAt: number;
}

export interface LibraryItem {
  id: string;
  title: string;
  thumbnail: string;
  duration: string;
  resolutionBadge: string;
  codecBadge: string;
  size: string;
  channel: string;
  date: string;
  format: string;
  filePath: string;
  url?: string;
}

export type ThemeMode = 'light' | 'dark' | 'system';
export type Language = 'es' | 'en';
export type ResumePlaybackMode = 'off' | 'non-music' | 'on';
export type SponsorBlockMode = 'off' | 'sponsor' | 'music' | 'all';
export type CookiesBrowser = 'none' | 'chrome' | 'edge' | 'firefox' | 'brave' | 'opera';

export interface AppSettings {
  theme?: ThemeMode;
  language?: Language;
  downloadPath: string;
  serverUrl: string; // Used for Capacitor / mobile remote backend
  autoOpenFolder: boolean;
  defaultFormat: DownloadFormat;
  defaultQuality: VideoQuality;
  defaultCodec: VideoCodec;
  defaultProfile?: 'ask' | 'best' | 'audio';
  maxConcurrentDownloads: number;
  speedLimit: string;
  embedMetadata: boolean;
  embedThumbnails: boolean;
  resumePlayback?: ResumePlaybackMode;
  sponsorBlock?: SponsorBlockMode;
  cookiesBrowser?: CookiesBrowser;
  cookiesFile?: string;
  spotifyClientId?: string;
  spotifyClientSecret?: string;
}
