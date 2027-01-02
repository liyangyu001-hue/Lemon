import type {
  AgentConfig,
  AgentMemoryCategory,
  AgentMemoryItem,
  AgentSkillItem,
  AgentSpaceSnapshot,
  AgentSpaceSummary,
  AgentWorkspaceFile,
  AutopilotPolicy,
  AutopilotRule,
  AutopilotScheduleType,
  ClusterActionType,
  ClusterJob,
  ClusterJobMode,
  ClusterNetworkInfo,
  ClusterNodeMode,
  CompanyTask,
  CoworkMode,
  IsolationMode,
  LanMachine,
  MachineOs,
  Note,
  ScheduleEvent,
  WorkerSlotStatus,
} from '../types';
import type {
  ClusterReleaseAuditEntry,
  ClusterReleaseSummary,
  ReconciledMachineRelease,
} from '../utils/clusterReleaseLogic';

import type { GroupChatStats } from '../utils/studio3dLogic';

export interface WorkspaceContextPayload {
  companyName: string;
  companyMission: string;
  notes: Array<{ title: string; folder: string; snippet: string }>;
  events: Array<{ title: string; date: string; startTime: string; endTime: string; completed: boolean }>;
  agents: Array<{ id: string; name: string; role: string; department: string; skills: string[] }>;
  tasks: Array<{ title: string; status: string; priority: string }>;
}

export function buildWorkspaceContextPayload(params: {
  companyName: string;
  companyMission: string;
  notes: Note[];
  events: ScheduleEvent[];
  agents: AgentConfig[];
  tasks: CompanyTask[];
}): WorkspaceContextPayload {
  return {
    companyName: params.companyName,
    companyMission: params.companyMission,
    notes: params.notes.slice(0, 6).map((n) => ({
      title: n.title,
      folder: n.folder,
      snippet: n.content.replace(/\s+/g, ' ').slice(0, 140),
    })),
    events: params.events.slice(0, 8).map((e) => ({
      title: e.title,
      date: e.date,
      startTime: e.startTime,
      endTime: e.endTime,
      completed: e.completed,
    })),
    agents: params.agents.map((a) => ({
      id: a.id,
      name: a.name,
      role: a.role,
      department: a.department,
      skills: a.skills,
    })),
    tasks: params.tasks.slice(0, 8).map((t) => ({
      title: t.title,
      status: t.status,
      priority: t.priority,
    })),
  };
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    throw new Error(data.error || `请求失败（HTTP ${res.status}）`);
  }
  return data;
}

export interface AiBrainStatus {
  ready: boolean;
  activeProviderId: string | null;
  activeProviderName: string;
  activeModel: string;
  configuredCount: number;
  configuredProviders: string[];
}

export async function fetchAiStatus(): Promise<AiBrainStatus> {
  const res = await fetch('/api/ai/status');
  const data = (await res.json().catch(() => ({}))) as AiBrainStatus & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `获取 AI 状态失败（HTTP ${res.status}）`);
  }
  return data;
}

export async function sendMuseChat(params: {
  message: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  context: WorkspaceContextPayload;
  locale?: string;
  targetAgentId?: string;
  targetAgent?: {
    name?: string;
    role?: string;
    department?: string;
    systemPrompt?: string;
    personality?: string;
    personalityNote?: string;
    thinkingStyle?: string;
    providerId?: string;
    modelId?: string;
    temperature?: number;
  };
}): Promise<{ reply: string; usedProviderId?: string; usedProvider?: string; usedModel?: string }> {
  return postJson('/api/ai/chat', params);
}

export interface StreamChatEvent {
  type: 'meta' | 'delta' | 'done' | 'error';
  text?: string;
  providerId?: string;
  provider?: string;
  model?: string;
  error?: string;
}

export async function streamMuseChat(
  params: {
    message: string;
    history: Array<{ role: 'user' | 'assistant'; content: string }>;
    context: WorkspaceContextPayload;
    locale?: string;
    targetAgentId?: string;
    targetAgent?: {
      name?: string;
      role?: string;
      department?: string;
      systemPrompt?: string;
      personality?: string;
      personalityNote?: string;
      thinkingStyle?: string;
      providerId?: string;
      modelId?: string;
      temperature?: number;
    };
  },
  onEvent: (evt: StreamChatEvent) => void,
  signal?: AbortSignal
): Promise<{ fullText: string; provider?: string; model?: string }> {
  const res = await fetch('/api/ai/chat/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
    signal,
  });
  if (!res.ok || !res.body) {
    const errData = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errData.error || `流式对话失败（HTTP ${res.status}）`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let fullText = '';
  let provider: string | undefined;
  let model: string | undefined;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || '';
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith('data:')) continue;
      const jsonStr = line.slice(5).trim();
      if (!jsonStr) continue;
      try {
        const evt = JSON.parse(jsonStr) as StreamChatEvent;
        if (evt.provider) provider = evt.provider;
        if (evt.model) model = evt.model;
        if (evt.type === 'delta' && evt.text) {
          fullText += evt.text;
        }
        onEvent(evt);
        if (evt.type === 'error') {
          throw new Error(evt.error || '流式对话发生错误');
        }
      } catch (e) {
        if (e instanceof Error && e.message && !e.message.includes('JSON')) {
          throw e;
        }
      }
    }
  }
  return { fullText, provider, model };
}

export async function runNoteAssist(params: {
  mode: 'summarize' | 'structure' | 'extract_actions';
  title: string;
  content: string;
}): Promise<{
  mode: string;
  result?: string;
  extracted?: {
    summary: string;
    tags: string[];
    suggestedTasks: Array<{ title: string; description: string; priority: 'low' | 'medium' | 'high' }>;
    suggestedEvent?: { title: string; startTime: string; endTime: string; category: string };
  };
}> {
  return postJson('/api/ai/note-assist', params);
}

export async function runScheduleAssist(params: {
  date: string;
  events: Array<{ title: string; startTime: string; endTime: string; priority: string; completed: boolean }>;
  tasks: Array<{ title: string; priority: string; status: string }>;
}): Promise<{ brief: string }> {
  return postJson('/api/ai/schedule-assist', params);
}

export interface HiveProviderInfo {
  id: string;
  name: string;
  vendor: string;
  envVar: string;
  configured: boolean;
  defaultModel: string;
  models: string[];
}

