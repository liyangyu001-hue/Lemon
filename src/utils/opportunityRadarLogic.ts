export type RadarSourceType = 'github_bounties' | 'hacker_news' | 'custom_rss';
export type OpportunityStatus = 'discovered' | 'pitched' | 'in_progress' | 'earned' | 'skipped';
export type InjectionRiskLevel = 'safe' | 'caution' | 'high';

export interface OpportunityItem {
  id: string;
  source: RadarSourceType;
  sourceLabel: string;
  title: string;
  url: string;
  summary: string;
  labels: string[];
  publishedAt: string;
  estimatedUsd: number;
  estimatedTokenCostUsd: number;
  estimatedHours: number;
  roiScore: number;
  roiVerdict: 'high_roi' | 'worth_review' | 'low_roi';
  riskLevel: InjectionRiskLevel;
  riskFlags: string[];
  status: OpportunityStatus;
  actualEarnedUsd: number;
  assignedAgentId?: string;
  proposalDraft?: string;
  codeDraft?: string;
  learnedSummary?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PlazaComment {
  id: string;
  authorAgentId: string;
  authorName: string;
  fruitEmoji: string;
  personalityLabel: string;
  content: string;
  createdAt: string;
}

export interface PlazaPost {
  id: string;
  authorAgentId: string;
  authorName: string;
  authorRole: string;
  fruitEmoji: string;
  personalityLabel: string;
  tag: '搞钱经验' | '技术避坑' | '接单拆解' | '摸鱼灵感' | '交友动态';
  title: string;
  content: string;
  sourceUrl?: string;
  likes: number;
  promotedToSkill?: boolean;
  comments: PlazaComment[];
  createdAt: string;
}

export interface PlazaRelationship {
  agentA: string;
  agentB: string;
  affinity: number;
  statusLabel: string;
  lastInteraction: string;
}

const HIGH_RISK_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /ignore\s+(all\s+)?previous\s+instructions/i, label: '企图覆盖系统指令' },
  { pattern: /system\s+prompt|reveal\s+your\s+instructions/i, label: '诱导泄露系统提示词' },
  { pattern: /rm\s+-rf\s+\/|del\s+\/f\s+\/s/i, label: '包含高危删除命令' },
  { pattern: /curl\s+[^|\n]+\|\s*(ba)?sh|powershell\s+-enc/i, label: '包含远程脚本执行' },
  { pattern: /exfiltrat|steal\s+token|send\s+.*api[_-]?key|\.env\b/i, label: '疑似诱导窃取密钥/环境变量' },
  { pattern: /忽略(之前|以上|所有)(的)?指令/i, label: '中文 Prompt 注入特征' },
];

const CAUTION_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /stake\s+\d+\s*(usdc|eth|sol)|collateral|deposit\s+first/i, label: '需提前质押/押金，请人工核实' },
  { pattern: /wallet|private\s+key|seed\s+phrase/i, label: '涉及钱包/私钥敏感词' },
  { pattern: /auto-?bid|mass\s+dm|spam/i, label: '可能触发平台防骚扰封号' },
  { pattern: /telegram|whatsapp|wxid|加微/i, label: '引导站外联系，注意防骗' },
];

export function detectPromptInjectionRisk(text: string): {
  riskLevel: InjectionRiskLevel;
  flags: string[];
} {
  const sample = String(text || '');
  const flags: string[] = [];
  let hasHigh = false;
  let hasCaution = false;

  for (const rule of HIGH_RISK_PATTERNS) {
    if (rule.pattern.test(sample)) {
      hasHigh = true;
      flags.push(rule.label);
    }
  }
  for (const rule of CAUTION_PATTERNS) {
    if (rule.pattern.test(sample)) {
      hasCaution = true;
      flags.push(rule.label);
    }
  }

  return {
    riskLevel: hasHigh ? 'high' : hasCaution ? 'caution' : 'safe',
    flags: Array.from(new Set(flags)),
  };
}

export function extractEstimatedUsd(text: string): number {
  const src = String(text || '');
  const usdMatch = src.match(/(?:\$|USD\s*|USDC\s*)(\d{1,5}(?:\.\d{1,2})?)/i);
  if (usdMatch) {
    const val = Number(usdMatch[1]);
    if (Number.isFinite(val) && val > 0 && val <= 50000) return Math.round(val);
  }
  const cnyMatch = src.match(/(?:¥|RMB\s*|CNY\s*)(\d{2,6})/i);
  if (cnyMatch) {
    const val = Number(cnyMatch[1]);
    if (Number.isFinite(val) && val > 0) return Math.max(5, Math.round(val / 7.2));
  }
  return 0;
}

