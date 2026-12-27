export type WorkspaceTab = 'chat' | 'notes' | 'schedule' | 'company' | 'collab' | 'explore' | 'cluster';

export type FruitSpecies =
  | 'lemon'
  | 'peach'
  | 'blueberry'
  | 'avocado'
  | 'strawberry'
  | 'orange'
  | 'watermelon'
  | 'mango';

export type PriorityLevel = 'low' | 'medium' | 'high';
export type AgentStatus = 'active' | 'idle' | 'paused';
export type TaskStatus = 'backlog' | 'in_progress' | 'review' | 'completed' | 'archived';
export type TriggerType = 'manual' | 'schedule' | 'note_created';
export type CoworkMode = 'relay' | 'debate' | 'pair';
export type ConnectorProtocol = 'webhook' | 'mcp' | 'rest_bridge' | 'self_hosted';
export type ClusterNodeMode = 'unified' | 'split' | 'specialized';
export type IsolationMode = 'process_sandbox' | 'container_cgroup' | 'vm_isolated';
export type MachineOs = 'windows' | 'macos' | 'linux';
export type WorkerSlotStatus = 'idle' | 'busy' | 'paused' | 'error';
export type ClusterJobMode = 'isolated_parallel' | 'cooperative_dag';
export type SubTaskStatus = 'queued' | 'running' | 'completed' | 'failed';
export type ClusterActionType = 'ai_task' | 'sys_health' | 'local_ollama' | 'allowlisted_script';
export type AutopilotScheduleType = 'interval_minutes' | 'daily_time';
export type AutopilotPolicy = 'auto_execute' | 'require_approval';

export interface WorkerSlot {
  id: string;
  name: string;
  personaRole: string;
  boundAgentId: string;
  capabilities: string[];
  cpuQuota: number;
  ramQuotaGb: number;
  vramQuotaGb: number;
  isolationDir: string;
  status: WorkerSlotStatus;
  currentTaskId: string;
  completedCount: number;
}

export interface LanMachine {
  id: string;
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
  status: 'online' | 'busy' | 'offline';
  connectionType: 'real_lan' | 'simulated';
  cpuLoadPct: number;
  ramLoadPct: number;
  tags: string[];
  slots: WorkerSlot[];
  lastHeartbeat: string;
  appVersion?: string;
}

export interface ClusterSubTask {
  id: string;
  title: string;
  instruction: string;
  requiredCapabilities: string[];
  targetMachineId: string;
  targetSlotId: string;
  dependsOn: string[];
  status: SubTaskStatus;
  output: string;
  durationMs: number;
  actionType?: ClusterActionType;
}

export interface ClusterJob {
  id: string;
  title: string;
  mode: ClusterJobMode;
  status: 'queued' | 'pending_approval' | 'running' | 'completed' | 'failed' | 'rejected';
  subtasks: ClusterSubTask[];
  finalSummary: string;
  approvalRequired?: boolean;
  approvedAt?: string;
  approvedBy?: string;
  sourceRuleId?: string;
  triggerSource?: 'manual' | 'mobile_quick' | 'autopilot';
  createdAt: string;
  updatedAt: string;
}

