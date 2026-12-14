export const DEFAULT_SERVER_URL = 'http://localhost:4000';
export const DEFAULT_VIDEO_CODEC = 'VP9' as const;
export const MAX_PERSISTED_QUEUE_TASKS = 200;
export const DEFAULT_RESTORE_VOLUME = 0.8;

export function buildYouTubeEmbedUrl(videoId: string): string {
  return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?autoplay=1&rel=0`;
}
