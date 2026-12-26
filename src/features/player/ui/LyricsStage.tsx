import React, { forwardRef, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Film, Languages, Loader2, Maximize, Minimize, Mic2, Minus, Music, Pause, Play, Plus, Search, SkipBack, SkipForward, Upload, X } from 'lucide-react';
import { useLanguage } from '../../../app/providers/LanguageContext';
import { LANGUAGE_OPTIONS } from '../../../shared/i18n/translations';
import { LyricsTaskLike, useSyncedLyrics } from '../hooks/useSyncedLyrics';
import { PlatformService, LyricsSearchCandidate } from '../../../infrastructure/platform/platform';
import { formatLyricsOffset, LYRICS_OFFSET_STEP_SECS } from '../../../infrastructure/storage/lyricsOffset';
import { formatDuration } from '../../analyzer/domain/timeRange';
import { isEditableShortcutTarget } from '../../../shared/lib/keyboard';
import { savePlayerVolume } from '../../../infrastructure/storage/playerVolume';
import { ThemedDropdown } from '../../../shared/ui/ThemedDropdown';

export interface LyricsStageTrack extends LyricsTaskLike {
  thumbnail?: string;
  folderName?: string;
}

interface LyricsStageProps {
  track: LyricsStageTrack;
  videoRef: React.MutableRefObject<HTMLVideoElement | null>;
  /** Embedded inside the maximized player: no own header buttons / fullscreen bar. */
  embedded?: boolean;
  resumePromptTime?: number | null;
  onPrevious?: () => void;
  onNext?: () => void;
  onClose?: () => void;
  onSwitchToVideo?: (wasFullscreen: boolean) => void;
  onToggleFullscreen?: () => void;
  className?: string;
}

type Rgb = [number, number, number];
const DEFAULT_RGB: Rgb = [58, 46, 72];
const paletteCache = new Map<string, Rgb>();

type LyricsTranslateMode = 'original' | 'dual' | 'translated';
const TRANSLATE_MODE_STORAGE_KEY = 'downplay_lyrics_translate_mode';
const TRANSLATE_LANG_STORAGE_KEY = 'downplay_lyrics_translate_lang';
const translatedLyricsCache = new Map<string, string[]>();

function loadTranslateMode(): LyricsTranslateMode {
  try {
    const raw = localStorage.getItem(TRANSLATE_MODE_STORAGE_KEY);
    if (raw === 'dual' || raw === 'translated' || raw === 'original') return raw;
  } catch {
    // ignore
  }
  return 'original';
}

function splitTitleArtist(track: LyricsStageTrack): { song: string; artist: string } {
  const raw = track.title || '';
  const m = raw.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (track.channel) {
    if (m && m[1].trim().toLowerCase() === track.channel.trim().toLowerCase()) {
      return { artist: track.channel, song: m[2].trim() };
    }
    return { song: raw.replace(/_/g, ' '), artist: track.channel };
  }
  if (m) return { artist: m[1].trim(), song: m[2].trim() };
  return { song: raw.replace(/_/g, ' '), artist: '' };
}