export async function fetchHiveProviders(): Promise<{ providers: HiveProviderInfo[] }> {
  const res = await fetch('/api/hive/providers');
  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    providers: HiveProviderInfo[];
  };
  if (!res.ok) {
    throw new Error(data.error || `获取蜂巢模型通道失败（HTTP ${res.status}）`);
  }
  return data;
}

export async function runCompanyAgentTask(params: {
  agent: Pick<AgentConfig, 'name' | 'role' | 'department' | 'systemPrompt' | 'skills'> & {
    id?: string;
    personality?: string;
    personalityNote?: string;
    thinkingStyle?: string;
    temperature?: number;
  };
  task: Pick<CompanyTask, 'title' | 'description' | 'priority'>;
  companyName: string;
  companyMission: string;
  hiveBinding?: { providerId: string; modelId: string };
}): Promise<{
  deliverable: string;
  usedProvider?: string;
  usedModel?: string;
  fellBackToGemini?: boolean;
  runId?: string;
  toolCallsCount?: number;
  artifacts?: string[];
  verified?: boolean;
  criticScore?: number;
}> {
  return postJson('/api/ai/agent-run', params);
}

export async function requestAutoAssign(params: {
  title: string;
  description: string;
  agents: Array<Pick<AgentConfig, 'id' | 'name' | 'role' | 'department' | 'skills'>>;
}): Promise<{ agentId: string; reason: string }> {
  return postJson('/api/ai/auto-assign', params);
}

export interface CoworkAgentPayload {
  id: string;
  name: string;
  role: string;
  department: string;
  systemPrompt: string;
  personality?: string;
  personalityNote?: string;
  thinkingStyle?: string;
  providerId?: string;
  modelId?: string;
  temperature?: number;
}

export interface CoworkTurnResult {
  turnId?: string;
  agentId: string;
  senderName: string;
  senderRole: string;
  content: string;
  durationMs?: number;
  approxTokens?: number;
  personality?: string;
  thinkingStyle?: string;
  usedProvider?: string;
  usedModel?: string;
}

export async function runCoworkTurn(params: {
  topic: string;
  mode: CoworkMode;
  prompt: string;
  agents: CoworkAgentPayload[];
  previousMessages: Array<{ senderName: string; senderRole: string; content: string }>;
}): Promise<{
  turns: CoworkTurnResult[];
  summary: string;
  stats?: GroupChatStats;
  usedProvider?: string;
  usedModel?: string;
}> {
  return postJson('/api/ai/cowork-turn', params);
}

export interface CoworkStreamEvent {
  type: 'step_start' | 'agent_turn' | 'synth_start' | 'done' | 'error';
  agentId?: string;
  senderName?: string;
  senderRole?: string;
  step?: number;
  totalSteps?: number;
  progressPct?: number;
  action?: string;
  expression?: string;
  personality?: string;
  thinkingStyle?: string;
  activity?: string;
  turn?: CoworkTurnResult;
  summary?: string;
  stats?: GroupChatStats;
  usedProvider?: string;
  usedModel?: string;
  error?: string;
}

export async function streamCoworkGroupChat(
  params: {
    topic: string;
    mode: CoworkMode;
    prompt: string;
    locale?: string;
    agents: CoworkAgentPayload[];
    previousMessages: Array<{ senderName: string; senderRole: string; content: string }>;
  },
  onEvent: (evt: CoworkStreamEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  const res = await fetch('/api/ai/cowork-stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
    signal,
  });
  if (!res.ok || !res.body) {
    const errData = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errData.error || `群聊流式协作失败（HTTP ${res.status}）`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || '';
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith('data:')) continue;
      const jsonStr = line.slice(5).trim();
      if (!jsonStr) continue;
      try {
        const evt = JSON.parse(jsonStr) as CoworkStreamEvent;
        onEvent(evt);
        if (evt.type === 'error') {
          throw new Error(evt.error || '群聊协作出错');
        }
      } catch (e) {
        if (e instanceof Error && !e.message.includes('JSON')) {
          throw e;
        }
      }
    }
  }
}

export async function runWorkflowStep(params: {
  workflowName: string;
  stepTitle: string;
  instruction: string;
  agent: Pick<AgentConfig, 'name' | 'role' | 'systemPrompt'>;
  previousOutput: string;
  workspaceContext: WorkspaceContextPayload;
}): Promise<{ output: string }> {
  return postJson('/api/ai/workflow-step', params);
}

export async function pingGatewayConnector(params: {
  endpointUrl: string;
}): Promise<{ ok: boolean; status: number; latencyMs: number; message: string }> {
  return postJson('/api/gateway/ping', params);
}

export async function dispatchGatewayPayload(params: {
  endpointUrl: string;
  event: string;
  source: string;
  data: Record<string, unknown>;
}): Promise<{ ok: boolean; status: number; latencyMs: number; preview: string }> {
  return postJson('/api/gateway/dispatch', params);
}

// --- LAN Multi-Machine Cluster Control Plane API ---

export interface ClusterStateResponse {
  machines: LanMachine[];
  jobs: ClusterJob[];
  autopilotRules: AutopilotRule[];
  networkInfo?: ClusterNetworkInfo;
  pairingToken: string;
  tokenConfiguredViaEnv: boolean;
}

export async function quickDispatchCluster(params: {
  goal: string;
  mode: ClusterJobMode;
  actionType: ClusterActionType;
  targetTags?: string[];
  approvalPolicy: AutopilotPolicy;
}): Promise<{ job: ClusterJob }> {
  return postJson('/api/cluster/quick-dispatch', params);
}

export async function approveClusterJob(jobId: string): Promise<{ job: ClusterJob }> {
  return postJson(`/api/cluster/jobs/${encodeURIComponent(jobId)}/approve`, {});
}

export interface ClusterReleaseResponse {
  masterVersion: string;
  desiredVersion: string;
  previousStableVersion: string;
  machines: ReconciledMachineRelease[];
  summary: ClusterReleaseSummary;
  excludedCount?: number;
  history: ClusterReleaseAuditEntry[];
}

