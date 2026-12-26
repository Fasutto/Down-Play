import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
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
  ArrowLeft,
  ArrowUpDown,
  LogIn
} from 'lucide-react';
import {
  PlatformService,
  ExternalPlaylist,
  MatchedTrack
} from '../../../infrastructure/platform/platform';
import { DownloadFormat, PlaylistEntry, VideoCodec, VideoQuality } from '../../../shared/types';
import { joinDownloadPath, sanitizeFolderName } from '../../analyzer/domain/playlist';
import { useLanguage } from '../../../app/providers/LanguageContext';
import { TitleTooltip } from '../../../shared/ui/TitleTooltip';
import { SegmentedPills } from '../../../shared/ui/SegmentedPills';
import { SkeletonHandoff } from '../../../shared/ui/SkeletonHandoff';
import { SubtitlePicker } from '../../analyzer/ui/SubtitlePicker';
import { extractRawErrorMessage, localizeImportError } from '../domain/importErrors';
import {
  buildExistingDuplicateKeySet,
  isTrackInDuplicateKeySet,
} from '../domain/importDuplicates';
import { detectExternalPlaylistSource } from '../domain/externalPlaylistUrl';
import { formatDuration } from '../../analyzer/domain/timeRange';

interface PlaylistImportModalProps {
  isOpen: boolean;
  initialUrl?: string;
  downloadPath?: string;
  cookiesBrowser?: string;
  cookiesFile?: string;
  defaultQuality?: VideoQuality;
  defaultCodec?: VideoCodec;
  onClose: () => void;
  onConfirmDownload: (options: {
    entries: { url: string; title: string; thumbnail?: string; duration?: number; format?: DownloadFormat; channel?: string; playlistIndex?: number }[];
    playlistTotal?: number;
    format: DownloadFormat;
    quality: VideoQuality;
    codec: VideoCodec;
    subtitleLang?: string;
    outputSubdir: string;
  }) => void;
}

const CLOSED_RESET_TTL_MS = 5 * 60 * 1000;

interface PersistedImportDraft {
  inputTab: 'url' | 'text';
  urlInput: string;
  textInput: string;
  fileNameHint?: string;
  sourceError: string | null;
  playlist: ExternalPlaylist | null;
  folderName: string;
  matchMode: 'audio' | 'video';
  matchProgress: { completed: number; total: number };
  matches: MatchedTrack[];
  selectedIndices: number[];
  skipExisting: boolean;
  subMode: 'none' | 'all' | 'custom';
  subLangs: string[];
  closedAt: number | null;
}

let persistedImportDraft: PersistedImportDraft | null = null;

function getValidPersistedDraft(): PersistedImportDraft | null {
  if (!persistedImportDraft) return null;
  if (
    persistedImportDraft.closedAt !== null &&
    Date.now() - persistedImportDraft.closedAt >= CLOSED_RESET_TTL_MS
  ) {
    persistedImportDraft = null;
    return null;
  }
  return persistedImportDraft;
}

function formatSec(seconds?: number): string {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return '';
  return formatDuration(seconds);
}