/** Saturation-weighted average color of an image (via small canvas). */
function extractPalette(src: string): Promise<Rgb | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const size = 32;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0, size, size);
        const data = ctx.getImageData(0, 0, size, size).data;
        let r = 0, g = 0, b = 0, w = 0;
        for (let i = 0; i < data.length; i += 4) {
          const pr = data[i], pg = data[i + 1], pb = data[i + 2];
          const max = Math.max(pr, pg, pb), min = Math.min(pr, pg, pb);
          const weight = 0.15 + (max - min) / 255;
          r += pr * weight; g += pg * weight; b += pb * weight; w += weight;
        }
        if (w === 0) return resolve(null);
        resolve([Math.round(r / w), Math.round(g / w), Math.round(b / w)]);
      } catch {
        resolve(null); // tainted canvas
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function shade([r, g, b]: Rgb, f: number): string {
  return `rgb(${Math.round(r * f)}, ${Math.round(g * f)}, ${Math.round(b * f)})`;
}

const formatTime = (s: number) => formatDuration(s);

export const LyricsStage = forwardRef<HTMLDivElement, LyricsStageProps>(
  ({ track, videoRef, embedded = false, resumePromptTime = null, onPrevious, onNext, onClose, onSwitchToVideo, onToggleFullscreen, className = '' }, ref) => {
    const { language, t } = useLanguage();
    const lyrics = useSyncedLyrics({ task: track, videoRef, enabled: true });
    const localRef = useRef<HTMLDivElement | null>(null);
    const lyricsScrollRef = useRef<HTMLDivElement | null>(null);
    const activeLineRef = useRef<HTMLButtonElement | null>(null);
    const userScrollUntilRef = useRef(0);
    const [isOwnFullscreen, setIsOwnFullscreen] = useState(false);
    const [isAnyFullscreen, setIsAnyFullscreen] = useState(false);
    const [rgb, setRgb] = useState<Rgb>(() => (track.thumbnail && paletteCache.get(track.thumbnail)) || DEFAULT_RGB);
    const [isPlaying, setIsPlaying] = useState(false);
    const [duration, setDuration] = useState(0);
    const [searchOpen, setSearchOpen] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [searching, setSearching] = useState(false);
    const [searchError, setSearchError] = useState<string | null>(null);
    const [searchResults, setSearchResults] = useState<LyricsSearchCandidate[] | null>(null);
    const [applyingCandidateId, setApplyingCandidateId] = useState<number | null>(null);
    const [importingLrc, setImportingLrc] = useState(false);
    const lrcFileInputRef = useRef<HTMLInputElement | null>(null);
    const [translateOpen, setTranslateOpen] = useState(false);
    const translatePopoverRef = useRef<HTMLDivElement | null>(null);
    const translateBtnRef = useRef<HTMLButtonElement | null>(null);

    useEffect(() => {
      if (!translateOpen) return;
      const onPointerDown = (e: MouseEvent) => {
        const target = e.target as Node | null;
        if (!target) return;
        if (
          translatePopoverRef.current?.contains(target) ||
          translateBtnRef.current?.contains(target)
        ) {
          return;
        }
        setTranslateOpen(false);
      };
      document.addEventListener('mousedown', onPointerDown);
      return () => document.removeEventListener('mousedown', onPointerDown);
    }, [translateOpen]);
    const [translateMode, setTranslateMode] = useState<LyricsTranslateMode>(loadTranslateMode);
    const [translateLang, setTranslateLang] = useState<string>(() => {
      try {
        return localStorage.getItem(TRANSLATE_LANG_STORAGE_KEY) || language || 'es';
      } catch {
        return language || 'es';
      }
    });
    const [translatedLines, setTranslatedLines] = useState<string[] | null>(null);
    const [translating, setTranslating] = useState(false);
    const [translateError, setTranslateError] = useState<string | null>(null);

    const handleSetTranslateMode = (next: LyricsTranslateMode) => {
      setTranslateMode(next);
      try {
        localStorage.setItem(TRANSLATE_MODE_STORAGE_KEY, next);
      } catch {
        // ignore
      }
    };

    const handleSetTranslateLang = (nextLang: string) => {
      setTranslateLang(nextLang);
      try {
        localStorage.setItem(TRANSLATE_LANG_STORAGE_KEY, nextLang);
      } catch {
        // ignore
      }
    };

    useEffect(() => {
      if (translateMode === 'original' || lyrics.lines.length === 0) {
        setTranslating(false);
        setTranslateError(null);
        return;
      }
      const cacheKey = `${track.filePath || track.title}|${translateLang}|${lyrics.lines.length}|${lyrics.lines[0]?.text ?? ''}`;
      const cached = translatedLyricsCache.get(cacheKey);
      if (cached && cached.length === lyrics.lines.length) {
        setTranslatedLines(cached);
        setTranslating(false);
        setTranslateError(null);
        return;
      }

      let cancelled = false;
      setTranslating(true);
      setTranslateError(null);
      PlatformService.translateLyrics(
        lyrics.lines.map((l) => l.text),
        translateLang
      )
        .then((res) => {
          if (cancelled) return;
          translatedLyricsCache.set(cacheKey, res);
          setTranslatedLines(res);
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          const raw = err instanceof Error ? err.message : String(err);
          const isOffline =
            raw.includes('ERR_NO_INTERNET') ||
            /error sending request|failed to fetch|network|enotfound|timed out/i.test(raw);
          setTranslateError(isOffline ? t.player.lyricsTranslateOffline : raw);
        })
        .finally(() => {
          if (!cancelled) setTranslating(false);
        });

      return () => {
        cancelled = true;
      };
    }, [translateMode, translateLang, lyrics.lines, track.filePath, track.title]);

    const setRefs = useCallback(
      (el: HTMLDivElement | null) => {
        localRef.current = el;
        if (typeof ref === 'function') ref(el);
        else if (ref) (ref as React.MutableRefObject<HTMLDivElement | null>).current = el;
      },
      [ref]
    );

    // Palette from thumbnail
    useEffect(() => {
      const src = track.thumbnail;
      if (!src) {
        setRgb(DEFAULT_RGB);
        return;
      }
      const cached = paletteCache.get(src);
      if (cached) {
        setRgb(cached);
        return;
      }
      let cancelled = false;
      extractPalette(src).then((c) => {
        if (cancelled || !c) return;
        paletteCache.set(src, c);
        setRgb(c);
      });
      return () => {
        cancelled = true;
      };
    }, [track.thumbnail]);

    // Fullscreen tracking
    useEffect(() => {
      const onChange = () => {
        const el = localRef.current;
        const fs = document.fullscreenElement;
        setIsOwnFullscreen(Boolean(el && fs === el));
        setIsAnyFullscreen(Boolean(el && fs && (fs === el || fs.contains(el))));
      };
      onChange();
      document.addEventListener('fullscreenchange', onChange);
      return () => document.removeEventListener('fullscreenchange', onChange);
    }, []);

    const toggleFullscreen = useCallback(() => {
      const el = localRef.current;
      if (!el) return;
      if (document.fullscreenElement === el) document.exitFullscreen?.().catch(() => {});
      else el.requestFullscreen?.().catch(() => {});
    }, []);

    // Play state for fullscreen transport
    useEffect(() => {
      const el = videoRef.current;
      if (!el) return;
      const sync = () => {
        setIsPlaying(!el.paused && !el.ended);
        const d = el.duration;
        setDuration(d && Number.isFinite(d) ? d : 0);
      };
      sync();
      const evs = ['play', 'pause', 'ended', 'loadedmetadata', 'durationchange'];
      evs.forEach((e) => el.addEventListener(e, sync));
      return () => evs.forEach((e) => el.removeEventListener(e, sync));
    }, [videoRef, track.title]);

    // Shortcuts (standalone stage only)
    useEffect(() => {
      if (embedded) return;
      const seekToTime = (target: number) => {
        const el = videoRef.current;
        const maxDur = el && Number.isFinite(el.duration) && el.duration > 0 ? el.duration : duration;
        const clamped = maxDur > 0 ? Math.max(0, Math.min(target, maxDur)) : Math.max(0, target);
        if (typeof lyrics.seekTo === 'function') {
          lyrics.seekTo(clamped);
        } else if (el) {
          el.currentTime = clamped;
        }
      };
      const seekRelative = (delta: number) => {
        const el = videoRef.current;
        if (!el) return;
        seekToTime((el.currentTime || 0) + delta);
      };
      const adjustVolume = (delta: number) => {
        const el = videoRef.current;
        if (!el) return;
        const nextVol = Math.max(0, Math.min(1, (el.muted ? 0 : el.volume) + delta));
        el.volume = nextVol;
        if (nextVol > 0 && el.muted) el.muted = false;
        savePlayerVolume({
          volume: nextVol,
          muted: nextVol === 0,
          lastVolume: nextVol > 0 ? nextVol : 0.8,
        });
      };
      const onKey = (e: KeyboardEvent) => {
        if (isEditableShortcutTarget(e.target as HTMLElement | null)) return;
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        const lower = e.key.toLowerCase();
        if (!e.shiftKey && (e.code === 'KeyF' || lower === 'f')) {
          e.preventDefault();
          toggleFullscreen();
          return;
        }
        if (e.key === 'Escape' && !document.fullscreenElement && resumePromptTime == null) {
          e.preventDefault();
          onClose?.();
          return;
        }
        if (resumePromptTime != null) return;
        if (!e.shiftKey && /^[0-9]$/.test(e.key)) {
          const el = videoRef.current;
          const total = el && Number.isFinite(el.duration) && el.duration > 0 ? el.duration : duration;
          if (total > 0) {
            e.preventDefault();
            seekToTime((Number(e.key) / 10) * total);
          }
          return;
        }
        switch (lower) {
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
          case 'k':
            e.preventDefault();
            {
              const el = videoRef.current;
              if (el) {
                if (el.paused || el.ended) el.play().catch(() => {});
                else el.pause();
              }
            }
            break;
          case 'arrowup':
            e.preventDefault();
            adjustVolume(0.05);
            break;
          case 'arrowdown':
            e.preventDefault();
            adjustVolume(-0.05);
            break;
        }
      };
      window.addEventListener('keydown', onKey);
      return () => window.removeEventListener('keydown', onKey);
    }, [embedded, toggleFullscreen, onClose, resumePromptTime, videoRef, duration, lyrics]);

    // Reset scroll & manual search state when switching tracks or loading lyrics
    useEffect(() => {
      userScrollUntilRef.current = 0;
      lyricsScrollRef.current?.scrollTo({ top: 0, behavior: 'auto' });
    }, [track.title, track.thumbnail, lyrics.lines]);

    useEffect(() => {
      setSearchOpen(false);
      setSearchResults(null);
      setSearchError(null);
      setSearchQuery(track.title || '');
    }, [track.title]);

    const handleRunManualSearch = useCallback(async (queryText?: string) => {
      const q = (queryText ?? searchQuery).trim();
      if (!q) return;
      setSearching(true);
      setSearchError(null);
      try {
        const candidates = await PlatformService.searchLyricsCandidates(q, track.channel);
        setSearchResults(candidates);
      } catch (err) {
        setSearchError(err instanceof Error ? err.message : String(err));
        setSearchResults([]);
      } finally {
        setSearching(false);
      }
    }, [searchQuery, track.channel]);

    const openManualSearch = useCallback(() => {
      const { song: cleanSong, artist: cleanArtist } = splitTitleArtist(track);
      const initialQuery = cleanArtist ? `${cleanSong} ${cleanArtist}` : cleanSong || track.title;
      setSearchOpen((prev) => {
        const next = !prev;
        if (next) {
          setSearchQuery(initialQuery);
          if (!searchResults && initialQuery.trim()) {
            void handleRunManualSearch(initialQuery);
          }
        }
        return next;
      });
    }, [track, searchResults, handleRunManualSearch]);

    const handleApplyCandidate = useCallback(async (cand: LyricsSearchCandidate) => {
      setApplyingCandidateId(cand.id);
      try {
        const ok = await lyrics.applyManualLyrics(cand.syncedLyrics);
        if (ok) {
          setSearchOpen(false);
        }
      } finally {
        setApplyingCandidateId(null);
      }
    }, [lyrics]);

    // Auto-scroll active line inside the lyrics container only
    useEffect(() => {
      if (Date.now() < userScrollUntilRef.current) return;
      const scroller = lyricsScrollRef.current;
      if (!scroller) return;
      if (lyrics.activeIndex < 0) {
        scroller.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      const target = activeLineRef.current;
      if (!target) return;
      const scrollerRect = scroller.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      const nextTop =
        targetRect.top - scrollerRect.top + scroller.scrollTop - scroller.clientHeight / 2 + target.offsetHeight / 2;
      scroller.scrollTo({ top: Math.max(0, nextTop), behavior: 'smooth' });
    }, [lyrics.activeIndex, isAnyFullscreen, lyrics.lines]);

    const { song, artist } = splitTitleArtist(track);
    const big = isAnyFullscreen || !embedded;
    const activeSize = isAnyFullscreen
      ? 'text-[clamp(2.25rem,3.6vw,4.5rem)]'
      : big
        ? 'text-[clamp(1.75rem,2.7vw,3.5rem)]'
        : 'text-[clamp(1.35rem,2.2vw,2.5rem)]';
    const lineSize = isAnyFullscreen
      ? 'text-[clamp(1.65rem,2.7vw,3.3rem)]'
      : big
        ? 'text-[clamp(1.35rem,2.1vw,2.6rem)]'
        : 'text-[clamp(1.05rem,1.7vw,1.9rem)]';
    const renderedLines = useMemo(
      () =>
        lyrics.lines.map((line, idx) => {
          const isActive = idx === lyrics.activeIndex;
          const translated = translatedLines?.[idx];
          const showDualSub =
            translateMode === 'dual' &&
            Boolean(translated) &&
            translated!.trim().toLowerCase() !== line.text.trim().toLowerCase();
          const mainText =
            translateMode === 'translated' && translated ? translated : line.text;
          return (
            <button
              key={`${line.time}_${idx}`}
              ref={isActive ? activeLineRef : null}
              type="button"
              data-lyrics-line
              onClick={(e) => {
                e.stopPropagation();
                userScrollUntilRef.current = 0;
                lyrics.seekTo(Math.max(0, line.time - lyrics.offsetSecs));
              }}
              className={`block w-full text-left font-bold leading-snug tracking-tight transition-all duration-300 origin-left ${
                isActive
                  ? `${activeSize} text-white drop-shadow-[0_2px_12px_rgba(0,0,0,0.35)]`
                  : `${lineSize} text-white/40 hover:text-white/75`
              }`}
            >
              <span>{mainText}</span>
              {showDualSub && (
                <span
                  className={`block mt-1 font-medium leading-snug ${
                    isActive ? 'text-[0.52em] text-white/75' : 'text-[0.58em] text-white/35'
                  }`}
                >
                  {translated}
                </span>
              )}
            </button>
          );
        }),
      [
        lyrics.lines,
        lyrics.activeIndex,
        lyrics.offsetSecs,
        lyrics.seekTo,
        activeSize,
        lineSize,
        translateMode,
        translatedLines
      ]
    );
    const progress = duration > 0 ? Math.min(100, (lyrics.currentTime / duration) * 100) : 0;

    const togglePlay = () => {
      const el = videoRef.current;
      if (!el || resumePromptTime !== null) return;
      if (el.paused || el.ended) el.play().catch(() => {});
      else el.pause();
    };

    const handleImportLrcFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file || importingLrc) return;
      setImportingLrc(true);
      setSearchError(null);
      try {
        const text = await file.text();
        if (!text.trim()) {
          setSearchError('Empty .lrc file.');
          return;
        }
        const ok = await lyrics.applyManualLyrics(text);
        if (ok) {
          setSearchOpen(false);
        }
      } catch (err: unknown) {
        setSearchError(err instanceof Error ? err.message : String(err));
      } finally {
        setImportingLrc(false);
      }
    };

    const handleBackgroundDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('button, input, select, textarea, a, [data-lyrics-line], .lyrics-popover')) {
        return;
      }
      if (onToggleFullscreen) {
        onToggleFullscreen();
      } else {
        toggleFullscreen();
      }
    };

    return (
      <div
        ref={setRefs}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={handleBackgroundDoubleClick}
        className={`dark-surface absolute inset-0 z-20 flex overflow-hidden text-white select-none ${embedded ? '' : 'animate-fade-in'} ${className}`}
        style={{
          background: `radial-gradient(120% 120% at 75% 30%, ${shade(rgb, 0.85)} 0%, ${shade(rgb, 0.55)} 45%, ${shade(rgb, 0.25)} 100%)`,
          transition: 'background 0.6s ease'
        }}
      >
        {/* Soft blurred artwork wash for texture */}
        {track.thumbnail && (
          <img
            src={track.thumbnail}
            alt=""
            aria-hidden="true"
            className="absolute inset-0 w-full h-full object-cover scale-150 blur-3xl opacity-25 pointer-events-none"
          />
        )}
        <div className="absolute inset-0 bg-black/25 pointer-events-none" />

        {/* Top-right actions: offset ±0.5s, manual LRCLIB search, and standalone fullscreen/close */}
        <div
          className={`absolute ${embedded ? 'top-12 right-3' : 'top-3 right-3'} z-40 flex items-center gap-1.5`}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center rounded-lg bg-black/30 border border-white/10 backdrop-blur-sm overflow-hidden">
            <button
              type="button"
              onClick={() => lyrics.nudgeOffset(-LYRICS_OFFSET_STEP_SECS)}
              title={t.player.lyricsOffsetMinusTitle}
              aria-label={t.player.lyricsOffsetMinusTitle}
              className="px-2 h-8 text-white/80 hover:text-white hover:bg-white/10 flex items-center gap-0.5 text-[11px] font-medium transition-colors"
            >
              <Minus className="w-3 h-3" />
              <span>0.5s</span>
            </button>
            <button
              type="button"
              onClick={lyrics.resetOffset}
              title={t.player.lyricsOffsetResetTitle}
              className={`px-2 h-8 text-[11px] font-mono tabular-nums transition-colors ${
                lyrics.offsetSecs !== 0 ? 'text-rose-300 font-semibold' : 'text-white/75'
              } hover:bg-white/10`}
            >
              {formatLyricsOffset(lyrics.offsetSecs)}
            </button>
            <button
              type="button"
              onClick={() => lyrics.nudgeOffset(LYRICS_OFFSET_STEP_SECS)}
              title={t.player.lyricsOffsetPlusTitle}
              aria-label={t.player.lyricsOffsetPlusTitle}
              className="px-2 h-8 text-white/80 hover:text-white hover:bg-white/10 flex items-center gap-0.5 text-[11px] font-medium transition-colors"
            >
              <Plus className="w-3 h-3" />
              <span>0.5s</span>
            </button>
          </div>

          <button
            ref={translateBtnRef}
            type="button"
            onClick={() => {
              setTranslateOpen((prev) => !prev);
              setSearchOpen(false);
            }}
            title={t.player.lyricsTranslateTitle}
            aria-label={t.player.lyricsTranslateTitle}
            className={`w-8 h-8 rounded-lg border border-white/10 flex items-center justify-center transition-colors ${
              translateOpen || translateMode !== 'original'
                ? 'bg-rose-500/80 text-white'
                : 'bg-black/30 hover:bg-black/45 text-white/80 hover:text-white'
            }`}
          >
            {translating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Languages className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={() => {
              setTranslateOpen(false);
              openManualSearch();
            }}
            title={t.player.lyricsManualSearchTitle}
            aria-label={t.player.lyricsManualSearchTitle}
            className={`w-8 h-8 rounded-lg border border-white/10 flex items-center justify-center transition-colors ${
              searchOpen ? 'bg-rose-500/80 text-white' : 'bg-black/30 hover:bg-black/45 text-white/80 hover:text-white'
            }`}
          >
            <Search className="w-4 h-4" />
          </button>

          {!embedded && (
            <>
              {track.format === 'video' && onSwitchToVideo && (
                <button
                  type="button"
                  onClick={() =>
                    onSwitchToVideo(isOwnFullscreen || Boolean(document.fullscreenElement))
                  }
                  title={t.player.switchToVideoTitle}
                  aria-label={t.player.switchToVideoTitle}
                  className="px-2.5 h-8 rounded-lg bg-black/30 hover:bg-black/45 border border-white/10 text-white/85 hover:text-white flex items-center gap-1.5 text-xs font-semibold transition-colors"
                >
                  <Film className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{t.player.switchToVideoLabel}</span>
                </button>
              )}
              <button
                type="button"
                onClick={toggleFullscreen}
                title={isOwnFullscreen ? t.player.lyricsExitFullscreenTitle : t.player.lyricsFullscreenTitle}
                className="w-8 h-8 rounded-lg bg-black/30 hover:bg-black/45 border border-white/10 text-white/80 hover:text-white flex items-center justify-center transition-colors"
              >
                {isOwnFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
              </button>
              {!isOwnFullscreen && onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  title={t.common.close}
                  aria-label={t.common.close}
                  className="w-8 h-8 rounded-lg bg-black/30 hover:bg-black/45 border border-white/10 text-white/80 hover:text-white flex items-center justify-center transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </>
          )}
        </div>

        {/* Lyrics translation popover */}
        {translateOpen && (
          <div
            ref={translatePopoverRef}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
            className={`lyrics-popover absolute ${embedded ? 'top-[5.5rem] right-3' : 'top-14 right-3'} z-40 w-[min(19rem,calc(100%-1.5rem))] rounded-2xl shadow-2xl p-3 space-y-2.5`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold">{t.player.lyricsTranslateTitle}</span>
              {translating && (
                <span className="lyrics-popover-muted inline-flex items-center gap-1 text-[11px]">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  <span>{t.player.lyricsTranslating}</span>
                </span>
              )}
            </div>

            <div className="lyrics-popover-subtle grid grid-cols-3 gap-1 p-1 rounded-xl">
              {(
                [
                  { id: 'original', label: t.player.lyricsTranslateOriginal },
                  { id: 'dual', label: t.player.lyricsTranslateDual },
                  { id: 'translated', label: t.player.lyricsTranslateOnly }
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleSetTranslateMode(opt.id)}
                  className={`px-2 py-1.5 rounded-lg text-[11px] font-semibold transition-colors ${
                    translateMode === opt.id
                      ? 'bg-rose-500 text-white shadow'
                      : 'lyrics-popover-muted hover:opacity-100 opacity-80'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <ThemedDropdown
              value={translateLang}
              onChange={handleSetTranslateLang}
              ariaLabel={t.player.lyricsTranslateTitle}
              align="left"
              className="w-full"
              buttonClassName="!bg-[var(--bg-card)] !border-[var(--border-subtle)] !text-[var(--text-primary)]"
              menuClassName="!bg-[var(--bg-card)] !border-[var(--border-subtle)] !text-[var(--text-primary)]"
              options={LANGUAGE_OPTIONS.map((opt) => ({
                value: opt.id,
                label: `${opt.label} (${opt.badge})`
              }))}
            />

            {translateError && (
              <p className="text-[11px] text-rose-500 font-medium">{translateError}</p>
            )}
          </div>
        )}

        {/* Manual LRCLIB search popover */}
        {searchOpen && (
          <div
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
            className={`lyrics-popover absolute ${embedded ? 'top-[5.5rem] right-3' : 'top-14 right-3'} z-40 w-[min(24rem,calc(100%-1.5rem))] rounded-2xl shadow-2xl p-3 space-y-2.5`}
          >
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleRunManualSearch();
              }}
              className="flex items-center gap-1.5"
            >
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    setSearchOpen(false);
                  }
                }}
                placeholder={t.player.lyricsSearchPlaceholder}
                autoFocus
                className="lyrics-popover-subtle flex-1 min-w-0 px-2.5 py-1.5 rounded-lg text-xs placeholder:opacity-60 focus:outline-none focus:border-rose-400"
              />
              <button
                type="submit"
                disabled={searching || !searchQuery.trim()}
                className="px-2.5 py-1.5 rounded-lg bg-rose-500 hover:bg-rose-600 text-white disabled:opacity-40 text-xs font-semibold transition-colors flex-shrink-0"
              >
                {searching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : t.player.lyricsSearchBtn}
              </button>
              <input
                ref={lrcFileInputRef}
                type="file"
                accept=".lrc,.txt"
                onChange={(e) => void handleImportLrcFile(e)}
                className="hidden"
              />
              <button
                type="button"
                disabled={importingLrc}
                onClick={() => lrcFileInputRef.current?.click()}
                title={t.player.lyricsImportLrcBtn}
                className="lyrics-popover-subtle px-2 py-1.5 rounded-lg disabled:opacity-40 text-xs font-medium flex items-center gap-1 flex-shrink-0 transition-colors"
              >
                {importingLrc ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                <span>.lrc</span>
              </button>
            </form>

            {searchError && (
              <p className="text-[11px] text-rose-500 font-medium px-1">{searchError}</p>
            )}

            <div className="max-h-56 overflow-y-auto space-y-1.5 pr-0.5 custom-scrollbar">
              {searching && !searchResults?.length ? (
                <div className="lyrics-popover-muted py-5 flex items-center justify-center text-xs gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>{t.player.lyricsLoading}</span>
                </div>
              ) : searchResults && searchResults.length === 0 ? (
                <p className="lyrics-popover-muted py-4 text-center text-xs">{t.player.lyricsSearchEmpty}</p>
              ) : (
                (searchResults || []).map((cand) => (
                  <div
                    key={cand.id}
                    className="lyrics-popover-subtle p-2 rounded-xl flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold truncate">
                        {cand.trackName}
                        {cand.artistName ? ` — ${cand.artistName}` : ''}
                      </p>
                      <p className="lyrics-popover-muted text-[11px] truncate">
                        {cand.duration ? `${formatDuration(cand.duration)} · ` : ''}
                        {cand.preview}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={applyingCandidateId !== null}
                      onClick={() => void handleApplyCandidate(cand)}
                      className="px-2.5 py-1 rounded-lg bg-rose-500 hover:bg-rose-600 text-white disabled:opacity-40 text-[11px] font-semibold flex-shrink-0 transition-colors"
                    >
                      {applyingCandidateId === cand.id ? <Loader2 className="w-3 h-3 animate-spin" /> : t.player.lyricsApplyBtn}
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        <div className={`relative z-10 flex-1 w-full flex justify-center overflow-hidden px-[8%] sm:px-[10%] ${embedded ? 'pt-14 pb-28' : ''} ${isOwnFullscreen ? 'pb-24' : ''}`}>
          <div className="w-full max-w-[1600px] flex items-stretch justify-center gap-8 lg:gap-16 min-w-0 h-full">
          {/* Lyrics (left) */}
          <div
            ref={lyricsScrollRef}
            onWheel={() => (userScrollUntilRef.current = Date.now() + 3000)}
            onTouchMove={() => (userScrollUntilRef.current = Date.now() + 3000)}
            className="flex-1 min-w-0 overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [mask-image:linear-gradient(to_bottom,transparent_0%,black_14%,black_86%,transparent_100%)]"
          >
            <div className="py-[35vh] space-y-5 sm:space-y-7">
              {lyrics.loading ? (
                <div className="flex items-center gap-3 text-white/70 text-lg">
                  <Loader2 className="w-6 h-6 animate-spin" />
                  <span>{t.player.lyricsLoading}</span>
                </div>
              ) : lyrics.lines.length > 0 ? (
                renderedLines
              ) : (
                <div className="space-y-4">
                  <Mic2 className="w-10 h-10 text-white/60" />
                  <p className="text-lg text-white/75">{t.player.lyricsNotFound}</p>
                  {lyrics.missing && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          lyrics.retryFetch();
                        }}
                        className="px-4 py-2 rounded-xl bg-white/15 hover:bg-white/25 border border-white/20 text-white text-sm font-semibold transition-colors"
                      >
                        {t.player.lyricsFetchBtn}
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openManualSearch();
                        }}
                        className="px-4 py-2 rounded-xl bg-rose-500/80 hover:bg-rose-500 border border-rose-300/30 text-white text-sm font-semibold transition-colors flex items-center gap-1.5"
                      >
                        <Search className="w-4 h-4" />
                        <span>{t.player.lyricsManualSearchTitle}</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Artwork + song / artist (right) */}
          <div className="hidden md:flex flex-col justify-center flex-shrink-0 w-[clamp(14rem,27vw,30rem)]">
            <div className="aspect-square w-full rounded-xl overflow-hidden bg-black/30 shadow-2xl shadow-black/40 flex items-center justify-center">
              {track.thumbnail ? (
                <img src={track.thumbnail} alt={song} className="w-full h-full object-cover" />
              ) : (
                <Music className="w-16 h-16 text-white/60" />
              )}
            </div>
            <p className="mt-4 text-[clamp(1.15rem,1.6vw,2rem)] font-bold text-white truncate" title={song}>{song}</p>
            {artist && <p className="text-[clamp(0.9rem,1.15vw,1.35rem)] text-white/65 truncate" title={artist}>{artist}</p>}
          </div>
          </div>
        </div>

        {/* Fullscreen transport */}
        {isOwnFullscreen && (
          <div className="absolute bottom-0 inset-x-0 z-30 px-[8%] sm:px-[10%] pb-6 pt-10 bg-gradient-to-t from-black/50 to-transparent">
            <div className="max-w-[1600px] mx-auto">
            <div
              className="h-1.5 rounded-full bg-white/20 cursor-pointer mb-3"
              onClick={(e) => {
                if (!duration) return;
                const rect = e.currentTarget.getBoundingClientRect();
                lyrics.seekTo(((e.clientX - rect.left) / rect.width) * duration);
              }}
            >
              <div className="h-full rounded-full bg-white" style={{ width: `${progress}%` }} />
            </div>
            <div className="flex items-center justify-between text-white">
              <span className="text-xs font-mono text-white/70 w-24">
                {formatTime(lyrics.currentTime)} / {formatTime(duration)}
              </span>
              <div className="flex items-center gap-4">
                {onPrevious && (
                  <button type="button" onClick={onPrevious} title={t.player.previousTitle} className="p-2 text-white/80 hover:text-white">
                    <SkipBack className="w-5 h-5 fill-current" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={togglePlay}
                  title={isPlaying ? t.player.pauseTitle : t.player.playTitle}
                  className="w-11 h-11 rounded-full bg-white/90 hover:bg-white flex items-center justify-center text-black"
                >
                  {isPlaying ? <Pause className="w-5 h-5 fill-current" /> : <Play className="w-5 h-5 fill-current ml-0.5" />}
                </button>
                {onNext && (
                  <button type="button" onClick={onNext} title={t.player.nextTitle} className="p-2 text-white/80 hover:text-white">
                    <SkipForward className="w-5 h-5 fill-current" />
                  </button>
                )}
              </div>
              <div className="w-24" />
            </div>
            </div>
          </div>
        )}
      </div>
    );
  }
);

LyricsStage.displayName = 'LyricsStage';
export default LyricsStage;
