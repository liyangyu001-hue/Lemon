import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowDown,
  ArrowRight,
  BookmarkPlus,
  Bot,
  Brain,
  Calendar,
  CheckCircle2,
  Circle,
  ClipboardPlus,
  FileText,
  HelpCircle,
  MoreHorizontal,
  PanelRightClose,
  PanelRightOpen,
  Search,
  Send,
  Sparkles,
  Square,
  Users,
  X,
} from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { AgentAvatar } from './AgentAvatar';
import { MarkdownView } from './MarkdownView';
import { getTodayIso } from '../lib/seedData';
import {
  buildWorkspaceContextPayload,
  createAgentMemory,
  distillAgentSkill,
  quickDispatchCluster,
  startHarnessRun,
  streamCoworkGroupChat,
  streamHarnessRun,
  streamMuseChat,
  type AgentRunRecord,
} from '../lib/apiClient';
import { getOnboardingSteps, getQuickComposerChips } from '../utils/capabilitiesLogic';
import { parseChatCommand } from '../utils/chatCommandLogic';
import {
  filterChatMessages,
  formatChatDateDivider,
  isNearBottom,
  sliceVisibleChatWindow,
} from '../utils/chatViewportLogic';
import { recommendBestAgent, sortEventsChronologically } from '../utils/workspaceLogic';
import type {
  AgentConfig,
  ChatMessage,
  CompanyTask,
  Note,
  ScheduleEvent,
  UserWorkspace,
  WorkspaceTab,
} from '../types';

interface ChatHubViewProps {
  profile: UserWorkspace;
  notes: Note[];
  events: ScheduleEvent[];
  agents: AgentConfig[];
  tasks: CompanyTask[];
  chatMessages: ChatMessage[];
  onAppendMessage: (msg: Omit<ChatMessage, 'id' | 'timestamp'>) => ChatMessage | void;
  onSaveAsNote: (draft: Omit<Note, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>) => Promise<Note>;
  onCreateTask: (draft: Omit<CompanyTask, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>) => Promise<CompanyTask>;
  onToggleEvent: (id: string, completed: boolean) => Promise<void>;
  onNavigate: (tab: WorkspaceTab) => void;
  pendingDraft?: string | null;
  onConsumeDraft?: () => void;
}

const SENDERS_STORAGE_KEY = 'lemon_chat_senders_v1';
const RIGHT_RAIL_STORAGE_KEY = 'lemon_chat_right_rail_open';

type MessageSenderMeta = { agentId: string; name: string; role: string };

function loadStoredSenders(): Record<string, MessageSenderMeta> {
  try {
    const raw = window.localStorage.getItem(SENDERS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, MessageSenderMeta>) : {};
  } catch {
    return {};
  }
}

