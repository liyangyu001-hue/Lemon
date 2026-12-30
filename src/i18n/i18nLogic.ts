export type Locale =
  | 'zh-CN'
  | 'zh-TW'
  | 'en'
  | 'ja'
  | 'ko'
  | 'es'
  | 'fr'
  | 'de'
  | 'pt';

export const DEFAULT_LOCALE: Locale = 'zh-CN';
export const FALLBACK_LOCALE: Locale = 'en';
export const LOCALE_STORAGE_KEY = 'lemon_locale_v1';

export const LOCALE_LIST: readonly Locale[] = [
  'zh-CN',
  'zh-TW',
  'en',
  'ja',
  'ko',
  'es',
  'fr',
  'de',
  'pt',
] as const;

export interface LocaleMeta {
  code: Locale;
  autonym: string;
  short: string;
  dir: 'ltr';
  englishName: string;
  bcp47: string;
}

export const LOCALE_META: Record<Locale, LocaleMeta> = {
  'zh-CN': {
    code: 'zh-CN',
    autonym: '简体中文',
    short: '简',
    dir: 'ltr',
    englishName: 'Simplified Chinese',
    bcp47: 'zh-CN',
  },
  'zh-TW': {
    code: 'zh-TW',
    autonym: '繁體中文',
    short: '繁',
    dir: 'ltr',
    englishName: 'Traditional Chinese',
    bcp47: 'zh-TW',
  },
  en: {
    code: 'en',
    autonym: 'English',
    short: 'EN',
    dir: 'ltr',
    englishName: 'English',
    bcp47: 'en-US',
  },
  ja: {
    code: 'ja',
    autonym: '日本語',
    short: 'JA',
    dir: 'ltr',
    englishName: 'Japanese',
    bcp47: 'ja-JP',
  },
  ko: {
    code: 'ko',
    autonym: '한국어',
    short: 'KO',
    dir: 'ltr',
    englishName: 'Korean',
    bcp47: 'ko-KR',
  },
  es: {
    code: 'es',
    autonym: 'Español',
    short: 'ES',
    dir: 'ltr',
    englishName: 'Spanish',
    bcp47: 'es-ES',
  },
  fr: {
    code: 'fr',
    autonym: 'Français',
    short: 'FR',
    dir: 'ltr',
    englishName: 'French',
    bcp47: 'fr-FR',
  },
  de: {
    code: 'de',
    autonym: 'Deutsch',
    short: 'DE',
    dir: 'ltr',
    englishName: 'German',
    bcp47: 'de-DE',
  },
  pt: {
    code: 'pt',
    autonym: 'Português',
    short: 'PT',
    dir: 'ltr',
    englishName: 'Portuguese',
    bcp47: 'pt-BR',
  },
};

export type TranslationDict = Record<string, string>;
export type TranslationParams = Record<string, string | number | boolean | null | undefined>;

export function isSupportedLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALE_LIST as readonly string[]).includes(value);
}

export function normalizeLocaleTag(raw: string): Locale | null {
  const cleaned = raw.trim().replace(/_/g, '-');
  if (!cleaned) return null;

  const exact = LOCALE_LIST.find((code) => code.toLowerCase() === cleaned.toLowerCase());
  if (exact) return exact;

  const lower = cleaned.toLowerCase();
  if (
    lower.startsWith('zh-tw') ||
    lower.startsWith('zh-hk') ||
    lower.startsWith('zh-mo') ||
    lower.startsWith('zh-hant')
  ) {
    return 'zh-TW';
  }
  if (lower === 'zh' || lower.startsWith('zh-')) {
    return 'zh-CN';
  }

  const base = lower.split('-')[0];
  switch (base) {
    case 'en':
      return 'en';
    case 'ja':
      return 'ja';
    case 'ko':
      return 'ko';
    case 'es':
      return 'es';
    case 'fr':
      return 'fr';
    case 'de':
      return 'de';
    case 'pt':
      return 'pt';
    default:
      return null;
  }
}

export function detectInitialLocale(
  stored?: string | null,
  browserLanguages?: readonly string[] | string | null
): Locale {
  if (stored) {
    if (isSupportedLocale(stored)) return stored;
    const normalizedStored = normalizeLocaleTag(stored);
    if (normalizedStored) return normalizedStored;
  }

  const candidates: string[] = [];
  if (typeof browserLanguages === 'string') {
    candidates.push(browserLanguages);
  } else if (Array.isArray(browserLanguages)) {
    candidates.push(...browserLanguages);
  } else if (typeof navigator !== 'undefined') {
    if (Array.isArray(navigator.languages) && navigator.languages.length > 0) {
      candidates.push(...navigator.languages);
    }
    if (navigator.language) {
      candidates.push(navigator.language);
    }
  }

  for (const tag of candidates) {
    const matched = normalizeLocaleTag(tag);
    if (matched) return matched;
  }

  return DEFAULT_LOCALE;
}

export function interpolateParams(template: string, params?: TranslationParams): string {
  if (!params) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, token: string) => {
    const value = params[token];
    if (value === undefined || value === null) return match;
    return String(value);
  });
}

function getNonEmptyValue(dict: TranslationDict | undefined, key: string): string | undefined {
  if (!dict) return undefined;
  const val = dict[key];
  return typeof val === 'string' && val.trim().length > 0 ? val : undefined;
}

/**
 * Fallback chain: activeLocale -> 'en' -> 'zh-CN' -> key
 */
export function resolveTranslation(
  dictionaries: Partial<Record<Locale, TranslationDict>>,
  activeLocale: Locale,
  key: string,
  params?: TranslationParams
): string {
  const raw =
    getNonEmptyValue(dictionaries[activeLocale], key) ??
    getNonEmptyValue(dictionaries[FALLBACK_LOCALE], key) ??
    getNonEmptyValue(dictionaries[DEFAULT_LOCALE], key) ??
    key;
  return interpolateParams(raw, params);
}

export function formatLocalizedDate(
  value: Date | string | number,
  locale: Locale,
  options?: Intl.DateTimeFormatOptions
): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    return typeof value === 'string' ? value : '';
  }
  const meta = LOCALE_META[locale] ?? LOCALE_META[DEFAULT_LOCALE];
  const formatter = new Intl.DateTimeFormat(meta.bcp47, options);
  return formatter.format(date);
}
