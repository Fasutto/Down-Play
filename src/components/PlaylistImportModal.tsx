import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  X,
  Link2,
  Upload,
  Music,
  Video,
  Loader2,
  Download,
  AlertCircle,
  Check,
  RotateCcw,
  ArrowLeft
} from 'lucide-react';
import {
  PlatformService,
  ExternalPlaylist,
  MatchedTrack
} from '../services/platform';
import { DownloadFormat, VideoCodec, VideoQuality } from '../types';
import { sanitizeFolderName } from '../utils/playlist';
import { useLanguage } from '../i18n/LanguageContext';
import { formatSubtitleLanguageName } from '../utils/subtitleStyle';
import { TitleTooltip } from './TitleTooltip';

interface PlaylistImportModalProps {
  isOpen: boolean;
  initialUrl?: string;
  cookiesBrowser?: string;
  cookiesFile?: string;
  spotifyClientId?: string;
  spotifyClientSecret?: string;
  defaultQuality?: VideoQuality;
  defaultCodec?: VideoCodec;
  onClose: () => void;
  onConfirmDownload: (options: {
    entries: { url: string; title: string; thumbnail?: string; duration?: number; format?: DownloadFormat; channel?: string }[];
    format: DownloadFormat;
    quality: VideoQuality;
    codec: VideoCodec;
    subtitleLang?: string;
    outputSubdir: string;
  }) => void;
}

