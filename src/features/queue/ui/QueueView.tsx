import React, { memo, useMemo, useState } from 'react';
import { DownloadTask } from '../../../shared/types';
import { computeQueueMetrics } from '../domain/downloadEma';
import {
  AuthPromptTarget,
  detectAuthPromptTarget,
  localizeAppError,
} from '../../../shared/lib/errorMessages';
import { CUSTOM_SETTINGS_I18N } from '../../../shared/i18n/customSettingsI18n';
import { useLanguage } from '../../../app/providers/LanguageContext';
import { TitleTooltip } from '../../../shared/ui/TitleTooltip';
import { SegmentedPills } from '../../../shared/ui/SegmentedPills';
import {
  Zap,
  Clock,
  Download,
  CheckCircle2,
  AlertCircle,
  Trash2,
  FolderOpen,
  Play,
  Pause,
  Plus,
  X,
  RotateCw,
  ChevronsUp,
  ChevronUp,
  ChevronDown,
  LogIn
} from 'lucide-react';

interface QueueViewProps {
  tasks: DownloadTask[];
  queueSpeed?: string;
  queueEta?: string;
  maxConcurrentDownloads?: number;
  onClearCompleted: () => void;
  onClearCancelled?: () => void;
  onCancelTask: (taskId: string) => void;
  onPauseTask?: (taskId: string) => void;
  onResumeTask?: (taskId: string) => void;
  onCancelAllTasks?: () => void;
  onPauseAllTasks?: () => void;
  onResumeAllTasks?: () => void;
  onRetryTask: (taskId: string) => void;
  onRemoveTask: (taskId: string) => void;
  onMoveTaskToTop: (taskId: string) => void;
  onMoveTaskUp: (taskId: string) => void;
  onMoveTaskDown: (taskId: string) => void;
  onOpenLocation: (filePath?: string) => void;
  onPlayMedia: (task: DownloadTask, playlist?: DownloadTask[]) => void;
  onGoToAnalyzer?: () => void;
  onSignInAndRetry?: (task: DownloadTask, target: AuthPromptTarget) => void;
}

interface QueueTaskRowProps {
  task: DownloadTask;
  isFirstPending: boolean;
  isLastPending: boolean;
  canReorderPending: boolean;
  completedPlaylist: DownloadTask[];
  onMoveTaskToTop: (taskId: string) => void;
  onMoveTaskUp: (taskId: string) => void;
  onMoveTaskDown: (taskId: string) => void;
  onPauseTask?: (taskId: string) => void;
  onResumeTask?: (taskId: string) => void;
  onCancelTask: (taskId: string) => void;
  onRetryTask: (taskId: string) => void;
  onRemoveTask: (taskId: string) => void;
  onOpenLocation: (filePath?: string) => void;
  onPlayMedia: (task: DownloadTask, playlist?: DownloadTask[]) => void;
  onSignInAndRetry?: (task: DownloadTask, target: AuthPromptTarget) => void;
}

