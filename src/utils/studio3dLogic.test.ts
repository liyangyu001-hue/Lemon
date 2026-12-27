import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AGENT_MODEL_ARCHETYPES,
  AGENT_PERSONALITIES,
  AGENT_THINKING_STYLES,
  buildPersonalityPromptBlock,
  computeGroupChatStats,
  estimateTokens,
  resolveAgentArchetype,
  resolveAgentPersonality,
  STUDIO_SCENE_TEMPLATES,
} from './studio3dLogic.ts';

test('studio catalog exposes 5 scenes, 5 models, 5 thinking styles, and 6 personalities', () => {
  assert.equal(STUDIO_SCENE_TEMPLATES.length, 5);
  assert.equal(AGENT_MODEL_ARCHETYPES.length, 5);
  assert.equal(AGENT_THINKING_STYLES.length, 5);
  assert.equal(AGENT_PERSONALITIES.length, 6);
  const pIds = AGENT_PERSONALITIES.map((p) => p.id);
  assert.ok(pIds.includes('money_hungry'));
  assert.ok(pIds.includes('lazy_slacker'));
  assert.ok(pIds.includes('clever_slacker'));
  assert.ok(pIds.includes('workaholic'));
  assert.ok(pIds.includes('meticulous'));
  assert.ok(pIds.includes('optimistic'));
});

test('buildPersonalityPromptBlock injects vivid temperament, thinking style, and custom note', () => {
  const block = buildPersonalityPromptBlock('clever_slacker', '喝冰美式的时候灵感最好', 'creative_spark');
  assert.ok(block.includes('摸鱼鬼才'));
  assert.ok(block.includes('创意脑暴'));
  assert.ok(block.includes('冰美式'));
});

test('resolve helpers honor explicit config and infer sane defaults for legacy agents', () => {
  assert.equal(
    resolveAgentArchetype({ id: 'custom_1', name: 'A', modelArchetype: 'astronaut' }, 0),
    'astronaut'
  );
  assert.equal(resolveAgentArchetype({ id: 'agent_cto', name: 'Blueberry' }, 0), 'cyber_bot');
  assert.equal(
    resolveAgentPersonality({ id: 'custom_2', name: 'B', personality: 'money_hungry' }, 0),
    'money_hungry'
  );
});

test('estimateTokens and computeGroupChatStats aggregate multi-agent contribution accurately', () => {
  assert.ok(estimateTokens('你好世界') >= 4);
  const stats = computeGroupChatStats([
    {
      senderType: 'user',
      agentId: '',
      senderName: '创始人',
      senderRole: '发起人',
      content: '帮我策划变现方案',
    },
    {
      senderType: 'agent',
      agentId: 'a1',
      senderName: '搞钱喵',
      senderRole: '增长官',
      content: '先定价 99 元做首单验证，三天内回收成本！',
      durationMs: 1200,
      personality: 'money_hungry',
    },
    {
      senderType: 'agent',
      agentId: 'a2',
      senderName: '摸鱼狐',
      senderRole: '编剧',
      content: '别拍十条了，拍一条反转爆款就行。',
      durationMs: 800,
      personality: 'clever_slacker',
    },
  ]);

  assert.equal(stats.totalTurns, 2);
  assert.equal(stats.totalDurationMs, 2000);
  assert.ok(stats.totalApproxTokens > 0);
  assert.equal(stats.perAgent.length, 2);
  assert.equal(stats.perAgent[0].agentId, 'a1');
  assert.equal(stats.perAgent[0].sharePct + stats.perAgent[1].sharePct, 100);
});