export async function fetchClusterReleases(): Promise<ClusterReleaseResponse> {
  const res = await fetch('/api/cluster/releases');
  const data = (await res.json().catch(() => ({}))) as ClusterReleaseResponse & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `获取集群版本对账失败（HTTP ${res.status}）`);
  }
  return data;
}

export async function deployClusterRelease(params: {
  targetVersion: string;
  note?: string;
}): Promise<ClusterReleaseResponse> {
  return postJson('/api/cluster/releases/deploy', params);
}

export async function rollbackClusterRelease(params: {
  machineId?: string;
  reason?: string;
}): Promise<ClusterReleaseResponse> {
  return postJson('/api/cluster/releases/rollback', params);
}

export async function rejectClusterJob(jobId: string): Promise<{ job: ClusterJob }> {
  return postJson(`/api/cluster/jobs/${encodeURIComponent(jobId)}/reject`, {});
}

export async function createAutopilotRule(params: {
  name: string;
  goal: string;
  mode: ClusterJobMode;
  actionType: ClusterActionType;
  targetTags?: string[];
  scheduleType: AutopilotScheduleType;
  intervalMinutes: number;
  dailyTime: string;
  approvalPolicy: AutopilotPolicy;
  enabled?: boolean;
}): Promise<{ rule: AutopilotRule; rules: AutopilotRule[] }> {
  return postJson('/api/cluster/autopilot', params);
}

export async function updateAutopilotRule(
  ruleId: string,
  updates: Partial<AutopilotRule>
): Promise<{ rule: AutopilotRule; rules: AutopilotRule[] }> {
  const res = await fetch(`/api/cluster/autopilot/${encodeURIComponent(ruleId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(updates),
  });
  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    rule: AutopilotRule;
    rules: AutopilotRule[];
  };
  if (!res.ok) throw new Error(data.error || `更新自治规则失败（HTTP ${res.status}）`);
  return data;
}

export async function deleteAutopilotRule(ruleId: string): Promise<{ ok: boolean; rules: AutopilotRule[] }> {
  const res = await fetch(`/api/cluster/autopilot/${encodeURIComponent(ruleId)}`, {
    method: 'DELETE',
  });
  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    ok: boolean;
    rules: AutopilotRule[];
  };
  if (!res.ok) throw new Error(data.error || `删除自治规则失败（HTTP ${res.status}）`);
  return data;
}

export async function triggerAutopilotRule(ruleId: string): Promise<{ job: ClusterJob; rule: AutopilotRule }> {
  return postJson(`/api/cluster/autopilot/${encodeURIComponent(ruleId)}/trigger`, {});
}

// --- Runtime Visual Settings API (No manual .env editing needed) ---

import type { PublicSettingsView, RuntimeSettingsPatch } from '../utils/settingsLogic';

export interface SettingsResponse {
  settings: PublicSettingsView;
  dataDir: string;
  networkInfo?: ClusterNetworkInfo;
}

export async function fetchSettings(): Promise<SettingsResponse> {
  const res = await fetch('/api/settings');
  const data = (await res.json().catch(() => ({}))) as { error?: string } & SettingsResponse;
  if (!res.ok) throw new Error(data.error || `获取设置失败（HTTP ${res.status}）`);
  return data;
}

export async function saveSettings(patch: RuntimeSettingsPatch): Promise<SettingsResponse> {
  return postJson('/api/settings', patch);
}

export async function fetchClusterState(): Promise<ClusterStateResponse> {
  const res = await fetch('/api/cluster/state');
  const data = (await res.json().catch(() => ({}))) as { error?: string } & ClusterStateResponse;
  if (!res.ok) {
    throw new Error(data.error || `获取集群状态失败（HTTP ${res.status}）`);
  }
  return data;
}

export async function addClusterMachine(params: {
  name: string;
  hostname: string;
  lanIp: string;
  os: MachineOs;
  cpuCores: number;
  ramGb: number;
  gpuName: string;
  vramGb: number;
  mode: ClusterNodeMode;
  isolationMode: IsolationMode;
  slotCount: number;
  tags: string[];
}): Promise<{ machine: LanMachine }> {
  return postJson('/api/cluster/nodes', params);
}

export async function updateClusterMachine(
  machineId: string,
  params: {
    mode?: ClusterNodeMode;
    isolationMode?: IsolationMode;
    slotCount?: number;
    status?: 'online' | 'offline';
    slotPatch?: {
      slotId: string;
      name?: string;
      personaRole?: string;
      boundAgentId?: string;
      capabilities?: string[];
      status?: WorkerSlotStatus;
    };
  }
): Promise<{ machine: LanMachine }> {
  const res = await fetch(`/api/cluster/nodes/${encodeURIComponent(machineId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string; machine: LanMachine };
  if (!res.ok) {
    throw new Error(data.error || `更新节点失败（HTTP ${res.status}）`);
  }
  return data;
}

export async function deleteClusterMachine(machineId: string): Promise<{ ok: boolean }> {
  const res = await fetch(`/api/cluster/nodes/${encodeURIComponent(machineId)}`, {
    method: 'DELETE',
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string; ok: boolean };
  if (!res.ok) {
    throw new Error(data.error || `移除节点失败（HTTP ${res.status}）`);
  }
  return data;
}

export async function createClusterJob(params: {
  title: string;
  mode: ClusterJobMode;
  subtasks: Array<{
    id?: string;
    title: string;
    instruction: string;
    requiredCapabilities: string[];
    targetMachineId?: string;
    targetSlotId?: string;
    dependsOn: string[];
  }>;
}): Promise<{ job: ClusterJob }> {
  return postJson('/api/cluster/jobs', params);
}

export async function runClusterJob(jobId: string): Promise<{ job: ClusterJob }> {
  return postJson(`/api/cluster/jobs/${encodeURIComponent(jobId)}/run`, {});
}

export async function requestAiClusterPlan(params: {
  goal: string;
  mode: ClusterJobMode;
}): Promise<{
  title: string;
  mode: ClusterJobMode;
  subtasks: Array<{
    id: string;
    title: string;
    instruction: string;
    requiredCapabilities: string[];
    targetMachineId: string;
    targetSlotId: string;
    dependsOn: string[];
  }>;
}> {
  return postJson('/api/cluster/ai-plan', params);
}

// --- Per-Agent Isolated Workspace API (Memories / Skills / Files) ---

export async function fetchAgentSpaceSummaries(): Promise<{ summaries: AgentSpaceSummary[] }> {
  const res = await fetch('/api/agent-spaces');
  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    summaries: AgentSpaceSummary[];
  };
  if (!res.ok) {
    throw new Error(data.error || `获取智能体空间摘要失败（HTTP ${res.status}）`);
  }
  return data;
}

export async function fetchAgentSpace(
  agent: Pick<AgentConfig, 'id' | 'name' | 'role' | 'department' | 'skills'>
): Promise<{ space: AgentSpaceSnapshot }> {
  const qs = new URLSearchParams({
    name: agent.name,
    role: agent.role,
    department: agent.department,
    skills: agent.skills.join(','),
  });
  const res = await fetch(`/api/agent-spaces/${encodeURIComponent(agent.id)}?${qs.toString()}`);
  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    space: AgentSpaceSnapshot;
  };
  if (!res.ok) {
    throw new Error(data.error || `读取智能体专属空间失败（HTTP ${res.status}）`);
  }
  return data;
}

export async function createAgentMemory(
  agentId: string,
  draft: { title: string; content: string; category: AgentMemoryCategory; pinned: boolean; tags?: string[] }
): Promise<{ space: AgentSpaceSnapshot; memory: AgentMemoryItem }> {
  return postJson(`/api/agent-spaces/${encodeURIComponent(agentId)}/memories`, draft);
}

export async function updateAgentMemory(
  agentId: string,
  memoryId: string,
  updates: Partial<Pick<AgentMemoryItem, 'title' | 'content' | 'category' | 'pinned' | 'tags'>>
): Promise<{ space: AgentSpaceSnapshot }> {
  const res = await fetch(
    `/api/agent-spaces/${encodeURIComponent(agentId)}/memories/${encodeURIComponent(memoryId)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updates),
    }
  );
  const data = (await res.json().catch(() => ({}))) as { error?: string; space: AgentSpaceSnapshot };
  if (!res.ok) throw new Error(data.error || `更新记忆失败（HTTP ${res.status}）`);
  return data;
}

export async function deleteAgentMemory(
  agentId: string,
  memoryId: string
): Promise<{ space: AgentSpaceSnapshot }> {
  const res = await fetch(
    `/api/agent-spaces/${encodeURIComponent(agentId)}/memories/${encodeURIComponent(memoryId)}`,
    { method: 'DELETE' }
  );
  const data = (await res.json().catch(() => ({}))) as { error?: string; space: AgentSpaceSnapshot };
  if (!res.ok) throw new Error(data.error || `删除记忆失败（HTTP ${res.status}）`);
  return data;
}

export async function createAgentSkill(
  agentId: string,
  draft: { name: string; description: string; trigger: string; instructions: string; enabled?: boolean }
): Promise<{ space: AgentSpaceSnapshot; skill: AgentSkillItem }> {
  return postJson(`/api/agent-spaces/${encodeURIComponent(agentId)}/skills`, draft);
}

export async function updateAgentSkill(
  agentId: string,
  skillId: string,
  updates: Partial<Pick<AgentSkillItem, 'name' | 'description' | 'trigger' | 'instructions' | 'enabled'>>
): Promise<{ space: AgentSpaceSnapshot }> {
  const res = await fetch(
    `/api/agent-spaces/${encodeURIComponent(agentId)}/skills/${encodeURIComponent(skillId)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updates),
    }
  );
  const data = (await res.json().catch(() => ({}))) as { error?: string; space: AgentSpaceSnapshot };
  if (!res.ok) throw new Error(data.error || `更新技能失败（HTTP ${res.status}）`);
  return data;
}