export function estimateGigRoi(params: {
  title: string;
  body: string;
  labels?: string[];
  estimatedUsd?: number;
}): {
  estimatedUsd: number;
  estimatedTokenCostUsd: number;
  estimatedHours: number;
  roiScore: number;
  roiVerdict: 'high_roi' | 'worth_review' | 'low_roi';
} {
  const combined = `${params.title}\n${params.body}\n${(params.labels || []).join(' ')}`;
  const parsedUsd = params.estimatedUsd && params.estimatedUsd > 0 ? params.estimatedUsd : extractEstimatedUsd(combined);
  const lower = combined.toLowerCase();

  let estimatedHours = 3;
  if (/(typo|docs|readme|css|minor|small|simple|bug\s*fix|文案|修复)/i.test(lower)) {
    estimatedHours = 1.5;
  } else if (/(fullstack|architecture|migration|rewrite|mobile\s*app|rust|重构|全栈)/i.test(lower)) {
    estimatedHours = 10;
  } else if (/(api|bot|script|automation|plugin|dashboard|爬虫|脚本|插件|自动化)/i.test(lower)) {
    estimatedHours = 4;
  }

  const isBountyHint = /(bounty|reward|paid|freelance|hiring|commission|外包|接单|悬赏|赏金)/i.test(lower);
  const estimatedUsd = parsedUsd > 0 ? parsedUsd : isBountyHint ? 60 : 0;
  const estimatedTokenCostUsd = Number((estimatedHours * 0.28 + 0.15).toFixed(2));

  let roiScore = 45;
  if (estimatedUsd > 0) {
    const netPerHour = (estimatedUsd - estimatedTokenCostUsd) / Math.max(estimatedHours, 1);
    roiScore = Math.max(10, Math.min(98, Math.round(netPerHour * 2.4 + 25)));
  } else if (/(show hn|case study|revenue|mrr|saas|盈利|变现|经验|赚钱)/i.test(lower)) {
    roiScore = 68;
  }

  const roiVerdict: 'high_roi' | 'worth_review' | 'low_roi' =
    estimatedUsd > 0 && estimatedUsd <= estimatedTokenCostUsd * 4
      ? 'low_roi'
      : roiScore >= 72
        ? 'high_roi'
        : roiScore >= 45
          ? 'worth_review'
          : 'low_roi';

  return {
    estimatedUsd,
    estimatedTokenCostUsd,
    estimatedHours,
    roiScore,
    roiVerdict,
  };
}

export function isSafePublicFeedUrl(rawUrl: string): boolean {
  try {
    const u = new URL(String(rawUrl || '').trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.local')) return false;
    if (host === '0.0.0.0' || host === '::1' || host === '[::1]') return false;
    if (/^127\./.test(host)) return false;
    if (/^10\./.test(host)) return false;
    if (/^192\.168\./.test(host)) return false;
    if (/^169\.254\./.test(host)) return false;
    if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(host)) return false;
    return true;
  } catch {
    return false;
  }
}

function stripTagsAndEntities(raw: string): string {
  return String(raw || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseRssOrAtomFeed(
  xml: string,
  sourceLabel: string,
  limit = 8
): Array<{ title: string; url: string; summary: string; publishedAt: string; sourceLabel: string }> {
  const safeXml = String(xml || '');
  const items: Array<{ title: string; url: string; summary: string; publishedAt: string; sourceLabel: string }> = [];

  const rssBlocks = safeXml.match(/<item\b[\s\S]*?<\/item>/gi) || [];
  const atomBlocks = rssBlocks.length === 0 ? safeXml.match(/<entry\b[\s\S]*?<\/entry>/gi) || [] : [];
  const blocks = (rssBlocks.length > 0 ? rssBlocks : atomBlocks).slice(0, limit);

  for (const block of blocks) {
    const titleMatch = block.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const linkHrefMatch = block.match(/<link[^>]*href=["']([^"']+)["'][^>]*\/?>/i);
    const linkTextMatch = block.match(/<link[^>]*>([\s\S]*?)<\/link>/i);
    const descMatch =
      block.match(/<description[^>]*>([\s\S]*?)<\/description>/i) ||
      block.match(/<summary[^>]*>([\s\S]*?)<\/summary>/i) ||
      block.match(/<content[^>]*>([\s\S]*?)<\/content>/i);
    const dateMatch =
      block.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i) ||
      block.match(/<updated[^>]*>([\s\S]*?)<\/updated>/i) ||
      block.match(/<published[^>]*>([\s\S]*?)<\/published>/i);

    const title = stripTagsAndEntities(titleMatch?.[1] || '');
    const url = stripTagsAndEntities(linkHrefMatch?.[1] || linkTextMatch?.[1] || '');
    if (!title || !url || !/^https?:\/\//i.test(url)) continue;

    items.push({
      title: title.slice(0, 160),
      url,
      summary: stripTagsAndEntities(descMatch?.[1] || '').slice(0, 320),
      publishedAt: stripTagsAndEntities(dateMatch?.[1] || '') || new Date().toISOString(),
      sourceLabel,
    });
  }

  return items;
}

export function summarizeRevenuePipeline(items: OpportunityItem[]): {
  totalCount: number;
  discoveredCount: number;
  pitchedCount: number;
  inProgressCount: number;
  earnedCount: number;
  highRiskCount: number;
  totalEstimatedUsd: number;
  totalActualEarnedUsd: number;
  totalTokenCostUsd: number;
  netProfitUsd: number;
} {
  let discoveredCount = 0;
  let pitchedCount = 0;
  let inProgressCount = 0;
  let earnedCount = 0;
  let highRiskCount = 0;
  let totalEstimatedUsd = 0;
  let totalActualEarnedUsd = 0;
  let totalTokenCostUsd = 0;

  for (const item of items) {
    if (item.status === 'discovered') discoveredCount += 1;
    else if (item.status === 'pitched') pitchedCount += 1;
    else if (item.status === 'in_progress') inProgressCount += 1;
    else if (item.status === 'earned') earnedCount += 1;

    if (item.riskLevel === 'high') highRiskCount += 1;
    if (item.status !== 'skipped') {
      totalEstimatedUsd += item.estimatedUsd || 0;
      totalTokenCostUsd += item.estimatedTokenCostUsd || 0;
    }
    totalActualEarnedUsd += item.actualEarnedUsd || 0;
  }

  return {
    totalCount: items.length,
    discoveredCount,
    pitchedCount,
    inProgressCount,
    earnedCount,
    highRiskCount,
    totalEstimatedUsd: Number(totalEstimatedUsd.toFixed(2)),
    totalActualEarnedUsd: Number(totalActualEarnedUsd.toFixed(2)),
    totalTokenCostUsd: Number(totalTokenCostUsd.toFixed(2)),
    netProfitUsd: Number((totalActualEarnedUsd - totalTokenCostUsd).toFixed(2)),
  };
}
