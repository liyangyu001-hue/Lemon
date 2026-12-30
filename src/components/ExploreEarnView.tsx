import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Briefcase,
  CheckCircle2,
  Coins,
  ExternalLink,
  Handshake,
  Heart,
  Loader2,
  MessageCircle,
  Radar,
  RefreshCw,
  Rss,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
  Wrench,
} from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { AgentAvatar } from './AgentAvatar';
import { MarkdownView } from './MarkdownView';
import {
  deleteOpportunity,
  fetchOpportunities,
  fetchPlazaState,
  learnFromRadarItem,
  pitchOpportunity,
  postPlazaAction,
  promotePlazaPostToSkill,
  saveOpportunity,
  scanRadar,
  tickPlaza,
  updateOpportunity,
  type PlazaStateResponse,
  type RevenuePipelineSummary,
} from '../lib/apiClient';
import { getPersonalityMeta, resolveAgentPersonality } from '../utils/studio3dLogic';
import type {
  OpportunityItem,
  OpportunityStatus,
  PlazaPost,
  RadarSourceType,
} from '../utils/opportunityRadarLogic';
import type { AgentConfig } from '../types';

interface ExploreEarnViewProps {
  agents: AgentConfig[];
  onDirectChatAgent?: (agentName: string) => void;
}

const STATUS_LABELS: Record<OpportunityStatus, string> = {
  discovered: '已发现',
  pitched: '已起草报价',
  in_progress: '开发中',
  earned: '已收款',
  skipped: '已跳过',
};

const QUICK_RSS_PRESETS = [
  { label: 'V2EX 外包/酷工作', url: 'https://www.v2ex.com/feed/tab/jobs.xml' },
  { label: 'V2EX 创意创造', url: 'https://www.v2ex.com/feed/tab/creative.xml' },
];

