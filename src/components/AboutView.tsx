import React from 'react';
import {
  Code2,
  ExternalLink,
  Cpu,
  Layers,
  Atom,
  FileCode2,
  Palette
} from 'lucide-react';
import { PlatformService } from '../services/platform';
import { useLanguage } from '../i18n/LanguageContext';

export const AboutView: React.FC = () => {
  const { t } = useLanguage();

  const technologies = [
    {
      name: 'Rust',
      description: t.about.techDescriptions.rust,
      icon: Cpu,
      color: 'text-orange-400',
      url: 'https://www.rust-lang.org/'
    },
    {
      name: 'Tauri',
      description: t.about.techDescriptions.tauri,
      icon: Layers,
      color: 'text-amber-400',
      url: 'https://v2.tauri.app/'
    },
    {
      name: 'React',
      description: t.about.techDescriptions.react,
      icon: Atom,
      color: 'text-sky-400',
      url: 'https://react.dev/'
    },
    {
      name: 'TypeScript',
      description: t.about.techDescriptions.typescript,
      icon: FileCode2,
      color: 'text-blue-400',
      url: 'https://www.typescriptlang.org/'
    },
    {
      name: 'Tailwind CSS',
      description: t.about.techDescriptions.tailwind,
      icon: Palette,
      color: 'text-emerald-400',
      url: 'https://tailwindcss.com/'
    }
  ];

  return (
    <div className="max-w-2xl mx-auto py-8 px-4 space-y-6">
      <div className="ws-panel p-8 text-center space-y-4">
        <div className="w-20 h-20 mx-auto rounded-2xl flex items-center justify-center">
          <img src="/logo.png" alt="Down-Play" className="w-full h-full object-contain drop-shadow-md" />
        </div>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Down-Play</h1>
          <p className="text-xs font-mono text-slate-400 mt-1">{t.about.version}</p>
        </div>
        <p className="text-sm text-slate-400 max-w-lg mx-auto leading-relaxed">
          {t.about.descriptionPrefix}{' '}
          <span className="text-slate-200 font-medium">
            YouTube, TikTok, Instagram, Facebook, X (Twitter), Twitch
          </span>{' '}
          {t.about.descriptionSuffix}
        </p>
      </div>

      <div className="ws-panel p-6 space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Code2 className="w-4 h-4 text-violet-400" />
          <span>{t.about.technologies}</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {technologies.map((tech) => {
            const Icon = tech.icon;
            return (
              <div key={tech.name} className="relative group">
                <div className="pointer-events-none absolute left-1/2 -translate-x-1/2 bottom-full mb-2 w-64 px-3 py-2 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] shadow-xl text-xs text-[var(--text-primary)] leading-relaxed opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 transition-all duration-150 z-30">
                  {tech.description}
                </div>
                <button
                  type="button"
                  onClick={() => PlatformService.openExternalUrl(tech.url)}
                  className="w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.05] text-left transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Icon className={`w-4 h-4 flex-shrink-0 ${tech.color}`} />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold">{tech.name}</div>
                      <div className="text-[11px] text-slate-400 truncate">{tech.description}</div>
                    </div>
                  </div>
                  <ExternalLink className="w-3 h-3 text-slate-500 flex-shrink-0" />
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
