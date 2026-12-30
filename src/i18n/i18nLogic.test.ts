import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_LOCALE,
  LOCALE_LIST,
  LOCALE_META,
  LOCALE_STORAGE_KEY,
  detectInitialLocale,
  formatLocalizedDate,
  isSupportedLocale,
  normalizeLocaleTag,
  resolveTranslation,
  type Locale,
} from './i18nLogic.ts';
import { zhCN } from './locales/zh-CN.ts';
import { zhTW } from './locales/zh-TW.ts';
import { en } from './locales/en.ts';
import { ja } from './locales/ja.ts';
import { ko } from './locales/ko.ts';
import { es } from './locales/es.ts';
import { fr } from './locales/fr.ts';
import { de } from './locales/de.ts';
import { pt } from './locales/pt.ts';

const ALL_DICTS: Record<Locale, Record<string, string>> = {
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

const REQUIRED_NAMESPACES = [
  'nav',
  'header',
  'settings',
  'chat',
  'collab',
  'sandbox',
  'company',
  'explore',
  'cluster',
  'common',
  'palette',
  'notes',
  'schedule',
  'tour',
  'studio',
  'battleReport',
];

function extractPlaceholders(template: string): string[] {
  const matches = template.match(/\{([a-zA-Z0-9_]+)\}/g) ?? [];
  return [...new Set(matches)].sort();
}

test('exactly 9 supported locales with valid metadata and short badges', () => {
  assert.equal(LOCALE_LIST.length, 9);
  assert.deepEqual(
    [...LOCALE_LIST],
    ['zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'es', 'fr', 'de', 'pt']
  );
  assert.equal(LOCALE_STORAGE_KEY, 'lemon_locale_v1');

  const expectedBadges: Record<Locale, string> = {
    'zh-CN': '简',
    'zh-TW': '繁',
    en: 'EN',
    ja: 'JA',
    ko: 'KO',
    es: 'ES',
    fr: 'FR',
    de: 'DE',
    pt: 'PT',
  };

  for (const code of LOCALE_LIST) {
    assert.equal(isSupportedLocale(code), true);
    const meta = LOCALE_META[code];
    assert.ok(meta, `Missing LOCALE_META for ${code}`);
    assert.equal(meta.code, code);
    assert.equal(meta.short, expectedBadges[code]);
    assert.ok(meta.autonym.trim().length > 0, `Empty autonym for ${code}`);
    assert.equal(meta.dir, 'ltr');
  }
  assert.equal(isSupportedLocale('xx-YY'), false);
});

test('all 9 locale dictionaries cover all canonical namespaces with 100% key parity and non-empty values', () => {
  const baseKeys = Object.keys(zhCN).sort();
  assert.ok(baseKeys.length >= 200, `Expected >= 200 keys, got ${baseKeys.length}`);

  // Check every canonical namespace is represented
  for (const ns of REQUIRED_NAMESPACES) {
    assert.ok(
      baseKeys.some((k) => k.startsWith(`${ns}.`)),
      `Missing namespace "${ns}" in zh-CN`
    );
  }

  for (const code of LOCALE_LIST) {
    const dict = ALL_DICTS[code];
    const keys = Object.keys(dict).sort();

    const missing = baseKeys.filter((k) => !(k in dict));
    const extra = keys.filter((k) => !(k in zhCN));
    assert.deepEqual(missing, [], `${code} is missing keys: ${missing.join(', ')}`);
    assert.deepEqual(extra, [], `${code} has extra keys: ${extra.join(', ')}`);

    for (const key of baseKeys) {
      const value = dict[key];
      assert.equal(typeof value, 'string', `${code}.${key} must be a string`);
      assert.ok(value.trim().length > 0, `${code}.${key} must not be empty`);

      // Verify placeholder parity so interpolation works across every language
      const expectedTokens = extractPlaceholders(zhCN[key as keyof typeof zhCN]);
      const actualTokens = extractPlaceholders(value);
      assert.deepEqual(
        actualTokens,
        expectedTokens,
        `${code}.${key} placeholder mismatch: expected ${expectedTokens.join(',')} got ${actualTokens.join(',')}`
      );
    }
  }
});

test('resolveTranslation supports interpolation and fallback chain activeLocale -> en -> zh-CN -> key', () => {
  const customDicts = {
    'zh-CN': {
      onlyZh: '仅中文',
      withCount: '共 {count} 项',
    },
    en: {
      onlyEn: 'Only English',
      withCount: '{count} items',
    },
    fr: {
      exact: 'Bonjour {name}',
      emptyVal: '   ',
    },
  };

  assert.equal(resolveTranslation(customDicts, 'fr', 'exact', { name: 'Lemon' }), 'Bonjour Lemon');
  assert.equal(resolveTranslation(customDicts, 'fr', 'onlyEn'), 'Only English');
  assert.equal(resolveTranslation(customDicts, 'fr', 'onlyZh'), '仅中文');
  assert.equal(resolveTranslation(customDicts, 'fr', 'missing.key'), 'missing.key');
  assert.equal(resolveTranslation(customDicts, 'fr', 'withCount', { count: 7 }), '7 items');
  assert.equal(resolveTranslation(customDicts, 'de', 'withCount', { count: 3 }), '3 items');
  // Unprovided placeholder remains untouched
  assert.equal(resolveTranslation(customDicts, 'fr', 'exact'), 'Bonjour {name}');
  // Empty string falls through to key instead of returning whitespace
  assert.equal(resolveTranslation(customDicts, 'fr', 'emptyVal'), 'emptyVal');

  // Verify real dictionary interpolation
  assert.equal(resolveTranslation(ALL_DICTS, 'en', 'header.pendingApprovals', { count: 4 }), '4 pending');
  assert.equal(resolveTranslation(ALL_DICTS, 'zh-CN', 'header.pendingApprovals', { count: 4 }), '4 项待审批');
});

test('detectInitialLocale honors stored value first, then browser languages, then default', () => {
  assert.equal(detectInitialLocale('ja', ['en-US']), 'ja');
  assert.equal(detectInitialLocale('zh_TW', ['en-US']), 'zh-TW');
  assert.equal(detectInitialLocale(null, ['zh-HK', 'en-US']), 'zh-TW');
  assert.equal(detectInitialLocale(null, ['zh-Hant', 'en-US']), 'zh-TW');
  assert.equal(detectInitialLocale(null, ['zh-SG', 'en-US']), 'zh-CN');
  assert.equal(detectInitialLocale(null, ['de-AT', 'en-US']), 'de');
  assert.equal(detectInitialLocale(null, ['pt-PT']), 'pt');
  assert.equal(detectInitialLocale(null, ['fr-CA']), 'fr');
  assert.equal(detectInitialLocale(null, ['es-MX']), 'es');
  assert.equal(detectInitialLocale(null, ['ko-KR']), 'ko');
  assert.equal(detectInitialLocale(null, ['ja-JP']), 'ja');
  assert.equal(detectInitialLocale(null, ['sv-SE', 'nl-NL']), DEFAULT_LOCALE);
  assert.equal(detectInitialLocale('invalid', ['ru-RU', 'en-GB']), 'en');
  assert.equal(normalizeLocaleTag(''), null);
});

test('formatLocalizedDate formats valid dates via Intl.DateTimeFormat and handles invalid input', () => {
  const sample = new Date('2026-12-30T08:00:00Z');
  const enOut = formatLocalizedDate(sample, 'en', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
  const jaOut = formatLocalizedDate(sample, 'ja', { year: 'numeric', month: 'numeric', day: 'numeric', timeZone: 'UTC' });
  assert.ok(enOut.includes('2026'));
  assert.ok(jaOut.includes('2026'));
  assert.equal(formatLocalizedDate('not-a-date', 'en'), 'not-a-date');
});
