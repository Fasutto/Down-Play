import React, { useState, useEffect, useMemo } from 'react';
import {
  Search,
  LayoutGrid,
  List,
  FolderOpen,
  Play,
  RotateCw,
  Film,
  Music,
  Plus
} from 'lucide-react';
import { DownloadTask } from '../types';
import { PlatformService } from '../services/platform';
import { useLanguage } from '../i18n/LanguageContext';

interface LibraryViewProps {
  completedTasks: DownloadTask[];
  downloadPath: string;
  onOpenLocation: (filePath?: string) => void;
  onPlayMedia: (task: DownloadTask, playlist?: DownloadTask[]) => void;
  onGoToAnalyzer?: () => void;
  onUpdatePath?: (newPath: string) => void;
}

function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(1)} ${units[i]}`;
}

const MediaThumbnail: React.FC<{ item: DownloadTask; mode: 'grid' | 'list' }> = ({ item, mode }) => {
  const mediaClass =
    mode === 'grid'
      ? 'w-full h-full object-cover group-hover:scale-105 transition-transform duration-300'
      : 'w-full h-full object-cover';

  if (item.thumbnail) {
    return <img src={item.thumbnail} alt={item.title} className={mediaClass} />;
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
  const [localFiles, setLocalFiles] = useState<any[]>([]);
  const [isScanning, setIsScanning] = useState(false);

  const scanFolder = async () => {
    if (!downloadPath) return;
    setIsScanning(true);
    try {
      const files = await PlatformService.getLocalLibrary(downloadPath);
      setLocalFiles(files || []);
    } finally {
      setIsScanning(false);
    }
  };

  useEffect(() => {
    scanFolder();
  }, [downloadPath, completedTasks.length]);

  const handlePickFolder = async () => {
    const picked = await PlatformService.pickDownloadFolder(t.common.pickFolderTitle);
    if (picked && onUpdatePath) {
      onUpdatePath(picked);
    }
  };

  const items: DownloadTask[] = useMemo(() => {
    const sessionThumbMap = new Map<string, string>();
    for (const t of completedTasks) {
      if (t.filePath && t.thumbnail) {
        sessionThumbMap.set(t.filePath, t.thumbnail);
      }
    }

    const fromDisk: DownloadTask[] = localFiles.map((f) => ({
      id: f.id,
      url: '',
      title: f.title,
      thumbnail: f.thumbnail || sessionThumbMap.get(f.filePath) || '',
      format: f.format === 'audio' ? 'audio' : 'video',
      quality: 'best',
      status: 'completed',
      progress: 100,
      filePath: f.filePath,
      totalSize: formatFileSize(f.sizeBytes),
      createdAt: f.createdAt || Date.now()
    }));

    const seenPaths = new Set(fromDisk.map((i) => i.filePath));
    const extras = completedTasks.filter((t) => t.filePath && !seenPaths.has(t.filePath));
    return [...extras, ...fromDisk];
  }, [localFiles, completedTasks]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (typeFilter !== 'all' && item.format !== typeFilter) return false;
      if (q && !item.title.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [items, typeFilter, search]);

  return (
    <div className="max-w-5xl mx-auto py-4 px-2 space-y-5 pb-20">
      {/* Barra superior */}
      <div className="ws-panel p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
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
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((item) => (
            <div key={item.id} className="ws-panel overflow-hidden flex flex-col group">
              <div
                onClick={() => onPlayMedia(item, filtered)}
                className="relative aspect-video bg-black/40 cursor-pointer overflow-hidden"
              >
                <MediaThumbnail item={item} mode="grid" />
                <div className="absolute inset-0 bg-black/35 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                  <div className="w-11 h-11 rounded-full bg-rose-500 text-white flex items-center justify-center shadow-lg">
                    <Play className="w-5 h-5 ml-0.5" />
                  </div>
                </div>
              </div>

              <div className="p-3.5 flex-1 flex flex-col justify-between gap-3">
                <div>
                  <h3 className="text-xs font-semibold line-clamp-2 leading-snug">{item.title}</h3>
                  <p className="text-[11px] text-slate-400 mt-1">
                    {item.format === 'audio' ? t.library.typeAudio : t.library.typeVideo}
                    {item.totalSize ? ` • ${item.totalSize}` : ''}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onPlayMedia(item, filtered)}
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
      ) : (
        <div className="space-y-2">
          {filtered.map((item) => (
            <div key={item.id} className="ws-panel p-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div
                  onClick={() => onPlayMedia(item, filtered)}
                  className="w-16 h-10 rounded-lg bg-black/40 flex items-center justify-center overflow-hidden flex-shrink-0 cursor-pointer"
                >
                  <MediaThumbnail item={item} mode="list" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold truncate">{item.title}</div>
                  <div className="text-[11px] text-slate-400">
                    {item.format === 'audio' ? t.library.typeAudio : t.library.typeVideo}
                    {item.totalSize ? ` • ${item.totalSize}` : ''}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 flex-shrink-0">
                <button
                  type="button"
                  onClick={() => onPlayMedia(item, filtered)}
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
      )}
    </div>
  );
};
