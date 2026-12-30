import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBrainStatusSummary,
  extractJsonObject,
  resolveProviderOrder,
} from './modelRouterLogic.ts';

test('resolveProviderOrder falls back cleanly to DeepSeek when Gemini is missing', () => {
  const order = resolveProviderOrder('gemini', {
    gemini: false,
    deepseek: true,
    openai: false,
    openrouter: false,
    ollama: false,
  });
  assert.deepEqual(order, ['deepseek']);
});

test('resolveProviderOrder honors explicit preferred provider when configured', () => {
  const order = resolveProviderOrder('openrouter', {
    gemini: true,
    deepseek: true,
    openai: false,
    openrouter: true,
    ollama: true,
  });
  assert.deepEqual(order, ['openrouter', 'gemini', 'deepseek', 'ollama']);
});

test('buildBrainStatusSummary reports not ready when zero providers are configured', () => {
  const status = buildBrainStatusSummary(
    { gemini: false, deepseek: false, openai: false, openrouter: false, ollama: false },
    { gemini: 'gemini-helium', deepseek: 'deepseek-chat' }
  );
  assert.equal(status.ready, false);
  assert.equal(status.activeProviderId, null);
  assert.equal(status.configuredCount, 0);
});

test('buildBrainStatusSummary selects DeepSeek and surfaces readable label and model', () => {
  const status = buildBrainStatusSummary(
    { gemini: false, deepseek: true },
    { gemini: 'gemini-helium', deepseek: 'deepseek-chat' }
  );
  assert.equal(status.ready, true);
  assert.equal(status.activeProviderId, 'deepseek');
  assert.equal(status.activeProviderName, 'DeepSeek');
  assert.equal(status.activeModel, 'deepseek-chat');
  assert.equal(status.configuredCount, 1);
});

test('extractJsonObject parses markdown-fenced JSON and noisy wrappers', () => {
  const fenced = '好的，以下是结果：\n```json\n{"agentId":"agent_cto","reason":"最懂架构"}\n```\n请查收。';
  const parsed = extractJsonObject<{ agentId: string; reason: string }>(fenced);
  assert.deepEqual(parsed, { agentId: 'agent_cto', reason: '最懂架构' });

  const noisy = '前缀说明 {"title":"测试","nested":{"ok":true}} 尾随文字 {extra}';
  const parsed2 = extractJsonObject<{ title: string; nested: { ok: boolean } }>(noisy);
  assert.deepEqual(parsed2, { title: '测试', nested: { ok: true } });

  assert.equal(extractJsonObject('完全不是 JSON 的文本'), null);
});

test('extractJsonObject parses JSON strings containing nested markdown code fences', () => {
  const nested =
    '```json\n{"proposalDraft":"## 报价\\n提案正文","codeDraft":"```python\\nprint(123)\\n```"}\n```';
  const parsed = extractJsonObject<{ proposalDraft: string; codeDraft: string }>(nested);
  assert.ok(parsed);
  assert.equal(parsed.proposalDraft, '## 报价\n提案正文');
  assert.equal(parsed.codeDraft, '```python\nprint(123)\n```');
});
