import React, { useRef } from 'react';
import {
  formatSecondsToTimestamp,
  partsToSeconds,
  splitSecondsToParts,
  TimeParts
} from '../domain/timeRange';

interface TrimRangeControlProps {
  startSec: number;
  endSec: number;
  duration: number;
  startLabel: string;
  endLabel: string;
  onChange: (nextStartSec: number, nextEndSec: number) => void;
}

const clamp = (val: number, min: number, max: number) => Math.max(min, Math.min(max, val));

const TimeSegmentInputs: React.FC<{
  label: string;
  seconds: number;
  showHours: boolean;
  maxSeconds: number;
  onChange: (nextSeconds: number) => void;
}> = ({ label, seconds, showHours, maxSeconds, onChange }) => {
  const parts = splitSecondsToParts(seconds);

  const updatePart = (field: keyof TimeParts, rawValue: string) => {
    const parsed = rawValue === '' ? 0 : parseInt(rawValue, 10);
    if (Number.isNaN(parsed)) return;
    const nextParts: TimeParts = { ...parts, [field]: Math.max(0, parsed) };
    const nextTotal = partsToSeconds(nextParts);
    onChange(maxSeconds > 0 ? clamp(nextTotal, 0, maxSeconds) : Math.max(0, nextTotal));
  };

  const segmentClass =
    'w-10 px-1 py-1 rounded bg-white/[0.04] border border-white/[0.08] text-center text-xs font-mono tabular-nums focus:outline-none focus:border-rose-500/60 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none';

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] text-slate-400">{label}</span>
        <span className="text-[10px] font-mono text-slate-400 tabular-nums">
          {formatSecondsToTimestamp(seconds, true)}
        </span>
      </div>
      <div className="flex items-center gap-1">
        {showHours && (
          <>
            <input
              type="number"
              min={0}
              max={99}
              aria-label={`${label} hours`}
              value={parts.hours}
              onChange={(e) => updatePart('hours', e.target.value)}
              className={segmentClass}
            />
            <span className="text-xs font-mono text-slate-500">:</span>
          </>
        )}
        <input
          type="number"
          min={0}
          max={59}
          aria-label={`${label} minutes`}
          value={parts.minutes}
          onChange={(e) => updatePart('minutes', e.target.value)}
          className={segmentClass}
        />
        <span className="text-xs font-mono text-slate-500">:</span>
        <input
          type="number"
          min={0}
          max={59}
          aria-label={`${label} seconds`}
          value={parts.seconds}
          onChange={(e) => updatePart('seconds', e.target.value)}
          className={segmentClass}
        />
        <span className="text-xs font-mono text-slate-500">.</span>
        <input
          type="number"
          min={0}
          max={999}
          step={10}
          aria-label={`${label} milliseconds`}
          value={parts.ms}
          onChange={(e) => updatePart('ms', e.target.value)}
          className={`${segmentClass} w-12`}
        />
      </div>
    </div>
  );
};

export const TrimRangeControl: React.FC<TrimRangeControlProps> = ({
  startSec,
  endSec,
  duration,
  startLabel,
  endLabel,
  onChange
}) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const safeDuration = duration > 0 ? duration : Math.max(endSec, startSec, 1);
  const showHours = safeDuration >= 3600 || startSec >= 3600 || endSec >= 3600;

  const startPct = clamp((startSec / safeDuration) * 100, 0, 100);
  const endPct = clamp((endSec / safeDuration) * 100, 0, 100);

  const startPointerDrag = (handle: 'start' | 'end') => (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    const track = trackRef.current;
    if (!track) return;

    const updateFromClientX = (clientX: number) => {
      const rect = track.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
      const sec = Number((ratio * safeDuration).toFixed(3));
      if (handle === 'start') {
        const nextStart = Math.min(sec, Math.max(0, endSec - 0.05));
        onChange(Number(nextStart.toFixed(3)), endSec);
      } else {
        const nextEnd = Math.max(sec, Math.min(safeDuration, startSec + 0.05));
        onChange(startSec, Number(nextEnd.toFixed(3)));
      }
    };

    updateFromClientX(e.clientX);
    const onMove = (ev: PointerEvent) => updateFromClientX(ev.clientX);
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  return (
    <div className="space-y-3 pt-1">
      {duration > 0 && (
        <div className="space-y-1.5">
          <div
            ref={trackRef}
            className="relative h-5 flex items-center select-none touch-none"
          >
            <div className="w-full h-1.5 rounded-full bg-white/[0.1] overflow-hidden relative">
              <div
                className="absolute top-0 bottom-0 bg-rose-500 rounded-full"
                style={{
                  left: `${Math.min(startPct, endPct)}%`,
                  width: `${Math.max(0, endPct - startPct)}%`
                }}
              />
            </div>
            <button
              type="button"
              aria-label={startLabel}
              onPointerDown={startPointerDrag('start')}
              className="absolute -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-white border-2 border-rose-500 shadow cursor-ew-resize hover:scale-110 transition-transform"
              style={{ left: `${startPct}%` }}
            />
            <button
              type="button"
              aria-label={endLabel}
              onPointerDown={startPointerDrag('end')}
              className="absolute -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-white border-2 border-rose-500 shadow cursor-ew-resize hover:scale-110 transition-transform"
              style={{ left: `${endPct}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 tabular-nums">
            <span>{formatSecondsToTimestamp(0, true)}</span>
            <span className="text-rose-400 font-semibold">
              {formatSecondsToTimestamp(Math.max(0, endSec - startSec), true)}
            </span>
            <span>{formatSecondsToTimestamp(duration, true)}</span>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-end justify-between gap-3">
        <TimeSegmentInputs
          label={startLabel}
          seconds={startSec}
          showHours={showHours}
          maxSeconds={duration > 0 ? duration : 0}
          onChange={(nextStart) => onChange(nextStart, endSec)}
        />
        <TimeSegmentInputs
          label={endLabel}
          seconds={endSec}
          showHours={showHours}
          maxSeconds={duration > 0 ? duration : 0}
          onChange={(nextEnd) => onChange(startSec, nextEnd)}
        />
      </div>
    </div>
  );
};
