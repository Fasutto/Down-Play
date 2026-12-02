import React, { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';

interface TitleTooltipProps {
  text?: string;
  as?: 'span' | 'div' | 'h3' | 'p';
  className?: string;
  style?: React.CSSProperties;
  children?: React.ReactNode;
}

interface Coords {
  top: number;
  left: number;
  placeBelow: boolean;
  maxWidth: number;
}

const HOVER_DELAY_MS = 200;

export const TitleTooltip: React.FC<TitleTooltipProps> = ({
  text,
  as: Tag = 'span',
  className,
  style,
  children
}) => {
  const [coords, setCoords] = useState<Coords | null>(null);
  const elRef = useRef<HTMLElement | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const hide = useCallback(() => {
    clearTimer();
    setCoords(null);
  }, [clearTimer]);

  const show = useCallback(() => {
    if (!text || !text.trim()) return;
    clearTimer();
    timerRef.current = setTimeout(() => {
      const el = elRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const viewportW = window.innerWidth;
      const maxWidth = Math.min(380, Math.max(200, viewportW - 24));
      const clampedLeft = Math.min(
        Math.max(12, rect.left),
        Math.max(12, viewportW - maxWidth - 12)
      );
      const placeBelow = rect.top < 64;
      setCoords({
        top: placeBelow ? rect.bottom + 6 : rect.top - 6,
        left: clampedLeft,
        placeBelow,
        maxWidth
      });
    }, HOVER_DELAY_MS);
  }, [text, clearTimer]);

  useEffect(() => {
    if (!coords) return;
    const handleDismiss = () => setCoords(null);
    window.addEventListener('scroll', handleDismiss, true);
    window.addEventListener('resize', handleDismiss);
    window.addEventListener('pointerdown', handleDismiss, true);
    return () => {
      window.removeEventListener('scroll', handleDismiss, true);
      window.removeEventListener('resize', handleDismiss);
      window.removeEventListener('pointerdown', handleDismiss, true);
    };
  }, [coords]);

  useEffect(() => clearTimer, [clearTimer]);

  const portalTarget =
    typeof document !== 'undefined'
      ? ((document.fullscreenElement as HTMLElement | null) || document.body)
      : null;

  return (
    <>
      <Tag
        ref={elRef as React.RefObject<any>}
        onMouseEnter={show}
        onMouseLeave={hide}
        className={className}
        style={style}
      >
        {children ?? text}
      </Tag>
      {coords &&
        text &&
        portalTarget &&
        createPortal(
          <div
            role="tooltip"
            style={{
              position: 'fixed',
              top: coords.top,
              left: coords.left,
              maxWidth: coords.maxWidth,
              transform: coords.placeBelow ? 'none' : 'translateY(-100%)'
            }}
            className="z-[100] pointer-events-none px-2.5 py-1.5 rounded-lg bg-[var(--bg-sidebar)] text-[var(--text-primary)] border border-[var(--border-subtle)] shadow-2xl text-xs font-medium leading-relaxed break-words whitespace-normal animate-fade-in"
          >
            {text}
          </div>,
          portalTarget
        )}
    </>
  );
};
