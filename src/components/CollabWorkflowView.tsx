import { lazy, Suspense, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowRight,
  BarChart3,
  BookmarkPlus,
  CheckCircle2,
  ClipboardList,
  Download,
  Eye,
  EyeOff,
  FileCheck2,
  FolderLock,
  GitBranch,
  MoreHorizontal,
  Pin,
  Play,
  Plus,
  Search,
  Send,
  Server,
  Square,
  Trash2,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { AgentAvatar } from './AgentAvatar';
import { ActionSandboxPanel } from './ActionSandboxPanel';
import { BattleReportCardModal } from './BattleReportCardModal';
import { MarkdownView } from './MarkdownView';
import type { AgentLiveState } from './VisualOfficeStage';
import {
  buildWorkspaceContextPayload,
  deleteBattleReport,
  dispatchGatewayPayload,
  fetchAgentSpaceSummaries,
  fetchBattleReports,
  pingGatewayConnector,
  runWorkflowStep,
  saveBattleReport,
  streamCoworkGroupChat,
  updateBattleReport,
} from '../lib/apiClient';
import {
  buildBattleReportFromSession,
  deduplicateCoworkMessages,
  exportBattleReportMarkdown,
  mergeBattleReports,
  migrateBattleReportStore,
  type BattleReportCard,
} from '../utils/battleReportLogic';
import {
  filterChatMessages,
  formatChatDateDivider,
  isNearBottom,
  sliceVisibleChatWindow,
} from '../utils/chatViewportLogic';

const VisualOfficeStage = lazy(() =>
  import('./VisualOfficeStage').then((m) => ({ default: m.VisualOfficeStage }))
);
import {
  computeGroupChatStats,
  getPersonalityMeta,
  getThinkingStyleMeta,
} from '../utils/studio3dLogic';
import { generateDocId, validateWorkflowDraft } from '../utils/workspaceLogic';
import type {
  AgentActionState,
  AgentConfig,
  AgentExpression,
  AgentPersonality,
  AgentSpaceSummary,
  AgentThinkingStyle,
  CompanyTask,
  ConnectorProtocol,
  CoworkMessage,
  CoworkMode,
  CoworkSession,
  Note,
  ScheduleEvent,
  ServerConnector,
  StudioSceneTemplate,
  TriggerType,
  UserWorkspace,
  Workflow,
  WorkflowStep,
} from '../types';

interface CollabWorkflowViewProps {
  profile: UserWorkspace;
  notes: Note[];
  events: ScheduleEvent[];
  agents: AgentConfig[];
  tasks: CompanyTask[];
  workflows: Workflow[];
  coworkSessions: CoworkSession[];
  connectors: ServerConnector[];
  onCreateCowork: (draft: Omit<CoworkSession, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>) => Promise<CoworkSession>;
  onUpdateCowork: (id: string, updates: Partial<Pick<CoworkSession, 'topic' | 'mode' | 'participantAgentIds' | 'status' | 'summary' | 'messages'>>) => Promise<void>;
  onCreateWorkflow: (draft: Omit<Workflow, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>) => Promise<Workflow>;
  onUpdateWorkflow: (id: string, updates: Partial<Pick<Workflow, 'name' | 'description' | 'triggerType' | 'triggerSchedule' | 'enabled' | 'steps' | 'lastRunSummary'>>) => Promise<void>;
  onDeleteWorkflow: (id: string) => Promise<void>;
  onSaveAsNote: (draft: Omit<Note, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>) => Promise<Note>;
  onCreateConnector: (draft: Omit<ServerConnector, 'id' | 'lastStatus' | 'lastLatencyMs' | 'updatedAt'>) => ServerConnector;
  onUpdateConnector: (id: string, updates: Partial<Omit<ServerConnector, 'id'>>) => void;
  onDeleteConnector: (id: string) => void;
  onOpenAgentSpace: (agentId: string) => void;
  onDirectChatAgent?: (agentName: string) => void;
  initialSceneTemplate?: StudioSceneTemplate;
  initialCoworkPrompt?: string;
  onConsumeTourPreset?: () => void;
}

const MODE_LABELS: Record<CoworkMode, string> = {
  relay: 'SOP 接力流水线',
  debate: '多视角审辩',
  pair: '结伴深度共创',
};

const TRIGGER_LABELS: Record<TriggerType, string> = {
  manual: '手动触发',
  schedule: '定时心跳触发',
  note_created: '笔记新增触发',
};

const PROTOCOL_LABELS: Record<ConnectorProtocol, string> = {
  self_hosted: '自建 Go/Node 中继服务',
  webhook: 'Webhook 回调网关',
  mcp: 'MCP 工具服务节点',
  rest_bridge: 'REST API 桥接',
};

export function CollabWorkflowView({
  profile,
  notes,
  events,
  agents,
  tasks,
  workflows,
  coworkSessions,
  connectors,
  onCreateCowork,
  onUpdateCowork,
  onCreateWorkflow,
  onUpdateWorkflow,
  onDeleteWorkflow,
  onSaveAsNote,
  onCreateConnector,
  onUpdateConnector,
  onDeleteConnector,
  onOpenAgentSpace,
  onDirectChatAgent,
  initialSceneTemplate,
  initialCoworkPrompt,
  onConsumeTourPreset,
}: CollabWorkflowViewProps) {
  const { t } = useI18n();
  const [subTab, setSubTab] = useState<'cowork' | 'sandbox' | 'workflows' | 'gateway'>('cowork');
  const [showStudio, setShowStudio] = useState(true);
  const [showReportsDrawer, setShowReportsDrawer] = useState(false);
  const [showRoomMenu, setShowRoomMenu] = useState(false);
  const [sceneTemplate, setSceneTemplate] = useState<StudioSceneTemplate>(initialSceneTemplate || 'warm');
  const [spaceSummaries, setSpaceSummaries] = useState<Record<string, AgentSpaceSummary>>({});
  const [toast, setToast] = useState<string | null>(null);
  const [agentLiveStates, setAgentLiveStates] = useState<Record<string, AgentLiveState>>({});
  const [activeSpeakerAgentId, setActiveSpeakerAgentId] = useState<string | null>(null);
  const [liveProgress, setLiveProgress] = useState<{ pct: number; label: string } | null>(null);
  const [showStatsPanel, setShowStatsPanel] = useState(false);
  const [showSummaryPanel, setShowSummaryPanel] = useState(false);
  const [latestSnapshotUrl, setLatestSnapshotUrl] = useState<string | undefined>(undefined);
  const [battleReports, setBattleReports] = useState<BattleReportCard[]>(() => {
    try {
      const raw = window.localStorage.getItem('lemon_battle_reports_v1');
      return raw ? migrateBattleReportStore(JSON.parse(raw)).reports : [];
    } catch {
      return [];
    }
  });
  const [activeReportModal, setActiveReportModal] = useState<BattleReportCard | null>(null);
  const coworkAbortRef = useRef<AbortController | null>(null);
  const coworkScrollRef = useRef<HTMLDivElement | null>(null);
  const [cwVisibleCount, setCwVisibleCount] = useState(30);
  const [cwNearBottom, setCwNearBottom] = useState(true);
  const [cwUnreadCount, setCwUnreadCount] = useState(0);
  const [cwShowSearch, setCwShowSearch] = useState(false);
  const [cwSearchQuery, setCwSearchQuery] = useState('');

  useEffect(() => {
    fetchBattleReports()
      .then((res) => {
        setBattleReports((prev) => {
          const merged = mergeBattleReports(prev, res.reports);
          try {
            window.localStorage.setItem(
              'lemon_battle_reports_v1',
              JSON.stringify({ schemaVersion: 1, reports: merged.slice(0, 30) })
            );
          } catch {
            // ignore quota errors
          }
          return merged;
        });
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    fetchAgentSpaceSummaries()
      .then((res) => {
        const map: Record<string, AgentSpaceSummary> = {};
        for (const s of res.summaries) map[s.agentId] = s;
        setSpaceSummaries(map);
      })
      .catch(() => {});
  }, []);

  // --- Co-Work Room State ---
  const [selectedSessionId, setSelectedSessionId] = useState<string>(coworkSessions[0]?.id || '');
  const [showNewSession, setShowNewSession] = useState(false);
  const [newTopic, setNewTopic] = useState('');
  const [newMode, setNewMode] = useState<CoworkMode>('relay');
  const [selectedParticipantIds, setSelectedParticipantIds] = useState<string[]>(
    agents.slice(0, 3).map((a) => a.id)
  );
  const [sessionError, setSessionError] = useState<string | null>(null);

  const [coworkPrompt, setCoworkPrompt] = useState(initialCoworkPrompt || '');
  const [coworkRunning, setCoworkRunning] = useState(false);
  const [coworkError, setCoworkError] = useState<string | null>(null);

  useEffect(() => {
    if (initialSceneTemplate || initialCoworkPrompt) {
      if (initialSceneTemplate) setSceneTemplate(initialSceneTemplate);
      if (initialCoworkPrompt) setCoworkPrompt(initialCoworkPrompt);
      setSubTab('cowork');
      setShowStudio(true);
      onConsumeTourPreset?.();
    }
  }, [initialSceneTemplate, initialCoworkPrompt, onConsumeTourPreset]);

  // --- Workflow Builder & Runner State ---
  const [showWorkflowForm, setShowWorkflowForm] = useState(false);
  const [wfName, setWfName] = useState('');
  const [wfDesc, setWfDesc] = useState('');
  const [wfTrigger, setWfTrigger] = useState<TriggerType>('manual');
  const [wfSchedule, setWfSchedule] = useState('每日 08:30');
  const [wfSteps, setWfSteps] = useState<WorkflowStep[]>([
    {
      id: 'st_1',
      title: '梳理输入与现状',
      agentId: agents[0]?.id || '',
      instruction: '汇总当前工作台上下文并列出核心问题。',
      outputAction: 'pass_next',
    },
    {
      id: 'st_2',
      title: '输出落地执行方案',
      agentId: agents[1]?.id || agents[0]?.id || '',
      instruction: '承接上一节点结论，形成可直接执行的行动清单。',
      outputAction: 'save_note',
    },
  ]);
  const [wfFormError, setWfFormError] = useState<string | null>(null);

  const [runningWorkflowId, setRunningWorkflowId] = useState<string | null>(null);
  const [stepProgress, setStepProgress] = useState<Record<string, 'pending' | 'running' | 'done'>>({});
  const [wfRunError, setWfRunError] = useState<string | null>(null);

  // --- Server Gateway State ---
  const [showConnForm, setShowConnForm] = useState(false);
  const [connName, setConnName] = useState('');
  const [connProtocol, setConnProtocol] = useState<ConnectorProtocol>('self_hosted');
  const [connUrl, setConnUrl] = useState('');
  const [connDesc, setConnDesc] = useState('');
  const [connAgentId, setConnAgentId] = useState(agents[0]?.id || '');
  const [connFormError, setConnFormError] = useState<string | null>(null);
  const [busyConnId, setBusyConnId] = useState<string | null>(null);
  const [gatewayLog, setGatewayLog] = useState<{ title: string; detail: string; isError?: boolean } | null>(null);

  const activeSession = useMemo(
    () => coworkSessions.find((s) => s.id === selectedSessionId) || coworkSessions[0] || null,
    [coworkSessions, selectedSessionId]
  );

  // Snap straight to newest message whenever switching Discord-style channel
  useEffect(() => {
    setCwVisibleCount(30);
    setCwUnreadCount(0);
    setCwNearBottom(true);
    setCwSearchQuery('');
    window.requestAnimationFrame(() => {
      const el = coworkScrollRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    });
  }, [activeSession?.id]);

  // Smart scroll follow when new streamed messages arrive
  useEffect(() => {
    const el = coworkScrollRef.current;
    if (!el || !activeSession) return;
    if (cwNearBottom) {
      el.scrollTop = el.scrollHeight;
    } else if (activeSession.messages.length > 0) {
      setCwUnreadCount((c) => c + 1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSession?.messages.length, coworkRunning]);

  const latestSnippetsByAgent = useMemo(() => {
    const map: Record<string, string> = {};
    if (!activeSession) return map;
    for (const msg of activeSession.messages) {
      if (msg.senderType === 'agent' && msg.agentId) {
        map[msg.agentId] = msg.content.replace(/\s+/g, ' ').slice(0, 60);
      }
    }
    return map;
  }, [activeSession]);

  const handleToggleSessionParticipant = (agentId: string) => {
    if (!activeSession) return;
    const exists = activeSession.participantAgentIds.includes(agentId);
    const next = exists
      ? activeSession.participantAgentIds.filter((id) => id !== agentId)
      : [...activeSession.participantAgentIds, agentId];
    if (next.length === 0) {
      flashToast('圆桌协作室至少需要保留 1 位智能体');
      return;
    }
    void onUpdateCowork(activeSession.id, { participantAgentIds: next });
  };

  const flashToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 3200);
  };

  const toggleParticipant = (agentId: string) => {
    setSelectedParticipantIds((prev) =>
      prev.includes(agentId) ? prev.filter((id) => id !== agentId) : [...prev, agentId]
    );
  };

  const handleCreateSession = async (e: FormEvent) => {
    e.preventDefault();
    if (!newTopic.trim()) {
      setSessionError('请填写结伴工作主题。');
      return;
    }
    if (selectedParticipantIds.length === 0) {
      setSessionError('请至少选择 1 位智能体加入结伴协作。');
      return;
    }
    setSessionError(null);
    const created = await onCreateCowork({
      topic: newTopic.trim(),
      mode: newMode,
      participantAgentIds: selectedParticipantIds,
      status: 'active',
      summary: '',
      messages: [],
    });
    setSelectedSessionId(created.id);
    setNewTopic('');
    setShowNewSession(false);
    flashToast(`已创建结伴协作房间：${created.topic}`);
  };

  const handleInviteAllAgents = () => {
    if (!activeSession) return;
    const allIds = agents.map((a) => a.id);
    void onUpdateCowork(activeSession.id, { participantAgentIds: allIds });
    flashToast(`已将全部 ${allIds.length} 位智能体拉入群聊（共享同一 API Key）`);
  };

  const handleStopCowork = () => {
    coworkAbortRef.current?.abort();
    coworkAbortRef.current = null;
  };

  const groupStats = useMemo(
    () => (activeSession ? computeGroupChatStats(activeSession.messages, agents) : null),
    [activeSession, agents]
  );

  const handleRunCowork = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeSession || !coworkPrompt.trim() || coworkRunning) return;
    setCoworkError(null);
    setCoworkRunning(true);
    setLiveProgress({ pct: 5, label: '正在召集成员入座并准备群聊上下文…' });

    const promptText = coworkPrompt.trim();
    setCoworkPrompt('');

    const participatingAgents = activeSession.participantAgentIds
      .map((id) => agents.find((a) => a.id === id))
      .filter((a): a is AgentConfig => Boolean(a));

    const effectiveAgents = participatingAgents.length > 0 ? participatingAgents : agents.slice(0, 4);

    const userMsg: CoworkMessage = {
      id: generateDocId('cwm'),
      senderType: 'user',
      agentId: '',
      senderName: profile.displayName || '创始人',
      senderRole: '发起人',
      content: promptText,
      timestamp: new Date().toISOString(),
    };

    const accumulated: CoworkMessage[] = [...activeSession.messages, userMsg];
    setCwNearBottom(true);
    setCwUnreadCount(0);
    await onUpdateCowork(activeSession.id, { messages: accumulated });
    window.requestAnimationFrame(() => {
      if (coworkScrollRef.current) {
        coworkScrollRef.current.scrollTop = coworkScrollRef.current.scrollHeight;
      }
    });

    const controller = new AbortController();
    coworkAbortRef.current = controller;

    try {
      await streamCoworkGroupChat(
        {
          topic: activeSession.topic,
          mode: activeSession.mode,
          prompt: promptText,
          agents: effectiveAgents.map((a) => ({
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
          previousMessages: activeSession.messages.slice(-8).map((m) => ({
            senderName: m.senderName,
            senderRole: m.senderRole,
            content: m.content,
          })),
        },
        (evt) => {
          if (evt.type === 'step_start' && evt.agentId) {
            setActiveSpeakerAgentId(evt.agentId);
            setLiveProgress({
              pct: evt.progressPct || 15,
              label: evt.activity || `第 ${evt.step}/${evt.totalSteps} 步：${evt.senderName} 正在思考…`,
            });
            setAgentLiveStates((prev) => ({
              ...prev,
              [evt.agentId!]: {
                action: (evt.action as AgentActionState) || 'thinking',
                expression: (evt.expression as AgentExpression) || 'thinking',
                currentActivity: evt.activity || '正在深度思考…',
                stepLabel: `${evt.step}/${evt.totalSteps}`,
                progressPct: evt.progressPct || 20,
              },
            }));
          } else if (evt.type === 'agent_turn' && evt.turn) {
            const t = evt.turn;
            const agentMsg: CoworkMessage = {
              id: generateDocId('cwm'),
              turnId: t.turnId,
              senderType: 'agent',
              agentId: t.agentId,
              senderName: t.senderName,
              senderRole: t.senderRole,
              content: t.content,
              durationMs: t.durationMs,
              approxTokens: t.approxTokens,
              personality: t.personality,
              thinkingStyle: t.thinkingStyle,
              usedProvider: t.usedProvider,
              usedModel: t.usedModel,
              timestamp: new Date().toISOString(),
            };
            const dedupedNext = deduplicateCoworkMessages([...accumulated, agentMsg]);
            accumulated.length = 0;
            accumulated.push(...dedupedNext);
            void onUpdateCowork(activeSession.id, { messages: [...accumulated] });
            setLiveProgress({
              pct: evt.progressPct || 50,
              label: `${t.senderName} 已完成发言（${((t.durationMs || 0) / 1000).toFixed(1)}s · ≈${t.approxTokens || 0} tok）`,
            });
            setAgentLiveStates((prev) => ({
              ...prev,
              [t.agentId]: {
                action: 'talking',
                expression: 'happy',
                currentActivity: t.content.replace(/\s+/g, ' ').slice(0, 60),
                stepLabel: `${evt.step}/${evt.totalSteps} 完成`,
                progressPct: evt.progressPct || 50,
              },
            }));
          } else if (evt.type === 'synth_start') {
            setActiveSpeakerAgentId(agents[0]?.id || null);
            setLiveProgress({
              pct: evt.progressPct || 92,
              label: evt.activity || '正在汇总汇报与统计贡献…',
            });
          } else if (evt.type === 'done') {
            void onUpdateCowork(activeSession.id, {
              messages: [...accumulated],
              summary: evt.summary || activeSession.summary,
            });
            const celebrate: Record<string, AgentLiveState> = {};
            for (const ag of effectiveAgents) {
              celebrate[ag.id] = {
                action: 'celebrating',
                expression: 'excited',
                currentActivity: '本轮群聊汇报已完成！',
                stepLabel: '完成',
                progressPct: 100,
              };
            }
            setAgentLiveStates(celebrate);
            window.setTimeout(() => setAgentLiveStates({}), 3500);
            flashToast(`已完成 ${effectiveAgents.length} 位智能体群聊接力、汇报汇总与统计`);
          }
        },
        controller.signal
      );
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        flashToast('已停止本轮群聊，已保留当前发言记录');
      } else {
        setCoworkError(err instanceof Error ? err.message : '多智能体群聊执行失败。');
      }
    } finally {
      coworkAbortRef.current = null;
      setActiveSpeakerAgentId(null);
      setLiveProgress(null);
      setCoworkRunning(false);
    }
  };

  // --- Workflow Actions ---
  const addWorkflowStep = () => {
    if (wfSteps.length >= 10) return;
    setWfSteps((prev) => [
      ...prev,
      {
        id: generateDocId('st'),
        title: `协作节点 ${prev.length + 1}`,
        agentId: agents[prev.length % Math.max(1, agents.length)]?.id || '',
        instruction: '',
        outputAction: 'pass_next',
      },
    ]);
  };

  const handleCreateWorkflow = async (e: FormEvent) => {
    e.preventDefault();
    const err = validateWorkflowDraft({ name: wfName, steps: wfSteps });
    if (err) {
      setWfFormError(err);
      return;
    }
    setWfFormError(null);
    await onCreateWorkflow({
      name: wfName.trim(),
      description: wfDesc.trim() || '自定义多智能体自动化流水线',
      triggerType: wfTrigger,
      triggerSchedule: wfTrigger === 'manual' ? '按需手动运行' : wfSchedule.trim(),
      enabled: true,
      steps: wfSteps,
      lastRunSummary: '',
    });
    setWfName('');
    setWfDesc('');
    setShowWorkflowForm(false);
    flashToast('新自动化工作流已保存');
  };

  const handleExecuteWorkflow = async (wf: Workflow) => {
    if (runningWorkflowId) return;
    setWfRunError(null);
    setRunningWorkflowId(wf.id);

    const initProgress: Record<string, 'pending' | 'running' | 'done'> = {};
    for (const s of wf.steps) initProgress[s.id] = 'pending';
    setStepProgress(initProgress);

    const workspaceContext = buildWorkspaceContextPayload({
      companyName: profile.companyName,
      companyMission: profile.companyMission,
      notes,
      events,
      agents,
      tasks,
    });

    let previousOutput = '';
    const outputs: string[] = [];

    try {
      for (const step of wf.steps) {
        setStepProgress((prev) => ({ ...prev, [step.id]: 'running' }));
        const agent = agents.find((a) => a.id === step.agentId) || agents[0];
        if (!agent) throw new Error('工作流缺少可用智能体。');

        const res = await runWorkflowStep({
          workflowName: wf.name,
          stepTitle: step.title,
          instruction: step.instruction,
          agent: {
            name: agent.name,
            role: agent.role,
            systemPrompt: agent.systemPrompt,
          },
          previousOutput,
          workspaceContext,
        });

        previousOutput = res.output;
        outputs.push(`## ${step.title}（${agent.name} · ${agent.role}）\n${res.output}`);
        setStepProgress((prev) => ({ ...prev, [step.id]: 'done' }));
      }

      const fullReport = outputs.join('\n\n---\n\n');
      await onUpdateWorkflow(wf.id, { lastRunSummary: fullReport });

      if (wf.steps.some((s) => s.outputAction === 'save_note')) {
        await onSaveAsNote({
          title: `工作流产物：${wf.name}`,
          content: fullReport,
          folder: '会议纪要',
          tags: ['自动化工作流'],
          pinned: false,
          sourceAgent: 'Lemon 工作流',
        });
        flashToast(`工作流「${wf.name}」执行完成并已自动沉淀到笔记库`);
      } else {
        flashToast(`工作流「${wf.name}」全部节点执行完成`);
      }
    } catch (err) {
      setWfRunError(err instanceof Error ? err.message : '工作流执行失败。');
    } finally {
      setRunningWorkflowId(null);
    }
  };

  // --- Server Gateway Actions ---
  const handleCreateConnector = (e: FormEvent) => {
    e.preventDefault();
    if (!connName.trim()) {
      setConnFormError('请输入服务器节点名称。');
      return;
    }
    try {
      const parsed = new URL(connUrl.trim());
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        setConnFormError('对接地址必须以 http:// 或 https:// 开头。');
        return;
      }
    } catch {
      setConnFormError('请输入有效的服务器 URL 地址。');
      return;
    }
    setConnFormError(null);
    onCreateConnector({
      name: connName.trim(),
      protocol: connProtocol,
      endpointUrl: connUrl.trim(),
      description: connDesc.trim() || '自定义服务器中继对接节点',
      boundAgentId: connAgentId,
      enabled: true,
    });
    setConnName('');
    setConnUrl('');
    setConnDesc('');
    setShowConnForm(false);
    flashToast('已添加服务器对接节点');
  };

  const handlePingConnector = async (conn: ServerConnector) => {
    setBusyConnId(conn.id);
    setGatewayLog(null);
    try {
      const res = await pingGatewayConnector({ endpointUrl: conn.endpointUrl });
      onUpdateConnector(conn.id, {
        lastStatus: res.ok ? `连通正常（HTTP ${res.status}）` : `状态异常（HTTP ${res.status}）`,
        lastLatencyMs: res.latencyMs,
      });
      setGatewayLog({
        title: `连通性检测：${conn.name}`,
        detail: res.message,
        isError: !res.ok,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '检测失败';
      onUpdateConnector(conn.id, { lastStatus: '连接失败', lastLatencyMs: null });
      setGatewayLog({ title: `连通性检测失败：${conn.name}`, detail: msg, isError: true });
    } finally {
      setBusyConnId(null);
    }
  };

  const handleDispatchConnector = async (conn: ServerConnector) => {
    setBusyConnId(conn.id);
    setGatewayLog(null);
    try {
      const boundAgent = agents.find((a) => a.id === conn.boundAgentId);
      const res = await dispatchGatewayPayload({
        endpointUrl: conn.endpointUrl,
        event: 'lemon.bridge.test_dispatch',
        source: `${profile.companyName} / ${boundAgent?.name || 'Lemon 网关'}`,
        data: {
          companyName: profile.companyName,
          notesCount: notes.length,
          eventsCount: events.length,
          activeAgents: agents.length,
          openTasks: tasks.filter((t) => t.status !== 'completed' && t.status !== 'archived').length,
        },
      });
      onUpdateConnector(conn.id, {
        lastStatus: res.ok ? `已投递（HTTP ${res.status}）` : `响应 ${res.status}`,
        lastLatencyMs: res.latencyMs,
      });
      setGatewayLog({
        title: `调度投递成功：${conn.name}（${res.latencyMs}ms）`,
        detail: res.preview || `目标服务器返回 HTTP ${res.status}`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '投递失败';
      setGatewayLog({ title: `调度投递失败：${conn.name}`, detail: msg, isError: true });
    } finally {
      setBusyConnId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Bar Switcher */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">多智能体结伴办公、工作流与服务网关</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            支持多角色接力共创、SOP 自动化流水线，以及对接自建 Go/Node 服务器与 Webhook 的中间服务网关层。
          </p>
        </div>

        <div className="inline-flex overflow-x-auto no-scrollbar max-w-full items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0">
          <button
            type="button"
            onClick={() => setSubTab('cowork')}
            className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              subTab === 'cowork' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Users className="w-3.5 h-3.5 shrink-0" />
            <span>{t('collab.tabs.cowork')}</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('workflows')}
            className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              subTab === 'workflows' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <GitBranch className="w-3.5 h-3.5 shrink-0" />
            <span>{t('collab.tabs.workflows')} ({workflows.length})</span>
          </button>
          <span className="h-4 w-px bg-slate-300/80 mx-0.5 shrink-0" aria-hidden="true" />
          <button
            type="button"
            onClick={() => setSubTab('sandbox')}
            className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              subTab === 'sandbox' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <FolderLock className="w-3.5 h-3.5 shrink-0" />
            <span>{t('collab.tabs.sandbox')}</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('gateway')}
            className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              subTab === 'gateway' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Server className="w-3.5 h-3.5 shrink-0" />
            <span>{t('collab.tabs.gateway')} ({connectors.length})</span>
          </button>
        </div>
      </section>

      {toast && (
        <div
          role="status"
          className="px-4 py-2.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl"
        >
          {toast}
        </div>
      )}

      {/* VIEW A: CO-WORK ROOM */}
      {subTab === 'cowork' && (
        <div className="space-y-4">
          {showStudio && (
            <Suspense
              fallback={
                <div className="bg-white border border-slate-200 rounded-xl h-[380px] flex flex-col items-center justify-center gap-2">
                  <div className="w-6 h-6 border-2 border-slate-200 border-t-[#2563EB] rounded-full animate-spin" />
                  <p className="text-xs text-slate-500">{t('common.loading')}</p>
                </div>
              }
            >
              <VisualOfficeStage
                agents={agents}
                activeCoworkAgentIds={activeSession?.participantAgentIds || agents.slice(0, 3).map((a) => a.id)}
                coworkTopic={activeSession?.topic || t('collab.tabs.cowork')}
                coworkMode={activeSession?.mode || 'relay'}
                coworkRunning={coworkRunning}
                activeSpeakerAgentId={activeSpeakerAgentId}
                latestSnippetsByAgent={latestSnippetsByAgent}
                agentLiveStates={agentLiveStates}
                sceneTemplate={sceneTemplate}
                onSceneTemplateChange={setSceneTemplate}
                tasks={tasks}
                spaceSummaries={spaceSummaries}
                onOpenAgentSpace={onOpenAgentSpace}
                onDirectChatAgent={onDirectChatAgent}
                onCaptureSnapshot={setLatestSnapshotUrl}
                onToggleParticipant={activeSession ? handleToggleSessionParticipant : undefined}
              />
            </Suspense>
          )}

          {/* Toggleable Squad Battle Reports Drawer (keeps chat & composer above the fold) */}
          {showReportsDrawer && battleReports.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5">
                  <Trophy className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  {t('collab.battleReports', { count: battleReports.length })}
                </span>
                <button
                  type="button"
                  onClick={() => setShowReportsDrawer(false)}
                  className="p-1 text-slate-400 hover:text-slate-700 rounded-md"
                  aria-label={t('common.close')}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex gap-2.5 overflow-x-auto no-scrollbar pb-1">
                {battleReports.slice(0, 8).map((rep) => (
                  <button
                    key={rep.id}
                    type="button"
                    onClick={() => setActiveReportModal(rep)}
                    className="shrink-0 w-56 text-left p-2.5 rounded-lg border border-slate-200 bg-[#F8FAFC] hover:border-blue-300 hover:bg-white transition-all space-y-1"
                  >
                    <p className="text-xs font-semibold text-slate-900 truncate flex items-center gap-1">
                      {rep.pinned && <Pin className="w-3.5 h-3.5 text-amber-500 shrink-0" />}
                      <span className="truncate">{rep.topic}</span>
                    </p>
                    <p className="text-[11px] text-slate-500 truncate">
                      {rep.participants.map((p) => `${p.fruitEmoji}${p.name}`).join(' · ') || 'Squad'}
                    </p>
                    <p className="text-[11px] text-slate-400 font-mono">
                      {rep.stats.totalTurns} turns · {rep.stats.totalChars} chars
                    </p>
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="flex flex-col lg:flex-row gap-5">
          {/* Left: Sessions List */}
          <aside className="w-full lg:w-72 shrink-0 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
            <div className="p-4 border-b border-slate-200 flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">结伴协作室</h3>
              <button
                type="button"
                onClick={() => setShowNewSession((v) => !v)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                新建房间
              </button>
            </div>

            {showNewSession && (
              <form
                onSubmit={handleCreateSession}
                className="p-4 bg-[#F8FAFC] border-b border-slate-200 space-y-3"
              >
                {sessionError && (
                  <p role="alert" className="text-xs text-red-600">
                    {sessionError}
                  </p>
                )}
                <div>
                  <label htmlFor="cw-topic" className="block text-xs text-slate-600 mb-1">
                    协作主题
                  </label>
                  <input
                    id="cw-topic"
                    type="text"
                    value={newTopic}
                    onChange={(e) => setNewTopic(e.target.value)}
                    placeholder="例如：移动端体验升级共创"
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="cw-mode" className="block text-xs text-slate-600 mb-1">
                    协作模式
                  </label>
                  <select
                    id="cw-mode"
                    value={newMode}
                    onChange={(e) => setNewMode(e.target.value as CoworkMode)}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                  >
                    <option value="relay">SOP 接力流水线</option>
                    <option value="debate">多视角审辩</option>
                    <option value="pair">结伴深度共创</option>
                  </select>
                </div>
                <div>
                  <span className="block text-xs text-slate-600 mb-1.5">选择参与智能体</span>
                  <div className="space-y-1.5">
                    {agents.map((a) => (
                      <label
                        key={a.id}
                        className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={selectedParticipantIds.includes(a.id)}
                          onChange={() => toggleParticipant(a.id)}
                          className="rounded border-slate-300"
                        />
                        <span>
                          {a.name}（{a.role}）
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
                <button
                  type="submit"
                  className="w-full py-2 text-xs font-medium text-white bg-slate-900 rounded-lg"
                >
                  开启结伴协作
                </button>
              </form>
            )}

            <div className="p-1.5 space-y-0.5 max-h-[360px] overflow-y-auto">
              {coworkSessions.map((s) => {
                const selected = activeSession?.id === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setSelectedSessionId(s.id)}
                    className={`w-full text-left px-3 py-2.5 rounded-lg transition-colors flex items-center justify-between gap-2 ${
                      selected
                        ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                        : 'hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold truncate">
                        <span className="text-slate-400 mr-1">#</span>
                        {s.topic}
                      </p>
                      <p className="text-[10px] text-slate-500 mt-0.5">
                        {MODE_LABELS[s.mode]} · {s.participantAgentIds.length} 人
                      </p>
                    </div>
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full bg-white border border-slate-200 text-slate-500 shrink-0">
                      {s.messages.length}
                    </span>
                  </button>
                );
              })}
            </div>
          </aside>

          {/* Right: Active Co-Work Room (Discord-style bounded scrollable channel) */}
          <section
            className={`relative flex-1 min-w-0 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col ${
              showStudio ? 'h-[620px] min-h-[480px]' : 'h-[calc(100dvh-11rem)] min-h-[480px]'
            }`}
          >
            {!activeSession ? (
              <div className="p-10 text-center text-sm text-slate-500">
                请选择左侧房间或新建一场多智能体结伴协作。
              </div>
            ) : (
              <>
                <div className="shrink-0 p-4 border-b border-slate-200 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-base font-semibold text-slate-900 truncate">{activeSession.topic}</h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {MODE_LABELS[activeSession.mode]} · {activeSession.messages.length}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 relative shrink-0">
                      <button
                        type="button"
                        onClick={() => setShowStudio((v) => !v)}
                        title={showStudio ? t('collab.hideStudio') : t('collab.showStudio')}
                        aria-label={showStudio ? t('collab.hideStudio') : t('collab.showStudio')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
                      >
                        {showStudio ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        <span className="hidden sm:inline">{showStudio ? t('collab.hideStudio') : t('collab.showStudio')}</span>
                      </button>

                      {battleReports.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setShowReportsDrawer((v) => !v)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border whitespace-nowrap ${
                            showReportsDrawer
                              ? 'bg-amber-50 text-amber-800 border-amber-300'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <Trophy className="w-3.5 h-3.5 text-amber-500" />
                          <span className="hidden sm:inline">{t('collab.battleReports', { count: battleReports.length })}</span>
                          <span className="sm:hidden">{battleReports.length}</span>
                        </button>
                      )}

                      {activeSession.messages.some((m) => m.senderType === 'agent') && (
                        <button
                          type="button"
                          onClick={async () => {
                            const card = buildBattleReportFromSession({
                              sessionId: activeSession.id,
                              topic: activeSession.topic,
                              mode: activeSession.mode,
                              sceneTemplate,
                              summary: activeSession.summary,
                              messages: activeSession.messages,
                              agents,
                              snapshotDataUrl: latestSnapshotUrl,
                            });
                            try {
                              const res = await saveBattleReport(card);
                              setBattleReports(res.reports);
                              setActiveReportModal(res.report);
                              flashToast('已生成并持久化「战队战报卡片」，支持分享链接与追问复用！');
                            } catch {
                              const next = mergeBattleReports(battleReports, [card]);
                              setBattleReports(next);
                              try {
                                window.localStorage.setItem(
                                  'lemon_battle_reports_v1',
                                  JSON.stringify({ version: 1, reports: next })
                                );
                              } catch {
                                // ignore storage quota errors
                              }
                              setActiveReportModal(card);
                              flashToast('已在本地生成并持久化战报卡片');
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap"
                        >
                          <FileCheck2 className="w-3.5 h-3.5" />
                          {t('collab.generateReport')}
                        </button>
                      )}

                      {/* Compact ⋯ menu for secondary room actions */}
                      <div className="relative">
                        <button
                          type="button"
                          aria-label={t('collab.moreActions')}
                          onClick={() => setShowRoomMenu((v) => !v)}
                          className={`p-1.5 rounded-lg border transition-colors ${
                            showRoomMenu
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <MoreHorizontal className="w-4 h-4" />
                        </button>
                        {showRoomMenu && (
                          <div
                            className="absolute right-0 mt-1.5 w-44 bg-white border border-slate-200 rounded-xl shadow-lg py-1 z-30"
                            onMouseLeave={() => setShowRoomMenu(false)}
                          >
                            {activeSession.messages.some((m) => m.senderType === 'agent') && (
                              <button
                                type="button"
                                onClick={() => {
                                  const card = buildBattleReportFromSession({
                                    sessionId: activeSession.id,
                                    topic: activeSession.topic,
                                    mode: activeSession.mode,
                                    sceneTemplate,
                                    summary: activeSession.summary,
                                    messages: activeSession.messages,
                                    agents,
                                  });
                                  const md = exportBattleReportMarkdown(card);
                                  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
                                  const url = URL.createObjectURL(blob);
                                  const a = document.createElement('a');
                                  a.href = url;
                                  a.download = `lemon-${activeSession.id}.md`;
                                  a.click();
                                  URL.revokeObjectURL(url);
                                  setShowRoomMenu(false);
                                  flashToast('已导出逐字一致的 Markdown / PRD 文件');
                                }}
                                className="w-full px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                              >
                                <Download className="w-3.5 h-3.5 text-slate-400" />
                                {t('collab.exportMd')}
                              </button>
                            )}
                            {activeSession.summary && (
                              <button
                                type="button"
                                onClick={async () => {
                                  setShowRoomMenu(false);
                                  await onSaveAsNote({
                                    title: `结伴共创结论：${activeSession.topic}`,
                                    content: activeSession.summary,
                                    folder: '会议纪要',
                                    tags: ['结伴协作'],
                                    pinned: false,
                                    sourceAgent: '多智能体团队',
                                  });
                                  flashToast('协作共识已保存至知识笔记库');
                                }}
                                className="w-full px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                              >
                                <BookmarkPlus className="w-3.5 h-3.5 text-slate-400" />
                                {t('collab.saveConsensus')}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setShowStatsPanel((prev) => !prev);
                                setShowRoomMenu(false);
                              }}
                              className="w-full px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                            >
                              <BarChart3 className="w-3.5 h-3.5 text-slate-400" />
                              {t('collab.stats')}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setCwShowSearch((prev) => !prev);
                                if (cwShowSearch) setCwSearchQuery('');
                                setShowRoomMenu(false);
                              }}
                              className="w-full px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                            >
                              <Search className="w-3.5 h-3.5 text-slate-400" />
                              {t('collab.searchChannel')}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Participating Agents */}
                  <div className="flex items-center gap-2 pt-1 overflow-x-auto no-scrollbar">
                    {activeSession.participantAgentIds.map((id) => {
                      const ag = agents.find((a) => a.id === id);
                      if (!ag) return null;
                      const pMeta = getPersonalityMeta(ag.personality);
                      return (
                        <button
                          key={ag.id}
                          type="button"
                          onClick={() => handleToggleSessionParticipant(ag.id)}
                          title="点击移出本场群聊"
                          className={`inline-flex items-center gap-1.5 px-2 py-1 text-xs rounded-full border shrink-0 whitespace-nowrap ${
                            ag.personality ? pMeta.chipClass : 'bg-slate-50 border-slate-200 text-slate-700'
                          }`}
                        >
                          <AgentAvatar src={ag.avatar} name={ag.name} size="sm" />
                          <span className="font-medium">{ag.name}</span>
                          <span className="text-[11px] opacity-80">{pMeta.emoji}</span>
                        </button>
                      );
                    })}
                    {activeSession.participantAgentIds.length < agents.length && (
                      <button
                        type="button"
                        onClick={handleInviteAllAgents}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-[#2563EB] bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-full shrink-0 whitespace-nowrap"
                      >
                        <Users className="w-3.5 h-3.5" />
                        {t('collab.inviteAll')} ({agents.length})
                      </button>
                    )}
                  </div>
                </div>

                {cwShowSearch && (
                  <div className="px-5 py-2 bg-[#F8FAFC] border-b border-slate-200 flex items-center gap-2 shrink-0">
                    <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <input
                      type="text"
                      value={cwSearchQuery}
                      onChange={(e) => setCwSearchQuery(e.target.value)}
                      placeholder="搜索本频道发言记录…"
                      autoFocus
                      className="flex-1 bg-transparent text-xs focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setCwSearchQuery('');
                        setCwShowSearch(false);
                      }}
                      className="text-slate-400 hover:text-slate-700"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {/* Group Chat Executive Summary & Contribution Stats Dashboard */}
                {showStatsPanel && groupStats && groupStats.totalTurns > 0 && (
                  <div className="shrink-0 max-h-40 overflow-y-auto px-5 py-3 bg-slate-50/90 border-b border-slate-200 space-y-2.5">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <div className="px-3 py-2 rounded-lg bg-white border border-slate-200">
                        <p className="text-[10px] text-slate-500">群聊总发言</p>
                        <p className="text-sm font-bold text-slate-900 tabular-nums">{groupStats.totalTurns} 条</p>
                      </div>
                      <div className="px-3 py-2 rounded-lg bg-white border border-slate-200">
                        <p className="text-[10px] text-slate-500">总产出字数</p>
                        <p className="text-sm font-bold text-slate-900 tabular-nums">{groupStats.totalChars} 字</p>
                      </div>
                      <div className="px-3 py-2 rounded-lg bg-white border border-slate-200">
                        <p className="text-[10px] text-slate-500">估算 Token</p>
                        <p className="text-sm font-bold text-blue-700 tabular-nums">≈ {groupStats.totalApproxTokens}</p>
                      </div>
                      <div className="px-3 py-2 rounded-lg bg-white border border-slate-200">
                        <p className="text-[10px] text-slate-500">累计耗时</p>
                        <p className="text-sm font-bold text-emerald-700 tabular-nums">
                          {groupStats.totalDurationMs > 0 ? `${(groupStats.totalDurationMs / 1000).toFixed(1)}s` : '—'}
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {groupStats.perAgent.map((st) => {
                        const pMeta = getPersonalityMeta(st.personality as AgentPersonality | undefined);
                        const tMeta = getThinkingStyleMeta(st.thinkingStyle as AgentThinkingStyle | undefined);
                        return (
                          <div key={st.agentId} className="px-3 py-2 rounded-lg bg-white border border-slate-200 space-y-1">
                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <span className="font-semibold text-slate-900 truncate">
                                {pMeta.emoji} {st.senderName} <span className="font-normal text-slate-400">· {tMeta.shortLabel}</span>
                              </span>
                              <span className="text-slate-600 tabular-nums shrink-0">
                                {st.turns}次 · {st.sharePct}%
                              </span>
                            </div>
                            <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                              <div
                                className="h-full bg-[#2563EB] rounded-full transition-all"
                                style={{ width: `${Math.max(4, st.sharePct)}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Collapsible Consensus Summary (never pushes composer off-screen) */}
                {activeSession.summary && (
                  <div className="shrink-0 bg-[#F8FAFC] border-b border-slate-200">
                    <button
                      type="button"
                      onClick={() => setShowSummaryPanel((prev) => !prev)}
                      className="w-full px-5 py-2 flex items-center justify-between gap-2 text-left hover:bg-slate-100/80 transition-colors"
                    >
                      <span className="text-xs font-semibold text-slate-800 truncate inline-flex items-center gap-1.5 min-w-0">
                        <ClipboardList className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
                        <span className="truncate">{activeSession.summary.replace(/[#*`>\s]+/g, ' ').trim().slice(0, 48)}…</span>
                      </span>
                      <span className="text-[11px] font-medium text-[#2563EB] shrink-0">
                        {showSummaryPanel ? '收起汇总' : '展开查看'}
                      </span>
                    </button>
                    {showSummaryPanel && (
                      <div className="px-5 pb-3 max-h-40 overflow-y-auto border-t border-slate-200/70 pt-2">
                        <MarkdownView content={activeSession.summary} className="text-xs" />
                      </div>
                    )}
                  </div>
                )}

                {/* Messages (Discord-style internal scrollable pane) */}
                <div
                  ref={coworkScrollRef}
                  onScroll={(e) => {
                    const el = e.currentTarget;
                    const atBottom = isNearBottom(el.scrollHeight, el.scrollTop, el.clientHeight);
                    setCwNearBottom(atBottom);
                    if (atBottom && cwUnreadCount > 0) setCwUnreadCount(0);
                  }}
                  className="flex-1 min-h-0 p-5 space-y-4 overflow-y-auto"
                >
                  {(() => {
                    const filtered = filterChatMessages(activeSession.messages, cwSearchQuery);
                    const { visible, hiddenCount } = sliceVisibleChatWindow(
                      filtered,
                      cwSearchQuery.trim() ? filtered.length || 1 : cwVisibleCount
                    );
                    if (filtered.length === 0) {
                      return (
                        <p className="text-sm text-slate-500 py-6 text-center">
                          {cwSearchQuery.trim()
                            ? `未找到包含「${cwSearchQuery}」的频道消息。`
                            : '在下方输入本轮创作目标，各位不同性格的智能体将实时流式互动并自动生成汇报统计。'}
                        </p>
                      );
                    }
                    return (
                      <>
                        {hiddenCount > 0 && !cwSearchQuery.trim() && (
                          <div className="flex justify-center">
                            <button
                              type="button"
                              onClick={() => {
                                const el = coworkScrollRef.current;
                                const prevH = el?.scrollHeight || 0;
                                setCwVisibleCount((c) => c + 30);
                                window.requestAnimationFrame(() => {
                                  if (el) el.scrollTop += el.scrollHeight - prevH;
                                });
                              }}
                              className="px-3 py-1 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-full"
                            >
                              ↑ 加载更早消息（还有 {hiddenCount} 条）
                            </button>
                          </div>
                        )}
                        {visible.map((msg, idx) => {
                          const ag = agents.find((a) => a.id === msg.agentId);
                          const isUser = msg.senderType === 'user';
                          const pMeta = msg.personality ? getPersonalityMeta(msg.personality as AgentPersonality) : null;
                          const tMeta = msg.thinkingStyle ? getThinkingStyleMeta(msg.thinkingStyle as AgentThinkingStyle) : null;
                          const dLabel = formatChatDateDivider(msg.timestamp);
                          const prevDLabel = idx > 0 ? formatChatDateDivider(visible[idx - 1].timestamp) : '';
                          return (
                            <div key={msg.turnId || msg.id} className="space-y-3">
                              {(idx === 0 || dLabel !== prevDLabel) && (
                                <div className="flex items-center gap-3 select-none">
                                  <div className="h-px flex-1 bg-slate-200/80" />
                                  <span className="text-[10px] font-medium text-slate-400">{dLabel}</span>
                                  <div className="h-px flex-1 bg-slate-200/80" />
                                </div>
                              )}
                              <div className="flex items-start gap-3">
                                {isUser ? (
                                  <div className="w-8 h-8 rounded-full bg-slate-900 text-white text-xs font-semibold flex items-center justify-center shrink-0">
                                    我
                                  </div>
                                ) : (
                                  <AgentAvatar src={ag?.avatar} name={msg.senderName} fruitSpecies={ag?.fruitSpecies} size="sm" />
                                )}
                                <div className="flex-1 min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                                    <span className="font-semibold text-slate-900">{msg.senderName}</span>
                                    <span className="text-slate-400">{msg.senderRole}</span>
                                    {pMeta && (
                                      <span className={`text-[10px] px-1.5 py-0.5 rounded border ${pMeta.chipClass}`}>
                                        {pMeta.emoji} {pMeta.label}
                                      </span>
                                    )}
                                    {tMeta && (
                                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                                        {tMeta.shortLabel}
                                      </span>
                                    )}
                                    {msg.durationMs ? (
                                      <span className="text-[10px] text-slate-400 font-mono">
                                        {(msg.durationMs / 1000).toFixed(1)}s · ≈{msg.approxTokens || 0}tok
                                      </span>
                                    ) : null}
                                  </div>
                                  <div className="mt-1.5 p-3.5 rounded-xl bg-[#F8FAFC] border border-slate-200">
                                    <MarkdownView content={msg.content} />
                                  </div>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </>
                    );
                  })()}

                  {coworkRunning && liveProgress && (
                    <div className="p-4 rounded-xl bg-[#EFF6FF] border border-[#BFDBFE] space-y-2">
                      <div className="flex items-center justify-between gap-2 text-xs text-[#1D4ED8] font-medium">
                        <span className="truncate">{liveProgress.label}</span>
                        <span className="tabular-nums shrink-0">{liveProgress.pct}%</span>
                      </div>
                      <div className="h-1.5 bg-blue-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#2563EB] transition-all duration-300"
                          style={{ width: `${Math.min(100, liveProgress.pct)}%` }}
                        />
                      </div>
                    </div>
                  )}
                  {coworkError && (
                    <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                      {coworkError}
                    </div>
                  )}
                </div>

                {/* Floating Discord-style Jump-to-Latest Pill */}
                {!cwNearBottom && (
                  <div className="pointer-events-none relative h-0">
                    <button
                      type="button"
                      onClick={() => {
                        const el = coworkScrollRef.current;
                        if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
                        setCwNearBottom(true);
                        setCwUnreadCount(0);
                      }}
                      className="pointer-events-auto absolute bottom-3 left-1/2 -translate-x-1/2 z-20 inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-slate-900/92 hover:bg-slate-800 backdrop-blur-md rounded-full shadow-md"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                      {cwUnreadCount > 0 ? `有 ${cwUnreadCount} 条新消息 · 跳回最新` : '正在看历史 · 跳回最新'}
                    </button>
                  </div>
                )}

                {/* Goal Input (permanently pinned) */}
                <form
                  onSubmit={handleRunCowork}
                  className="shrink-0 z-10 p-4 border-t border-slate-200 flex items-center gap-2 bg-white"
                >
                  <label htmlFor="cowork-prompt-input" className="sr-only">
                    输入结伴协作任务目标
                  </label>
                  <input
                    id="cowork-prompt-input"
                    type="text"
                    value={coworkPrompt}
                    onChange={(e) => setCoworkPrompt(e.target.value)}
                    placeholder="输入目标让团队接力讨论，例如：规划下周产品发布与传播方案..."
                    className="flex-1 min-h-[44px] px-4 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
                  />
                  {coworkRunning ? (
                    <button
                      type="button"
                      onClick={handleStopCowork}
                      className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 text-xs font-medium text-white bg-rose-600 hover:bg-rose-700 rounded-lg whitespace-nowrap shrink-0"
                    >
                      <Square className="w-3.5 h-3.5 fill-current" />
                      停止群聊
                    </button>
                  ) : (
                    <button
                      type="submit"
                      disabled={!coworkPrompt.trim()}
                      className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg whitespace-nowrap shrink-0 disabled:opacity-50"
                    >
                      <Send className="w-3.5 h-3.5" />
                      启动群聊
                    </button>
                  )}
                </form>
              </>
            )}
          </section>
          </div>
        </div>
      )}

      {/* VIEW A2: SANDBOXED ACTION WORKBENCH */}
      {subTab === 'sandbox' && <ActionSandboxPanel onToast={flashToast} />}

      {/* VIEW B: AUTOMATED WORKFLOWS */}
      {subTab === 'workflows' && (
        <section className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-semibold text-slate-900">已编排的自动化工作流</h3>
            <button
              type="button"
              onClick={() => setShowWorkflowForm((v) => !v)}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              新建工作流
            </button>
          </div>

          {wfRunError && (
            <div role="alert" className="px-4 py-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl">
              {wfRunError}
            </div>
          )}

          {showWorkflowForm && (
            <form
              onSubmit={handleCreateWorkflow}
              className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-semibold text-slate-900">编排新的多智能体工作流</h4>
                <button
                  type="button"
                  onClick={() => setShowWorkflowForm(false)}
                  className="text-xs text-slate-500"
                >
                  取消
                </button>
              </div>
              {wfFormError && (
                <div role="alert" className="px-3 py-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg">
                  {wfFormError}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="wf-name" className="block text-xs font-medium text-slate-600 mb-1">
                    工作流名称
                  </label>
                  <input
                    id="wf-name"
                    type="text"
                    value={wfName}
                    onChange={(e) => setWfName(e.target.value)}
                    placeholder="例如：每周竞品追踪与产品周报流"
                    className="w-full min-h-[40px] px-3 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="wf-trigger" className="block text-xs font-medium text-slate-600 mb-1">
                    触发方式
                  </label>
                  <select
                    id="wf-trigger"
                    value={wfTrigger}
                    onChange={(e) => setWfTrigger(e.target.value as TriggerType)}
                    className="w-full min-h-[40px] px-3 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg"
                  >
                    <option value="manual">手动触发</option>
                    <option value="schedule">定时心跳触发</option>
                    <option value="note_created">笔记新增触发</option>
                  </select>
                </div>
                <div className="md:col-span-2">
                  <label htmlFor="wf-desc" className="block text-xs font-medium text-slate-600 mb-1">
                    流程目标说明
                  </label>
                  <input
                    id="wf-desc"
                    type="text"
                    value={wfDesc}
                    onChange={(e) => setWfDesc(e.target.value)}
                    placeholder="描述此工作流自动解决的问题..."
                    className="w-full min-h-[40px] px-3 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg"
                  />
                </div>
                {wfTrigger !== 'manual' && (
                  <div className="md:col-span-2">
                    <label htmlFor="wf-sched" className="block text-xs font-medium text-slate-600 mb-1">
                      触发规则
                    </label>
                    <input
                      id="wf-sched"
                      type="text"
                      value={wfSchedule}
                      onChange={(e) => setWfSchedule(e.target.value)}
                      className="w-full min-h-[40px] px-3 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg"
                    />
                  </div>
                )}
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-800">执行节点流水线</span>
                  <button
                    type="button"
                    onClick={addWorkflowStep}
                    className="text-xs font-medium text-[#2563EB] hover:underline"
                  >
                    + 添加执行节点
                  </button>
                </div>
                {wfSteps.map((step, idx) => (
                  <div
                    key={step.id}
                    className="p-3.5 rounded-lg bg-[#F8FAFC] border border-slate-200 grid grid-cols-1 md:grid-cols-3 gap-3"
                  >
                    <input
                      type="text"
                      aria-label={`节点 ${idx + 1} 名称`}
                      value={step.title}
                      onChange={(e) =>
                        setWfSteps((prev) =>
                          prev.map((s) => (s.id === step.id ? { ...s, title: e.target.value } : s))
                        )
                      }
                      placeholder="节点名称"
                      className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                    />
                    <select
                      aria-label={`节点 ${idx + 1} 执行智能体`}
                      value={step.agentId}
                      onChange={(e) =>
                        setWfSteps((prev) =>
                          prev.map((s) => (s.id === step.id ? { ...s, agentId: e.target.value } : s))
                        )
                      }
                      className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                    >
                      {agents.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}（{a.role}）
                        </option>
                      ))}
                    </select>
                    <div className="flex items-center gap-2">
                      <select
                        aria-label={`节点 ${idx + 1} 产出动作`}
                        value={step.outputAction}
                        onChange={(e) =>
                          setWfSteps((prev) =>
                            prev.map((s) =>
                              s.id === step.id
                                ? { ...s, outputAction: e.target.value as WorkflowStep['outputAction'] }
                                : s
                            )
                          )
                        }
                        className="flex-1 px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                      >
                        <option value="pass_next">传递给下一节点</option>
                        <option value="save_note">自动保存为笔记</option>
                      </select>
                      {wfSteps.length > 1 && (
                        <button
                          type="button"
                          aria-label={`移除节点 ${idx + 1}`}
                          onClick={() => setWfSteps((prev) => prev.filter((s) => s.id !== step.id))}
                          className="p-2 text-slate-400 hover:text-red-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    <input
                      type="text"
                      aria-label={`节点 ${idx + 1} 指令`}
                      value={step.instruction}
                      onChange={(e) =>
                        setWfSteps((prev) =>
                          prev.map((s) =>
                            s.id === step.id ? { ...s, instruction: e.target.value } : s
                          )
                        )
                      }
                      placeholder="该节点的具体指令..."
                      className="md:col-span-3 px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                    />
                  </div>
                ))}
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowWorkflowForm(false)}
                  className="px-4 py-2 text-xs text-slate-600"
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg"
                >
                  保存工作流
                </button>
              </div>
            </form>
          )}

          {/* Workflow Cards */}
          <div className="space-y-4">
            {workflows.map((wf) => {
              const isRunning = runningWorkflowId === wf.id;
              return (
                <article
                  key={wf.id}
                  className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
                >
                  <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
                    <div className="space-y-1">
                      <h4 className="text-base font-semibold text-slate-900">{wf.name}</h4>
                      <p className="text-xs text-slate-500">
                        {TRIGGER_LABELS[wf.triggerType]} · {wf.triggerSchedule || '按需触发'} ·{' '}
                        {wf.steps.length} 个执行节点 · {wf.enabled ? '已启用' : '已停用'}
                      </p>
                      <p className="text-sm text-slate-600 pt-1">{wf.description}</p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void onUpdateWorkflow(wf.id, { enabled: !wf.enabled })}
                        className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap"
                      >
                        {wf.enabled ? '停用' : '启用'}
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(runningWorkflowId)}
                        onClick={() => void handleExecuteWorkflow(wf)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg whitespace-nowrap disabled:opacity-50"
                      >
                        <Play className="w-3.5 h-3.5" />
                        {isRunning ? '流水线运行中...' : '立即运行'}
                      </button>
                      <button
                        type="button"
                        aria-label={`删除工作流 ${wf.name}`}
                        onClick={() => void onDeleteWorkflow(wf.id)}
                        className="p-2 text-slate-400 hover:text-red-600 border border-slate-200 rounded-lg"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Step Pipeline Visualization */}
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 overflow-x-auto pb-1">
                    {wf.steps.map((step, idx) => {
                      const ag = agents.find((a) => a.id === step.agentId);
                      const state = isRunning ? stepProgress[step.id] : undefined;
                      return (
                        <div key={step.id} className="flex items-center gap-2 shrink-0">
                          <div
                            className={`px-3.5 py-2.5 rounded-lg border text-xs min-w-[180px] ${
                              state === 'running'
                                ? 'border-[#2563EB] bg-[#EFF6FF]'
                                : state === 'done'
                                ? 'border-emerald-300 bg-emerald-50'
                                : 'border-slate-200 bg-[#F8FAFC]'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-slate-900">
                                {idx + 1}. {step.title}
                              </span>
                              {state === 'done' && (
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                              )}
                            </div>
                            <p className="text-[11px] text-slate-500 mt-1">
                              执行：{ag?.name || '默认智能体'} ·{' '}
                              {step.outputAction === 'save_note' ? '归档至笔记' : '向下游传递'}
                            </p>
                          </div>
                          {idx < wf.steps.length - 1 && (
                            <ArrowRight className="w-4 h-4 text-slate-400 hidden sm:block shrink-0" />
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Last Execution Output */}
                  {wf.lastRunSummary && (
                    <div className="p-4 rounded-lg bg-[#F8FAFC] border border-slate-200 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-800">最近一次运行产物</span>
                        <button
                          type="button"
                          onClick={async () => {
                            await onSaveAsNote({
                              title: `工作流产物：${wf.name}`,
                              content: wf.lastRunSummary,
                              folder: '会议纪要',
                              tags: ['自动化工作流'],
                              pinned: false,
                              sourceAgent: 'Lemon 工作流',
                            });
                            flashToast('工作流产物已保存至知识笔记库');
                          }}
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#2563EB] hover:underline"
                        >
                          <BookmarkPlus className="w-3.5 h-3.5" />
                          存入笔记库
                        </button>
                      </div>
                      <MarkdownView content={wf.lastRunSummary} />
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* VIEW C: SERVER GATEWAY / BRIDGE HUB */}
      {subTab === 'gateway' && (
        <section className="space-y-4">
          {/* Architecture Bridge Overview */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">中间服务器对接网关（Server Bridge）</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  将 Lemon 前端工作台、AI 智能体与您的自建 Go/Node 后端服务、Webhook 或 MCP 工具节点打通，统一完成安全中继与事件投递。
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowConnForm((v) => !v)}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg whitespace-nowrap shrink-0 self-start sm:self-auto"
              >
                <Plus className="w-3.5 h-3.5" />
                新增服务节点
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <div className="p-3.5 rounded-lg bg-[#F8FAFC] border border-slate-200">
                <p className="font-semibold text-slate-900">1. 个人助手与智能体层</p>
                <p className="text-slate-500 mt-1">对话、笔记提取、任务执行与定时工作流产生标准 JSON 事件</p>
              </div>
              <div className="p-3.5 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE]">
                <p className="font-semibold text-[#1D4ED8]">2. Lemon 服务中继网关</p>
                <p className="text-slate-600 mt-1">服务端统一签发请求、做公网安全校验与超时熔断</p>
              </div>
              <div className="p-3.5 rounded-lg bg-[#F8FAFC] border border-slate-200">
                <p className="font-semibold text-slate-900">3. 外部自建服务器 / 机器人</p>
                <p className="text-slate-500 mt-1">对接 Go 微服务、MCP 工具端或飞书 / 钉钉 / 企业微信 Webhook</p>
              </div>
            </div>
          </div>

          {gatewayLog && (
            <div
              role="status"
              className={`p-4 rounded-xl border text-xs space-y-1 ${
                gatewayLog.isError
                  ? 'bg-red-50 border-red-200 text-red-800'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-900'
              }`}
            >
              <p className="font-semibold">{gatewayLog.title}</p>
              <p className="font-mono break-all opacity-90">{gatewayLog.detail}</p>
            </div>
          )}

          {showConnForm && (
            <form
              onSubmit={handleCreateConnector}
              className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-semibold text-slate-900">注册外部服务器 / Webhook 节点</h4>
                <button
                  type="button"
                  onClick={() => setShowConnForm(false)}
                  className="text-xs text-slate-500"
                >
                  取消
                </button>
              </div>
              {connFormError && (
                <div role="alert" className="px-3 py-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg">
                  {connFormError}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="conn-name" className="block text-xs font-medium text-slate-600 mb-1">
                    节点名称
                  </label>
                  <input
                    id="conn-name"
                    type="text"
                    value={connName}
                    onChange={(e) => setConnName(e.target.value)}
                    placeholder="例如：生产 Go 调度中继服务"
                    className="w-full min-h-[40px] px-3 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="conn-protocol" className="block text-xs font-medium text-slate-600 mb-1">
                    对接协议类型
                  </label>
                  <select
                    id="conn-protocol"
                    value={connProtocol}
                    onChange={(e) => setConnProtocol(e.target.value as ConnectorProtocol)}
                    className="w-full min-h-[40px] px-3 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg"
                  >
                    <option value="self_hosted">自建 Go/Node 中继服务</option>
                    <option value="webhook">Webhook 回调网关</option>
                    <option value="mcp">MCP 工具服务节点</option>
                    <option value="rest_bridge">REST API 桥接</option>
                  </select>
                </div>
                <div className="md:col-span-2">
                  <label htmlFor="conn-url" className="block text-xs font-medium text-slate-600 mb-1">
                    公网对接地址（Endpoint URL）
                  </label>
                  <input
                    id="conn-url"
                    type="url"
                    value={connUrl}
                    onChange={(e) => setConnUrl(e.target.value)}
                    placeholder="https://api.example.com/lemon/hook"
                    className="w-full min-h-[40px] px-3 py-2 text-sm font-mono bg-[#F8FAFC] border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="conn-agent" className="block text-xs font-medium text-slate-600 mb-1">
                    绑定负责智能体
                  </label>
                  <select
                    id="conn-agent"
                    value={connAgentId}
                    onChange={(e) => setConnAgentId(e.target.value)}
                    className="w-full min-h-[40px] px-3 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg"
                  >
                    {agents.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}（{a.role}）
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="conn-desc" className="block text-xs font-medium text-slate-600 mb-1">
                    用途说明
                  </label>
                  <input
                    id="conn-desc"
                    type="text"
                    value={connDesc}
                    onChange={(e) => setConnDesc(e.target.value)}
                    placeholder="例如：接收工作流产物并写入自建数据库"
                    className="w-full min-h-[40px] px-3 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowConnForm(false)}
                  className="px-4 py-2 text-xs text-slate-600"
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg"
                >
                  保存服务节点
                </button>
              </div>
            </form>
          )}

          {/* Registered Connectors */}
          <div className="space-y-3">
            {connectors.map((conn) => {
              const boundAgent = agents.find((a) => a.id === conn.boundAgentId);
              const busy = busyConnId === conn.id;
              return (
                <article
                  key={conn.id}
                  className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                >
                  <div className="space-y-1.5 min-w-0">
                    <h4 className="text-sm font-semibold text-slate-900">{conn.name}</h4>
                    <p className="text-xs font-mono text-slate-600 break-all">{conn.endpointUrl}</p>
                    <p className="text-xs text-slate-500">{conn.description}</p>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 pt-0.5">
                      <span>{PROTOCOL_LABELS[conn.protocol]}</span>
                      <span aria-hidden="true">·</span>
                      <span>绑定：{boundAgent?.name || '全局工作台'}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{conn.lastStatus}</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handlePingConnector(conn)}
                      className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap disabled:opacity-50"
                    >
                      <Activity className="w-3.5 h-3.5" />
                      {busy ? '探测中...' : '检测连通性'}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDispatchConnector(conn)}
                      className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap disabled:opacity-50"
                    >
                      <Send className="w-3.5 h-3.5" />
                      发送测试调度
                    </button>
                    <button
                      type="button"
                      aria-label={`删除服务节点 ${conn.name}`}
                      onClick={() => onDeleteConnector(conn.id)}
                      className="min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-400 hover:text-red-600 border border-slate-200 rounded-lg"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      <BattleReportCardModal
        report={activeReportModal}
        onClose={() => setActiveReportModal(null)}
        onTogglePin={async (rep) => {
          const res = await updateBattleReport(rep.id, { pinned: !rep.pinned }).catch(() => null);
          if (res) {
            setBattleReports(res.reports);
            setActiveReportModal(res.report);
          }
        }}
        onDelete={async (id) => {
          const res = await deleteBattleReport(id).catch(() => null);
          if (res) setBattleReports(res.reports);
          else setBattleReports((prev) => prev.filter((r) => r.id !== id));
          setActiveReportModal(null);
          flashToast('已删除战报卡片');
        }}
        onFollowUp={(rep) => {
          setCoworkPrompt(`基于战报「${rep.topic}」的结论继续深挖：请给出今天立刻可执行的第 1 步与验收指标。`);
          setSubTab('cowork');
          flashToast('已填入追问目标，点击「启动群聊」继续！');
        }}
        onReuseSquad={async (rep) => {
          setSceneTemplate(rep.sceneTemplate);
          const ids = rep.participants.map((p) => p.agentId).filter((id) => agents.some((a) => a.id === id));
          if (activeSession && ids.length > 0) {
            await onUpdateCowork(activeSession.id, { participantAgentIds: ids });
          }
          setSubTab('cowork');
          flashToast(`已一键恢复「${rep.topic}」的水果战队与 3D 场景`);
        }}
      />
    </div>
  );
}
