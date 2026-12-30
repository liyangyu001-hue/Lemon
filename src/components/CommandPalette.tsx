import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Brain,
  Building2,
  Calendar,
  Coins,
  Cpu,
  FileText,
  FolderOpen,
  GitBranch,
  Globe,
  MessageSquare,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Users,
  X,
  Zap,
} from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { LOCALE_LIST, LOCALE_META } from '../i18n/i18nLogic';
import type { AgentConfig, LanMachine, Note, WorkspaceTab } from '../types';
import type { AiBrainStatus } from '../lib/apiClient';
import {
  getCapabilitiesByGroup,
  getCapabilityGroups,
  getCapabilityManifest,
  getQuickComposerChips,
  type CapabilityGroupId,
} from '../utils/capabilitiesLogic';

interface CommandItem {
  id: string;
  groupKey: 'quick' | 'nav' | 'agents' | 'notes';
  label: string;
  hint: string;
  keywords: string;
  icon: typeof MessageSquare;
  action: () => void;
  keepOpen?: boolean;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  agents: AgentConfig[];
  notes: Note[];
  brainStatus?: AiBrainStatus | null;
  realMachines?: LanMachine[];
  pendingApprovalCount?: number;
  statusSyncOk?: boolean;
  onNavigate: (tab: WorkspaceTab) => void;
  onOpenSettings: () => void;
  onOpenTour?: () => void;
  onStartChatDraft: (draft: string) => void;
  onOpenAgentSpace: (agentId: string) => void;
}

const GROUP_ICONS: Record<CapabilityGroupId, typeof Users> = {
  roles: Sparkles,
  council: Users,
  cluster: Cpu,
  memory: Brain,
};

const GROUP_CARD_STYLES: Record<CapabilityGroupId, string> = {
  roles: 'bg-slate-50 border-slate-200 hover:bg-slate-100 text-slate-900',
  council: 'bg-amber-50/80 border-amber-200 hover:bg-amber-100/80 text-amber-950',
  cluster: 'bg-blue-50/80 border-blue-200 hover:bg-blue-100/80 text-blue-950',
  memory: 'bg-emerald-50/80 border-emerald-200 hover:bg-emerald-100/80 text-emerald-950',
};

