import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  BookmarkPlus,
  Bot,
  Building2,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Cpu,
  Edit3,
  FolderOpen,
  KeyRound,
  Play,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserPlus,
  Wrench,
} from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { AgentAvatar } from './AgentAvatar';
import { AgentHarnessPanel } from './AgentHarnessPanel';
import { AgentSpacePanel } from './AgentSpacePanel';
import { MarkdownView } from './MarkdownView';
import {
  fetchHiveProviders,
  requestAutoAssign,
  runCompanyAgentTask,
  saveAgentWorkspaceFile,
  type HiveProviderInfo,
} from '../lib/apiClient';
import { ROLE_TEMPLATES, type RoleTemplateDef } from '../config/roleTemplates';
import {
  AGENT_MODEL_ARCHETYPES,
  AGENT_PERSONALITIES,
  AGENT_THINKING_STYLES,
  FRUIT_SPECIES_META,
  FRUIT_SPECIES_ORDER,
  getModelArchetypeMeta,
  getPersonalityMeta,
  getThinkingStyleMeta,
  resolveAgentArchetype,
  resolveAgentPersonality,
  resolveAgentThinkingStyle,
  resolveFruitSpecies,
} from '../utils/studio3dLogic';
import {
  buildOrgTree,
  canTransitionTaskStatus,
  summarizeCompanyMetrics,
  validateAgentDraft,
  validateTaskDraft,
  type OrgTreeNode,
} from '../utils/workspaceLogic';
import type {
  AgentConfig,
  AgentModelArchetype,
  AgentPersonality,
  AgentStatus,
  AgentThinkingStyle,
  CompanyTask,
  FruitSpecies,
  Note,
  PriorityLevel,
  TaskStatus,
  UserWorkspace,
} from '../types';

interface CompanyViewProps {
  profile: UserWorkspace;
  agents: AgentConfig[];
  tasks: CompanyTask[];
  onUpdateProfile: (updates: { displayName: string; companyName: string; companyMission: string }) => Promise<void>;
  onCreateAgent: (draft: Omit<AgentConfig, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>) => Promise<AgentConfig>;
  onUpdateAgent: (id: string, updates: Partial<Omit<AgentConfig, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>>) => Promise<void>;
  onDeleteAgent: (id: string) => Promise<void>;
  onCreateTask: (draft: Omit<CompanyTask, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>) => Promise<CompanyTask>;
  onUpdateTask: (id: string, updates: Partial<Pick<CompanyTask, 'title' | 'description' | 'assigneeAgentId' | 'priority' | 'status' | 'deliverable'>>) => Promise<void>;
  onDeleteTask: (id: string) => Promise<void>;
  onSaveDeliverableToNote: (draft: Omit<Note, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>) => Promise<Note>;
  initialSubTab?: 'org' | 'tasks' | 'spaces' | 'harness';
  focusedAgentId?: string | null;
  onConsumeFocus?: () => void;
}

const AGENT_STATUS_LABELS: Record<AgentStatus, string> = {
  active: '在岗运行',
  idle: '待命',
  paused: '已暂停',
};

const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  backlog: '待分配',
  in_progress: '进行中',
  review: '待审阅',
  completed: '已完成',
  archived: '已归档锁定',
};

const PRIORITY_LABELS: Record<PriorityLevel, string> = {
  high: '高优先级',
  medium: '中优先级',
  low: '低优先级',
};

