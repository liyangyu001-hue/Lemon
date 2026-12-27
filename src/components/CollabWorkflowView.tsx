import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Activity,
  ArrowRight,
  BookmarkPlus,
  CheckCircle2,
  Eye,
  EyeOff,
  GitBranch,
  Play,
  Plus,
  Send,
  Server,
  Trash2,
  Users,
} from 'lucide-react';
import { AgentAvatar } from './AgentAvatar';
import { MarkdownView } from './MarkdownView';
import { VisualOfficeStage } from './VisualOfficeStage';
import {
  buildWorkspaceContextPayload,
  dispatchGatewayPayload,
  fetchAgentSpaceSummaries,
  pingGatewayConnector,
  runCoworkTurn,
  runWorkflowStep,
} from '../lib/apiClient';
import { generateDocId, validateWorkflowDraft } from '../utils/workspaceLogic';
import type {
  AgentConfig,
  AgentSpaceSummary,
  CompanyTask,
  ConnectorProtocol,
  CoworkMessage,
  CoworkMode,
  CoworkSession,
  Note,
  ScheduleEvent,
  ServerConnector,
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
}: CollabWorkflowViewProps) {
  const [subTab, setSubTab] = useState<'cowork' | 'workflows' | 'gateway'>('cowork');
  const [showStudio, setShowStudio] = useState(true);
  const [spaceSummaries, setSpaceSummaries] = useState<Record<string, AgentSpaceSummary>>({});
  const [toast, setToast] = useState<string | null>(null);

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

  const [coworkPrompt, setCoworkPrompt] = useState('');
  const [coworkRunning, setCoworkRunning] = useState(false);
  const [coworkError, setCoworkError] = useState<string | null>(null);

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

  const handleRunCowork = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeSession || !coworkPrompt.trim() || coworkRunning) return;
    setCoworkError(null);
    setCoworkRunning(true);

    const promptText = coworkPrompt.trim();
    setCoworkPrompt('');

    const participatingAgents = activeSession.participantAgentIds
      .map((id) => agents.find((a) => a.id === id))
      .filter((a): a is AgentConfig => Boolean(a));

    const effectiveAgents = participatingAgents.length > 0 ? participatingAgents : agents.slice(0, 2);

    const userMsg: CoworkMessage = {
      id: generateDocId('cwm'),
      senderType: 'user',
      agentId: '',
      senderName: profile.displayName || '创始人',
      senderRole: '发起人',
      content: promptText,
      timestamp: new Date().toISOString(),
    };

    try {
      const res = await runCoworkTurn({
        topic: activeSession.topic,
        mode: activeSession.mode,
        prompt: promptText,
        agents: effectiveAgents.map((a) => ({
          id: a.id,
          name: a.name,
          role: a.role,
          department: a.department,
          systemPrompt: a.systemPrompt,
        })),
        previousMessages: activeSession.messages.slice(-6).map((m) => ({
          senderName: m.senderName,
          senderRole: m.senderRole,
          content: m.content,
        })),
      });

      const agentMessages: CoworkMessage[] = res.turns.map((t) => ({
        id: generateDocId('cwm'),
        senderType: 'agent',
        agentId: t.agentId,
        senderName: t.senderName,
        senderRole: t.senderRole,
        content: t.content,
        timestamp: new Date().toISOString(),
      }));

      await onUpdateCowork(activeSession.id, {
        messages: [...activeSession.messages, userMsg, ...agentMessages],
        summary: res.summary || activeSession.summary,
      });
      flashToast(`已完成本轮 ${effectiveAgents.length} 位智能体接力协作`);
    } catch (err) {
      setCoworkError(err instanceof Error ? err.message : '多智能体协作执行失败。');
    } finally {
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

        <div className="grid grid-cols-3 w-full lg:w-auto lg:inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0">
          <button
            type="button"
            onClick={() => setSubTab('cowork')}
            className={`inline-flex items-center justify-center gap-1.5 px-2 sm:px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              subTab === 'cowork' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Users className="w-3.5 h-3.5 shrink-0" />
            <span className="sm:hidden">结伴</span>
            <span className="hidden sm:inline">结伴工作台</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('workflows')}
            className={`inline-flex items-center justify-center gap-1.5 px-2 sm:px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              subTab === 'workflows' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <GitBranch className="w-3.5 h-3.5 shrink-0" />
            <span className="sm:hidden">工作流({workflows.length})</span>
            <span className="hidden sm:inline">自动化工作流（{workflows.length}）</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('gateway')}
            className={`inline-flex items-center justify-center gap-1.5 px-2 sm:px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              subTab === 'gateway' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Server className="w-3.5 h-3.5 shrink-0" />
            <span className="sm:hidden">网关({connectors.length})</span>
            <span className="hidden sm:inline">服务网关（{connectors.length}）</span>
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
          <div className="flex items-center justify-end">
            <button
              type="button"
              onClick={() => setShowStudio((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
            >
              {showStudio ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              {showStudio ? '收起 3D 工作室' : '展开 3D 工作室'}
            </button>
          </div>
          {showStudio && (
            <VisualOfficeStage
              agents={agents}
              activeCoworkAgentIds={activeSession?.participantAgentIds || agents.slice(0, 3).map((a) => a.id)}
              coworkTopic={activeSession?.topic || '团队结伴协作'}
              coworkMode={activeSession?.mode || 'relay'}
              coworkRunning={coworkRunning}
              latestSnippetsByAgent={latestSnippetsByAgent}
              tasks={tasks}
              spaceSummaries={spaceSummaries}
              onOpenAgentSpace={onOpenAgentSpace}
              onToggleParticipant={activeSession ? handleToggleSessionParticipant : undefined}
            />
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

            <div className="divide-y divide-slate-100">
              {coworkSessions.map((s) => {
                const selected = activeSession?.id === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setSelectedSessionId(s.id)}
                    className={`w-full text-left p-4 transition-colors ${
                      selected ? 'bg-[#EFF6FF]' : 'hover:bg-slate-50'
                    }`}
                  >
                    <p className="text-sm font-semibold text-slate-900 line-clamp-1">{s.topic}</p>
                    <p className="text-xs text-slate-500 mt-1">
                      {MODE_LABELS[s.mode]} · {s.participantAgentIds.length} 位智能体
                    </p>
                  </button>
                );
              })}
            </div>
          </aside>

          {/* Right: Active Co-Work Room */}
          <section className="flex-1 min-w-0 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
            {!activeSession ? (
              <div className="p-10 text-center text-sm text-slate-500">
                请选择左侧房间或新建一场多智能体结伴协作。
              </div>
            ) : (
              <>
                <div className="p-5 border-b border-slate-200 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-base font-semibold text-slate-900">{activeSession.topic}</h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        协作模式：{MODE_LABELS[activeSession.mode]} · 共 {activeSession.messages.length} 条讨论
                      </p>
                    </div>
                    {activeSession.summary && (
                      <button
                        type="button"
                        onClick={async () => {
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
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap"
                      >
                        <BookmarkPlus className="w-3.5 h-3.5" />
                        共识存为笔记
                      </button>
                    )}
                  </div>

                  {/* Participating Agents */}
                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    {activeSession.participantAgentIds.map((id) => {
                      const ag = agents.find((a) => a.id === id);
                      if (!ag) return null;
                      return (
                        <div key={ag.id} className="flex items-center gap-2 text-xs text-slate-700">
                          <AgentAvatar src={ag.avatar} name={ag.name} size="sm" />
                          <span className="font-medium">{ag.name}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Consensus Summary */}
                {activeSession.summary && (
                  <div className="px-5 py-3.5 bg-[#F8FAFC] border-b border-slate-200">
                    <p className="text-xs font-semibold text-slate-800 mb-1.5">最新协作共识与行动清单</p>
                    <MarkdownView content={activeSession.summary} className="text-xs" />
                  </div>
                )}

                {/* Messages */}
                <div className="flex-1 p-5 space-y-4 max-h-[460px] overflow-y-auto">
                  {activeSession.messages.length === 0 ? (
                    <p className="text-sm text-slate-500 py-6 text-center">
                      在下方输入本轮协作目标，参与的智能体将依次接力展开讨论并汇总结论。
                    </p>
                  ) : (
                    activeSession.messages.map((msg) => {
                      const ag = agents.find((a) => a.id === msg.agentId);
                      const isUser = msg.senderType === 'user';
                      return (
                        <div key={msg.id} className="flex items-start gap-3">
                          {isUser ? (
                            <div className="w-8 h-8 rounded-full bg-slate-900 text-white text-xs font-semibold flex items-center justify-center shrink-0">
                              我
                            </div>
                          ) : (
                            <AgentAvatar src={ag?.avatar} name={msg.senderName} size="sm" />
                          )}
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 text-xs">
                              <span className="font-semibold text-slate-900">{msg.senderName}</span>
                              <span className="text-slate-400">{msg.senderRole}</span>
                            </div>
                            <div className="mt-1.5 p-3.5 rounded-xl bg-[#F8FAFC] border border-slate-200">
                              <MarkdownView content={msg.content} />
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}

                  {coworkRunning && (
                    <div className="p-4 rounded-xl bg-[#EFF6FF] border border-[#BFDBFE] text-xs text-[#1D4ED8]">
                      智能体团队正在按「{MODE_LABELS[activeSession.mode]}」依次接力讨论并收敛共识...
                    </div>
                  )}
                  {coworkError && (
                    <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                      {coworkError}
                    </div>
                  )}
                </div>

                {/* Goal Input */}
                <form
                  onSubmit={handleRunCowork}
                  className="p-4 border-t border-slate-200 flex items-center gap-2 bg-white"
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
                  <button
                    type="submit"
                    disabled={coworkRunning || !coworkPrompt.trim()}
                    className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    启动协作
                  </button>
                </form>
              </>
            )}
          </section>
          </div>
        </div>
      )}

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
    </div>
  );
}
