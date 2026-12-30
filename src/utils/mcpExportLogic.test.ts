import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildExternalRulesExport,
  buildMcpClientConfigSnippet,
  MCP_TOOL_DEFINITIONS,
} from './mcpExportLogic.ts';

test('MCP_TOOL_DEFINITIONS defines 4 core Lemon tools with schemas', () => {
  assert.equal(MCP_TOOL_DEFINITIONS.length, 4);
  const names = MCP_TOOL_DEFINITIONS.map((t) => t.name);
  assert.deepEqual(names, [
    'lemon_search_memories',
    'lemon_list_skills',
    'lemon_add_memory',
    'lemon_list_opportunities',
  ]);
  for (const t of MCP_TOOL_DEFINITIONS) {
    assert.equal(t.inputSchema.type, 'object');
  }
});

test('buildExternalRulesExport generates cursorrules, claudemd, and json formats', () => {
  const spaces = [
    {
      agentId: 'agent_chief',
      name: 'Lemon',
      role: 'CEO',
      memories: [{ title: 'ROI红线', content: '低于$15微赏金直接跳过', category: 'decision', pinned: true }],
      skills: [
        { name: '报价检查', trigger: '接单', instructions: '先核验需求边界', enabled: true },
        { name: '已禁用技能', trigger: '旧', instructions: '不应导出', enabled: false },
      ],
    },
  ];

  const cursor = buildExternalRulesExport({ companyName: 'KA', spaces, format: 'cursorrules' });
  assert.equal(cursor.filename, '.cursorrules');
  assert.ok(cursor.content.includes('[PIN] **ROI红线**'));
  assert.ok(cursor.content.includes('报价检查'));
  assert.ok(!cursor.content.includes('已禁用技能'));

  const claude = buildExternalRulesExport({ companyName: 'KA', spaces, format: 'claudemd' });
  assert.equal(claude.filename, 'CLAUDE.md');
  assert.ok(claude.content.includes('# CLAUDE.md — KA'));

  const json = buildExternalRulesExport({ companyName: 'KA', spaces, format: 'json' });
  assert.equal(json.filename, 'lemon-memory-export.json');
  const parsed = JSON.parse(json.content);
  assert.equal(parsed.schema, 'lemon.mcp-memory-export.v1');
  assert.equal(parsed.agents[0].skills.length, 1);
});

test('buildMcpClientConfigSnippet renders valid JSON pointing to /api/mcp', () => {
  const raw = buildMcpClientConfigSnippet('http://127.0.0.1:3000/', 'KASTUDIO');
  const parsed = JSON.parse(raw);
  assert.equal(parsed.mcpServers['lemon-brain'].url, 'http://127.0.0.1:3000/api/mcp');
  assert.equal(parsed.mcpServers['lemon-brain'].headers['X-Lemon-Token'], 'KASTUDIO');
});