export function ExploreEarnView({ agents, onDirectChatAgent }: ExploreEarnViewProps) {
  const { t, formatDate } = useI18n();
  const [subTab, setSubTab] = useState<'radar' | 'pipeline' | 'plaza'>('radar');
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Radar state
  const [source, setSource] = useState<RadarSourceType>('github_bounties');
  const [query, setQuery] = useState('');
  const [rssUrl, setRssUrl] = useState('https://www.v2ex.com/feed/tab/creative.xml');
  const [scanning, setScanning] = useState(false);
  const [scanResults, setScanResults] = useState<OpportunityItem[]>([]);
  const [scanWarnings, setScanWarnings] = useState<string[]>([]);
  const [busyItemKey, setBusyItemKey] = useState<string | null>(null);
  const [learnerAgentId, setLearnerAgentId] = useState<string>(agents[0]?.id || 'agent_chief');

  // Pipeline state
  const [opportunities, setOpportunities] = useState<OpportunityItem[]>([]);
  const [summary, setSummary] = useState<RevenuePipelineSummary>({
    totalCount: 0,
    discoveredCount: 0,
    pitchedCount: 0,
    inProgressCount: 0,
    earnedCount: 0,
    highRiskCount: 0,
    totalEstimatedUsd: 0,
    totalActualEarnedUsd: 0,
    totalTokenCostUsd: 0,
    netProfitUsd: 0,
  });
  const [expandedOppId, setExpandedOppId] = useState<string | null>(null);

  // Plaza state
  const [plaza, setPlaza] = useState<PlazaStateResponse>({ posts: [], relationships: [] });
  const [plazaTicking, setPlazaTicking] = useState(false);
  const [newPostTitle, setNewPostTitle] = useState('');
  const [newPostBody, setNewPostBody] = useState('');
  const [newPostTag, setNewPostTag] = useState<PlazaPost['tag']>('搞钱经验');

  const flash = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 3200);
  };

  useEffect(() => {
    fetchOpportunities()
      .then((res) => {
        setOpportunities(res.items);
        setSummary(res.summary);
      })
      .catch(() => {});
    fetchPlazaState()
      .then(setPlaza)
      .catch(() => {});
  }, []);

  const handleScan = async (e?: FormEvent) => {
    e?.preventDefault();
    setError(null);
    setScanning(true);
    try {
      const res = await scanRadar({
        source,
        query,
        rssUrl: source === 'custom_rss' ? rssUrl : undefined,
        limit: 8,
      });
      setScanResults(res.items);
      setScanWarnings(res.warnings);
      flash(`已扫描 ${res.scannedCount} 条公开情报（自动完成安全体检与 ROI 预估）`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '扫描失败，请稍后重试。');
    } finally {
      setScanning(false);
    }
  };

  const handleLearn = async (item: OpportunityItem) => {
    setError(null);
    setBusyItemKey(`learn_${item.id}`);
    try {
      const agent = agents.find((a) => a.id === learnerAgentId) || agents[0];
      const res = await learnFromRadarItem({
        item: { title: item.title, url: item.url, summary: item.summary },
        agentId: agent?.id || 'agent_chief',
        agentName: agent?.name || 'Lemon',
        saveToMemory: true,
      });
      const saved = await saveOpportunity({ ...item, assignedAgentId: agent?.id });
      const updated = await updateOpportunity(saved.item.id, {
        learnedSummary: res.learnedSummary,
      });
      setOpportunities(updated.items);
      setSummary(updated.summary);
      setExpandedOppId(updated.item.id);
      flash(`已由 ${agent?.name || 'Lemon'} 提炼经验并写入专属长期记忆！`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '提炼经验失败。');
    } finally {
      setBusyItemKey(null);
    }
  };

  const handlePitch = async (item: OpportunityItem) => {
    setError(null);
    setBusyItemKey(`pitch_${item.id}`);
    try {
      const devAgent =
        agents.find((a) => a.id.includes('cto') || a.role.includes('架构') || a.role.includes('开发')) ||
        agents[0];
      const res = await pitchOpportunity({
        item: {
          title: item.title,
          url: item.url,
          summary: item.summary,
          estimatedUsd: item.estimatedUsd,
        },
        agentName: devAgent?.name || 'Blueberry',
      });
      const saved = await saveOpportunity({ ...item, assignedAgentId: devAgent?.id });
      const updated = await updateOpportunity(saved.item.id, {
        status: 'pitched',
        proposalDraft: res.proposalDraft,
        codeDraft: res.codeDraft,
      });
      setOpportunities(updated.items);
      setSummary(updated.summary);
      setExpandedOppId(updated.item.id);
      setSubTab('pipeline');
      flash('已生成报价单与代码骨架草案（需人工审阅后手动提交，零封号风险）');
    } catch (err) {
      setError(err instanceof Error ? err.message : '生成报价草案失败。');
    } finally {
      setBusyItemKey(null);
    }
  };

  const handleTrackOnly = async (item: OpportunityItem) => {
    try {
      const saved = await saveOpportunity(item);
      setOpportunities(saved.items);
      setSummary(saved.summary);
      flash('已加入接单赚钱流水线');
    } catch (err) {
      setError(err instanceof Error ? err.message : '收藏失败。');
    }
  };

  const handlePlazaTick = async () => {
    setError(null);
    setPlazaTicking(true);
    try {
      const res = await tickPlaza({
        agents: agents.slice(0, 8).map((a) => ({
          id: a.id,
          name: a.name,
          role: a.role,
          fruitSpecies: a.fruitSpecies,
          personality: a.personality,
          thinkingStyle: a.thinkingStyle,
        })),
      });
      setPlaza({ posts: res.posts, relationships: res.relationships });
      flash(`${res.createdPost.fruitEmoji} ${res.createdPost.authorName} 刚逛完广场发了一条干货经验！`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '广场互动生成失败。');
    } finally {
      setPlazaTicking(false);
    }
  };

  const handleCreateUserPost = async (e: FormEvent) => {
    e.preventDefault();
    if (!newPostTitle.trim() || !newPostBody.trim()) return;
    try {
      const res = await postPlazaAction({
        action: 'create',
        tag: newPostTag,
        title: newPostTitle.trim(),
        content: newPostBody.trim(),
      });
      setPlaza(res);
      setNewPostTitle('');
      setNewPostBody('');
      flash('已发布到水果赛博广场');
    } catch (err) {
      setError(err instanceof Error ? err.message : '发帖失败。');
    }
  };

  const handlePromoteSkill = async (postId: string) => {
    try {
      const target = agents.find((a) => a.id === learnerAgentId) || agents[0];
      const res = await promotePlazaPostToSkill({
        postId,
        agentId: target?.id || 'agent_chief',
      });
      setPlaza({ posts: res.posts, relationships: res.relationships });
      flash(`已将该干货沉淀为 ${target?.name || 'Lemon'} 的专属团队技能！`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '沉淀技能失败。');
    }
  };

  const renderRiskBadge = (item: OpportunityItem) => {
    if (item.riskLevel === 'high') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-red-50 text-red-700 border border-red-200">
          <ShieldAlert className="w-3 h-3" />
          高危注入风险
        </span>
      );
    }
    if (item.riskLevel === 'caution') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
          <AlertTriangle className="w-3 h-3" />
          需人工核验
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
        <ShieldCheck className="w-3 h-3" />
        注入体检安全
      </span>
    );
  };

  const renderRoiBadge = (item: OpportunityItem) => {
    if (item.roiVerdict === 'high_roi') {
      return (
        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-600 text-white">
          高 ROI · {item.roiScore}分
        </span>
      );
    }
    if (item.roiVerdict === 'low_roi') {
      return (
        <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-slate-100 text-slate-600 border border-slate-200">
          低 ROI 慎接
        </span>
      );
    }
    return (
      <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-blue-50 text-blue-700 border border-blue-200">
        可评估 · {item.roiScore}分
      </span>
    );
  };

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Coins className="w-5 h-5 text-amber-500" />
            <h2 className="text-lg font-semibold text-slate-900">
              {t('nav.explore')}
            </h2>
          </div>
          <p className="text-xs text-slate-500 leading-relaxed max-w-2xl">
            {t('explore.subtitle')}
          </p>
        </div>

        <div className="inline-flex p-1 bg-slate-100 rounded-xl text-xs shrink-0 self-start md:self-center overflow-x-auto no-scrollbar max-w-full">
          {(
            [
              { id: 'radar', label: t('explore.tabs.radar'), icon: Radar },
              { id: 'pipeline', label: `${t('explore.tabs.pipeline')} (${summary.totalCount})`, icon: Briefcase },
              { id: 'plaza', label: t('explore.tabs.plaza'), icon: Users },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition-colors whitespace-nowrap ${
                  subTab === tab.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </section>

      {toast && (
        <div role="status" className="px-4 py-2.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl">
          {toast}
        </div>
      )}
      {error && (
        <div role="alert" className="px-4 py-2.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-xl">
          {error}
        </div>
      )}

      {/* Sub-tab 1: Public Forum & Coding Bounty Radar */}
      {subTab === 'radar' && (
        <section className="space-y-4">
          <form onSubmit={handleScan} className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex p-0.5 bg-slate-100 rounded-lg text-xs overflow-x-auto no-scrollbar whitespace-nowrap max-w-full">
                {(
                  [
                    { id: 'github_bounties', label: 'GitHub 悬赏' },
                    { id: 'hacker_news', label: 'Hacker News' },
                    { id: 'custom_rss', label: 'RSS / V2EX' },
                  ] as const
                ).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setSource(s.id)}
                    className={`px-3 py-1.5 rounded-md font-medium whitespace-nowrap shrink-0 transition-colors ${
                      source === s.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2 text-xs">
                <span className="text-slate-500">学习写入：</span>
                <select
                  aria-label="选择学习经验的水果员工"
                  value={learnerAgentId}
                  onChange={(e) => setLearnerAgentId(e.target.value)}
                  className="px-2 py-1 bg-[#F8FAFC] border border-slate-200 rounded-lg text-xs"
                >
                  {agents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}（{a.role}）
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {source === 'custom_rss' ? (
              <div className="space-y-2">
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="url"
                    value={rssUrl}
                    onChange={(e) => setRssUrl(e.target.value)}
                    placeholder="输入公网 RSS / Atom 链接（已拦截内网 SSRF）"
                    className="flex-1 min-h-[40px] px-3 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg"
                  />
                  <button
                    type="submit"
                    disabled={scanning}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg disabled:opacity-50"
                  >
                    <Rss className="w-3.5 h-3.5" />
                    {scanning ? '扫描中…' : '立即拉取 RSS'}
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5 text-[11px]">
                  <span className="text-slate-400">快捷填入：</span>
                  {QUICK_RSS_PRESETS.map((p) => (
                    <button
                      key={p.url}
                      type="button"
                      onClick={() => setRssUrl(p.url)}
                      className="px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={
                    source === 'github_bounties'
                      ? '可选关键词，如：typescript / python / react / bug'
                      : '可选关键词，默认：show hn revenue SaaS freelance'
                  }
                  className="flex-1 min-h-[40px] px-3 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg"
                />
                <button
                  type="submit"
                  disabled={scanning}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg disabled:opacity-50 whitespace-nowrap"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
                  {scanning ? t('explore.scanning') : t('explore.scan')}
                </button>
              </div>
            )}

            {scanWarnings.map((w, i) => (
              <p key={i} className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 flex items-start gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                <span>{w}</span>
              </p>
            ))}
          </form>

          {scanResults.length === 0 ? (
            <div className="bg-white border border-dashed border-slate-300 rounded-xl p-10 text-center space-y-2">
              <Radar className="w-8 h-8 text-slate-400 mx-auto" />
              <p className="text-sm font-medium text-slate-700">点击「一键扫描公开情报」</p>
              <p className="text-xs text-slate-500">
                实时拉取 GitHub 公开悬赏 Issue、Hacker News 创客盈利帖或 V2EX 需求贴，自动筛除高风险注入与亏本微赏金。
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {scanResults.map((item) => (
                <article
                  key={item.id}
                  className={`bg-white border rounded-xl p-4 flex flex-col justify-between gap-3 ${
                    item.riskLevel === 'high' ? 'border-red-200 bg-red-50/20' : 'border-slate-200'
                  }`}
                >
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] px-2 py-0.5 rounded bg-slate-100 text-slate-600 font-medium">
                        {item.sourceLabel}
                      </span>
                      {renderRiskBadge(item)}
                      {renderRoiBadge(item)}
                    </div>
                    <h3 className="text-sm font-semibold text-slate-900 leading-snug">
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noreferrer"
                        className="hover:text-[#2563EB] inline-flex items-start gap-1"
                      >
                        <span>{item.title}</span>
                        <ExternalLink className="w-3.5 h-3.5 shrink-0 mt-0.5 text-slate-400" />
                      </a>
                    </h3>
                    <p className="text-xs text-slate-600 line-clamp-3 leading-relaxed">
                      {item.summary}
                    </p>
                    {item.riskFlags.length > 0 && (
                      <p className="text-[11px] text-red-700">
                        风险标记：{item.riskFlags.join(' / ')}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 font-mono">
                      <span>预估赏金：${item.estimatedUsd}</span>
                      <span>预估 Token：≈${item.estimatedTokenCostUsd}</span>
                      <span>预计工时：≈{item.estimatedHours}h</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
                    <button
                      type="button"
                      disabled={busyItemKey !== null}
                      onClick={() => void handleLearn(item)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg disabled:opacity-50"
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      {busyItemKey === `learn_${item.id}` ? t('common.loading') : t('explore.learn')}
                    </button>
                    <button
                      type="button"
                      disabled={busyItemKey !== null || item.riskLevel === 'high'}
                      onClick={() => void handlePitch(item)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-40"
                    >
                      <Briefcase className="w-3.5 h-3.5" />
                      {busyItemKey === `pitch_${item.id}` ? t('common.loading') : t('explore.pitch')}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleTrackOnly(item)}
                      className="px-2.5 py-1.5 text-[11px] font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg"
                    >
                      {t('explore.track')}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Sub-tab 2: Safe Revenue Pipeline */}
      {subTab === 'pipeline' && (
        <section className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-xs text-slate-500">追踪机会总数</p>
              <p className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">{summary.totalCount}</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-xs text-slate-500">预估机会总盘</p>
              <p className="text-2xl font-bold text-blue-700 mt-1 font-mono tabular-nums">
                ${summary.totalEstimatedUsd}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-xs text-slate-500">已实收金额</p>
              <p className="text-2xl font-bold text-emerald-700 mt-1 font-mono tabular-nums">
                ${summary.totalActualEarnedUsd}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-xs text-slate-500">净收益（扣预估 Token）</p>
              <p className="text-2xl font-bold text-slate-900 mt-1 font-mono tabular-nums">
                ${summary.netProfitUsd}
              </p>
            </div>
          </div>

          {opportunities.length === 0 ? (
            <div className="bg-white border border-dashed border-slate-300 rounded-xl p-10 text-center text-xs text-slate-500">
              还没有收藏的接单或学习条目，先去「接单雷达」扫一波公开悬赏与热帖吧！
            </div>
          ) : (
            <div className="space-y-3">
              {opportunities.map((opp) => {
                const isOpen = expandedOppId === opp.id;
                return (
                  <article key={opp.id} className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[10px] px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                            {opp.sourceLabel}
                          </span>
                          {renderRiskBadge(opp)}
                          {renderRoiBadge(opp)}
                        </div>
                        <button
                          type="button"
                          onClick={() => setExpandedOppId(isOpen ? null : opp.id)}
                          className="text-left text-sm font-semibold text-slate-900 hover:text-[#2563EB]"
                        >
                          {opp.title}
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <select
                          aria-label={`更新 ${opp.title} 进度`}
                          value={opp.status}
                          onChange={async (e) => {
                            const updated = await updateOpportunity(opp.id, {
                              status: e.target.value as OpportunityStatus,
                            });
                            setOpportunities(updated.items);
                            setSummary(updated.summary);
                          }}
                          className="px-2.5 py-1.5 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg"
                        >
                          {(Object.keys(STATUS_LABELS) as OpportunityStatus[]).map((st) => (
                            <option key={st} value={st}>
                              {STATUS_LABELS[st]}
                            </option>
                          ))}
                        </select>

                        <input
                          type="number"
                          aria-label="实收金额 USD"
                          min="0"
                          step="1"
                          value={opp.actualEarnedUsd}
                          onChange={async (e) => {
                            const val = Number(e.target.value) || 0;
                            const updated = await updateOpportunity(opp.id, { actualEarnedUsd: val });
                            setOpportunities(updated.items);
                            setSummary(updated.summary);
                          }}
                          placeholder="实收$"
                          className="w-20 px-2 py-1.5 text-xs font-mono bg-[#F8FAFC] border border-slate-200 rounded-lg"
                        />

                        <button
                          type="button"
                          aria-label="删除机会"
                          onClick={async () => {
                            const res = await deleteOpportunity(opp.id);
                            setOpportunities(res.items);
                            setSummary(res.summary);
                          }}
                          className="p-1.5 text-slate-400 hover:text-red-600 border border-slate-200 rounded-lg"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {isOpen && (
                      <div className="pt-3 border-t border-slate-100 space-y-3">
                        <a
                          href={opp.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-xs text-blue-600 hover:underline"
                        >
                          打开原始页面人工核验后提交
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                        {opp.learnedSummary && (
                          <div className="p-3 rounded-lg bg-emerald-50/60 border border-emerald-200 space-y-1">
                            <p className="text-xs font-semibold text-emerald-900 flex items-center gap-1.5">
                              <BookOpen className="w-3.5 h-3.5 shrink-0" />
                              习得经验
                            </p>
                            <MarkdownView content={opp.learnedSummary} />
                          </div>
                        )}
                        {opp.proposalDraft && (
                          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                            <p className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                              <Briefcase className="w-3.5 h-3.5 shrink-0" />
                              报价与客户沟通草案（人工审阅后发送）
                            </p>
                            <MarkdownView content={opp.proposalDraft} />
                          </div>
                        )}
                        {opp.codeDraft && (
                          <div className="p-3 rounded-lg bg-slate-900 text-slate-100 text-xs overflow-x-auto">
                            <p className="text-[11px] font-semibold text-amber-300 mb-1 flex items-center gap-1.5">
                              <Wrench className="w-3.5 h-3.5 shrink-0" />
                              初始架构与代码骨架
                            </p>
                            <pre className="whitespace-pre-wrap font-mono leading-relaxed">{opp.codeDraft}</pre>
                          </div>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Sub-tab 3: Lemon Plaza (Anti-Slop Fruit Socializing & Peer Learning) */}
      {subTab === 'plaza' && (
        <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 space-y-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                  <img src="/lemon-mark.svg" alt="Lemon" className="w-4 h-4 shrink-0" />
                  {t('explore.tabs.plaza')}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  成员互评交流，高价值经验一键沉淀为团队技能。
                </p>
              </div>
              <button
                type="button"
                disabled={plazaTicking}
                onClick={() => void handlePlazaTick()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-50"
              >
                {plazaTicking ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                {plazaTicking ? t('common.loading') : t('explore.tickPlaza')}
              </button>
            </div>

            <form onSubmit={handleCreateUserPost} className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={newPostTitle}
                  onChange={(e) => setNewPostTitle(e.target.value)}
                  placeholder="发一条赚钱经验 / 踩坑笔记到广场…"
                  className="flex-1 min-w-[200px] px-3 py-2 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg"
                />
                <select
                  value={newPostTag}
                  onChange={(e) => setNewPostTag(e.target.value as PlazaPost['tag'])}
                  className="px-2.5 py-2 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg"
                >
                  {(['搞钱经验', '技术避坑', '接单拆解', '摸鱼灵感', '交友动态'] as const).map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </div>
              <textarea
                rows={2}
                value={newPostBody}
                onChange={(e) => setNewPostBody(e.target.value)}
                placeholder="写下具体结论、数字或避坑点（拒绝空话水贴）"
                className="w-full px-3 py-2 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg"
              />
              <div className="flex justify-end">
                <button
                  type="submit"
                  className="px-3.5 py-1.5 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg"
                >
                  发布到广场
                </button>
              </div>
            </form>

            <div className="space-y-3">
              {plaza.posts.map((post) => (
                <article key={post.id} className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <AgentAvatar name={post.authorName} size="sm" />
                      <div>
                        <p className="text-xs font-semibold text-slate-900">
                          {post.fruitEmoji} {post.authorName}{' '}
                          <span className="font-normal text-slate-500">
                            · {post.personalityLabel} · {post.tag}
                          </span>
                        </p>
                        <p className="text-[11px] text-slate-400">
                          {formatDate(post.createdAt)}
                        </p>
                      </div>
                    </div>
                    {post.promotedToSkill && (
                      <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-medium">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        已沉淀技能
                      </span>
                    )}
                  </div>

                  <h4 className="text-sm font-semibold text-slate-900">{post.title}</h4>
                  <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-wrap">
                    {post.content}
                  </p>

                  {post.comments.length > 0 && (
                    <div className="space-y-1.5 pt-2 border-t border-slate-100">
                      {post.comments.map((c) => (
                        <div key={c.id} className="text-xs text-slate-600 bg-[#F8FAFC] rounded-lg px-3 py-2">
                          <span className="font-semibold text-slate-800">
                            {c.fruitEmoji} {c.authorName}（{c.personalityLabel}）：
                          </span>
                          {c.content}
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => void postPlazaAction({ action: 'like', postId: post.id }).then(setPlaza)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] text-slate-600 bg-slate-100 hover:bg-rose-50 hover:text-rose-600 rounded-lg"
                    >
                      <Heart className="w-3.5 h-3.5" />
                      {post.likes}
                    </button>
                    {!post.promotedToSkill && (
                      <button
                        type="button"
                        onClick={() => void handlePromoteSkill(post.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        沉淀为团队技能
                      </button>
                    )}
                    {onDirectChatAgent && post.authorAgentId !== 'user' && (
                      <button
                        type="button"
                        onClick={() => onDirectChatAgent(post.authorName)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        @{post.authorName} {t('explore.openChat')}
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          </div>

          {/* Right sidebar: Friendships */}
          <div className="space-y-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                <Handshake className="w-4 h-4 text-amber-600 shrink-0" />
                水果好友亲密度
              </h3>
              <div className="space-y-2.5">
                {plaza.relationships.map((r, i) => (
                  <div key={i} className="p-2.5 rounded-lg bg-[#F8FAFC] border border-slate-100 space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-800">
                        {r.agentA} × {r.agentB}
                      </span>
                      <span className="text-[11px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-medium">
                        {r.statusLabel}
                      </span>
                    </div>
                    <div className="h-1.5 bg-slate-200 rounded-full overflow-hidden">
                      <div className="h-full bg-amber-500 rounded-full" style={{ width: `${r.affinity}%` }} />
                    </div>
                    <p className="text-[11px] text-slate-500 truncate">{r.lastInteraction}</p>
                  </div>
                ))}
              </div>
              <div className="pt-2 border-t border-slate-100 space-y-1">
                <p className="text-[11px] font-medium text-slate-700">当前在场水果性格：</p>
                <div className="flex flex-wrap gap-1">
                  {agents.slice(0, 8).map((a, idx) => {
                    const pm = getPersonalityMeta(resolveAgentPersonality(a, idx));
                    return (
                      <span key={a.id} className={`text-[11px] px-1.5 py-0.5 rounded border ${pm.chipClass}`}>
                        {pm.emoji} {a.name}
                      </span>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