export async function deleteAgentSkill(
  agentId: string,
  skillId: string
): Promise<{ space: AgentSpaceSnapshot }> {
  const res = await fetch(
    `/api/agent-spaces/${encodeURIComponent(agentId)}/skills/${encodeURIComponent(skillId)}`,
    { method: 'DELETE' }
  );
  const data = (await res.json().catch(() => ({}))) as { error?: string; space: AgentSpaceSnapshot };
  if (!res.ok) throw new Error(data.error || `删除技能失败（HTTP ${res.status}）`);
  return data;
}

export async function saveAgentWorkspaceFile(
  agentId: string,
  fileName: string,
  content: string
): Promise<{ space: AgentSpaceSnapshot; file: AgentWorkspaceFile }> {
  const res = await fetch(
    `/api/agent-spaces/${encodeURIComponent(agentId)}/files/${encodeURIComponent(fileName)}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content }),
    }
  );
  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    space: AgentSpaceSnapshot;
    file: AgentWorkspaceFile;
  };
  if (!res.ok) throw new Error(data.error || `保存文件失败（HTTP ${res.status}）`);
  return data;
}

export async function deleteAgentWorkspaceFile(
  agentId: string,
  fileName: string
): Promise<{ space: AgentSpaceSnapshot }> {
  const res = await fetch(
    `/api/agent-spaces/${encodeURIComponent(agentId)}/files/${encodeURIComponent(fileName)}`,
    { method: 'DELETE' }
  );
  const data = (await res.json().catch(() => ({}))) as { error?: string; space: AgentSpaceSnapshot };
  if (!res.ok) throw new Error(data.error || `删除文件失败（HTTP ${res.status}）`);
  return data;
}

// --- Battle Reports Vault API (v1.3.0) ---
export async function fetchBattleReports(): Promise<{
  schemaVersion: number;
  reports: import('../utils/battleReportLogic').BattleReportCard[];
}> {
  const res = await fetch('/api/battle-reports');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `获取战报失败（HTTP ${res.status}）`);
  return data;
}

export async function saveBattleReport(
  card: import('../utils/battleReportLogic').BattleReportCard
): Promise<{
  report: import('../utils/battleReportLogic').BattleReportCard;
  sharePath: string;
  reports: import('../utils/battleReportLogic').BattleReportCard[];
}> {
  return postJson('/api/battle-reports', card);
}

export async function updateBattleReport(
  id: string,
  patch: { pinned?: boolean; topic?: string; summary?: string }
): Promise<{
  report: import('../utils/battleReportLogic').BattleReportCard;
  reports: import('../utils/battleReportLogic').BattleReportCard[];
}> {
  const res = await fetch(`/api/battle-reports/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `更新战报失败（HTTP ${res.status}）`);
  return data;
}

