import React from 'react';
import { Moon, Smartphone, Sun } from 'lucide-react';
import { ThemeMode } from '../types';
import { useLanguage } from '../../app/providers/LanguageContext';

interface ThemeSwitchProps {
  theme: ThemeMode;
  onToggle: () => void;
  className?: string;
}

export const ThemeSwitch: React.FC<ThemeSwitchProps> = ({
  theme,
  onToggle,
  className = ''
}) => {
  const { t } = useLanguage();

  const themeLabel =
    theme === 'dark'
      ? t.settings.darkLabel
      : theme === 'light'
        ? t.settings.lightLabel
        : t.settings.systemLabel;

  return (
    <button
      type="button"
      className={`theme-switch ${theme} ${className}`.trim()}
      onClick={onToggle}
      title={t.settings.themeTooltip(themeLabel)}
      aria-label={t.settings.themeSwitchAria(themeLabel)}
    >
      <div className="switch-handle">
        {theme === 'dark' && <Moon size={16} />}
        {theme === 'light' && <Sun size={16} />}
        {theme === 'system' && <Smartphone size={16} />}
      </div>
      <span className="theme-text">{themeLabel}</span>
    </button>
  );
};

export default ThemeSwitch;
