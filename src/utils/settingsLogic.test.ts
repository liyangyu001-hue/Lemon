import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPublicSettingsView,
  EMPTY_RUNTIME_SETTINGS,
  maskSecret,
  mergeRuntimeSettings,
} from './settingsLogic.ts';

test('maskSecret never leaks full keys and handles short strings', () => {
  assert.equal(maskSecret(''), '');
  assert.equal(maskSecret('short'), '••••');
  assert.equal(maskSecret('KASTUDIO'), '••••');
  assert.equal(maskSecret('AIzaSyD1234567890xyz'), 'AIza••••0xyz');
});

test('mergeRuntimeSettings preserves existing secrets on empty input and clears explicitly', () => {
  const initial = {
    ...EMPTY_RUNTIME_SETTINGS,
    GEMINI_API_KEY: 'AIzaSySecret123456',
    LEMON_CLUSTER_TOKEN: 'KASTUDIO',
    OLLAMA_BASE_URL: 'http://127.0.0.1:11434',
  };

  const merged = mergeRuntimeSettings(initial, {
    GEMINI_API_KEY: '',
    GEMINI_MODEL: '  gemini-pro  ',
    OLLAMA_BASE_URL: '',
  });
  assert.equal(merged.GEMINI_API_KEY, 'AIzaSySecret123456');
  assert.equal(merged.GEMINI_MODEL, 'gemini-pro');
  assert.equal(merged.OLLAMA_BASE_URL, '');

  const cleared = mergeRuntimeSettings(merged, {
    clearKeys: ['GEMINI_API_KEY'],
    LEMON_CLUSTER_TOKEN: 'NEWTOKEN123',
  });
  assert.equal(cleared.GEMINI_API_KEY, '');
  assert.equal(cleared.LEMON_CLUSTER_TOKEN, 'NEWTOKEN123');
});

test('buildPublicSettingsView masks secrets and never returns raw keys', () => {
  const view = buildPublicSettingsView(
    { GEMINI_API_KEY: 'AIzaSyABCDEF9999', LEMON_CLUSTER_TOKEN: 'KASTUDIO' },
    { OPENAI_API_KEY: 'sk-proj-1234567890abcd' }
  );
  assert.equal(view.configured.GEMINI_API_KEY, true);
  assert.equal(view.configured.OPENAI_API_KEY, true);
  assert.equal(view.configured.DEEPSEEK_API_KEY, false);
  assert.equal(view.masked.GEMINI_API_KEY, 'AIza••••9999');
  assert.equal(view.masked.OPENAI_API_KEY, 'sk-p••••abcd');
  assert.equal(view.clusterTokenPreview, '••••');
  assert.ok(!JSON.stringify(view).includes('AIzaSyABCDEF9999'));
  assert.ok(!JSON.stringify(view).includes('KASTUDIO'));
});
