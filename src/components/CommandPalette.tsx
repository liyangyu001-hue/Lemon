import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  Calendar,
  Cpu,
  FileText,
  FolderOpen,
  GitBranch,
  MessageSquare,
  Search,
  Settings,
  Sparkles,
  Users,
  X,
  Zap,
} from 'lucide-react';
import type { AgentConfig, Note, WorkspaceTab } from '../types';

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
  onNavigate: (tab: WorkspaceTab) => void;
  onOpenSettings: () => void;
  onStartChatDraft: (draft: string) => void;
  onOpenAgentSpace: (agentId: string) => void;
}

export function CommandPalette({
  open,
  onClose,
  agents,
  notes,
  onNavigate,
  onOpenSettings,
  onStartChatDraft,
  onOpenAgentSpace,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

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
        hint: '多机指挥中心、真机节点与审批队列',
        keywords: '集群 算力 电脑 手机 cluster lan',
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
        hint: `查看记忆、技能与工作区文件`,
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
  }, [agents, notes, onNavigate, onOpenAgentSpace, onOpenSettings, onStartChatDraft]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items.slice(0, 14);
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

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="全局快速指令面板"
      className="fixed inset-0 z-50 flex items-end sm:items-start justify-center bg-slate-900/40 backdrop-blur-[2px] p-0 sm:pt-[12vh] sm:px-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-xl bg-white rounded-t-2xl sm:rounded-2xl shadow-2xl border border-slate-200 overflow-hidden max-h-[82vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-slate-200">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索功能、@角色、记忆空间，或输入「圆桌 / 集群」..."
            className="flex-1 bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
          />
          <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 text-[10px] font-mono text-slate-500 bg-slate-100 border border-slate-200 rounded">
            ESC
          </kbd>
          <button
            type="button"
            aria-label="关闭命令面板"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Thumb-friendly quick chips for single-hand mobile dispatch */}
        <div className="flex items-center gap-2 px-4 py-2.5 bg-slate-50/80 border-b border-slate-100 overflow-x-auto">
          <button
            type="button"
            onClick={() => {
              onStartChatDraft('/圆桌 ');
              onClose();
            }}
            className="px-3 py-1.5 text-xs font-medium text-amber-800 bg-amber-100 hover:bg-amber-200 rounded-full whitespace-nowrap shrink-0"
          >
            /圆桌 全体讨论
          </button>
          <button
            type="button"
            onClick={() => {
              onStartChatDraft('/集群 ');
              onClose();
            }}
            className="px-3 py-1.5 text-xs font-medium text-blue-800 bg-blue-100 hover:bg-blue-200 rounded-full whitespace-nowrap shrink-0"
          >
            /集群 派发算力
          </button>
          {agents.slice(0, 4).map((ag) => (
            <button
              key={ag.id}
              type="button"
              onClick={() => {
                onStartChatDraft(`@${ag.name} `);
                onClose();
              }}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:border-slate-300 rounded-full whitespace-nowrap shrink-0"
            >
              @{ag.name}
            </button>
          ))}
        </div>

        <ul className="flex-1 overflow-y-auto py-2">
          {filtered.length === 0 ? (
            <li className="px-5 py-8 text-center text-sm text-slate-500">
              未找到匹配项，试试输入「圆桌」「集群」或角色名字。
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
                    className={`w-full flex items-center gap-3 px-4 py-3 text-left transition-colors ${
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
  );
}
