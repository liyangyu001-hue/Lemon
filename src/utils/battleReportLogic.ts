import type { CoworkMessage, StudioSceneTemplate } from '../types';
import {
  computeGroupChatStats,
  FRUIT_SPECIES_META,
  getPersonalityMeta,
  resolveAgentPersonality,
  resolveFruitSpecies,
  type GroupChatStats,
} from './studio3dLogic.ts';

export const BATTLE_REPORT_SCHEMA_VERSION = 1;

export interface BattleReportParticipant {
  agentId: string;
  name: string;
  role: string;
  fruitEmoji: string;
  fruitLabel: string;
  personalityLabel: string;
  personalityEmoji: string;
  turns: number;
  sharePct: number;
  topQuote: string;
}

export interface BattleReportTurn {
  turnId: string;
  agentId: string;
  senderName: string;
  senderRole: string;
  content: string;
  durationMs?: number;
  approxTokens?: number;
  personality?: string;
  thinkingStyle?: string;
  timestamp: string;
}

export interface BattleReportCard {
  id: string;
  schemaVersion: number;
  sessionId: string;
  topic: string;
  prompt: string;
  mode: 'relay' | 'debate' | 'pair';
  sceneTemplate: StudioSceneTemplate;
  summary: string;
  participants: BattleReportParticipant[];
  turns: BattleReportTurn[];
  stats: GroupChatStats;
  snapshotDataUrl?: string;
  pinned?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BattleReportStoreEnvelope {
  schemaVersion: number;
  reports: BattleReportCard[];
}

export function escapeHtml(input: string): string {
  return String(input || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function deduplicateCoworkMessages(messages: CoworkMessage[]): CoworkMessage[] {
  const seen = new Set<string>();
  const out: CoworkMessage[] = [];
  for (const msg of messages) {
    const key = msg.turnId?.trim() || msg.id;
    if (!key) {
      out.push(msg);
      continue;
    }
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(msg);
  }
  return out;
}

export function buildBattleReportFromSession(params: {
  id?: string;
  sessionId: string;
  topic: string;
  prompt?: string;
  mode: 'relay' | 'debate' | 'pair';
  sceneTemplate: StudioSceneTemplate;
  summary: string;
  messages: CoworkMessage[];
  agents: Array<{
    id: string;
    name: string;
    role: string;
    personality?: string;
    thinkingStyle?: string;
    fruitSpecies?: string;
  }>;
  snapshotDataUrl?: string;
  nowIso?: string;
}): BattleReportCard {
  const now = params.nowIso || new Date().toISOString();
  const deduped = deduplicateCoworkMessages(params.messages);
  const agentMsgs = deduped.filter((m) => m.senderType === 'agent');
  const lastUserMsg = [...deduped].reverse().find((m) => m.senderType === 'user');
  const stats = computeGroupChatStats(agentMsgs, params.agents as never);

  const participants: BattleReportParticipant[] = stats.perAgent.map((entry, idx) => {
    const ag = params.agents.find((a) => a.id === entry.agentId);
    const fruitId = resolveFruitSpecies(
      {
        id: ag?.id || entry.agentId,
        name: ag?.name || entry.senderName,
        fruitSpecies: ag?.fruitSpecies as never,
      },
      idx
    );
    const fruitMeta = FRUIT_SPECIES_META[fruitId];
    const pMeta = getPersonalityMeta(
      resolveAgentPersonality(
        {
          id: ag?.id || entry.agentId,
          name: ag?.name || entry.senderName,
          personality: (entry.personality || ag?.personality) as never,
        },
        idx
      )
    );
    const latestTurn = [...agentMsgs]
      .reverse()
      .find((m) => (m.agentId || m.senderName) === (entry.agentId || entry.senderName));
    const quote = (latestTurn?.content || '').replace(/\s+/g, ' ').trim().slice(0, 88);

    return {
      agentId: entry.agentId,
      name: entry.senderName,
      role: entry.senderRole,
      fruitEmoji: fruitMeta.emoji,
      fruitLabel: fruitMeta.label,
      personalityLabel: pMeta.label,
      personalityEmoji: pMeta.emoji,
      turns: entry.turns,
      sharePct: entry.sharePct,
      topQuote: quote,
    };
  });

  const safeSnapshot =
    params.snapshotDataUrl && params.snapshotDataUrl.length < 450_000
      ? params.snapshotDataUrl
      : undefined;

  return {
    id: params.id || `rep_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    schemaVersion: BATTLE_REPORT_SCHEMA_VERSION,
    sessionId: params.sessionId,
    topic: (params.topic || '战队协作战报').trim().slice(0, 120),
    prompt: (params.prompt || lastUserMsg?.content || '').trim().slice(0, 800),
    mode: params.mode,
    sceneTemplate: params.sceneTemplate,
    summary: (params.summary || '').trim(),
    participants,
    turns: agentMsgs.map((m, idx) => ({
      turnId: m.turnId || m.id || `turn_${idx}`,
      agentId: m.agentId || '',
      senderName: m.senderName,
      senderRole: m.senderRole,
      content: m.content,
      durationMs: m.durationMs,
      approxTokens: m.approxTokens,
      personality: m.personality,
      thinkingStyle: m.thinkingStyle,
      timestamp: m.timestamp || now,
    })),
    stats,
    snapshotDataUrl: safeSnapshot,
    pinned: false,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Deterministic Markdown / PRD export contract:
 * preserves every streamed turn's exact sender name, role, and verbatim content.
 */
export function exportBattleReportMarkdown(report: BattleReportCard): string {
  const lines: string[] = [];
  lines.push(`# ${report.topic}`);
  lines.push('');
  lines.push(`> 战队战报 ID：\`${report.id}\` · 模式：\`${report.mode}\` · 生成时间：${report.createdAt}`);
  if (report.prompt) {
    lines.push(`> 发起目标：${report.prompt}`);
  }
  lines.push('');
  lines.push('## 一、统计概览');
  lines.push('');
  lines.push('| 指标 | 数值 |');
  lines.push('| --- | --- |');
  lines.push(`| 总发言轮次 | ${report.stats.totalTurns} |`);
  lines.push(`| 总产出字数 | ${report.stats.totalChars} |`);
  lines.push(`| 估算 Token | ${report.stats.totalApproxTokens} |`);
  lines.push(`| 累计耗时 | ${(report.stats.totalDurationMs / 1000).toFixed(1)}s |`);
  lines.push('');

  if (report.participants.length > 0) {
    lines.push('## 二、参战水果战队');
    lines.push('');
    for (const p of report.participants) {
      lines.push(
        `- ${p.fruitEmoji} **${p.name}**（${p.role} · ${p.personalityEmoji} ${p.personalityLabel}）：${p.turns} 轮 / 贡献 ${p.sharePct}%`
      );
    }
    lines.push('');
  }

  lines.push('## 三、汇报汇总与行动清单');
  lines.push('');
  lines.push(report.summary || '（暂无汇总）');
  lines.push('');
  lines.push('## 四、完整群聊逐字记录');
  lines.push('');
  for (const turn of report.turns) {
    lines.push(`### ${turn.senderName}（${turn.senderRole}）`);
    lines.push('');
    lines.push(turn.content);
    lines.push('');
  }
  return lines.join('\n');
}

export function mergeBattleReports(
  localList: BattleReportCard[],
  remoteList: BattleReportCard[]
): BattleReportCard[] {
  const byId = new Map<string, BattleReportCard>();
  for (const item of [...localList, ...remoteList]) {
    if (!item || !item.id) continue;
    const prev = byId.get(item.id);
    if (!prev) {
      byId.set(item.id, item);
      continue;
    }
    const prevTs = Date.parse(prev.updatedAt || prev.createdAt || '0') || 0;
    const nextTs = Date.parse(item.updatedAt || item.createdAt || '0') || 0;
    if (nextTs >= prevTs) {
      byId.set(item.id, item);
    }
  }
  return Array.from(byId.values()).sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
    const ta = Date.parse(a.updatedAt || a.createdAt || '0') || 0;
    const tb = Date.parse(b.updatedAt || b.createdAt || '0') || 0;
    return tb - ta;
  });
}

export function migrateBattleReportStore(raw: unknown): BattleReportStoreEnvelope {
  if (!raw) {
    return { schemaVersion: BATTLE_REPORT_SCHEMA_VERSION, reports: [] };
  }
  const sourceList = Array.isArray(raw)
    ? raw
    : typeof raw === 'object' && Array.isArray((raw as { reports?: unknown[] }).reports)
      ? (raw as { reports: unknown[] }).reports
      : [];

  const migrated: BattleReportCard[] = [];
  for (const entry of sourceList) {
    if (!entry || typeof entry !== 'object') continue;
    const r = entry as Partial<BattleReportCard>;
    if (!r.id || !r.topic) continue;
    const createdAt = r.createdAt || new Date().toISOString();
    const turns = Array.isArray(r.turns) ? r.turns : [];
    const stats =
      r.stats ||
      computeGroupChatStats(
        turns.map((t) => ({
          senderType: 'agent' as const,
          agentId: t.agentId,
          senderName: t.senderName,
          senderRole: t.senderRole,
          content: t.content,
          durationMs: t.durationMs,
          approxTokens: t.approxTokens,
          personality: t.personality,
          thinkingStyle: t.thinkingStyle,
        }))
      );
    migrated.push({
      id: r.id,
      schemaVersion: BATTLE_REPORT_SCHEMA_VERSION,
      sessionId: r.sessionId || 'legacy',
      topic: r.topic,
      prompt: r.prompt || '',
      mode: r.mode === 'debate' || r.mode === 'pair' ? r.mode : 'relay',
      sceneTemplate: r.sceneTemplate || 'warm',
      summary: r.summary || '',
      participants: Array.isArray(r.participants) ? r.participants : [],
      turns,
      stats,
      snapshotDataUrl: r.snapshotDataUrl,
      pinned: Boolean(r.pinned),
      createdAt,
      updatedAt: r.updatedAt || createdAt,
    });
  }
  return {
    schemaVersion: BATTLE_REPORT_SCHEMA_VERSION,
    reports: mergeBattleReports([], migrated),
  };
}
