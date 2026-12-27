import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOrgTree,
  canTransitionTaskStatus,
  detectScheduleConflicts,
  filterNotes,
  recommendBestAgent,
  summarizeCompanyMetrics,
  validateAgentDraft,
  validateEventDraft,
  validateNoteDraft,
  validateWorkflowDraft,
} from './workspaceLogic.ts';
import type { AgentConfig, CompanyTask, Note, ScheduleEvent } from '../types';

const now = '2026-12-27T08:00:00.000Z';

const sampleAgents: AgentConfig[] = [
  {
    id: 'agent_ceo',
    ownerId: 'u1',
    name: 'Muse',
    role: '首席参谋长 / CEO',
    department: '总经办',
    managerId: '',
    avatar: '',
    systemPrompt: '统筹战略与日程',
    skills: ['日程规划', '战略拆解', '会议纪要'],
    heartbeatSchedule: '每日 08:00',
    monthlyBudget: 800,
    status: 'active',
    createdAt: now,
    updatedAt: now,
  },
  {
    id: 'agent_cto',
    ownerId: 'u1',
    name: 'Blueberry',
    role: '系统架构师 / CTO',
    department: '研发工程部',
    managerId: 'agent_ceo',
    avatar: '',
    systemPrompt: '负责架构设计与代码评审',
    skills: ['架构设计', '后端接口', '自动化脚本'],
    heartbeatSchedule: '每 2 小时',
    monthlyBudget: 1200,
    status: 'active',
    createdAt: now,
    updatedAt: now,
  },
];

test('detectScheduleConflicts flags overlapping incomplete events and ignores completed ones', () => {
  const events: ScheduleEvent[] = [
    {
      id: 'e1',
      ownerId: 'u1',
      title: '产品评审',
      date: '2026-12-27',
      startTime: '09:30',
      endTime: '10:30',
      priority: 'high',
      category: '会议',
      completed: false,
      notes: '',
      assignedAgentId: '',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'e2',
      ownerId: 'u1',
      title: '架构对齐',
      date: '2026-12-27',
      startTime: '10:00',
      endTime: '11:00',
      priority: 'medium',
      category: '研发',
      completed: false,
      notes: '',
      assignedAgentId: '',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'e3',
      ownerId: 'u1',
      title: '已完成站会',
      date: '2026-12-27',
      startTime: '09:45',
      endTime: '10:15',
      priority: 'low',
      category: '会议',
      completed: true,
      notes: '',
      assignedAgentId: '',
      createdAt: now,
      updatedAt: now,
    },
  ];
  const conflicts = detectScheduleConflicts(events, '2026-12-27');
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].overlapMinutes, 30);
});

test('filterNotes sorts pinned first and matches query across title, content, and tags', () => {
  const notes: Note[] = [
    {
      id: 'n1',
      ownerId: 'u1',
      title: '周报草稿',
      content: '本周完成工作流引擎',
      folder: '工作',
      tags: ['周报'],
      pinned: false,
      sourceAgent: '用户',
      createdAt: now,
      updatedAt: '2026-12-27T09:00:00.000Z',
    },
    {
      id: 'n2',
      ownerId: 'u1',
      title: '架构备忘',
      content: '参考 Paperclip 与 MetaGPT',
      folder: '架构',
      tags: ['多智能体', 'SOP'],
      pinned: true,
      sourceAgent: 'Muse',
      createdAt: now,
      updatedAt: '2026-12-27T07:00:00.000Z',
    },
  ];

  const all = filterNotes(notes, { folder: '全部' });
  assert.equal(all[0].id, 'n2');

  const byTag = filterNotes(notes, { query: 'sop' });
  assert.equal(byTag.length, 1);
  assert.equal(byTag[0].id, 'n2');
});

test('buildOrgTree links direct reports under their manager', () => {
  const tree = buildOrgTree(sampleAgents);
  assert.equal(tree.length, 1);
  assert.equal(tree[0].agent.id, 'agent_ceo');
  assert.equal(tree[0].reports.length, 1);
  assert.equal(tree[0].reports[0].agent.id, 'agent_cto');
});

test('recommendBestAgent picks agent with matching skill keywords', () => {
  const picked = recommendBestAgent(sampleAgents, '设计后端接口与架构设计文档', '梳理多智能体自动化脚本');
  assert.equal(picked?.id, 'agent_cto');
});

test('terminal archived task status blocks further state transitions', () => {
  assert.equal(canTransitionTaskStatus('archived', 'in_progress'), false);
  assert.equal(canTransitionTaskStatus('in_progress', 'completed'), true);
});

test('draft validators reject empty required inputs and invalid ranges', () => {
  assert.ok(validateNoteDraft({ title: '  ', content: '', folder: '工作', tags: [] }));
  assert.equal(validateNoteDraft({ title: '有效标题', content: '内容', folder: '工作', tags: ['a'] }), null);

  assert.ok(validateEventDraft({ title: '会议', date: '2026-12-27', startTime: '14:00', endTime: '13:00' }));
  assert.equal(validateEventDraft({ title: '会议', date: '2026-12-27', startTime: '14:00', endTime: '15:00' }), null);

  assert.ok(validateAgentDraft({ name: '', role: 'CTO', department: '研发', systemPrompt: '提示词', monthlyBudget: 100 }));
  assert.ok(validateWorkflowDraft({ name: '晨间巡检', steps: [] }));
});

test('summarizeCompanyMetrics accurately aggregates budget and task counts', () => {
  const tasks: CompanyTask[] = [
    {
      id: 't1',
      ownerId: 'u1',
      title: 'A',
      description: '',
      assigneeAgentId: 'agent_ceo',
      priority: 'high',
      status: 'in_progress',
      deliverable: '',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 't2',
      ownerId: 'u1',
      title: 'B',
      description: '',
      assigneeAgentId: 'agent_cto',
      priority: 'medium',
      status: 'completed',
      deliverable: 'done',
      createdAt: now,
      updatedAt: now,
    },
  ];
  const metrics = summarizeCompanyMetrics(sampleAgents, tasks);
  assert.equal(metrics.totalBudget, 2000);
  assert.equal(metrics.activeTasks, 1);
  assert.equal(metrics.completedTasks, 1);
});
