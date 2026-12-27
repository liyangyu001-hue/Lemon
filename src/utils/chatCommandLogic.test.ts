import test from 'node:test';
import assert from 'node:assert/strict';
import { parseChatCommand } from './chatCommandLogic.ts';
import type { AgentConfig } from '../types.ts';

const MOCK_AGENTS: AgentConfig[] = [
  {
    id: 'agent_chief',
    ownerId: 'u1',
    name: 'Lemon',
    role: 'CEO',
    department: '总经办',
    managerId: '',
    avatar: '',
    systemPrompt: '',
    skills: ['统筹'],
    heartbeatSchedule: '',
    monthlyBudget: 100,
    status: 'active',
    createdAt: '',
    updatedAt: '',
  },
  {
    id: 'agent_cpo',
    ownerId: 'u1',
    name: 'Peach',
    role: 'CPO',
    department: '产品部',
    managerId: 'agent_chief',
    avatar: '',
    systemPrompt: '',
    skills: ['产品'],
    heartbeatSchedule: '',
    monthlyBudget: 100,
    status: 'active',
    createdAt: '',
    updatedAt: '',
  },
  {
    id: 'agent_cto',
    ownerId: 'u1',
    name: 'Blueberry',
    role: 'CTO',
    department: '工程部',
    managerId: 'agent_chief',
    avatar: '',
    systemPrompt: '',
    skills: ['架构'],
    heartbeatSchedule: '',
    monthlyBudget: 100,
    status: 'active',
    createdAt: '',
    updatedAt: '',
  },
  {
    id: 'agent_ops',
    ownerId: 'u1',
    name: 'Avocado',
    role: 'Ops',
    department: '运维部',
    managerId: 'agent_chief',
    avatar: '',
    systemPrompt: '',
    skills: ['运维'],
    heartbeatSchedule: '',
    monthlyBudget: 100,
    status: 'active',
    createdAt: '',
    updatedAt: '',
  },
];

test('parseChatCommand parses /圆桌 and @全体 council commands', () => {
  const r1 = parseChatCommand('/圆桌 评估移动端语音交互体验', MOCK_AGENTS);
  assert.equal(r1.kind, 'council');
  if (r1.kind === 'council') {
    assert.equal(r1.prompt, '评估移动端语音交互体验');
  }

  const r2 = parseChatCommand('@全体 复盘本周迭代', MOCK_AGENTS);
  assert.equal(r2.kind, 'council');
});

test('parseChatCommand parses /集群 and /派发 cluster commands', () => {
  const r1 = parseChatCommand('/集群 检查所有电脑显存和温度', MOCK_AGENTS);
  assert.equal(r1.kind, 'cluster_dispatch');
  if (r1.kind === 'cluster_dispatch') {
    assert.equal(r1.goal, '检查所有电脑显存和温度');
  }

  const r2 = parseChatCommand('/派发 生成宣传视频分镜并渲染', MOCK_AGENTS);
  assert.equal(r2.kind, 'cluster_dispatch');
});

test('parseChatCommand routes @agent mentions including Chinese aliases', () => {
  const r1 = parseChatCommand('@Blueberry 帮我检查 SSE 断连重连方案', MOCK_AGENTS);
  assert.equal(r1.kind, 'direct_agent');
  if (r1.kind === 'direct_agent') {
    assert.equal(r1.agent.id, 'agent_cto');
    assert.equal(r1.cleanPrompt, '帮我检查 SSE 断连重连方案');
  }

  const r2 = parseChatCommand('@桃子 审查单手点击路径', MOCK_AGENTS);
  assert.equal(r2.kind, 'direct_agent');
  if (r2.kind === 'direct_agent') {
    assert.equal(r2.agent.id, 'agent_cpo');
  }
});

test('parseChatCommand safely falls back to chat for unknown @mentions or empty command body', () => {
  assert.equal(parseChatCommand('@黑客 执行 rm -rf', MOCK_AGENTS).kind, 'chat');
  assert.equal(parseChatCommand('/集群   ', MOCK_AGENTS).kind, 'chat');
  assert.equal(parseChatCommand('今天日程怎么安排？', MOCK_AGENTS).kind, 'chat');
});
