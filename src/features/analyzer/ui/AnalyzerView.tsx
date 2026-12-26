import React, { useState, useEffect, useMemo, useRef, Suspense } from 'react';
import {
  Link2,
  Clipboard,
  X,
  Search,
  Loader2,
  Clock,
  Folder,
  Download,
  Video,
  Music,
  Play,
  AlertCircle,
  Check,
  RotateCcw,
  Scissors,
  ListTree,
  Layers,
  ListMusic,
  LogIn
} from 'lucide-react';
import type { AuthPromptTarget } from '../../../shared/lib/errorMessages';
import { CUSTOM_SETTINGS_I18N } from '../../../shared/i18n/customSettingsI18n';
import { VideoMetadata, DownloadFormat, VideoQuality, VideoCodec } from '../../../shared/types';
import { PlatformService } from '../../../infrastructure/platform/platform';
import { isSupportedAutoPasteUrl, validateMediaUrl } from '../domain/supportedPlatforms';
import { extractVideoQualityOptions, resolveAvailableQuality } from '../domain/videoQuality';
import { buildPlaylistQualityOptions, hasVideoAndPlaylistParams, sanitizeFolderName } from '../domain/playlist';
import { formatDuration, validateClipSeconds } from '../domain/timeRange';
import { TrimRangeControl } from './TrimRangeControl';
import { extractBatchUrls } from '../domain/batchUrls';
import { detectExternalPlaylistSource } from '../../playlist-import/domain/externalPlaylistUrl';
import { useLanguage } from '../../../app/providers/LanguageContext';
import { buildYouTubeEmbedUrl, DEFAULT_VIDEO_CODEC } from '../../../shared/constants/app';

const playlistSelectionCache = new WeakMap<VideoMetadata, Set<number>>();
import { SubtitlePicker } from './SubtitlePicker';
import { TitleTooltip } from '../../../shared/ui/TitleTooltip';
import { SkeletonHandoff } from '../../../shared/ui/SkeletonHandoff';

const PlaylistImportModal = React.lazy(() =>
  import('../../playlist-import/ui/PlaylistImportModal').then((m) => ({ default: m.PlaylistImportModal }))
);

export interface PersistedTrimState {
  enabled: boolean;
  startSec: number;
  endSec: number;
  splitChapters: boolean;
}

interface AnalyzerViewProps {
  metadata: VideoMetadata | null;
  currentUrl: string;
  isLoading: boolean;
  onSearch: (url: string, options?: { noPlaylist?: boolean }) => void;
  onAddDownload: (options: {
    url: string;
    title: string;
    customTitle?: string;
    thumbnail: string;
    duration?: number;
    format: DownloadFormat;
    quality: VideoQuality;
    qualityLabel?: string;
    codec: VideoCodec;
    clipStart?: number;
    clipEnd?: number;
    splitChapters?: boolean;
    subtitleLang?: string;
    outputSubdir?: string;
  }) => void;
  onAddPlaylistDownloads: (options: {
    entries: { url: string; title: string; thumbnail?: string; duration?: number; format?: DownloadFormat; channel?: string; playlistIndex?: number }[];
    playlistTotal?: number;
    format: DownloadFormat;
    quality: VideoQuality;
    qualityLabel?: string;
    codec: VideoCodec;
    subtitleLang?: string;
    outputSubdir: string;
  }) => void;
  onAddBatchDownloads?: (options: {
    urls: string[];
    format: DownloadFormat;
    quality: VideoQuality;
    codec: VideoCodec;
  }) => void;
  cookiesBrowser?: string;
  cookiesFile?: string;
  downloadPath: string;
  onUpdatePath: (path: string) => void;
  format: DownloadFormat | null;
  onFormatChange: (f: DownloadFormat) => void;
  quality: VideoQuality | null;
  onQualityChange: (q: VideoQuality) => void;
  codec: VideoCodec;
  onCodecChange: (c: VideoCodec) => void;
  customTitle: string;
  onCustomTitleChange: (t: string) => void;
  trimState: PersistedTrimState;
  onTrimStateChange: (next: PersistedTrimState) => void;
  authPrompt?: { url: string; target: AuthPromptTarget; message: string } | null;
  signingInSite?: boolean;
  onSignInForAuthPrompt?: () => void;
  onDismissAuthPrompt?: () => void;
}

