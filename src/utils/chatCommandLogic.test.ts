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
  {
    id: 'agent_spaced',
    ownerId: 'u1',
    name: 'Lemon Architect',
    role: 'Principal Architect',
    department: '工程部',
    managerId: 'agent_chief',
    avatar: '',
    systemPrompt: '',
    skills: ['设计'],
    heartbeatSchedule: '',
    monthlyBudget: 100,
    status: 'active',
    createdAt: '',
    updatedAt: '',
  },
];

test('parseChatCommand parses /圆桌, /council, @全体, and @all council commands', () => {
  const r1 = parseChatCommand('/圆桌 评估移动端语音交互体验', MOCK_AGENTS);
  assert.equal(r1.kind, 'council');
  if (r1.kind === 'council') {
    assert.equal(r1.prompt, '评估移动端语音交互体验');
  }

  const r2 = parseChatCommand('@全体 复盘本周迭代', MOCK_AGENTS);
  assert.equal(r2.kind, 'council');

  const r3 = parseChatCommand('/council Review the 9-locale IA plan', MOCK_AGENTS);
  assert.equal(r3.kind, 'council');
  if (r3.kind === 'council') {
    assert.equal(r3.prompt, 'Review the 9-locale IA plan');
  }

  const r4 = parseChatCommand('@all: Sync weekly goals', MOCK_AGENTS);
  assert.equal(r4.kind, 'council');
  if (r4.kind === 'council') {
    assert.equal(r4.prompt, 'Sync weekly goals');
  }

  // Must not falsely match unrelated words starting with @all
  assert.equal(parseChatCommand('@alligator hello world', MOCK_AGENTS).kind, 'chat');
});

test('parseChatCommand parses /集群, /派发, /cluster, and /dispatch cluster commands', () => {
  const r1 = parseChatCommand('/集群 检查所有电脑显存和温度', MOCK_AGENTS);
  assert.equal(r1.kind, 'cluster_dispatch');
  if (r1.kind === 'cluster_dispatch') {
    assert.equal(r1.goal, '检查所有电脑显存和温度');
  }

  const r2 = parseChatCommand('/派发 生成宣传视频分镜并渲染', MOCK_AGENTS);
  assert.equal(r2.kind, 'cluster_dispatch');

  const r3 = parseChatCommand('/cluster Inspect VRAM across all LAN nodes', MOCK_AGENTS);
  assert.equal(r3.kind, 'cluster_dispatch');
  if (r3.kind === 'cluster_dispatch') {
    assert.equal(r3.goal, 'Inspect VRAM across all LAN nodes');
  }

  const r4 = parseChatCommand('/dispatch Render storyboard frames', MOCK_AGENTS);
  assert.equal(r4.kind, 'cluster_dispatch');

  // Must not falsely match /clustered
  assert.equal(parseChatCommand('/clustered data report', MOCK_AGENTS).kind, 'chat');
});

test('parseChatCommand routes @agent mentions including Chinese aliases and names with spaces', () => {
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

  // Longest full name with spaces beats shorter prefix 'Lemon'
  const r3 = parseChatCommand('@Lemon Architect review the API schema', MOCK_AGENTS);
  assert.equal(r3.kind, 'direct_agent');
  if (r3.kind === 'direct_agent') {
    assert.equal(r3.agent.id, 'agent_spaced');
    assert.equal(r3.cleanPrompt, 'review the API schema');
  }

  const r4 = parseChatCommand('@lemon architect: check latency', MOCK_AGENTS);
  assert.equal(r4.kind, 'direct_agent');
  if (r4.kind === 'direct_agent') {
    assert.equal(r4.agent.id, 'agent_spaced');
    assert.equal(r4.cleanPrompt, 'check latency');
  }

  // Shorter exact name still works cleanly
  const r5 = parseChatCommand('@Lemon summarize today', MOCK_AGENTS);
  assert.equal(r5.kind, 'direct_agent');
  if (r5.kind === 'direct_agent') {
    assert.equal(r5.agent.id, 'agent_chief');
    assert.equal(r5.cleanPrompt, 'summarize today');
  }
});

test('parseChatCommand parses /do and /执行 autonomous harness commands', () => {
  const r1 = parseChatCommand('/do 盘点工作区并生成项目概览文档', MOCK_AGENTS);
  assert.equal(r1.kind, 'harness');
  if (r1.kind === 'harness') {
    assert.equal(r1.goal, '盘点工作区并生成项目概览文档');
  }

  const r2 = parseChatCommand('/执行 检查最新计划文件并补充验收清单', MOCK_AGENTS);
  assert.equal(r2.kind, 'harness');
  if (r2.kind === 'harness') {
    assert.equal(r2.goal, '检查最新计划文件并补充验收清单');
  }

  const r3 = parseChatCommand('/do: Audit workspace and draft summary.md', MOCK_AGENTS);
  assert.equal(r3.kind, 'harness');
  if (r3.kind === 'harness') {
    assert.equal(r3.goal, 'Audit workspace and draft summary.md');
  }

  // Must not falsely match unrelated words starting with /do
  assert.equal(parseChatCommand('/docs search api', MOCK_AGENTS).kind, 'chat');
  assert.equal(parseChatCommand('/domain check', MOCK_AGENTS).kind, 'chat');

  // Empty body falls back safely to chat
  assert.equal(parseChatCommand('/do   ', MOCK_AGENTS).kind, 'chat');
  assert.equal(parseChatCommand('/执行   ', MOCK_AGENTS).kind, 'chat');
});

test('parseChatCommand safely falls back to chat for unknown @mentions or empty command body', () => {
  assert.equal(parseChatCommand('@黑客 执行 rm -rf', MOCK_AGENTS).kind, 'chat');
  assert.equal(parseChatCommand('/集群   ', MOCK_AGENTS).kind, 'chat');
  assert.equal(parseChatCommand('/council   ', MOCK_AGENTS).kind, 'chat');
  assert.equal(parseChatCommand('@Lemon Architect   ', MOCK_AGENTS).kind, 'chat');
  assert.equal(parseChatCommand('今天日程怎么安排？', MOCK_AGENTS).kind, 'chat');
});