export const PlaylistImportModal: React.FC<PlaylistImportModalProps> = ({
  isOpen,
  initialUrl = '',
  downloadPath,
  cookiesBrowser,
  cookiesFile,
  defaultQuality = 'best',
  defaultCodec = 'VP9',
  onClose,
  onConfirmDownload
}) => {
  const { t } = useLanguage();
  const initialDraftRef = useRef<PersistedImportDraft | null>(getValidPersistedDraft());
  const d = initialDraftRef.current;

  const [inputTab, setInputTab] = useState<'url' | 'text'>(d?.inputTab ?? 'url');
  const [urlInput, setUrlInput] = useState(initialUrl || d?.urlInput || '');
  const [textInput, setTextInput] = useState(d?.textInput ?? '');
  const [fileNameHint, setFileNameHint] = useState<string | undefined>(d?.fileNameHint);
  const [loadingSource, setLoadingSource] = useState(false);
  const [sourceError, setSourceError] = useState<string | null>(d?.sourceError ?? null);

  const [playlist, setPlaylist] = useState<ExternalPlaylist | null>(d?.playlist ?? null);
  const [folderName, setFolderName] = useState(d?.folderName ?? '');
  const [matchMode, setMatchMode] = useState<'audio' | 'video'>(d?.matchMode ?? 'audio');
  const [isMatching, setIsMatching] = useState(false);
  const [matchProgress, setMatchProgress] = useState(
    d?.matchProgress ?? { completed: 0, total: 0 }
  );
  const [matches, setMatches] = useState<MatchedTrack[]>(d?.matches ?? []);
  const [selectedIndices, setSelectedIndices] = useState<Set<number>>(
    () => new Set(d?.selectedIndices ?? [])
  );
  const [rootLibraryEntries, setRootLibraryEntries] = useState<
    Array<{ title: string; format: 'audio' | 'video' }>
  >([]);
  const [subLibraryEntries, setSubLibraryEntries] = useState<
    Array<{ title: string; format: 'audio' | 'video' }>
  >([]);
  const [skipExisting, setSkipExisting] = useState(d?.skipExisting ?? true);
  const [openAltRowIndex, setOpenAltRowIndex] = useState<number | null>(null);
  const [subMode, setSubMode] = useState<'none' | 'all' | 'custom'>(d?.subMode ?? 'none');
  const [subLangs, setSubLangs] = useState<string[]>(d?.subLangs ?? []);
  const resetTimerRef = useRef<number | null>(null);
  const justResetRef = useRef(false);
  const backdropMouseDownRef = useRef(false);

  const { existingAudioKeySet, existingVideoKeySet } = useMemo(() => {
    const allEntries = [...subLibraryEntries, ...rootLibraryEntries];
    return {
      existingAudioKeySet: buildExistingDuplicateKeySet(
        allEntries.filter((entry) => entry.format === 'audio').map((entry) => entry.title)
      ),
      existingVideoKeySet: buildExistingDuplicateKeySet(
        allEntries.filter((entry) => entry.format === 'video').map((entry) => entry.title)
      )
    };
  }, [subLibraryEntries, rootLibraryEntries]);

  const duplicateIndices = useMemo(() => {
    const indices = new Set<number>();
    for (const item of matches) {
      if (!item?.matched) continue;
      const effectiveFormat =
        matchMode === 'video' && item.matchMode !== 'audio-fallback' ? 'video' : 'audio';
      const keySet = effectiveFormat === 'video' ? existingVideoKeySet : existingAudioKeySet;
      if (isTrackInDuplicateKeySet(item, keySet)) {
        indices.add(item.index);
      }
    }
    return indices;
  }, [matches, matchMode, existingAudioKeySet, existingVideoKeySet]);

  const skipExistingRef = useRef(skipExisting);
  skipExistingRef.current = skipExisting;
  const matchModeRef = useRef(matchMode);
  matchModeRef.current = matchMode;
  const existingAudioKeySetRef = useRef(existingAudioKeySet);
  existingAudioKeySetRef.current = existingAudioKeySet;
  const existingVideoKeySetRef = useRef(existingVideoKeySet);
  existingVideoKeySetRef.current = existingVideoKeySet;

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activeSessionRef = useRef<string>('');
  const abortRef = useRef<AbortController | null>(null);
  const userCancelledRef = useRef<boolean>(false);
  const loadRequestIdRef = useRef(0);
  const inFlightUrlRef = useRef<string | null>(null);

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
    async (
      pl: ExternalPlaylist,
      mode: 'audio' | 'video',
      opts?: { includeExisting?: boolean }
    ) => {
      stopActiveMatching(false);
      userCancelledRef.current = false;
      const sessionId = `imp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      activeSessionRef.current = sessionId;
      const controller = new AbortController();
      abortRef.current = controller;

      const shouldSkipExisting = !opts?.includeExisting && skipExistingRef.current;
      const preKeySet =
        mode === 'video' ? existingVideoKeySetRef.current : existingAudioKeySetRef.current;

      const seedMatches: MatchedTrack[] = pl.tracks.map((src, idx) => ({
        index: idx,
        source: src,
        matched: undefined,
        confidence: 0,
        matchMode: mode
      }));
      const toMatchEntries: { origIdx: number; track: ExternalPlaylist['tracks'][number] }[] = [];
      let preSkippedCount = 0;
      for (let idx = 0; idx < pl.tracks.length; idx++) {
        const src = pl.tracks[idx];
        if (shouldSkipExisting && isTrackInDuplicateKeySet({ index: idx, source: src }, preKeySet)) {
          preSkippedCount++;
        } else {
          toMatchEntries.push({ origIdx: idx, track: src });
        }
      }

      setSourceError(null);
      setMatches(seedMatches);
      setSelectedIndices(new Set());
      setMatchProgress({ completed: preSkippedCount, total: pl.tracks.length });

      if (toMatchEntries.length === 0) {
        activeSessionRef.current = '';
        abortRef.current = null;
        setIsMatching(false);
        return;
      }

      setIsMatching(true);
      let completedCount = preSkippedCount;

      try {
        const finalList = await PlatformService.matchImportedTracks(
          toMatchEntries.map((e) => e.track),
          mode,
          sessionId,
          (ev) => {
            if (activeSessionRef.current !== sessionId) return;
            const totalDone = preSkippedCount + ev.completed;
            completedCount = Math.max(completedCount, totalDone);
            setMatchProgress((prev) => ({
              completed: Math.max(prev.completed, totalDone),
              total: pl.tracks.length
            }));
            const mappedEntry =
              ev.item && ev.item.index >= 0 && ev.item.index < toMatchEntries.length
                ? toMatchEntries[ev.item.index]
                : null;
            if (!mappedEntry || !ev.item) return;
            const remapped: MatchedTrack = { ...ev.item, index: mappedEntry.origIdx };
            setMatches((prev) => {
              const next = [...prev];
              if (remapped.index >= 0 && remapped.index < next.length) {
                next[remapped.index] = remapped;
              }
              return next;
            });
            if (
              remapped.matched &&
              (!skipExistingRef.current ||
                !isTrackInDuplicateKeySet(
                  remapped,
                  matchModeRef.current === 'video' && remapped.matchMode !== 'audio-fallback'
                    ? existingVideoKeySetRef.current
                    : existingAudioKeySetRef.current
                ))
            ) {
              setSelectedIndices((prev) => {
                const next = new Set(prev);
                next.add(remapped.index);
                return next;
              });
            }
          },
          { cookiesBrowser, cookiesFile, signal: controller.signal }
        );
        if (activeSessionRef.current === sessionId && Array.isArray(finalList)) {
          if (finalList.length > 0) {
            completedCount = Math.max(completedCount, preSkippedCount + finalList.length);
            const remappedList: MatchedTrack[] = [];
            for (const item of finalList) {
              if (!item || item.index < 0 || item.index >= toMatchEntries.length) continue;
              remappedList.push({ ...item, index: toMatchEntries[item.index].origIdx });
            }
            setMatches((prev) => {
              const merged = [...prev];
              for (const item of remappedList) {
                if (item.index >= 0 && item.index < merged.length) {
                  merged[item.index] = item;
                }
              }
              return merged;
            });
            setSelectedIndices((prev) => {
              const next = new Set(prev);
              for (const item of remappedList) {
                if (
                  item?.matched &&
                  (!skipExistingRef.current ||
                    !isTrackInDuplicateKeySet(
                      item,
                      matchModeRef.current === 'video' && item.matchMode !== 'audio-fallback'
                        ? existingVideoKeySetRef.current
                        : existingAudioKeySetRef.current
                    ))
                ) {
                  next.add(item.index);
                }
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
          setSourceError(extractRawErrorMessage(err, 'ERR_GENERIC_MATCH'));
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
      if (inFlightUrlRef.current === clean) return;
      const reqId = ++loadRequestIdRef.current;
      inFlightUrlRef.current = clean;
      setLoadingSource(true);
      setSourceError(null);
      try {
        const loaded = await PlatformService.importExternalPlaylist(clean);
        if (loadRequestIdRef.current !== reqId) return;
        setPlaylist(loaded);
        setFolderName(sanitizeFolderName(loaded.title));
        runMatching(loaded, matchMode);
      } catch (err: any) {
        if (loadRequestIdRef.current !== reqId) return;
        setSourceError(extractRawErrorMessage(err, 'ERR_GENERIC_IMPORT'));
      } finally {
        if (loadRequestIdRef.current === reqId) {
          inFlightUrlRef.current = null;
          setLoadingSource(false);
        }
      }
    },
    [matchMode, runMatching]
  );

  const resetModalState = useCallback(() => {
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
    loadRequestIdRef.current++;
    inFlightUrlRef.current = null;
    stopActiveMatching(true);
    justResetRef.current = true;
    persistedImportDraft = null;
    setInputTab('url');
    setUrlInput('');
    setTextInput('');
    setFileNameHint(undefined);
    setLoadingSource(false);
    setSourceError(null);
    setPlaylist(null);
    setFolderName('');
    setMatchMode('audio');
    setMatchProgress({ completed: 0, total: 0 });
    setMatches([]);
    setSelectedIndices(new Set());
    setOpenAltRowIndex(null);
    setSubMode('none');
    setSubLangs([]);
  }, [stopActiveMatching]);

  useEffect(() => {
    if (justResetRef.current) {
      justResetRef.current = false;
      return;
    }
    const hasContent =
      Boolean(urlInput.trim()) ||
      Boolean(textInput.trim()) ||
      Boolean(fileNameHint) ||
      Boolean(playlist) ||
      matches.length > 0;
    if (!hasContent) {
      persistedImportDraft = null;
      return;
    }
    persistedImportDraft = {
      inputTab,
      urlInput,
      textInput,
      fileNameHint,
      sourceError,
      playlist,
      folderName,
      matchMode,
      matchProgress,
      matches,
      selectedIndices: Array.from(selectedIndices),
      skipExisting,
      subMode,
      subLangs,
      closedAt: isOpen ? null : (persistedImportDraft?.closedAt ?? Date.now())
    };
  }, [
    inputTab,
    urlInput,
    textInput,
    fileNameHint,
    sourceError,
    playlist,
    folderName,
    matchMode,
    matchProgress,
    matches,
    selectedIndices,
    skipExisting,
    subMode,
    subLangs,
    isOpen
  ]);

  useEffect(() => {
    if (!isOpen) {
      if (persistedImportDraft && persistedImportDraft.closedAt === null) {
        persistedImportDraft.closedAt = Date.now();
      }
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
      }
      resetTimerRef.current = window.setTimeout(() => {
        resetTimerRef.current = null;
        resetModalState();
      }, CLOSED_RESET_TTL_MS);
      return;
    }

    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
    if (persistedImportDraft) {
      if (
        persistedImportDraft.closedAt !== null &&
        Date.now() - persistedImportDraft.closedAt >= CLOSED_RESET_TTL_MS
      ) {
        resetModalState();
      } else {
        persistedImportDraft.closedAt = null;
      }
    }

    const cleanInit = initialUrl.trim();
    if (cleanInit) {
      setInputTab('url');
      setUrlInput(cleanInit);
      setPlaylist(null);
      setSourceError(null);
      handleLoadUrl(cleanInit);
    }
  }, [isOpen, initialUrl, resetModalState]);

  useEffect(() => {
    return () => {
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
        resetTimerRef.current = null;
      }
      if (persistedImportDraft && persistedImportDraft.closedAt === null) {
        persistedImportDraft.closedAt = Date.now();
      }
      stopActiveMatching(true);
    };
  }, [stopActiveMatching]);

  useEffect(() => {
    if (!isOpen || !downloadPath) {
      setRootLibraryEntries([]);
      return;
    }
    let cancelled = false;
    PlatformService.getLocalLibrary(downloadPath)
      .then((items) => {
        if (cancelled) return;
        setRootLibraryEntries(
          items
            .map((item) => ({
              title: item.title || item.fileName || '',
              format: (item.format === 'video' ? 'video' : 'audio') as 'audio' | 'video'
            }))
            .filter((entry) => Boolean(entry.title))
        );
      })
      .catch(() => {
        if (!cancelled) setRootLibraryEntries([]);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, downloadPath]);

  useEffect(() => {
    if (!isOpen || !playlist || !downloadPath) {
      setSubLibraryEntries([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const sub = sanitizeFolderName(folderName || playlist.title);
        const targetDir = joinDownloadPath(downloadPath, sub);
        const subItems = await PlatformService.getLocalLibrary(targetDir).catch(() => []);
        if (cancelled) return;
        setSubLibraryEntries(
          subItems
            .map((item) => ({
              title: item.title || item.fileName || '',
              format: (item.format === 'video' ? 'video' : 'audio') as 'audio' | 'video'
            }))
            .filter((entry) => Boolean(entry.title))
        );
      } catch {
        // ignore
      }
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isOpen, playlist, downloadPath, folderName]);

  useEffect(() => {
    if (!skipExisting || duplicateIndices.size === 0) return;
    setSelectedIndices((prev) => {
      let changed = false;
      const next = new Set(prev);
      for (const idx of duplicateIndices) {
        if (next.delete(idx)) changed = true;
      }
      return changed ? next : prev;
    });
  }, [duplicateIndices, skipExisting]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (openAltRowIndex !== null) {
          setOpenAltRowIndex(null);
          return;
        }
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose, openAltRowIndex]);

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
      setSourceError(extractRawErrorMessage(err, 'ERR_GENERIC_PARSE'));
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
  const skippedExistingCount = skipExisting
    ? matches.filter((m) => !m.matched && duplicateIndices.has(m.index)).length
    : 0;
  const selectableIndices = matches
    .filter((m) => Boolean(m.matched) && (!skipExisting || !duplicateIndices.has(m.index)))
    .map((m) => m.index);
  const allSelected =
    selectableIndices.length > 0 && selectableIndices.every((i) => selectedIndices.has(i));

  const handleDownloadSelected = () => {
    if (!playlist) return;
    const entries = matches
      .filter((m) => selectedIndices.has(m.index) && m.matched)
      .sort((a, b) => a.index - b.index)
      .map((m) => ({
        url: m.matched!.url,
        title: m.matched!.title,
        thumbnail: m.matched!.thumbnail || m.source.coverUrl,
        duration: m.matched!.duration ?? m.source.durationSecs,
        format: (matchMode === 'video' && m.matchMode !== 'audio-fallback' ? 'video' : 'audio') as DownloadFormat,
        channel: m.source.artist || m.matched!.uploader,
        playlistIndex: m.index + 1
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
      playlistTotal: playlist.tracks.length,
      format: matchMode,
      quality: matchMode === 'audio' ? 'best' : defaultQuality,
      codec: defaultCodec,
      subtitleLang,
      outputSubdir: sanitizeFolderName(folderName || playlist.title)
    });
    resetModalState();
    onClose();
  };

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6"
      onMouseDown={(e) => {
        backdropMouseDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (backdropMouseDownRef.current && e.target === e.currentTarget) {
          onClose();
        }
        backdropMouseDownRef.current = false;
      }}
    >
      <div
        aria-hidden="true"
        className="fixed inset-0 bg-black/75 backdrop-blur-sm pointer-events-none"
      />
      <div
        className="relative z-10 isolate [transform:translateZ(0)] [backface-visibility:hidden] w-full max-w-3xl max-h-[88vh] rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] shadow-2xl flex flex-col overflow-hidden"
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
              onClose();
            }}
            className="p-2 rounded-[7px] bg-white/[0.05] hover:bg-white/[0.1] text-slate-300 transition-colors"
            title={t.common.close}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {!playlist && !loadingSource ? (
            <div className="space-y-4">
              <SegmentedPills
                value={inputTab}
                className="w-fit"
                buttonClassName="px-3 py-1.5"
                onChange={(tab) => {
                  setInputTab(tab);
                  setSourceError(null);
                }}
                options={[
                  { value: 'url', label: t.importModal.tabUrl, icon: <Link2 className="w-3.5 h-3.5" /> },
                  { value: 'text', label: t.importModal.tabText, icon: <Upload className="w-3.5 h-3.5" /> },
                ]}
              />

              {/* Format preference before fetching */}
              <div className="ws-panel-subtle !rounded-[20px] p-3 space-y-2.5">
                <div className="text-xs font-semibold text-slate-300">{t.importModal.modeLabel}</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setMatchMode('audio')}
                    className={`p-2.5 rounded-[7px] border text-left transition-all ${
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
                    className={`p-2.5 rounded-[7px] border text-left transition-all ${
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
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300 space-y-2.5">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                    <span>{localizeImportError(sourceError, t.importModal.errors, t.importModal.errors.genericImport)}</span>
                  </div>
                  {(sourceError.startsWith('ERR_AMAZON_') ||
                    sourceError.startsWith('ERR_SPOTIFY_') ||
                    sourceError.startsWith('ERR_APPLE_') ||
                    detectExternalPlaylistSource(urlInput) === 'amazon' ||
                    detectExternalPlaylistSource(urlInput) === 'spotify' ||
                    detectExternalPlaylistSource(urlInput) === 'apple') &&
                    PlatformService.getPlatform() === 'tauri' && (
                    <div className="flex flex-wrap items-center gap-2 pl-6">
                      {(sourceError.startsWith('ERR_SPOTIFY_') || detectExternalPlaylistSource(urlInput) === 'spotify') ? (
                        <button
                          type="button"
                          onClick={() => PlatformService.openSpotifyLoginWebview(urlInput).then((ok) => { if (ok) handleLoadUrl(urlInput); }).catch(() => {})}
                          className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200 text-xs font-semibold flex items-center gap-1.5 transition-colors"
                        >
                          <LogIn className="w-3.5 h-3.5" />
                          <span>{t.importModal.signInSpotifyBtn}</span>
                        </button>
                      ) : (sourceError.startsWith('ERR_APPLE_') || detectExternalPlaylistSource(urlInput) === 'apple') ? (
                        <button
                          type="button"
                          onClick={() => PlatformService.openAppleLoginWebview(urlInput).then((ok) => { if (ok) handleLoadUrl(urlInput); }).catch(() => {})}
                          className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200 text-xs font-semibold flex items-center gap-1.5 transition-colors"
                        >
                          <LogIn className="w-3.5 h-3.5" />
                          <span>{t.importModal.signInAppleBtn}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => PlatformService.openAmazonLoginWebview(urlInput).then((ok) => { if (ok) handleLoadUrl(urlInput); }).catch(() => {})}
                          className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200 text-xs font-semibold flex items-center gap-1.5 transition-colors"
                        >
                          <LogIn className="w-3.5 h-3.5" />
                          <span>{t.importModal.signInAmazonBtn}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleLoadUrl(urlInput)}
                        className="px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-slate-200 text-xs font-medium flex items-center gap-1.5 transition-colors"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>{t.importModal.retryLoadBtn}</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <SkeletonHandoff
              isLoading={loadingSource || !playlist}
              skeleton={
                <div className="space-y-3" aria-hidden="true">
                  <div className="h-10 w-full rounded-xl skeleton-box" />
                  {Array.from({ length: 6 }).map((_, idx) => (
                    <div key={idx} className="flex items-center gap-3 p-2.5 rounded-xl border border-white/[0.06]">
                      <div className="w-4 h-4 rounded skeleton-box flex-shrink-0" />
                      <div className="w-9 h-9 rounded-lg skeleton-box flex-shrink-0" />
                      <div className="flex-1 space-y-1.5">
                        <div className="h-3 w-2/3 rounded skeleton-box" />
                        <div className="h-2.5 w-1/3 rounded skeleton-box" />
                      </div>
                      <div className="w-14 h-7 rounded-[7px] skeleton-box flex-shrink-0" />
                    </div>
                  ))}
                </div>
              }
            >
              {playlist ? (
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
                  <span>{localizeImportError(sourceError, t.importModal.errors, t.importModal.errors.genericMatch)}</span>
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
                    <span>
                      {playlist.source !== 'spotify' && playlist.totalTracksHint
                        ? t.importModal.truncatedBannerPartial(playlist.tracks.length, playlist.totalTracksHint)
                        : t.importModal.truncatedBanner}
                    </span>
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

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                <span>
                  {skippedExistingCount > 0 ? (
                    skippedExistingCount === matches.length ? (
                      <>
                        {skippedExistingCount} / {matches.length} {t.importModal.alreadyInLibraryBadge}
                      </>
                    ) : (
                      <>
                        {matchedCount} / {matches.length - skippedExistingCount} {t.importModal.matchedBadge} · {skippedExistingCount} {t.importModal.alreadyInLibraryBadge}
                      </>
                    )
                  ) : (
                    <>
                      {matchedCount} / {matches.length} {t.importModal.matchedBadge}
                    </>
                  )}
                </span>
                <div className="flex items-center gap-3">
                  {duplicateIndices.size > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const nextSkip = !skipExisting;
                        setSkipExisting(nextSkip);
                        if (
                          !nextSkip &&
                          playlist &&
                          matches.some((item) => duplicateIndices.has(item.index) && !item.matched)
                        ) {
                          runMatching(playlist, matchMode, { includeExisting: true });
                          return;
                        }
                        setSelectedIndices((prev) => {
                          const next = new Set(prev);
                          for (const item of matches) {
                            if (!item.matched || !duplicateIndices.has(item.index)) continue;
                            if (nextSkip) next.delete(item.index);
                            else next.add(item.index);
                          }
                          return next;
                        });
                      }}
                      className={`px-2 py-0.5 rounded-lg border text-[11px] font-medium transition-colors ${
                        skipExisting
                          ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                          : 'bg-white/[0.04] border-white/[0.08] text-slate-300 hover:bg-white/[0.08]'
                      }`}
                    >
                      {skipExisting
                        ? t.importModal.includeExistingLabel(duplicateIndices.size)
                        : t.importModal.skipExistingLabel(duplicateIndices.size)}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={selectableIndices.length === 0}
                    onClick={() =>
                      setSelectedIndices(
                        allSelected
                          ? new Set()
                          : new Set(
                              selectableIndices.filter(
                                (idx) => !skipExisting || !duplicateIndices.has(idx)
                              )
                            )
                      )
                    }
                    className="text-rose-400 hover:text-rose-300 font-medium disabled:opacity-40"
                  >
                    {allSelected ? t.importModal.deselectAll : t.importModal.selectAll}
                  </button>
                </div>
              </div>

              {matchMode === 'video' && (
                <SubtitlePicker
                  mode="playlist"
                  subMode={subMode}
                  selectedLangs={subLangs}
                  onChange={(nextMode, nextLangs) => {
                    setSubMode(nextMode);
                    setSubLangs(nextLangs);
                  }}
                />
              )}

              <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1">
                {matches.map((item) => {
                  const hasMatch = Boolean(item.matched);
                  const checked = selectedIndices.has(item.index);
                  const isDuplicate = duplicateIndices.has(item.index);
                  const altCandidates: PlaylistEntry[] = [];
                  const seenAlt = new Set<string>();
                  for (const cand of [
                    ...(item.matched ? [item.matched] : []),
                    ...(item.alternatives || []),
                  ]) {
                    const k = cand.id || cand.url;
                    if (k && !seenAlt.has(k)) {
                      seenAlt.add(k);
                      altCandidates.push(cand);
                    }
                  }
                  const hasAlternatives = altCandidates.length > (hasMatch ? 1 : 0);
                  const altOpen = openAltRowIndex === item.index;

                  return (
                    <div key={item.index} className="space-y-1">
                      <label
                        className={`flex items-center gap-2.5 p-2.5 rounded-xl border transition-colors ${
                          hasMatch
                            ? 'bg-white/[0.03] hover:bg-white/[0.06] border-white/[0.06] cursor-pointer'
                            : 'bg-white/[0.015] border-white/[0.04] opacity-75'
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
                          <div className="flex items-center gap-1.5 min-w-0">
                            <TitleTooltip
                              as="div"
                              text={
                                item.source.artist
                                  ? `${item.source.artist} — ${item.source.title}`
                                  : item.source.title
                              }
                              className="text-xs font-medium truncate flex-1"
                            />
                            {isDuplicate && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/35 text-amber-300 text-[10px] font-medium flex-shrink-0">
                                {t.importModal.alreadyInLibraryBadge}
                              </span>
                            )}
                          </div>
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
                          ) : isDuplicate && skipExisting ? (
                            <div className="text-[11px] text-amber-400/80 flex items-center gap-1.5 mt-0.5">
                              <Check className="w-3 h-3 flex-shrink-0" />
                              <span>{t.importModal.alreadyInLibraryBadge}</span>
                            </div>
                          ) : !isMatching ? (
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              {t.importModal.unmatchedBadge}
                            </div>
                          ) : null}
                        </div>

                        {hasAlternatives && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              setOpenAltRowIndex(altOpen ? null : item.index);
                            }}
                            className={`px-2 py-1 rounded-lg border text-[10px] font-medium flex items-center gap-1 flex-shrink-0 transition-colors ${
                              altOpen
                                ? 'bg-rose-500/20 border-rose-500/50 text-rose-200'
                                : 'bg-white/[0.04] hover:bg-white/[0.1] border-white/[0.08] text-slate-300'
                            }`}
                          >
                            <ArrowUpDown className="w-3 h-3" />
                            <span>{hasMatch ? t.importModal.swapMatchBtn : t.importModal.pickMatchBtn}</span>
                          </button>
                        )}
                      </label>

                      {altOpen && hasAlternatives && (
                        <div className="ml-8 p-2 rounded-xl bg-[var(--bg-sidebar)] border border-white/[0.08] space-y-1">
                          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 px-1">
                            {t.importModal.alternativesTitle}
                          </div>
                          {altCandidates.map((cand) => {
                            const isCurrent = item.matched?.url === cand.url;
                            return (
                              <button
                                key={cand.id || cand.url}
                                type="button"
                                onClick={() => {
                                  const nextAlts = altCandidates.filter((c) => (c.id || c.url) !== (cand.id || cand.url));
                                  setMatches((prev) =>
                                    prev.map((m) =>
                                      m.index === item.index
                                        ? { ...m, matched: cand, alternatives: nextAlts, confidence: 1 }
                                        : m
                                    )
                                  );
                                  if (!skipExisting || !isDuplicate) {
                                    setSelectedIndices((prev) => new Set(prev).add(item.index));
                                  }
                                  setOpenAltRowIndex(null);
                                }}
                                className={`w-full text-left px-2.5 py-1.5 rounded-lg text-[11px] flex items-center justify-between gap-2 transition-colors ${
                                  isCurrent
                                    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/35'
                                    : 'hover:bg-white/[0.06] text-slate-200'
                                }`}
                              >
                                <span className="truncate">
                                  {cand.uploader ? `${cand.uploader} • ` : ''}
                                  {cand.title}
                                </span>
                                {formatSec(cand.duration) && (
                                  <span className="font-mono text-[10px] text-slate-400 flex-shrink-0">
                                    {formatSec(cand.duration)}
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
                </div>
              ) : null}
            </SkeletonHandoff>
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
    </div>,
    document.body
  );
};
