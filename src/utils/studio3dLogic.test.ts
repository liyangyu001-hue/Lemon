import test from 'node:test';
import assert from 'node:assert/strict';
import { migrateLegacyTemplateAgent } from '../config/roleTemplates.ts';
import {
  AGENT_MODEL_ARCHETYPES,
  AGENT_PERSONALITIES,
  AGENT_THINKING_STYLES,
  buildPersonalityPromptBlock,
  computeGroupChatStats,
  computeStudioWorkstationSlots,
  estimateTokens,
  resolveAgentArchetype,
  resolveAgentPersonality,
  resolveFruitSpecies,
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

test('resolve helpers honor explicit config and default Fruit Squad members to fruit_mascot', () => {
  assert.equal(
    resolveAgentArchetype({ id: 'custom_1', name: 'A', modelArchetype: 'astronaut' }, 0),
    'astronaut'
  );
  assert.equal(resolveAgentArchetype({ id: 'agent_cto', name: 'Blueberry' }, 0), 'fruit_mascot');
  assert.equal(resolveAgentArchetype({ id: 'agent_cpo', name: 'Peach' }, 1), 'fruit_mascot');
  assert.equal(resolveAgentArchetype({ id: 'agent_ops', name: 'Avocado' }, 2), 'fruit_mascot');
  assert.equal(
    resolveAgentPersonality({ id: 'custom_2', name: 'B', personality: 'money_hungry' }, 0),
    'money_hungry'
  );
});

test('resolveFruitSpecies maps all 8 English, Chinese, and explicit fruit species', () => {
  assert.equal(resolveFruitSpecies({ id: 'agent_chief', name: 'Lemon' }, 0), 'lemon');
  assert.equal(resolveFruitSpecies({ id: 'agent_cpo', name: 'Peach' }, 1), 'peach');
  assert.equal(resolveFruitSpecies({ id: 'agent_cto', name: 'Blueberry' }, 2), 'blueberry');
  assert.equal(resolveFruitSpecies({ id: 'agent_ops', name: 'Avocado' }, 3), 'avocado');
  assert.equal(resolveFruitSpecies({ id: 'custom_s', name: '草莓编剧' }, 0), 'strawberry');
  assert.equal(resolveFruitSpecies({ id: 'custom_o', name: '甜橙运营' }, 0), 'orange');
  assert.equal(resolveFruitSpecies({ id: 'custom_w', name: '西瓜剪辑师' }, 0), 'watermelon');
  assert.equal(resolveFruitSpecies({ id: 'custom_m', name: '芒果策划' }, 0), 'mango');
  assert.equal(
    resolveFruitSpecies({ id: 'custom_x', name: 'Mystery', fruitSpecies: 'watermelon' }, 0),
    'watermelon'
  );
  assert.equal(resolveFruitSpecies({ id: 'custom_y', name: 'Mystery' }, 7), 'mango');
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
      senderName: '芒老板',
      senderRole: '增长官',
      content: '先定价 99 元做首单验证，三天内回收成本！',
      durationMs: 1200,
      personality: 'money_hungry',
    },
    {
      senderType: 'agent',
      agentId: 'a2',
      senderName: '莓鬼才',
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

test('computeStudioWorkstationSlots keeps 4 and 10 desks inside diorama and clear of lounge/coffee bar', () => {
  for (const count of [4, 10]) {
    const ids = Array.from({ length: count }, (_, i) => `agent_${i}`);
    const { desks, seats } = computeStudioWorkstationSlots(ids);
    assert.equal(Object.keys(desks).length, count);
    assert.equal(Object.keys(seats).length, count);

    const deskList = Object.values(desks);
    for (const d of deskList) {
      assert.ok(d.x >= -5.0 && d.x <= 5.2, `desk x=${d.x} out of diorama bounds`);
      assert.ok(d.z >= -4.6 && d.z <= 5.0, `desk z=${d.z} out of diorama bounds`);
      assert.ok(!(d.x < -2.6 && d.z > 2.2), `desk (${d.x},${d.z}) overlaps lounge sofa zone`);
      assert.ok(!(d.x > 3.2 && d.z < -3.6), `desk (${d.x},${d.z}) overlaps coffee bar zone`);
      assert.ok(!(d.x < -3.6 && d.z < -4.6), `desk (${d.x},${d.z}) overlaps bookshelf zone`);
    }

    for (let i = 0; i < deskList.length; i += 1) {
      for (let j = i + 1; j < deskList.length; j += 1) {
        const dist = Math.hypot(deskList[i].x - deskList[j].x, deskList[i].z - deskList[j].z);
        assert.ok(dist >= 1.65, `desks ${i} and ${j} too close: dist=${dist.toFixed(2)}`);
      }
    }
  }
});

test('migrateLegacyTemplateAgent upgrades Cash喵 & Fox鬼才 to pure fruit identities and restores dropped traits', () => {
  const legacyCash = migrateLegacyTemplateAgent({
    id: 'agent_cash',
    ownerId: 'local_owner',
    name: 'Cash喵',
    role: '变现增长官',
    department: '商业增长部',
    managerId: 'agent_chief',
    avatar: '',
    systemPrompt: 'prompt',
    skills: ['定价策略'],
    heartbeatSchedule: '按群聊指令触发',
    monthlyBudget: 400,
    status: 'active',
    createdAt: '2026-12-30T00:00:00.000Z',
    updatedAt: '2026-12-30T00:00:00.000Z',
  });
  assert.equal(legacyCash.name, 'Mango 芒老板');
  assert.equal(legacyCash.fruitSpecies, 'mango');
  assert.equal(legacyCash.personality, 'money_hungry');
  assert.equal(legacyCash.modelArchetype, 'fruit_mascot');

  const legacyFox = migrateLegacyTemplateAgent({
    id: 'agent_fox',
    ownerId: 'local_owner',
    name: 'Fox鬼才 #2',
    role: '创意编剧导演',
    department: '内容创作部',
    managerId: 'agent_chief',
    avatar: '',
    systemPrompt: 'prompt',
    skills: ['爆款脚本'],
    heartbeatSchedule: '按群聊指令触发',
    monthlyBudget: 400,
    status: 'active',
    createdAt: '2026-12-30T00:00:00.000Z',
    updatedAt: '2026-12-30T00:00:00.000Z',
  });
  assert.equal(legacyFox.name, 'Strawberry 莓鬼才 #2');
  assert.equal(legacyFox.fruitSpecies, 'strawberry');
  assert.equal(legacyFox.personality, 'clever_slacker');
});
