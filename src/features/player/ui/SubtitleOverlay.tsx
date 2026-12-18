import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  VttCue,
  SubtitleStyleConfig,
  SUB_COLOR_HEX,
  findActiveVttCues,
  hexToRgba,
  getFontFamilyCss,
  getEdgeTextShadow
} from '../../utils/subtitleStyle';

interface SubtitleOverlayProps {
  cues: VttCue[];
  currentTime: number;
  subtitleStyle: SubtitleStyleConfig;
  isFullscreen: boolean;
  controlsVisible: boolean;
  containerRef: React.RefObject<HTMLDivElement | null>;
  onUpdateStyle: (patch: Partial<SubtitleStyleConfig>) => void;
}

export const SubtitleOverlay: React.FC<SubtitleOverlayProps> = React.memo(({
  cues,
  currentTime,
  subtitleStyle,
  isFullscreen,
  controlsVisible,
  containerRef,
  onUpdateStyle
}) => {
  const [dragSubPos, setDragSubPos] = useState<{ x: number; y: number } | null>(null);
  const subBoxRef = useRef<HTMLDivElement | null>(null);

  const activeCues = useMemo(
    () => findActiveVttCues(cues, currentTime),
    [cues, currentTime]
  );

  const handlePointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.preventDefault();
    const containerRect = containerRef.current?.getBoundingClientRect();
    const boxRect = subBoxRef.current?.getBoundingClientRect();
    if (!containerRect || !boxRect || containerRect.width <= 0 || containerRect.height <= 0) return;

    const offsetX = e.clientX - (boxRect.left + boxRect.width / 2);
    const offsetY = e.clientY - (boxRect.top + boxRect.height / 2);
    const halfW = Math.min(48, ((boxRect.width / 2) / containerRect.width) * 100 + 1.5);
    const halfH = Math.min(48, ((boxRect.height / 2) / containerRect.height) * 100 + 1.5);
    let latestPos: { x: number; y: number } | null = null;

    const onMove = (ev: PointerEvent) => {
      const rawX = ((ev.clientX - offsetX - containerRect.left) / containerRect.width) * 100;
      const rawY = ((ev.clientY - offsetY - containerRect.top) / containerRect.height) * 100;
      const x = Math.max(halfW, Math.min(100 - halfW, rawX));
      const y = Math.max(halfH, Math.min(100 - halfH, rawY));
      latestPos = { x, y };
      setDragSubPos({ x, y });
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      setDragSubPos(null);
      if (latestPos) {
        onUpdateStyle({
          posX: Math.round(latestPos.x * 10) / 10,
          posY: Math.round(latestPos.y * 10) / 10
        });
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }, [containerRef, onUpdateStyle]);

  if (activeCues.length === 0) return null;

  const winBg = hexToRgba(SUB_COLOR_HEX[subtitleStyle.windowColor], subtitleStyle.windowOpacity);
  const cueBg = hexToRgba(SUB_COLOR_HEX[subtitleStyle.bgColor], subtitleStyle.bgOpacity);
  const textCol = hexToRgba(SUB_COLOR_HEX[subtitleStyle.fontColor], subtitleStyle.fontOpacity);
  const fontPx = Math.round((isFullscreen ? 24 : 16) * (subtitleStyle.fontSize / 100));

  const activePos = dragSubPos ?? (subtitleStyle.posX != null && subtitleStyle.posY != null
    ? { x: subtitleStyle.posX, y: subtitleStyle.posY }
    : null);
  let effectiveY = activePos?.y;
  if (activePos && !dragSubPos && controlsVisible) {
    const containerH = containerRef.current?.clientHeight || 0;
    const boxH = subBoxRef.current?.offsetHeight || 40;
    const maxSafeY = containerH > 0
      ? Math.max(10, ((containerH - 96 - boxH / 2) / containerH) * 100)
      : 76;
    effectiveY = Math.min(activePos.y, maxSafeY);
  }

  return (
    <div
      ref={subBoxRef}
      onPointerDown={handlePointerDown}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onUpdateStyle({ posX: undefined, posY: undefined });
      }}
      className={`absolute z-20 max-w-[85%] text-center px-3 py-1.5 rounded-lg pointer-events-auto select-none cursor-grab active:cursor-grabbing ${
        activePos
          ? (dragSubPos ? '' : 'transition-[top] duration-200')
          : `${controlsVisible ? 'bottom-24' : 'bottom-6'} transition-[bottom] duration-200`
      }`}
      style={
        activePos
          ? {
              left: `${activePos.x}%`,
              top: `${effectiveY}%`,
              width: 'max-content',
              maxWidth: '85%',
              transform: 'translate(-50%, -50%)',
              backgroundColor: winBg
            }
          : {
              left: '50%',
              width: 'max-content',
              maxWidth: '85%',
              transform: 'translateX(-50%)',
              backgroundColor: winBg
            }
      }
    >
      {activeCues.map((cue, i) => (
        <div key={`${cue.start}_${i}`} className="leading-snug">
          <span
            className="inline px-2 py-0.5 rounded whitespace-pre-wrap"
            style={{
              backgroundColor: cueBg,
              color: textCol,
              fontFamily: getFontFamilyCss(subtitleStyle.fontFamily),
              fontVariant: subtitleStyle.fontFamily === 'small-caps' ? 'small-caps' : 'normal',
              fontSize: `${fontPx}px`,
              textShadow: getEdgeTextShadow(subtitleStyle.edgeStyle)
            }}
          >
            {cue.text}
          </span>
        </div>
      ))}
    </div>
  );
});