export async function deleteBattleReport(id: string): Promise<{
  ok: boolean;
  reports: import('../utils/battleReportLogic').BattleReportCard[];
}> {
  const res = await fetch(`/api/battle-reports/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `删除战报失败（HTTP ${res.status}）`);
  return data;
}

// --- Explore & Earn Radar + Opportunities API (v1.3.0) ---
export type RevenuePipelineSummary = ReturnType<
  typeof import('../utils/opportunityRadarLogic').summarizeRevenuePipeline
>;

export async function fetchOpportunities(): Promise<{
  items: import('../utils/opportunityRadarLogic').OpportunityItem[];
  summary: RevenuePipelineSummary;
}> {
  const res = await fetch('/api/opportunities');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `获取机会池失败（HTTP ${res.status}）`);
  return data;
}

export async function scanRadar(params: {
  source: import('../utils/opportunityRadarLogic').RadarSourceType;
  query?: string;
  rssUrl?: string;
  limit?: number;
}): Promise<{
  scannedCount: number;
  items: import('../utils/opportunityRadarLogic').OpportunityItem[];
  warnings: string[];
}> {
  return postJson('/api/radar/scan', params);
}

export async function saveOpportunity(
  item: Partial<import('../utils/opportunityRadarLogic').OpportunityItem>
): Promise<{
  item: import('../utils/opportunityRadarLogic').OpportunityItem;
  items: import('../utils/opportunityRadarLogic').OpportunityItem[];
  summary: RevenuePipelineSummary;
}> {
  return postJson('/api/opportunities', item);
}

export async function updateOpportunity(
  id: string,
  patch: Partial<import('../utils/opportunityRadarLogic').OpportunityItem>
): Promise<{
  item: import('../utils/opportunityRadarLogic').OpportunityItem;
  items: import('../utils/opportunityRadarLogic').OpportunityItem[];
  summary: RevenuePipelineSummary;
}> {
  const res = await fetch(`/api/opportunities/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `更新机会失败（HTTP ${res.status}）`);
  return data;
}

export async function deleteOpportunity(id: string): Promise<{
  ok: boolean;
  items: import('../utils/opportunityRadarLogic').OpportunityItem[];
  summary: RevenuePipelineSummary;
}> {
  const res = await fetch(`/api/opportunities/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `删除机会失败（HTTP ${res.status}）`);
  return data;
}

export async function learnFromRadarItem(params: {
  item: { title: string; url: string; summary: string };
  agentId: string;
  agentName: string;
  saveToMemory?: boolean;
}): Promise<{ learnedSummary: string; savedToMemory: boolean }> {
  return postJson('/api/radar/learn', params);
}

export async function pitchOpportunity(params: {
  item: { title: string; url: string; summary: string; estimatedUsd?: number };
  agentName: string;
}): Promise<{ proposalDraft: string; codeDraft: string }> {
  return postJson('/api/radar/pitch', params);
}

// --- Lemon Plaza API (v1.3.0) ---
export interface PlazaStateResponse {
  posts: import('../utils/opportunityRadarLogic').PlazaPost[];
  relationships: import('../utils/opportunityRadarLogic').PlazaRelationship[];
}

export async function fetchPlazaState(): Promise<PlazaStateResponse> {
  const res = await fetch('/api/plaza/posts');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `获取水果广场失败（HTTP ${res.status}）`);
  return data;
}

export async function postPlazaAction(payload: {
  action?: 'create' | 'like' | 'comment';
  postId?: string;
  authorAgentId?: string;
  authorName?: string;
  authorRole?: string;
  fruitSpecies?: string;
  personalityLabel?: string;
  tag?: import('../utils/opportunityRadarLogic').PlazaPost['tag'];
  title?: string;
  content?: string;
  sourceUrl?: string;
}): Promise<PlazaStateResponse> {
  return postJson('/api/plaza/posts', payload);
}

export async function tickPlaza(params: {
  agents: Array<{
    id: string;
    name: string;
    role: string;
    fruitSpecies?: string;
    personality?: string;
    thinkingStyle?: string;
  }>;
  focusTopic?: string;
}): Promise<PlazaStateResponse & { createdPost: import('../utils/opportunityRadarLogic').PlazaPost }> {
  return postJson('/api/plaza/tick', params);
}

export async function promotePlazaPostToSkill(params: {
  postId: string;
  agentId: string;
}): Promise<PlazaStateResponse & { skill: AgentSkillItem }> {
  return postJson('/api/plaza/promote-skill', params);
}

// --- v1.4.0 Practical Upgrades API ---
export interface LocalModelDiscoveryResult {
  ollama: { online: boolean; url: string; models: string[] };
  lmStudio: { online: boolean; url: string; models: string[] };
  recommendedBaseUrl: string;
  installHint: string;
}

export async function discoverLocalModels(): Promise<LocalModelDiscoveryResult> {
  const res = await fetch('/api/hive/discover-local');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `本地模型探测失败（HTTP ${res.status}）`);
  return data;
}

export async function exportMcpRules(
  format: 'cursorrules' | 'claudemd' | 'json'
): Promise<{
  filename: string;
  mimeType: string;
  content: string;
  agentCount: number;
  memoryCount: number;
  skillCount: number;
}> {
  const res = await fetch(`/api/mcp/export?format=${encodeURIComponent(format)}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `导出失败（HTTP ${res.status}）`);
  return data;
}

export async function testMcpEndpoint(): Promise<{ toolCount: number; toolNames: string[] }> {
  const res = await fetch('/api/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    result?: { tools?: Array<{ name: string }> };
    error?: { message?: string };
  };
  if (!res.ok || data.error) {
    throw new Error(data.error?.message || `MCP 探测失败（HTTP ${res.status}）`);
  }
  const tools = data.result?.tools || [];
  return { toolCount: tools.length, toolNames: tools.map((t) => t.name) };
}

export async function distillAgentSkill(
  agentId: string,
  payload: { content: string; sourceHint?: string }
): Promise<{ skill: AgentSkillItem; totalSkills: number }> {
  return postJson(`/api/agent-spaces/${encodeURIComponent(agentId)}/distill-skill`, payload);
}

