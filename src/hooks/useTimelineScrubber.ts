import { useCallback, useEffect, useRef } from 'react';
import type React from 'react';

export function useTimelineScrubber({
  timelineRef,
  duration,
  onSeek,
  onDragStart,
  onDragEnd,
}: {
  timelineRef: React.RefObject<HTMLDivElement>;
  duration: number;
  onSeek: (time: number) => void;
  onDragStart?: () => void;
  onDragEnd?: () => void;
}) {
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
    };
  }, []);

  const calcRatio = useCallback(
    (clientX: number): number => {
      const el = timelineRef.current;
      if (!el || !duration || !Number.isFinite(duration)) return 0;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return 0;
      return Math.max(0, Math.min((clientX - rect.left) / rect.width, 1));
    },
    [timelineRef, duration]
  );

  const handleMouseDown = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (!duration) return;
      cleanupRef.current?.();
      onDragStart?.();
      onSeek(calcRatio(e.clientX) * duration);

      const onMove = (moveEvent: MouseEvent) => {
        onSeek(calcRatio(moveEvent.clientX) * duration);
      };
      const cleanup = () => {
        onDragEnd?.();
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', cleanup);
        if (cleanupRef.current === cleanup) {
          cleanupRef.current = null;
        }
      };
      cleanupRef.current = cleanup;
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', cleanup);
    },
    [duration, calcRatio, onSeek, onDragStart, onDragEnd]
  );

  return { handleMouseDown, calcRatio };
}
