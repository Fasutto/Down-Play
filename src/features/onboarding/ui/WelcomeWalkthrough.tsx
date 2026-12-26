import React, { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Compass,
  Download,
  Film,
  Languages,
  ListChecks,
  Loader2,
  Palette,
  RefreshCw,
  Scissors,
  Sliders,
  Sparkles,
  X,
} from 'lucide-react';
import type { ActiveTab, Language } from '../../../shared/types';
import { LANGUAGE_OPTIONS } from '../../../shared/i18n/translations';
import { WALKTHROUGH_I18N } from '../../../shared/i18n/walkthroughI18n';

export const WALKTHROUGH_SAMPLE_URL = 'https://youtu.be/eHHQaoEW30Q?si=Ih5-XCr6b32BiC4m';

export type WalkthroughStepId =
  | 'language'
  | 'analyzer-load'
  | 'analyzer-format'
  | 'analyzer-quality'
  | 'analyzer-options'
  | 'analyzer-download'
  | 'queue-wait'
  | 'library-bar'
  | 'library-item'
  | 'settings-theme'
  | 'settings-replay';

export const WALKTHROUGH_STEPS: readonly WalkthroughStepId[] = [
  'language',
  'analyzer-load',
  'analyzer-format',
  'analyzer-quality',
  'analyzer-options',
  'analyzer-download',
  'queue-wait',
  'library-bar',
  'library-item',
  'settings-theme',
  'settings-replay',
];

export function getWalkthroughStepTab(stepId: WalkthroughStepId): ActiveTab | null {
  switch (stepId) {
    case 'analyzer-load':
    case 'analyzer-format':
    case 'analyzer-quality':
    case 'analyzer-options':
    case 'analyzer-download':
      return 'analyzer';
    case 'queue-wait':
      return 'queue';
    case 'library-bar':
    case 'library-item':
      return 'library';
    case 'settings-theme':
    case 'settings-replay':
      return 'settings';
    default:
      return null;
  }
}

interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

interface WelcomeWalkthroughProps {
  open: boolean;
  stepIndex: number;
  language: Language;
  onChangeLanguage: (lang: Language) => void;
  analyzerLoading: boolean;
  analyzerLoadError: boolean;
  queueDownloadStatus: 'idle' | 'downloading' | 'completed' | 'error';
  queueDownloadProgress: number;
  onStepChange: (nextIndex: number) => void;
  onDismiss: () => void;
  onFinish: () => void;
  onRetryLoadSample: () => void;
}

const TARGET_SELECTORS: Partial<Record<WalkthroughStepId, string>> = {
  'analyzer-format': '[data-walkthrough="analyzer-format"]',
  'analyzer-quality': '[data-walkthrough="analyzer-quality"]',
  'analyzer-options': '[data-walkthrough="analyzer-options"]',
  'analyzer-download': '[data-walkthrough="analyzer-download"]',
  'queue-wait': '[data-walkthrough="queue-task"]',
  'library-bar': '[data-walkthrough="library-bar"]',
  'library-item': '[data-walkthrough="library-item"]',
  'settings-theme': '[data-walkthrough="settings-appearance"]',
  'settings-replay': '[data-walkthrough="settings-walkthrough"]',
};

const AUTO_SCROLL_SHOWCASE_STEPS = new Set<WalkthroughStepId>([
  'analyzer-format',
  'analyzer-quality',
  'analyzer-options',
]);

const AUTO_ADVANCE_MS = 3200;

