import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PlatformService } from '../services/platform';
import { parseLrc, findActiveLrcIndex, LrcLine } from '../utils/lrcParser';

export interface SyncedLyricsState {
  lines: LrcLine[];
  activeIndex: number;
  currentTime: number;
  loading: boolean;
  missing: boolean;
  seekTo: (time: number) => void;
  retryFetch: () => void;
}

export interface LyricsTaskLike {
  filePath?: string;
  title: string;
  format: string;
  duration?: number;
  channel?: string;
}

const lyricsCache = new Map<string, LrcLine[]>();

export function useSyncedLyrics({
  task,
  videoRef,
  enabled
}: {
  task: LyricsTaskLike | null;
  videoRef: React.MutableRefObject<HTMLVideoElement | null>;
  enabled: boolean;
}): SyncedLyricsState {
  const [lines, setLines] = useState<LrcLine[]>([]);
  const [loading, setLoading] = useState(false);
  const [missing, setMissing] = useState(false);
  const [currentTime, setCurrentTime] = useState<number>(() => videoRef.current?.currentTime ?? 0);
  const [retryNonce, setRetryNonce] = useState(0);

  const filePath = task?.filePath;
  const format = task?.format;
  const title = task?.title ?? '';
  const taskDuration = task?.duration;
  const prevFilePathRef = useRef<string | undefined>(filePath);

  // Track playback time
  useEffect(() => {
    if (!enabled) return;
    const el = videoRef.current;
    const trackChanged = prevFilePathRef.current !== filePath;
    prevFilePathRef.current = filePath;
    if (trackChanged) {
      setCurrentTime(0);
    }
    if (!el) return;
    const sync = () => setCurrentTime(el.currentTime || 0);
    const reset = () => setCurrentTime(0);
    if (!trackChanged) sync();
    el.addEventListener('timeupdate', sync);
    el.addEventListener('seeked', sync);
    el.addEventListener('loadedmetadata', sync);
    el.addEventListener('emptied', reset);
    return () => {
      el.removeEventListener('timeupdate', sync);
      el.removeEventListener('seeked', sync);
      el.removeEventListener('loadedmetadata', sync);
      el.removeEventListener('emptied', reset);
    };
  }, [enabled, videoRef, filePath]);

  // Load lyrics
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const force = retryNonce > 0;

    if (!filePath || format !== 'audio') {
      setLines([]);
      setMissing(true);
      setLoading(false);
      return;
    }
    const cached = lyricsCache.get(filePath);
    if (cached && !force) {
      setLines(cached);
      setMissing(false);
      setLoading(false);
      return;
    }

    setLines([]);
    setMissing(false);
    setLoading(true);
    (async () => {
      try {
        const sidecars = await PlatformService.getSidecarMedia(filePath);
        let lrcUrl = sidecars.lrcUrl;
        if (!lrcUrl) {
          const dur = videoRef.current?.duration;
          const resolved = dur && Number.isFinite(dur) && dur > 0 ? dur : taskDuration;
          lrcUrl = await PlatformService.fetchLyricsForFile(filePath, title, task?.channel, resolved);
        }
        if (cancelled) return;
        if (!lrcUrl) {
          setMissing(true);
          return;
        }
        const res = await fetch(lrcUrl);
        if (cancelled) return;
        if (!res.ok) {
          setMissing(true);
          return;
        }
        const parsed = parseLrc(await res.text());
        if (cancelled) return;
        if (parsed.length > 0) lyricsCache.set(filePath, parsed);
        setLines(parsed);
        setMissing(parsed.length === 0);
      } catch {
        if (!cancelled) setMissing(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, filePath, format, retryNonce]);

  // Reset retry counter when track changes
  useEffect(() => {
    setRetryNonce(0);
  }, [filePath]);

  const activeIndex = useMemo(() => findActiveLrcIndex(lines, currentTime), [lines, currentTime]);

  const seekTo = useCallback(
    (time: number) => {
      const el = videoRef.current;
      if (el) el.currentTime = time;
      setCurrentTime(time);
    },
    [videoRef]
  );

  const retryFetch = useCallback(() => setRetryNonce((n) => n + 1), []);

  return { lines, activeIndex, currentTime, loading, missing, seekTo, retryFetch };
}
