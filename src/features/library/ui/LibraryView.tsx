import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Search,
  LayoutGrid,
  List,
  Folder,
  FolderOpen,
  Play,
  RotateCw,
  Film,
  Music,
  Plus,
  ArrowLeft,
  Layers,
  ListMusic,
  ListPlus,
  Pencil,
  Trash2,
  X,
  Check,
  ArrowUpDown,
  ChevronDown,
  ListOrdered
} from 'lucide-react';
import { DownloadTask } from '../../../shared/types';
import { PlatformService, LibraryScanItem } from '../../../infrastructure/platform/platform';
import { useLanguage } from '../../../app/providers/LanguageContext';
import {
  LibrarySortMode,
  loadLibrarySortMode,
  saveLibrarySortMode,
  sortLibraryItems,
  sortPlaylistGroups
} from '../domain/librarySort';
import {
  CustomPlaylist,
  loadCustomPlaylists,
  saveCustomPlaylists,
  createCustomPlaylist,
  renameCustomPlaylist,
  deleteCustomPlaylist,
  addFileToPlaylist,
  removeFileFromPlaylist,
  normalizeMediaPathKey,
  pruneMissingFiles
} from '../../../infrastructure/storage/customPlaylists';
import { TitleTooltip } from '../../../shared/ui/TitleTooltip';
import { STORAGE_KEYS } from '../../../shared/constants/storageKeys';
import { PlaylistOrderModal } from './PlaylistOrderModal';
import { SegmentedPills } from '../../../shared/ui/SegmentedPills';
import { SkeletonHandoff } from '../../../shared/ui/SkeletonHandoff';

const LIBRARY_GROUP_KEY = STORAGE_KEYS.libraryGrouping;
const SINGLE_GROUP_KEY = '__single__';

type LibraryGroupMode = 'flatten' | 'playlist' | 'custom';

interface LibraryViewProps {
  completedTasks: DownloadTask[];
  downloadPath: string;
  onOpenLocation: (filePath?: string) => void;
  onPlayMedia: (task: DownloadTask, playlist?: DownloadTask[]) => void;
  onGoToAnalyzer?: () => void;
  onUpdatePath?: (newPath: string) => void;
  selectedPlaylistFolder?: string | null;
  onSelectPlaylistFolder?: (folder: string | null) => void;
  selectedCustomId?: string | null;
  onSelectCustomId?: (id: string | null) => void;
  onFileDeleted?: (filePath: string) => void;
}

interface PlaylistGroup {
  key: string;
  label: string;
  isSingle: boolean;
  items: DownloadTask[];
  coverItem: DownloadTask;
  folderPath?: string;
}

function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(1)} ${units[i]}`;
}

function parentFolderPath(filePath?: string): string | undefined {
  if (!filePath) return undefined;
  const idx = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
  return idx > 0 ? filePath.slice(0, idx) : filePath;
}

const MediaThumbnail: React.FC<{ item: DownloadTask; mode: 'grid' | 'list' }> = ({ item, mode }) => {
  const mediaClass =
    mode === 'grid'
      ? 'w-full h-full object-cover group-hover:scale-105 transition-transform duration-300'
      : 'w-full h-full object-cover';

  if (item.thumbnail) {
    return (
      <SkeletonHandoff
        isLoading={false}
        className="w-full h-full"
        skeleton={<div className="w-full h-full skeleton-box" />}
      >
        <img src={item.thumbnail} alt={item.title} loading="lazy" decoding="async" className={mediaClass} />
      </SkeletonHandoff>
    );
  }

  if (item.format === 'video' && item.filePath) {
    return (
      <video
        src={`${PlatformService.getStreamUrl(item.filePath)}#t=0.5`}
        preload="metadata"
        muted
        playsInline
        className={`${mediaClass} pointer-events-none`}
      />
    );
  }

  const iconClass = mode === 'grid' ? 'w-10 h-10 opacity-70' : 'w-4 h-4';
  return (
    <div className="w-full h-full flex items-center justify-center">
      {item.format === 'audio' ? (
        <Music className={`${iconClass} text-sky-400`} />
      ) : (
        <Film className={`${iconClass} text-rose-400`} />
      )}
    </div>
  );
};

