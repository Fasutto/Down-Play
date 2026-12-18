import React from 'react';
import { Gauge, Languages, Minus, Square, X } from 'lucide-react';
import { PlatformType } from '../types';
import { PlatformService } from '../../infrastructure/platform/platform';
import { useLanguage } from '../../app/providers/LanguageContext';
import { APP_VERSION } from '../lib/appVersion';

interface TopNavbarProps {
  platform: PlatformType;
  globalSpeed?: string;
}

export const TopNavbar: React.FC<TopNavbarProps> = ({
  platform,
  globalSpeed = '0.0 MB/s',
}) => {
  const { language, setLanguage, t } = useLanguage();

  return (
    <div
      data-tauri-drag-region
      className="w-full flex-shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] backdrop-blur-md select-none"
      style={{
        WebkitAppRegion: 'drag'
      } as React.CSSProperties}
    >
      {/* Top Application Bar */}
      <div className="h-11 px-3 flex items-center justify-between">
        {/* Left: Brand Title, Platform Badge & Speed Monitor */}
        <div className="flex items-center gap-3">
          {/* Logo & Brand */}
          <div className="flex items-center gap-2.5">
            <img
              src="/logo.png"
              alt="Down-Play"
              className="w-6 h-6 rounded-lg object-contain shadow-sm"
            />
            <div className="flex items-baseline gap-1.5">
              <span className="text-sm font-bold tracking-tight">Down-Play</span>
              <span className="text-[11px] text-slate-400 font-mono">v{APP_VERSION}</span>
            </div>
          </div>

          {/* Speed Indicator */}
          <div
            className="speed-pill flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-mono shadow-sm"
            style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          >
            <Gauge className="w-3.5 h-3.5" />
            <span className="font-medium tracking-tight">{globalSpeed}</span>
          </div>
        </div>

        {/* Right: Quick Language Toggle + Custom Windows-Style Window Controls */}
        <div
          className="flex items-center gap-1"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          <button
            type="button"
            onClick={() => setLanguage(language === 'es' ? 'en' : 'es')}
            title={t.navbar.switchLanguageTitle}
            className="mr-1.5 px-2 h-7 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] border border-white/[0.08] text-[11px] font-semibold text-slate-300 hover:text-white flex items-center gap-1 transition-colors focus:outline-none"
          >
            <Languages className="w-3.5 h-3.5 text-rose-400" />
            <span className="uppercase">{language}</span>
          </button>

          {platform === 'tauri' && (
            <>
              {/* Minimize */}
              <button
                onClick={() => PlatformService.minimizeWindow()}
                title={t.navbar.minimize}
                className="w-8 h-7 rounded flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/10 active:bg-white/15 transition-colors focus:outline-none"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>

              {/* Maximize / Restore */}
              <button
                onClick={() => PlatformService.maximizeWindow()}
                title={t.navbar.maximize}
                className="w-8 h-7 rounded flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/10 active:bg-white/15 transition-colors focus:outline-none"
              >
                <Square className="w-3 h-3 stroke-[2]" />
              </button>

              {/* Close */}
              <button
                onClick={() => PlatformService.closeWindow()}
                title={t.navbar.close}
                className="w-8 h-7 rounded flex items-center justify-center text-slate-400 hover:text-white hover:bg-rose-600 active:bg-rose-700 transition-colors focus:outline-none"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
export default TopNavbar;