export interface ActionProposalsResponse {
  workspaceRoot: string;
  proposals: import('../utils/actionSandboxLogic').ActionProposal[];
}

export async function fetchActionProposals(): Promise<ActionProposalsResponse> {
  const res = await fetch('/api/actions');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `获取沙箱草案失败（HTTP ${res.status}）`);
  return data;
}

export async function proposeSandboxAction(payload: {
  kind: 'write_file' | 'run_command';
  title?: string;
  rationale?: string;
  agentId?: string;
  agentName?: string;
  relativePath?: string;
  content?: string;
  command?: string;
}): Promise<ActionProposalsResponse & { proposal: import('../utils/actionSandboxLogic').ActionProposal }> {
  return postJson('/api/actions/propose', payload);
}

export async function planSandboxActions(payload: {
  goal: string;
  agentName?: string;
}): Promise<
  ActionProposalsResponse & {
    created: import('../utils/actionSandboxLogic').ActionProposal[];
    skipped: string[];
  }
> {
  return postJson('/api/actions/plan', payload);
}

export async function approveSandboxAction(
  id: string
): Promise<ActionProposalsResponse & { proposal: import('../utils/actionSandboxLogic').ActionProposal }> {
  return postJson(`/api/actions/${encodeURIComponent(id)}/approve`, {});
}

export async function rejectSandboxAction(
  id: string
): Promise<ActionProposalsResponse & { proposal: import('../utils/actionSandboxLogic').ActionProposal }> {
  return postJson(`/api/actions/${encodeURIComponent(id)}/reject`, {});
}

export async function deleteSandboxAction(id: string): Promise<ActionProposalsResponse> {
  const res = await fetch(`/api/actions/${encodeURIComponent(id)}`, { method: 'DELETE' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `删除草案失败（HTTP ${res.status}）`);
  return data;
}

export async function testPushWebhook(payload: {
  webhookUrl?: string;
  dryRun?: boolean;
}): Promise<{ ok: boolean; channel: string; dryRun: boolean; status?: number; payload: Record<string, unknown> }> {
  return postJson('/api/push/test', payload);
}

export async function sendDailyBriefPush(payload?: {
  webhookUrl?: string;
  dryRun?: boolean;
}): Promise<{ ok: boolean; channel: string; dryRun: boolean; status?: number; payload: Record<string, unknown> }> {
  return postJson('/api/push/daily-brief', payload || {});
}

// --- v2.0.0 Zero-Trust LAN Pairing & mDNS Discovery API ---

export interface DiscoveredLanPeer {
  deviceId: string;
  name: string;
  role: string;
  host: string;
  port: number;
  url: string;
  appVersion: string;
  protocolVersion: number;
  lastSeen: string;
}

export interface DiscoveredPeersResponse {
  serviceType: string;
  mdnsActive: boolean;
  masterDeviceId: string;
  peers: DiscoveredLanPeer[];
}

export interface PairingPinResponse {
  pin: string;
  expiresAt: string;
  ttlSeconds: number;
  masterDeviceId: string;
  commandHint: string;
}

export interface PairedDeviceItem {
  deviceId: string;
  name: string;
  os: string;
  gpuName: string;
  publicKeyHex: string;
  pairedAt: string;
  lastSeen: string;
  revoked: boolean;
  online: boolean;
}

export async function fetchDiscoveredPeers(): Promise<DiscoveredPeersResponse> {
  const res = await fetch('/api/v1/cluster/discovered');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Discovery failed (HTTP ${res.status})`);
  return data;
}

export async function generatePairingPin(): Promise<PairingPinResponse> {
  return postJson('/api/v1/pair/pin', {});
}

export async function fetchPairedDevices(): Promise<{ masterDeviceId: string; devices: PairedDeviceItem[] }> {
  const res = await fetch('/api/v1/pair/devices');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Failed to load devices (HTTP ${res.status})`);
  return data;
}