export const WelcomeWalkthrough: React.FC<WelcomeWalkthroughProps> = ({
  open,
  stepIndex,
  language,
  onChangeLanguage,
  analyzerLoading,
  analyzerLoadError,
  queueDownloadStatus,
  queueDownloadProgress,
  onStepChange,
  onDismiss,
  onFinish,
  onRetryLoadSample,
}) => {
  const copy = WALKTHROUGH_I18N[language] || WALKTHROUGH_I18N.en;
  const clampedIndex = Math.max(0, Math.min(WALKTHROUGH_STEPS.length - 1, stepIndex));
  const stepId = WALKTHROUGH_STEPS[clampedIndex];
  const selector = TARGET_SELECTORS[stepId];

  const [rect, setRect] = useState<SpotlightRect | null>(null);

  useEffect(() => {
    if (!open || !selector) {
      setRect(null);
      return;
    }

    let rafId = 0;
    let scrolledOnce = false;
    let cancelled = false;

    const measure = () => {
      if (cancelled) return;
      const el = document.querySelector(selector) as HTMLElement | null;
      if (el) {
        if (!scrolledOnce) {
          scrolledOnce = true;
          try {
            el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
          } catch {
            el.scrollIntoView();
          }
        }
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          const pad = stepId === 'analyzer-download' ? 6 : 8;
          const nextRect: SpotlightRect = {
            top: Math.max(4, r.top - pad),
            left: Math.max(4, r.left - pad),
            width: Math.min(window.innerWidth - 8, r.width + pad * 2),
            height: Math.min(window.innerHeight - 8, r.height + pad * 2),
          };
          setRect((prev) => {
            if (
              prev &&
              Math.abs(prev.top - nextRect.top) < 0.75 &&
              Math.abs(prev.left - nextRect.left) < 0.75 &&
              Math.abs(prev.width - nextRect.width) < 0.75 &&
              Math.abs(prev.height - nextRect.height) < 0.75
            ) {
              return prev;
            }
            return nextRect;
          });
        }
      } else {
        setRect(null);
      }
      rafId = window.requestAnimationFrame(measure);
    };

    rafId = window.requestAnimationFrame(measure);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
    };
  }, [open, selector, stepId]);

  useEffect(() => {
    if (!open || !AUTO_SCROLL_SHOWCASE_STEPS.has(stepId)) return;
    const timer = window.setTimeout(() => {
      onStepChange(clampedIndex + 1);
    }, AUTO_ADVANCE_MS);
    return () => window.clearTimeout(timer);
  }, [open, stepId, clampedIndex, onStepChange]);

  if (!open) return null;

  const totalSteps = WALKTHROUGH_STEPS.length;
  const isLast = clampedIndex === totalSteps - 1;

  if (stepId === 'language' || stepId === 'analyzer-load') {
    const title = stepId === 'language' ? copy.langTitle : copy.loadTitle;
    const body =
      stepId === 'language'
        ? copy.langBody
        : analyzerLoadError
          ? copy.loadErrorBody
          : copy.loadBody;

    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="fixed inset-0 z-[90] flex items-center justify-center p-5 bg-black/75 backdrop-blur-sm"
      >
        <div className="w-full max-w-md rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] p-5 shadow-2xl space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center flex-shrink-0 text-rose-400">
                {stepId === 'language' ? (
                  <Languages className="w-4 h-4" />
                ) : (
                  <Loader2 className={`w-4 h-4 ${analyzerLoading ? 'animate-spin' : ''}`} />
                )}
              </div>
              <div className="min-w-0">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-rose-400">
                  {copy.stepOf(clampedIndex + 1, totalSteps)}
                </div>
                <h2 className="text-base font-bold text-[var(--text-primary)] leading-tight">
                  {title}
                </h2>
              </div>
            </div>
            <button
              type="button"
              onClick={onDismiss}
              aria-label={copy.skip}
              className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-white/10"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <p className="text-xs leading-relaxed text-[var(--text-secondary)]">{body}</p>

          {stepId === 'language' && (
            <div className="grid grid-cols-3 gap-1.5">
              {LANGUAGE_OPTIONS.map((opt) => {
                const active = opt.id === language;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChangeLanguage(opt.id)}
                    className={`px-2.5 py-2 rounded-xl border text-xs font-medium flex items-center justify-center gap-1 transition-all active:scale-95 ${
                      active
                        ? 'bg-rose-500/20 border-rose-500/70 text-[var(--text-primary)] ring-1 ring-rose-500/40'
                        : 'bg-white/[0.04] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-white/[0.08]'
                    }`}
                  >
                    {active && <Check className="w-3 h-3 text-rose-400 flex-shrink-0" />}
                    <span className="truncate">{opt.label}</span>
                  </button>
                );
              })}
            </div>
          )}

          {stepId === 'analyzer-load' && (
            <div className="flex items-center justify-center py-2">
              {analyzerLoadError ? (
                <button
                  type="button"
                  onClick={onRetryLoadSample}
                  className="btn-action-primary px-4 py-2 text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>{copy.retry}</span>
                </button>
              ) : (
                <div className="flex items-center gap-2 text-xs text-rose-400 font-medium">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>{copy.loadTitle}</span>
                </div>
              )}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={onDismiss}
              className="px-3 py-1.5 rounded-xl bg-white/[0.06] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
            >
              {copy.skip}
            </button>
            {stepId === 'language' && (
              <button
                type="button"
                onClick={() => onStepChange(clampedIndex + 1)}
                className="px-3.5 py-1.5 rounded-xl bg-rose-500 hover:bg-rose-600 text-white text-xs font-semibold inline-flex items-center gap-1 transition-colors"
              >
                <span>{copy.next}</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const allowHoleClicks =
    stepId === 'analyzer-download' ||
    (stepId === 'queue-wait' && queueDownloadStatus === 'error');
  const queueLocked = stepId === 'queue-wait' && queueDownloadStatus !== 'completed';
  const hideNextButton = stepId === 'analyzer-download';

  const stepMeta: Record<
    Exclude<WalkthroughStepId, 'language' | 'analyzer-load'>,
    { icon: React.ReactNode; title: string; body: string }
  > = {
    'analyzer-format': {
      icon: <Film className="w-4 h-4" />,
      title: copy.formatTitle,
      body: copy.formatBody,
    },
    'analyzer-quality': {
      icon: <Sliders className="w-4 h-4" />,
      title: copy.qualityTitle,
      body: copy.qualityBody,
    },
    'analyzer-options': {
      icon: <Scissors className="w-4 h-4" />,
      title: copy.optionsTitle,
      body: copy.optionsBody,
    },
    'analyzer-download': {
      icon: <Download className="w-4 h-4" />,
      title: copy.downloadTitle,
      body: copy.downloadBody,
    },
    'queue-wait': {
      icon:
        queueDownloadStatus === 'completed' ? (
          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
        ) : (
          <ListChecks className="w-4 h-4" />
        ),
      title: copy.queueTitle,
      body:
        queueDownloadStatus === 'completed'
          ? copy.queueDoneBody
          : queueDownloadStatus === 'error'
            ? copy.queueErrorBody
            : copy.queueWaitingBody(queueDownloadProgress),
    },
    'library-bar': {
      icon: <Sparkles className="w-4 h-4" />,
      title: copy.libraryBarTitle,
      body: copy.libraryBarBody,
    },
    'library-item': {
      icon: <Film className="w-4 h-4" />,
      title: copy.libraryItemTitle,
      body: copy.libraryItemBody,
    },
    'settings-theme': {
      icon: <Palette className="w-4 h-4" />,
      title: copy.settingsThemeTitle,
      body: copy.settingsThemeBody,
    },
    'settings-replay': {
      icon: <Compass className="w-4 h-4" />,
      title: copy.settingsReplayTitle,
      body: copy.settingsReplayBody,
    },
  };

  const current = stepMeta[stepId];
  const targetCenterY = rect ? rect.top + rect.height / 2 : window.innerHeight * 0.6;
  const placeTooltipTop = targetCenterY > window.innerHeight * 0.5;
  const tooltipStyle: React.CSSProperties = rect
    ? placeTooltipTop
      ? {
          bottom: `${Math.min(
            window.innerHeight - 160,
            Math.max(16, window.innerHeight - rect.top + 14)
          )}px`,
        }
      : {
          top: `${Math.min(window.innerHeight - 210, Math.max(16, rect.top + rect.height + 14))}px`,
        }
    : { bottom: '20px' };

  const blockEvent = (e: React.SyntheticEvent) => {
    e.stopPropagation();
    e.preventDefault();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={current.title}
      className="fixed inset-0 z-[90] pointer-events-none"
    >
      {rect && allowHoleClicks ? (
        <>
          <div
            className="fixed left-0 right-0 top-0 bg-black/75 pointer-events-auto"
            style={{ height: `${rect.top}px` }}
            onClick={blockEvent}
            onPointerDown={blockEvent}
          />
          <div
            className="fixed left-0 right-0 bottom-0 bg-black/75 pointer-events-auto"
            style={{ top: `${rect.top + rect.height}px` }}
            onClick={blockEvent}
            onPointerDown={blockEvent}
          />
          <div
            className="fixed left-0 bg-black/75 pointer-events-auto"
            style={{ top: `${rect.top}px`, height: `${rect.height}px`, width: `${rect.left}px` }}
            onClick={blockEvent}
            onPointerDown={blockEvent}
          />
          <div
            className="fixed right-0 bg-black/75 pointer-events-auto"
            style={{
              top: `${rect.top}px`,
              height: `${rect.height}px`,
              left: `${rect.left + rect.width}px`,
            }}
            onClick={blockEvent}
            onPointerDown={blockEvent}
          />
        </>
      ) : (
        <div
          className="fixed inset-0 pointer-events-auto"
          style={{ backgroundColor: rect ? 'transparent' : 'rgba(0, 0, 0, 0.72)' }}
          onClick={blockEvent}
          onPointerDown={blockEvent}
        />
      )}

      {rect && (
        <div
          aria-hidden="true"
          className={`fixed rounded-2xl pointer-events-none transition-[top,left,width,height] duration-200 ease-out ${
            stepId === 'analyzer-download'
              ? 'ring-[3px] ring-rose-400 animate-pulse'
              : 'ring-2 ring-rose-400/90'
          }`}
          style={{
            top: `${rect.top}px`,
            left: `${rect.left}px`,
            width: `${rect.width}px`,
            height: `${rect.height}px`,
            boxShadow: allowHoleClicks
              ? '0 0 0 3px rgba(244, 63, 94, 0.55), 0 0 28px rgba(244, 63, 94, 0.75)'
              : '0 0 0 9999px rgba(0, 0, 0, 0.74), 0 0 24px rgba(244, 63, 94, 0.45)',
          }}
        />
      )}

      <div
        style={tooltipStyle}
        className="fixed inset-x-4 max-w-md mx-auto pointer-events-auto rounded-2xl bg-[var(--bg-card)]/98 backdrop-blur-md border border-rose-500/40 p-4 shadow-[0_14px_44px_rgba(0,0,0,0.65)] space-y-3"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center flex-shrink-0 text-rose-400">
              {current.icon}
            </div>
            <div className="min-w-0">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-rose-400">
                {copy.stepOf(clampedIndex + 1, totalSteps)}
              </div>
              <h2 className="text-sm font-bold text-[var(--text-primary)] leading-tight truncate">
                {current.title}
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onDismiss}
            aria-label={copy.skip}
            className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs leading-relaxed text-[var(--text-secondary)]">{current.body}</p>

        {stepId === 'queue-wait' && queueDownloadStatus === 'downloading' && (
          <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
            <div
              className="h-full bg-rose-500 transition-[width] duration-300"
              style={{ width: `${Math.max(4, Math.min(100, queueDownloadProgress))}%` }}
            />
          </div>
        )}

        <div className="flex items-center justify-between gap-2 pt-1 border-t border-[var(--border-subtle)]">
          <button
            type="button"
            onClick={onDismiss}
            className="text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] px-1.5 py-1"
          >
            {copy.skip}
          </button>

          {hideNextButton ? (
            <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-300 text-xs font-semibold">
              <Download className="w-3.5 h-3.5 animate-bounce" />
              <span>{copy.downloadTapHint}</span>
            </div>
          ) : (
            <div className="flex items-center gap-1.5">
              {clampedIndex > 0 && stepId !== 'queue-wait' && (
                <button
                  type="button"
                  onClick={() =>
                    onStepChange(stepId === 'analyzer-format' ? 0 : clampedIndex - 1)
                  }
                  className="px-2.5 py-1.5 rounded-xl bg-white/[0.06] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-secondary)] inline-flex items-center gap-0.5 hover:text-[var(--text-primary)]"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>{copy.back}</span>
                </button>
              )}
              {isLast ? (
                <button
                  type="button"
                  onClick={onFinish}
                  className="px-3.5 py-1.5 rounded-xl bg-rose-500 hover:bg-rose-600 text-white text-xs font-semibold transition-colors"
                >
                  {copy.finish}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={queueLocked}
                  onClick={() => onStepChange(clampedIndex + 1)}
                  className="px-3.5 py-1.5 rounded-xl bg-rose-500 hover:bg-rose-600 text-white text-xs font-semibold inline-flex items-center gap-1 transition-colors disabled:opacity-45 disabled:pointer-events-none"
                >
                  {queueLocked && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{queueLocked ? copy.queueWaitingBtn : copy.next}</span>
                  {!queueLocked && <ChevronRight className="w-3.5 h-3.5" />}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