function formatSec(seconds?: number): string {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return '';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export const PlaylistImportModal: React.FC<PlaylistImportModalProps> = ({
  isOpen,
  initialUrl = '',
  cookiesBrowser,
  cookiesFile,
  spotifyClientId,
  spotifyClientSecret,
  defaultQuality = 'best',
  defaultCodec = 'H264',
  onClose,
  onConfirmDownload
}) => {
  const { t, language } = useLanguage();
  const [inputTab, setInputTab] = useState<'url' | 'text'>('url');
  const [urlInput, setUrlInput] = useState(initialUrl);
  const [textInput, setTextInput] = useState('');
  const [fileNameHint, setFileNameHint] = useState<string | undefined>(undefined);
  const [loadingSource, setLoadingSource] = useState(false);
  const [sourceError, setSourceError] = useState<string | null>(null);

  const [playlist, setPlaylist] = useState<ExternalPlaylist | null>(null);
  const [folderName, setFolderName] = useState('');
  const [matchMode, setMatchMode] = useState<'audio' | 'video'>('audio');
  const [isMatching, setIsMatching] = useState(false);
  const [matchProgress, setMatchProgress] = useState({ completed: 0, total: 0 });
  const [matches, setMatches] = useState<MatchedTrack[]>([]);
  const [selectedIndices, setSelectedIndices] = useState<Set<number>>(new Set());
  const [subMode, setSubMode] = useState<'none' | 'all' | 'custom'>('none');
  const [subLangs, setSubLangs] = useState<string[]>([]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activeSessionRef = useRef<string>('');
  const abortRef = useRef<AbortController | null>(null);
  const userCancelledRef = useRef<boolean>(false);

  const stopActiveMatching = useCallback((byUser = true) => {
    if (byUser) {
      userCancelledRef.current = true;
    }
    if (activeSessionRef.current) {
      PlatformService.cancelPlaylistImport(activeSessionRef.current);
      activeSessionRef.current = '';
    }
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setIsMatching(false);
  }, []);

  const runMatching = useCallback(
    async (pl: ExternalPlaylist, mode: 'audio' | 'video') => {
      stopActiveMatching(false);
      userCancelledRef.current = false;
      const sessionId = `imp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      activeSessionRef.current = sessionId;
      const controller = new AbortController();
      abortRef.current = controller;

      setIsMatching(true);
      setSourceError(null);
      setMatchProgress({ completed: 0, total: pl.tracks.length });
      const seedMatches: MatchedTrack[] = pl.tracks.map((src, idx) => ({
        index: idx,
        source: src,
        matched: undefined,
        confidence: 0,
        matchMode: mode
      }));
      setMatches(seedMatches);
      setSelectedIndices(new Set());

      let completedCount = 0;

      try {
        const finalList = await PlatformService.matchImportedTracks(
          pl.tracks,
          mode,
          sessionId,
          (ev) => {
            if (activeSessionRef.current !== sessionId) return;
            completedCount = Math.max(completedCount, ev.completed);
            setMatchProgress((prev) => ({
              completed: Math.max(prev.completed, ev.completed),
              total: ev.total
            }));
            setMatches((prev) => {
              const next = [...prev];
              if (ev.item && ev.item.index >= 0 && ev.item.index < next.length) {
                next[ev.item.index] = ev.item;
              }
              return next;
            });
            if (ev.item?.matched) {
              setSelectedIndices((prev) => {
                const next = new Set(prev);
                next.add(ev.item.index);
                return next;
              });
            }
          },
          { cookiesBrowser, cookiesFile, signal: controller.signal }
        );
        if (activeSessionRef.current === sessionId && Array.isArray(finalList)) {
          if (finalList.length > 0) {
            completedCount = Math.max(completedCount, finalList.length);
            setMatches((prev) => {
              const merged = [...prev];
              for (const item of finalList) {
                if (item && item.index >= 0 && item.index < merged.length) {
                  merged[item.index] = item;
                }
              }
              return merged;
            });
            setSelectedIndices((prev) => {
              const next = new Set(prev);
              for (const item of finalList) {
                if (item?.matched) next.add(item.index);
              }
              return next;
            });
          }
          if (!userCancelledRef.current && completedCount < pl.tracks.length) {
            setSourceError(t.importModal.incompleteMatchError(completedCount, pl.tracks.length));
          }
        }
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          setSourceError(err?.message || 'Error matching tracks');
        }
      } finally {
        if (activeSessionRef.current === sessionId) {
          activeSessionRef.current = '';
          abortRef.current = null;
          setIsMatching(false);
        }
      }
    },
    [cookiesBrowser, cookiesFile, stopActiveMatching, t.importModal]
  );

  const handleLoadUrl = useCallback(
    async (targetUrl: string) => {
      const clean = targetUrl.trim();
      if (!clean) return;
      setLoadingSource(true);
      setSourceError(null);
      try {
        const loaded = await PlatformService.importExternalPlaylist(clean, {
          clientId: spotifyClientId,
          clientSecret: spotifyClientSecret
        });
        setPlaylist(loaded);
        setFolderName(sanitizeFolderName(loaded.title));
        runMatching(loaded, matchMode);
      } catch (err: any) {
        setSourceError(err?.message || 'Error importing playlist');
      } finally {
        setLoadingSource(false);
      }
    },
    [matchMode, runMatching, spotifyClientId, spotifyClientSecret]
  );

  useEffect(() => {
    if (!isOpen) {
      stopActiveMatching(true);
      return;
    }
    const cleanInit = initialUrl.trim();
    if (cleanInit) {
      setInputTab('url');
      setUrlInput(cleanInit);
      setPlaylist(null);
      setSourceError(null);
      handleLoadUrl(cleanInit);
    }
  }, [isOpen, initialUrl]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        stopActiveMatching(true);
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose, stopActiveMatching]);

  if (!isOpen) return null;

  const handleParseText = async (overrideContent?: string, overrideFilename?: string) => {
    const content = overrideContent ?? textInput;
    if (!content.trim()) return;
    setLoadingSource(true);
    setSourceError(null);
    try {
      const loaded = await PlatformService.parsePlaylistText(
        content,
        overrideFilename ?? fileNameHint
      );
      setPlaylist(loaded);
      setFolderName(sanitizeFolderName(loaded.title));
      runMatching(loaded, matchMode);
    } catch (err: any) {
      setSourceError(err?.message || 'Error parsing tracks');
    } finally {
      setLoadingSource(false);
    }
  };

  const handleModeSwitch = (nextMode: 'audio' | 'video') => {
    if (nextMode === matchMode) return;
    setMatchMode(nextMode);
    if (playlist) {
      runMatching(playlist, nextMode);
    }
  };

  const matchedCount = matches.filter((m) => Boolean(m.matched)).length;
  const selectableIndices = matches.filter((m) => Boolean(m.matched)).map((m) => m.index);
  const allSelected =
    selectableIndices.length > 0 && selectableIndices.every((i) => selectedIndices.has(i));

  const handleDownloadSelected = () => {
    if (!playlist) return;
    const entries = matches
      .filter((m) => selectedIndices.has(m.index) && m.matched)
      .map((m) => ({
        url: m.matched!.url,
        title: m.matched!.title,
        thumbnail: m.matched!.thumbnail || m.source.coverUrl,
        duration: m.matched!.duration ?? m.source.durationSecs,
        format: (matchMode === 'video' && m.matchMode !== 'audio-fallback' ? 'video' : 'audio') as DownloadFormat,
        channel: m.source.artist || m.matched!.uploader
      }));
    if (entries.length === 0) return;

    stopActiveMatching(true);
    const subtitleLang =
      matchMode === 'video'
        ? subMode === 'all'
          ? 'all'
          : subLangs.length > 0
            ? subLangs.join(',')
            : undefined
        : undefined;
    onConfirmDownload({
      entries,
      format: matchMode,
      quality: matchMode === 'audio' ? 'best' : defaultQuality,
      codec: defaultCodec,
      subtitleLang,
      outputSubdir: sanitizeFolderName(folderName || playlist.title)
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-6"
      onClick={() => {
        stopActiveMatching(true);
        onClose();
      }}
    >
      <div
        className="w-full max-w-3xl max-h-[88vh] rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[var(--border-subtle)] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-bold truncate">{t.importModal.title}</h2>
            <p className="text-xs text-slate-400 truncate mt-0.5">{t.importModal.subtitle}</p>
          </div>
          <button
            type="button"
            onClick={() => {
              stopActiveMatching(true);
              onClose();
            }}
            className="p-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] text-slate-300 transition-colors"
            title={t.common.close}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {!playlist ? (
            <div className="space-y-4">
              <div className="flex items-center gap-2 p-1 rounded-xl bg-white/[0.04] border border-white/[0.06] w-fit">
                <button
                  type="button"
                  onClick={() => {
                    setInputTab('url');
                    setSourceError(null);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors ${
                    inputTab === 'url' ? 'bg-rose-500 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>{t.importModal.tabUrl}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setInputTab('text');
                    setSourceError(null);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors ${
                    inputTab === 'text' ? 'bg-rose-500 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>{t.importModal.tabText}</span>
                </button>
              </div>

              {/* Format preference before fetching */}
              <div className="ws-panel-subtle p-3.5 space-y-2">
                <div className="text-xs font-semibold text-slate-300">{t.importModal.modeLabel}</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setMatchMode('audio')}
                    className={`p-2.5 rounded-xl border text-left transition-all ${
                      matchMode === 'audio'
                        ? 'bg-sky-500/15 border-sky-500/60'
                        : 'bg-white/[0.03] border-white/[0.08] opacity-75 hover:opacity-100'
                    }`}
                  >
                    <div className="flex items-center gap-2 text-xs font-semibold">
                      <Music className="w-4 h-4 text-sky-400" />
                      <span>{t.importModal.modeAudio}</span>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1">{t.importModal.modeAudioHint}</p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMatchMode('video')}
                    className={`p-2.5 rounded-xl border text-left transition-all ${
                      matchMode === 'video'
                        ? 'bg-rose-500/15 border-rose-500/60'
                        : 'bg-white/[0.03] border-white/[0.08] opacity-75 hover:opacity-100'
                    }`}
                  >
                    <div className="flex items-center gap-2 text-xs font-semibold">
                      <Video className="w-4 h-4 text-rose-400" />
                      <span>{t.importModal.modeVideo}</span>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1">{t.importModal.modeVideoHint}</p>
                  </button>
                </div>
              </div>

              {inputTab === 'url' ? (
                <div className="space-y-2.5">
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={urlInput}
                      onChange={(e) => setUrlInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleLoadUrl(urlInput);
                        }
                      }}
                      placeholder={t.importModal.urlPlaceholder}
                      className="flex-1 px-3.5 py-2.5 rounded-xl bg-white/[0.04] border border-white/[0.08] text-xs focus:outline-none focus:border-rose-500/60"
                    />
                    <button
                      type="button"
                      disabled={loadingSource || !urlInput.trim()}
                      onClick={() => handleLoadUrl(urlInput)}
                      className="btn-action-primary px-4 py-2.5 text-xs gap-1.5 disabled:opacity-50"
                    >
                      {loadingSource ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>{t.importModal.fetching}</span>
                        </>
                      ) : (
                        <span>{t.importModal.fetchBtn}</span>
                      )}
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-400">{t.importModal.supportedSourcesHint}</p>
                </div>
              ) : (
                <div className="space-y-3">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".csv,.m3u,.m3u8,.txt"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      const txt = await file.text();
                      setTextInput(txt);
                      setFileNameHint(file.name);
                      handleParseText(txt, file.name);
                    }}
                  />
                  <textarea
                    value={textInput}
                    onChange={(e) => setTextInput(e.target.value)}
                    rows={6}
                    placeholder={t.importModal.textPlaceholder}
                    className="w-full p-3 rounded-xl bg-white/[0.04] border border-white/[0.08] text-xs font-mono focus:outline-none focus:border-rose-500/60 resize-y"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="px-3.5 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium flex items-center gap-1.5 transition-colors"
                    >
                      <Upload className="w-3.5 h-3.5 text-amber-400" />
                      <span>{t.importModal.pickFileBtn}</span>
                    </button>
                    <button
                      type="button"
                      disabled={loadingSource || !textInput.trim()}
                      onClick={() => handleParseText()}
                      className="btn-action-primary px-4 py-2 text-xs gap-1.5 disabled:opacity-50"
                    >
                      {loadingSource && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>{t.importModal.parseTextBtn}</span>
                    </button>
                  </div>
                </div>
              )}

              {sourceError && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                  <span>{sourceError}</span>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {/* Top summary & mode switcher */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    stopActiveMatching(true);
                    setPlaylist(null);
                    setMatches([]);
                    setSourceError(null);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium flex items-center gap-1.5 transition-colors"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>{t.importModal.backToInput}</span>
                </button>

                <div className="flex items-center gap-1.5 p-1 rounded-xl bg-white/[0.04] border border-white/[0.06]">
                  <button
                    type="button"
                    onClick={() => handleModeSwitch('audio')}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors ${
                      matchMode === 'audio' ? 'bg-sky-500 text-white' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <Music className="w-3.5 h-3.5" />
                    <span>{t.importModal.modeAudio}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleModeSwitch('video')}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors ${
                      matchMode === 'video' ? 'bg-rose-500 text-white' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <Video className="w-3.5 h-3.5" />
                    <span>{t.importModal.modeVideo}</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-300">
                    {t.importModal.folderNameLabel}
                  </label>
                  <input
                    type="text"
                    value={folderName}
                    onChange={(e) => setFolderName(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-white/[0.04] border border-white/[0.08] text-xs focus:outline-none focus:border-rose-500/60"
                  />
                </div>
                <div className="text-[11px] text-slate-400">
                  {matchMode === 'audio' ? t.importModal.modeAudioHint : t.importModal.modeVideoHint}
                </div>
              </div>

              {isMatching && (
                <div className="ws-panel-subtle p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="flex items-center gap-2 font-medium">
                      <Loader2 className="w-3.5 h-3.5 text-rose-400 animate-spin" />
                      <span>{t.importModal.matchingProgress(matchProgress.completed, matchProgress.total)}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => stopActiveMatching(true)}
                      className="text-rose-400 hover:text-rose-300 font-medium"
                    >
                      {t.importModal.cancelMatch}
                    </button>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                    <div
                      className="h-full bg-rose-500 transition-all duration-300"
                      style={{
                        width: `${
                          matchProgress.total > 0
                            ? Math.round((matchProgress.completed / matchProgress.total) * 100)
                            : 0
                        }%`
                      }}
                    />
                  </div>
                </div>
              )}

              {sourceError && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300 flex items-center justify-between gap-2">
                  <span>{sourceError}</span>
                  <button
                    type="button"
                    onClick={() => runMatching(playlist, matchMode)}
                    className="px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-xs font-medium flex items-center gap-1"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>{t.importModal.rematchBtn}</span>
                  </button>
                </div>
              )}

              {playlist.truncated && (
                <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-amber-400 flex-shrink-0 mt-0.5" />
                    <span>{t.importModal.truncatedBanner}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      stopActiveMatching(true);
                      setPlaylist(null);
                      setMatches([]);
                      setSourceError(null);
                      setInputTab('text');
                    }}
                    className="px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 text-xs font-semibold whitespace-nowrap self-start sm:self-auto"
                  >
                    {t.importModal.truncatedCsvBtn}
                  </button>
                </div>
              )}

              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>
                  {matchedCount} / {matches.length} {t.importModal.matchedBadge}
                </span>
                <button
                  type="button"
                  disabled={selectableIndices.length === 0}
                  onClick={() =>
                    setSelectedIndices(allSelected ? new Set() : new Set(selectableIndices))
                  }
                  className="text-rose-400 hover:text-rose-300 font-medium disabled:opacity-40"
                >
                  {allSelected ? t.importModal.deselectAll : t.importModal.selectAll}
                </button>
              </div>

              {matchMode === 'video' && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-300">
                      {t.analyzer.subtitlesLabel}
                      {subMode === 'all' ? (
                        <span className="ml-1.5 text-[10px] font-mono px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300">
                          {t.analyzer.playlistSubtitlesAll}
                        </span>
                      ) : subLangs.length > 0 ? (
                        <span className="ml-1.5 text-[10px] font-mono px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300">
                          {subLangs.length}
                        </span>
                      ) : null}
                    </span>
                    {subMode !== 'none' && (
                      <button
                        type="button"
                        onClick={() => {
                          setSubMode('none');
                          setSubLangs([]);
                        }}
                        className="text-[11px] text-slate-400 hover:text-white transition-colors"
                      >
                        {t.analyzer.subtitlesNone}
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5 p-2 rounded-xl bg-white/[0.03] border border-white/[0.06]">
                    <button
                      type="button"
                      onClick={() => {
                        if (subMode === 'all') {
                          setSubMode('none');
                        } else {
                          setSubMode('all');
                          setSubLangs([]);
                        }
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors border ${
                        subMode === 'all'
                          ? 'bg-rose-500/25 border-rose-500/50 text-white font-semibold'
                          : 'bg-white/[0.04] hover:bg-white/[0.09] border-white/[0.06] text-slate-300'
                      }`}
                    >
                      {t.analyzer.playlistSubtitlesAll}
                    </button>
                    {['en', 'es', 'ko', 'ja', 'pt', 'fr', 'de', 'zh'].map((lang) => {
                      const active = subMode === 'custom' && subLangs.includes(lang);
                      const langLabel = formatSubtitleLanguageName(lang, language);
                      return (
                        <TitleTooltip key={lang} text={langLabel}>
                          <button
                            type="button"
                            aria-label={`${langLabel} (${lang})`}
                            onClick={() => {
                              setSubLangs((prev) => {
                                const next = prev.includes(lang)
                                  ? prev.filter((l) => l !== lang)
                                  : [...prev, lang];
                                setSubMode(next.length > 0 ? 'custom' : 'none');
                                return next;
                              });
                            }}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-mono transition-colors border ${
                              active
                                ? 'bg-rose-500/25 border-rose-500/50 text-white font-semibold'
                                : 'bg-white/[0.04] hover:bg-white/[0.09] border-white/[0.06] text-slate-300'
                            }`}
                          >
                            {lang}
                          </button>
                        </TitleTooltip>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1">
                {matches.map((item) => {
                  const hasMatch = Boolean(item.matched);
                  const checked = selectedIndices.has(item.index);
                  return (
                    <label
                      key={item.index}
                      className={`flex items-center gap-2.5 p-2.5 rounded-xl border transition-colors ${
                        hasMatch
                          ? 'bg-white/[0.03] hover:bg-white/[0.06] border-white/[0.06] cursor-pointer'
                          : 'bg-white/[0.015] border-white/[0.04] opacity-60 cursor-not-allowed'
                      }`}
                    >
                      <input
                        type="checkbox"
                        disabled={!hasMatch}
                        checked={checked}
                        onChange={() => {
                          setSelectedIndices((prev) => {
                            const next = new Set(prev);
                            if (next.has(item.index)) next.delete(item.index);
                            else next.add(item.index);
                            return next;
                          });
                        }}
                        className="w-3.5 h-3.5 accent-rose-500 flex-shrink-0"
                      />
                      <span className="text-[10px] font-mono text-slate-500 w-5 text-right flex-shrink-0">
                        {item.index + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <TitleTooltip
                          as="div"
                          text={
                            item.source.artist
                              ? `${item.source.artist} — ${item.source.title}`
                              : item.source.title
                          }
                          className="text-xs font-medium truncate"
                        />
                        {hasMatch ? (
                          <div className="text-[11px] text-emerald-400/90 truncate flex items-center gap-1.5 mt-0.5">
                            <Check className="w-3 h-3 flex-shrink-0" />
                            {matchMode === 'video' && (
                              <span
                                className={`px-1.5 py-0.2 rounded text-[10px] font-semibold flex-shrink-0 ${
                                  item.matchMode === 'audio-fallback'
                                    ? 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                                    : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                                }`}
                              >
                                {item.matchMode === 'audio-fallback'
                                  ? t.importModal.fallbackAudioBadge
                                  : t.importModal.officialMvBadge}
                              </span>
                            )}
                            <span className="truncate">
                              {item.matched!.uploader ? `${item.matched!.uploader} • ` : ''}
                              {item.matched!.title}
                            </span>
                            {formatSec(item.matched!.duration ?? item.source.durationSecs) && (
                              <span className="font-mono opacity-80 flex-shrink-0">
                                ({formatSec(item.matched!.duration ?? item.source.durationSecs)})
                              </span>
                            )}
                          </div>
                        ) : !isMatching ? (
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {t.importModal.unmatchedBadge}
                          </div>
                        ) : null}
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        {playlist && (
          <div className="px-5 py-3.5 border-t border-[var(--border-subtle)] flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                stopActiveMatching(true);
                onClose();
              }}
              className="px-4 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium transition-colors"
            >
              {t.common.close}
            </button>
            <button
              type="button"
              disabled={selectedIndices.size === 0}
              onClick={handleDownloadSelected}
              className="btn-action-primary px-5 py-2 text-xs gap-2 disabled:opacity-40"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{t.importModal.downloadSelected(selectedIndices.size)}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
