import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BATTLE_REPORT_SCHEMA_VERSION,
  buildBattleReportFromSession,
  deduplicateCoworkMessages,
  escapeHtml,
  exportBattleReportMarkdown,
  mergeBattleReports,
  migrateBattleReportStore,
} from './battleReportLogic.ts';

test('deduplicateCoworkMessages removes duplicate streamed turns idempotently by turnId', () => {
  const deduped = deduplicateCoworkMessages([
    {
      id: 'm1',
      turnId: 'run1_s1_lemon',
      senderType: 'agent',
      agentId: 'agent_chief',
      senderName: 'Lemon',
      senderRole: 'CEO',
      content: '第一轮结论',
      timestamp: '2026-12-27T10:00:00Z',
    },
    {
      id: 'm1_dup',
      turnId: 'run1_s1_lemon',
      senderType: 'agent',
      agentId: 'agent_chief',
      senderName: 'Lemon',
      senderRole: 'CEO',
      content: '重复投递',
      timestamp: '2026-12-27T10:00:01Z',
    },
    {
      id: 'm2',
      turnId: 'run1_s2_peach',
      senderType: 'agent',
      agentId: 'agent_cpo',
      senderName: 'Peach',
      senderRole: 'CPO',
      content: '第二轮补充',
      timestamp: '2026-12-27T10:00:02Z',
    },
  ]);
  assert.equal(deduped.length, 2);
  assert.equal(deduped[0].content, '第一轮结论');
  assert.equal(deduped[1].content, '第二轮补充');
});

test('exportBattleReportMarkdown preserves every turn verbatim (contract test)', () => {
  const exactContent1 = '先做 99 元 MVP 验证，别在第一周堆大后台！\n- 指标：D1 >= 35%';
  const exactContent2 = '同意，首屏必须 30 秒出第一个战报卡片。';
  const report = buildBattleReportFromSession({
    id: 'rep_contract',
    sessionId: 'cw_1',
    topic: 'MVP 变现冲刺',
    mode: 'debate',
    sceneTemplate: 'cyber',
    summary: '## 行动清单\n1. 上线战报卡片',
    messages: [
      {
        id: 'u1',
        senderType: 'user',
        agentId: '',
        senderName: '创始人',
        senderRole: '发起人',
        content: '怎么最快赚到第一笔钱？',
        timestamp: '2026-12-27T10:00:00Z',
      },
      {
        id: 'a1',
        turnId: 't1',
        senderType: 'agent',
        agentId: 'agent_chief',
        senderName: 'Lemon',
        senderRole: 'CEO',
        content: exactContent1,
        durationMs: 1200,
        personality: 'money_hungry',
        timestamp: '2026-12-27T10:00:01Z',
      },
      {
        id: 'a2',
        turnId: 't2',
        senderType: 'agent',
        agentId: 'agent_cpo',
        senderName: 'Peach',
        senderRole: 'CPO',
        content: exactContent2,
        durationMs: 900,
        personality: 'optimistic',
        timestamp: '2026-12-27T10:00:02Z',
      },
    ],
    agents: [
      { id: 'agent_chief', name: 'Lemon', role: 'CEO', personality: 'money_hungry' },
      { id: 'agent_cpo', name: 'Peach', role: 'CPO', personality: 'optimistic' },
    ],
    nowIso: '2026-12-27T10:00:05Z',
  });

  const md = exportBattleReportMarkdown(report);
  assert.ok(md.includes('# MVP 变现冲刺'));
  assert.ok(md.includes(exactContent1));
  assert.ok(md.includes(exactContent2));
  assert.ok(md.includes('## 三、汇报汇总与行动清单'));
  assert.equal(report.participants.length, 2);
  assert.equal(report.participants[0].fruitEmoji, '🍋');
  assert.equal(report.participants[1].fruitEmoji, '🍑');
});

test('mergeBattleReports uses last-write-wins and keeps pinned cards first', () => {
  const base = buildBattleReportFromSession({
    id: 'r1',
    sessionId: 's1',
    topic: '旧标题',
    mode: 'relay',
    sceneTemplate: 'warm',
    summary: 'old',
    messages: [],
    agents: [],
    nowIso: '2026-12-27T08:00:00Z',
  });
  const newer = { ...base, topic: '新标题', updatedAt: '2026-12-27T09:00:00Z' };
  const pinnedOther = { ...base, id: 'r2', topic: '置顶战报', pinned: true, updatedAt: '2026-12-27T07:00:00Z' };

  const merged = mergeBattleReports([base, pinnedOther], [newer]);
  assert.equal(merged[0].id, 'r2');
  assert.equal(merged[1].topic, '新标题');
});

test('migrateBattleReportStore upgrades legacy array payload safely to v1 schema', () => {
  const migrated = migrateBattleReportStore([
    {
      id: 'legacy_1',
      topic: '老版本战报',
      summary: '内容完整保留',
      turns: [
        {
          turnId: 'lt1',
          agentId: 'agent_chief',
          senderName: 'Lemon',
          senderRole: 'CEO',
          content: '老数据不能丢',
          timestamp: '2026-12-20T00:00:00Z',
        },
      ],
    },
  ]);
  assert.equal(migrated.schemaVersion, BATTLE_REPORT_SCHEMA_VERSION);
  assert.equal(migrated.reports.length, 1);
  assert.equal(migrated.reports[0].stats.totalTurns, 1);
  assert.equal(escapeHtml('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
});
