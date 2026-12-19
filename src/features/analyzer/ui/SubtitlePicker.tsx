import React from 'react';
import { useLanguage } from '../../../app/providers/LanguageContext';
import { formatSubtitleLanguageName } from '../../player/domain/subtitleStyle';
import { TitleTooltip } from '../../../shared/ui/TitleTooltip';

export const PLAYLIST_COMMON_SUB_LANGS = ['en', 'es', 'ko', 'ja', 'pt', 'fr', 'de', 'zh'];

interface SingleSubtitlePickerProps {
  mode: 'single';
  availableSubtitles: string[];
  selectedLangs: string[];
  onChange: (nextLangs: string[]) => void;
}

interface PlaylistSubtitlePickerProps {
  mode: 'playlist';
  subMode: 'none' | 'all' | 'custom';
  selectedLangs: string[];
  onChange: (nextMode: 'none' | 'all' | 'custom', nextLangs: string[]) => void;
}

export type SubtitlePickerProps = SingleSubtitlePickerProps | PlaylistSubtitlePickerProps;

export const SubtitlePicker: React.FC<SubtitlePickerProps> = React.memo((props) => {
  const { t, language } = useLanguage();

  if (props.mode === 'single') {
    const { availableSubtitles, selectedLangs, onChange } = props;
    if (availableSubtitles.length === 0) return null;

    return (
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <label className="text-xs font-semibold text-slate-300">
            {t.analyzer.subtitlesLabel}
            {selectedLangs.length > 0 && (
              <span className="ml-1.5 text-[10px] font-mono px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300">
                {selectedLangs.length}
              </span>
            )}
          </label>
          <div className="flex items-center gap-2.5">
            {selectedLangs.length < availableSubtitles.length && (
              <button
                type="button"
                onClick={() => onChange([...availableSubtitles])}
                className="text-[11px] text-rose-400 hover:text-rose-300 font-medium transition-colors"
              >
                {t.analyzer.subtitlesSelectAll}
              </button>
            )}
            {selectedLangs.length > 0 && (
              <button
                type="button"
                onClick={() => onChange([])}
                className="text-[11px] text-slate-400 hover:text-white transition-colors"
              >
                {t.analyzer.subtitlesNone}
              </button>
            )}
          </div>
        </div>
        <div className="max-h-32 overflow-y-auto flex flex-wrap gap-1.5 p-2 rounded-xl bg-white/[0.03] border border-white/[0.06]">
          {availableSubtitles.map((lang) => {
            const active = selectedLangs.includes(lang);
            const langLabel = formatSubtitleLanguageName(lang, language);
            return (
              <TitleTooltip key={lang} text={langLabel}>
                <button
                  type="button"
                  aria-label={`${langLabel} (${lang})`}
                  onClick={() =>
                    onChange(
                      active ? selectedLangs.filter((l) => l !== lang) : [...selectedLangs, lang]
                    )
                  }
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-mono transition-colors border ${
                    active
                      ? 'bg-rose-500/25 border-rose-500/50 text-white font-semibold'
                      : 'bg-white/[0.04] hover:bg-white/[0.09] border-white/[0.06] text-slate-300'
                  }`}
                >
                  {lang}
                </button>
              </TitleTooltip>
            );
          })}
        </div>
      </div>
    );
  }

  const { subMode, selectedLangs, onChange } = props;
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-300">
          {t.analyzer.subtitlesLabel}
          {subMode === 'all' ? (
            <span className="ml-1.5 text-[10px] font-mono px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300">
              {t.analyzer.playlistSubtitlesAll}
            </span>
          ) : selectedLangs.length > 0 ? (
            <span className="ml-1.5 text-[10px] font-mono px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300">
              {selectedLangs.length}
            </span>
          ) : null}
        </span>
        {subMode !== 'none' && (
          <button
            type="button"
            onClick={() => onChange('none', [])}
            className="text-[11px] text-slate-400 hover:text-white transition-colors"
          >
            {t.analyzer.subtitlesNone}
          </button>
        )}
      </div>
      <div className="flex flex-wrap gap-1.5 p-2 rounded-xl bg-white/[0.03] border border-white/[0.06]">
        <button
          type="button"
          onClick={() => onChange(subMode === 'all' ? 'none' : 'all', [])}
          className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors border ${
            subMode === 'all'
              ? 'bg-rose-500/25 border-rose-500/50 text-white font-semibold'
              : 'bg-white/[0.04] hover:bg-white/[0.09] border-white/[0.06] text-slate-300'
          }`}
        >
          {t.analyzer.playlistSubtitlesAll}
        </button>
        {PLAYLIST_COMMON_SUB_LANGS.map((lang) => {
          const active = subMode === 'custom' && selectedLangs.includes(lang);
          const langLabel = formatSubtitleLanguageName(lang, language);
          return (
            <TitleTooltip key={lang} text={langLabel}>
              <button
                type="button"
                aria-label={`${langLabel} (${lang})`}
                onClick={() => {
                  const next = active
                    ? selectedLangs.filter((l) => l !== lang)
                    : [...selectedLangs, lang];
                  onChange(next.length > 0 ? 'custom' : 'none', next);
                }}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-mono transition-colors border ${
                  active
                    ? 'bg-rose-500/25 border-rose-500/50 text-white font-semibold'
                    : 'bg-white/[0.04] hover:bg-white/[0.09] border-white/[0.06] text-slate-300'
                }`}
              >
                {lang}
              </button>
            </TitleTooltip>
          );
        })}
      </div>
    </div>
  );
});