export interface AutopilotRule {
  id: string;
  name: string;
  goal: string;
  mode: ClusterJobMode;
  actionType: ClusterActionType;
  targetTags: string[];
  scheduleType: AutopilotScheduleType;
  intervalMinutes: number;
  dailyTime: string;
  approvalPolicy: AutopilotPolicy;
  enabled: boolean;
  lastRunAt: string;
  runCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ClusterNetworkInfo {
  port: number;
  lanUrls: string[];
  primaryUrl: string;
  hostname: string;
}

export interface ServerConnector {
  id: string;
  name: string;
  protocol: ConnectorProtocol;
  endpointUrl: string;
  description: string;
  boundAgentId: string;
  enabled: boolean;
  lastStatus: string;
  lastLatencyMs: number | null;
  updatedAt: string;
}

export interface UserWorkspace {
  ownerId: string;
  displayName: string;
  companyName: string;
  companyMission: string;
  createdAt: string;
  updatedAt: string;
}

export interface Note {
  id: string;
  ownerId: string;
  title: string;
  content: string;
  folder: string;
  tags: string[];
  pinned: boolean;
  sourceAgent: string;
  createdAt: string;
  updatedAt: string;
}

export interface ScheduleEvent {
  id: string;
  ownerId: string;
  title: string;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  priority: PriorityLevel;
  category: string;
  completed: boolean;
  notes: string;
  assignedAgentId: string;
  createdAt: string;
  updatedAt: string;
}

export type StudioSceneTemplate = 'warm' | 'cyber' | 'garden' | 'gallery' | 'pixel';
export type AgentModelArchetype =
  | 'fruit_mascot'
  | 'cyber_bot'
  | 'pixel_voxel'
  | 'studio_cat'
  | 'astronaut';
export type AgentActionState =
  | 'idle'
  | 'walking'
  | 'typing'
  | 'thinking'
  | 'talking'
  | 'celebrating'
  | 'slacking';
export type AgentExpression =
  | 'calm'
  | 'focused'
  | 'thinking'
  | 'happy'
  | 'excited'
  | 'slacking';
export type AgentThinkingStyle =
  | 'first_principles'
  | 'user_empathy'
  | 'systems_arch'
  | 'creative_spark'
  | 'ops_rigor';
export type AgentPersonality =
  | 'meticulous'
  | 'optimistic'
  | 'money_hungry'
  | 'workaholic'
  | 'lazy_slacker'
  | 'clever_slacker';

export interface AgentConfig {
  id: string;
  ownerId: string;
  name: string;
  role: string;
  department: string;
  managerId: string; // '' for top-level executive
  avatar: string;
  systemPrompt: string;
  skills: string[];
  heartbeatSchedule: string;
  monthlyBudget: number;
  status: AgentStatus;
  modelArchetype?: AgentModelArchetype;
  fruitSpecies?: FruitSpecies;
  accentColor?: string;
  thinkingStyle?: AgentThinkingStyle;
  personality?: AgentPersonality;
  personalityNote?: string;
  providerId?: string;
  modelId?: string;
  temperature?: number;
  createdAt: string;
  updatedAt: string;
}

export interface CompanyTask {
  id: string;
  ownerId: string;
  title: string;
  description: string;
  assigneeAgentId: string;
  priority: PriorityLevel;
  status: TaskStatus;
  deliverable: string;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowStep {
  id: string;
  title: string;
  agentId: string;
  instruction: string;
  outputAction: 'pass_next' | 'save_note' | 'create_task';
}

export interface Workflow {
  id: string;
  ownerId: string;
  name: string;
  description: string;
  triggerType: TriggerType;
  triggerSchedule: string;
  enabled: boolean;
  steps: WorkflowStep[];
  lastRunSummary: string;
  createdAt: string;
  updatedAt: string;
}

export interface CoworkMessage {
  id: string;
  turnId?: string;
  senderType: 'user' | 'agent' | 'synthesis';
  agentId: string;
  senderName: string;
  senderRole: string;
  content: string;
  durationMs?: number;
  approxTokens?: number;
  thinkingStyle?: string;
  personality?: string;
  usedProvider?: string;
  usedModel?: string;
  timestamp: string;
}

export interface CoworkSession {
  id: string;
  ownerId: string;
  topic: string;
  mode: CoworkMode;
  participantAgentIds: string[];
  status: 'active' | 'archived';
  summary: string;
  messages: CoworkMessage[];
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
}

export type AgentMemoryCategory = 'preference' | 'fact' | 'decision' | 'lesson';

export interface AgentMemoryItem {
  id: string;
  title: string;
  content: string;
  category: AgentMemoryCategory;
  pinned: boolean;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface AgentSkillItem {
  id: string;
  name: string;
  description: string;
  trigger: string;
  instructions: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AgentWorkspaceFile {
  name: string;
  content: string;
  sizeBytes: number;
  updatedAt: string;
}

export interface AgentSpaceSnapshot {
  agentId: string;
  workspacePath: string;
  memories: AgentMemoryItem[];
  skills: AgentSkillItem[];
  files: AgentWorkspaceFile[];
  updatedAt: string;
}

export interface AgentSpaceSummary {
  agentId: string;
  workspacePath: string;
  memoryCount: number;
  pinnedMemoryCount: number;
  skillCount: number;
  enabledSkillCount: number;
  fileCount: number;
  updatedAt: string;
}
