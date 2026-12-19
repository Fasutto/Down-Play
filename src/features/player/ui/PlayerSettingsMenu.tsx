import React from 'react';
import { Settings, Subtitles, Gauge, ChevronLeft, ChevronRight, Check } from 'lucide-react';
import { useLanguage } from '../../../app/providers/LanguageContext';
import { SidecarSubtitle } from '../../../infrastructure/platform/platform';
import {
  SubtitleStyleConfig,
  DEFAULT_SUBTITLE_STYLE,
  SUB_COLOR_OPTIONS,
  SUB_FONT_FAMILY_OPTIONS,
  SUB_FONT_SIZE_OPTIONS,
  SUB_OPACITY_OPTIONS,
  SUB_FONT_OPACITY_OPTIONS,
  SUB_EDGE_OPTIONS,
  formatSubtitleLangLabel
} from '../domain/subtitleStyle';

export type SettingsMenuView =
  | null
  | 'main'
  | 'subtitles'
  | 'speed'
  | 'sub-options'
  | 'sub-opt:fontFamily'
  | 'sub-opt:fontColor'
  | 'sub-opt:fontSize'
  | 'sub-opt:bgColor'
  | 'sub-opt:bgOpacity'
  | 'sub-opt:windowColor'
  | 'sub-opt:windowOpacity'
  | 'sub-opt:edgeStyle'
  | 'sub-opt:fontOpacity';

interface PlayerSettingsMenuProps {
  settingsView: SettingsMenuView;
  setSettingsView: React.Dispatch<React.SetStateAction<SettingsMenuView>>;
  isAudio: boolean;
  availableSubs: SidecarSubtitle[];
  selectedSubLang: string;
  onSelectSubtitle: (lang: string) => void;
  playbackRate: number;
  speedOptions: readonly number[];
  onChangeSpeed: (rate: number) => void;
  videoResolution: string;
  subtitleStyle: SubtitleStyleConfig;
  onUpdateSubtitleStyle: (patch: Partial<SubtitleStyleConfig>) => void;
  onResetSubtitleStyle: () => void;
}

