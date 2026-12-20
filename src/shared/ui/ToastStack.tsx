import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, X } from 'lucide-react';

export interface ToastItem {
  id: string;
  message: string;
  type: 'error' | 'success';
  createdAt: number;
  durationMs: number;
}

interface ToastStackProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
  onClearAll?: () => void;
  onPauseChange?: (paused: boolean) => void;
}

const GAP_PX = 8;
const PEEK_STEP_PX = 9;
const MAX_VISIBLE = 5;

export const ToastStack: React.FC<ToastStackProps> = ({
  toasts,
  onDismiss,
  onClearAll,
  onPauseChange
}) => {
  const visibleToasts = toasts.slice(0, MAX_VISIBLE);
  const [isHovered, setIsHovered] = useState(false);
  const [isPinned, setIsPinned] = useState(false);
  const [heights, setHeights] = useState<Record<string, number>>({});
  const itemRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const isExpanded = visibleToasts.length > 1 && isPinned;
  const topToastId = visibleToasts[0]?.id;

  useEffect(() => {
    setIsPinned(false);
  }, [topToastId]);

  useEffect(() => {
    if (visibleToasts.length <= 1 && isPinned) {
      setIsPinned(false);
    }
  }, [visibleToasts.length, isPinned]);

  useEffect(() => {
    onPauseChange?.(isHovered || isPinned);
  }, [isHovered, isPinned, onPauseChange]);

  useLayoutEffect(() => {
    const measure = () => {
      const next: Record<string, number> = {};
      let changed = false;
      visibleToasts.forEach((item) => {
        const el = itemRefs.current.get(item.id);
        if (el) {
          const h = el.getBoundingClientRect().height;
          next[item.id] = h;
          if (heights[item.id] !== h) changed = true;
        }
      });
      if (changed || Object.keys(next).length !== Object.keys(heights).length) {
        setHeights(next);
      }
    };

    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    visibleToasts.forEach((item) => {
      const el = itemRefs.current.get(item.id);
      if (el) ro.observe(el);
    });
    return () => ro.disconnect();
  }, [visibleToasts.map((t) => `${t.id}:${t.message}`).join('|')]);

  if (visibleToasts.length === 0) return null;

  const frontHeight = heights[visibleToasts[0].id] ?? 48;
  const expandedOffsets: number[] = [];
  let runningY = 0;
  for (let i = 0; i < visibleToasts.length; i++) {
    expandedOffsets.push(runningY);
    const h = heights[visibleToasts[i].id] ?? 48;
    runningY += h + GAP_PX;
  }
  const totalExpandedHeight = Math.max(frontHeight, runningY - GAP_PX);
  const compressedHeight = frontHeight + Math.min(visibleToasts.length - 1, 3) * PEEK_STEP_PX;

  return (
    <div
      className="fixed top-14 right-5 z-30 w-[min(24rem,calc(100vw-2.5rem))] select-none"
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      <div
        className="relative w-full"
        style={{
          height: `${isExpanded ? totalExpandedHeight : compressedHeight}px`,
          transition: 'height 360ms var(--ease-out)'
        }}
      >
        {visibleToasts.map((item, idx) => {
          const collapsedY = idx * PEEK_STEP_PX;
          const collapsedScale = Math.max(0.84, 1 - idx * 0.045);
          const collapsedOpacity = idx === 0 ? 1 : Math.max(0.32, 1 - idx * 0.22);
          const y = isExpanded ? expandedOffsets[idx] : collapsedY;
          const scale = isExpanded ? 1 : collapsedScale;
          const opacity = isExpanded ? 1 : collapsedOpacity;
          const isFront = idx === 0;

          return (
            <div
              key={item.id}
              ref={(el) => {
                if (el) itemRefs.current.set(item.id, el);
                else itemRefs.current.delete(item.id);
              }}
              onClick={() => {
                if (visibleToasts.length > 1 && !isExpanded) {
                  setIsPinned(true);
                }
              }}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                zIndex: MAX_VISIBLE - idx + 10,
                transform: `translate3d(0, ${y}px, 0) scale(${scale})`,
                transformOrigin: 'top center',
                opacity,
                pointerEvents: isExpanded || isFront ? 'auto' : 'none',
                transition:
                  'transform 360ms var(--ease-out), opacity 280ms var(--ease-out)'
              }}
              className={`dark-surface flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl shadow-2xl border backdrop-blur-xl ${
                visibleToasts.length > 1 && !isExpanded ? 'cursor-pointer' : ''
              } ${
                item.type === 'success'
                  ? 'bg-emerald-950/95 border-emerald-500/40 text-emerald-200'
                  : 'bg-rose-950/95 border-rose-500/40 text-rose-200'
              }`}
            >
              {item.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              )}
              <span className="text-xs font-semibold break-words leading-relaxed min-w-0 flex-1">
                {item.message}
              </span>

              <div className="flex items-center gap-1 shrink-0 ml-1">
                {isFront && visibleToasts.length > 1 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setIsPinned((prev) => !prev);
                    }}
                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-[7px] bg-white/10 hover:bg-white/20 text-[10px] font-mono text-white/85 transition-colors"
                    title={isExpanded ? 'Collapse' : 'Expand'}
                  >
                    <span>{toasts.length}</span>
                    {isExpanded ? (
                      <ChevronUp className="w-3 h-3" />
                    ) : (
                      <ChevronDown className="w-3 h-3" />
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDismiss(item.id);
                  }}
                  className="p-0.5 rounded-[7px] text-white/60 hover:text-white hover:bg-white/10 transition-colors"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {isExpanded && visibleToasts.length > 1 && onClearAll && (
        <div className="mt-1.5 flex justify-end">
          <button
            type="button"
            onClick={onClearAll}
            className="dark-surface px-2.5 py-1 rounded-[7px] bg-slate-900/90 hover:bg-slate-800 border border-white/15 text-[10px] font-semibold text-white/80 hover:text-white shadow-lg transition-colors"
          >
            Clear all ({toasts.length})
          </button>
        </div>
      )}
    </div>
  );
};
