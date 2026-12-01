import React, { useState } from 'react';
import { Folder, Save, Moon, Sun, Sliders, RefreshCw, Languages } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { AppSettings, Language, PlatformType, ThemeMode } from '../types';
import { PlatformService } from '../services/platform';
import { parseSpeedLimit, serializeSpeedLimit, SpeedUnit } from '../utils/speedLimit';
import { useLanguage } from '../i18n/LanguageContext';

interface SettingsViewProps {
  settings: AppSettings;
  onSave: (newSettings: AppSettings) => void;
  platform: PlatformType;
  onShowToast: (message: string, type: 'success' | 'error') => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  onSave,
  onShowToast
}) => {
  const { language, setLanguage, t } = useLanguage();
  const [theme, setTheme] = useState<ThemeMode>(settings.theme || 'dark');
  const [customBg] = useState(settings.customTheme?.bg || '#13111c');
  const [customCard] = useState(settings.customTheme?.card || '#1d1a2b');
  const [customAccent] = useState(settings.customTheme?.accent || '#f43f5e');

  const initialSpeed = parseSpeedLimit(settings.speedLimit);
  const [downloadPath, setDownloadPath] = useState(settings.downloadPath || '');
  const [concurrent, setConcurrent] = useState(settings.maxConcurrentDownloads ?? 5);
  const [isSpeedUnlimited, setIsSpeedUnlimited] = useState(initialSpeed.isUnlimited);
  const [speedAmount, setSpeedAmount] = useState(initialSpeed.amount);
  const [speedUnit, setSpeedUnit] = useState<SpeedUnit>(initialSpeed.unit);
  const [isUpdatingEngine, setIsUpdatingEngine] = useState(false);

  const handleUpdateEngine = async () => {
    if (isUpdatingEngine) return;
    setIsUpdatingEngine(true);
    try {
      const msg = await invoke<string>('update_yt_dlp');
      onShowToast(msg || t.settings.engineUpdatedToast, 'success');
    } catch (err) {
      onShowToast(typeof err === 'string' ? err : t.settings.engineUpdateErrorToast, 'error');
    } finally {
      setIsUpdatingEngine(false);
    }
  };
  const [embedMetadata, setEmbedMetadata] = useState(settings.embedMetadata ?? true);

  const handlePickFolder = async () => {
    const selected = await PlatformService.pickDownloadFolder(t.common.pickFolderTitle);
    if (selected) setDownloadPath(selected);
  };

  const applyThemeImmediate = (nextTheme: ThemeMode, bg = customBg, card = customCard, accent = customAccent) => {
    setTheme(nextTheme);
    onSave({
      ...settings,
      theme: nextTheme,
      customTheme: { bg, card, accent }
    });
  };

  const handleSaveAll = () => {
    const normalizedSpeedLimit = serializeSpeedLimit(isSpeedUnlimited, speedAmount, speedUnit);
    onSave({
      ...settings,
      language,
      theme,
      customTheme: { bg: customBg, card: customCard, accent: customAccent },
      downloadPath,
      maxConcurrentDownloads: concurrent,
      speedLimit: normalizedSpeedLimit,
      embedMetadata
    });
    onShowToast(t.settings.savedToast, 'success');
  };

  return (
    <div className="max-w-3xl mx-auto py-4 px-2 space-y-5 pb-20">
      {/* Apariencia y Tema */}
      <div className="ws-panel p-5 flex items-center justify-between gap-4">
        <div>
          <div className="text-sm font-semibold">{t.settings.appearanceTitle}</div>
          <div className="text-xs text-slate-400">
            {theme === 'light' ? t.settings.appearanceLightActive : t.settings.appearanceDarkActive}
          </div>
        </div>

        <button
          type="button"
          onClick={() => applyThemeImmediate(theme === 'light' ? 'dark' : 'light')}
          aria-label={t.settings.appearanceAriaLabel}
          className={`relative w-32 h-10 rounded-full p-1 border transition-colors duration-300 cursor-pointer flex items-center ${
            theme === 'light'
              ? 'bg-amber-400/20 border-amber-400/40'
              : 'bg-sky-500/15 border-sky-400/30'
          }`}
        >
          <div
            className={`absolute top-1 left-1 w-14 h-8 rounded-full shadow-md transition-transform duration-300 ease-out flex items-center justify-center ${
              theme === 'light'
                ? 'translate-x-16 bg-amber-400 text-slate-950'
                : 'translate-x-0 bg-slate-800 text-sky-300 border border-white/10'
            }`}
          >
            {theme === 'light' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </div>
          <span
            className={`w-1/2 text-center text-[11px] font-semibold z-10 transition-opacity duration-200 ${
              theme === 'light' ? 'opacity-60' : 'opacity-0'
            }`}
          >
            {t.settings.darkLabel}
          </span>
          <span
            className={`w-1/2 text-center text-[11px] font-semibold z-10 transition-opacity duration-200 ${
              theme === 'light' ? 'opacity-0' : 'opacity-60'
            }`}
          >
            {t.settings.lightLabel}
          </span>
        </button>
      </div>

      {/* Idioma */}
      <div className="ws-panel p-5 flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <Languages className="w-4 h-4 text-rose-400 flex-shrink-0" />
          <div>
            <div className="text-sm font-semibold">{t.settings.languageTitle}</div>
            <div className="text-xs text-slate-400">{t.settings.languageSubtitle}</div>
          </div>
        </div>

        <div className="flex items-center bg-white/[0.04] border border-white/[0.08] rounded-xl p-1">
          {([
            { id: 'es', label: t.settings.languageSpanish },
            { id: 'en', label: t.settings.languageEnglish }
          ] as { id: Language; label: string }[]).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setLanguage(opt.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                language === opt.id
                  ? 'bg-rose-500 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Carpeta de descargas */}
      <div className="ws-panel p-5 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Folder className="w-4 h-4 text-amber-400" />
          <span>{t.settings.folderSectionTitle}</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex-1 px-3 py-2 rounded-xl bg-white/[0.04] border border-white/[0.08] text-xs font-mono truncate">
            {downloadPath || t.settings.systemDownloadsFallback}
          </div>
          <button
            type="button"
            onClick={handlePickFolder}
            className="px-4 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium transition-colors"
          >
            {t.settings.changeFolder}
          </button>
        </div>
      </div>

      {/* Preferencias de descarga */}
      <div className="ws-panel p-5 space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Sliders className="w-4 h-4 text-sky-400" />
          <span>{t.settings.preferencesTitle}</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="text-xs text-slate-400">{t.settings.concurrentLabel}</label>
            <select
              value={concurrent}
              onChange={(e) => setConcurrent(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-xl bg-white/[0.04] border border-white/[0.08] text-xs focus:outline-none"
            >
              <option value={0} className="bg-[#12141c] text-white">{t.settings.unlimited}</option>
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n} className="bg-[#12141c] text-white">
                  {t.settings.concurrentOption(n)}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs text-slate-400">{t.settings.speedLimitLabel}</label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setIsSpeedUnlimited(!isSpeedUnlimited)}
                className={`px-3 py-2 rounded-xl text-xs font-medium border transition-colors flex-shrink-0 ${
                  isSpeedUnlimited
                    ? 'bg-rose-500/20 border-rose-500/60 text-white'
                    : 'bg-white/[0.04] border-white/[0.08] text-slate-400 hover:text-white'
                }`}
              >
                {t.settings.unlimited}
              </button>
              <input
                type="number"
                min="0.1"
                step="0.5"
                placeholder={t.settings.speedLimitPlaceholder}
                value={isSpeedUnlimited ? '' : speedAmount}
                onChange={(e) => {
                  const val = e.target.value;
                  setSpeedAmount(val);
                  if (val.trim() !== '') {
                    setIsSpeedUnlimited(false);
                  }
                }}
                className="w-full min-w-0 px-3 py-2 rounded-xl bg-white/[0.04] border border-white/[0.08] text-xs focus:outline-none focus:border-rose-500/60"
              />
              <select
                value={speedUnit}
                disabled={isSpeedUnlimited}
                onChange={(e) => setSpeedUnit(e.target.value as SpeedUnit)}
                className="px-2.5 py-2 rounded-xl bg-white/[0.04] border border-white/[0.08] text-xs focus:outline-none disabled:opacity-50"
              >
                <option value="mb" className="bg-[#12141c] text-white">MB/s</option>
                <option value="kb" className="bg-[#12141c] text-white">KB/s</option>
              </select>
            </div>
          </div>
        </div>

        <div className="space-y-2.5 pt-1">
          <label className="ws-panel-subtle p-3 flex items-center justify-between cursor-pointer">
            <div>
              <div className="text-xs font-medium">{t.settings.embedMetadataTitle}</div>
              <div className="text-[11px] text-slate-400">{t.settings.embedMetadataDesc}</div>
            </div>
            <input
              type="checkbox"
              checked={embedMetadata}
              onChange={(e) => setEmbedMetadata(e.target.checked)}
              className="w-4 h-4 accent-rose-500"
            />
          </label>
        </div>
      </div>

      {/* Motor de descarga */}
      <div className="ws-panel p-5 flex items-center justify-between gap-4">
        <div>
          <div className="text-sm font-semibold">{t.settings.engineTitle}</div>
          <div className="text-xs text-slate-400">
            {t.settings.engineDesc}
          </div>
        </div>
        <button
          type="button"
          onClick={handleUpdateEngine}
          disabled={isUpdatingEngine}
          className="px-4 py-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-[var(--border-subtle)] text-xs font-medium flex items-center gap-2 transition-colors disabled:opacity-50 flex-shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isUpdatingEngine ? 'animate-spin' : ''}`} />
          <span>{isUpdatingEngine ? t.settings.updatingEngine : t.settings.updateEngine}</span>
        </button>
      </div>

      <button
        type="button"
        onClick={handleSaveAll}
        className="btn-action-primary w-full py-3 text-sm gap-2"
      >
        <Save className="w-4 h-4" />
        <span>{t.settings.saveChanges}</span>
      </button>
    </div>
  );
};