export const LibraryView: React.FC<LibraryViewProps> = ({
  completedTasks,
  downloadPath,
  onOpenLocation,
  onPlayMedia,
  onGoToAnalyzer,
  onUpdatePath,
  selectedPlaylistFolder: controlledPlaylistFolder,
  onSelectPlaylistFolder,
  selectedCustomId: controlledCustomId,
  onSelectCustomId,
  onFileDeleted
}) => {
  const { t } = useLanguage();
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'video' | 'audio'>('all');
  const [sortMode, setSortMode] = useState<LibrarySortMode>(() => loadLibrarySortMode());
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const sortMenuRef = useRef<HTMLDivElement | null>(null);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [groupMode, setGroupMode] = useState<LibraryGroupMode>(() => {
    try {
      const saved = localStorage.getItem(LIBRARY_GROUP_KEY);
      if (saved === 'playlist' || saved === 'flatten' || saved === 'custom') return saved;
    } catch {
      // ignore
    }
    return 'flatten';
  });
  const selectedPlaylistFolder = controlledPlaylistFolder ?? null;
  const setSelectedPlaylistFolder = onSelectPlaylistFolder ?? (() => {});
  const [customPlaylists, setCustomPlaylists] = useState<CustomPlaylist[]>(() => loadCustomPlaylists());
  const selectedCustomId = controlledCustomId ?? null;
  const setSelectedCustomId = onSelectCustomId ?? (() => {});
  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [openPopoverItemKey, setOpenPopoverItemKey] = useState<string | null>(null);
  const [popoverNewName, setPopoverNewName] = useState('');
  const [pendingDelete, setPendingDelete] = useState<
    { kind: 'file'; item: DownloadTask } | { kind: 'folder'; group: PlaylistGroup } | null
  >(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [orderEditorTarget, setOrderEditorTarget] = useState<{
    groupKey: string;
    folderPath: string;
    label: string;
  } | null>(null);
  const hasScannedRef = useRef(false);
  const [localFiles, setLocalFiles] = useState<LibraryScanItem[]>([]);
  const [isScanning, setIsScanning] = useState(false);
  const [visibleCount, setVisibleCount] = useState(60);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);

  const handleSetGroupMode = (mode: LibraryGroupMode) => {
    setGroupMode(mode);
    if (mode !== 'playlist') {
      setSelectedPlaylistFolder(null);
    }
    if (mode !== 'custom') {
      setSelectedCustomId(null);
    }
    try {
      localStorage.setItem(LIBRARY_GROUP_KEY, mode);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    saveCustomPlaylists(customPlaylists);
  }, [customPlaylists]);

  useEffect(() => {
    if (!sortMenuOpen) return;
    const handleOutsideClick = (e: MouseEvent) => {
      if (sortMenuRef.current && !sortMenuRef.current.contains(e.target as Node)) {
        setSortMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSortMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [sortMenuOpen]);

  const scanInFlightRef = useRef(false);
  const lastScanAtRef = useRef(0);

  const scanFolder = React.useCallback(async (force = false) => {
    if (!downloadPath || scanInFlightRef.current) return;
    const now = Date.now();
    if (!force && now - lastScanAtRef.current < 2500) return;
    scanInFlightRef.current = true;
    lastScanAtRef.current = now;
    setIsScanning(true);
    try {
      const files = await PlatformService.getLocalLibrary(downloadPath);
      hasScannedRef.current = true;
      setLocalFiles(files || []);
    } finally {
      scanInFlightRef.current = false;
      setIsScanning(false);
    }
  }, [downloadPath]);

  useEffect(() => {
    scanFolder(true);
  }, [scanFolder, completedTasks.length]);

  useEffect(() => {
    return PlatformService.subscribeLibraryThumbUpdates((updates) => {
      const byPath = new Map<string, string>();
      for (const u of updates) {
        if (u.filePath && u.thumbnail) {
          byPath.set(normalizeMediaPathKey(u.filePath), u.thumbnail);
        }
      }
      if (byPath.size === 0) return;
      setLocalFiles((prev) => {
        let changed = false;
        const next = prev.map((item) => {
          const thumb = item.filePath ? byPath.get(normalizeMediaPathKey(item.filePath)) : undefined;
          if (thumb && thumb !== item.thumbnail) {
            changed = true;
            return { ...item, thumbnail: thumb };
          }
          return item;
        });
        return changed ? next : prev;
      });
    });
  }, []);

  useEffect(() => {
    const handleFocus = () => {
      scanFolder(false);
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        scanFolder(false);
      }
    };
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [scanFolder]);

  const handlePickFolder = async () => {
    const picked = await PlatformService.pickDownloadFolder(t.common.pickFolderTitle);
    if (picked && onUpdatePath) {
      onUpdatePath(picked);
    }
  };

  const handleDeleteFile = (item: DownloadTask) => {
    if (!item.filePath) return;
    setDeleteError(null);
    setPendingDelete({ kind: 'file', item });
  };

  const handleDeleteFolder = (group: PlaylistGroup) => {
    if (group.isSingle || !group.folderPath) return;
    setDeleteError(null);
    setPendingDelete({ kind: 'folder', group });
  };

  const confirmDelete = async () => {
    if (!pendingDelete || isDeleting) return;
    setIsDeleting(true);
    setDeleteError(null);
    try {
      if (pendingDelete.kind === 'file') {
        const fp = pendingDelete.item.filePath;
        if (!fp) return;
        await PlatformService.deleteMediaFile(fp);
        const deletedKey = normalizeMediaPathKey(fp);
        setLocalFiles((prev) =>
          prev.filter((f) => !f.filePath || normalizeMediaPathKey(f.filePath) !== deletedKey)
        );
        setCustomPlaylists((prev) =>
          prev.map((pl) => ({
            ...pl,
            filePaths: pl.filePaths.filter((p) => normalizeMediaPathKey(p) !== deletedKey)
          }))
        );
        onFileDeleted?.(fp);
      } else {
        const folderPath = pendingDelete.group.folderPath;
        if (!folderPath) return;
        await PlatformService.deleteMediaFolder(folderPath);
        const deletedSet = new Set(
          pendingDelete.group.items
            .map((it) => it.filePath)
            .filter((fp): fp is string => Boolean(fp))
            .map((fp) => normalizeMediaPathKey(fp))
        );
        setLocalFiles((prev) =>
          prev.filter((f) => !f.filePath || !deletedSet.has(normalizeMediaPathKey(f.filePath)))
        );
        setCustomPlaylists((prev) =>
          prev.map((pl) => ({
            ...pl,
            filePaths: pl.filePaths.filter((p) => !deletedSet.has(normalizeMediaPathKey(p)))
          }))
        );
        if (selectedPlaylistFolder === pendingDelete.group.key) {
          setSelectedPlaylistFolder(null);
        }
        for (const it of pendingDelete.group.items) {
          if (it.filePath) onFileDeleted?.(it.filePath);
        }
      }
      setPendingDelete(null);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setDeleteError(msg || 'Error');
    } finally {
      setIsDeleting(false);
    }
  };

  const items: DownloadTask[] = useMemo(() => {
    const sessionThumbMap = new Map<string, string>();
    const sessionFolderMap = new Map<string, string>();
    const sessionChannelMap = new Map<string, string>();
    const sessionPlaylistIndexMap = new Map<string, number>();
    for (const task of completedTasks) {
      if (task.filePath) {
        const key = normalizeMediaPathKey(task.filePath);
        if (task.thumbnail) sessionThumbMap.set(key, task.thumbnail);
        const folder = task.folderName || task.outputSubdir;
        if (folder) sessionFolderMap.set(key, folder);
        if (task.channel) sessionChannelMap.set(key, task.channel);
        if (typeof task.playlistIndex === 'number') sessionPlaylistIndexMap.set(key, task.playlistIndex);
      }
    }

    return localFiles.map((f) => {
      const key = f.filePath ? normalizeMediaPathKey(f.filePath) : '';
      return {
        id: f.id,
        url: '',
        title: f.title,
        channel: f.artist || sessionChannelMap.get(key) || undefined,
        thumbnail: f.thumbnail || sessionThumbMap.get(key) || '',
        format: f.format === 'audio' ? 'audio' : 'video',
        quality: 'best',
        folderName: f.folderName || sessionFolderMap.get(key) || undefined,
        playlistIndex: f.playlistIndex ?? sessionPlaylistIndexMap.get(key) ?? undefined,
        status: 'completed',
        progress: 100,
        filePath: f.filePath,
        totalBytes: f.sizeBytes,
        totalSize: formatFileSize(f.sizeBytes),
        createdAt: f.createdAt || Date.now()
      };
    });
  }, [localFiles, completedTasks]);

  const handleSetSortMode = (mode: LibrarySortMode) => {
    setSortMode(mode);
    saveLibrarySortMode(mode);
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = items.filter((item) => {
      if (typeFilter !== 'all' && item.format !== typeFilter) return false;
      if (
        q &&
        !item.title.toLowerCase().includes(q) &&
        !(item.channel || '').toLowerCase().includes(q) &&
        !(item.folderName || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
    return sortLibraryItems(list, sortMode);
  }, [items, typeFilter, search, sortMode]);

  const playlistGroups: PlaylistGroup[] = useMemo(() => {
    const map = new Map<string, DownloadTask[]>();
    for (const item of filtered) {
      const key = item.folderName || SINGLE_GROUP_KEY;
      const list = map.get(key);
      if (list) {
        list.push(item);
      } else {
        map.set(key, [item]);
      }
    }

    const groups: (PlaylistGroup & { name: string })[] = [];
    for (const [key, groupItems] of map.entries()) {
      const isSingle = key === SINGLE_GROUP_KEY;
      const label = isSingle ? t.library.singleDownloadsFolder : key;
      const coverItem = groupItems.find((i) => i.thumbnail) || groupItems[0];
      groups.push({
        key,
        label,
        name: label,
        isSingle,
        items: groupItems,
        coverItem,
        folderPath: parentFolderPath(groupItems[0]?.filePath)
      });
    }

    return sortPlaylistGroups(groups, sortMode).map(({ name: _name, ...group }) => ({
      ...group,
      coverItem: group.items.find((i) => i.thumbnail) || group.items[0]
    }));
  }, [filtered, t.library.singleDownloadsFolder, sortMode]);

  const activeGroup = useMemo(
    () => (selectedPlaylistFolder ? playlistGroups.find((g) => g.key === selectedPlaylistFolder) || null : null),
    [playlistGroups, selectedPlaylistFolder]
  );

  useEffect(() => {
    if (hasScannedRef.current && !isScanning && selectedPlaylistFolder && !activeGroup) {
      setSelectedPlaylistFolder(null);
    }
  }, [isScanning, selectedPlaylistFolder, activeGroup, setSelectedPlaylistFolder]);

  // Auto-prune files inside the current scanned downloadPath that were deleted from disk
  useEffect(() => {
    if (!hasScannedRef.current || isScanning || !downloadPath) return;
    const existingPaths = items
      .map((it) => it.filePath)
      .filter((fp): fp is string => Boolean(fp));
    setCustomPlaylists((prev) => pruneMissingFiles(prev, existingPaths, downloadPath));
  }, [items, isScanning, downloadPath]);

  useEffect(() => {
    if (!openPopoverItemKey) return;
    const onDocClick = () => setOpenPopoverItemKey(null);
    window.addEventListener('click', onDocClick);
    return () => window.removeEventListener('click', onDocClick);
  }, [openPopoverItemKey]);

  const itemsByPathKey = useMemo(() => {
    const map = new Map<string, DownloadTask>();
    for (const item of items) {
      if (item.filePath) {
        map.set(normalizeMediaPathKey(item.filePath), item);
      }
    }
    return map;
  }, [items]);

  const resolvedCustomPlaylists = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customPlaylists
      .map((pl) => {
        const tracks = sortLibraryItems(
          pl.filePaths
            .map((fp) => itemsByPathKey.get(normalizeMediaPathKey(fp)))
            .filter((item): item is DownloadTask => {
              if (!item) return false;
              if (typeFilter !== 'all' && item.format !== typeFilter) return false;
              if (q && !item.title.toLowerCase().includes(q) && !pl.name.toLowerCase().includes(q)) {
                return false;
              }
              return true;
            }),
          sortMode,
        );
        return {
          ...pl,
          tracks,
          coverItem: tracks.find((t) => t.thumbnail) || tracks[0]
        };
      })
      .filter((pl) => !q || pl.name.toLowerCase().includes(q) || pl.tracks.length > 0);
  }, [customPlaylists, itemsByPathKey, search, typeFilter, sortMode]);

  const activeCustomPlaylist = useMemo(
    () =>
      selectedCustomId
        ? resolvedCustomPlaylists.find((p) => p.id === selectedCustomId) || null
        : null,
    [resolvedCustomPlaylists, selectedCustomId]
  );

  const handleToggleTrackInPlaylist = (playlistId: string, filePath: string, checked: boolean) => {
    setCustomPlaylists((prev) =>
      checked ? removeFileFromPlaylist(prev, playlistId, filePath) : addFileToPlaylist(prev, playlistId, filePath)
    );
  };

  const handleCreatePlaylistSubmit = (initialFilePath?: string) => {
    const name = initialFilePath ? popoverNewName : newPlaylistName;
    if (!name.trim()) return;
    setCustomPlaylists((prev) => {
      const { playlists } = createCustomPlaylist(prev, name, initialFilePath);
      return playlists;
    });
    if (initialFilePath) {
      setPopoverNewName('');
    } else {
      setNewPlaylistName('');
    }
  };

  const renderAddToPlaylistPopover = (item: DownloadTask) => {
    if (!item.filePath) return null;
    const itemKey = normalizeMediaPathKey(item.filePath);
    const isOpen = openPopoverItemKey === itemKey;
    return (
      <div className="relative" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          onClick={() => {
            setOpenPopoverItemKey(isOpen ? null : itemKey);
            setPopoverNewName('');
          }}
          title={t.library.customAddTo}
          className={`p-2 rounded-[7px] border transition-colors ${
            isOpen
              ? 'bg-rose-500/20 border-rose-500/50 text-rose-300'
              : 'bg-white/[0.05] hover:bg-white/[0.1] border-white/[0.08] text-slate-300'
          }`}
        >
          <ListPlus className="w-3.5 h-3.5" />
        </button>

        {isOpen && (
          <div className="absolute bottom-full right-0 mb-2 w-56 rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] shadow-2xl p-2.5 z-50 space-y-2">
            <div className="text-[11px] font-semibold text-slate-300 px-1 truncate">
              {t.library.customAddTo}
            </div>
            {customPlaylists.length > 0 && (
              <div className="max-h-36 overflow-y-auto space-y-1">
                {customPlaylists.map((pl) => {
                  const checked = pl.filePaths.some((fp) => normalizeMediaPathKey(fp) === itemKey);
                  return (
                    <label
                      key={pl.id}
                      className="flex items-center gap-2 px-1.5 py-1 rounded-lg hover:bg-white/[0.06] cursor-pointer text-xs"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => handleToggleTrackInPlaylist(pl.id, item.filePath!, checked)}
                        className="w-3.5 h-3.5 accent-rose-500 flex-shrink-0"
                      />
                      <span className="truncate flex-1">{pl.name}</span>
                    </label>
                  );
                })}
              </div>
            )}
            <div className="flex items-center gap-1.5 pt-1 border-t border-white/[0.08]">
              <input
                type="text"
                value={popoverNewName}
                onChange={(e) => setPopoverNewName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleCreatePlaylistSubmit(item.filePath);
                  }
                }}
                placeholder={t.library.customNewPlaceholder}
                className="flex-1 min-w-0 px-2 py-1 rounded-lg bg-white/[0.05] border border-white/[0.08] text-[11px] focus:outline-none focus:border-rose-500/60"
              />
              <button
                type="button"
                onClick={() => handleCreatePlaylistSubmit(item.filePath)}
                disabled={!popoverNewName.trim()}
                className="px-2 py-1 rounded-lg bg-rose-500 hover:bg-rose-600 disabled:opacity-40 text-white text-[11px] font-medium"
              >
                <Plus className="w-3 h-3" />
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  useEffect(() => {
    setVisibleCount(60);
  }, [groupMode, selectedPlaylistFolder, selectedCustomId, viewMode, search, typeFilter, sortMode]);

  useEffect(() => {
    const el = loadMoreRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisibleCount((prev) => prev + 60);
        }
      },
      { rootMargin: '400px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  });

  const renderMediaItems = (
    mediaList: DownloadTask[],
    showFolderBadge: boolean,
    customPlaylistId?: string
  ) => {
    const visibleList = mediaList.length > visibleCount ? mediaList.slice(0, visibleCount) : mediaList;
    const hasMore = mediaList.length > visibleCount;

    if (viewMode === 'grid') {
      return (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {visibleList.map((item) => {
              const popoverOpen =
                Boolean(item.filePath) &&
                openPopoverItemKey === normalizeMediaPathKey(item.filePath!);
              return (
                <div
                  key={item.id}
                  style={
                    popoverOpen
                      ? undefined
                      : { contentVisibility: 'auto', containIntrinsicSize: 'auto 240px' }
                  }
                  className="ws-panel flex flex-col group relative"
                >
              <div
                onClick={() => onPlayMedia(item, mediaList)}
                className="relative aspect-video bg-black/40 cursor-pointer overflow-hidden rounded-t-[19px]"
              >
                <MediaThumbnail item={item} mode="grid" />
                {showFolderBadge && item.folderName && (
                  <div className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-black/75 text-[10px] font-medium text-white flex items-center gap-1 max-w-[80%]">
                    <Folder className="w-3 h-3 text-amber-400 flex-shrink-0" />
                    <span className="truncate">{item.folderName}</span>
                  </div>
                )}
                <div className="absolute inset-0 bg-black/35 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                  <div className="w-11 h-11 rounded-full bg-rose-500 text-white flex items-center justify-center shadow-lg">
                    <Play className="w-5 h-5 ml-0.5" />
                  </div>
                </div>
              </div>

              <div className="p-3.5 flex-1 flex flex-col justify-between gap-3">
                <div>
                  <TitleTooltip
                    as="h3"
                    text={item.title}
                    className="text-xs font-semibold line-clamp-2 leading-snug"
                  />
                  <p className="text-[11px] text-slate-400 mt-1">
                    {item.format === 'audio' ? t.library.typeAudio : t.library.typeVideo}
                    {item.totalSize ? ` • ${item.totalSize}` : ''}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onPlayMedia(item, mediaList)}
                    className="flex-1 py-1.5 rounded-[7px] bg-rose-500 hover:bg-rose-600 text-white text-xs font-medium flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>{t.common.play}</span>
                  </button>
                  {customPlaylistId && item.filePath ? (
                    <button
                      type="button"
                      onClick={() =>
                        setCustomPlaylists((prev) =>
                          removeFileFromPlaylist(prev, customPlaylistId, item.filePath!)
                        )
                      }
                      title={t.library.customRemoveFromPlaylist}
                      className="p-2 rounded-[7px] bg-white/[0.05] hover:bg-rose-500/20 border border-white/[0.08] text-slate-300 hover:text-rose-300 transition-colors"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  ) : (
                    renderAddToPlaylistPopover(item)
                  )}
                  <button
                    type="button"
                    onClick={() => onOpenLocation(item.filePath)}
                    title={t.common.openFolder}
                    className="p-2 rounded-[7px] bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-slate-300 transition-colors"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                  </button>
                  {item.filePath && (
                    <button
                      type="button"
                      onClick={() => handleDeleteFile(item)}
                      title={t.library.deleteFileTitle}
                      aria-label={t.library.deleteFileTitle}
                      className="p-2 rounded-[7px] bg-white/[0.05] hover:bg-rose-500/20 border border-white/[0.08] text-slate-300 hover:text-rose-300 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
                </div>
              );
            })}
          </div>
          {hasMore && <div ref={loadMoreRef} className="h-8 w-full" aria-hidden="true" />}
        </>
      );
    }

    return (
      <>
        <div className="space-y-2">
          {visibleList.map((item) => {
            const popoverOpen =
              Boolean(item.filePath) &&
              openPopoverItemKey === normalizeMediaPathKey(item.filePath!);
            return (
              <div
                key={item.id}
                style={
                  popoverOpen
                    ? undefined
                    : { contentVisibility: 'auto', containIntrinsicSize: 'auto 72px' }
                }
                className="ws-panel p-3 flex items-center justify-between gap-3 relative"
              >
            <div className="flex items-center gap-3 min-w-0">
              <div
                onClick={() => onPlayMedia(item, mediaList)}
                className="w-16 h-10 rounded-[7px] bg-black/40 flex items-center justify-center overflow-hidden flex-shrink-0 cursor-pointer"
              >
                <MediaThumbnail item={item} mode="list" />
              </div>
              <div className="min-w-0">
                <TitleTooltip
                  as="div"
                  text={item.title}
                  className="text-xs font-semibold truncate"
                />
                <div className="text-[11px] text-slate-400 flex items-center gap-1.5 flex-wrap">
                  <span>
                    {item.format === 'audio' ? t.library.typeAudio : t.library.typeVideo}
                    {item.totalSize ? ` • ${item.totalSize}` : ''}
                  </span>
                  {showFolderBadge && item.folderName && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/[0.05] text-[10px] text-slate-300">
                      <Folder className="w-2.5 h-2.5 text-amber-400" />
                      {item.folderName}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 flex-shrink-0">
              <button
                type="button"
                onClick={() => onPlayMedia(item, mediaList)}
                className="px-3 py-1.5 rounded-[7px] bg-rose-500 hover:bg-rose-600 text-white text-xs font-medium flex items-center gap-1.5 transition-colors"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{t.common.play}</span>
              </button>
              {customPlaylistId && item.filePath ? (
                <button
                  type="button"
                  onClick={() =>
                    setCustomPlaylists((prev) =>
                      removeFileFromPlaylist(prev, customPlaylistId, item.filePath!)
                    )
                  }
                  title={t.library.customRemoveFromPlaylist}
                  className="p-2 rounded-lg bg-white/[0.05] hover:bg-rose-500/20 border border-white/[0.08] text-slate-300 hover:text-rose-300 transition-colors"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              ) : (
                renderAddToPlaylistPopover(item)
              )}
              <button
                type="button"
                onClick={() => onOpenLocation(item.filePath)}
                title={t.common.openFolder}
                className="p-2 rounded-[7px] bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-slate-300 transition-colors"
              >
                <FolderOpen className="w-3.5 h-3.5" />
              </button>
              {item.filePath && (
                <button
                  type="button"
                  onClick={() => handleDeleteFile(item)}
                  title={t.library.deleteFileTitle}
                  aria-label={t.library.deleteFileTitle}
                  className="p-2 rounded-lg bg-white/[0.05] hover:bg-rose-500/20 border border-white/[0.08] text-slate-300 hover:text-rose-300 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
              </div>
            );
          })}
        </div>
        {hasMore && <div ref={loadMoreRef} className="h-8 w-full" aria-hidden="true" />}
      </>
    );
  };

  return (
    <div className="max-w-5xl mx-auto py-4 px-2 space-y-5 pb-20">
      {/* Barra superior */}
      <div className="ws-panel p-4 space-y-3">
        <div className="flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t.library.searchPlaceholder}
              className={`w-full pl-10 py-2 rounded-[7px] bg-white/[0.04] border border-white/[0.08] focus:border-rose-500/60 focus:outline-none text-xs ${
                search ? 'pr-8' : 'pr-4'
              }`}
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Clear search"
                className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-white/[0.08] absolute right-2 top-1/2 -translate-y-1/2 transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => scanFolder(true)}
            title={t.library.refreshTitle}
            className="p-2 rounded-[7px] bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-slate-300 transition-colors flex-shrink-0"
          >
            <RotateCw className={`w-3.5 h-3.5 ${isScanning ? 'animate-spin' : ''}`} />
          </button>

          {onUpdatePath && (
            <button
              type="button"
              onClick={handlePickFolder}
              className="px-3 py-2 rounded-[7px] bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-xs font-medium flex items-center gap-1.5 transition-colors flex-shrink-0"
            >
              <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
              <span>{t.library.folderButton}</span>
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <SegmentedPills
              value={typeFilter}
              onChange={setTypeFilter}
              buttonClassName="px-3 py-1"
              options={[
                { value: 'all', label: t.library.filterAll },
                { value: 'video', label: t.library.filterVideos },
                { value: 'audio', label: t.library.filterAudio }
              ]}
            />

            <SegmentedPills
              value={groupMode}
              onChange={handleSetGroupMode}
              buttonClassName="px-2.5 py-1"
              options={[
                { value: 'flatten', label: t.library.groupFlatten, icon: <Layers className="w-3.5 h-3.5" /> },
                { value: 'playlist', label: t.library.groupByPlaylist, icon: <Folder className="w-3.5 h-3.5" /> },
                { value: 'custom', label: t.library.groupCustom, icon: <ListMusic className="w-3.5 h-3.5" /> }
              ]}
            />
          </div>

          <div className="flex items-center gap-2">
            <div ref={sortMenuRef} className="relative">
              <button
                type="button"
                aria-label={t.library.sortLabel}
                aria-haspopup="listbox"
                aria-expanded={sortMenuOpen}
                onClick={() => setSortMenuOpen((prev) => !prev)}
                className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium border transition-colors ${
                  sortMenuOpen
                    ? 'bg-white/[0.08] border-rose-500/50 text-white'
                    : 'bg-white/[0.04] hover:bg-white/[0.08] border-white/[0.08] text-slate-200'
                }`}
              >
                <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 flex-shrink-0" />
                <span>
                  {sortMode === 'playlist'
                    ? t.library.sortPlaylistOrder
                    : sortMode === 'oldest'
                      ? t.library.sortOldest
                      : sortMode === 'name'
                        ? t.library.sortName
                        : sortMode === 'size'
                          ? t.library.sortSize
                          : t.library.sortNewest}
                </span>
                <ChevronDown
                  className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-150 ${
                    sortMenuOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {sortMenuOpen && (
                <div
                  role="listbox"
                  aria-label={t.library.sortLabel}
                  className="absolute right-0 mt-1.5 min-w-[172px] rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] shadow-2xl p-1.5 z-40 space-y-0.5 animate-fade-in"
                >
                  {(
                    [
                      { value: 'playlist', label: t.library.sortPlaylistOrder },
                      { value: 'newest', label: t.library.sortNewest },
                      { value: 'oldest', label: t.library.sortOldest },
                      { value: 'name', label: t.library.sortName },
                      { value: 'size', label: t.library.sortSize },
                    ] as const
                  ).map((opt) => {
                    const active = sortMode === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role="option"
                        aria-selected={active}
                        onClick={() => {
                          handleSetSortMode(opt.value);
                          setSortMenuOpen(false);
                        }}
                        className={`w-full flex items-center justify-between gap-3 px-2.5 py-1.5 rounded-[7px] text-xs transition-colors text-left ${
                          active
                            ? 'bg-rose-500/15 text-rose-300 font-semibold'
                            : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
                        }`}
                      >
                        <span>{opt.label}</span>
                        {active && <Check className="w-3.5 h-3.5 text-rose-400 flex-shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex items-center bg-white/[0.04] border border-white/[0.06] rounded-xl p-1">
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                title={t.library.gridViewTitle}
                className={`p-1.5 rounded-[7px] transition-colors ${
                  viewMode === 'grid' ? 'bg-white/[0.1] text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                title={t.library.listViewTitle}
                className={`p-1.5 rounded-[7px] transition-colors ${
                  viewMode === 'list' ? 'bg-white/[0.1] text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                <List className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Contenido */}
      {groupMode === 'custom' ? (
        activeCustomPlaylist ? (
          <div className="space-y-4">
            <div className="ws-panel p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setSelectedCustomId(null)}
                  className="px-3 py-1.5 rounded-[7px] bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium flex items-center gap-1.5 transition-colors flex-shrink-0"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>{t.library.allPlaylistsBack}</span>
                </button>
                <div className="flex items-center gap-2 min-w-0">
                  <ListMusic className="w-4 h-4 text-rose-400 flex-shrink-0" />
                  <TitleTooltip
                    as="span"
                    text={activeCustomPlaylist.name}
                    className="text-sm font-semibold truncate"
                  />
                  <span className="text-xs text-slate-400 flex-shrink-0">
                    ({t.library.itemsCount(activeCustomPlaylist.tracks.length)})
                  </span>
                </div>
              </div>

              <button
                type="button"
                disabled={activeCustomPlaylist.tracks.length === 0}
                onClick={() => onPlayMedia(activeCustomPlaylist.tracks[0], activeCustomPlaylist.tracks)}
                className="px-3.5 py-1.5 rounded-lg bg-rose-500 hover:bg-rose-600 disabled:opacity-40 text-white text-xs font-medium flex items-center gap-1.5 transition-colors"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{t.library.playPlaylist}</span>
              </button>
            </div>

            {activeCustomPlaylist.tracks.length === 0 ? (
              <div className="ws-panel p-10 text-center text-xs text-slate-400">
                {t.library.customEmptyTracks}
              </div>
            ) : (
              renderMediaItems(activeCustomPlaylist.tracks, false, activeCustomPlaylist.id)
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="ws-panel p-3.5 flex items-center gap-2">
              <ListPlus className="w-4 h-4 text-rose-400 flex-shrink-0" />
              <input
                type="text"
                value={newPlaylistName}
                onChange={(e) => setNewPlaylistName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleCreatePlaylistSubmit();
                  }
                }}
                placeholder={t.library.customNewPlaceholder}
                className="flex-1 px-3 py-1.5 rounded-xl bg-white/[0.04] border border-white/[0.08] text-xs focus:outline-none focus:border-rose-500/60"
              />
              <button
                type="button"
                onClick={() => handleCreatePlaylistSubmit()}
                disabled={!newPlaylistName.trim()}
                className="btn-action-primary px-3.5 py-1.5 text-xs gap-1.5 disabled:opacity-40"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t.library.customCreate}</span>
              </button>
            </div>

            {resolvedCustomPlaylists.length === 0 ? (
              <div className="ws-panel p-10 text-center space-y-2">
                <ListMusic className="w-8 h-8 text-slate-400 mx-auto" />
                <p className="text-xs text-slate-400 max-w-md mx-auto">{t.library.customEmptyPlaylists}</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {resolvedCustomPlaylists.map((pl) => {
                  const isRenaming = renamingId === pl.id;
                  return (
                    <div key={pl.id} className="ws-panel overflow-hidden flex flex-col group">
                      <div
                        onClick={() => setSelectedCustomId(pl.id)}
                        className="relative aspect-video bg-black/40 cursor-pointer overflow-hidden"
                      >
                        {pl.coverItem ? (
                          <MediaThumbnail item={pl.coverItem} mode="grid" />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center">
                            <ListMusic className="w-10 h-10 text-slate-500 opacity-70" />
                          </div>
                        )}
                        <div className="absolute top-2 left-2 px-2.5 py-1 rounded-md bg-black/75 text-[11px] font-semibold text-white flex items-center gap-1.5 shadow">
                          <ListMusic className="w-3.5 h-3.5 text-rose-400" />
                          <span>{t.library.itemsCount(pl.tracks.length)}</span>
                        </div>
                      </div>

                      <div className="p-3 flex-1 flex flex-col justify-between gap-3">
                        {isRenaming ? (
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={renameDraft}
                              onChange={(e) => setRenameDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  setCustomPlaylists((prev) => renameCustomPlaylist(prev, pl.id, renameDraft));
                                  setRenamingId(null);
                                } else if (e.key === 'Escape') {
                                  setRenamingId(null);
                                }
                              }}
                              className="flex-1 px-2 py-1 rounded-lg bg-white/[0.05] border border-white/[0.1] text-xs focus:outline-none focus:border-rose-500/60"
                              autoFocus
                            />
                            <button
                              type="button"
                              onClick={() => {
                                setCustomPlaylists((prev) => renameCustomPlaylist(prev, pl.id, renameDraft));
                                setRenamingId(null);
                              }}
                              className="p-1.5 rounded-lg bg-rose-500 text-white"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <div
                            onClick={() => setSelectedCustomId(pl.id)}
                            className="cursor-pointer"
                          >
                            <TitleTooltip
                              as="h3"
                              text={pl.name}
                              className="text-xs font-semibold truncate"
                            />
                            <p className="text-[11px] text-slate-400 mt-1">
                              {t.library.itemsCount(pl.tracks.length)}
                            </p>
                          </div>
                        )}

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={pl.tracks.length === 0}
                            onClick={() => onPlayMedia(pl.tracks[0], pl.tracks)}
                            className="flex-1 py-1.5 rounded-[7px] bg-rose-500 hover:bg-rose-600 disabled:opacity-40 text-white text-xs font-medium flex items-center justify-center gap-1.5 transition-colors"
                          >
                            <Play className="w-3.5 h-3.5" />
                            <span>{t.library.playPlaylist}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRenamingId(pl.id);
                              setRenameDraft(pl.name);
                            }}
                            title={t.library.customRename}
                            className="p-2 rounded-[7px] bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-slate-300 transition-colors"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setCustomPlaylists((prev) => deleteCustomPlaylist(prev, pl.id))
                            }
                            title={t.library.customDelete}
                            className="p-2 rounded-[7px] bg-white/[0.05] hover:bg-rose-500/20 border border-white/[0.08] text-slate-300 hover:text-rose-300 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )
      ) : isScanning && !hasScannedRef.current ? (
        <SkeletonHandoff
          isLoading
          skeleton={
            viewMode === 'grid' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4" aria-hidden="true">
                {Array.from({ length: 6 }).map((_, idx) => (
                  <div key={idx} className="ws-panel overflow-hidden flex flex-col">
                    <div className="aspect-video skeleton-box rounded-t-[19px]" />
                    <div className="p-3 space-y-2.5">
                      <div className="h-3.5 w-3/4 rounded skeleton-box" />
                      <div className="h-2.5 w-1/3 rounded skeleton-box" />
                      <div className="flex gap-2 pt-1">
                        <div className="h-8 flex-1 rounded-[7px] skeleton-box" />
                        <div className="h-8 w-8 rounded-[7px] skeleton-box" />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="space-y-2" aria-hidden="true">
                {Array.from({ length: 6 }).map((_, idx) => (
                  <div key={idx} className="ws-panel p-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 flex-1 min-w-0">
                      <div className="w-16 h-10 rounded-[7px] skeleton-box flex-shrink-0" />
                      <div className="space-y-1.5 flex-1">
                        <div className="h-3.5 w-1/2 rounded skeleton-box" />
                        <div className="h-2.5 w-1/4 rounded skeleton-box" />
                      </div>
                    </div>
                    <div className="h-8 w-20 rounded-[7px] skeleton-box flex-shrink-0" />
                  </div>
                ))}
              </div>
            )
          }
        >
          <div />
        </SkeletonHandoff>
      ) : filtered.length === 0 ? (
        <div className="ws-panel p-12 text-center space-y-3">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-white/[0.04] border border-white/[0.08] flex items-center justify-center">
            <Film className="w-5 h-5 text-slate-400" />
          </div>
          <p className="text-sm font-medium text-slate-300">
            {search ? t.library.emptySearch : t.library.emptyLibrary}
          </p>
          <p className="text-xs text-slate-400">
            {t.library.currentFolder}{' '}
            <span className="font-mono text-slate-300">{downloadPath || t.library.downloadsFallback}</span>
          </p>
          {onGoToAnalyzer && !search && (
            <button
              type="button"
              onClick={onGoToAnalyzer}
              className="btn-action-primary px-4 py-2 text-xs gap-1.5 mx-auto"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{t.library.downloadSomething}</span>
            </button>
          )}
        </div>
      ) : groupMode === 'flatten' ? (
        renderMediaItems(filtered, true)
      ) : activeGroup ? (
        <div className="space-y-4">
          <div className="ws-panel p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setSelectedPlaylistFolder(null)}
                className="px-3 py-1.5 rounded-[7px] bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium flex items-center gap-1.5 transition-colors flex-shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>{t.library.allPlaylistsBack}</span>
              </button>
              <div className="flex items-center gap-2 min-w-0">
                <Folder className="w-4 h-4 text-amber-400 flex-shrink-0" />
                <TitleTooltip
                  as="span"
                  text={activeGroup.label}
                  className="text-sm font-semibold truncate"
                />
                <span className="text-xs text-slate-400 flex-shrink-0">
                  ({t.library.itemsCount(activeGroup.items.length)})
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onPlayMedia(activeGroup.items[0], activeGroup.items)}
                className="px-3.5 py-1.5 rounded-[7px] bg-rose-500 hover:bg-rose-600 text-white text-xs font-medium flex items-center gap-1.5 transition-colors"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{t.library.playPlaylist}</span>
              </button>
              {activeGroup.folderPath && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      setOrderEditorTarget({
                        groupKey: activeGroup.key,
                        folderPath: activeGroup.folderPath!,
                        label: activeGroup.label
                      })
                    }
                    title={t.library.editOrderJson}
                    className="px-2.5 py-1.5 rounded-[7px] bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-slate-300 text-xs font-medium flex items-center gap-1.5 transition-colors"
                  >
                    <ListOrdered className="w-3.5 h-3.5" />
                    <span>{t.library.editOrderJson}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenLocation(activeGroup.items[0]?.filePath)}
                    title={t.common.openFolder}
                    className="p-2 rounded-[7px] bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-slate-300 transition-colors"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                  </button>
                  {!activeGroup.isSingle && (
                    <button
                      type="button"
                      onClick={() => handleDeleteFolder(activeGroup)}
                      title={t.library.deleteFileTitle}
                      aria-label={t.library.deleteFileTitle}
                      className="p-2 rounded-[7px] bg-white/[0.05] hover:bg-rose-500/20 border border-white/[0.08] text-slate-300 hover:text-rose-300 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </>
              )}
            </div>
          </div>

          {renderMediaItems(activeGroup.items, false)}
        </div>
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {playlistGroups.map((group) => (
            <div
              key={group.key}
              style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 240px' }}
              className="ws-panel overflow-hidden flex flex-col group"
            >
              <div
                onClick={() => setSelectedPlaylistFolder(group.key)}
                className="relative aspect-video bg-black/40 cursor-pointer overflow-hidden"
              >
                <MediaThumbnail item={group.coverItem} mode="grid" />
                <div className="absolute top-2 left-2 px-2.5 py-1 rounded-md bg-black/75 text-[11px] font-semibold text-white flex items-center gap-1.5 shadow">
                  <Folder className="w-3.5 h-3.5 text-amber-400" />
                  <span>{t.library.itemsCount(group.items.length)}</span>
                </div>
                <div className="absolute inset-0 bg-black/35 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center p-3">
                  <div className="max-w-full px-3 py-1.5 rounded-full bg-black/75 border border-white/15 text-xs font-semibold text-white flex items-center gap-1.5">
                    <FolderOpen className="w-3.5 h-3.5 text-amber-400 flex-shrink-0" />
                    <span className="truncate">{group.label}</span>
                  </div>
                </div>
              </div>

              <div className="p-3.5 flex-1 flex flex-col justify-between gap-3">
                <div
                  onClick={() => setSelectedPlaylistFolder(group.key)}
                  className="cursor-pointer"
                >
                  <h3 className="text-xs font-semibold line-clamp-2 leading-snug flex items-center gap-1.5">
                    <Folder className="w-3.5 h-3.5 text-amber-400 flex-shrink-0" />
                    <TitleTooltip as="span" text={group.label} className="truncate" />
                  </h3>
                  <p className="text-[11px] text-slate-400 mt-1">
                    {t.library.itemsCount(group.items.length)}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onPlayMedia(group.items[0], group.items)}
                    className="flex-1 py-1.5 rounded-[7px] bg-rose-500 hover:bg-rose-600 text-white text-xs font-medium flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>{t.library.playPlaylist}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenLocation(group.items[0]?.filePath)}
                    title={t.common.openFolder}
                    className="p-2 rounded-[7px] bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-slate-300 transition-colors"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                  </button>
                  {!group.isSingle && group.folderPath && (
                    <button
                      type="button"
                      onClick={() => handleDeleteFolder(group)}
                      title={t.library.deleteFileTitle}
                      aria-label={t.library.deleteFileTitle}
                      className="p-2 rounded-[7px] bg-white/[0.05] hover:bg-rose-500/20 border border-white/[0.08] text-slate-300 hover:text-rose-300 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-2">
          {playlistGroups.map((group) => (
            <div
              key={group.key}
              style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 72px' }}
              className="ws-panel p-3 flex items-center justify-between gap-3"
            >
              <div
                onClick={() => setSelectedPlaylistFolder(group.key)}
                className="flex items-center gap-3 min-w-0 flex-1 cursor-pointer"
              >
                <div className="w-16 h-10 rounded-lg bg-black/40 flex items-center justify-center overflow-hidden flex-shrink-0">
                  <MediaThumbnail item={group.coverItem} mode="list" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold truncate flex items-center gap-1.5">
                    <Folder className="w-3.5 h-3.5 text-amber-400 flex-shrink-0" />
                    <TitleTooltip as="span" text={group.label} className="truncate" />
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {t.library.itemsCount(group.items.length)}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 flex-shrink-0">
                <button
                  type="button"
                  onClick={() => onPlayMedia(group.items[0], group.items)}
                  className="px-3 py-1.5 rounded-[7px] bg-rose-500 hover:bg-rose-600 text-white text-xs font-medium flex items-center gap-1.5 transition-colors"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>{t.library.playPlaylist}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onOpenLocation(group.items[0]?.filePath)}
                  title={t.common.openFolder}
                  className="p-2 rounded-[7px] bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-slate-300 transition-colors"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                </button>
                {!group.isSingle && group.folderPath && (
                  <button
                    type="button"
                    onClick={() => handleDeleteFolder(group)}
                    title={t.library.deleteFileTitle}
                    aria-label={t.library.deleteFileTitle}
                    className="p-2 rounded-lg bg-white/[0.05] hover:bg-rose-500/20 border border-white/[0.08] text-slate-300 hover:text-rose-300 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {pendingDelete && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
          onClick={() => !isDeleting && setPendingDelete(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] p-5 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-400 flex-shrink-0">
                <Trash2 className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold">{t.library.deleteFileTitle}</h3>
                <p className="text-xs text-slate-400 mt-1 break-words">
                  {t.library.deleteFileConfirm(
                    pendingDelete.kind === 'file'
                      ? pendingDelete.item.title
                      : pendingDelete.group.label
                  )}
                </p>
                {deleteError && (
                  <p className="text-xs text-rose-400 mt-2 break-words">{deleteError}</p>
                )}
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setPendingDelete(null)}
                className="px-3.5 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium transition-colors disabled:opacity-40"
              >
                {t.library.deleteFileCancelBtn}
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={confirmDelete}
                className="px-3.5 py-1.5 rounded-xl bg-rose-500 hover:bg-rose-600 text-white text-xs font-semibold transition-colors disabled:opacity-40"
              >
                {t.library.deleteFileConfirmBtn}
              </button>
            </div>
          </div>
        </div>
      )}

      {orderEditorTarget && (
        <PlaylistOrderModal
          folderPath={orderEditorTarget.folderPath}
          folderLabel={orderEditorTarget.label}
          folderItems={items.filter(
            (it) => (it.folderName || SINGLE_GROUP_KEY) === orderEditorTarget.groupKey
          )}
          onClose={() => setOrderEditorTarget(null)}
          onSaved={async () => {
            handleSetSortMode('playlist');
            await scanFolder(true);
          }}
        />
      )}
    </div>
  );
};