export function CompanyView({
  profile,
  agents,
  tasks,
  onUpdateProfile,
  onCreateAgent,
  onUpdateAgent,
  onDeleteAgent,
  onCreateTask,
  onUpdateTask,
  onDeleteTask,
  onSaveDeliverableToNote,
  initialSubTab,
  focusedAgentId,
  onConsumeFocus,
}: CompanyViewProps) {
  const { t } = useI18n();
  const [subTab, setSubTab] = useState<'org' | 'tasks' | 'spaces' | 'harness'>(
    initialSubTab || 'org'
  );
  const [taskRunMeta, setTaskRunMeta] = useState<
    Record<
      string,
      { runId?: string; toolCallsCount?: number; verified?: boolean; criticScore?: number }
    >
  >({});
  const [showTemplates, setShowTemplates] = useState(false);
  const [expandedCustomizeIds, setExpandedCustomizeIds] = useState<Record<string, boolean>>({});
  const [spaceAgentId, setSpaceAgentId] = useState<string>(focusedAgentId || agents[0]?.id || '');

  useEffect(() => {
    if (initialSubTab) setSubTab(initialSubTab);
    if (focusedAgentId) setSpaceAgentId(focusedAgentId);
    if (initialSubTab || focusedAgentId) onConsumeFocus?.();
  }, [initialSubTab, focusedAgentId, onConsumeFocus]);

  const openAgentSpace = (agentId: string) => {
    setSpaceAgentId(agentId);
    setSubTab('spaces');
  };
  const [statusToast, setStatusToast] = useState<string | null>(null);
  const [hiveProviders, setHiveProviders] = useState<HiveProviderInfo[]>([]);
  const [hiveBindings, setHiveBindings] = useState<Record<string, { providerId: string; modelId: string }>>(() => {
    try {
      const raw = window.localStorage.getItem('lemon_hive_bindings_v1');
      return raw ? (JSON.parse(raw) as Record<string, { providerId: string; modelId: string }>) : {};
    } catch {
      return {};
    }
  });

  useEffect(() => {
    fetchHiveProviders()
      .then((res) => setHiveProviders(res.providers))
      .catch(() => {});
  }, []);

  const updateHiveBinding = (agentId: string, providerId: string, modelId?: string) => {
    const provider = hiveProviders.find((p) => p.id === providerId);
    const resolvedModel = modelId || provider?.defaultModel || 'gemini-helium';
    setHiveBindings((prev) => {
      const next = { ...prev, [agentId]: { providerId, modelId: resolvedModel } };
      try {
        window.localStorage.setItem('lemon_hive_bindings_v1', JSON.stringify(next));
      } catch {
        // Ignore quota errors
      }
      return next;
    });
    flashToast(`已为该智能体绑定蜂巢引擎：${provider?.name || providerId} (${resolvedModel})`);
  };

  // Company profile inline edit
  const [editingCompany, setEditingCompany] = useState(false);
  const [companyName, setCompanyName] = useState(profile.companyName);
  const [companyMission, setCompanyMission] = useState(profile.companyMission);

  // Hire Agent Form
  const [showAgentForm, setShowAgentForm] = useState(false);
  const [agentName, setAgentName] = useState('');
  const [agentRole, setAgentRole] = useState('');
  const [agentDept, setAgentDept] = useState('产品研发部');
  const [agentManagerId, setAgentManagerId] = useState(agents[0]?.id || '');
  const [agentSkills, setAgentSkills] = useState('需求分析、方案撰写');
  const [agentHeartbeat, setAgentHeartbeat] = useState('每 4 小时巡检');
  const [agentBudget, setAgentBudget] = useState('600');
  const [agentPrompt, setAgentPrompt] = useState('');
  const [agentArchetype, setAgentArchetype] = useState<AgentModelArchetype>('fruit_mascot');
  const [agentFruit, setAgentFruit] = useState<FruitSpecies>('mango');
  const [agentPersonality, setAgentPersonality] = useState<AgentPersonality>('clever_slacker');
  const [agentPersonalityNote, setAgentPersonalityNote] = useState('');
  const [agentThinking, setAgentThinking] = useState<AgentThinkingStyle>('creative_spark');
  const [agentAccent, setAgentAccent] = useState('#8b5cf6');
  const [agentTemp, setAgentTemp] = useState('0.6');
  const [agentProvider, setAgentProvider] = useState('');
  const [agentError, setAgentError] = useState<string | null>(null);
  const configuredProviders = useMemo(
    () => hiveProviders.filter((p) => p.configured),
    [hiveProviders]
  );

  // Task creation & execution
  const [taskFilter, setTaskFilter] = useState<'all' | TaskStatus>('all');
  const [showTaskForm, setShowTaskForm] = useState(false);
  const [taskTitle, setTaskTitle] = useState('');
  const [taskDesc, setTaskDesc] = useState('');
  const [taskPriority, setTaskPriority] = useState<PriorityLevel>('medium');
  const [taskAssignee, setTaskAssignee] = useState(agents[0]?.id || '');
  const [taskError, setTaskError] = useState<string | null>(null);
  const [assigning, setAssigning] = useState(false);
  const [assignReason, setAssignReason] = useState<string | null>(null);
  const [runningTaskId, setRunningTaskId] = useState<string | null>(null);
  const [runError, setRunError] = useState<string | null>(null);

  const metrics = useMemo(() => summarizeCompanyMetrics(agents, tasks), [agents, tasks]);
  const orgTree = useMemo(() => buildOrgTree(agents), [agents]);

  const filteredTasks = useMemo(() => {
    if (taskFilter === 'all') return tasks;
    return tasks.filter((t) => t.status === taskFilter);
  }, [tasks, taskFilter]);

  const flashToast = (msg: string) => {
    setStatusToast(msg);
    window.setTimeout(() => setStatusToast(null), 3200);
  };

  const handleSaveCompany = async (e: FormEvent) => {
    e.preventDefault();
    if (!companyName.trim()) return;
    await onUpdateProfile({
      displayName: profile.displayName,
      companyName: companyName.trim(),
      companyMission: companyMission.trim(),
    });
    setEditingCompany(false);
    flashToast('公司资料已更新');
  };

  const handleCreateAgent = async (e: FormEvent) => {
    e.preventDefault();
    const parsedBudget = Number(agentBudget);
    const err = validateAgentDraft({
      name: agentName,
      role: agentRole,
      department: agentDept,
      systemPrompt: agentPrompt,
      monthlyBudget: parsedBudget,
    });
    if (err) {
      setAgentError(err);
      return;
    }
    setAgentError(null);
    const skills = agentSkills
      .split(/[,，、\s]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 10);

    const chosenProvider = agentProvider || configuredProviders[0]?.id || undefined;
    const chosenProviderObj = hiveProviders.find((p) => p.id === chosenProvider);

    await onCreateAgent({
      name: agentName.trim(),
      role: agentRole.trim(),
      department: agentDept.trim(),
      managerId: agentManagerId,
      avatar: '',
      systemPrompt: agentPrompt.trim(),
      skills: skills.length > 0 ? skills : [agentRole.trim()],
      heartbeatSchedule: agentHeartbeat.trim() || '每日 09:00',
      monthlyBudget: parsedBudget,
      status: 'active',
      modelArchetype: agentArchetype,
      fruitSpecies: agentFruit,
      personality: agentPersonality,
      personalityNote: agentPersonalityNote.trim() || undefined,
      thinkingStyle: agentThinking,
      accentColor: agentAccent,
      providerId: chosenProvider,
      modelId: chosenProviderObj?.defaultModel,
      temperature: Math.max(0, Math.min(1.5, Number(agentTemp) || 0.5)),
    });

    setAgentName('');
    setAgentRole('');
    setAgentPrompt('');
    setAgentPersonalityNote('');
    setShowAgentForm(false);
    flashToast(`已招募新角色：${agentName.trim()}（${getPersonalityMeta(agentPersonality).label}）`);
  };

  const handleHireFromTemplate = async (tpl: RoleTemplateDef) => {
    const existingCount = agents.filter((a) => a.name.startsWith(tpl.name)).length;
    const finalName = existingCount > 0 ? `${tpl.name} #${existingCount + 1}` : tpl.name;
    const defaultProvider = configuredProviders[0];
    await onCreateAgent({
      name: finalName,
      role: tpl.role,
      department: tpl.department,
      managerId: agents[0]?.id || '',
      avatar: '',
      systemPrompt: tpl.systemPrompt,
      skills: tpl.skills,
      heartbeatSchedule: '按群聊指令触发',
      monthlyBudget: 400,
      status: 'active',
      modelArchetype: tpl.modelArchetype,
      fruitSpecies: tpl.fruitSpecies,
      accentColor: tpl.accentColor,
      thinkingStyle: tpl.thinkingStyle,
      personality: tpl.personality,
      personalityNote: tpl.personalityNote,
      providerId: defaultProvider?.id,
      modelId: defaultProvider?.defaultModel,
      temperature: tpl.temperature,
    });
    flashToast(`已秒招「${finalName}」入职（共享 ${defaultProvider?.vendor || 'AI'} Key）`);
  };

  const handleCloneAgent = async (source: AgentConfig) => {
    const baseName = source.name.replace(/\s*#?\d+$/, '').trim();
    const copyCount = agents.filter((a) => a.name.startsWith(baseName)).length + 1;
    const nextName = `${baseName} 分身${copyCount}`;
    await onCreateAgent({
      name: nextName,
      role: source.role,
      department: source.department,
      managerId: source.managerId,
      avatar: source.avatar,
      systemPrompt: source.systemPrompt,
      skills: [...source.skills],
      heartbeatSchedule: source.heartbeatSchedule,
      monthlyBudget: source.monthlyBudget,
      status: 'active',
      modelArchetype: source.modelArchetype,
      fruitSpecies: source.fruitSpecies,
      accentColor: source.accentColor,
      thinkingStyle: source.thinkingStyle,
      personality: source.personality,
      personalityNote: source.personalityNote,
      providerId: source.providerId || configuredProviders[0]?.id,
      modelId: source.modelId || configuredProviders[0]?.defaultModel,
      temperature: source.temperature,
    });
    flashToast(`已克隆多开「${nextName}」（共享同一 API Key，可在下方改性格！）`);
  };

  const handleAutoAssign = async () => {
    if (!taskTitle.trim()) {
      setTaskError('请先输入任务标题，再使用 AI 智能派单。');
      return;
    }
    setTaskError(null);
    setAssigning(true);
    try {
      const res = await requestAutoAssign({
        title: taskTitle.trim(),
        description: taskDesc.trim(),
        agents: agents.map((a) => ({
          id: a.id,
          name: a.name,
          role: a.role,
          department: a.department,
          skills: a.skills,
        })),
      });
      setTaskAssignee(res.agentId);
      setAssignReason(res.reason);
    } catch (err) {
      setTaskError(err instanceof Error ? err.message : '智能派单失败。');
    } finally {
      setAssigning(false);
    }
  };

  const handleCreateTask = async (e: FormEvent) => {
    e.preventDefault();
    const err = validateTaskDraft({ title: taskTitle, description: taskDesc });
    if (err) {
      setTaskError(err);
      return;
    }
    setTaskError(null);
    await onCreateTask({
      title: taskTitle.trim(),
      description: taskDesc.trim(),
      assigneeAgentId: taskAssignee || agents[0]?.id || '',
      priority: taskPriority,
      status: 'backlog',
      deliverable: '',
    });
    setTaskTitle('');
    setTaskDesc('');
    setAssignReason(null);
    setShowTaskForm(false);
    flashToast('新任务已创建并进入派单列表');
  };

  const handleRunAgentTask = async (task: CompanyTask) => {
    const agent = agents.find((a) => a.id === task.assigneeAgentId) || agents[0];
    if (!agent) {
      setRunError('请先配置至少一名智能体。');
      return;
    }
    setRunError(null);
    setRunningTaskId(task.id);
    try {
      await onUpdateTask(task.id, { status: 'in_progress' });
      const fallbackProvider = configuredProviders[0];
      const binding =
        hiveBindings[agent.id] ||
        (agent.providerId
          ? { providerId: agent.providerId, modelId: agent.modelId || '' }
          : {
              providerId: fallbackProvider?.id || 'deepseek',
              modelId: fallbackProvider?.defaultModel || 'deepseek-chat',
            });
      const res = await runCompanyAgentTask({
        agent: {
          id: agent.id,
          name: agent.name,
          role: agent.role,
          department: agent.department,
          systemPrompt: agent.systemPrompt,
          skills: agent.skills,
          personality: agent.personality,
          personalityNote: agent.personalityNote,
          thinkingStyle: agent.thinkingStyle,
          temperature: agent.temperature,
        },
        task: {
          title: task.title,
          description: task.description,
          priority: task.priority,
        },
        companyName: profile.companyName,
        companyMission: profile.companyMission,
        hiveBinding: binding,
      });
      await onUpdateTask(task.id, {
        deliverable: res.deliverable,
        status: 'review',
      });
      if (
        res.runId ||
        typeof res.toolCallsCount === 'number' ||
        res.verified ||
        typeof res.criticScore === 'number'
      ) {
        setTaskRunMeta((prev) => ({
          ...prev,
          [task.id]: {
            runId: res.runId,
            toolCallsCount: res.toolCallsCount,
            verified: res.verified,
            criticScore: res.criticScore,
          },
        }));
      }
      flashToast(
        `${agent.name} 已通过 ${res.usedProvider || '蜂巢引擎'} 完成执行并提交交付物${
          res.fellBackToGemini ? '（目标通道尚未在 Secrets 配置，已自动平滑回退至内置 Gemini）' : ''
        }`
      );
    } catch (err) {
      setRunError(err instanceof Error ? err.message : '智能体执行任务失败。');
    } finally {
      setRunningTaskId(null);
    }
  };

  const renderOrgNode = (node: OrgTreeNode, depth = 0) => {
    const { agent } = node;
    const assignedCount = tasks.filter(
      (t) => t.assigneeAgentId === agent.id && t.status !== 'completed' && t.status !== 'archived'
    ).length;
    const pMeta = getPersonalityMeta(resolveAgentPersonality(agent, depth));
    const tMeta = getThinkingStyleMeta(resolveAgentThinkingStyle(agent, depth));
    const mMeta = getModelArchetypeMeta(resolveAgentArchetype(agent, depth));

    return (
      <div key={agent.id} className={depth > 0 ? 'pl-5 sm:pl-8 mt-3 border-l border-slate-200' : ''}>
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col gap-3">
          <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
            <div className="flex items-start gap-3.5 min-w-0">
              <AgentAvatar src={agent.avatar} name={agent.name} fruitSpecies={agent.fruitSpecies} size="lg" />
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <h4 className="text-sm font-semibold text-slate-900">{agent.name}</h4>
                  <span className="text-xs text-slate-500">{agent.role}</span>
                  <span className={`text-[10px] px-1.5 py-0.5 rounded border font-medium ${pMeta.chipClass}`}>
                    {pMeta.emoji} {pMeta.label}
                  </span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                    {tMeta.shortLabel}
                  </span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                    3D: {mMeta.label}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <span>{agent.department}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">预算 ¥{agent.monthlyBudget}/月</span>
                  <span aria-hidden="true">·</span>
                  <span
                    className={
                      agent.status === 'active'
                        ? 'text-emerald-700 font-medium'
                        : agent.status === 'paused'
                          ? 'text-amber-700'
                          : 'text-slate-500'
                    }
                  >
                    {AGENT_STATUS_LABELS[agent.status]}
                  </span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed line-clamp-2">
                  {agent.systemPrompt}
                </p>
                <p className="text-[11px] text-slate-400">
                  擅长：{agent.skills.join(' / ')} · 待办 {assignedCount} 项
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 shrink-0 self-end md:self-start">
              <button
                type="button"
                onClick={() => void handleCloneAgent(agent)}
                title="克隆多开（共享同一个 API Key）"
                className="inline-flex items-center gap-1 min-h-[34px] px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors whitespace-nowrap"
              >
                <Copy className="w-3.5 h-3.5" />
                克隆多开
              </button>
              <button
                type="button"
                onClick={() => openAgentSpace(agent.id)}
                className="inline-flex items-center gap-1 min-h-[34px] px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg transition-colors whitespace-nowrap"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                空间
              </button>
              {agents.length > 1 && (
                <button
                  type="button"
                  aria-label={`移除智能体 ${agent.name}`}
                  onClick={() => void onDeleteAgent(agent.id)}
                  className="min-w-[34px] min-h-[34px] flex items-center justify-center text-slate-400 hover:text-red-600 rounded-lg border border-slate-200 hover:bg-red-50 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Inline Controls: keep Provider + Status inline, collapse 4 appearance/personality selects */}
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
            {hiveProviders.length > 0 && (
              <select
                aria-label={`为 ${agent.name} 绑定蜂巢模型通道`}
                value={hiveBindings[agent.id]?.providerId || agent.providerId || configuredProviders[0]?.id || 'deepseek'}
                onChange={(e) => {
                  const pid = e.target.value;
                  const pObj = hiveProviders.find((p) => p.id === pid);
                  updateHiveBinding(agent.id, pid, pObj?.defaultModel);
                  void onUpdateAgent(agent.id, { providerId: pid, modelId: pObj?.defaultModel });
                }}
                className="min-h-[32px] max-w-[220px] truncate px-2 py-1 text-[11px] bg-[#EFF6FF] border border-[#BFDBFE] rounded-lg text-[#1D4ED8] font-medium"
              >
                {hiveProviders.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.vendor} · {p.defaultModel}{p.configured ? ' ✓' : ''}
                  </option>
                ))}
              </select>
            )}

            <select
              aria-label={`调整 ${agent.name} 的工作状态`}
              value={agent.status}
              onChange={(e) =>
                void onUpdateAgent(agent.id, { status: e.target.value as AgentStatus })
              }
              className="min-h-[32px] px-2 py-1 text-[11px] bg-[#F8FAFC] border border-slate-200 rounded-lg text-slate-700"
            >
              <option value="active">{t('company.status.active')}</option>
              <option value="idle">{t('company.status.idle')}</option>
              <option value="paused">{t('company.status.paused')}</option>
            </select>

            <button
              type="button"
              onClick={() =>
                setExpandedCustomizeIds((prev) => ({ ...prev, [agent.id]: !prev[agent.id] }))
              }
              className="inline-flex items-center gap-1 min-h-[32px] px-2.5 py-1 text-[11px] font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap"
            >
              {expandedCustomizeIds[agent.id] ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
              {expandedCustomizeIds[agent.id]
                ? t('company.hideCustomize')
                : t('company.customizeAgent')}
            </button>
          </div>

          {expandedCustomizeIds[agent.id] && (
            <div className="flex flex-wrap items-center gap-2 pt-2">
              <select
                aria-label={`调整 ${agent.name} 性格预设`}
                value={agent.personality || resolveAgentPersonality(agent, depth)}
                onChange={(e) => {
                  const nextP = e.target.value as AgentPersonality;
                  void onUpdateAgent(agent.id, { personality: nextP });
                  flashToast(`${agent.name} 性格已切换为「${getPersonalityMeta(nextP).label}」`);
                }}
                className="min-h-[32px] px-2 py-1 text-[11px] bg-[#F8FAFC] border border-slate-200 rounded-lg text-slate-700"
              >
                {AGENT_PERSONALITIES.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.emoji} {p.label}（{p.badge}）
                  </option>
                ))}
              </select>

              <select
                aria-label={`调整 ${agent.name} 像素水果品种`}
                value={agent.fruitSpecies || resolveFruitSpecies(agent, depth)}
                onChange={(e) => {
                  const nextFruit = e.target.value as FruitSpecies;
                  void onUpdateAgent(agent.id, { fruitSpecies: nextFruit });
                  flashToast(`${agent.name} 已切换为 ${FRUIT_SPECIES_META[nextFruit].emoji} ${FRUIT_SPECIES_META[nextFruit].label}`);
                }}
                className="min-h-[32px] px-2 py-1 text-[11px] bg-amber-50 border border-amber-200 rounded-lg text-amber-900"
              >
                {FRUIT_SPECIES_ORDER.map((fid) => (
                  <option key={fid} value={fid}>
                    {FRUIT_SPECIES_META[fid].emoji} {FRUIT_SPECIES_META[fid].label}
                  </option>
                ))}
              </select>

              <select
                aria-label={`调整 ${agent.name} 3D 角色模型`}
                value={agent.modelArchetype || resolveAgentArchetype(agent, depth)}
                onChange={(e) => {
                  void onUpdateAgent(agent.id, { modelArchetype: e.target.value as AgentModelArchetype });
                }}
                className="min-h-[32px] px-2 py-1 text-[11px] bg-[#F8FAFC] border border-slate-200 rounded-lg text-slate-700"
              >
                {AGENT_MODEL_ARCHETYPES.map((m) => (
                  <option key={m.id} value={m.id}>
                    模型：{m.label}
                  </option>
                ))}
              </select>

              <select
                aria-label={`调整 ${agent.name} 思考方式`}
                value={agent.thinkingStyle || resolveAgentThinkingStyle(agent, depth)}
                onChange={(e) => {
                  void onUpdateAgent(agent.id, { thinkingStyle: e.target.value as AgentThinkingStyle });
                }}
                className="min-h-[32px] px-2 py-1 text-[11px] bg-[#F8FAFC] border border-slate-200 rounded-lg text-slate-700"
              >
                {AGENT_THINKING_STYLES.map((st) => (
                  <option key={st.id} value={st.id}>
                    思考：{st.label}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {node.reports.length > 0 && (
          <div className="space-y-3 mt-3">
            {node.reports.map((child) => renderOrgNode(child, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {statusToast && (
        <div
          role="status"
          className="px-4 py-2.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl"
        >
          {statusToast}
        </div>
      )}

      {/* Company Overview & Metrics */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
        <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
          {editingCompany ? (
            <form onSubmit={handleSaveCompany} className="flex-1 space-y-3 max-w-xl">
              <div>
                <label htmlFor="company-name-input" className="block text-xs text-slate-500 mb-1">
                  虚拟公司名称
                </label>
                <input
                  id="company-name-input"
                  type="text"
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-[#F8FAFC]"
                />
              </div>
              <div>
                <label htmlFor="company-mission-input" className="block text-xs text-slate-500 mb-1">
                  公司使命与运营目标
                </label>
                <input
                  id="company-mission-input"
                  type="text"
                  value={companyMission}
                  onChange={(e) => setCompanyMission(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-[#F8FAFC]"
                />
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  className="px-3.5 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-lg"
                >
                  保存资料
                </button>
                <button
                  type="button"
                  onClick={() => setEditingCompany(false)}
                  className="px-3 py-1.5 text-xs text-slate-600"
                >
                  取消
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <Building2 className="w-5 h-5 text-slate-700" />
                <h2 className="text-lg font-semibold text-slate-900">{profile.companyName}</h2>
                <button
                  type="button"
                  aria-label="编辑公司资料"
                  onClick={() => {
                    setCompanyName(profile.companyName);
                    setCompanyMission(profile.companyMission);
                    setEditingCompany(true);
                  }}
                  className="p-1.5 text-slate-400 hover:text-slate-800 rounded-md"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                </button>
              </div>
              <p className="text-sm text-slate-600 max-w-2xl">{profile.companyMission}</p>
            </div>
          )}

          {/* Sub-view Switcher */}
          <div className="inline-flex overflow-x-auto no-scrollbar max-w-full items-center gap-1 p-1 bg-slate-100 rounded-lg self-start shrink-0">
            <button
              type="button"
              onClick={() => setSubTab('org')}
              className={`inline-flex items-center justify-center px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                subTab === 'org' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t('company.tabs.org')}
            </button>
            <button
              type="button"
              onClick={() => setSubTab('spaces')}
              className={`inline-flex items-center justify-center px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                subTab === 'spaces' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t('company.tabs.spaces')}
            </button>
            <button
              type="button"
              onClick={() => setSubTab('tasks')}
              className={`inline-flex items-center justify-center px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                subTab === 'tasks' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t('company.tabs.tasks')} ({tasks.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('harness')}
              className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                subTab === 'harness' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Bot className="w-3.5 h-3.5" />
              {t('company.tabs.harness')}
            </button>
          </div>
        </div>

        {/* 4-column KPI strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-4 border-t border-slate-100">
          <div className="p-3.5 rounded-lg bg-[#F8FAFC] border border-slate-100">
            <p className="text-xs text-slate-500">团队规模 / 在岗</p>
            <p className="text-xl font-semibold text-slate-900 tabular-nums mt-1">
              {metrics.activeAgents} / {metrics.totalAgents}
            </p>
          </div>
          <div className="p-3.5 rounded-lg bg-[#F8FAFC] border border-slate-100">
            <p className="text-xs text-slate-500">月度算力预算上限</p>
            <p className="text-xl font-semibold text-slate-900 tabular-nums font-mono mt-1">
              ¥{metrics.totalBudget}
            </p>
          </div>
          <div className="p-3.5 rounded-lg bg-[#F8FAFC] border border-slate-100">
            <p className="text-xs text-slate-500">推进中与待审阅</p>
            <p className="text-xl font-semibold text-slate-900 tabular-nums mt-1">
              {metrics.activeTasks}
            </p>
          </div>
          <div className="p-3.5 rounded-lg bg-[#F8FAFC] border border-slate-100">
            <p className="text-xs text-slate-500">已完成交付</p>
            <p className="text-xl font-semibold text-slate-900 tabular-nums mt-1">
              {metrics.completedTasks}
            </p>
          </div>
        </div>
      </section>

      {/* Sub-tab 1: Org Chart & AI Model Hive */}
      {subTab === 'org' && (
        <section className="space-y-4">
          {/* Compact 1-Line Provider Status Strip */}
          {hiveProviders.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl px-4 py-2.5 flex items-center justify-between gap-3 overflow-x-auto no-scrollbar">
              <div className="flex items-center gap-2 shrink-0">
                <Cpu className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
                <span className="text-xs font-semibold text-slate-900 whitespace-nowrap">
                  {t('company.providerStrip')}
                </span>
              </div>
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                {hiveProviders.map((p) => (
                  <span
                    key={p.id}
                    title={`${p.defaultModel} (${p.envVar})`}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap shrink-0 border ${
                      p.configured
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-slate-50 text-slate-400 border-slate-200'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        p.configured ? 'bg-emerald-500' : 'bg-slate-300'
                      }`}
                    />
                    {p.vendor}
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">{t('company.tabs.org')}</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {configuredProviders.length > 0
                  ? `${configuredProviders.map((p) => p.vendor).join(' / ')} · ${agents.length} ${t('company.kpi.agents')}`
                  : t('header.brainMissing')}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowTemplates((v) => !v)}
                className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
              >
                <KeyRound className="w-3.5 h-3.5 text-[#2563EB]" />
                + {t('company.templateHire')}
              </button>
              <button
                type="button"
                onClick={() => setShowAgentForm((v) => !v)}
                className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors whitespace-nowrap"
              >
                <UserPlus className="w-3.5 h-3.5" />
                {t('company.addAgent')}
              </button>
            </div>
          </div>

          {showAgentForm && (
            <form
              onSubmit={handleCreateAgent}
              className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-semibold text-slate-900">配置新智能体成员</h4>
                <button
                  type="button"
                  onClick={() => setShowAgentForm(false)}
                  className="text-xs text-slate-500 hover:text-slate-900"
                >
                  收起
                </button>
              </div>

              {agentError && (
                <div role="alert" className="px-3 py-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg">
                  {agentError}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="agent-name" className="block text-xs font-medium text-slate-600 mb-1">
                    智能体名称
                  </label>
                  <input
                    id="agent-name"
                    type="text"
                    value={agentName}
                    onChange={(e) => setAgentName(e.target.value)}
                    placeholder="例如：Mango / Kiwi"
                    className="w-full min-h-[40px] px-3 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="agent-role" className="block text-xs font-medium text-slate-600 mb-1">
                    岗位角色
                  </label>
                  <input
                    id="agent-role"
                    type="text"
                    value={agentRole}
                    onChange={(e) => setAgentRole(e.target.value)}
                    placeholder="例如：视觉与交互设计师"
                    className="w-full min-h-[40px] px-3 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="agent-dept" className="block text-xs font-medium text-slate-600 mb-1">
                    所属部门
                  </label>
                  <input
                    id="agent-dept"
                    type="text"
                    value={agentDept}
                    onChange={(e) => setAgentDept(e.target.value)}
                    className="w-full min-h-[40px] px-3 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="agent-manager" className="block text-xs font-medium text-slate-600 mb-1">
                    汇报上级
                  </label>
                  <select
                    id="agent-manager"
                    value={agentManagerId}
                    onChange={(e) => setAgentManagerId(e.target.value)}
                    className="w-full min-h-[40px] px-3 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg"
                  >
                    <option value="">直属创始人（顶级汇报节点）</option>
                    {agents.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}（{a.role}）
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="agent-skills" className="block text-xs font-medium text-slate-600 mb-1">
                    核心技能（用顿号分隔）
                  </label>
                  <input
                    id="agent-skills"
                    type="text"
                    value={agentSkills}
                    onChange={(e) => setAgentSkills(e.target.value)}
                    className="w-full min-h-[40px] px-3 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="agent-heartbeat" className="block text-xs font-medium text-slate-600 mb-1">
                      心跳巡检周期
                    </label>
                    <input
                      id="agent-heartbeat"
                      type="text"
                      value={agentHeartbeat}
                      onChange={(e) => setAgentHeartbeat(e.target.value)}
                      className="w-full min-h-[40px] px-3 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label htmlFor="agent-budget" className="block text-xs font-medium text-slate-600 mb-1">
                      月预算（¥）
                    </label>
                    <input
                      id="agent-budget"
                      type="number"
                      min={0}
                      max={100000}
                      value={agentBudget}
                      onChange={(e) => setAgentBudget(e.target.value)}
                      className="w-full min-h-[40px] px-3 py-2 text-sm font-mono bg-[#F8FAFC] border border-slate-200 rounded-lg"
                    />
                  </div>
                </div>
                <div className="md:col-span-2">
                  <label htmlFor="agent-prompt" className="block text-xs font-medium text-slate-600 mb-1">
                    岗位提示词与工作规范（System Prompt）
                  </label>
                  <textarea
                    id="agent-prompt"
                    rows={3}
                    value={agentPrompt}
                    onChange={(e) => setAgentPrompt(e.target.value)}
                    placeholder="描述该智能体的思维方式、输出规范与边界..."
                    className="w-full p-3 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="agent-personality" className="block text-xs font-medium text-slate-600 mb-1">
                    性格预设（影响语气、辩论风格与 3D 动作）
                  </label>
                  <select
                    id="agent-personality"
                    value={agentPersonality}
                    onChange={(e) => setAgentPersonality(e.target.value as AgentPersonality)}
                    className="w-full min-h-[40px] px-3 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg"
                  >
                    {AGENT_PERSONALITIES.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.emoji} {p.label} — {p.description}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="agent-fruit" className="block text-xs font-medium text-slate-600 mb-1">
                    像素水果品种（8 种可选）
                  </label>
                  <select
                    id="agent-fruit"
                    value={agentFruit}
                    onChange={(e) => setAgentFruit(e.target.value as FruitSpecies)}
                    className="w-full min-h-[40px] px-3 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg"
                  >
                    {FRUIT_SPECIES_ORDER.map((fid) => (
                      <option key={fid} value={fid}>
                        {FRUIT_SPECIES_META[fid].emoji} {FRUIT_SPECIES_META[fid].label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="agent-archetype" className="block text-xs font-medium text-slate-600 mb-1">
                    3D 配饰造型
                  </label>
                  <select
                    id="agent-archetype"
                    value={agentArchetype}
                    onChange={(e) => setAgentArchetype(e.target.value as AgentModelArchetype)}
                    className="w-full min-h-[40px] px-3 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg"
                  >
                    {AGENT_MODEL_ARCHETYPES.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}（{m.description}）
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="agent-thinking" className="block text-xs font-medium text-slate-600 mb-1">
                    思考方式
                  </label>
                  <select
                    id="agent-thinking"
                    value={agentThinking}
                    onChange={(e) => setAgentThinking(e.target.value as AgentThinkingStyle)}
                    className="w-full min-h-[40px] px-3 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg"
                  >
                    {AGENT_THINKING_STYLES.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}（{t.shortLabel}）
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label htmlFor="agent-provider" className="block text-xs font-medium text-slate-600 mb-1">
                      共享模型通道
                    </label>
                    <select
                      id="agent-provider"
                      value={agentProvider}
                      onChange={(e) => setAgentProvider(e.target.value)}
                      className="w-full min-h-[40px] px-2.5 py-2 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg"
                    >
                      <option value="">自动复用已就绪 Key</option>
                      {hiveProviders.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.vendor}{p.configured ? ' (已就绪)' : ' (未配)'}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="agent-temp" className="block text-xs font-medium text-slate-600 mb-1">
                      代表色 / 创意度
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="color"
                        aria-label="角色代表色"
                        value={agentAccent}
                        onChange={(e) => setAgentAccent(e.target.value)}
                        className="w-10 h-10 p-0.5 border border-slate-200 rounded-lg bg-white shrink-0"
                      />
                      <input
                        id="agent-temp"
                        type="number"
                        step="0.1"
                        min="0"
                        max="1.5"
                        value={agentTemp}
                        onChange={(e) => setAgentTemp(e.target.value)}
                        className="w-full min-h-[40px] px-2 py-2 text-xs font-mono bg-[#F8FAFC] border border-slate-200 rounded-lg"
                      />
                    </div>
                  </div>
                </div>
                <div className="md:col-span-2">
                  <label htmlFor="agent-personality-note" className="block text-xs font-medium text-slate-600 mb-1">
                    自定义个性补充（可选）
                  </label>
                  <input
                    id="agent-personality-note"
                    type="text"
                    value={agentPersonalityNote}
                    onChange={(e) => setAgentPersonalityNote(e.target.value)}
                    placeholder="例如：说话爱带口头禅、喝冰美式时点子最灵、算账特别狠..."
                    className="w-full min-h-[40px] px-3 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAgentForm(false)}
                  className="px-4 py-2 text-xs text-slate-600"
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
                >
                  确认招募
                </button>
              </div>
            </form>
          )}

          {/* Collapsible 1-Click Role Template Gallery */}
          {showTemplates && (
            <div className="bg-gradient-to-r from-blue-50 via-white to-amber-50/70 border border-blue-200 rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs">
                  <KeyRound className="w-4 h-4 text-[#2563EB] shrink-0" />
                  <span className="font-semibold text-slate-900">{t('company.templateHire')}</span>
                  <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 font-medium">
                    {configuredProviders.length > 0
                      ? `${configuredProviders.map((p) => p.vendor).join(' / ')}`
                      : t('header.brainMissing')}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowTemplates(false)}
                  className="text-xs text-slate-500 hover:text-slate-900"
                >
                  {t('common.close')}
                </button>
              </div>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
                {ROLE_TEMPLATES.map((tpl) => {
                  const pMeta = getPersonalityMeta(tpl.personality);
                  const mMeta = getModelArchetypeMeta(tpl.modelArchetype);
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => void handleHireFromTemplate(tpl)}
                      className="p-2.5 rounded-lg bg-white border border-slate-200 hover:border-[#2563EB] text-left transition-all"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-semibold text-slate-900 truncate">
                          {pMeta.emoji} {tpl.name}
                        </span>
                        <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 shrink-0">
                          +
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 truncate mt-0.5">{tpl.role} · {mMeta.label}</p>
                      <p className="text-[11px] text-slate-400 truncate mt-0.5">{tpl.tagline}</p>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="space-y-3">{orgTree.map((node) => renderOrgNode(node, 0))}</div>
        </section>
      )}

      {/* Sub-tab 2: Task Delegation & Autonomous Execution */}
      {subTab === 'tasks' && (
        <section className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-1 overflow-x-auto pb-1">
              {(['all', 'backlog', 'in_progress', 'review', 'completed', 'archived'] as const).map(
                (status) => (
                  <button
                    key={status}
                    type="button"
                    onClick={() => setTaskFilter(status)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                      taskFilter === status
                        ? 'bg-slate-900 text-white'
                        : 'bg-white border border-slate-200 text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {status === 'all' ? '全部任务' : TASK_STATUS_LABELS[status]}
                  </button>
                )
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowTaskForm((v) => !v)}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto"
            >
              <Plus className="w-3.5 h-3.5" />
              发布新任务
            </button>
          </div>

          {showTaskForm && (
            <form
              onSubmit={handleCreateTask}
              className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-semibold text-slate-900">新建并分配公司任务</h4>
                <button
                  type="button"
                  onClick={() => setShowTaskForm(false)}
                  className="text-xs text-slate-500"
                >
                  收起
                </button>
              </div>
              {taskError && (
                <div role="alert" className="px-3 py-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg">
                  {taskError}
                </div>
              )}
              <div className="space-y-3">
                <div>
                  <label htmlFor="task-title" className="block text-xs font-medium text-slate-600 mb-1">
                    任务标题
                  </label>
                  <input
                    id="task-title"
                    type="text"
                    value={taskTitle}
                    onChange={(e) => setTaskTitle(e.target.value)}
                    placeholder="例如：制定移动端离线缓存与同步方案"
                    className="w-full min-h-[40px] px-3 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="task-desc" className="block text-xs font-medium text-slate-600 mb-1">
                    任务目标与验收要求
                  </label>
                  <textarea
                    id="task-desc"
                    rows={3}
                    value={taskDesc}
                    onChange={(e) => setTaskDesc(e.target.value)}
                    placeholder="补充背景、约束条件与期望的交付格式..."
                    className="w-full p-3 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg"
                  />
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="task-assignee" className="block text-xs font-medium text-slate-600 mb-1">
                      指派智能体
                    </label>
                    <div className="flex items-center gap-2">
                      <select
                        id="task-assignee"
                        value={taskAssignee}
                        onChange={(e) => setTaskAssignee(e.target.value)}
                        className="flex-1 min-h-[40px] px-3 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg"
                      >
                        {agents.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}（{a.role}）
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={assigning}
                        onClick={() => void handleAutoAssign()}
                        className="inline-flex items-center gap-1 min-h-[40px] px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap shrink-0 disabled:opacity-50"
                      >
                        <Sparkles className="w-3.5 h-3.5 text-[#2563EB]" />
                        {assigning ? '匹配中...' : '智能派单'}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label htmlFor="task-priority" className="block text-xs font-medium text-slate-600 mb-1">
                      优先级
                    </label>
                    <select
                      id="task-priority"
                      value={taskPriority}
                      onChange={(e) => setTaskPriority(e.target.value as PriorityLevel)}
                      className="w-full min-h-[40px] px-3 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg"
                    >
                      <option value="high">高优先级</option>
                      <option value="medium">中优先级</option>
                      <option value="low">低优先级</option>
                    </select>
                  </div>
                </div>
                {assignReason && (
                  <p className="text-xs text-[#1D4ED8] bg-[#EFF6FF] border border-[#BFDBFE] rounded-lg px-3 py-2">
                    智能派单建议：{assignReason}
                  </p>
                )}
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowTaskForm(false)}
                  className="px-4 py-2 text-xs text-slate-600"
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
                >
                  创建任务
                </button>
              </div>
            </form>
          )}

          {runError && (
            <div role="alert" className="px-4 py-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl">
              {runError}
            </div>
          )}

          {filteredTasks.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
              <p className="text-sm text-slate-500">当前状态下暂无公司任务。</p>
              <button
                type="button"
                onClick={() => setShowTaskForm(true)}
                className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg"
              >
                发布第一条任务
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredTasks.map((task) => {
                const assignee = agents.find((a) => a.id === task.assigneeAgentId);
                const isRunning = runningTaskId === task.id;
                const locked = task.status === 'archived';
                return (
                  <article
                    key={task.id}
                    className="bg-white border border-slate-200 rounded-xl p-5 space-y-3.5"
                  >
                    <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <h4 className="text-base font-semibold text-slate-900">{task.title}</h4>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                          <span>负责人：{assignee ? `${assignee.name}（${assignee.role}）` : '未指派'}</span>
                          <span aria-hidden="true">·</span>
                          <span
                            className={
                              task.priority === 'high'
                                ? 'text-red-600 font-medium'
                                : task.priority === 'medium'
                                ? 'text-amber-700'
                                : 'text-slate-500'
                            }
                          >
                            {PRIORITY_LABELS[task.priority]}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-slate-700">
                            {TASK_STATUS_LABELS[task.status]}
                          </span>
                        </div>
                        {task.description && (
                          <p className="text-sm text-slate-600 leading-relaxed pt-1">
                            {task.description}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <select
                          aria-label={`更新任务 ${task.title} 的状态`}
                          disabled={locked}
                          value={task.status}
                          onChange={(e) => {
                            const next = e.target.value as TaskStatus;
                            if (canTransitionTaskStatus(task.status, next)) {
                              void onUpdateTask(task.id, { status: next });
                            }
                          }}
                          className="min-h-[36px] px-2.5 py-1 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg disabled:opacity-50"
                        >
                          <option value="backlog">待分配</option>
                          <option value="in_progress">进行中</option>
                          <option value="review">待审阅</option>
                          <option value="completed">已完成</option>
                          <option value="archived">已归档锁定</option>
                        </select>

                        {!locked && (
                          <button
                            type="button"
                            disabled={isRunning}
                            onClick={() => void handleRunAgentTask(task)}
                            className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                          >
                            <Play className="w-3.5 h-3.5" />
                            {isRunning ? '执行中...' : '智能体执行'}
                          </button>
                        )}

                        <button
                          type="button"
                          aria-label={`删除任务 ${task.title}`}
                          onClick={() => void onDeleteTask(task.id)}
                          className="min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-400 hover:text-red-600 border border-slate-200 rounded-lg"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {task.deliverable && (
                      <div className="p-4 rounded-lg bg-[#F8FAFC] border border-slate-200 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200/80">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-semibold text-slate-800">
                              智能体交付物（{assignee?.name || 'AI 团队'}）
                            </span>
                            {taskRunMeta[task.id]?.toolCallsCount ? (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-mono rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                                <Wrench className="w-2.5 h-2.5" />
                                {taskRunMeta[task.id].toolCallsCount}
                              </span>
                            ) : null}
                            {taskRunMeta[task.id]?.verified && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-medium rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                                <ShieldCheck className="w-2.5 h-2.5" />
                                {typeof taskRunMeta[task.id].criticScore === 'number'
                                  ? `${taskRunMeta[task.id].criticScore}/100`
                                  : 'OK'}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            {task.status === 'review' && (
                              <button
                                type="button"
                                onClick={() => void onUpdateTask(task.id, { status: 'completed' })}
                                className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:underline"
                              >
                                <Check className="w-3.5 h-3.5" />
                                验收通过
                              </button>
                            )}
                            {assignee && (
                              <button
                                type="button"
                                onClick={async () => {
                                  const fileName = `deliverable-${task.id.slice(-8)}.md`;
                                  try {
                                    await saveAgentWorkspaceFile(
                                      assignee.id,
                                      fileName,
                                      `# ${task.title}\n\n${task.deliverable}\n`
                                    );
                                    flashToast(`已存入 ${assignee.name} 的专属文件柜（${fileName}）`);
                                  } catch (err) {
                                    setRunError(err instanceof Error ? err.message : '存入文件柜失败');
                                  }
                                }}
                                className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:underline"
                              >
                                <FolderOpen className="w-3.5 h-3.5" />
                                存入文件柜
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={async () => {
                                await onSaveDeliverableToNote({
                                  title: `交付物：${task.title}`,
                                  content: task.deliverable,
                                  folder: '产品规划',
                                  tags: ['智能体交付'],
                                  pinned: false,
                                  sourceAgent: assignee?.name || 'AI团队',
                                });
                                flashToast('交付物已归档至知识笔记库');
                              }}
                              className="inline-flex items-center gap-1 text-xs font-medium text-[#2563EB] hover:underline"
                            >
                              <BookmarkPlus className="w-3.5 h-3.5" />
                              归档至笔记
                            </button>
                          </div>
                        </div>
                        <MarkdownView content={task.deliverable} />
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Sub-tab 3: Per-Agent Isolated Workspace (Memories / Skills / Files) */}
      {subTab === 'spaces' && (
        <AgentSpacePanel
          agents={agents}
          selectedAgentId={spaceAgentId || agents[0]?.id || ''}
          onSelectAgent={setSpaceAgentId}
          onSyncAgentSkills={async (agentId, skillNames) => {
            if (skillNames.length > 0) {
              await onUpdateAgent(agentId, { skills: skillNames.slice(0, 10) });
            }
          }}
          onNotify={flashToast}
        />
      )}

      {/* Sub-tab 4: Autonomous Agent Harness */}
      {subTab === 'harness' && (
        <AgentHarnessPanel agents={agents} onNotify={flashToast} />
      )}
    </div>
  );
}