export function CommandPalette({
  open,
  onClose,
  agents,
  notes,
  brainStatus = null,
  realMachines = [],
  pendingApprovalCount = 0,
  statusSyncOk = true,
  onNavigate,
  onOpenSettings,
  onOpenTour,
  onStartChatDraft,
  onOpenAgentSpace,
}: CommandPaletteProps) {
  const { locale, setLocale, t } = useI18n();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [showLangPicker, setShowLangPicker] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const manifest = useMemo(() => getCapabilityManifest(), []);
  const capGroups = useMemo(() => getCapabilityGroups(), []);
  const quickChips = useMemo(() => getQuickComposerChips(agents), [agents]);

  const realOnline = useMemo(
    () => realMachines.filter((m) => m.status !== 'offline').length,
    [realMachines]
  );
  const realOffline = useMemo(
    () => realMachines.filter((m) => m.status === 'offline').length,
    [realMachines]
  );

  const groupLabels = useMemo(
    () => ({
      quick: t('palette.groups.quick'),
      nav: t('palette.groups.nav'),
      agents: t('palette.groups.agents'),
      notes: t('palette.groups.notes'),
    }),
    [t]
  );

  const items = useMemo<CommandItem[]>(() => {
    const list: CommandItem[] = [
      {
        id: 'act_council',
        groupKey: 'quick',
        label: '召开 4 人优化圆桌',
        hint: '/council · /圆桌',
        keywords: '圆桌 council 辩论 讨论 多角色 全体 all',
        icon: Users,
        action: () => onStartChatDraft('/圆桌 '),
      },
      {
        id: 'act_cluster',
        groupKey: 'quick',
        label: '一键派发局域网多机任务',
        hint: '/cluster · /集群',
        keywords: '集群 派发 cluster dispatch 3090 算力',
        icon: Zap,
        action: () => onStartChatDraft('/集群 '),
      },
      {
        id: 'act_sandbox',
        groupKey: 'quick',
        label: t('palette.openSandbox'),
        hint: t('sandbox.subtitle'),
        keywords: '沙箱 sandbox 审批 approval 写入 命令 干活',
        icon: ShieldCheck,
        action: () => onNavigate('collab'),
      },
      {
        id: 'act_lang',
        groupKey: 'quick',
        label: `${t('palette.switchLang')}（${LOCALE_META[locale].autonym}）`,
        hint: '简体中文 / 繁體 / EN / JA / KO / ES / FR / DE / PT',
        keywords: '语言 language locale 切换 中文 english japanese korean spanish french german portuguese',
        icon: Globe,
        keepOpen: true,
        action: () => setShowLangPicker((prev) => !prev),
      },
      {
        id: 'act_tour',
        groupKey: 'quick',
        label: t('settings.replayTour'),
        hint: t('tour.title'),
        keywords: '向导 引导 教程 tour 新手 动画',
        icon: Sparkles,
        action: () => onOpenTour?.(),
      },
      {
        id: 'act_settings',
        groupKey: 'quick',
        label: t('settings.title'),
        hint: t('settings.subtitle'),
        keywords: '设置 settings 密钥 key token 托盘',
        icon: Settings,
        action: onOpenSettings,
      },
      {
        id: 'nav_chat',
        groupKey: 'nav',
        label: t('nav.chat'),
        hint: t('chat.composerPlaceholder'),
        keywords: '对话 聊天 chat lemon',
        icon: MessageSquare,
        action: () => onNavigate('chat'),
      },
      {
        id: 'nav_notes',
        groupKey: 'nav',
        label: t('nav.notes'),
        hint: t('notes.ai.summarize'),
        keywords: '笔记 notes 知识 文档',
        icon: FileText,
        action: () => onNavigate('notes'),
      },
      {
        id: 'nav_schedule',
        groupKey: 'nav',
        label: t('nav.schedule'),
        hint: t('schedule.brief'),
        keywords: '日程 schedule 日历 计划',
        icon: Calendar,
        action: () => onNavigate('schedule'),
      },
      {
        id: 'nav_company',
        groupKey: 'nav',
        label: t('nav.company'),
        hint: t('company.tabs.org'),
        keywords: '公司 company 团队 记忆 技能',
        icon: Building2,
        action: () => onNavigate('company'),
      },
      {
        id: 'nav_collab',
        groupKey: 'nav',
        label: t('nav.collab'),
        hint: `${t('collab.tabs.cowork')} · ${t('collab.tabs.workflows')} · ${t('collab.tabs.sandbox')}`,
        keywords: '协作 3d 工坊 工作流 collab workflow 沙箱 sandbox',
        icon: GitBranch,
        action: () => onNavigate('collab'),
      },
      {
        id: 'nav_explore',
        groupKey: 'nav',
        label: t('palette.openExplore'),
        hint: t('explore.subtitle'),
        keywords: '探索 接单 赚钱 雷达 广场 explore earn radar plaza',
        icon: Coins,
        action: () => onNavigate('explore'),
      },
      {
        id: 'nav_cluster',
        groupKey: 'nav',
        label: t('nav.cluster'),
        hint: `${t('cluster.tabs.nodes')} · ${t('cluster.tabs.dispatch')}`,
        keywords: '集群 算力 电脑 手机 版本 回滚 cluster lan',
        icon: Cpu,
        action: () => onNavigate('cluster'),
      },
    ];

    for (const ag of agents) {
      list.push({
        id: `ag_chat_${ag.id}`,
        groupKey: 'agents',
        label: `@${ag.name}`,
        hint: `${ag.role} · ${t('studio.directChat')}`,
        keywords: `${ag.name} ${ag.role} ${ag.department} ${ag.skills.join(' ')} chat`,
        icon: Sparkles,
        action: () => onStartChatDraft(`@${ag.name} `),
      });
      list.push({
        id: `ag_space_${ag.id}`,
        groupKey: 'agents',
        label: `${ag.name} · ${t('studio.openSpace')}`,
        hint: `${t('company.memory')} · ${t('company.skills')}`,
        keywords: `${ag.name} ${ag.role} 空间 记忆 技能 space`,
        icon: FolderOpen,
        action: () => onOpenAgentSpace(ag.id),
      });
    }

    for (const n of notes.slice(0, 6)) {
      list.push({
        id: `note_${n.id}`,
        groupKey: 'notes',
        label: n.title,
        hint: `${n.folder} · ${t('nav.notes')}`,
        keywords: `${n.title} ${n.folder} ${n.tags.join(' ')}`,
        icon: FileText,
        action: () => onNavigate('notes'),
      });
    }

    return list;
  }, [agents, locale, notes, onNavigate, onOpenAgentSpace, onOpenSettings, onOpenTour, onStartChatDraft, t]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items.slice(0, 14);
    return items.filter(
      (it) =>
        it.label.toLowerCase().includes(q) ||
        it.hint.toLowerCase().includes(q) ||
        it.keywords.toLowerCase().includes(q) ||
        groupLabels[it.groupKey].toLowerCase().includes(q)
    );
  }, [groupLabels, items, query]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      setShowLangPicker(false);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  useEffect(() => {
    if (activeIndex >= filtered.length) {
      setActiveIndex(0);
    }
  }, [activeIndex, filtered.length]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => (filtered.length > 0 ? (prev + 1) % filtered.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) =>
          filtered.length > 0 ? (prev - 1 + filtered.length) % filtered.length : 0
        );
      } else if (e.key === 'Enter' && filtered[activeIndex]) {
        e.preventDefault();
        const chosen = filtered[activeIndex];
        chosen.action();
        if (!chosen.keepOpen) onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeIndex, filtered, onClose, open]);

  if (!open) return null;

  const handleSelectGroupCard = (groupId: CapabilityGroupId) => {
    const first = getCapabilitiesByGroup(groupId)[0];
    if (!first) return;
    if (first.examplePrompt) {
      onStartChatDraft(first.examplePrompt);
    } else if (first.commandPrefix) {
      onStartChatDraft(first.commandPrefix);
    } else {
      onNavigate(first.targetTab);
    }
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Lemon 统一能力面板"
      className="fixed inset-0 z-50 flex items-end sm:items-start justify-center bg-slate-900/45 backdrop-blur-[2px] p-0 sm:pt-[9vh] sm:px-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-2xl bg-white rounded-t-2xl sm:rounded-2xl shadow-2xl border border-slate-200 overflow-hidden max-h-[85vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Live Honest Brain + 3-State Real Cluster Strip */}
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-slate-900 text-white text-[11px]">
          <div className="flex items-center gap-2 min-w-0">
            <img
              src="/lemon-mark.svg"
              alt="Lemon"
              className="w-5 h-5 rounded border border-amber-300/60 bg-amber-50 p-0.5 shrink-0"
            />
            <span className="font-semibold tracking-tight whitespace-nowrap">Lemon</span>
            <span className="px-1.5 py-0.5 rounded bg-white/15 font-mono text-[10px]">
              v{manifest.version}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1">
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  !statusSyncOk ? 'bg-rose-400 animate-pulse' : brainStatus?.ready ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
              {!statusSyncOk
                ? t('header.reconnecting')
                : brainStatus?.ready
                  ? brainStatus.activeProviderName
                  : t('header.brainMissing')}
            </span>
            <span className="text-white/30">|</span>
            <span className="text-emerald-300">{t('header.onlineCount', { count: realOnline })}</span>
            <span className={realOffline > 0 ? 'text-rose-300 font-semibold' : 'text-white/50'}>
              {t('header.offlineCount', { count: realOffline })}
            </span>
            {pendingApprovalCount > 0 && (
              <span className="inline-flex items-center gap-0.5 text-amber-300 font-semibold">
                <ShieldAlert className="w-3 h-3" />
                {t('header.pendingApprovals', { count: pendingApprovalCount })}
              </span>
            )}
          </div>
        </div>

        {/* Search Bar (single close cue: ESC on sm+, X on mobile) */}
        <div className="shrink-0 flex items-center gap-3 px-4 py-3.5 border-b border-slate-200">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('palette.placeholder')}
            className="flex-1 min-w-0 bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
          />
          <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 text-[10px] font-mono text-slate-500 bg-slate-100 border border-slate-200 rounded shrink-0">
            ESC
          </kbd>
          <button
            type="button"
            aria-label={t('common.close')}
            onClick={onClose}
            className="sm:hidden p-1.5 text-slate-400 hover:text-slate-700 rounded-md shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Unified Single-Source Quick Chips (hidden scrollbar) */}
        <div className="shrink-0 flex items-center gap-2 px-4 py-2.5 bg-slate-50/80 border-b border-slate-100 overflow-x-auto no-scrollbar">
          {quickChips.map((chip) => (
            <button
              key={chip.id}
              type="button"
              onClick={() => {
                onStartChatDraft(chip.prefix);
                onClose();
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-full whitespace-nowrap shrink-0 border transition-colors ${
                chip.group === 'council'
                  ? 'text-amber-900 bg-amber-100 border-amber-200 hover:bg-amber-200'
                  : chip.group === 'cluster'
                    ? 'text-blue-900 bg-blue-100 border-blue-200 hover:bg-blue-200'
                    : 'text-slate-700 bg-white border-slate-200 hover:border-slate-300'
              }`}
            >
              {chip.label}
            </button>
          ))}
        </div>

        {/* Inline 9-Language Quick Picker when toggled */}
        {showLangPicker && (
          <div className="shrink-0 px-4 py-3 bg-blue-50/60 border-b border-blue-100 space-y-2">
            <div className="flex items-center justify-between text-xs font-medium text-slate-700">
              <span className="inline-flex items-center gap-1.5">
                <Globe className="w-3.5 h-3.5 text-[#2563EB]" />
                {t('settings.langLabel')}
              </span>
              <span className="text-[11px] text-slate-500">{t('settings.langHint')}</span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {LOCALE_LIST.map((code) => {
                const active = code === locale;
                return (
                  <button
                    key={code}
                    type="button"
                    onClick={() => {
                      setLocale(code);
                      setShowLangPicker(false);
                    }}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors truncate ${
                      active
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {LOCALE_META[code].autonym}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Single Scroll Container (no nested double scrollbars) */}
        <div className="flex-1 min-h-0 overflow-y-auto">
          {!query.trim() && (
            <div className="p-3 border-b border-slate-100 grid grid-cols-2 gap-2">
              {capGroups.map((grp) => {
                const Icon = GROUP_ICONS[grp.id];
                return (
                  <button
                    key={grp.id}
                    type="button"
                    onClick={() => handleSelectGroupCard(grp.id)}
                    className={`p-3 rounded-xl border text-left transition-colors ${GROUP_CARD_STYLES[grp.id]}`}
                  >
                    <div className="flex items-center gap-1.5 text-xs font-semibold min-w-0">
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{grp.label}</span>
                    </div>
                    <p className="text-[11px] opacity-80 leading-snug mt-1 line-clamp-2 break-words">
                      {grp.description}
                    </p>
                  </button>
                );
              })}
            </div>
          )}

          <ul className="py-2">
            {filtered.length === 0 ? (
              <li className="px-5 py-8 text-center text-sm text-slate-500">
                {t('palette.noResults')}
              </li>
            ) : (
              filtered.map((item, idx) => {
                const Icon = item.icon;
                const active = idx === activeIndex;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => {
                        item.action();
                        if (!item.keepOpen) onClose();
                      }}
                      className={`w-full flex items-center gap-3 px-4 py-2.5 text-left transition-colors ${
                        active ? 'bg-slate-100 text-slate-900' : 'text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <span
                        className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                          active ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium truncate">{item.label}</p>
                        <p className="text-xs text-slate-500 truncate">{item.hint}</p>
                      </div>
                      <span className="hidden sm:inline-block text-[10px] font-medium text-slate-400 px-2 py-0.5 rounded bg-slate-100 shrink-0">
                        {groupLabels[item.groupKey]}
                      </span>
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </div>
        <div className="shrink-0 px-4 py-2 bg-slate-50 border-t border-slate-100 text-[11px] text-slate-400 text-center">
          {t('palette.hint')}
        </div>
      </div>
    </div>
  );
}
