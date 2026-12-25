import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PlatformService } from '../../../infrastructure/platform/platform';
import { parseLrc, findActiveLrcIndex, LrcLine } from '../domain/lrcParser';
import { clampLyricsOffset, loadLyricsOffset, saveLyricsOffset } from '../../../infrastructure/storage/lyricsOffset';

export interface SyncedLyricsState {
  lines: LrcLine[];
  activeIndex: number;
  currentTime: number;
  offsetSecs: number;
  loading: boolean;
  missing: boolean;
  seekTo: (time: number) => void;
  nudgeOffset: (deltaSecs: number) => void;
  resetOffset: () => void;
  retryFetch: () => void;
  applyManualLyrics: (lrcContent: string) => Promise<boolean>;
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
  const [offsetSecs, setOffsetSecs] = useState<number>(() => loadLyricsOffset(task?.filePath));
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

    if (!filePath || (format !== 'audio' && format !== 'video')) {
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

  useEffect(() => {
    setOffsetSecs(loadLyricsOffset(filePath));
  }, [filePath]);

  const activeIndex = useMemo(
    () => findActiveLrcIndex(lines, Math.max(0, currentTime + offsetSecs)),
    [lines, currentTime, offsetSecs]
  );

  const nudgeOffset = useCallback(
    (deltaSecs: number) => {
      setOffsetSecs((prev) => saveLyricsOffset(filePath, clampLyricsOffset(prev + deltaSecs)));
    },
    [filePath]
  );

  const resetOffset = useCallback(() => {
    setOffsetSecs(saveLyricsOffset(filePath, 0));
  }, [filePath]);

  const applyManualLyrics = useCallback(
    async (lrcContent: string): Promise<boolean> => {
      const parsed = parseLrc(lrcContent);
      if (parsed.length === 0) return false;
      if (filePath) {
        try {
          await PlatformService.saveManualLyricsForFile(filePath, lrcContent);
        } catch {
          // Keep in-memory state even if file write fails in web mode
        }
        lyricsCache.set(filePath, parsed);
      }
      setLines(parsed);
      setMissing(false);
      return true;
    },
    [filePath]
  );

  const seekTo = useCallback(
    (time: number) => {
      const el = videoRef.current;
      if (el) el.currentTime = time;
      setCurrentTime(time);
    },
    [videoRef]
  );

  const retryFetch = useCallback(() => setRetryNonce((n) => n + 1), []);

  return {
    lines,
    activeIndex,
    currentTime,
    offsetSecs,
    loading,
    missing,
    seekTo,
    nudgeOffset,
    resetOffset,
    retryFetch,
    applyManualLyrics,
  };
}
