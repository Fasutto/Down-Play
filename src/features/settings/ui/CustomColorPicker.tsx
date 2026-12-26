import React, { useEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import {
  hexToRgb,
  hsvToRgb,
  parseHexInput,
  rgbToHexColor,
  rgbToHsv,
} from '../../../shared/lib/theme';

interface CustomColorPickerProps {
  label: string;
  value: string;
  saveLabel: string;
  onChange: (hex: string) => void;
  onSave: () => void;
}

const WHEEL_SIZE = 184;

const QUICK_SWATCHES = [
  '#f43f5e',
  '#f97316',
  '#f59e0b',
  '#eab308',
  '#22c55e',
  '#10b981',
  '#14b8a6',
  '#06b6d4',
  '#0284c7',
  '#3b82f6',
  '#6366f1',
  '#8b5cf6',
  '#a855f7',
  '#ec4899',
  '#000000',
  '#0f111a',
  '#12131f',
  '#1c1e30',
  '#2e3440',
  '#3b4252',
  '#64748b',
  '#cbd5e1',
  '#f1f5f9',
  '#ffffff',
] as const;

export const CustomColorPicker: React.FC<CustomColorPickerProps> = ({
  label,
  value,
  saveLabel,
  onChange,
  onSave,
}) => {
  const [inputMode, setInputMode] = useState<'hex' | 'rgb'>('hex');
  const [hexDraft, setHexDraft] = useState(value.toUpperCase());
  const rgb = hexToRgb(value);
  const [hsv, setHsv] = useState(() => rgbToHsv(rgb.r, rgb.g, rgb.b));

  const wheelCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const brightnessRef = useRef<HTMLDivElement | null>(null);
  const draggingWheelRef = useRef(false);
  const draggingBrightnessRef = useRef(false);
  const isEditingHexRef = useRef(false);

  useEffect(() => {
    if (!isEditingHexRef.current) {
      setHexDraft(value.toUpperCase());
    }
    const nextRgb = hexToRgb(value);
    setHsv((prev) => {
      const next = rgbToHsv(nextRgb.r, nextRgb.g, nextRgb.b);
      if (next.v === 0) {
        return { h: prev.h, s: prev.s, v: 0 };
      }
      if (next.s === 0) {
        return { h: prev.h, s: 0, v: next.v };
      }
      return next;
    });
  }, [value]);

  useEffect(() => {
    isEditingHexRef.current = false;
    setHexDraft(value.toUpperCase());
  }, [label]);

  useEffect(() => {
    const canvas = wheelCanvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const pxSize = Math.round(WHEEL_SIZE * dpr);
    if (canvas.width !== pxSize || canvas.height !== pxSize) {
      canvas.width = pxSize;
      canvas.height = pxSize;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const img = ctx.createImageData(pxSize, pxSize);
    const data = img.data;
    const radius = pxSize / 2;
    const v = Math.max(0.08, hsv.v);

    for (let y = 0; y < pxSize; y++) {
      const dy = y - radius + 0.5;
      for (let x = 0; x < pxSize; x++) {
        const dx = x - radius + 0.5;
        const dist = Math.hypot(dx, dy);
        const idx = (y * pxSize + x) * 4;
        if (dist > radius) {
          data[idx + 3] = 0;
          continue;
        }
        const sat = Math.min(1, dist / radius);
        let hue = (Math.atan2(dy, dx) * 180) / Math.PI;
        if (hue < 0) hue += 360;
        const c = hsvToRgb(hue, sat, v);
        data[idx] = c.r;
        data[idx + 1] = c.g;
        data[idx + 2] = c.b;
        data[idx + 3] = dist > radius - 1 ? Math.round((radius - dist) * 255) : 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, [hsv.v]);

  const emitHsv = (nextH: number, nextS: number, nextV: number) => {
    setHsv({ h: nextH, s: nextS, v: nextV });
    const nextRgb = hsvToRgb(nextH, nextS, nextV);
    const nextHex = rgbToHexColor(nextRgb.r, nextRgb.g, nextRgb.b);
    setHexDraft(nextHex.toUpperCase());
    onChange(nextHex);
  };

  const updateFromWheelPointer = (clientX: number, clientY: number) => {
    const canvas = wheelCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const radius = rect.width / 2;
    if (radius <= 0) return;
    const dx = clientX - (rect.left + radius);
    const dy = clientY - (rect.top + radius);
    const dist = Math.min(radius, Math.hypot(dx, dy));
    let hue = (Math.atan2(dy, dx) * 180) / Math.PI;
    if (hue < 0) hue += 360;
    const sat = dist / radius;
    emitHsv(hue, sat, hsv.v);
  };

  const updateFromBrightnessPointer = (clientX: number) => {
    const bar = brightnessRef.current;
    if (!bar) return;
    const rect = bar.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    emitHsv(hsv.h, hsv.s, ratio);
  };

  const handleRgbChannelChange = (channel: 'r' | 'g' | 'b', raw: string) => {
    const parsed = raw === '' ? 0 : parseInt(raw, 10);
    if (Number.isNaN(parsed)) return;
    const clamped = Math.max(0, Math.min(255, parsed));
    const next = { ...rgb, [channel]: clamped };
    const nextHex = rgbToHexColor(next.r, next.g, next.b);
    setHexDraft(nextHex.toUpperCase());
    onChange(nextHex);
  };

  const handleHexInputChange = (raw: string) => {
    const cleaned = raw.replace(/[^#0-9a-fA-F]/g, '').slice(0, 7);
    setHexDraft(cleaned.toUpperCase());
    if (/^#?[0-9a-fA-F]{6}$/.test(cleaned)) {
      const parsed = parseHexInput(cleaned);
      if (parsed) {
        onChange(parsed);
      }
    }
  };

  const commitHexDraft = () => {
    isEditingHexRef.current = false;
    const parsed = parseHexInput(hexDraft);
    if (parsed) {
      setHexDraft(parsed.toUpperCase());
      onChange(parsed);
    } else {
      setHexDraft(value.toUpperCase());
    }
  };

  const rad = (hsv.h * Math.PI) / 180;
  const thumbX = WHEEL_SIZE / 2 + Math.cos(rad) * hsv.s * (WHEEL_SIZE / 2 - 4);
  const thumbY = WHEEL_SIZE / 2 + Math.sin(rad) * hsv.s * (WHEEL_SIZE / 2 - 4);
  const fullBrightRgb = hsvToRgb(hsv.h, hsv.s, 1);
  const fullBrightHex = rgbToHexColor(fullBrightRgb.r, fullBrightRgb.g, fullBrightRgb.b);

  return (
    <div className="pt-3 border-t border-[var(--border-subtle)] space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            aria-hidden="true"
            className="w-5 h-5 rounded-full border border-white/25 flex-shrink-0 shadow-inner"
            style={{ backgroundColor: value }}
          />
          <span className="text-xs font-semibold truncate">{label}</span>
        </div>

        <div className="inline-flex items-center rounded-lg bg-white/[0.05] border border-[var(--border-subtle)] p-0.5 text-[11px] font-semibold">
          <button
            type="button"
            onClick={() => setInputMode('hex')}
            className={`px-2.5 py-1 rounded-md transition-colors ${
              inputMode === 'hex'
                ? 'bg-rose-500 text-white'
                : 'text-slate-400 hover:text-[var(--text-primary)]'
            }`}
          >
            HEX
          </button>
          <button
            type="button"
            onClick={() => setInputMode('rgb')}
            className={`px-2.5 py-1 rounded-md transition-colors ${
              inputMode === 'rgb'
                ? 'bg-rose-500 text-white'
                : 'text-slate-400 hover:text-[var(--text-primary)]'
            }`}
          >
            RGB
          </button>
        </div>
      </div>

      <div className="flex flex-col items-center gap-3">
        <div
          className="relative touch-none select-none cursor-crosshair"
          style={{ width: WHEEL_SIZE, height: WHEEL_SIZE }}
          onPointerDown={(e) => {
            e.stopPropagation();
            draggingWheelRef.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            updateFromWheelPointer(e.clientX, e.clientY);
          }}
          onPointerMove={(e) => {
            if (!draggingWheelRef.current) return;
            updateFromWheelPointer(e.clientX, e.clientY);
          }}
          onPointerUp={() => {
            draggingWheelRef.current = false;
          }}
          onPointerCancel={() => {
            draggingWheelRef.current = false;
          }}
        >
          <canvas
            ref={wheelCanvasRef}
            style={{ width: WHEEL_SIZE, height: WHEEL_SIZE }}
            className="block rounded-full shadow-lg"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-0 left-0 w-5 h-5 -ml-2.5 -mt-2.5 rounded-full border-2 border-white shadow-[0_0_0_1.5px_rgba(0,0,0,0.55),0_2px_6px_rgba(0,0,0,0.45)]"
            style={{
              transform: `translate3d(${thumbX.toFixed(1)}px, ${thumbY.toFixed(1)}px, 0)`,
              backgroundColor: value,
            }}
          />
        </div>

        <div className="w-full max-w-xs px-1">
          <div
            ref={brightnessRef}
            className="relative h-7 flex items-center touch-none select-none cursor-pointer"
            onPointerDown={(e) => {
              e.stopPropagation();
              draggingBrightnessRef.current = true;
              e.currentTarget.setPointerCapture(e.pointerId);
              updateFromBrightnessPointer(e.clientX);
            }}
            onPointerMove={(e) => {
              if (!draggingBrightnessRef.current) return;
              updateFromBrightnessPointer(e.clientX);
            }}
            onPointerUp={() => {
              draggingBrightnessRef.current = false;
            }}
            onPointerCancel={() => {
              draggingBrightnessRef.current = false;
            }}
          >
            <div
              className="w-full h-3 rounded-full border border-white/15"
              style={{
                background: `linear-gradient(90deg, #000000 0%, ${fullBrightHex} 100%)`,
              }}
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 -translate-y-1/2 -ml-2.5 w-5 h-5 rounded-full border-2 border-white shadow-[0_0_0_1.5px_rgba(0,0,0,0.5),0_2px_6px_rgba(0,0,0,0.4)]"
              style={{
                left: `${(hsv.v * 100).toFixed(1)}%`,
                backgroundColor: value,
              }}
            />
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2 overflow-x-auto py-1">
        {QUICK_SWATCHES.map((swatch) => {
          const isSelected = swatch.toLowerCase() === value.toLowerCase();
          return (
            <button
              key={swatch}
              type="button"
              aria-label={swatch}
              onClick={() => {
                isEditingHexRef.current = false;
                setHexDraft(swatch.toUpperCase());
                onChange(swatch);
              }}
              className={`w-7 h-7 rounded-full flex-shrink-0 border transition-transform active:scale-90 ${
                isSelected
                  ? 'ring-2 ring-rose-500/80 border-white scale-110'
                  : 'border-white/20'
              }`}
              style={{ backgroundColor: swatch }}
            />
          );
        })}
      </div>

      {inputMode === 'hex' ? (
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-mono text-slate-400 w-9 flex-shrink-0">HEX</span>
          <input
            type="text"
            inputMode="text"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            value={hexDraft}
            aria-label={`${label} HEX`}
            onFocus={() => {
              isEditingHexRef.current = true;
            }}
            onChange={(e) => handleHexInputChange(e.target.value)}
            onBlur={commitHexDraft}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                commitHexDraft();
                e.currentTarget.blur();
              }
            }}
            className="flex-1 min-w-0 px-3 py-2 rounded-[7px] bg-white/[0.04] border border-white/[0.08] text-xs font-mono uppercase focus:outline-none focus:border-rose-500/60"
          />
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-2">
          {(['r', 'g', 'b'] as const).map((ch) => (
            <label
              key={ch}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-[7px] bg-white/[0.04] border border-white/[0.08]"
            >
              <span className="text-[11px] font-mono font-semibold text-slate-400 uppercase">
                {ch}
              </span>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                max={255}
                value={rgb[ch]}
                aria-label={`${label} ${ch.toUpperCase()}`}
                onChange={(e) => handleRgbChannelChange(ch, e.target.value)}
                className="w-full min-w-0 bg-transparent text-xs font-mono text-right focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
              />
            </label>
          ))}
        </div>
      )}

      <button
        type="button"
        onClick={() => {
          commitHexDraft();
          onSave();
        }}
        className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-rose-500 hover:bg-rose-600 text-white text-xs font-semibold transition-colors active:scale-[0.99]"
      >
        <Check className="w-3.5 h-3.5" />
        <span>{saveLabel}</span>
      </button>
    </div>
  );
};