function saveStoredSenders(map: Record<string, MessageSenderMeta>) {
  try {
    const entries = Object.entries(map).slice(-80);
    window.localStorage.setItem(SENDERS_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // ignore storage errors
  }
}

export function ChatHubView({
  profile,
  notes,
  events,
  agents,
  tasks,
  chatMessages,
  onAppendMessage,
  onSaveAsNote,
  onCreateTask,
  onToggleEvent,
  onNavigate,
  pendingDraft,
  onConsumeDraft,
}: ChatHubViewProps) {
  const { locale, t } = useI18n();
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [streamingMeta, setStreamingMeta] = useState<{
    agentName: string;
    agentRole: string;
    avatarUrl?: string;
    provider?: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [savedMemoryKeys, setSavedMemoryKeys] = useState<Record<string, boolean>>({});
  const [distilledSkillKeys, setDistilledSkillKeys] = useState<Record<string, boolean>>({});
  const [harnessMsgIds, setHarnessMsgIds] = useState<Record<string, boolean>>({});
  const [messageSenders, setMessageSenders] = useState<Record<string, MessageSenderMeta>>(() =>
    loadStoredSenders()
  );
  const [openMenuMsgId, setOpenMenuMsgId] = useState<string | null>(null);
  const [rightRailOpen, setRightRailOpen] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(RIGHT_RAIL_STORAGE_KEY) !== '0';
    } catch {
      return true;
    }
  });
  const [showOnboarding, setShowOnboarding] = useState<boolean>(() => {
    if (chatMessages.length > 0) return false;
    try {
      return window.localStorage.getItem('lemon_onboarding_v1_dismissed') !== '1';
    } catch {
      return true;
    }
  });
  const onboardingSteps = getOnboardingSteps();
  const quickChips = getQuickComposerChips(agents);

  const toggleRightRail = () => {
    setRightRailOpen((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(RIGHT_RAIL_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const dismissOnboarding = () => {
    setShowOnboarding(false);
    try {
      window.localStorage.setItem('lemon_onboarding_v1_dismissed', '1');
    } catch {
      // ignore storage errors
    }
  };

  const [quickNoteTitle, setQuickNoteTitle] = useState('');
  const [quickNoteBody, setQuickNoteBody] = useState('');
  const [quickNoteError, setQuickNoteError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const streamingTextRef = useRef<string>('');
  const lastMsgIdRef = useRef<string | null>(chatMessages[chatMessages.length - 1]?.id ?? null);
  const inputRef = useRef<HTMLInputElement>(null);
  const scrollBoxRef = useRef<HTMLDivElement>(null);
  const streamEndRef = useRef<HTMLDivElement>(null);
  const mountedSnapRef = useRef(false);

  const updateStreamingText = (next: string | ((prev: string) => string)) => {
    if (typeof next === 'function') {
      setStreamingText((prev) => {
        const val = next(prev);
        streamingTextRef.current = val;
        return val;
      });
    } else {
      streamingTextRef.current = next;
      setStreamingText(next);
    }
  };

  const recordSenderForMessage = (msgId: string | undefined, agent: AgentConfig) => {
    if (!msgId) return;
    setMessageSenders((prev) => {
      const next = {
        ...prev,
        [msgId]: { agentId: agent.id, name: agent.name, role: agent.role },
      };
      saveStoredSenders(next);
      return next;
    });
  };

  // Discord-style bounded scroll, windowing & search state
  const [visibleCount, setVisibleCount] = useState(30);
  const [nearBottom, setNearBottom] = useState(true);
  const [unreadCount, setUnreadCount] = useState(0);
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const today = getTodayIso();
  const todayEvents = sortEventsChronologically(events.filter((e) => e.date === today));
  const pendingTasks = tasks.filter((t) => t.status !== 'completed' && t.status !== 'archived');

  const filteredMessages = filterChatMessages(chatMessages, searchQuery);
  const { visible: visibleMessages, hiddenCount } = sliceVisibleChatWindow(
    filteredMessages,
    searchQuery.trim() ? filteredMessages.length || 1 : visibleCount
  );

  const scrollToLatest = (behavior: ScrollBehavior = 'smooth') => {
    const el = scrollBoxRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
    setNearBottom(true);
    setUnreadCount(0);
  };

  useEffect(() => {
    if (!openMenuMsgId) return;
    const onDocClick = () => setOpenMenuMsgId(null);
    window.addEventListener('click', onDocClick);
    return () => window.removeEventListener('click', onDocClick);
  }, [openMenuMsgId]);

  useEffect(() => {
    if (pendingDraft) {
      setInput(pendingDraft);
      onConsumeDraft?.();
      window.setTimeout(() => inputRef.current?.focus(), 30);
    }
  }, [onConsumeDraft, pendingDraft]);

  // Snap straight to the newest message; only increment unreadCount ONCE per finished message (fixes #7 P2-13)
  useEffect(() => {
    const el = scrollBoxRef.current;
    if (!el) return;
    const newestId = chatMessages[chatMessages.length - 1]?.id ?? null;
    if (!mountedSnapRef.current) {
      mountedSnapRef.current = true;
      lastMsgIdRef.current = newestId;
      el.scrollTop = el.scrollHeight;
      return;
    }
    const hasNewMessage = newestId !== null && newestId !== lastMsgIdRef.current;
    lastMsgIdRef.current = newestId;
    if (nearBottom) {
      el.scrollTop = el.scrollHeight;
    } else if (hasNewMessage) {
      setUnreadCount((c) => c + 1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatMessages, streamingText]);

  const showToast = (msg: string) => {
    setFeedback(msg);
    window.setTimeout(() => setFeedback(null), 3200);
  };

  const handleStopStream = () => {
    abortRef.current?.abort();
    abortRef.current = null;
  };

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    if (!text || loading) return;
    setError(null);
    if (!overrideText) setInput('');

    const parsed = parseChatCommand(text, agents);
    setNearBottom(true);
    setUnreadCount(0);
    onAppendMessage({ role: 'user', content: text });
    window.requestAnimationFrame(() => scrollToLatest('auto'));
    setLoading(true);
    updateStreamingText('');

    try {
      // 1. /圆桌 or /council or @全体 or @all — Real-time streaming multi-agent debate directly in chat
      if (parsed.kind === 'council') {
        const councilAgents = agents.slice(0, 4);
        const controller = new AbortController();
        abortRef.current = controller;
        const seenTurnIds = new Set<string>();
        const sections: string[] = [`> **4 人流式圆桌会议** · 议题：${parsed.topic}`];
        setStreamingMeta({
          agentName: 'Lemon 4 人圆桌',
          agentRole: `正在围绕「${parsed.topic}」实时轮流发言...`,
        });
        updateStreamingText(sections.join('\n\n'));
        let finalSummary = '';

        await streamCoworkGroupChat(
          {
            topic: parsed.topic,
            mode: 'debate',
            prompt: parsed.prompt,
            locale,
            agents: councilAgents.map((a) => ({
              id: a.id,
              name: a.name,
              role: a.role,
              department: a.department,
              systemPrompt: a.systemPrompt,
              personality: a.personality,
              personalityNote: a.personalityNote,
              thinkingStyle: a.thinkingStyle,
              providerId: a.providerId,
              modelId: a.modelId,
              temperature: a.temperature,
            })),
            previousMessages: [],
          },
          (evt) => {
            if (evt.type === 'step_start' && evt.senderName) {
              setStreamingMeta({
                agentName: `${evt.senderName}`,
                agentRole: evt.activity || `第 ${evt.step}/${evt.totalSteps} 步思考中…`,
              });
            } else if (evt.type === 'agent_turn' && evt.turn) {
              const tKey = evt.turn.turnId || `${evt.turn.agentId}_${evt.step}`;
              if (seenTurnIds.has(tKey)) return;
              seenTurnIds.add(tKey);
              sections.push(`### ${evt.turn.senderName}（${evt.turn.senderRole}）\n${evt.turn.content}`);
              updateStreamingText(sections.join('\n\n'));
            } else if (evt.type === 'synth_start') {
              setStreamingMeta({
                agentName: 'Lemon 汇总结论',
                agentRole: evt.activity || '正在提炼行动清单…',
              });
            } else if (evt.type === 'done' && evt.summary) {
              finalSummary = evt.summary;
            }
          },
          controller.signal
        );

        if (finalSummary) {
          sections.push('---', finalSummary);
        }
        onAppendMessage({ role: 'assistant', content: sections.join('\n\n') });
        showToast('流式圆桌已收敛，可一键「存为笔记」或前往「3D 工坊」生成战报卡片');
        return;
      }

      // 2. /集群 or /派发 — Dispatch safely with approval gate
      if (parsed.kind === 'cluster_dispatch') {
        setStreamingMeta({
          agentName: '集群调度中枢',
          agentRole: '正在分配局域网电脑与安全审批门禁...',
        });
        const res = await quickDispatchCluster({
          goal: parsed.goal,
          mode: 'cooperative_dag',
          actionType: 'ai_task',
          approvalPolicy: 'require_approval',
        });
        const job = res.job;
        const statusText =
          job.status === 'pending_approval'
            ? '待审批（已触发安全审批门禁，请前往「局域网集群」确认放行）'
            : job.status === 'running'
              ? '已派发至局域网电脑并行执行中'
              : job.status;
        const taskLines = job.subtasks
          .slice(0, 6)
          .map((st, i) => `- 子任务 ${i + 1}：**${st.title}**（状态：${st.status}）`)
          .join('\n');
        const reply = [
          `### 集群指令已受理：${job.title}`,
          `- 当前状态：**${statusText}**`,
          `- 子任务数：${job.subtasks.length} 个（审批策略：高风险人工确认）`,
          taskLines,
          job.finalSummary ? `\n---\n${job.finalSummary}` : '',
        ]
          .filter(Boolean)
          .join('\n');
        onAppendMessage({ role: 'assistant', content: reply });
        showToast('已生成集群任务卡，可前往「集群」页查看实时进度');
        return;
      }

      // 2.5 /do or /执行 — Launch autonomous harness run & stream step progress inline
      if (parsed.kind === 'harness') {
        const chief = agents[0];
        if (!chief) {
          throw new Error('No agent configured for autonomous execution.');
        }
        setStreamingMeta({
          agentName: chief.name,
          agentRole: t('harness.title'),
          avatarUrl: chief.avatar,
        });
        const started = await startHarnessRun({
          agentId: chief.id,
          agentName: chief.name,
          agentRole: chief.role,
          goal: parsed.goal,
          autonomyLevel: 'l1_workspace',
          maxSteps: 8,
          systemPrompt: chief.systemPrompt,
          trigger: 'chat_command',
        });
        const runId = started.run.id;
        const lines: string[] = [
          t('harness.chat.launched', { agent: chief.name, id: runId.slice(-8) }),
        ];
        updateStreamingText(lines.join('\n\n'));

        const controller = new AbortController();
        abortRef.current = controller;
        let finalRun: AgentRunRecord = started.run;

        await streamHarnessRun(
          runId,
          (evt) => {
            if (evt.type === 'snapshot') {
              finalRun = evt.run;
              if (evt.steps.length > 0) {
                const stepLines = evt.steps.map(
                  (s) => `- **${t(`harness.step.${s.kind}`)}** · ${s.title}`
                );
                updateStreamingText([lines[0], stepLines.join('\n')].join('\n\n'));
              }
            } else if (evt.type === 'step') {
              const s = evt.step;
              lines.push(`- **${t(`harness.step.${s.kind}`)}** · ${s.title}`);
              updateStreamingText(lines.join('\n'));
              if (evt.run) finalRun = evt.run;
            } else if (evt.type === 'status') {
              finalRun = evt.run;
            } else if (evt.type === 'done' && evt.run) {
              finalRun = evt.run;
            }
          },
          controller.signal
        );

        const statusStr = t(`harness.status.${finalRun.status}`);
        const summaryParts = [
          t('harness.chat.completed', {
            agent: finalRun.agentName,
            tools: finalRun.toolCallsCount,
            status: statusStr,
          }),
          finalRun.verified && typeof finalRun.criticScore === 'number'
            ? `**${t('harness.detail.verified')}** · ${t('harness.detail.criticScore', {
                score: finalRun.criticScore,
              })}`
            : '',
          finalRun.artifacts.length > 0
            ? `**${t('harness.detail.artifactsTitle')}:** ${finalRun.artifacts
                .map((a) => `\`${a}\``)
                .join(', ')}`
            : '',
          finalRun.finalSummary ? `\n---\n${finalRun.finalSummary}` : '',
          finalRun.error ? `\n---\n**${t('harness.detail.errorTitle')}:** ${finalRun.error}` : '',
        ].filter(Boolean);

        const created = onAppendMessage({
          role: 'assistant',
          content: summaryParts.join('\n\n'),
        });
        if (created && created.id) {
          setHarnessMsgIds((prev) => ({ ...prev, [created.id]: true }));
          recordSenderForMessage(created.id, chief);
        }
        showToast(t('harness.chat.openPanel'));
        return;
      }

      // 3. Direct @agent OR default Lemon personal assistant — Real-time SSE streaming
      const targetAgent = parsed.kind === 'direct_agent' ? parsed.agent : undefined;
      const promptToSend = parsed.kind === 'direct_agent' ? parsed.cleanPrompt : parsed.prompt;

      setStreamingMeta({
        agentName: targetAgent ? `${targetAgent.name}` : 'Lemon',
        agentRole: targetAgent
          ? `${targetAgent.role} · 已注入专属记忆与技能`
          : '个人参谋中枢',
        avatarUrl: targetAgent?.avatar,
      });

      const controller = new AbortController();
      abortRef.current = controller;

      const context = buildWorkspaceContextPayload({
        companyName: profile.companyName,
        companyMission: profile.companyMission,
        notes,
        events,
        agents,
        tasks,
      });

      const streamResult = await streamMuseChat(
        {
          message: promptToSend,
          history: chatMessages.map((m) => ({ role: m.role, content: m.content })),
          context,
          locale,
          targetAgentId: targetAgent?.id,
          targetAgent: targetAgent
            ? {
                name: targetAgent.name,
                role: targetAgent.role,
                department: targetAgent.department,
                systemPrompt: targetAgent.systemPrompt,
                personality: targetAgent.personality,
                personalityNote: targetAgent.personalityNote,
                thinkingStyle: targetAgent.thinkingStyle,
                providerId: targetAgent.providerId,
                modelId: targetAgent.modelId,
                temperature: targetAgent.temperature,
              }
            : undefined,
        },
        (evt) => {
          if (evt.type === 'meta' && evt.provider) {
            setStreamingMeta((prev) =>
              prev ? { ...prev, provider: evt.provider } : prev
            );
          } else if (evt.type === 'delta' && evt.text) {
            updateStreamingText((prev) => prev + evt.text);
          }
        },
        controller.signal
      );

      if (streamResult.fullText.trim()) {
        const created = onAppendMessage({ role: 'assistant', content: streamResult.fullText });
        if (targetAgent && created && created.id) {
          recordSenderForMessage(created.id, targetAgent);
        }
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        const partial = streamingTextRef.current.trim();
        if (partial) {
          const created = onAppendMessage({
            role: 'assistant',
            content: `${partial}\n\n*（${t('chat.stopped')}）*`,
          });
          if (parsed.kind === 'direct_agent' && created && created.id) {
            recordSenderForMessage(created.id, parsed.agent);
          }
        }
      } else {
        setError(err instanceof Error ? err.message : '对话请求失败，请稍后再试。');
      }
    } finally {
      abortRef.current = null;
      updateStreamingText('');
      setStreamingMeta(null);
      setLoading(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void handleSend();
  };

  const handleSaveReplyToNote = async (content: string) => {
    const firstLine = content
      .split('\n')
      .map((l) => l.replace(/^[#*\->\s]+/, '').trim())
      .find(Boolean);
    const title = (firstLine || 'Lemon 对话纪要').slice(0, 48);
    await onSaveAsNote({
      title,
      content,
      folder: '会议纪要',
      tags: ['Lemon 对话'],
      pinned: false,
      sourceAgent: 'Lemon',
    });
    showToast(`已归档至笔记库：《${title}》`);
  };

  const handleRememberToAgent = async (msgId: string, content: string) => {
    const senderMeta = messageSenders[msgId];
    const targetId = senderMeta?.agentId || agents[0]?.id || 'agent_chief';
    const targetName = senderMeta?.name || agents[0]?.name || 'Lemon';
    const clean = content
      .replace(/[#*>`]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 260);
    if (!clean) return;
    try {
      await createAgentMemory(targetId, {
        title: clean.slice(0, 26),
        content: clean,
        category: 'decision',
        pinned: true,
      });
      setSavedMemoryKeys((prev) => ({ ...prev, [msgId]: true }));
      showToast(`记住了！已写入 ${targetName} 的专属长期记忆`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '写入记忆失败，请稍后重试。');
    }
  };

  const handleDistillSkill = async (msgId: string, content: string) => {
    const senderMeta = messageSenders[msgId];
    const targetId = senderMeta?.agentId || agents[0]?.id || 'agent_chief';
    const targetName = senderMeta?.name || agents[0]?.name || 'Lemon';
    try {
      const res = await distillAgentSkill(targetId, { content, sourceHint: '对话回复' });
      setDistilledSkillKeys((prev) => ({ ...prev, [msgId]: true }));
      showToast(`已提炼技能「${res.skill.name}」存入 ${targetName} 专属空间`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '提炼技能失败，请稍后重试。');
    }
  };

  const handleTurnReplyToTask = async (content: string) => {
    const firstLine = content
      .split('\n')
      .map((l) => l.replace(/^[#*\->\s]+/, '').trim())
      .find(Boolean);
    const title = (firstLine || '来自 Lemon 对话的跟进任务').slice(0, 60);
    const recommended = recommendBestAgent(agents, title, content);
    await onCreateTask({
      title,
      description: content.slice(0, 1200),
      assigneeAgentId: recommended?.id || agents[0]?.id || '',
      priority: 'medium',
      status: 'backlog',
      deliverable: '',
    });
    showToast(`已创建公司任务并指派给 ${recommended?.name || '团队成员'}`);
  };

  const handleQuickNoteSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!quickNoteTitle.trim()) {
      setQuickNoteError('请填写灵感标题');
      return;
    }
    setQuickNoteError(null);
    await onSaveAsNote({
      title: quickNoteTitle.trim(),
      content: quickNoteBody.trim() || quickNoteTitle.trim(),
      folder: '灵感随笔',
      tags: ['速记'],
      pinned: false,
      sourceAgent: '用户',
    });
    setQuickNoteTitle('');
    setQuickNoteBody('');
    showToast('已保存至知识笔记库');
  };

  const appendChip = (prefix: string) => {
    setInput((prev) => {
      const trimmed = prev.trimStart();
      if (trimmed.startsWith(prefix.trim())) return prev;
      return `${prefix}${trimmed}`;
    });
    window.setTimeout(() => inputRef.current?.focus(), 20);
  };

  return (
    <div className="flex flex-col xl:flex-row gap-5 xl:h-[calc(100dvh-7.5rem)] xl:min-h-[420px]">
      {/* Main Conversational Canvas (Discord-style viewport-locked shell) */}
      <section className="relative flex-1 min-w-0 h-[calc(100dvh-8.75rem)] lg:h-[calc(100dvh-7.5rem)] min-h-[380px] xl:h-full flex flex-col bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="shrink-0 flex items-center justify-between gap-3 px-4 sm:px-5 py-3 border-b border-slate-200">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/lemon-mark.svg"
              alt="Lemon"
              className="w-9 h-9 rounded-xl border border-amber-200 bg-amber-50/70 p-1 shrink-0"
            />
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-semibold text-slate-900 truncate">
                {t('nav.chat')}
              </h2>
              <p className="text-[11px] text-slate-500 truncate mt-0.5">
                {notes.length} {t('nav.notes')} · {todayEvents.length} {t('chat.rightRail.schedule')}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              aria-label={t('chat.search')}
              onClick={() => {
                setShowSearch((prev) => !prev);
                if (showSearch) setSearchQuery('');
              }}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                showSearch
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'text-slate-600 bg-slate-50 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <Search className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t('chat.search')}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowOnboarding((prev) => !prev)}
              className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg transition-colors whitespace-nowrap"
            >
              <HelpCircle className="w-3.5 h-3.5" />
              {t('chat.onboarding')}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('collab')}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {t('chat.openStudio')}
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label={rightRailOpen ? t('chat.rightRail.collapse') : t('chat.rightRail.expand')}
              title={rightRailOpen ? t('chat.rightRail.collapse') : t('chat.rightRail.expand')}
              onClick={toggleRightRail}
              className="hidden xl:inline-flex items-center justify-center p-1.5 text-slate-600 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors shrink-0"
            >
              {rightRailOpen ? (
                <PanelRightClose className="w-4 h-4" />
              ) : (
                <PanelRightOpen className="w-4 h-4" />
              )}
            </button>
          </div>
        </div>

        {/* Inline Discord-style message search bar */}
        {showSearch && (
          <div className="shrink-0 px-4 sm:px-5 py-2.5 bg-[#F8FAFC] border-b border-slate-200 flex items-center gap-2">
            <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('chat.searchPlaceholder')}
              autoFocus
              className="flex-1 bg-transparent text-xs text-slate-800 focus:outline-none"
            />
            {searchQuery && (
              <span className="text-[11px] text-slate-500 whitespace-nowrap">
                匹配 {filteredMessages.length} 条
              </span>
            )}
            <button
              type="button"
              aria-label="关闭搜索"
              onClick={() => {
                setSearchQuery('');
                setShowSearch(false);
              }}
              className="text-slate-400 hover:text-slate-700"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {feedback && (
          <div
            role="status"
            className="shrink-0 mx-5 mt-3 px-3.5 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg"
          >
            {feedback}
          </div>
        )}

        {/* Message Stream (internal scroll only — pinned header & bottom composer!) */}
        <div
          ref={scrollBoxRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            const atBottom = isNearBottom(el.scrollHeight, el.scrollTop, el.clientHeight);
            setNearBottom(atBottom);
            if (atBottom && unreadCount > 0) setUnreadCount(0);
          }}
          className="relative flex-1 min-h-0 overflow-y-auto px-5 py-5 space-y-5"
        >
          {/* Discord-style load older window button */}
          {hiddenCount > 0 && !searchQuery.trim() && (
            <div className="flex justify-center">
              <button
                type="button"
                onClick={() => {
                  const el = scrollBoxRef.current;
                  const prevH = el?.scrollHeight || 0;
                  setVisibleCount((c) => c + 30);
                  window.requestAnimationFrame(() => {
                    if (el) el.scrollTop += el.scrollHeight - prevH;
                  });
                }}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-full transition-colors"
              >
                ↑ 加载更早的 30 条消息（还有 {hiddenCount} 条）
              </button>
            </div>
          )}
          {/* First-Run 30-Second Aha! Cards (horizontal strip on mobile so composer stays visible!) */}
          {showOnboarding && (
            <div className="rounded-xl border border-amber-200 bg-gradient-to-br from-amber-50/90 via-white to-blue-50/50 p-3 sm:p-4 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-900">
                    <Sparkles className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{t('chat.onboarding')}</span>
                  </p>
                </div>
                <button
                  type="button"
                  aria-label={t('common.close')}
                  onClick={dismissOnboarding}
                  className="p-1 text-slate-400 hover:text-slate-700 rounded-md shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex gap-2 overflow-x-auto no-scrollbar pb-0.5 sm:grid sm:grid-cols-3 sm:overflow-visible">
                {[
                  {
                    id: 'fruit_lemon',
                    emoji: '🍋',
                    title: '柠檬参谋长',
                    badge: '今日与变现',
                    desc: '梳理今天高优重点与离现金流最近的 1 个行动',
                    prompt: onboardingSteps[0]?.prompt || '帮我梳理今天的日程安排与最快变现行动清单',
                  },
                  {
                    id: 'fruit_peach',
                    emoji: '🍑',
                    title: '水蜜桃产品',
                    badge: '拆解 PRD',
                    desc: '把模糊灵感拆成 1 页需求文档与验收清单',
                    prompt: '@Peach 帮我把「一人公司 AI 助手」拆成 1 页可落地的首版 PRD 与验收清单',
                  },
                  {
                    id: 'fruit_blueberry',
                    emoji: '🫐',
                    title: '蓝莓圆桌会',
                    badge: '4 人审辩',
                    desc: '召集 4 位成员从商业/产品/架构/运营实时开辩',
                    prompt: '/圆桌 评估本周产品迭代、技术风险与局域网多机分工',
                  },
                ].map((card) => (
                  <button
                    key={card.id}
                    type="button"
                    disabled={loading}
                    onClick={() => {
                      dismissOnboarding();
                      showToast(`已唤醒「${card.title}」，正在实时输出…`);
                      void handleSend(card.prompt);
                    }}
                    className="w-[220px] sm:w-auto shrink-0 p-2.5 sm:p-3 rounded-xl bg-white border border-slate-200 hover:border-amber-300 hover:shadow-xs text-left transition-all disabled:opacity-50"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 whitespace-nowrap">
                        <span className="text-base leading-none">{card.emoji}</span>
                        <span>{card.title}</span>
                      </span>
                      <span className="hidden sm:inline-block text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 shrink-0 whitespace-nowrap">
                        {card.badge}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-1 leading-snug line-clamp-2">
                      {card.desc}
                    </p>
                  </button>
                ))}
              </div>
            </div>
          )}

          {visibleMessages.map((msg, idx) => {
            const sender = msg.role === 'assistant' ? messageSenders[msg.id] : undefined;
            const agentObj = sender ? agents.find((a) => a.id === sender.agentId) : undefined;
            const remembered = Boolean(savedMemoryKeys[msg.id]);
            const menuOpen = openMenuMsgId === msg.id;
            const dateLabel = formatChatDateDivider(msg.timestamp, today);
            const prevDateLabel =
              idx > 0 ? formatChatDateDivider(visibleMessages[idx - 1].timestamp, today) : '';
            const showDateDivider = idx === 0 || dateLabel !== prevDateLabel;

            return (
              <div key={msg.id} className="space-y-4">
                {showDateDivider && (
                  <div className="flex items-center gap-3 select-none">
                    <div className="h-px flex-1 bg-slate-200/80" />
                    <span className="text-[10px] font-medium text-slate-400 px-2 py-0.5 rounded-full bg-slate-50 border border-slate-200/70">
                      {dateLabel}
                    </span>
                    <div className="h-px flex-1 bg-slate-200/80" />
                  </div>
                )}
                <div
                  className={`flex gap-3 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                {msg.role === 'assistant' &&
                  (agentObj ? (
                    <AgentAvatar src={agentObj.avatar} name={agentObj.name} size="sm" />
                  ) : (
                    <img
                      src="/lemon-mark.svg"
                      alt="Lemon"
                      className="w-8 h-8 rounded-lg border border-amber-200 bg-amber-50 p-0.5 shrink-0"
                    />
                  ))}
                <div
                  className={`max-w-2xl rounded-xl px-4 py-3 ${
                    msg.role === 'user'
                      ? 'bg-slate-900 text-white text-sm leading-relaxed'
                      : 'bg-[#F8FAFC] border border-slate-200 text-slate-800'
                  }`}
                >
                  {msg.role === 'user' ? (
                    <p className="whitespace-pre-wrap">{msg.content}</p>
                  ) : (
                    <>
                      {sender && (
                        <div className="flex items-center gap-1.5 mb-2 text-[11px] font-medium text-blue-700">
                          <span>{sender.name}</span>
                          <span className="text-slate-400">·</span>
                          <span className="text-slate-500">{sender.role}</span>
                        </div>
                      )}
                      <MarkdownView content={msg.content} />
                      <div className="flex flex-wrap items-center gap-1.5 mt-3 pt-2.5 border-t border-slate-200/80">
                        {harnessMsgIds[msg.id] && (
                          <button
                            type="button"
                            onClick={() => onNavigate('company')}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-md transition-colors whitespace-nowrap"
                          >
                            <Bot className="w-3.5 h-3.5" />
                            {t('harness.chat.openPanel')}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleSaveReplyToNote(msg.content)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-200/70 rounded-md transition-colors whitespace-nowrap"
                        >
                          <BookmarkPlus className="w-3.5 h-3.5" />
                          {t('chat.saveNote')}
                        </button>
                        <button
                          type="button"
                          disabled={remembered}
                          onClick={() => void handleRememberToAgent(msg.id, msg.content)}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                            remembered
                              ? 'text-emerald-700 bg-emerald-50'
                              : 'text-amber-800 hover:bg-amber-100/80'
                          }`}
                        >
                          <Brain className="w-3.5 h-3.5" />
                          {remembered ? '✓' : t('chat.remember')}
                        </button>
                        <div className="relative" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            aria-label={t('chat.moreActions')}
                            aria-expanded={menuOpen}
                            onClick={() => setOpenMenuMsgId((prev) => (prev === msg.id ? null : msg.id))}
                            className="inline-flex items-center justify-center p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 rounded-md transition-colors"
                          >
                            <MoreHorizontal className="w-4 h-4" />
                          </button>
                          {menuOpen && (
                            <div
                              role="menu"
                              className="absolute left-0 bottom-full mb-1.5 z-30 min-w-[148px] bg-white border border-slate-200 rounded-xl shadow-lg p-1 space-y-0.5"
                            >
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setOpenMenuMsgId(null);
                                  void handleTurnReplyToTask(msg.content);
                                }}
                                className="w-full flex items-center gap-2 px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-lg whitespace-nowrap"
                              >
                                <ClipboardPlus className="w-3.5 h-3.5 shrink-0" />
                                <span>{t('chat.createTask')}</span>
                              </button>
                              <button
                                type="button"
                                role="menuitem"
                                disabled={Boolean(distilledSkillKeys[msg.id])}
                                onClick={() => {
                                  setOpenMenuMsgId(null);
                                  void handleDistillSkill(msg.id, msg.content);
                                }}
                                className="w-full flex items-center gap-2 px-2.5 py-2 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded-lg whitespace-nowrap disabled:opacity-50"
                              >
                                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                                <span>{t('chat.distillSkill')}</span>
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </>
                  )}
                </div>
                </div>
              </div>
            );
          })}

          {searchQuery.trim() && visibleMessages.length === 0 && (
            <p className="text-center text-xs text-slate-400 py-8">
              没有找到包含「{searchQuery}」的消息
            </p>
          )}

          {loading && (
            <div className="flex items-start gap-3">
              {streamingMeta?.avatarUrl ? (
                <AgentAvatar src={streamingMeta.avatarUrl} name={streamingMeta.agentName} size="sm" />
              ) : (
                <img
                  src="/lemon-mark.svg"
                  alt="Lemon"
                  className="w-8 h-8 rounded-lg border border-amber-200 bg-amber-50 p-0.5 shrink-0 animate-pulse"
                />
              )}
              <div className="max-w-2xl px-4 py-3 rounded-xl bg-[#F8FAFC] border border-blue-200 text-slate-800">
                <div className="flex items-center gap-2 text-[11px] font-medium text-blue-700 mb-1.5">
                  <span>{streamingMeta?.agentName || 'Lemon'}</span>
                  <span className="text-slate-400">·</span>
                  <span className="text-slate-500">
                    {streamingMeta?.provider || streamingMeta?.agentRole || '正在思考...'}
                  </span>
                </div>
                {streamingText ? (
                  <MarkdownView content={streamingText} />
                ) : (
                  <p className="text-sm text-slate-500">正在实时生成回复...</p>
                )}
              </div>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="px-4 py-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700"
            >
              {error}
            </div>
          )}
          <div ref={streamEndRef} />
        </div>

        {/* Floating Discord-style Jump-to-Latest Pill */}
        {!nearBottom && (
          <div className="pointer-events-none relative h-0">
            <button
              type="button"
              onClick={() => scrollToLatest('smooth')}
              className="pointer-events-auto absolute bottom-3 left-1/2 -translate-x-1/2 z-20 inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-slate-900/92 hover:bg-slate-800 backdrop-blur-md rounded-full shadow-md border border-slate-700/60 transition-all"
            >
              <ArrowDown className="w-3.5 h-3.5" />
              {unreadCount > 0 ? t('chat.unreadMessages', { count: unreadCount }) : t('chat.jumpBottom')}
            </button>
          </div>
        )}

        {/* Unified Single-Source Command Chips + Composer (no duplicate QUICK_PROMPTS, hidden scrollbar) */}
        <div className="shrink-0 z-10 border-t border-slate-200 p-3 sm:p-4 space-y-2 bg-white">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {quickChips.map((chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={() => appendChip(chip.prefix)}
                className={`px-2.5 py-1 text-xs font-medium rounded-full whitespace-nowrap shrink-0 border transition-colors ${
                  chip.group === 'council'
                    ? 'text-amber-800 bg-amber-50 hover:bg-amber-100 border-amber-200'
                    : chip.group === 'cluster'
                      ? 'text-blue-800 bg-blue-50 hover:bg-blue-100 border-blue-200'
                      : 'text-slate-700 bg-slate-100 hover:bg-slate-200 border-transparent'
                }`}
              >
                {chip.label}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="flex items-center gap-2">
            <label htmlFor="lemon-chat-input" className="sr-only">
              {t('chat.composerPlaceholder')}
            </label>
            <input
              ref={inputRef}
              id="lemon-chat-input"
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={t('chat.composerPlaceholder')}
              className="flex-1 min-w-0 min-h-[44px] px-3.5 py-2.5 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/25 focus:border-[#2563EB]"
            />
            {loading && abortRef.current ? (
              <button
                type="button"
                onClick={handleStopStream}
                aria-label={t('chat.stop')}
                className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 py-2.5 text-sm font-medium text-white bg-rose-600 hover:bg-rose-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span className="hidden sm:inline">{t('chat.stop')}</span>
              </button>
            ) : (
              <button
                type="submit"
                disabled={loading || !input.trim()}
                aria-label={t('chat.send')}
                className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 py-2.5 text-sm font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <Send className="w-4 h-4" />
                <span className="hidden sm:inline">{t('chat.send')}</span>
              </button>
            )}
          </form>
        </div>
      </section>

      {/* Right Context Rail (collapsible on xl) */}
      <aside
        className={`w-full xl:w-80 shrink-0 flex flex-col gap-5 xl:overflow-y-auto xl:pr-0.5 ${
          rightRailOpen ? '' : 'xl:hidden'
        }`}
      >
        {/* Today Schedule Card */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3.5">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Calendar className="w-4 h-4 text-slate-500" />
              {t('chat.rightRail.schedule')}
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('schedule')}
              className="text-xs font-medium text-[#2563EB] hover:underline whitespace-nowrap"
            >
              {t('common.all')}
            </button>
          </div>

          {todayEvents.length === 0 ? (
            <p className="text-xs text-slate-500 py-2">今日暂无排期日程，可前往日程页添加。</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {todayEvents.slice(0, 4).map((evt) => (
                <li key={evt.id} className="py-2.5 first:pt-0 last:pb-0 flex items-start gap-2.5">
                  <button
                    type="button"
                    aria-label={evt.completed ? `取消完成 ${evt.title}` : `标记完成 ${evt.title}`}
                    onClick={() => void onToggleEvent(evt.id, !evt.completed)}
                    className="mt-0.5 text-slate-400 hover:text-[#2563EB] transition-colors shrink-0"
                  >
                    {evt.completed ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    ) : (
                      <Circle className="w-4 h-4" />
                    )}
                  </button>
                  <div className="min-w-0 flex-1">
                    <p
                      className={`text-sm font-medium truncate ${
                        evt.completed ? 'line-through text-slate-400' : 'text-slate-900'
                      }`}
                    >
                      {evt.title}
                    </p>
                    <p className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                      {evt.startTime} - {evt.endTime} · {evt.category}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Quick Note Capture */}
        <form
          onSubmit={handleQuickNoteSubmit}
          className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <FileText className="w-4 h-4 text-slate-500" />
              {t('chat.rightRail.quickNote')}
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('notes')}
              className="text-xs font-medium text-[#2563EB] hover:underline whitespace-nowrap"
            >
              {t('nav.notes')}
            </button>
          </div>
          <label htmlFor="quick-note-title" className="sr-only">
            灵感标题
          </label>
          <input
            id="quick-note-title"
            type="text"
            value={quickNoteTitle}
            onChange={(e) => setQuickNoteTitle(e.target.value)}
            placeholder={t('notes.newNote')}
            className="w-full px-3 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
          />
          <label htmlFor="quick-note-body" className="sr-only">
            灵感内容
          </label>
          <textarea
            id="quick-note-body"
            rows={2}
            value={quickNoteBody}
            onChange={(e) => setQuickNoteBody(e.target.value)}
            placeholder={t('chat.rightRail.quickNote')}
            className="w-full px-3 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg resize-none focus:outline-none focus:border-[#2563EB]"
          />
          {quickNoteError && <p className="text-xs text-red-600">{quickNoteError}</p>}
          <button
            type="submit"
            className="w-full min-h-[40px] px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors"
          >
            {t('chat.quickSaveNote')}
          </button>
        </form>

        {/* Company Snapshot */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Users className="w-4 h-4 text-slate-500" />
              {profile.companyName}
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('company')}
              className="text-xs font-medium text-[#2563EB] hover:underline whitespace-nowrap"
            >
              管理团队
            </button>
          </div>
          <div className="grid grid-cols-2 gap-3 text-left">
            <div className="p-3 rounded-lg bg-[#F8FAFC] border border-slate-100">
              <p className="text-xs text-slate-500">在岗智能体</p>
              <p className="text-xl font-semibold text-slate-900 tabular-nums mt-1">
                {agents.length}
              </p>
            </div>
            <div className="p-3 rounded-lg bg-[#F8FAFC] border border-slate-100">
              <p className="text-xs text-slate-500">待推进任务</p>
              <p className="text-xl font-semibold text-slate-900 tabular-nums mt-1">
                {pendingTasks.length}
              </p>
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
}
