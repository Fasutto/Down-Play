import React, { useState, useEffect, useMemo } from 'react';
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
  Layers
} from 'lucide-react';
import { DownloadTask } from '../types';
import { PlatformService } from '../services/platform';
import { useLanguage } from '../i18n/LanguageContext';
import { TitleTooltip } from './TitleTooltip';

const LIBRARY_GROUP_KEY = 'downplay_library_grouping';
const SINGLE_GROUP_KEY = '__single__';

type LibraryGroupMode = 'flatten' | 'playlist';

interface LibraryViewProps {
  completedTasks: DownloadTask[];
  downloadPath: string;
  onOpenLocation: (filePath?: string) => void;
  onPlayMedia: (task: DownloadTask, playlist?: DownloadTask[]) => void;
  onGoToAnalyzer?: () => void;
  onUpdatePath?: (newPath: string) => void;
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
    return <img src={item.thumbnail} alt={item.title} loading="lazy" className={mediaClass} />;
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
  onUpdatePath
}) => {
  const { t } = useLanguage();
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'video' | 'audio'>('all');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [groupMode, setGroupMode] = useState<LibraryGroupMode>(() => {
    try {
      const saved = localStorage.getItem(LIBRARY_GROUP_KEY);
      if (saved === 'playlist' || saved === 'flatten') return saved;
    } catch {
      // ignore
    }
    return 'flatten';
  });
  const [selectedPlaylistFolder, setSelectedPlaylistFolder] = useState<string | null>(null);
  const [localFiles, setLocalFiles] = useState<any[]>([]);
  const [isScanning, setIsScanning] = useState(false);

  const handleSetGroupMode = (mode: LibraryGroupMode) => {
    setGroupMode(mode);
    if (mode === 'flatten') {
      setSelectedPlaylistFolder(null);
    }
    try {
      localStorage.setItem(LIBRARY_GROUP_KEY, mode);
    } catch {
      // ignore
    }
  };

  const scanFolder = React.useCallback(async () => {
    if (!downloadPath) return;
    setIsScanning(true);
    try {
      const files = await PlatformService.getLocalLibrary(downloadPath);
      setLocalFiles(files || []);
    } finally {
      setIsScanning(false);
    }
  }, [downloadPath]);

  useEffect(() => {
    setSelectedPlaylistFolder(null);
  }, [downloadPath]);

  useEffect(() => {
    scanFolder();
  }, [scanFolder, completedTasks.length]);

  useEffect(() => {
    const handleFocus = () => {
      scanFolder();
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        scanFolder();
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

  const items: DownloadTask[] = useMemo(() => {
    const normalizeKey = (p: string) => p.replace(/\\/g, '/').toLowerCase();
    const sessionThumbMap = new Map<string, string>();
    const sessionFolderMap = new Map<string, string>();
    for (const task of completedTasks) {
      if (task.filePath) {
        const key = normalizeKey(task.filePath);
        if (task.thumbnail) sessionThumbMap.set(key, task.thumbnail);
        const folder = task.folderName || task.outputSubdir;
        if (folder) sessionFolderMap.set(key, folder);
      }
    }

    return localFiles.map((f) => {
      const key = f.filePath ? normalizeKey(f.filePath) : '';
      return {
        id: f.id,
        url: '',
        title: f.title,
        thumbnail: f.thumbnail || sessionThumbMap.get(key) || '',
        format: f.format === 'audio' ? 'audio' : 'video',
        quality: 'best',
        folderName: f.folderName || sessionFolderMap.get(key) || undefined,
        status: 'completed',
        progress: 100,
        filePath: f.filePath,
        totalSize: formatFileSize(f.sizeBytes),
        createdAt: f.createdAt || Date.now()
      };
    });
  }, [localFiles, completedTasks]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (typeFilter !== 'all' && item.format !== typeFilter) return false;
      if (q && !item.title.toLowerCase().includes(q) && !(item.folderName || '').toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [items, typeFilter, search]);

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

    const groups: PlaylistGroup[] = [];
    for (const [key, groupItems] of map.entries()) {
      const isSingle = key === SINGLE_GROUP_KEY;
      const coverItem = groupItems.find((i) => i.thumbnail) || groupItems[0];
      groups.push({
        key,
        label: isSingle ? t.library.singleDownloadsFolder : key,
        isSingle,
        items: groupItems,
        coverItem,
        folderPath: parentFolderPath(groupItems[0]?.filePath)
      });
    }

    groups.sort((a, b) => {
      if (a.isSingle !== b.isSingle) return a.isSingle ? 1 : -1;
      const latestA = Math.max(...a.items.map((i) => i.createdAt || 0));
      const latestB = Math.max(...b.items.map((i) => i.createdAt || 0));
      return latestB - latestA;
    });

    return groups;
  }, [filtered, t.library.singleDownloadsFolder]);

  const activeGroup = useMemo(
    () => (selectedPlaylistFolder ? playlistGroups.find((g) => g.key === selectedPlaylistFolder) || null : null),
    [playlistGroups, selectedPlaylistFolder]
  );

  useEffect(() => {
    if (selectedPlaylistFolder && !activeGroup) {
      setSelectedPlaylistFolder(null);
    }
  }, [selectedPlaylistFolder, activeGroup]);

  const renderMediaItems = (mediaList: DownloadTask[], showFolderBadge: boolean) => {
    if (viewMode === 'grid') {
      return (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {mediaList.map((item) => (
            <div key={item.id} className="ws-panel overflow-hidden flex flex-col group">
              <div
                onClick={() => onPlayMedia(item, mediaList)}
                className="relative aspect-video bg-black/40 cursor-pointer overflow-hidden"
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
                    className="flex-1 py-1.5 rounded-lg bg-rose-500 hover:bg-rose-600 text-white text-xs font-medium flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>{t.common.play}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenLocation(item.filePath)}
                    title={t.common.openFolder}
                    className="p-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-slate-300 transition-colors"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      );
    }

    return (
      <div className="space-y-2">
        {mediaList.map((item) => (
          <div key={item.id} className="ws-panel p-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div
                onClick={() => onPlayMedia(item, mediaList)}
                className="w-16 h-10 rounded-lg bg-black/40 flex items-center justify-center overflow-hidden flex-shrink-0 cursor-pointer"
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
                className="px-3 py-1.5 rounded-lg bg-rose-500 hover:bg-rose-600 text-white text-xs font-medium flex items-center gap-1.5 transition-colors"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{t.common.play}</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenLocation(item.filePath)}
                title={t.common.openFolder}
                className="p-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-slate-300 transition-colors"
              >
                <FolderOpen className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        ))}
      </div>
    );
  };

  return (
    <div className="max-w-5xl mx-auto py-4 px-2 space-y-5 pb-20">
      {/* Barra superior */}
      <div className="ws-panel p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.library.searchPlaceholder}
            className="w-full pl-10 pr-4 py-2 rounded-xl bg-white/[0.04] border border-white/[0.08] focus:border-rose-500/60 focus:outline-none text-xs"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center bg-white/[0.04] border border-white/[0.06] rounded-xl p-1">
            {(['all', 'video', 'audio'] as const).map((filterType) => (
              <button
                key={filterType}
                type="button"
                onClick={() => setTypeFilter(filterType)}
                className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors ${
                  typeFilter === filterType ? 'bg-rose-500 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                {filterType === 'all'
                  ? t.library.filterAll
                  : filterType === 'video'
                    ? t.library.filterVideos
                    : t.library.filterAudio}
              </button>
            ))}
          </div>

          <div className="flex items-center bg-white/[0.04] border border-white/[0.06] rounded-xl p-1">
            <button
              type="button"
              onClick={() => handleSetGroupMode('flatten')}
              className={`px-2.5 py-1 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors ${
                groupMode === 'flatten' ? 'bg-rose-500 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>{t.library.groupFlatten}</span>
            </button>
            <button
              type="button"
              onClick={() => handleSetGroupMode('playlist')}
              className={`px-2.5 py-1 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors ${
                groupMode === 'playlist' ? 'bg-rose-500 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              <Folder className="w-3.5 h-3.5" />
              <span>{t.library.groupByPlaylist}</span>
            </button>
          </div>

          <div className="flex items-center bg-white/[0.04] border border-white/[0.06] rounded-xl p-1">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              title={t.library.gridViewTitle}
              className={`p-1.5 rounded-lg transition-colors ${
                viewMode === 'grid' ? 'bg-white/[0.1] text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              title={t.library.listViewTitle}
              className={`p-1.5 rounded-lg transition-colors ${
                viewMode === 'list' ? 'bg-white/[0.1] text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              <List className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={scanFolder}
            title={t.library.refreshTitle}
            className="p-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-slate-300 transition-colors"
          >
            <RotateCw className={`w-3.5 h-3.5 ${isScanning ? 'animate-spin' : ''}`} />
          </button>

          {onUpdatePath && (
            <button
              type="button"
              onClick={handlePickFolder}
              className="px-3 py-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-xs font-medium flex items-center gap-1.5 transition-colors"
            >
              <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
              <span>{t.library.folderButton}</span>
            </button>
          )}
        </div>
      </div>

      {/* Contenido */}
      {filtered.length === 0 ? (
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
                className="px-3 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium flex items-center gap-1.5 transition-colors flex-shrink-0"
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
                className="px-3.5 py-1.5 rounded-lg bg-rose-500 hover:bg-rose-600 text-white text-xs font-medium flex items-center gap-1.5 transition-colors"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{t.library.playPlaylist}</span>
              </button>
              {activeGroup.folderPath && (
                <button
                  type="button"
                  onClick={() => onOpenLocation(activeGroup.items[0]?.filePath)}
                  title={t.common.openFolder}
                  className="p-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-slate-300 transition-colors"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {renderMediaItems(activeGroup.items, false)}
        </div>
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {playlistGroups.map((group) => (
            <div key={group.key} className="ws-panel overflow-hidden flex flex-col group">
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
                    className="flex-1 py-1.5 rounded-lg bg-rose-500 hover:bg-rose-600 text-white text-xs font-medium flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>{t.library.playPlaylist}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenLocation(group.items[0]?.filePath)}
                    title={t.common.openFolder}
                    className="p-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-slate-300 transition-colors"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-2">
          {playlistGroups.map((group) => (
            <div key={group.key} className="ws-panel p-3 flex items-center justify-between gap-3">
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
                  className="px-3 py-1.5 rounded-lg bg-rose-500 hover:bg-rose-600 text-white text-xs font-medium flex items-center gap-1.5 transition-colors"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>{t.library.playPlaylist}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onOpenLocation(group.items[0]?.filePath)}
                  title={t.common.openFolder}
                  className="p-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-slate-300 transition-colors"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
