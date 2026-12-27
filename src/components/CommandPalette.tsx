import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Brain,
  Building2,
  Calendar,
  Cpu,
  FileText,
  FolderOpen,
  GitBranch,
  MessageSquare,
  Search,
  Settings,
  ShieldAlert,
  Sparkles,
  Users,
  X,
  Zap,
} from 'lucide-react';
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
  group: '快捷指令' | '页面导航' | '智能体协作' | '最近笔记';
  label: string;
  hint: string;
  keywords: string;
  icon: typeof MessageSquare;
  action: () => void;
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
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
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

  const items = useMemo<CommandItem[]>(() => {
    const list: CommandItem[] = [
      {
        id: 'act_council',
        group: '快捷指令',
        label: '召开 4 人优化圆桌',
        hint: '在对话中直接输入 /圆桌 并发起多角色审辩',
        keywords: '圆桌 council 辩论 讨论 多角色 全体',
        icon: Users,
        action: () => onStartChatDraft('/圆桌 '),
      },
      {
        id: 'act_cluster',
        group: '快捷指令',
        label: '一键派发局域网多机任务',
        hint: '调用 KA主力机-RTX3090 等真机（带审批门禁）',
        keywords: '集群 派发 cluster dispatch 3090 算力',
        icon: Zap,
        action: () => onStartChatDraft('/集群 '),
      },
      {
        id: 'act_tour',
        group: '快捷指令',
        label: '重播互动动画向导',
        hint: '5 步手把手教你开公司、1 Key 多开员工与 3D 群聊',
        keywords: '向导 引导 教程 tour 新手 动画',
        icon: Sparkles,
        action: () => onOpenTour?.(),
      },
      {
        id: 'act_settings',
        group: '快捷指令',
        label: '打开设置中心',
        hint: '配置 DeepSeek / Gemini 密钥、托盘与开机自启',
        keywords: '设置 settings 密钥 key token 托盘',
        icon: Settings,
        action: onOpenSettings,
      },
      {
        id: 'nav_chat',
        group: '页面导航',
        label: '对话中枢',
        hint: '流式对话 · @角色 · /圆桌 · /集群',
        keywords: '对话 聊天 chat lemon',
        icon: MessageSquare,
        action: () => onNavigate('chat'),
      },
      {
        id: 'nav_notes',
        group: '页面导航',
        label: '知识笔记',
        hint: 'AI 摘要、结构化整理与行动项提取',
        keywords: '笔记 notes 知识 文档',
        icon: FileText,
        action: () => onNavigate('notes'),
      },
      {
        id: 'nav_schedule',
        group: '页面导航',
        label: '日程管理',
        hint: '时间冲突检测与 AI 晨间排程建议',
        keywords: '日程 schedule 日历 计划',
        icon: Calendar,
        action: () => onNavigate('schedule'),
      },
      {
        id: 'nav_company',
        group: '页面导航',
        label: 'AI 公司与独立空间',
        hint: '管理智能体团队、任务看板与专属记忆/技能',
        keywords: '公司 company 团队 记忆 技能',
        icon: Building2,
        action: () => onNavigate('company'),
      },
      {
        id: 'nav_collab',
        group: '页面导航',
        label: '3D 结伴工坊与工作流',
        hint: 'Three.js 可视化协作舞台与自动化流程',
        keywords: '协作 3d 工坊 工作流 collab workflow',
        icon: GitBranch,
        action: () => onNavigate('collab'),
      },
      {
        id: 'nav_cluster',
        group: '页面导航',
        label: '局域网算力集群',
        hint: '真机节点、版本对账回滚与审批队列',
        keywords: '集群 算力 电脑 手机 版本 回滚 cluster lan',
        icon: Cpu,
        action: () => onNavigate('cluster'),
      },
    ];

    for (const ag of agents) {
      list.push({
        id: `ag_chat_${ag.id}`,
        group: '智能体协作',
        label: `私聊 @${ag.name}`,
        hint: `${ag.role} · 注入专属记忆与技能`,
        keywords: `${ag.name} ${ag.role} ${ag.department} ${ag.skills.join(' ')} chat`,
        icon: Sparkles,
        action: () => onStartChatDraft(`@${ag.name} `),
      });
      list.push({
        id: `ag_space_${ag.id}`,
        group: '智能体协作',
        label: `打开 ${ag.name} 专属空间`,
        hint: '查看记忆、技能与工作区文件',
        keywords: `${ag.name} ${ag.role} 空间 记忆 技能 space`,
        icon: FolderOpen,
        action: () => onOpenAgentSpace(ag.id),
      });
    }

    for (const n of notes.slice(0, 6)) {
      list.push({
        id: `note_${n.id}`,
        group: '最近笔记',
        label: n.title,
        hint: `${n.folder} · 跳转知识笔记`,
        keywords: `${n.title} ${n.folder} ${n.tags.join(' ')}`,
        icon: FileText,
        action: () => onNavigate('notes'),
      });
    }

    return list;
  }, [agents, notes, onNavigate, onOpenAgentSpace, onOpenSettings, onOpenTour, onStartChatDraft]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items.slice(0, 12);
    return items.filter(
      (it) =>
        it.label.toLowerCase().includes(q) ||
        it.hint.toLowerCase().includes(q) ||
        it.keywords.toLowerCase().includes(q) ||
        it.group.toLowerCase().includes(q)
    );
  }, [items, query]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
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
        filtered[activeIndex].action();
        onClose();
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
        {/* Live Honest Brain + 3-State Real Cluster Strip (Avocado B3) */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-slate-900 text-white text-[11px]">
          <div className="flex items-center gap-2 min-w-0">
            <img
              src="/pwa-192x192.png"
              alt="Lemon"
              className="w-5 h-5 rounded border border-amber-300/60 bg-amber-50 p-0.5 shrink-0"
              style={{ imageRendering: 'pixelated' }}
            />
            <span className="font-semibold tracking-tight">Lemon 能力面板</span>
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
                ? '重连中'
                : brainStatus?.ready
                  ? `${brainStatus.activeProviderName}`
                  : '未配密钥'}
            </span>
            <span className="text-white/30">|</span>
            <span className="text-emerald-300">在线 {realOnline}</span>
            <span className={realOffline > 0 ? 'text-rose-300 font-semibold' : 'text-white/50'}>
              离线 {realOffline}
            </span>
            {pendingApprovalCount > 0 && (
              <span className="inline-flex items-center gap-0.5 text-amber-300 font-semibold">
                <ShieldAlert className="w-3 h-3" />
                待确认 {pendingApprovalCount}
              </span>
            )}
          </div>
        </div>

        {/* Search Bar */}
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-slate-200">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索功能、@角色、记忆空间，或点击下方能力卡片..."
            className="flex-1 bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
          />
          <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 text-[10px] font-mono text-slate-500 bg-slate-100 border border-slate-200 rounded">
            ESC
          </kbd>
          <button
            type="button"
            aria-label="关闭能力面板"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Unified Single-Source Quick Chips */}
        <div className="flex items-center gap-2 px-4 py-2.5 bg-slate-50/80 border-b border-slate-100 overflow-x-auto">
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

        {/* Body */}
        <div className="flex-1 overflow-y-auto">
          {/* 4 Visual Capability Discovery Cards (visible when query is empty) */}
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
                    <div className="flex items-center gap-1.5 text-xs font-semibold">
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span>{grp.label}</span>
                    </div>
                    <p className="text-[11px] opacity-80 leading-snug mt-1 line-clamp-2">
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
                未找到匹配项，试试输入「圆桌」「集群」「版本」或角色名字。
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
                        onClose();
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
                        {item.group}
                      </span>
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      </div>
    </div>
  );
}