export async function revokePairedDevice(deviceId: string): Promise<{ ok: boolean; deviceId: string }> {
  const res = await fetch(`/api/v1/pair/devices/${encodeURIComponent(deviceId)}`, { method: 'DELETE' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Failed to revoke device (HTTP ${res.status})`);
  return data;
}

// --- v0.2.1 LAN Local Token Pool & Opt-In Remote Screen / GUI Operator ---

export interface RemotePolicyConfig {
  lanTokenPoolOpen: boolean;
  hostScreenEnabled: boolean;
  hostGuiControlEnabled: boolean;
  guiMode: 'observe' | 'step_approval' | 'auto_loop';
  guiMaxSteps: number;
}

export interface LlmPoolModelItem {
  id: string;
  provider: string;
  sizeMb: number;
  machineId: string;
  machineName: string;
  gpuName: string;
  cpuLoadPct: number;
}

export interface LlmPoolResponse {
  broadcastActive: boolean;
  lanOpen: boolean;
  gatewayUrl: string;
  openaiBaseUrl: string;
  modelCount: number;
  nodeCount: number;
  models: LlmPoolModelItem[];
  nodes: Array<{
    machineId: string;
    name: string;
    gpuName: string;
    cpuLoadPct: number;
    ramLoadPct: number;
    modelCount: number;
  }>;
}

export type GuiActionPayload =
  | { kind: 'click'; x: number; y: number; button?: 'left' | 'right' | 'middle'; double?: boolean }
  | { kind: 'move'; x: number; y: number }
  | { kind: 'type_text'; text: string }
  | { kind: 'key_press'; keys: string[] }
  | { kind: 'scroll'; dx?: number; dy?: number }
  | { kind: 'wait'; ms?: number }
  | { kind: 'done'; summary?: string };

export async function fetchRemotePolicy(): Promise<RemotePolicyConfig> {
  const res = await fetch('/api/v1/remote/policy');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Failed to load remote policy (HTTP ${res.status})`);
  return data;
}

export async function saveRemotePolicy(patch: Partial<RemotePolicyConfig>): Promise<RemotePolicyConfig> {
  return postJson('/api/v1/remote/policy', patch);
}

export async function fetchLlmPool(): Promise<LlmPoolResponse> {
  const res = await fetch('/api/v1/llm/pool');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Failed to load LAN token pool (HTTP ${res.status})`);
  return data;
}

export async function testLanLlmPool(model: string, prompt: string): Promise<string> {
  const res = await fetch('/api/v1/llm/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, messages: [{ role: 'user', content: prompt }] }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message || `Pool test failed (HTTP ${res.status})`);
  return data?.choices?.[0]?.message?.content || JSON.stringify(data);
}

export async function captureRemoteScreenshot(
  machineId: string,
  maxWidth = 960,
  quality = 68
): Promise<{ ok: boolean; mime: string; dataB64: string; width: number; height: number }> {
  return postJson(`/api/v1/remote/${encodeURIComponent(machineId)}/screenshot`, { maxWidth, quality });
}

export async function executeRemoteGuiAction(
  machineId: string,
  action: GuiActionPayload,
  dryRun = false
): Promise<{ ok: boolean; message: string; afterScreenshotB64?: string; width?: number; height?: number }> {
  return postJson(`/api/v1/remote/${encodeURIComponent(machineId)}/gui-action`, { action, dryRun });
}

export async function planRemoteGuiStep(
  machineId: string,
  goal: string,
  screenshotB64?: string,
  history: string[] = []
): Promise<{
  observation: string;
  thought: string;
  riskLevel: 'safe' | 'caution';
  action: GuiActionPayload;
  screenshotB64: string;
  provider: string;
  model: string;
}> {
  return postJson(`/api/v1/remote/${encodeURIComponent(machineId)}/plan-step`, {
    goal,
    screenshotB64,
    history,
  });
}

// --- v0.3.0 Harness-Grade Autonomous Execution & Standing Orders API ---

export type HarnessAutonomyLevel = 'l0_supervised' | 'l1_workspace' | 'l2_observe';

export type HarnessRunStatus =
  | 'queued'
  | 'running'
  | 'waiting_approval'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type HarnessStepKind =
  | 'thought'
  | 'tool_call'
  | 'observation'
  | 'approval_gate'
  | 'verification'
  | 'delegation'
  | 'final'
  | 'error';

export interface HarnessPendingApproval {
  stepIndex: number;
  toolName: string;
  reason: string;
  argsPreview: string;
  diffText?: string;
}

export interface AgentRunRecord {
  id: string;
  agentId: string;
  agentName: string;
  agentRole: string;
  goal: string;
  trigger: string;
  autonomyLevel: HarnessAutonomyLevel;
  status: HarnessRunStatus;
  currentStep: number;
  maxSteps: number;
  toolCallsCount: number;
  verified: boolean;
  criticScore?: number;
  criticNote?: string;
  finalSummary: string;
  artifacts: string[];
  pendingApproval?: HarnessPendingApproval;
  usedProvider?: string;
  usedModel?: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
  finishedAt?: string;
}

export interface AgentRunStep {
  id: string;
  runId: string;
  stepIndex: number;
  kind: HarnessStepKind;
  title: string;
  toolName?: string;
  argsJson?: string;
  output: string;
  diffText?: string;
  ok: boolean;
  durationMs: number;
  createdAt: string;
}

export interface StandingOrder {
  id: string;
  agentId: string;
  agentName: string;
  agentRole: string;
  title: string;
  objective: string;
  triggerKind: 'interval_minutes' | 'daily_time';
  intervalMinutes: number;
  dailyTime: string;
  autonomyLevel: string;
  enabled: boolean;
  preferLocalLlm: boolean;
  lastRunAt?: string;
  lastDecision?: string;
  lastRunId?: string;
  runCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AutonomyStatus {
  enabled: boolean;
  activeRuns: number;
  runsToday: number;
  dailyBudgetCap: number;
  totalOrders: number;
  enabledOrders: number;
}

export type HarnessStreamEvent =
  | { type: 'snapshot'; run: AgentRunRecord; steps: AgentRunStep[] }
  | { type: 'step'; step: AgentRunStep; run?: AgentRunRecord }
  | { type: 'status'; run: AgentRunRecord }
  | { type: 'done'; run?: AgentRunRecord; steps?: AgentRunStep[] };

export interface StartHarnessRunParams {
  agentId: string;
  agentName: string;
  agentRole: string;
  goal: string;
  autonomyLevel: HarnessAutonomyLevel;
  maxSteps?: number;
  systemPrompt?: string;
  trigger?: string;
}

export async function startHarnessRun(
  params: StartHarnessRunParams
): Promise<{ run: AgentRunRecord }> {
  return postJson('/api/v1/harness/runs', params);
}

export async function fetchHarnessRuns(params?: {
  limit?: number;
  agentId?: string;
}): Promise<{ runs: AgentRunRecord[] }> {
  const qs = new URLSearchParams();
  if (params?.limit) qs.set('limit', String(params.limit));
  if (params?.agentId) qs.set('agentId', params.agentId);
  const query = qs.toString();
  const res = await fetch(`/api/v1/harness/runs${query ? `?${query}` : ''}`);
  const data = (await res.json().catch(() => ({}))) as { runs?: AgentRunRecord[]; error?: string };
  if (!res.ok) throw new Error(data.error || `Failed to load harness runs (HTTP ${res.status})`);
  return { runs: data.runs || [] };
}

export async function fetchHarnessRunDetail(
  runId: string
): Promise<{ run: AgentRunRecord; steps: AgentRunStep[] }> {
  const res = await fetch(`/api/v1/harness/runs/${encodeURIComponent(runId)}`);
  const data = (await res.json().catch(() => ({}))) as {
    run?: AgentRunRecord;
    steps?: AgentRunStep[];
    error?: string;
  };
  if (!res.ok || !data.run) {
    throw new Error(data.error || `Failed to load harness run detail (HTTP ${res.status})`);
  }
  return { run: data.run, steps: data.steps || [] };
}

export async function streamHarnessRun(
  runId: string,
  onEvent: (evt: HarnessStreamEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  const res = await fetch(`/api/v1/harness/runs/${encodeURIComponent(runId)}/stream`, {
    headers: { Accept: 'text/event-stream' },
    signal,
  });
  if (!res.ok || !res.body) {
    const errData = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errData.error || `Failed to stream harness run (HTTP ${res.status})`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let currentEvent = 'message';
  let dataLines: string[] = [];

  const flushEvent = () => {
    if (dataLines.length === 0) {
      currentEvent = 'message';
      return;
    }
    const raw = dataLines.join('\n').trim();
    const evtName = currentEvent;
    currentEvent = 'message';
    dataLines = [];
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (evtName === 'snapshot') {
        if (parsed.run) {
          onEvent({
            type: 'snapshot',
            run: parsed.run as AgentRunRecord,
            steps: Array.isArray(parsed.steps) ? (parsed.steps as AgentRunStep[]) : [],
          });
        }
      } else if (evtName === 'step') {
        const step = (parsed.step ?? (parsed.id && parsed.kind ? parsed : undefined)) as
          | AgentRunStep
          | undefined;
        if (step) {
          onEvent({
            type: 'step',
            step,
            run: parsed.run as AgentRunRecord | undefined,
          });
        }
      } else if (evtName === 'status') {
        const run = (parsed.run ?? (parsed.id && parsed.status ? parsed : undefined)) as
          | AgentRunRecord
          | undefined;
        if (run) {
          onEvent({ type: 'status', run });
        }
      } else if (evtName === 'done') {
        onEvent({
          type: 'done',
          run: parsed.run as AgentRunRecord | undefined,
          steps: Array.isArray(parsed.steps) ? (parsed.steps as AgentRunStep[]) : undefined,
        });
      } else if (parsed.type === 'snapshot' && parsed.run) {
        onEvent({
          type: 'snapshot',
          run: parsed.run as AgentRunRecord,
          steps: Array.isArray(parsed.steps) ? (parsed.steps as AgentRunStep[]) : [],
        });
      } else if (parsed.type === 'step' && parsed.step) {
        onEvent({
          type: 'step',
          step: parsed.step as AgentRunStep,
          run: parsed.run as AgentRunRecord | undefined,
        });
      } else if (parsed.type === 'status' && parsed.run) {
        onEvent({ type: 'status', run: parsed.run as AgentRunRecord });
      } else if (parsed.type === 'done') {
        onEvent({
          type: 'done',
          run: parsed.run as AgentRunRecord | undefined,
          steps: Array.isArray(parsed.steps) ? (parsed.steps as AgentRunStep[]) : undefined,
        });
      }
    } catch {
      // Ignore malformed SSE JSON chunks
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || '';
    for (const line of lines) {
      if (line === '') {
        flushEvent();
      } else if (line.startsWith('event:')) {
        currentEvent = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
  }
  if (buffer.startsWith('data:')) {
    dataLines.push(buffer.slice(5).trimStart());
  }
  flushEvent();
}

export async function approveHarnessRun(runId: string): Promise<{ run: AgentRunRecord }> {
  return postJson(`/api/v1/harness/runs/${encodeURIComponent(runId)}/approve`, {});
}

export async function rejectHarnessRun(
  runId: string,
  reason?: string
): Promise<{ run: AgentRunRecord }> {
  return postJson(`/api/v1/harness/runs/${encodeURIComponent(runId)}/reject`, {
    reason: reason?.trim() || undefined,
  });
}

export async function cancelHarnessRun(runId: string): Promise<{ run: AgentRunRecord }> {
  return postJson(`/api/v1/harness/runs/${encodeURIComponent(runId)}/cancel`, {});
}

export async function fetchAutonomyStatus(): Promise<AutonomyStatus> {
  const res = await fetch('/api/v1/autonomy/status');
  const data = (await res.json().catch(() => ({}))) as AutonomyStatus & { error?: string };
  if (!res.ok) throw new Error(data.error || `Failed to load autonomy status (HTTP ${res.status})`);
  return data;
}

export async function fetchStandingOrders(): Promise<{ orders: StandingOrder[] }> {
  const res = await fetch('/api/v1/autonomy/orders');
  const data = (await res.json().catch(() => ({}))) as {
    orders?: StandingOrder[];
    error?: string;
  };
  if (!res.ok) throw new Error(data.error || `Failed to load standing orders (HTTP ${res.status})`);
  return { orders: data.orders || [] };
}

export interface CreateStandingOrderParams {
  agentId: string;
  agentName: string;
  agentRole: string;
  title: string;
  objective: string;
  triggerKind: 'interval_minutes' | 'daily_time';
  intervalMinutes?: number;
  dailyTime?: string;
  autonomyLevel?: HarnessAutonomyLevel;
  enabled?: boolean;
  preferLocalLlm?: boolean;
}

export async function createStandingOrder(
  params: CreateStandingOrderParams
): Promise<{ order: StandingOrder; orders: StandingOrder[] }> {
  return postJson('/api/v1/autonomy/orders', params);
}

export async function updateStandingOrder(
  id: string,
  patch: Partial<
    Pick<
      StandingOrder,
      | 'title'
      | 'objective'
      | 'triggerKind'
      | 'intervalMinutes'
      | 'dailyTime'
      | 'autonomyLevel'
      | 'enabled'
      | 'preferLocalLlm'
    >
  >
): Promise<{ order: StandingOrder; orders: StandingOrder[] }> {
  const res = await fetch(`/api/v1/autonomy/orders/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  const data = (await res.json().catch(() => ({}))) as {
    order?: StandingOrder;
    orders?: StandingOrder[];
    error?: string;
  };
  if (!res.ok || !data.order) {
    throw new Error(data.error || `Failed to update standing order (HTTP ${res.status})`);
  }
  return { order: data.order, orders: data.orders || [] };
}

export async function deleteStandingOrder(
  id: string
): Promise<{ ok: boolean; orders: StandingOrder[] }> {
  const res = await fetch(`/api/v1/autonomy/orders/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    orders?: StandingOrder[];
    error?: string;
  };
  if (!res.ok) throw new Error(data.error || `Failed to delete standing order (HTTP ${res.status})`);
  return { ok: Boolean(data.ok ?? true), orders: data.orders || [] };
}

export interface TriggerStandingOrderResult {
  triggered: boolean;
  decision: string;
  reason: string;
  run?: AgentRunRecord;
  order: StandingOrder;
}

export async function triggerStandingOrder(id: string): Promise<TriggerStandingOrderResult> {
  return postJson(`/api/v1/autonomy/orders/${encodeURIComponent(id)}/trigger`, {});
}