export const PlayerSettingsMenu: React.FC<PlayerSettingsMenuProps> = React.memo(({
  settingsView,
  setSettingsView,
  isAudio,
  availableSubs,
  selectedSubLang,
  onSelectSubtitle,
  playbackRate,
  speedOptions,
  onChangeSpeed,
  videoResolution,
  subtitleStyle,
  onUpdateSubtitleStyle,
  onResetSubtitleStyle
}) => {
  const { t } = useLanguage();

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setSettingsView((v) => (v === null ? 'main' : null))}
        className={`w-9 h-8 rounded-lg flex items-center justify-center transition-all border ${
          settingsView !== null
            ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
            : 'bg-white/5 hover:bg-white/15 text-slate-300 hover:text-white border-white/5'
        }`}
        title={t.player.settingsTitle}
        aria-label={t.player.settingsTitle}
      >
        <Settings className={`w-4 h-4 transition-transform duration-200 ${settingsView !== null ? 'rotate-45' : ''}`} />
      </button>

      {settingsView !== null && (
        <div className="absolute bottom-11 right-0 w-72 bg-[#101726]/95 border border-white/15 rounded-xl shadow-2xl backdrop-blur-xl z-50 overflow-hidden text-xs text-white">
          {settingsView === 'main' && (
            <div className="py-1.5">
              {!isAudio && (
                <button
                  type="button"
                  onClick={() => setSettingsView('subtitles')}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between hover:bg-white/10 transition-colors"
                >
                  <span className="flex items-center gap-2.5 font-medium">
                    <Subtitles className="w-4 h-4 text-slate-300" />
                    <span>{t.player.subtitlesMenuLabel}</span>
                  </span>
                  <span className="flex items-center gap-1 text-slate-300">
                    <span className="truncate max-w-[100px]">
                      {selectedSubLang ? formatSubtitleLangLabel(selectedSubLang) : t.player.ccOff}
                    </span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setSettingsView('speed')}
                className="w-full px-3.5 py-2.5 flex items-center justify-between hover:bg-white/10 transition-colors"
              >
                <span className="flex items-center gap-2.5 font-medium">
                  <Gauge className="w-4 h-4 text-slate-300" />
                  <span>{t.player.speedMenuLabel}</span>
                </span>
                <span className="flex items-center gap-1 text-slate-300">
                  <span>{playbackRate === 1 ? t.player.normalSpeed : `${playbackRate}x`}</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </span>
              </button>
              {!isAudio && (
                <div className="w-full px-3.5 py-2.5 flex items-center justify-between text-slate-300">
                  <span className="font-medium text-white">{t.player.qualityMenuLabel}</span>
                  <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-white/10 text-white">
                    {videoResolution || t.player.qualityAuto}
                  </span>
                </div>
              )}
            </div>
          )}

          {settingsView === 'subtitles' && (
            <div>
              <div className="px-3 py-2.5 border-b border-white/10 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setSettingsView('main')}
                  className="flex items-center gap-1.5 font-semibold hover:text-rose-300 transition-colors"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span>{t.player.subtitlesMenuLabel}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSettingsView('sub-options')}
                  className="text-[11px] underline text-slate-300 hover:text-white transition-colors"
                >
                  {t.player.subOptionsBtn}
                </button>
              </div>
              <div className="py-1 max-h-60 overflow-y-auto">
                <button
                  type="button"
                  onClick={() => {
                    onSelectSubtitle('');
                    setSettingsView(null);
                  }}
                  className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-white/10 transition-colors text-left"
                >
                  <Check className={`w-3.5 h-3.5 ${!selectedSubLang ? 'opacity-100 text-rose-400' : 'opacity-0'}`} />
                  <span>{t.player.ccOff}</span>
                </button>
                {availableSubs.length === 0 ? (
                  <div className="px-3.5 py-2 text-[11px] text-slate-400">{t.player.subNoTracks}</div>
                ) : (
                  availableSubs.map((sub) => (
                    <button
                      key={sub.lang}
                      type="button"
                      onClick={() => {
                        onSelectSubtitle(sub.lang);
                        setSettingsView(null);
                      }}
                      className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-white/10 transition-colors text-left"
                    >
                      <Check className={`w-3.5 h-3.5 ${selectedSubLang === sub.lang ? 'opacity-100 text-rose-400' : 'opacity-0'}`} />
                      <span>{formatSubtitleLangLabel(sub.lang)}</span>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}

          {settingsView === 'speed' && (
            <div>
              <div className="px-3 py-2.5 border-b border-white/10 flex items-center">
                <button
                  type="button"
                  onClick={() => setSettingsView('main')}
                  className="flex items-center gap-1.5 font-semibold hover:text-rose-300 transition-colors"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span>{t.player.speedMenuLabel}</span>
                </button>
              </div>
              <div className="py-1 max-h-60 overflow-y-auto">
                {speedOptions.map((rate) => (
                  <button
                    key={rate}
                    type="button"
                    onClick={() => onChangeSpeed(rate)}
                    className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-white/10 transition-colors text-left"
                  >
                    <Check className={`w-3.5 h-3.5 ${playbackRate === rate ? 'opacity-100 text-rose-400' : 'opacity-0'}`} />
                    <span>{rate === 1 ? t.player.normalSpeed : `${rate}x`}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {settingsView === 'sub-options' && (
            <div>
              <div className="px-3 py-2.5 border-b border-white/10 flex items-center">
                <button
                  type="button"
                  onClick={() => setSettingsView('subtitles')}
                  className="flex items-center gap-1.5 font-semibold hover:text-rose-300 transition-colors"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span>{t.player.subOptionsBtn}</span>
                </button>
              </div>
              <div className="py-1 max-h-64 overflow-y-auto">
                {(
                  [
                    ['sub-opt:fontFamily', t.player.subFontFamily, t.player.subValueLabels[subtitleStyle.fontFamily] || SUB_FONT_FAMILY_OPTIONS.find((o) => o.value === subtitleStyle.fontFamily)?.label],
                    ['sub-opt:fontColor', t.player.subFontColor, t.player.subValueLabels[subtitleStyle.fontColor] || SUB_COLOR_OPTIONS.find((o) => o.value === subtitleStyle.fontColor)?.label],
                    ['sub-opt:fontSize', t.player.subFontSize, `${subtitleStyle.fontSize}%`],
                    ['sub-opt:bgColor', t.player.subBgColor, t.player.subValueLabels[subtitleStyle.bgColor] || SUB_COLOR_OPTIONS.find((o) => o.value === subtitleStyle.bgColor)?.label],
                    ['sub-opt:bgOpacity', t.player.subBgOpacity, `${subtitleStyle.bgOpacity}%`],
                    ['sub-opt:windowColor', t.player.subWindowColor, t.player.subValueLabels[subtitleStyle.windowColor] || SUB_COLOR_OPTIONS.find((o) => o.value === subtitleStyle.windowColor)?.label],
                    ['sub-opt:windowOpacity', t.player.subWindowOpacity, `${subtitleStyle.windowOpacity}%`],
                    ['sub-opt:edgeStyle', t.player.subEdgeStyle, t.player.subValueLabels[subtitleStyle.edgeStyle] || SUB_EDGE_OPTIONS.find((o) => o.value === subtitleStyle.edgeStyle)?.label],
                    ['sub-opt:fontOpacity', t.player.subFontOpacity, `${subtitleStyle.fontOpacity}%`]
                  ] as [SettingsMenuView, string, string | undefined][]
                ).map(([viewKey, label, val]) => (
                  <button
                    key={String(viewKey)}
                    type="button"
                    onClick={() => setSettingsView(viewKey)}
                    className="w-full px-3.5 py-2 flex items-center justify-between hover:bg-white/10 transition-colors text-left"
                  >
                    <span>{label}</span>
                    <span className="flex items-center gap-1 text-slate-300">
                      <span className="truncate max-w-[110px]">{val}</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </span>
                  </button>
                ))}
                <button
                  type="button"
                  onClick={onResetSubtitleStyle}
                  className="w-full px-3.5 py-2 text-left text-rose-300 hover:bg-white/10 transition-colors border-t border-white/10 mt-1"
                >
                  {t.player.subReset}
                </button>
              </div>
            </div>
          )}

          {settingsView.startsWith('sub-opt:') && (() => {
            const key = settingsView.slice('sub-opt:'.length) as keyof SubtitleStyleConfig;
            const titleMap: Record<string, string> = {
              fontFamily: t.player.subFontFamily,
              fontColor: t.player.subFontColor,
              fontSize: t.player.subFontSize,
              bgColor: t.player.subBgColor,
              bgOpacity: t.player.subBgOpacity,
              windowColor: t.player.subWindowColor,
              windowOpacity: t.player.subWindowOpacity,
              edgeStyle: t.player.subEdgeStyle,
              fontOpacity: t.player.subFontOpacity
            };
            const items: { value: string | number; label: string }[] =
              key === 'fontFamily'
                ? SUB_FONT_FAMILY_OPTIONS.map((o) => ({ value: o.value, label: t.player.subValueLabels[o.value] || o.label }))
                : key === 'fontColor' || key === 'bgColor' || key === 'windowColor'
                  ? SUB_COLOR_OPTIONS.map((o) => ({ value: o.value, label: t.player.subValueLabels[o.value] || o.label }))
                  : key === 'fontSize'
                    ? SUB_FONT_SIZE_OPTIONS.map((v) => ({ value: v, label: `${v}%` }))
                    : key === 'bgOpacity' || key === 'windowOpacity'
                      ? SUB_OPACITY_OPTIONS.map((v) => ({ value: v, label: `${v}%` }))
                      : key === 'fontOpacity'
                        ? SUB_FONT_OPACITY_OPTIONS.map((v) => ({ value: v, label: `${v}%` }))
                        : SUB_EDGE_OPTIONS.map((o) => ({ value: o.value, label: t.player.subValueLabels[o.value] || o.label }));
            return (
              <div>
                <div className="px-3 py-2.5 border-b border-white/10 flex items-center">
                  <button
                    type="button"
                    onClick={() => setSettingsView('sub-options')}
                    className="flex items-center gap-1.5 font-semibold hover:text-rose-300 transition-colors"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    <span>{titleMap[key]}</span>
                  </button>
                </div>
                <div className="py-1 max-h-60 overflow-y-auto">
                  {items.map((opt) => (
                    <button
                      key={String(opt.value)}
                      type="button"
                      onClick={() => {
                        onUpdateSubtitleStyle({ [key]: opt.value } as Partial<SubtitleStyleConfig>);
                        setSettingsView('sub-options');
                      }}
                      className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-white/10 transition-colors text-left"
                    >
                      <Check className={`w-3.5 h-3.5 ${subtitleStyle[key] === opt.value ? 'opacity-100 text-rose-400' : 'opacity-0'}`} />
                      <span>{opt.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );
});

export { DEFAULT_SUBTITLE_STYLE };
