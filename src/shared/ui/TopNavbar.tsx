import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Eclipse,
  Gauge,
  Gem,
  IceCreamCone,
  Languages,
  Minus,
  Moon,
  Palette,
  Smartphone,
  Square,
  Sun,
  Trees,
  Waves,
  X,
} from 'lucide-react';
import { PlatformType, ThemeMode } from '../types';
import { PlatformService } from '../../infrastructure/platform/platform';
import { useLanguage } from '../../app/providers/LanguageContext';
import { LANGUAGE_OPTIONS } from '../i18n/translations';
import { CUSTOM_SETTINGS_I18N } from '../i18n/customSettingsI18n';
import { APP_VERSION } from '../lib/appVersion';

interface TopNavbarProps {
  platform: PlatformType;
  globalSpeed?: string;
  theme: ThemeMode;
  onSelectTheme: (theme: ThemeMode) => void;
}

const THEME_SWATCH: Record<ThemeMode, string> = {
  light: '#f8fafc',
  icecream: 'linear-gradient(135deg, #a8e0cc 0%, #f3b0c3 50%, #f5e49c 100%)',
  dark: '#0f111a',
  oled: '#000000',
  midnight: '#06b6d4',
  forest: '#10b981',
  amethyst: '#8b5cf6',
  custom: 'conic-gradient(from 0deg, #f43f5e, #f97316, #eab308, #22c55e, #06b6d4, #8b5cf6, #f43f5e)',
  system: 'linear-gradient(135deg, #f8fafc 50%, #0f111a 50%)',
};

export const TopNavbar: React.FC<TopNavbarProps> = ({
  platform,
  globalSpeed = '0.0 MB/s',
  theme,
  onSelectTheme,
}) => {
  const { language, setLanguage, t } = useLanguage();
  const cs = CUSTOM_SETTINGS_I18N[language] || CUSTOM_SETTINGS_I18N.en;
  const [openMenu, setOpenMenu] = useState<'theme' | 'language' | null>(null);
  const menusRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openMenu) return;
    const onMouseDown = (e: MouseEvent) => {
      if (menusRef.current && !menusRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenMenu(null);
      }
    };
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [openMenu]);

  const themeOptions: { id: ThemeMode; label: string; icon: React.ReactNode }[] = [
    { id: 'light', label: t.settings.lightLabel, icon: <Sun className="w-3.5 h-3.5" /> },
    { id: 'icecream', label: t.settings.icecreamLabel, icon: <IceCreamCone className="w-3.5 h-3.5" /> },
    { id: 'dark', label: t.settings.darkLabel, icon: <Moon className="w-3.5 h-3.5" /> },
    { id: 'oled', label: t.settings.oledLabel, icon: <Eclipse className="w-3.5 h-3.5" /> },
    { id: 'midnight', label: t.settings.midnightLabel, icon: <Waves className="w-3.5 h-3.5" /> },
    { id: 'forest', label: t.settings.forestLabel, icon: <Trees className="w-3.5 h-3.5" /> },
    { id: 'amethyst', label: t.settings.amethystLabel, icon: <Gem className="w-3.5 h-3.5" /> },
    { id: 'custom', label: cs.customThemeLabel, icon: <Palette className="w-3.5 h-3.5" /> },
    { id: 'system', label: t.settings.systemLabel, icon: <Smartphone className="w-3.5 h-3.5" /> },
  ];

  const activeThemeOpt = themeOptions.find((o) => o.id === theme) ?? themeOptions[2];
  const activeLangOpt =
    LANGUAGE_OPTIONS.find((o) => o.id === language) ?? LANGUAGE_OPTIONS[0];

  return (
    <div
      data-tauri-drag-region
      className="relative z-40 w-full flex-shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] backdrop-blur-md select-none"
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

        {/* Right: Quick Theme & Language Selectors + Custom Windows-Style Window Controls */}
        <div
          ref={menusRef}
          className="flex items-center gap-1"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          {/* Theme Dropdown */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setOpenMenu((prev) => (prev === 'theme' ? null : 'theme'))}
              title={t.settings.themeTooltip(activeThemeOpt.label)}
              aria-haspopup="listbox"
              aria-expanded={openMenu === 'theme'}
              className="px-2 h-7 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] border border-white/[0.08] text-[11px] font-semibold text-slate-300 hover:text-white flex items-center gap-1.5 transition-colors focus:outline-none"
            >
              <span className="text-rose-400">{activeThemeOpt.icon}</span>
              <span className="hidden sm:inline">{activeThemeOpt.label}</span>
              <ChevronDown
                className={`w-3 h-3 text-slate-400 transition-transform ${
                  openMenu === 'theme' ? 'rotate-180' : ''
                }`}
              />
            </button>

            {openMenu === 'theme' && (
              <div
                role="listbox"
                aria-label={t.settings.appearanceTitle}
                className="absolute right-0 top-full mt-1.5 min-w-[164px] max-h-[70vh] overflow-y-auto rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] shadow-2xl p-1.5 z-50 space-y-0.5"
              >
                {themeOptions.map((opt) => {
                  const active = theme === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="option"
                      aria-selected={active}
                      onClick={() => {
                        onSelectTheme(opt.id);
                        setOpenMenu(null);
                      }}
                      className={`w-full flex items-center justify-between gap-2.5 px-2.5 py-1.5 rounded-lg text-xs transition-colors text-left ${
                        active
                          ? 'bg-rose-500/15 text-rose-300 font-semibold'
                          : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full border border-white/25 flex-shrink-0"
                          style={{ background: THEME_SWATCH[opt.id] }}
                        />
                        <span className="text-slate-400">{opt.icon}</span>
                        <span className="truncate">{opt.label}</span>
                      </span>
                      {active && <Check className="w-3.5 h-3.5 text-rose-400 flex-shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Language Dropdown */}
          <div className="relative mr-1.5">
            <button
              type="button"
              onClick={() => setOpenMenu((prev) => (prev === 'language' ? null : 'language'))}
              title={t.navbar.switchLanguageTitle}
              aria-haspopup="listbox"
              aria-expanded={openMenu === 'language'}
              className="px-2 h-7 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] border border-white/[0.08] text-[11px] font-semibold text-slate-300 hover:text-white flex items-center gap-1 transition-colors focus:outline-none"
            >
              <Languages className="w-3.5 h-3.5 text-rose-400" />
              <span className="uppercase">{activeLangOpt.badge}</span>
              <ChevronDown
                className={`w-3 h-3 text-slate-400 transition-transform ${
                  openMenu === 'language' ? 'rotate-180' : ''
                }`}
              />
            </button>

            {openMenu === 'language' && (
              <div
                role="listbox"
                aria-label={t.settings.languageTitle}
                className="absolute right-0 top-full mt-1.5 min-w-[168px] max-h-[70vh] overflow-y-auto rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] shadow-2xl p-1.5 z-50 space-y-0.5"
              >
                {LANGUAGE_OPTIONS.map((opt) => {
                  const active = language === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="option"
                      aria-selected={active}
                      onClick={() => {
                        setLanguage(opt.id);
                        setOpenMenu(null);
                      }}
                      className={`w-full flex items-center justify-between gap-2.5 px-2.5 py-1.5 rounded-lg text-xs transition-colors text-left ${
                        active
                          ? 'bg-rose-500/15 text-rose-300 font-semibold'
                          : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <span className="text-[10px] font-mono text-slate-400 w-5 flex-shrink-0">
                          {opt.badge}
                        </span>
                        <span className="truncate">{opt.label}</span>
                      </span>
                      {active && <Check className="w-3.5 h-3.5 text-rose-400 flex-shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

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
