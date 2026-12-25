import React from 'react';
import { Eclipse, Gem, IceCreamCone, Moon, Palette, Smartphone, Sun, Trees, Waves } from 'lucide-react';
import { ThemeMode } from '../types';
import { useLanguage } from '../../app/providers/LanguageContext';
import { CUSTOM_SETTINGS_I18N } from '../i18n/customSettingsI18n';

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
  const { language, t } = useLanguage();
  const cs = CUSTOM_SETTINGS_I18N[language] || CUSTOM_SETTINGS_I18N.en;

  const themeLabel =
    theme === 'dark'
      ? t.settings.darkLabel
      : theme === 'light'
        ? t.settings.lightLabel
        : theme === 'icecream'
          ? t.settings.icecreamLabel
          : theme === 'oled'
            ? t.settings.oledLabel
            : theme === 'midnight'
              ? t.settings.midnightLabel
              : theme === 'forest'
                ? t.settings.forestLabel
                : theme === 'amethyst'
                  ? t.settings.amethystLabel
                  : theme === 'custom'
                    ? cs.customThemeLabel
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
        {theme === 'icecream' && <IceCreamCone size={16} />}
        {theme === 'oled' && <Eclipse size={16} />}
        {theme === 'midnight' && <Waves size={16} />}
        {theme === 'forest' && <Trees size={16} />}
        {theme === 'amethyst' && <Gem size={16} />}
        {theme === 'custom' && <Palette size={16} />}
        {theme === 'system' && <Smartphone size={16} />}
      </div>
      <span className="theme-text">{themeLabel}</span>
    </button>
  );
};

export default ThemeSwitch;
