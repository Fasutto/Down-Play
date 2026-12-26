import React, { useState, useEffect } from 'react';
import { Folder, CheckCircle2, AlertCircle, Sliders, RefreshCw, Languages, PlayCircle, ShieldCheck, Cookie, X, Trash2, Sun, IceCreamCone, Moon, Eclipse, Waves, Trees, Gem, Smartphone, Palette, RotateCcw, Plus, Compass } from 'lucide-react';
import { AppSettings, CookiesBrowser, CustomThemeConfig, ResumePlaybackMode, SavedCustomTheme, SponsorBlockMode, ThemeMode } from '../../../shared/types';
import { ConnectedSite, CookieTestResult, PlatformService } from '../../../infrastructure/platform/platform';
import { localizeAppError } from '../../../shared/lib/errorMessages';
import { parseSpeedLimit, serializeSpeedLimit, SpeedUnit } from '../../queue/domain/speedLimit';
import {
  BUILTIN_THEME_PALETTES,
  DEFAULT_CUSTOM_THEME,
  isLightHexColor,
  ResolvedTheme,
  sanitizeCustomTheme,
  sanitizeSavedCustomThemes,
} from '../../../shared/lib/theme';
import { useLanguage } from '../../../app/providers/LanguageContext';
import { LANGUAGE_OPTIONS } from '../../../shared/i18n/translations';
import { CUSTOM_SETTINGS_I18N } from '../../../shared/i18n/customSettingsI18n';
import { ThemedDropdown } from '../../../shared/ui/ThemedDropdown';
import { SegmentedPills } from '../../../shared/ui/SegmentedPills';
import { CustomColorPicker } from './CustomColorPicker';

let persistedActiveCustomColorKey: keyof CustomThemeConfig | null = null;

