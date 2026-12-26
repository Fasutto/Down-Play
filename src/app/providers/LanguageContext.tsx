import React, { createContext, useContext, useMemo } from 'react';
import { Language } from '../../shared/types';
import { translations, TranslationSchema } from '../../shared/i18n/translations';

interface LanguageContextValue {
  language: Language;
  setLanguage: (lang: Language) => void;
  t: TranslationSchema;
}

const LanguageContext = createContext<LanguageContextValue>({
  language: 'en',
  setLanguage: () => {},
  t: translations.en,
});

export const LanguageProvider: React.FC<{
  language: Language;
  onChangeLanguage: (lang: Language) => void;
  children: React.ReactNode;
}> = ({ language, onChangeLanguage, children }) => {
  const value = useMemo<LanguageContextValue>(
    () => ({
      language,
      setLanguage: onChangeLanguage,
      t: translations[language] || translations.en,
    }),
    [language, onChangeLanguage]
  );

  return (
    <LanguageContext.Provider value={value}>
      {children}
    </LanguageContext.Provider>
  );
};

export function useLanguage(): LanguageContextValue {
  return useContext(LanguageContext);
}
