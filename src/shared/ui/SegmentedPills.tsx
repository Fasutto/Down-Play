import React, { useLayoutEffect, useRef, useState } from 'react';

export interface SegmentedPillOption<T extends string> {
  value: T;
  label: React.ReactNode;
  icon?: React.ReactNode;
  badge?: React.ReactNode;
  disabled?: boolean;
  title?: string;
}

interface SegmentedPillsProps<T extends string> {
  value: T;
  options: readonly SegmentedPillOption<T>[];
  onChange: (value: T) => void;
  className?: string;
  buttonClassName?: string;
  activeTextClassName?: string;
  inactiveTextClassName?: string;
  pillClassName?: string;
  wrap?: boolean;
  ariaLabel?: string;
}

interface PillRect {
  left: number;
  right: number;
  top: number;
  height: number;
}

export function SegmentedPills<T extends string>({
  value,
  options,
  onChange,
  className = '',
  buttonClassName = 'px-2.5 py-1.5',
  activeTextClassName = 'text-white',
  inactiveTextClassName = 'text-slate-400 hover:text-white',
  pillClassName = 'bg-rose-500',
  wrap = false,
  ariaLabel,
}: SegmentedPillsProps<T>) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const btnRefs = useRef<Map<T, HTMLButtonElement>>(new Map());
  const prevRectRef = useRef<PillRect | null>(null);
  const valueRef = useRef<T>(value);
  valueRef.current = value;
  const lastTrackWidthRef = useRef<number>(0);

  const [pillRect, setPillRect] = useState<PillRect | null>(null);
  const [transitionStyle, setTransitionStyle] = useState<string>('none');

  const measure = (animate: boolean) => {
    const track = trackRef.current;
    const btn = btnRefs.current.get(valueRef.current);
    if (!track || !btn) return;

    const trackWidth = track.clientWidth;
    lastTrackWidthRef.current = trackWidth;
    const left = btn.offsetLeft;
    const right = Math.max(0, trackWidth - (btn.offsetLeft + btn.offsetWidth));
    const top = btn.offsetTop;
    const height = btn.offsetHeight;
    const next: PillRect = { left, right, top, height };

    const prev = prevRectRef.current;
    if (!animate || !prev) {
      setTransitionStyle('none');
    } else if (Math.abs(prev.top - next.top) > 4) {
      // Wrapped onto a different row: move cleanly together without diagonal stretch
      setTransitionStyle(
        'left 200ms var(--ease-out), right 200ms var(--ease-out), top 200ms var(--ease-out), height 200ms var(--ease-out)'
      );
    } else if (next.left > prev.left) {
      // Moving right: right (front) edge leads, left (back) edge trails
      setTransitionStyle(
        'right 180ms cubic-bezier(0.22, 1, 0.36, 1), left 280ms cubic-bezier(0.38, 0, 0.2, 1) 35ms, top 180ms var(--ease-out), height 180ms var(--ease-out)'
      );
    } else if (next.left < prev.left) {
      // Moving left: left (front) edge leads, right (back) edge trails
      setTransitionStyle(
        'left 180ms cubic-bezier(0.22, 1, 0.36, 1), right 280ms cubic-bezier(0.38, 0, 0.2, 1) 35ms, top 180ms var(--ease-out), height 180ms var(--ease-out)'
      );
    } else {
      setTransitionStyle('none');
    }

    prevRectRef.current = next;
    setPillRect(next);
  };

  useLayoutEffect(() => {
    measure(prevRectRef.current !== null);
  }, [value, options.length]);

  useLayoutEffect(() => {
    const track = trackRef.current;
    if (!track || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (Math.abs(track.clientWidth - lastTrackWidthRef.current) > 0.5) {
        measure(false);
      }
    });
    ro.observe(track);
    return () => ro.disconnect();
  }, []);

  return (
    <div
      ref={trackRef}
      role="tablist"
      aria-label={ariaLabel}
      className={`relative flex ${
        wrap ? 'flex-wrap' : ''
      } items-center gap-1 bg-white/[0.04] border border-white/[0.08] rounded-xl p-1 ${className}`.trim()}
    >
      {pillRect && (
        <span
          aria-hidden="true"
          className={`segmented-glide-pill absolute rounded-[7px] pointer-events-none ${pillClassName}`.trim()}
          style={{
            left: `${pillRect.left}px`,
            right: `${pillRect.right}px`,
            top: `${pillRect.top}px`,
            height: `${pillRect.height}px`,
            willChange: 'left, right',
            transition: transitionStyle,
          }}
        />
      )}

      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            ref={(el) => {
              if (el) btnRefs.current.set(opt.value, el);
              else btnRefs.current.delete(opt.value);
            }}
            type="button"
            role="tab"
            aria-selected={active}
            disabled={opt.disabled}
            title={opt.title}
            onClick={() => !opt.disabled && onChange(opt.value)}
            className={`relative z-10 rounded-[7px] text-xs font-medium flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors duration-150 disabled:opacity-40 disabled:pointer-events-none ${buttonClassName} ${
              active ? `dark-surface ${activeTextClassName}` : inactiveTextClassName
            }`.trim()}
          >
            {opt.icon}
            <span>{opt.label}</span>
            {opt.badge}
          </button>
        );
      })}
    </div>
  );
}
