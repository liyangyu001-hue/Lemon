import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAgentSpacePromptContext,
  createDefaultAgentSpaceSeed,
  sanitizeAgentId,
  sanitizeWorkspaceFileName,
} from './agentSpaceLogic.ts';

test('sanitizeAgentId blocks path traversal and unsafe characters', () => {
  assert.equal(sanitizeAgentId('agent_chief'), 'agent_chief');
  assert.equal(sanitizeAgentId('../etc/passwd'), 'etc_passwd');
  assert.equal(sanitizeAgentId('..\\secret\\dir'), 'secret_dir');
  assert.equal(sanitizeAgentId('   '), 'agent_default');
  assert.equal(sanitizeAgentId('///'), 'agent_default');
});

test('sanitizeWorkspaceFileName enforces safe names and allowed extensions', () => {
  assert.equal(sanitizeWorkspaceFileName('notes'), 'notes.md');
  assert.equal(sanitizeWorkspaceFileName('research log.md'), 'research-log.md');
  assert.equal(sanitizeWorkspaceFileName('方案笔记.txt'), '方案笔记.txt');
  assert.equal(sanitizeWorkspaceFileName('config.json'), 'config.json');

  assert.equal(sanitizeWorkspaceFileName('../evil.md'), null);
  assert.equal(sanitizeWorkspaceFileName('a/b.md'), null);
  assert.equal(sanitizeWorkspaceFileName('.env'), null);
  assert.equal(sanitizeWorkspaceFileName('script.exe'), null);
  assert.equal(sanitizeWorkspaceFileName(''), null);
});

test('createDefaultAgentSpaceSeed provides tailored memories, skills, and files', () => {
  const chief = createDefaultAgentSpaceSeed({ agentId: 'agent_chief', name: 'Lemon' });
  assert.ok(chief.memories.length >= 2);
  assert.ok(chief.skills.length >= 2);
  assert.ok(chief.files.some((f) => f.name === 'README.md'));

  const custom = createDefaultAgentSpaceSeed({
    agentId: 'agent_video',
    name: 'Kiwi',
    role: '视频剪辑总监',
    department: '制作部',
    defaultSkills: ['分镜脚本', '后期节奏'],
  });
  assert.equal(custom.skills.length, 2);
  assert.equal(custom.skills[0].name, '分镜脚本');
  assert.ok(custom.files[0].content.includes('Kiwi'));
});

test('buildAgentSpacePromptContext prioritizes pinned memories and excludes disabled skills', () => {
  const ctx = buildAgentSpacePromptContext({
    memories: [
      {
        id: 'm1',
        title: '旧记录',
        content: '普通记忆内容',
        category: 'fact',
        pinned: false,
        tags: [],
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
      {
        id: 'm2',
        title: '置顶规则',
        content: '回答必须先给结论',
        category: 'preference',
        pinned: true,
        tags: [],
        createdAt: '2026-12-02T00:00:00.000Z',
        updatedAt: '2026-12-02T00:00:00.000Z',
      },
    ],
    skills: [
      {
        id: 's1',
        name: '启用技能',
        description: '核心能力',
        trigger: '日常',
        instructions: '输出清单',
        enabled: true,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
      {
        id: 's2',
        name: '禁用技能',
        description: '不要出现',
        trigger: '无',
        instructions: '隐藏',
        enabled: false,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    ],
    files: [
      {
        name: 'notes.md',
        content: '# Notes',
        sizeBytes: 7,
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    ],
  });

  assert.ok(ctx.indexOf('置顶规则') < ctx.indexOf('旧记录'));
  assert.ok(ctx.includes('启用技能'));
  assert.ok(!ctx.includes('禁用技能'));
  assert.ok(ctx.includes('notes.md'));
});