export const AnalyzerView: React.FC<AnalyzerViewProps> = ({
  metadata,
  currentUrl,
  isLoading,
  onSearch,
  onAddDownload,
  onAddPlaylistDownloads,
  onAddBatchDownloads,
  cookiesBrowser,
  cookiesFile,
  downloadPath,
  onUpdatePath,
  format,
  onFormatChange,
  quality,
  onQualityChange,
  codec,
  onCodecChange,
  customTitle,
  onCustomTitleChange,
  trimState,
  onTrimStateChange,
  authPrompt,
  signingInSite = false,
  onSignInForAuthPrompt,
  onDismissAuthPrompt
}) => {
  const { language, t } = useLanguage();
  const cs = CUSTOM_SETTINGS_I18N[language] || CUSTOM_SETTINGS_I18N.en;
  const [inputUrl, setInputUrl] = useState(currentUrl || '');
  const [copiedRecently, setCopiedRecently] = useState(false);
  const [isPlayingPreview, setIsPlayingPreview] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [selectedIdx, setSelectedIdx] = useState<Set<number>>(new Set());
  const [trimError, setTrimError] = useState<string | null>(null);
  const [selectedSubLangs, setSelectedSubLangs] = useState<string[]>([]);
  const [playlistSubMode, setPlaylistSubMode] = useState<'none' | 'all' | 'custom'>('none');
  const [playlistSubLangs, setPlaylistSubLangs] = useState<string[]>([]);
  const [batchUrls, setBatchUrls] = useState<string[]>([]);
  const [isDragOverBatch, setIsDragOverBatch] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [importModalMounted, setImportModalMounted] = useState(false);
  const [importInitialUrl, setImportInitialUrl] = useState('');

  useEffect(() => {
    if (showImportModal && !importModalMounted) {
      setImportModalMounted(true);
    }
  }, [showImportModal, importModalMounted]);
  const lastAutoPastedRef = useRef<string>('');

  const isPlaylist = Boolean(metadata?.isPlaylist && metadata?.entries);
  const playlistEntries = metadata?.entries || [];
  const chapters = metadata?.chapters || [];
  const availableSubtitles = metadata?.availableSubtitles || [];

  const codecOptions: { value: VideoCodec; label: string }[] = [
    { value: 'VP9', label: t.analyzer.codecVp9 },
    { value: 'H264', label: t.analyzer.codecH264 },
    { value: 'AV1', label: t.analyzer.codecAv1 }
  ];

  const qualityOptions = useMemo(
    () =>
      isPlaylist
        ? buildPlaylistQualityOptions(t.analyzer.qualityBest)
        : extractVideoQualityOptions(metadata?.formats, t.analyzer.qualityBest),
    [isPlaylist, metadata?.formats, t.analyzer.qualityBest]
  );

  useEffect(() => {
    if (metadata && isPlaylist) {
      const cached = playlistSelectionCache.get(metadata);
      if (cached) {
        setSelectedIdx(new Set(cached));
      } else {
        const initial = new Set(playlistEntries.map((_, i) => i));
        playlistSelectionCache.set(metadata, initial);
        setSelectedIdx(initial);
      }
    } else {
      setSelectedIdx(new Set());
    }
  }, [metadata, isPlaylist, playlistEntries.length]);

  useEffect(() => {
    if (currentUrl) setInputUrl(currentUrl);
  }, [currentUrl]);

  const trimEnabled = trimState.enabled;
  const splitChapters = trimState.splitChapters;

  useEffect(() => {
    setIsPlayingPreview(false);
    setTrimError(null);
    setSelectedSubLangs([]);
    setPlaylistSubMode('none');
    setPlaylistSubLangs([]);
  }, [metadata?.id, metadata?.duration]);

  useEffect(() => {
    if (quality !== null) {
      const resolved = resolveAvailableQuality(quality, qualityOptions);
      if (resolved !== quality) {
        onQualityChange(resolved);
      }
    }
  }, [quality, qualityOptions, onQualityChange]);

  useEffect(() => {
    const checkClipboard = async () => {
      try {
        const text = await navigator.clipboard.readText();
        const trimmed = text?.trim();
        if (
          trimmed &&
          isSupportedAutoPasteUrl(trimmed) &&
          trimmed !== lastAutoPastedRef.current &&
          !inputUrl.trim()
        ) {
          lastAutoPastedRef.current = trimmed;
          setInputUrl(trimmed);
          setValidationError(null);
          onSearch(trimmed);
        }
      } catch {
        // Clipboard permission not granted
      }
    };

    checkClipboard();
    window.addEventListener('focus', checkClipboard);
    return () => window.removeEventListener('focus', checkClipboard);
  }, [inputUrl]);

  const getValidationErrorMessage = (raw: string): string | null => {
    const check = validateMediaUrl(raw);
    if (check.valid) return null;
    if (check.reason === 'empty') return t.analyzer.validationEmpty;
    if (check.reason === 'protocol') return t.analyzer.validationProtocol;
    return t.analyzer.validationInvalidUrl;
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inputUrl.trim();
    const errMsg = getValidationErrorMessage(trimmed);
    if (errMsg) {
      setValidationError(errMsg);
      return;
    }
    setValidationError(null);
    if (detectExternalPlaylistSource(trimmed)) {
      setImportInitialUrl(trimmed);
      setShowImportModal(true);
      return;
    }
    onSearch(trimmed);
  };

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      const trimmed = text?.trim();
      if (trimmed) {
        const multi = extractBatchUrls(trimmed);
        if (multi.length > 1) {
          setBatchUrls(multi);
          setValidationError(null);
          setCopiedRecently(true);
          setTimeout(() => setCopiedRecently(false), 1500);
          return;
        }
        setInputUrl(trimmed);
        setValidationError(null);
        setCopiedRecently(true);
        setTimeout(() => setCopiedRecently(false), 1500);
        if (detectExternalPlaylistSource(trimmed)) {
          setImportInitialUrl(trimmed);
          setShowImportModal(true);
          return;
        }
        if (validateMediaUrl(trimmed).valid) {
          onSearch(trimmed);
        } else {
          setValidationError(getValidationErrorMessage(trimmed));
        }
      }
    } catch {
      // Clipboard permission denied
    }
  };

  const handleBatchTextInput = (raw: string) => {
    const urls = extractBatchUrls(raw);
    if (urls.length > 1) {
      setBatchUrls(urls);
      setValidationError(null);
    } else if (urls.length === 1) {
      setBatchUrls([]);
      setInputUrl(urls[0]);
      setValidationError(null);
      onSearch(urls[0]);
    }
  };

  const handleContainerDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    if (!isDragOverBatch) setIsDragOverBatch(true);
  };

  const handleContainerDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget === e.target) {
      setIsDragOverBatch(false);
    }
  };

  const handleContainerDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOverBatch(false);
    const files = Array.from(e.dataTransfer.files || []);
    const txtFile = files.find((f) => f.name.toLowerCase().endsWith('.txt') || f.type.startsWith('text/'));
    if (txtFile) {
      try {
        const content = await txtFile.text();
        handleBatchTextInput(content);
      } catch {
        // ignore read error
      }
      return;
    }
    const droppedText = e.dataTransfer.getData('text');
    if (droppedText) {
      handleBatchTextInput(droppedText);
    }
  };

  const handlePickFolder = async () => {
    const selected = await PlatformService.pickDownloadFolder(t.common.pickFolderTitle);
    if (selected) onUpdatePath(selected);
  };

  const handleDownloadClick = () => {
    if (!metadata) return;
    const chosenQuality = quality || 'best';
    const selectedOpt = qualityOptions.find((q) => q.value === chosenQuality);
    const qualityLabel = selectedOpt && selectedOpt.value !== 'best' ? selectedOpt.label : undefined;

    if (isPlaylist) {
      const seen = new Set<string>();
      const selectedEntries: { url: string; title: string; thumbnail?: string; duration?: number; playlistIndex: number }[] = [];
      playlistEntries.forEach((e, i) => {
        if (!selectedIdx.has(i) || !e.url || seen.has(e.url)) return;
        seen.add(e.url);
        selectedEntries.push({ ...e, playlistIndex: i + 1 });
      });
      if (selectedEntries.length === 0) return;
      const subdir = sanitizeFolderName(customTitle.trim() || metadata.title);
      const playlistSubLang =
        (format || 'video') === 'video'
          ? playlistSubMode === 'all'
            ? 'all'
            : playlistSubLangs.length > 0
              ? playlistSubLangs.join(',')
              : undefined
          : undefined;
      onAddPlaylistDownloads({
        entries: selectedEntries,
        playlistTotal: playlistEntries.length,
        format: format || 'video',
        quality: chosenQuality,
        qualityLabel,
        codec: codec || DEFAULT_VIDEO_CODEC,
        subtitleLang: playlistSubLang,
        outputSubdir: subdir
      });
      return;
    }

    const trimmedCustom = customTitle.trim();
    let clipStart: number | undefined;
    let clipEnd: number | undefined;
    if (trimEnabled && !splitChapters) {
      const check = validateClipSeconds(trimState.startSec, trimState.endSec, metadata.duration);
      if (!check.valid) {
        setTrimError(t.analyzer.trimInvalidError);
        return;
      }
      clipStart = check.startSec;
      clipEnd = check.endSec;
    }
    setTrimError(null);

    const chapterSubdir =
      splitChapters && chapters.length > 1
        ? sanitizeFolderName(trimmedCustom || metadata.title)
        : undefined;

    onAddDownload({
      url: currentUrl || inputUrl.trim(),
      title: trimmedCustom || metadata.title,
      customTitle: trimmedCustom && trimmedCustom !== metadata.title ? trimmedCustom : undefined,
      thumbnail: metadata.thumbnail,
      duration: clipStart !== undefined && clipEnd !== undefined ? clipEnd - clipStart : metadata.duration,
      format: format || 'video',
      quality: chosenQuality,
      qualityLabel,
      codec: codec || DEFAULT_VIDEO_CODEC,
      clipStart,
      clipEnd,
      splitChapters: splitChapters && chapters.length > 1 ? true : undefined,
      subtitleLang: (format || 'video') === 'video' && selectedSubLangs.length > 0 ? selectedSubLangs.join(',') : undefined,
      outputSubdir: chapterSubdir
    });
  };

  const updatePlaylistSelection = (next: Set<number>) => {
    if (metadata) {
      playlistSelectionCache.set(metadata, next);
    }
    setSelectedIdx(next);
  };

  const togglePlaylistEntry = (idx: number) => {
    setSelectedIdx((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) {
        next.delete(idx);
      } else {
        next.add(idx);
      }
      if (metadata) {
        playlistSelectionCache.set(metadata, next);
      }
      return next;
    });
  };

  const allPlaylistSelected = playlistEntries.length > 0 && selectedIdx.size >= playlistEntries.length;

  const toggleSelectAllPlaylist = () => {
    if (allPlaylistSelected) {
      updatePlaylistSelection(new Set());
    } else {
      updatePlaylistSelection(new Set(playlistEntries.map((_, i) => i)));
    }
  };

  const activeFormat = format || 'video';
  const activeQuality = quality || 'best';

  return (
    <div
      onDragOver={handleContainerDragOver}
      onDragLeave={handleContainerDragLeave}
      onDrop={handleContainerDrop}
      className={`max-w-4xl mx-auto py-4 px-2 space-y-5 rounded-2xl transition-colors ${
        isDragOverBatch ? 'ring-2 ring-rose-500/60 bg-rose-500/[0.03]' : ''
      }`}
    >
      {/* Barra de búsqueda */}
      <form onSubmit={handleSearchSubmit} className="ws-panel p-4 space-y-2">
        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1 flex items-center">
            <Link2 className="w-4 h-4 text-slate-400 absolute left-3.5 pointer-events-none" />
            <input
              type="text"
              value={inputUrl}
              onChange={(e) => {
                setInputUrl(e.target.value);
                if (validationError) setValidationError(null);
              }}
              onPaste={(e) => {
                const rawClip = e.clipboardData.getData('text');
                const multi = extractBatchUrls(rawClip);
                if (multi.length > 1) {
                  e.preventDefault();
                  setBatchUrls(multi);
                  setValidationError(null);
                  return;
                }
                const pasted = rawClip?.trim();
                if (pasted && /^https?:\/\//i.test(pasted)) {
                  e.preventDefault();
                  setBatchUrls([]);
                  setInputUrl(pasted);
                  const errMsg = getValidationErrorMessage(pasted);
                  if (errMsg) {
                    setValidationError(errMsg);
                    return;
                  }
                  setValidationError(null);
                  if (detectExternalPlaylistSource(pasted)) {
                    setImportInitialUrl(pasted);
                    setShowImportModal(true);
                    return;
                  }
                  onSearch(pasted);
                }
              }}
              placeholder={t.analyzer.inputPlaceholder}
              className="w-full pl-10 pr-20 py-2.5 rounded-[7px] bg-white/[0.04] border border-white/[0.08] focus:border-rose-500/60 focus:outline-none text-sm placeholder:text-slate-500 transition-colors"
            />
            <div className="absolute right-2 flex items-center gap-1">
              {inputUrl && (
                <button
                  type="button"
                  onClick={() => {
                    setInputUrl('');
                    setValidationError(null);
                  }}
                  title={t.analyzer.clearTitle}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={handlePaste}
                title={t.analyzer.pasteTitle}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors"
              >
                {copiedRecently ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Clipboard className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={isLoading}
            className="btn-action-primary px-5 py-2.5 text-sm gap-2 disabled:opacity-60"
          >
            {isLoading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{t.analyzer.searching}</span>
              </>
            ) : (
              <>
                <Search className="w-4 h-4" />
                <span>{t.analyzer.search}</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setImportInitialUrl('');
              setShowImportModal(true);
            }}
            className="px-3.5 py-2.5 rounded-[7px] bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors flex-shrink-0"
            title={t.analyzer.importPlaylistButton}
          >
            <ListMusic className="w-4 h-4 text-rose-400" />
            <span>{t.analyzer.importPlaylistButton}</span>
          </button>
        </div>

        {validationError && (
          <div className="flex items-center gap-1.5 text-xs text-rose-400 px-1">
            <AlertCircle className="w-3.5 h-3.5" />
            <span>{validationError}</span>
          </div>
        )}

        {authPrompt && onSignInForAuthPrompt && (
          <div className="mt-2 p-3 rounded-xl border border-amber-500/40 bg-amber-500/15 flex flex-wrap items-center justify-between gap-2.5 animate-slide-up">
            <div className="flex items-center gap-2 text-xs text-[var(--text-primary)] min-w-0 flex-1">
              <AlertCircle className="w-4 h-4 text-amber-500 flex-shrink-0" />
              <span className="leading-snug">{authPrompt.message}</span>
            </div>
            <div className="flex items-center gap-1.5 flex-shrink-0">
              <button
                type="button"
                disabled={signingInSite}
                onClick={onSignInForAuthPrompt}
                className="btn-action-primary px-3 py-1.5 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
              >
                {signingInSite ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <LogIn className="w-3.5 h-3.5" />
                )}
                <span>{cs.signInToSiteBtn(authPrompt.target.label)}</span>
              </button>
              {onDismissAuthPrompt && (
                <button
                  type="button"
                  onClick={onDismissAuthPrompt}
                  aria-label={t.common.close}
                  className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        )}
      </form>

      {/* Banner de lote de enlaces detectados */}
      {batchUrls.length > 0 && (
        <div className="ws-panel p-4 space-y-3 border border-rose-500/30 animate-slide-up">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold">
              <Layers className="w-4 h-4 text-rose-400" />
              <span>{t.analyzer.batchDetectedTitle(batchUrls.length)}</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onFormatChange('video')}
                className={`px-2.5 py-1 rounded-[7px] text-xs font-medium border transition-colors ${
                  activeFormat === 'video'
                    ? 'bg-rose-500 text-white border-rose-500'
                    : 'bg-white/[0.04] border-white/[0.08] text-slate-300'
                }`}
              >
                {t.analyzer.videoMp4}
              </button>
              <button
                type="button"
                onClick={() => onFormatChange('audio')}
                className={`px-2.5 py-1 rounded-[7px] text-xs font-medium border transition-colors ${
                  activeFormat === 'audio'
                    ? 'bg-sky-500 text-white border-sky-500'
                    : 'bg-white/[0.04] border-white/[0.08] text-slate-300'
                }`}
              >
                {t.analyzer.audioMp3}
              </button>
            </div>
          </div>

          <div className="max-h-40 overflow-y-auto space-y-1 pr-1">
            {batchUrls.map((urlItem, idx) => (
              <div
                key={`${urlItem}_${idx}`}
                className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white/[0.03] border border-white/[0.05] text-xs"
              >
                <span className="truncate font-mono text-slate-300">{urlItem}</span>
                <button
                  type="button"
                  onClick={() => setBatchUrls((prev) => prev.filter((_, i) => i !== idx))}
                  className="p-0.5 rounded text-slate-400 hover:text-white transition-colors flex-shrink-0"
                  aria-label={t.common.close}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setBatchUrls([])}
              className="px-3 py-1.5 rounded-[7px] bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium transition-colors"
            >
              {t.analyzer.batchClear}
            </button>
            {onAddBatchDownloads && (
              <button
                type="button"
                onClick={() => {
                  onAddBatchDownloads({
                    urls: batchUrls,
                    format: activeFormat,
                    quality: activeQuality,
                    codec: codec || DEFAULT_VIDEO_CODEC
                  });
                  setBatchUrls([]);
                }}
                className="btn-action-primary px-4 py-1.5 text-xs gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{t.analyzer.batchQueueAll(batchUrls.length)}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Estado vacío */}
      {!metadata && !isLoading && batchUrls.length === 0 && (
        <div className="ws-panel p-12 text-center space-y-3">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-rose-500/10 border border-rose-500/20 flex items-center justify-center">
            <Download className="w-6 h-6 text-rose-400" />
          </div>
          <h2 className="text-base font-semibold">{t.analyzer.emptyTitle}</h2>
          <p className="text-xs text-slate-400 max-w-sm mx-auto leading-relaxed">
            {t.analyzer.emptyDescription}
          </p>
          <p className="text-[11px] text-slate-500">{t.analyzer.batchDropHint}</p>
        </div>
      )}

      {/* Cargando & Resultado y opciones (Skeleton Handoff) */}
      {(isLoading || metadata) && (
        <SkeletonHandoff
          isLoading={isLoading}
          skeleton={
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5" aria-hidden="true">
              <div className="lg:col-span-5 ws-panel p-4 space-y-3.5">
                <div className="aspect-video rounded-[7px] skeleton-box" />
                <div className="h-3 w-24 rounded skeleton-box" />
                <div className="h-9 w-full rounded-[7px] skeleton-box" />
                <div className="flex items-center gap-2 pt-1">
                  <div className="w-7 h-7 rounded-full skeleton-box" />
                  <div className="space-y-1.5 flex-1">
                    <div className="h-3 w-36 rounded skeleton-box" />
                    <div className="h-2.5 w-24 rounded skeleton-box" />
                  </div>
                </div>
              </div>
              <div className="lg:col-span-7 ws-panel p-5 flex flex-col justify-between space-y-5">
                <div className="space-y-4">
                  <div className="h-3 w-32 rounded skeleton-box" />
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="h-10 rounded-[7px] skeleton-box" />
                    <div className="h-10 rounded-[7px] skeleton-box" />
                  </div>
                  <div className="h-3 w-28 rounded skeleton-box" />
                  <div className="grid grid-cols-3 gap-2">
                    <div className="h-9 rounded-[7px] skeleton-box" />
                    <div className="h-9 rounded-[7px] skeleton-box" />
                    <div className="h-9 rounded-[7px] skeleton-box" />
                  </div>
                  <div className="h-10 w-full rounded-[7px] skeleton-box" />
                </div>
                <div className="h-11 w-full rounded-[7px] skeleton-box" />
              </div>
            </div>
          }
        >
          {metadata && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Vista previa + Título */}
          <div className="lg:col-span-5 ws-panel p-4 space-y-3.5">
            <div className="relative aspect-video rounded-[7px] overflow-hidden bg-black/40 border border-white/[0.06] group">
              {!isPlaylist && isPlayingPreview && metadata.id ? (
                <iframe
                  src={buildYouTubeEmbedUrl(metadata.id)}
                  title={metadata.title}
                  className="w-full h-full"
                  allow="autoplay; encrypted-media"
                  allowFullScreen
                />
              ) : (
                <>
                  <img
                    src={metadata.thumbnail}
                    alt={metadata.title}
                    className="w-full h-full object-cover"
                  />
                  {!isPlaylist && (
                    <button
                      type="button"
                      onClick={() => setIsPlayingPreview(true)}
                      className="absolute inset-0 bg-black/35 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center"
                    >
                      <div className="w-12 h-12 rounded-full bg-rose-500 text-white flex items-center justify-center shadow-lg">
                        <Play className="w-5 h-5 ml-0.5" />
                      </div>
                    </button>
                  )}
                  {isPlaylist && (
                    <div className="absolute top-2 left-2 px-2.5 py-1 rounded-md bg-rose-500 text-[11px] font-semibold text-white shadow">
                      {t.analyzer.playlistBadge(playlistEntries.length)}
                    </div>
                  )}
                  <div className="absolute bottom-2 right-2 px-2 py-0.5 rounded-md bg-black/75 text-[11px] font-mono text-white flex items-center gap-1">
                    <Clock className="w-3 h-3 text-rose-400" />
                    <span>{formatDuration(metadata.duration)}</span>
                  </div>
                </>
              )}
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-medium text-slate-400">
                  {isPlaylist ? t.analyzer.playlistSubfolderLabel : t.analyzer.fileNameLabel}
                </label>
                {customTitle !== metadata.title && (
                  <button
                    type="button"
                    onClick={() => onCustomTitleChange(metadata.title)}
                    className="text-[11px] text-rose-400 hover:text-rose-300 flex items-center gap-1 transition-colors"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>{t.analyzer.restoreOriginal}</span>
                  </button>
                )}
              </div>
              <input
                type="text"
                value={customTitle}
                onChange={(e) => onCustomTitleChange(e.target.value)}
                className="w-full px-3 py-2 rounded-[7px] bg-white/[0.04] border border-white/[0.08] focus:border-rose-500/60 focus:outline-none text-xs font-medium"
              />
              <div className="flex items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-2 min-w-0">
                  {metadata.channelAvatar ? (
                    <img
                      src={metadata.channelAvatar}
                      alt={metadata.uploader}
                      className="w-7 h-7 rounded-full object-cover bg-white/10 flex-shrink-0"
                    />
                  ) : (
                    <div className="w-7 h-7 rounded-full bg-rose-500/20 border border-rose-500/30 flex items-center justify-center text-xs font-bold text-rose-300 flex-shrink-0">
                      {(metadata.uploader || 'C').charAt(0).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <TitleTooltip
                      as="div"
                      text={metadata.uploader}
                      className="text-xs font-medium text-slate-200 truncate"
                    />
                    {metadata.uploadDate && (
                      <div className="text-[11px] text-slate-400">{t.analyzer.uploadedOn(metadata.uploadDate)}</div>
                    )}
                  </div>
                </div>
                {hasVideoAndPlaylistParams(currentUrl) && (
                  <button
                    type="button"
                    onClick={() => onSearch(currentUrl, { noPlaylist: isPlaylist })}
                    className="text-[11px] font-medium text-rose-400 hover:text-rose-300 whitespace-nowrap transition-colors"
                  >
                    {isPlaylist ? t.analyzer.playlistOnlyThisVideo : t.analyzer.playlistLoadFull}
                  </button>
                )}
              </div>
            </div>

            {isPlaylist && (
              <div className="pt-2 border-t border-white/[0.06] space-y-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-400">
                    {t.analyzer.playlistSelectedCount(selectedIdx.size, playlistEntries.length)}
                  </span>
                  <div className="flex items-center gap-3">
                    {!allPlaylistSelected && (
                      <button
                        type="button"
                        onClick={toggleSelectAllPlaylist}
                        className="text-rose-400 hover:text-rose-300 font-medium transition-colors"
                      >
                        {t.analyzer.playlistSelectAll}
                      </button>
                    )}
                    {selectedIdx.size > 0 && (
                      <button
                        type="button"
                        onClick={() => updatePlaylistSelection(new Set())}
                        className="text-rose-400 hover:text-rose-300 font-medium transition-colors"
                      >
                        {t.analyzer.playlistDeselectAll}
                      </button>
                    )}
                  </div>
                </div>
                <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
                  {playlistEntries.map((entry, idx) => {
                    const checked = selectedIdx.has(idx);
                    return (
                      <label
                        key={`${entry.url}_${idx}`}
                        className="flex items-center gap-2.5 p-2 rounded-lg bg-white/[0.03] hover:bg-white/[0.06] border border-white/[0.05] cursor-pointer transition-colors"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => togglePlaylistEntry(idx)}
                          className="w-3.5 h-3.5 accent-rose-500 flex-shrink-0"
                        />
                        <span className="text-[10px] font-mono text-slate-500 min-w-[1.25rem] text-right flex-shrink-0">
                          {idx + 1}
                        </span>
                        {entry.thumbnail && (
                          <img
                            src={entry.thumbnail}
                            alt={entry.title}
                            loading="lazy"
                            className="w-10 h-6 rounded object-cover bg-black/40 flex-shrink-0"
                          />
                        )}
                        <TitleTooltip
                          as="span"
                          text={entry.title}
                          className="text-xs truncate flex-1"
                        />
                        {typeof entry.duration === 'number' && entry.duration > 0 && (
                          <span className="text-[10px] font-mono text-slate-400 flex-shrink-0">
                            {formatDuration(entry.duration)}
                          </span>
                        )}
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Opciones de descarga */}
          <div className="lg:col-span-7 ws-panel p-5 flex flex-col justify-between space-y-5">
            <div className="space-y-4">
              {/* Tipo: Video o Audio */}
              <div data-walkthrough="analyzer-format" className="space-y-2">
                <label className="text-xs font-semibold text-slate-300">{t.analyzer.whatToDownload}</label>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => onFormatChange('video')}
                    className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-[7px] text-xs font-semibold border transition-all ${
                      activeFormat === 'video'
                        ? 'bg-rose-500/15 border-rose-500/60 text-white'
                        : 'bg-white/[0.03] border-white/[0.07] text-slate-400 hover:text-white'
                    }`}
                  >
                    <Video className="w-4 h-4 text-rose-400" />
                    <span>{t.analyzer.videoMp4}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onFormatChange('audio')}
                    className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-[7px] text-xs font-semibold border transition-all ${
                      activeFormat === 'audio'
                        ? 'bg-rose-500/15 border-rose-500/60 text-white'
                        : 'bg-white/[0.03] border-white/[0.07] text-slate-400 hover:text-white'
                    }`}
                  >
                    <Music className="w-4 h-4 text-sky-400" />
                    <span>{t.analyzer.audioMp3}</span>
                  </button>
                </div>
              </div>

              {/* Calidad (solo para video) */}
              {activeFormat === 'video' && (
                <div data-walkthrough="analyzer-quality" className="space-y-2">
                  <label className="text-xs font-semibold text-slate-300">{t.analyzer.videoQuality}</label>
                  <div className="flex flex-wrap gap-2">
                    {qualityOptions.map((q) => (
                      <button
                        key={q.value}
                        type="button"
                        onClick={() => onQualityChange(q.value)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-all ${
                          activeQuality === q.value
                            ? 'bg-rose-500 text-white border-rose-500'
                            : 'bg-white/[0.03] border-white/[0.07] text-slate-300 hover:bg-white/[0.07]'
                        }`}
                      >
                        {q.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Compatibilidad (solo para video) */}
              {activeFormat === 'video' && (
                <div className="space-y-2">
                  <label className="text-xs font-semibold text-slate-300">{t.analyzer.compatibility}</label>
                  <select
                    value={codec}
                    onChange={(e) => onCodecChange(e.target.value as VideoCodec)}
                    className="w-full px-3 py-2 rounded-xl bg-white/[0.04] border border-white/[0.08] text-xs focus:outline-none focus:border-rose-500/60"
                  >
                    {codecOptions.map((c) => (
                      <option key={c.value} value={c.value} className="bg-[#12141c] text-white">
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Subtítulos para playlist de video */}
              {isPlaylist && activeFormat === 'video' && (
                <SubtitlePicker
                  mode="playlist"
                  subMode={playlistSubMode}
                  selectedLangs={playlistSubLangs}
                  onChange={(nextMode, nextLangs) => {
                    setPlaylistSubMode(nextMode);
                    setPlaylistSubLangs(nextLangs);
                  }}
                />
              )}

              {/* Subtítulos (múltiple selección para video individual) */}
              {!isPlaylist && activeFormat === 'video' && (
                <SubtitlePicker
                  mode="single"
                  availableSubtitles={availableSubtitles}
                  selectedLangs={selectedSubLangs}
                  onChange={setSelectedSubLangs}
                />
              )}

              {/* Recorte / Capítulos (solo videos individuales) */}
              {!isPlaylist && (
                <div data-walkthrough="analyzer-options" className="space-y-2.5">
                  <div className="ws-panel-subtle p-3 space-y-2.5">
                    <label className="flex items-center justify-between gap-2 cursor-pointer">
                      <span className="flex items-center gap-2 text-xs font-medium">
                        <Scissors className="w-3.5 h-3.5 text-rose-400" />
                        <span>{t.analyzer.trimClipToggle}</span>
                      </span>
                      <input
                        type="checkbox"
                        checked={trimEnabled}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          onTrimStateChange({
                            ...trimState,
                            enabled: checked,
                            endSec: trimState.endSec > 0 ? trimState.endSec : metadata.duration || 0,
                            splitChapters: checked ? false : trimState.splitChapters
                          });
                          setTrimError(null);
                        }}
                        className="w-4 h-4 accent-rose-500"
                      />
                    </label>
                    {trimEnabled && (
                      <div className="space-y-2 pt-1">
                        <TrimRangeControl
                          startSec={trimState.startSec}
                          endSec={trimState.endSec}
                          duration={metadata.duration}
                          startLabel={t.analyzer.trimStartLabel}
                          endLabel={t.analyzer.trimEndLabel}
                          onChange={(nextStartSec, nextEndSec) => {
                            onTrimStateChange({
                              ...trimState,
                              startSec: nextStartSec,
                              endSec: nextEndSec
                            });
                            setTrimError(null);
                          }}
                        />
                        {trimError && (
                          <div className="text-[11px] text-rose-400 flex items-center gap-1">
                            <AlertCircle className="w-3 h-3 flex-shrink-0" />
                            <span>{trimError}</span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {chapters.length > 1 && (
                    <label className="ws-panel-subtle p-3 flex items-center justify-between gap-2 cursor-pointer">
                      <div className="flex items-start gap-2 min-w-0">
                        <ListTree className="w-3.5 h-3.5 text-sky-400 flex-shrink-0 mt-0.5" />
                        <div className="min-w-0">
                          <div className="text-xs font-medium">
                            {t.analyzer.splitChaptersLabel(chapters.length)}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {t.analyzer.splitChaptersHint}
                          </div>
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={splitChapters}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          onTrimStateChange({
                            ...trimState,
                            splitChapters: checked,
                            enabled: checked ? false : trimState.enabled
                          });
                          if (checked) {
                            setTrimError(null);
                          }
                        }}
                        className="w-4 h-4 accent-rose-500 flex-shrink-0"
                      />
                    </label>
                  )}
                </div>
              )}

              {/* Carpeta de destino */}
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-300">{t.analyzer.saveTo}</label>
                <div className="flex items-center gap-2">
                  <div className="flex-1 px-3 py-2 rounded-[7px] bg-white/[0.03] border border-white/[0.06] text-xs text-slate-300 truncate font-mono">
                    {downloadPath || t.analyzer.downloadsFolderFallback}
                  </div>
                  <button
                    type="button"
                    onClick={handlePickFolder}
                    className="px-3 py-2 rounded-[7px] bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium flex items-center gap-1.5 transition-colors"
                  >
                    <Folder className="w-3.5 h-3.5 text-amber-400" />
                    <span>{t.analyzer.change}</span>
                  </button>
                </div>
              </div>
            </div>

            <button
              type="button"
              data-walkthrough="analyzer-download"
              onClick={handleDownloadClick}
              disabled={isPlaylist && selectedIdx.size === 0}
              className="btn-action-primary w-full py-3 text-sm gap-2"
            >
              <Download className="w-4 h-4" />
              <span>
                {isPlaylist
                  ? t.analyzer.playlistDownloadSelected(selectedIdx.size)
                  : t.analyzer.downloadNow}
              </span>
            </button>
          </div>
        </div>
          )}
        </SkeletonHandoff>
      )}

      {(importModalMounted || showImportModal) && (
        <Suspense fallback={null}>
          <PlaylistImportModal
            isOpen={showImportModal}
            initialUrl={importInitialUrl}
            downloadPath={downloadPath}
            cookiesBrowser={cookiesBrowser}
            cookiesFile={cookiesFile}
            defaultQuality={activeQuality}
            defaultCodec={codec || DEFAULT_VIDEO_CODEC}
            onClose={() => {
              setShowImportModal(false);
              setImportInitialUrl('');
            }}
            onConfirmDownload={(opts) => onAddPlaylistDownloads(opts)}
          />
        </Suspense>
      )}
    </div>
  );
};