interface SettingsViewProps {
  settings: AppSettings;
  theme: ThemeMode;
  resolvedTheme: ResolvedTheme;
  onSelectTheme: (theme: ThemeMode) => void;
  onSave: (newSettings: AppSettings) => void;
  onShowToast: (message: string, type: 'success' | 'error') => void;
  onEngineUpdated?: () => void;
  onStartWalkthrough?: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  theme,
  resolvedTheme,
  onSelectTheme,
  onSave,
  onShowToast,
  onEngineUpdated,
  onStartWalkthrough
}) => {
  const { language, setLanguage, t } = useLanguage();
  const cs = CUSTOM_SETTINGS_I18N[language] || CUSTOM_SETTINGS_I18N.en;

  const initialSpeed = parseSpeedLimit(settings.speedLimit);
  const [isSpeedUnlimited, setIsSpeedUnlimited] = useState(initialSpeed.isUnlimited);
  const [speedAmount, setSpeedAmount] = useState(initialSpeed.amount);
  const [speedUnit, setSpeedUnit] = useState<SpeedUnit>(initialSpeed.unit);
  const [isUpdatingEngine, setIsUpdatingEngine] = useState(false);

  useEffect(() => {
    const parsed = parseSpeedLimit(settings.speedLimit);
    setIsSpeedUnlimited(parsed.isUnlimited);
    if (!parsed.isUnlimited) {
      setSpeedAmount(parsed.amount);
      setSpeedUnit(parsed.unit);
    }
  }, [settings.speedLimit]);

  const downloadPath = settings.downloadPath || '';
  const concurrent = settings.maxConcurrentDownloads ?? 5;
  const embedMetadata = settings.embedMetadata ?? true;
  const resumePlayback: ResumePlaybackMode = settings.resumePlayback ?? 'non-music';
  const sponsorBlock: SponsorBlockMode = settings.sponsorBlock ?? 'off';
  const cookiesBrowser: CookiesBrowser = settings.cookiesBrowser ?? 'none';
  const cookiesFile: string = settings.cookiesFile ?? '';

  const [clearingLogins, setClearingLogins] = useState(false);
  const [loginsCleared, setLoginsCleared] = useState(false);
  const [testingCookieTarget, setTestingCookieTarget] = useState<'browser' | 'file' | null>(null);
  const [cookieTestResult, setCookieTestResult] = useState<CookieTestResult | null>(null);
  const [connectedSites, setConnectedSites] = useState<ConnectedSite[]>([]);
  const [signingInSiteDomain, setSigningInSiteDomain] = useState<string | null>(null);

  const refreshConnectedSites = async (
    nextBrowser: string = cookiesBrowser,
    nextFile: string = cookiesFile
  ) => {
    const status = await PlatformService.getConnectedSites({
      cookiesBrowser: nextBrowser,
      cookiesFile: nextFile,
    }).catch(() => ({
      sites: [] as ConnectedSite[],
    }));
    setConnectedSites(status.sites);
  };

  useEffect(() => {
    if (PlatformService.getPlatform() === 'tauri') {
      void refreshConnectedSites(cookiesBrowser, cookiesFile);
    }
  }, [cookiesBrowser, cookiesFile]);
  const [activeCustomColorKey, setActiveCustomColorKey] =
    useState<keyof CustomThemeConfig | null>(() => persistedActiveCustomColorKey);
  const [savedThemeName, setSavedThemeName] = useState('');
  const selectCustomColorKey = (next: keyof CustomThemeConfig | null) => {
    persistedActiveCustomColorKey = next;
    setActiveCustomColorKey(next);
  };
  const customTheme = sanitizeCustomTheme(settings.customTheme);
  const savedCustomThemes = sanitizeSavedCustomThemes(settings.savedCustomThemes);
  const isLight =
    resolvedTheme === 'light' ||
    resolvedTheme === 'icecream' ||
    (resolvedTheme === 'custom' && isLightHexColor(customTheme.bgApp));

  useEffect(() => {
    setCookieTestResult(null);
  }, [cookiesBrowser, cookiesFile]);

  const handleTestCookies = async (target: 'browser' | 'file') => {
    if (testingCookieTarget) return;
    if (target === 'browser' && cookiesBrowser === 'none') {
      setCookieTestResult({
        ok: false,
        source: 'none',
        message: t.settings.cookiesTestNone
      });
      return;
    }
    if (target === 'file' && !cookiesFile.trim()) {
      setCookieTestResult({
        ok: false,
        source: 'none',
        message: t.settings.cookiesTestNone
      });
      return;
    }
    setTestingCookieTarget(target);
    setCookieTestResult(null);
    try {
      const result =
        target === 'browser'
          ? await PlatformService.testCookies(cookiesBrowser, undefined)
          : await PlatformService.testCookies(undefined, cookiesFile);
      setCookieTestResult(result);
    } catch (err) {
      setCookieTestResult({
        ok: false,
        source: target === 'file' ? 'file' : cookiesBrowser,
        message: err instanceof Error ? err.message : String(err)
      });
    } finally {
      setTestingCookieTarget(null);
    }
  };

  const savePatch = (patch: Partial<AppSettings>) => {
    onSave({
      ...settings,
      language,
      theme,
      ...patch
    });
  };

  const handleUpdateEngine = async () => {
    if (isUpdatingEngine) return;
    setIsUpdatingEngine(true);
    try {
      const msg = await PlatformService.updateEngine();
      onEngineUpdated?.();
      onShowToast(msg || t.settings.engineUpdatedToast, 'success');
    } catch (err: unknown) {
      const msg =
        typeof err === 'string'
          ? err
          : err && typeof err === 'object' && 'message' in err && typeof (err as { message?: unknown }).message === 'string'
            ? (err as { message: string }).message
            : t.settings.engineUpdateErrorToast;
      onShowToast(msg || t.settings.engineUpdateErrorToast, 'error');
    } finally {
      setIsUpdatingEngine(false);
    }
  };

  const handlePickFolder = async () => {
    const selected = await PlatformService.pickDownloadFolder(t.common.pickFolderTitle);
    if (selected) {
      savePatch({ downloadPath: selected });
    }
  };

  const themeLabelMap: Record<ResolvedTheme, string> = {
    light: t.settings.lightLabel,
    icecream: t.settings.icecreamLabel,
    dark: t.settings.darkLabel,
    oled: t.settings.oledLabel,
    midnight: t.settings.midnightLabel,
    forest: t.settings.forestLabel,
    amethyst: t.settings.amethystLabel,
    custom: cs.customThemeLabel,
  };
  const resolvedThemeLabel = themeLabelMap[resolvedTheme];
  const appearanceStatusText =
    theme === 'system'
      ? t.settings.appearanceSystemActive(resolvedThemeLabel)
      : theme === 'light'
        ? t.settings.appearanceLightActive
        : theme === 'dark'
          ? t.settings.appearanceDarkActive
          : t.settings.appearanceThemeActive(themeLabelMap[theme]);

  const themeOptions: { value: ThemeMode; label: string; icon: React.ReactNode }[] = [
    { value: 'light', label: t.settings.lightLabel, icon: <Sun className="w-3.5 h-3.5" /> },
    { value: 'icecream', label: t.settings.icecreamLabel, icon: <IceCreamCone className="w-3.5 h-3.5" /> },
    { value: 'dark', label: t.settings.darkLabel, icon: <Moon className="w-3.5 h-3.5" /> },
    { value: 'oled', label: t.settings.oledLabel, icon: <Eclipse className="w-3.5 h-3.5" /> },
    { value: 'midnight', label: t.settings.midnightLabel, icon: <Waves className="w-3.5 h-3.5" /> },
    { value: 'forest', label: t.settings.forestLabel, icon: <Trees className="w-3.5 h-3.5" /> },
    { value: 'amethyst', label: t.settings.amethystLabel, icon: <Gem className="w-3.5 h-3.5" /> },
    { value: 'custom', label: cs.customThemeLabel, icon: <Palette className="w-3.5 h-3.5" /> },
    { value: 'system', label: t.settings.systemLabel, icon: <Smartphone className="w-3.5 h-3.5" /> },
  ];

  const updateCustomColor = (key: keyof CustomThemeConfig, value: string) => {
    savePatch({
      theme: 'custom',
      customTheme: {
        ...customTheme,
        [key]: value,
      },
    });
  };

  const customColorFields: { key: keyof CustomThemeConfig; label: string; value: string }[] = [
    { key: 'bgApp', label: cs.customThemeBgLabel, value: customTheme.bgApp },
    { key: 'bgSurface', label: cs.customThemeSurfaceLabel, value: customTheme.bgSurface },
    { key: 'textPrimary', label: cs.customThemeTextLabel, value: customTheme.textPrimary },
    { key: 'accent', label: cs.customThemeAccentLabel, value: customTheme.accent },
  ];

  return (
    <div className="max-w-3xl mx-auto py-4 px-2 space-y-5 pb-20">
      {/* Apariencia y Tema */}
      <div data-walkthrough="settings-appearance" className="ws-panel p-5 space-y-3">
        <div>
          <div className="text-sm font-semibold">{t.settings.appearanceTitle}</div>
          <div className="text-xs text-slate-400">{appearanceStatusText}</div>
        </div>

        <SegmentedPills
          value={theme}
          options={themeOptions}
          onChange={onSelectTheme}
          wrap
          className="w-fit max-w-full"
          ariaLabel={t.settings.appearanceTitle}
        />

        {theme === 'custom' && (
          <div className="pt-3 border-t border-[var(--border-subtle)] space-y-3">
            {/* Existing themes as base */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-slate-400">
                  {cs.customThemeBaseLabel}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    savePatch({ theme: 'custom', customTheme: { ...DEFAULT_CUSTOM_THEME } })
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-[var(--border-subtle)] text-[11px] font-medium text-slate-300"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>{cs.customThemeResetBtn}</span>
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 py-0.5">
                {(
                  [
                    'light',
                    'icecream',
                    'dark',
                    'oled',
                    'midnight',
                    'forest',
                    'amethyst',
                  ] as const
                ).map((baseId) => {
                  const palette = BUILTIN_THEME_PALETTES[baseId];
                  return (
                    <button
                      key={baseId}
                      type="button"
                      onClick={() => savePatch({ theme: 'custom', customTheme: { ...palette } })}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.05] hover:bg-white/[0.1] border border-[var(--border-subtle)] text-[11px] font-medium flex-shrink-0 transition-colors"
                    >
                      <span
                        aria-hidden="true"
                        className="w-3 h-3 rounded-full border border-white/25 overflow-hidden flex flex-shrink-0"
                      >
                        <span className="w-1/2 h-full" style={{ backgroundColor: palette.bgApp }} />
                        <span className="w-1/2 h-full" style={{ backgroundColor: palette.accent }} />
                      </span>
                      <span>{themeLabelMap[baseId]}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Saved custom themes */}
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={savedThemeName}
                  maxLength={48}
                  onChange={(e) => setSavedThemeName(e.target.value)}
                  placeholder={cs.customThemeNamePlaceholder}
                  className="flex-1 min-w-0 px-3 py-1.5 rounded-lg bg-white/[0.04] border border-[var(--border-subtle)] text-xs focus:outline-none focus:border-rose-500/60"
                />
                <button
                  type="button"
                  onClick={() => {
                    const nextEntry: SavedCustomTheme = {
                      id: `ct-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                      name:
                        savedThemeName.trim() ||
                        `${cs.customThemeLabel} ${savedCustomThemes.length + 1}`,
                      theme: { ...customTheme },
                    };
                    savePatch({
                      theme: 'custom',
                      customTheme: { ...customTheme },
                      savedCustomThemes: [nextEntry, ...savedCustomThemes].slice(0, 24),
                    });
                    setSavedThemeName('');
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500 hover:bg-rose-600 text-white text-xs font-semibold flex-shrink-0 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{cs.customThemeSaveNewBtn}</span>
                </button>
              </div>

              {savedCustomThemes.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium text-slate-400">
                    {cs.customThemeSavedLabel}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 py-0.5">
                    {savedCustomThemes.map((entry) => (
                      <div
                        key={entry.id}
                        className="inline-flex items-center rounded-full bg-white/[0.05] border border-[var(--border-subtle)] flex-shrink-0 overflow-hidden"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            savePatch({ theme: 'custom', customTheme: { ...entry.theme } })
                          }
                          className="inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 hover:bg-white/[0.08] text-[11px] font-medium transition-colors"
                        >
                          <span
                            aria-hidden="true"
                            className="w-3 h-3 rounded-full border border-white/25 overflow-hidden flex flex-shrink-0"
                          >
                            <span
                              className="w-1/2 h-full"
                              style={{ backgroundColor: entry.theme.bgApp }}
                            />
                            <span
                              className="w-1/2 h-full"
                              style={{ backgroundColor: entry.theme.accent }}
                            />
                          </span>
                          <span className="max-w-[140px] truncate">{entry.name}</span>
                        </button>
                        <button
                          type="button"
                          aria-label={t.common.close}
                          onClick={() =>
                            savePatch({
                              savedCustomThemes: savedCustomThemes.filter((s) => s.id !== entry.id),
                            })
                          }
                          className="px-1.5 py-1 text-slate-400 hover:text-rose-400 hover:bg-white/[0.08] transition-colors"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {customColorFields.map((field) => {
                const isSelected = activeCustomColorKey === field.key;
                return (
                  <button
                    key={field.key}
                    type="button"
                    onClick={() => selectCustomColorKey(isSelected ? null : field.key)}
                    className={`flex items-center gap-2.5 px-3 py-2 rounded-xl border text-left transition-all ${
                      isSelected
                        ? 'bg-rose-500/15 border-rose-500/60 ring-1 ring-rose-500/40'
                        : 'bg-white/[0.04] border-[var(--border-subtle)] hover:bg-white/[0.07]'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="w-7 h-7 rounded-full border border-white/25 flex-shrink-0 shadow-inner"
                      style={{ backgroundColor: field.value }}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-medium truncate">{field.label}</div>
                      <div className="text-[10px] font-mono text-slate-400 uppercase">
                        {field.value}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {activeCustomColorKey && (() => {
              const activeField = customColorFields.find((f) => f.key === activeCustomColorKey);
              if (!activeField) return null;
              return (
                <CustomColorPicker
                  label={activeField.label}
                  value={activeField.value}
                  saveLabel={cs.customThemeSaveBtn}
                  onChange={(hex) => updateCustomColor(activeField.key, hex)}
                  onSave={() => selectCustomColorKey(null)}
                />
              );
            })()}
          </div>
        )}
      </div>

      {/* Idioma */}
      <div className="ws-panel p-5 space-y-3">
        <div className="flex items-center gap-2.5">
          <Languages className="w-4 h-4 text-rose-400 flex-shrink-0" />
          <div>
            <div className="text-sm font-semibold">{t.settings.languageTitle}</div>
            <div className="text-xs text-slate-400">{t.settings.languageSubtitle}</div>
          </div>
        </div>

        <SegmentedPills
          value={language}
          options={LANGUAGE_OPTIONS.map((opt) => ({ value: opt.id, label: opt.label }))}
          onChange={setLanguage}
          wrap
          className="w-fit max-w-full"
          ariaLabel={t.settings.languageTitle}
        />
      </div>

      {/* Carpeta de descargas */}
      <div className="ws-panel p-5 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Folder className="w-4 h-4 text-amber-400" />
          <span>{t.settings.folderSectionTitle}</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex-1 px-3 py-2 rounded-[7px] bg-white/[0.04] border border-white/[0.08] text-xs font-mono truncate">
            {downloadPath || t.settings.systemDownloadsFallback}
          </div>
          <button
            type="button"
            onClick={handlePickFolder}
            className="px-4 py-2 rounded-[7px] bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium transition-colors"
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
            <ThemedDropdown
              value={String(concurrent)}
              ariaLabel={t.settings.concurrentLabel}
              align="left"
              onChange={(val) => savePatch({ maxConcurrentDownloads: Number(val) })}
              options={[
                { value: '0', label: t.settings.unlimited },
                ...[1, 2, 3, 4, 5].map((n) => ({
                  value: String(n),
                  label: t.settings.concurrentOption(n)
                }))
              ]}
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs text-slate-400">{t.settings.speedLimitLabel}</label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const nextUnlimited = !isSpeedUnlimited;
                  setIsSpeedUnlimited(nextUnlimited);
                  savePatch({
                    speedLimit: serializeSpeedLimit(nextUnlimited, speedAmount, speedUnit)
                  });
                }}
                className={`px-3 py-2 rounded-[7px] text-xs font-medium border transition-colors flex-shrink-0 ${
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
                  const nextUnlimited = val.trim() === '';
                  setSpeedAmount(val);
                  setIsSpeedUnlimited(nextUnlimited);
                  savePatch({
                    speedLimit: serializeSpeedLimit(nextUnlimited, val, speedUnit)
                  });
                }}
                className="w-full min-w-0 px-3 py-2 rounded-[7px] bg-white/[0.04] border border-white/[0.08] text-xs focus:outline-none focus:border-rose-500/60"
              />
              <ThemedDropdown
                value={speedUnit}
                disabled={isSpeedUnlimited}
                ariaLabel={t.settings.speedLimitLabel}
                className="w-24 flex-shrink-0"
                onChange={(nextUnit) => {
                  setSpeedUnit(nextUnit);
                  savePatch({
                    speedLimit: serializeSpeedLimit(isSpeedUnlimited, speedAmount, nextUnit)
                  });
                }}
                options={[
                  { value: 'mb', label: 'MB/s' },
                  { value: 'kb', label: 'KB/s' }
                ]}
              />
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
              onChange={(e) => savePatch({ embedMetadata: e.target.checked })}
              className="w-4 h-4 accent-rose-500"
            />
          </label>
        </div>

        <div className="pt-2 border-t border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-4 h-4 text-emerald-400 flex-shrink-0" />
            <div>
              <div className="text-xs font-semibold">{t.settings.sponsorBlockTitle}</div>
              <div className="text-[11px] text-slate-400">{t.settings.sponsorBlockSubtitle}</div>
            </div>
          </div>
          <SegmentedPills
            value={sponsorBlock}
            wrap
            className="self-start sm:self-auto flex-shrink-0"
            ariaLabel={t.settings.sponsorBlockTitle}
            onChange={(val) => savePatch({ sponsorBlock: val })}
            options={[
              { value: 'off', label: t.settings.sponsorBlockOff },
              { value: 'sponsor', label: t.settings.sponsorBlockSponsor },
              { value: 'music', label: t.settings.sponsorBlockMusic },
              { value: 'all', label: t.settings.sponsorBlockAll }
            ]}
          />
        </div>

        <div className="pt-2 border-t border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Cookie className="w-4 h-4 text-amber-500 flex-shrink-0" />
            <div>
              <div className="text-xs font-semibold">{t.settings.cookiesBrowserTitle}</div>
              <div className="text-[11px] text-slate-400">{t.settings.cookiesBrowserSubtitle}</div>
            </div>
          </div>
          <div className="flex items-center gap-2 self-start sm:self-auto flex-shrink-0">
            <ThemedDropdown
              value={cookiesBrowser}
              ariaLabel={t.settings.cookiesBrowserTitle}
              className="min-w-[190px]"
              onChange={(val) => savePatch({ cookiesBrowser: val })}
              options={[
                { value: 'none', label: t.settings.cookiesBrowserNone },
                { value: 'chrome', label: 'Chrome' },
                { value: 'edge', label: 'Edge' },
                { value: 'firefox', label: t.settings.cookiesBrowserFirefoxRecommended },
                { value: 'brave', label: 'Brave' },
                { value: 'opera', label: 'Opera' }
              ]}
            />
            <button
              type="button"
              onClick={() => handleTestCookies('browser')}
              disabled={testingCookieTarget !== null}
              className={`px-3 py-2 rounded-[7px] border text-xs font-medium whitespace-nowrap transition-colors disabled:opacity-50 ${
                isLight
                  ? 'bg-amber-100 hover:bg-amber-200/80 border-amber-400/70 text-amber-950'
                  : 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-500/30 text-amber-200'
              }`}
            >
              {testingCookieTarget === 'browser' ? t.settings.cookiesTestingBtn : t.settings.cookiesTestBtn}
            </button>
          </div>
        </div>

        <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2">
          <div className="flex items-start gap-2.5">
            <Cookie className="w-4 h-4 text-amber-400 flex-shrink-0 mt-0.5" />
            <div>
              <div className="text-xs font-semibold">{t.settings.cookiesFileTitle}</div>
              <div className="text-[11px] text-slate-400">{t.settings.cookiesFileSubtitle}</div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={cookiesFile}
              onChange={(e) => savePatch({ cookiesFile: e.target.value })}
              placeholder={t.settings.cookiesFilePlaceholder}
              className="flex-1 min-w-0 px-3 py-2 rounded-[7px] bg-white/[0.04] border border-white/[0.08] text-xs font-mono focus:outline-none focus:border-rose-500/60"
            />
            <button
              type="button"
              onClick={async () => {
                const picked = await PlatformService.pickCookiesFile(t.settings.cookiesFileTitle);
                if (picked) savePatch({ cookiesFile: picked });
              }}
              className="px-3 py-2 rounded-[7px] bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-xs font-medium whitespace-nowrap transition-colors"
            >
              {t.settings.cookiesFilePickBtn}
            </button>
            {cookiesFile && (
              <button
                type="button"
                onClick={() => savePatch({ cookiesFile: '' })}
                title={t.common.close}
                aria-label={t.common.close}
                className="p-2 rounded-[7px] bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.08] text-slate-400 hover:text-white transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => handleTestCookies('file')}
              disabled={testingCookieTarget !== null}
              className={`px-3 py-2 rounded-[7px] border text-xs font-medium whitespace-nowrap transition-colors disabled:opacity-50 ${
                isLight
                  ? 'bg-amber-100 hover:bg-amber-200/80 border-amber-400/70 text-amber-950'
                  : 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-500/30 text-amber-200'
              }`}
            >
              {testingCookieTarget === 'file' ? t.settings.cookiesTestingBtn : t.settings.cookiesTestBtn}
            </button>
          </div>
          {cookieTestResult && (
            <div
              className={`flex items-start gap-2 px-3 py-2 rounded-[7px] border text-[11px] whitespace-pre-wrap ${
                cookieTestResult.ok
                  ? isLight
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                    : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : isLight
                    ? 'bg-rose-50 border-rose-300 text-rose-900'
                    : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
              }`}
            >
              {cookieTestResult.ok ? (
                <CheckCircle2 className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
              )}
              <span>
                {cookieTestResult.ok
                  ? `${t.settings.cookiesTestOk} (${cookieTestResult.source})`
                  : cookieTestResult.message}
              </span>
            </div>
          )}
        </div>

        {PlatformService.getPlatform() === 'tauri' && (
          <div className="pt-3 border-t border-white/[0.06] space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold">{cs.connectedSitesTitle}</div>
                <div className="text-[11px] text-slate-400">{cs.connectedSitesHint}</div>
              </div>
              {!connectedSites.some((s) => s.domain === 'youtube.com' || s.source === 'browser') && (
                <button
                  type="button"
                  disabled={signingInSiteDomain !== null}
                  onClick={async () => {
                    setSigningInSiteDomain('youtube.com');
                    try {
                      await PlatformService.signInSite(
                        'https://accounts.google.com/ServiceLogin?service=youtube',
                        'youtube.com'
                      );
                      await refreshConnectedSites();
                      const refreshed = await PlatformService.getConnectedSites({
                        cookiesBrowser,
                        cookiesFile,
                      });
                      setConnectedSites(refreshed.sites);
                      if (refreshed.sites.some((s) => s.domain === 'youtube.com')) {
                        onShowToast(cs.siteSignedInToast('YouTube'), 'success');
                      }
                    } catch (err) {
                      onShowToast(localizeAppError(err, language), 'error');
                    } finally {
                      setSigningInSiteDomain(null);
                    }
                  }}
                  className="px-3 py-1.5 rounded-[7px] bg-rose-500 hover:bg-rose-600 text-white text-xs font-semibold self-start sm:self-auto flex-shrink-0 transition-colors disabled:opacity-50"
                >
                  {signingInSiteDomain === 'youtube.com' ? '…' : cs.youtubeSignInBtn}
                </button>
              )}
            </div>

            {connectedSites.length === 0 ? (
              <div className="text-[11px] text-slate-400 px-3 py-2 rounded-[7px] bg-white/[0.03] border border-[var(--border-subtle)]">
                {cs.connectedSitesEmpty}
              </div>
            ) : (
              <div className="divide-y divide-[var(--border-subtle)] rounded-[7px] border border-[var(--border-subtle)] bg-white/[0.02] overflow-hidden">
                {connectedSites.map((site) => {
                  const source = site.source ?? 'app';
                  if (source === 'browser') {
                    return (
                      <div
                        key={site.domain}
                        className="flex items-center justify-between gap-2 px-3 py-2"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold truncate">{site.label}</div>
                          <div className="text-[10px] text-slate-400 truncate">
                            {cs.browserCookiesSourceDesc}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            savePatch({ cookiesBrowser: 'none' });
                            onShowToast(cs.siteSignedOutToast(site.label), 'success');
                          }}
                          className="px-2.5 py-1 rounded-[6px] bg-white/[0.04] hover:bg-rose-500/15 border border-[var(--border-subtle)] text-[11px] font-medium text-slate-300 hover:text-rose-300 flex-shrink-0"
                        >
                          {cs.browserDisconnectBtn}
                        </button>
                      </div>
                    );
                  }
                  if (source === 'file') {
                    return (
                      <div
                        key={`file:${site.domain}`}
                        className="flex items-center justify-between gap-2 px-3 py-2"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold truncate">{site.label}</div>
                          <div className="text-[10px] text-slate-400 truncate">
                            {site.domain} · {cs.fileCookiesSourceBadge}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            savePatch({ cookiesFile: '' });
                            onShowToast(cs.siteSignedOutToast(site.label), 'success');
                          }}
                          className="px-2.5 py-1 rounded-[6px] bg-white/[0.04] hover:bg-rose-500/15 border border-[var(--border-subtle)] text-[11px] font-medium text-slate-300 hover:text-rose-300 flex-shrink-0"
                        >
                          {cs.browserDisconnectBtn}
                        </button>
                      </div>
                    );
                  }
                  const loginUrl =
                    site.domain === 'youtube.com'
                      ? 'https://accounts.google.com/ServiceLogin?service=youtube'
                      : site.domain === 'tiktok.com'
                        ? 'https://www.tiktok.com/login'
                        : site.domain === 'instagram.com'
                          ? 'https://www.instagram.com/accounts/login/'
                          : site.domain === 'x.com'
                            ? 'https://x.com/i/flow/login'
                            : `https://${site.domain}/`;
                  const isBusy = signingInSiteDomain === site.domain;
                  return (
                    <div
                      key={site.domain}
                      className="flex items-center justify-between gap-2 px-3 py-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate">{site.label}</div>
                        <div className="text-[10px] text-slate-400 truncate">
                          {site.domain} · {new Date(site.updatedAtMs).toLocaleDateString()}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 flex-shrink-0">
                        <button
                          type="button"
                          disabled={signingInSiteDomain !== null}
                          onClick={async () => {
                            setSigningInSiteDomain(site.domain);
                            try {
                              await PlatformService.signInSite(loginUrl, site.domain);
                              await refreshConnectedSites();
                              onShowToast(cs.siteSignedInToast(site.label), 'success');
                            } catch (err) {
                              onShowToast(localizeAppError(err, language), 'error');
                            } finally {
                              setSigningInSiteDomain(null);
                            }
                          }}
                          className="px-2.5 py-1 rounded-[6px] bg-white/[0.06] hover:bg-white/[0.1] border border-[var(--border-subtle)] text-[11px] font-medium disabled:opacity-50"
                        >
                          {isBusy ? '…' : cs.youtubeRefreshBtn}
                        </button>
                        <button
                          type="button"
                          disabled={signingInSiteDomain !== null}
                          onClick={async () => {
                            await PlatformService.signOutSite(site.domain);
                            await refreshConnectedSites();
                            onShowToast(cs.siteSignedOutToast(site.label), 'success');
                          }}
                          className="px-2.5 py-1 rounded-[6px] bg-white/[0.04] hover:bg-rose-500/15 border border-[var(--border-subtle)] text-[11px] font-medium text-slate-300 hover:text-rose-300"
                        >
                          {cs.youtubeSignOutBtn}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {PlatformService.getPlatform() === 'tauri' && (
          <div className="pt-3 border-t border-white/[0.06] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="text-xs font-semibold">{t.settings.clearWebviewLoginsTitle}</div>
              <div className="text-[11px] text-slate-400">{t.settings.clearWebviewLoginsSubtitle}</div>
            </div>
            <button
              type="button"
              disabled={clearingLogins}
              onClick={async () => {
                setClearingLogins(true);
                setLoginsCleared(false);
                try {
                  await PlatformService.clearWebviewLogins();
                  await refreshConnectedSites();
                  setLoginsCleared(true);
                  setTimeout(() => setLoginsCleared(false), 3000);
                } finally {
                  setClearingLogins(false);
                }
              }}
              className="px-3 py-1.5 rounded-[7px] bg-white/[0.05] hover:bg-rose-500/15 border border-white/[0.08] hover:border-rose-500/35 text-xs font-medium text-slate-200 hover:text-rose-200 flex items-center gap-1.5 self-start sm:self-auto flex-shrink-0 transition-colors disabled:opacity-50"
            >
              {loginsCleared ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                  <span className="text-emerald-300">{t.settings.clearWebviewLoginsDone}</span>
                </>
              ) : (
                <>
                  <Trash2 className="w-3.5 h-3.5 text-rose-400" />
                  <span>{t.settings.clearWebviewLoginsBtn}</span>
                </>
              )}
            </button>
          </div>
        )}
      </div>

      {/* Reproducción */}
      <div className="ws-panel p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <PlayCircle className="w-4 h-4 text-rose-400 flex-shrink-0" />
          <div>
            <div className="text-sm font-semibold">{t.settings.resumePlaybackTitle}</div>
            <div className="text-xs text-slate-400">{t.settings.resumePlaybackSubtitle}</div>
          </div>
        </div>

        <SegmentedPills
          value={resumePlayback}
          className="self-start sm:self-auto flex-shrink-0"
          buttonClassName="px-3 py-1.5"
          ariaLabel={t.settings.resumePlaybackTitle}
          onChange={(val) => savePatch({ resumePlayback: val })}
          options={[
            { value: 'off', label: t.settings.resumeOff },
            { value: 'non-music', label: t.settings.resumeNonMusic },
            { value: 'on', label: t.settings.resumeOn }
          ]}
        />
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
          className="px-4 py-2 rounded-[7px] bg-white/[0.06] hover:bg-white/[0.12] border border-[var(--border-subtle)] text-xs font-medium flex items-center gap-2 transition-colors disabled:opacity-50 flex-shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isUpdatingEngine ? 'animate-spin' : ''}`} />
          <span>{isUpdatingEngine ? t.settings.updatingEngine : t.settings.updateEngine}</span>
        </button>
      </div>

      {onStartWalkthrough && (
        <div
          data-walkthrough="settings-walkthrough"
          className="ws-panel p-5 flex items-center justify-between gap-4"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Compass className="w-4 h-4 text-rose-400 flex-shrink-0" />
            <div className="min-w-0">
              <div className="text-sm font-semibold">{cs.walkthroughSettingsTitle}</div>
              <div className="text-xs text-slate-400">{cs.walkthroughSettingsDesc}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={onStartWalkthrough}
            className="px-4 py-2 rounded-[7px] bg-white/[0.06] hover:bg-white/[0.12] border border-[var(--border-subtle)] text-xs font-medium flex items-center gap-2 transition-colors flex-shrink-0"
          >
            <Compass className="w-3.5 h-3.5 text-rose-400" />
            <span>{cs.walkthroughStartBtn}</span>
          </button>
        </div>
      )}

      <div className="flex items-center justify-center gap-1.5 text-xs text-slate-400 pt-1">
        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
        <span>{t.settings.autoSavedHint}</span>
      </div>
    </div>
  );
};
