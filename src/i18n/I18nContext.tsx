import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_LOCALE,
  LOCALE_META,
  LOCALE_STORAGE_KEY,
  detectInitialLocale,
  formatLocalizedDate,
  isSupportedLocale,
  resolveTranslation,
  type Locale,
  type LocaleMeta,
  type TranslationParams,
} from './i18nLogic.ts';
import { zhCN, type TranslationKey } from './locales/zh-CN.ts';
import { zhTW } from './locales/zh-TW.ts';
import { en } from './locales/en.ts';
import { ja } from './locales/ja.ts';
import { ko } from './locales/ko.ts';
import { es } from './locales/es.ts';
import { fr } from './locales/fr.ts';
import { de } from './locales/de.ts';
import { pt } from './locales/pt.ts';

export const LOCALE_DICTIONARIES: Record<Locale, Record<TranslationKey, string>> = {
  'zh-CN': zhCN,
  'zh-TW': zhTW,
  en,
  ja,
  ko,
  es,
  fr,
  de,
  pt,
};

export interface I18nContextValue {
  locale: Locale;
  setLocale: (next: Locale) => void;
  t: (key: TranslationKey | (string & {}), params?: TranslationParams) => string;
  meta: LocaleMeta;
  formatDate: (
    value: Date | string | number,
    options?: Intl.DateTimeFormatOptions
  ) => string;
}

function readStoredLocale(): string | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage.getItem(LOCALE_STORAGE_KEY);
  } catch {
    return null;
  }
}

const I18nContext = createContext<I18nContextValue>({
  locale: DEFAULT_LOCALE,
  setLocale: () => {},
  t: (key, params) => resolveTranslation(LOCALE_DICTIONARIES, DEFAULT_LOCALE, key, params),
  meta: LOCALE_META[DEFAULT_LOCALE],
  formatDate: (value, options) => formatLocalizedDate(value, DEFAULT_LOCALE, options),
});

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(() =>
    detectInitialLocale(readStoredLocale())
  );

  const setLocale = useCallback((next: Locale) => {
    if (!isSupportedLocale(next)) return;
    setLocaleState(next);
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(LOCALE_STORAGE_KEY, next);
      }
    } catch {
      // Ignore storage quota/privacy mode failures
    }
  }, []);

  useEffect(() => {
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.lang = locale;
      document.documentElement.dir = LOCALE_META[locale].dir;
    }
  }, [locale]);

  const t = useCallback(
    (key: TranslationKey | (string & {}), params?: TranslationParams) =>
      resolveTranslation(LOCALE_DICTIONARIES, locale, key, params),
    [locale]
  );

  const formatDate = useCallback(
    (value: Date | string | number, options?: Intl.DateTimeFormatOptions) =>
      formatLocalizedDate(value, locale, options),
    [locale]
  );

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      setLocale,
      t,
      meta: LOCALE_META[locale],
      formatDate,
    }),
    [locale, setLocale, t, formatDate]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}

export type { Locale, LocaleMeta, TranslationKey, TranslationParams };
