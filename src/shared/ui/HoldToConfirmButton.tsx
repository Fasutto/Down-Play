import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

interface HoldToConfirmButtonProps {
  onConfirm: () => void;
  durationMs?: number;
  disabled?: boolean;
  className?: string;
  title?: string;
  holdHint?: string;
  ariaLabel?: string;
  showCountdownInline?: boolean;
  children: React.ReactNode;
}

export const HoldToConfirmButton: React.FC<HoldToConfirmButtonProps> = ({
  onConfirm,
  durationMs = 3000,
  disabled = false,
  className = '',
  title,
  holdHint = 'Hold 3s',
  ariaLabel,
  showCountdownInline = false,
  children
}) => {
  const [isHolding, setIsHolding] = useState(false);
  const [fillActive, setFillActive] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(() => Math.ceil(durationMs / 1000));
  const [hintPos, setHintPos] = useState<{ left: number; top: number } | null>(null);

  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const startTimeRef = useRef<number>(0);
  const rafRef = useRef<number>(0);
  const completeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tickTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const hintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdingRef = useRef(false);

  const clearHoldTimers = useCallback(() => {
    if (rafRef.current) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    if (completeTimerRef.current) {
      clearTimeout(completeTimerRef.current);
      completeTimerRef.current = null;
    }
    if (tickTimerRef.current) {
      clearInterval(tickTimerRef.current);
      tickTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearHoldTimers();
      if (hintTimerRef.current) clearTimeout(hintTimerRef.current);
    };
  }, [clearHoldTimers]);

  const cancelHold = useCallback(
    (triggerHintIfShort = true) => {
      if (!holdingRef.current) return;
      holdingRef.current = false;
      clearHoldTimers();
      const elapsed = performance.now() - startTimeRef.current;
      setIsHolding(false);
      setFillActive(false);
      setSecondsLeft(Math.ceil(durationMs / 1000));

      if (triggerHintIfShort && elapsed < 250) {
        const rect = buttonRef.current?.getBoundingClientRect();
        if (rect) {
          const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
          const clampedLeft = Math.max(32, Math.min(vw - 32, rect.left + rect.width / 2));
          setHintPos({ left: clampedLeft, top: Math.max(8, rect.top - 4) });
          if (hintTimerRef.current) clearTimeout(hintTimerRef.current);
          hintTimerRef.current = setTimeout(() => {
            setHintPos(null);
            hintTimerRef.current = null;
          }, 1300);
        }
      }
    },
    [clearHoldTimers, durationMs]
  );

  const startHold = useCallback(() => {
    if (disabled || holdingRef.current) return;
    holdingRef.current = true;
    startTimeRef.current = performance.now();
    setHintPos(null);
    setIsHolding(true);
    setFillActive(false);
    setSecondsLeft(Math.ceil(durationMs / 1000));

    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = window.requestAnimationFrame(() => {
        if (holdingRef.current) {
          setFillActive(true);
        }
      });
    });

    tickTimerRef.current = setInterval(() => {
      if (!holdingRef.current) return;
      const elapsed = performance.now() - startTimeRef.current;
      const remaining = Math.max(1, Math.ceil((durationMs - elapsed) / 1000));
      setSecondsLeft(remaining);
    }, 100);

    completeTimerRef.current = setTimeout(() => {
      if (!holdingRef.current) return;
      holdingRef.current = false;
      clearHoldTimers();
      setIsHolding(false);
      setFillActive(false);
      setSecondsLeft(Math.ceil(durationMs / 1000));
      onConfirm();
    }, durationMs);
  }, [clearHoldTimers, disabled, durationMs, onConfirm]);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        data-hold-confirm="true"
        disabled={disabled}
        title={title || holdHint}
        aria-label={ariaLabel || title || holdHint}
        onClick={(e) => {
          e.stopPropagation();
        }}
        onPointerDown={(e) => {
          if (e.button !== 0 || disabled) return;
          e.stopPropagation();
          startHold();
        }}
        onPointerUp={(e) => {
          e.stopPropagation();
          cancelHold(true);
        }}
        onPointerCancel={() => cancelHold(false)}
        onPointerLeave={() => cancelHold(false)}
        onBlur={() => cancelHold(false)}
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) {
            e.preventDefault();
            e.stopPropagation();
            startHold();
          }
        }}
        onKeyUp={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            e.stopPropagation();
            cancelHold(true);
          }
        }}
        style={{
          transform: isHolding ? 'scale(0.97)' : 'scale(1)',
          transition: 'transform 140ms var(--ease-out)'
        }}
        className={`relative inline-flex items-center justify-center overflow-hidden select-none touch-none ${className}`}
      >
        {/* Clipped fill overlay */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-[inherit] overflow-hidden"
        >
          <span
            className="block w-full h-full bg-rose-500/85"
            style={{
              clipPath: fillActive ? 'inset(0 0% 0 0)' : 'inset(0 100% 0 0)',
              transition: fillActive
                ? `clip-path ${durationMs}ms linear`
                : 'clip-path 200ms var(--ease-out)'
            }}
          />
        </span>

        {/* Content */}
        <span className="relative z-10 inline-flex items-center justify-center gap-1.5">
          {isHolding && !showCountdownInline ? (
            <span className="h-3.5 min-w-[14px] inline-flex items-center justify-center text-[10px] font-bold tabular-nums text-white leading-none">
              {secondsLeft}s
            </span>
          ) : (
            <>
              {children}
              {isHolding && showCountdownInline && (
                <span className="text-[11px] font-bold tabular-nums text-white leading-none">
                  {secondsLeft}s
                </span>
              )}
            </>
          )}
        </span>
      </button>

      {hintPos &&
        !isHolding &&
        typeof document !== 'undefined' &&
        createPortal(
          <span
            role="status"
            style={{ left: `${hintPos.left}px`, top: `${hintPos.top}px` }}
            className="pointer-events-none fixed -translate-x-1/2 -translate-y-full z-[9999]"
          >
            <span className="inline-block px-2.5 py-1 rounded-[7px] bg-[var(--bg-card)] border border-rose-500/40 text-[10px] font-semibold text-[var(--text-primary)] whitespace-nowrap shadow-xl animate-dropdown-in">
              {holdHint}
            </span>
          </span>,
          document.body
        )}
    </>
  );
};