const QueueTaskRow = memo<QueueTaskRowProps>(({
  task,
  isFirstPending,
  isLastPending,
  canReorderPending,
  completedPlaylist,
  onMoveTaskToTop,
  onMoveTaskUp,
  onMoveTaskDown,
  onPauseTask,
  onResumeTask,
  onCancelTask,
  onRetryTask,
  onRemoveTask,
  onOpenLocation,
  onPlayMedia,
  onSignInAndRetry,
}) => {
  const { language, t } = useLanguage();
  const cs = CUSTOM_SETTINGS_I18N[language] || CUSTOM_SETTINGS_I18N.en;
  const authTarget =
    task.status === 'error'
      ? detectAuthPromptTarget(task.error || '', task.url)
      : null;
  const displayError =
    task.status === 'error'
      ? task.error
        ? localizeAppError(task.error, language, 'ERR_GENERIC_DOWNLOAD', task.url)
        : t.queue.downloadErrorFallback
      : '';
  return (
    <div className="ws-panel p-3.5 flex flex-col sm:flex-row sm:items-center gap-4">
      <div className="flex items-center gap-3.5 flex-1 min-w-0">
        {task.thumbnail ? (
          <img
            src={task.thumbnail}
            alt={task.title}
            loading="lazy"
            className="w-20 h-12 rounded-[7px] object-cover bg-black/40 flex-shrink-0"
          />
        ) : (
          <div className="w-20 h-12 rounded-[7px] bg-black/40 border border-white/[0.06] flex items-center justify-center flex-shrink-0">
            <Download className="w-4 h-4 text-rose-400/70" />
          </div>
        )}
        <div className="min-w-0 flex-1 space-y-1">
          <TitleTooltip
            as="div"
            text={task.title}
            className="text-sm font-semibold truncate"
          />
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
            <span className="uppercase font-medium text-slate-300">
              {task.format === 'audio'
                ? t.queue.audioMp3
                : `${t.queue.videoPrefix} ${task.qualityLabel || (task.quality === 'best' ? t.analyzer.qualityBest : `${task.quality}p`)}`}
            </span>
            {task.status === 'downloading' && (
              <>
                <span>•</span>
                {task.stage === 'merging' ? (
                  <span className="text-amber-400 font-medium">{t.queue.mergingStatus}</span>
                ) : (
                  <>
                    <span className="text-sky-400 font-mono">{task.speed || t.common.downloading}</span>
                    {task.eta && (
                      <>
                        <span>•</span>
                        <span className="font-mono">{t.queue.remainingPrefix(task.eta)}</span>
                      </>
                    )}
                  </>
                )}
              </>
            )}
            {task.status === 'pending' && <span>• {t.queue.waiting}</span>}
            {task.status === 'paused' && (
              <span className="text-amber-400 font-medium">• {t.queue.pausedStatus}</span>
            )}
            {task.status === 'completed' && (
              <span className="text-emerald-400 font-medium">• {t.queue.completed}</span>
            )}
            {task.status === 'cancelled' && (
              <span className="text-slate-400 font-medium">• {t.queue.cancelledStatus}</span>
            )}
            {task.status === 'error' && (
              <span className="text-rose-400 flex items-center gap-1 truncate">
                <AlertCircle className="w-3 h-3 flex-shrink-0" />
                <TitleTooltip
                  as="span"
                  text={displayError}
                  className="truncate"
                />
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Progreso o acciones */}
      <div className="flex items-center gap-2 sm:w-80 justify-end flex-shrink-0">
        {(task.status === 'downloading' || task.status === 'pending' || task.status === 'paused') && (
          <>
            <div className="flex-1 min-w-0 space-y-1">
              <div className="flex justify-between text-[11px] font-mono text-slate-300">
                <span>
                  {task.status === 'paused'
                    ? t.queue.pausedStatus
                    : task.status === 'pending'
                      ? t.queue.queuedStatus
                      : task.stage === 'merging'
                        ? t.queue.mergingStatus
                        : t.queue.downloadingStatus}
                </span>
                <span>{Math.round(task.progress)}%</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-white/[0.08] overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${
                    task.status === 'paused' ? 'bg-amber-400' : 'bg-rose-500'
                  }`}
                  style={{ width: `${Math.min(100, Math.max(0, task.progress))}%` }}
                />
              </div>
            </div>
            {task.status === 'pending' && canReorderPending && (
              <div className="flex items-center gap-1 flex-shrink-0">
                <button
                  type="button"
                  disabled={isFirstPending}
                  onClick={() => onMoveTaskToTop(task.id)}
                  title={t.queue.moveToTopTitle}
                  aria-label={t.queue.moveToTopTitle}
                  className="p-1.5 rounded-[7px] bg-white/[0.05] hover:bg-white/[0.12] border border-white/[0.08] text-slate-300 hover:text-white disabled:opacity-30 disabled:pointer-events-none transition-colors"
                >
                  <ChevronsUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={isFirstPending}
                  onClick={() => onMoveTaskUp(task.id)}
                  title={t.queue.moveUpTitle}
                  aria-label={t.queue.moveUpTitle}
                  className="p-1.5 rounded-[7px] bg-white/[0.05] hover:bg-white/[0.12] border border-white/[0.08] text-slate-300 hover:text-white disabled:opacity-30 disabled:pointer-events-none transition-colors"
                >
                  <ChevronUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={isLastPending}
                  onClick={() => onMoveTaskDown(task.id)}
                  title={t.queue.moveDownTitle}
                  aria-label={t.queue.moveDownTitle}
                  className="p-1.5 rounded-[7px] bg-white/[0.05] hover:bg-white/[0.12] border border-white/[0.08] text-slate-300 hover:text-white disabled:opacity-30 disabled:pointer-events-none transition-colors"
                >
                  <ChevronDown className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            {onPauseTask && (task.status === 'pending' || (task.status === 'downloading' && task.stage !== 'merging')) && (
              <button
                type="button"
                onClick={() => onPauseTask(task.id)}
                title={t.queue.pauseTitle}
                aria-label={t.queue.pauseTitle}
                className="p-2 rounded-[7px] bg-white/[0.05] hover:bg-amber-500/20 border border-white/[0.08] hover:border-amber-500/40 text-slate-300 hover:text-amber-300 transition-colors flex-shrink-0"
              >
                <Pause className="w-3.5 h-3.5" />
              </button>
            )}
            {onResumeTask && task.status === 'paused' && (
              <button
                type="button"
                onClick={() => onResumeTask(task.id)}
                title={t.queue.resumeTitle}
                aria-label={t.queue.resumeTitle}
                className="p-2 rounded-[7px] bg-amber-500/15 hover:bg-emerald-500/20 border border-amber-500/30 hover:border-emerald-500/40 text-amber-300 hover:text-emerald-300 transition-colors flex-shrink-0"
              >
                <Play className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => onCancelTask(task.id)}
              title={t.queue.cancelTitle}
              className="p-2 rounded-[7px] bg-white/[0.05] hover:bg-rose-500/20 border border-white/[0.08] hover:border-rose-500/40 text-slate-300 hover:text-rose-300 transition-colors flex-shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </>
        )}

        {(task.status === 'error' || task.status === 'cancelled') && (
          <div className="flex flex-wrap items-center gap-2">
            {authTarget && onSignInAndRetry && (
              <button
                type="button"
                onClick={() => onSignInAndRetry(task, authTarget)}
                className="px-3 py-1.5 rounded-[7px] bg-rose-500 hover:bg-rose-600 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>{cs.signInToSiteBtn(authTarget.label)}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onRetryTask(task.id)}
              title={t.queue.retryTitle}
              className="px-3 py-1.5 rounded-[7px] bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-slate-200 text-xs font-medium flex items-center gap-1.5 transition-colors"
            >
              <RotateCw className="w-3.5 h-3.5 text-rose-400" />
              <span>{t.queue.retryTitle}</span>
            </button>
            <button
              type="button"
              onClick={() => onRemoveTask(task.id)}
              title={t.queue.removeTitle}
              className="p-2 rounded-[7px] bg-white/[0.05] hover:bg-rose-500/20 border border-white/[0.08] hover:border-rose-500/40 text-slate-300 hover:text-rose-300 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {task.status === 'completed' && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onPlayMedia(task, completedPlaylist)}
              className="px-3 py-1.5 rounded-[7px] bg-rose-500 hover:bg-rose-600 text-white text-xs font-medium flex items-center gap-1.5 transition-colors"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{t.common.play}</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenLocation(task.filePath)}
              title={t.common.openFolder}
              className="p-2 rounded-[7px] bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-slate-300 transition-colors"
            >
              <FolderOpen className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onRemoveTask(task.id)}
              title={t.queue.removeTitle}
              className="p-2 rounded-[7px] bg-white/[0.05] hover:bg-rose-500/20 border border-white/[0.08] hover:border-rose-500/40 text-slate-300 hover:text-rose-300 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
});
QueueTaskRow.displayName = 'QueueTaskRow';

export const QueueView: React.FC<QueueViewProps> = ({
  tasks,
  queueSpeed,
  queueEta,
  maxConcurrentDownloads = 5,
  onClearCompleted,
  onClearCancelled,
  onCancelTask,
  onPauseTask,
  onResumeTask,
  onCancelAllTasks,
  onPauseAllTasks,
  onResumeAllTasks,
  onRetryTask,
  onRemoveTask,
  onMoveTaskToTop,
  onMoveTaskUp,
  onMoveTaskDown,
  onOpenLocation,
  onPlayMedia,
  onGoToAnalyzer,
  onSignInAndRetry
}) => {
  const { t } = useLanguage();
  const [filter, setFilter] = useState<'all' | 'active' | 'pending' | 'completed' | 'error'>('all');

  const {
    activeTasks,
    completedTasks,
    countActive,
    countPending,
    countCompleted,
    countCancelled,
    countPaused,
    countPausable,
    countCancellable,
    countError,
    filteredTasks,
    pendingIds,
    firstPendingId,
    lastPendingId,
  } = useMemo(() => {
    const active: DownloadTask[] = [];
    const completed: DownloadTask[] = [];
    const filtered: DownloadTask[] = [];
    const pending: string[] = [];
    let cPending = 0;
    let cCancelled = 0;
    let cPaused = 0;
    let cPausable = 0;
    let cCancellable = 0;
    let cError = 0;

    for (const task of tasks) {
      const s = task.status;
      if (s === 'downloading') {
        active.push(task);
        cCancellable++;
        if (task.stage !== 'merging') cPausable++;
      } else if (s === 'pending') {
        cPending++;
        cPausable++;
        cCancellable++;
        pending.push(task.id);
      } else if (s === 'paused') {
        cPending++;
        cPaused++;
        cCancellable++;
      } else if (s === 'completed') {
        completed.push(task);
      } else if (s === 'cancelled') {
        cCancelled++;
        cError++;
      } else if (s === 'error') {
        cError++;
      }

      if (
        filter === 'all' ||
        (filter === 'active' && s === 'downloading') ||
        (filter === 'pending' && (s === 'pending' || s === 'paused')) ||
        (filter === 'completed' && s === 'completed') ||
        (filter === 'error' && (s === 'error' || s === 'cancelled'))
      ) {
        filtered.push(task);
      }
    }

    return {
      activeTasks: active,
      completedTasks: completed,
      countActive: active.length,
      countPending: cPending,
      countCompleted: completed.length,
      countCancelled: cCancelled,
      countPaused: cPaused,
      countPausable: cPausable,
      countCancellable: cCancellable,
      countError: cError,
      filteredTasks: filtered,
      pendingIds: pending,
      firstPendingId: pending[0],
      lastPendingId: pending[pending.length - 1],
    };
  }, [tasks, filter]);

  const fallbackMetrics =
    !queueSpeed || !queueEta ? computeQueueMetrics(activeTasks, countPending) : null;
  const currentSpeed =
    queueSpeed ||
    fallbackMetrics?.formattedSpeed ||
    activeTasks.find((task) => task.speed)?.speed ||
    (countActive > 0 ? t.common.downloading : '0.0 MB/s');
  const currentEta =
    queueEta ||
    fallbackMetrics?.formattedEta ||
    activeTasks.find((task) => task.eta)?.eta ||
    (countActive > 0 ? t.common.calculating : '--:--');

  const filters: { id: typeof filter; label: string; count: number }[] = [
    { id: 'all', label: t.queue.filterAll, count: tasks.length },
    { id: 'active', label: t.queue.filterActive, count: countActive },
    { id: 'pending', label: t.queue.filterPending, count: countPending },
    { id: 'completed', label: t.queue.filterCompleted, count: countCompleted },
    { id: 'error', label: t.queue.filterError, count: countError }
  ];

  return (
    <div className="max-w-5xl mx-auto py-4 px-2 space-y-5 pb-20">
      {/* Resumen superior */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="ws-panel p-4 flex items-center justify-between">
          <div>
            <span className="text-[11px] font-medium text-slate-400 block mb-1">{t.queue.speedLabel}</span>
            <div className="text-lg font-bold font-mono">{currentSpeed}</div>
          </div>
          <div className="w-9 h-9 rounded-xl bg-sky-500/10 border border-sky-500/20 flex items-center justify-center text-sky-400">
            <Zap className="w-4 h-4" />
          </div>
        </div>

        <div className="ws-panel p-4 flex items-center justify-between">
          <div>
            <span className="text-[11px] font-medium text-slate-400 block mb-1">{t.queue.remainingTimeLabel}</span>
            <div className="text-lg font-bold font-mono">{currentEta}</div>
          </div>
          <div className="w-9 h-9 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400">
            <Clock className="w-4 h-4" />
          </div>
        </div>

        <div className="ws-panel p-4 flex items-center justify-between">
          <div>
            <span className="text-[11px] font-medium text-slate-400 block mb-1">{t.queue.inProgressLabel}</span>
            <div className="text-lg font-bold font-mono">
              {countActive}{' '}
              <span className="text-xs text-slate-400 font-normal">
                / {maxConcurrentDownloads === 0 ? '∞' : maxConcurrentDownloads}
              </span>
            </div>
          </div>
          <div className="w-9 h-9 rounded-xl bg-rose-500/10 border border-rose-500/20 flex items-center justify-center text-rose-400">
            <Download className="w-4 h-4" />
          </div>
        </div>

        <div className="ws-panel p-4 flex items-center justify-between">
          <div>
            <span className="text-[11px] font-medium text-slate-400 block mb-1">{t.queue.completedLabel}</span>
            <div className="text-lg font-bold font-mono">{countCompleted}</div>
          </div>
          <div className="w-9 h-9 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400">
            <CheckCircle2 className="w-4 h-4" />
          </div>
        </div>
      </div>

      {/* Filtros y acciones */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedPills
          value={filter}
          onChange={setFilter}
          wrap
          buttonClassName="px-3 py-1.5"
          options={filters.map((f) => ({
            value: f.id,
            label: f.label,
            badge: <span className="text-[10px] opacity-75">({f.count})</span>
          }))}
        />

        <div className="flex flex-wrap items-center gap-2">
          {onPauseAllTasks && countPausable > 0 && (
            <button
              type="button"
              onClick={onPauseAllTasks}
              className="px-3 py-1.5 rounded-lg bg-white/[0.04] hover:bg-amber-500/15 border border-white/[0.08] hover:border-amber-500/35 text-xs font-medium text-slate-300 hover:text-amber-300 flex items-center gap-1.5 transition-colors"
            >
              <Pause className="w-3.5 h-3.5 text-amber-400" />
              <span>{t.queue.pauseAll}</span>
            </button>
          )}
          {onResumeAllTasks && countPaused > 0 && (
            <button
              type="button"
              onClick={onResumeAllTasks}
              className="px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-emerald-500/15 border border-amber-500/30 hover:border-emerald-500/35 text-xs font-medium text-amber-200 hover:text-emerald-300 flex items-center gap-1.5 transition-colors"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{t.queue.resumeAll}</span>
            </button>
          )}
          {onCancelAllTasks && countCancellable > 0 && (
            <button
              type="button"
              onClick={onCancelAllTasks}
              className="px-3 py-1.5 rounded-lg bg-white/[0.04] hover:bg-rose-500/15 border border-white/[0.08] hover:border-rose-500/35 text-xs font-medium text-slate-300 hover:text-rose-300 flex items-center gap-1.5 transition-colors"
            >
              <X className="w-3.5 h-3.5 text-rose-400" />
              <span>{t.queue.cancelAll}</span>
            </button>
          )}
          {countCompleted > 0 && (
            <button
              type="button"
              onClick={onClearCompleted}
              className="px-3 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-xs font-medium text-slate-300 flex items-center gap-1.5 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5 text-rose-400" />
              <span>{t.queue.clearCompleted}</span>
            </button>
          )}
          {onClearCancelled && countCancelled > 0 && (
            <button
              type="button"
              onClick={onClearCancelled}
              className="px-3 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-xs font-medium text-slate-300 flex items-center gap-1.5 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5 text-slate-400" />
              <span>{t.queue.clearCancelled}</span>
            </button>
          )}
        </div>
      </div>

      {/* Lista de descargas */}
      {filteredTasks.length === 0 ? (
        <div className="ws-panel p-12 text-center space-y-3">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-white/[0.04] border border-white/[0.08] flex items-center justify-center">
            <Download className="w-5 h-5 text-slate-400" />
          </div>
          <p className="text-sm font-medium text-slate-300">{t.queue.emptyMessage}</p>
          {onGoToAnalyzer && (
            <button
              type="button"
              onClick={onGoToAnalyzer}
              className="btn-action-primary px-4 py-2 text-xs gap-1.5 mx-auto"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{t.queue.newDownload}</span>
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredTasks.map((task, idx) => (
            <div key={task.id} data-walkthrough={idx === 0 ? 'queue-task' : undefined}>
              <QueueTaskRow
                task={task}
                isFirstPending={task.id === firstPendingId}
                isLastPending={task.id === lastPendingId}
                canReorderPending={pendingIds.length > 1}
                completedPlaylist={completedTasks}
                onMoveTaskToTop={onMoveTaskToTop}
                onMoveTaskUp={onMoveTaskUp}
                onMoveTaskDown={onMoveTaskDown}
                onPauseTask={onPauseTask}
                onResumeTask={onResumeTask}
                onCancelTask={onCancelTask}
                onRetryTask={onRetryTask}
                onRemoveTask={onRemoveTask}
                onOpenLocation={onOpenLocation}
                onPlayMedia={onPlayMedia}
                onSignInAndRetry={onSignInAndRetry}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
