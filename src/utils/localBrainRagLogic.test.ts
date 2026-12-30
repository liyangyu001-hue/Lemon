import test from 'node:test';
import assert from 'node:assert/strict';
import {
  tokenizeQuery,
  trimContextForQuery,
  validateLocalImportFile,
} from './localBrainRagLogic.ts';

test('tokenizeQuery extracts CJK bigrams and English keywords', () => {
  const tokens = tokenizeQuery('帮我优化 Ollama 本地模型路由与 Token 成本');
  assert.ok(tokens.includes('ollama'));
  assert.ok(tokens.includes('token'));
  assert.ok(tokens.includes('本地'));
  assert.ok(tokens.includes('模型'));
  assert.ok(!tokens.includes('帮我'));
});

test('trimContextForQuery keeps highest-scoring sentences and cuts prompt bloat', () => {
  const filler = '这是一段无关紧要的日常流水账记录，描述今天天气晴朗以及午饭吃了什么东西。'.repeat(12);
  const notes = [
    {
      title: 'RTX 3090 本地部署笔记',
      folder: '架构设计',
      pinned: true,
      content: `${filler}\n本机 RTX 3090 适合用 Ollama 运行 qwen2.5:14b 处理总结任务。\n日常杂活走本地显卡可以实现零 Token 成本。`,
    },
    {
      title: '无关笔记',
      folder: '随笔',
      content: filler,
    },
  ];

  const res = trimContextForQuery({ query: 'Ollama 本地 3090 成本', notes, maxChars: 240 });
  assert.ok(res.snippets.length >= 1);
  assert.ok(res.snippets[0].excerpt.includes('Ollama') || res.snippets[0].excerpt.includes('3090'));
  assert.ok(res.savedPct > 60, `Expected savedPct > 60, got ${res.savedPct}`);
});

test('validateLocalImportFile enforces allowed extensions and 64KB cap', () => {
  assert.equal(validateLocalImportFile('notes.md', 1024).ok, true);
  assert.equal(validateLocalImportFile('helper.ts', 512).ok, true);
  assert.equal(validateLocalImportFile('malware.exe', 100).ok, false);
  assert.equal(validateLocalImportFile('huge.md', 80 * 1024).ok, false);
});
