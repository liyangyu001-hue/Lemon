import type {
  AgentConfig,
  CompanyTask,
  Note,
  ScheduleEvent,
  TaskStatus,
  WorkflowStep,
} from '../types';

export const BLUEPRINT_LIMITS = {
  idPattern: /^[a-zA-Z0-9_-]{1,128}$/,
  datePattern: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/,
  timePattern: /^[0-9]{2}:[0-9]{2}$/,
  noteTitleMax: 160,
  noteContentMax: 20000,
  noteFolderMax: 60,
  maxTags: 10,
  eventTitleMax: 160,
  eventNotesMax: 2000,
  agentNameMax: 60,
  agentRoleMax: 80,
  agentPromptMax: 4000,
  maxSkills: 10,
  taskTitleMax: 160,
  taskDescriptionMax: 4000,
  workflowNameMax: 120,
  maxWorkflowSteps: 10,
  maxCoworkParticipants: 8,
  maxCoworkMessages: 30,
} as const;

export function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned.length > 0 ? cleaned : `id_${Date.now()}`;
}

export function generateDocId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return sanitizeId(`${prefix}_${Date.now()}_${rand}`);
}

export function parseTimeToMinutes(hhmm: string): number {
  if (!BLUEPRINT_LIMITS.timePattern.test(hhmm)) return -1;
  const [h, m] = hhmm.split(':').map(Number);
  if (h < 0 || h > 23 || m < 0 || m > 59) return -1;
  return h * 60 + m;
}

export interface ScheduleConflict {
  firstEventId: string;
  secondEventId: string;
  firstTitle: string;
  secondTitle: string;
  overlapMinutes: number;
}

export function detectScheduleConflicts(events: ScheduleEvent[], date: string): ScheduleConflict[] {
  const dayEvents = events
    .filter((e) => e.date === date && !e.completed)
    .map((e) => ({
      event: e,
      start: parseTimeToMinutes(e.startTime),
      end: parseTimeToMinutes(e.endTime),
    }))
    .filter((item) => item.start >= 0 && item.end > item.start)
    .sort((a, b) => a.start - b.start);

  const conflicts: ScheduleConflict[] = [];
  for (let i = 0; i < dayEvents.length; i += 1) {
    for (let j = i + 1; j < dayEvents.length; j += 1) {
      if (dayEvents[j].start < dayEvents[i].end) {
        const overlapMinutes = Math.min(dayEvents[i].end, dayEvents[j].end) - dayEvents[j].start;
        conflicts.push({
          firstEventId: dayEvents[i].event.id,
          secondEventId: dayEvents[j].event.id,
          firstTitle: dayEvents[i].event.title,
          secondTitle: dayEvents[j].event.title,
          overlapMinutes,
        });
      }
    }
  }
  return conflicts;
}

export function sortEventsChronologically(events: ScheduleEvent[]): ScheduleEvent[] {
  return [...events].sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    return a.startTime.localeCompare(b.startTime);
  });
}

export function filterNotes(
  notes: Note[],
  options: { query?: string; folder?: string }
): Note[] {
  const q = (options.query || '').trim().toLowerCase();
  const folder = options.folder || '全部';

  return [...notes]
    .filter((note) => {
      if (folder !== '全部' && note.folder !== folder) return false;
      if (!q) return true;
      return (
        note.title.toLowerCase().includes(q) ||
        note.content.toLowerCase().includes(q) ||
        note.folder.toLowerCase().includes(q) ||
        note.tags.some((t) => t.toLowerCase().includes(q))
      );
    })
    .sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return b.updatedAt.localeCompare(a.updatedAt);
    });
}

export interface OrgTreeNode {
  agent: AgentConfig;
  reports: OrgTreeNode[];
}

export function buildOrgTree(agents: AgentConfig[]): OrgTreeNode[] {
  const map = new Map<string, OrgTreeNode>();
  for (const agent of agents) {
    map.set(agent.id, { agent, reports: [] });
  }
  const roots: OrgTreeNode[] = [];
  for (const agent of agents) {
    const node = map.get(agent.id)!;
    if (agent.managerId && agent.managerId !== agent.id && map.has(agent.managerId)) {
      map.get(agent.managerId)!.reports.push(node);
    } else {
      roots.push(node);
    }
  }
  return roots;
}

export function scoreAgentForTask(agent: AgentConfig, title: string, description: string): number {
  const haystack = `${title} ${description}`.toLowerCase();
  let score = agent.status === 'active' ? 2 : agent.status === 'idle' ? 1 : -5;
  const keywords = [
    ...agent.skills,
    agent.role,
    agent.department,
    agent.name,
  ].map((s) => s.toLowerCase());

  for (const kw of keywords) {
    if (kw.length >= 2 && haystack.includes(kw)) {
      score += 5;
    }
  }
  return score;
}

export function recommendBestAgent(
  agents: AgentConfig[],
  title: string,
  description: string
): AgentConfig | null {
  if (agents.length === 0) return null;
  const ranked = [...agents].sort(
    (a, b) => scoreAgentForTask(b, title, description) - scoreAgentForTask(a, title, description)
  );
  return ranked[0];
}

export function canTransitionTaskStatus(current: TaskStatus, next: TaskStatus): boolean {
  if (current === 'archived') return false;
  if (current === next) return true;
  return true;
}

export function validateNoteDraft(input: {
  title: string;
  content: string;
  folder: string;
  tags: string[];
}): string | null {
  if (!input.title.trim()) return '请输入笔记标题。';
  if (input.title.trim().length > BLUEPRINT_LIMITS.noteTitleMax) return '笔记标题不能超过 160 字。';
  if (input.content.length > BLUEPRINT_LIMITS.noteContentMax) return '笔记正文超出 20,000 字上限。';
  if (!input.folder.trim() || input.folder.trim().length > BLUEPRINT_LIMITS.noteFolderMax) {
    return '请选择有效的笔记分组。';
  }
  if (input.tags.length > BLUEPRINT_LIMITS.maxTags) return '标签数量最多 10 个。';
  return null;
}

export function validateEventDraft(input: {
  title: string;
  date: string;
  startTime: string;
  endTime: string;
}): string | null {
  if (!input.title.trim()) return '请输入日程主题。';
  if (input.title.trim().length > BLUEPRINT_LIMITS.eventTitleMax) return '日程主题不能超过 160 字。';
  if (!BLUEPRINT_LIMITS.datePattern.test(input.date)) return '请选择有效的日期（YYYY-MM-DD）。';
  const start = parseTimeToMinutes(input.startTime);
  const end = parseTimeToMinutes(input.endTime);
  if (start < 0 || end < 0) return '请输入有效的起止时间（HH:MM）。';
  if (end <= start) return '结束时间必须晚于开始时间。';
  return null;
}

export function validateAgentDraft(input: {
  name: string;
  role: string;
  department: string;
  systemPrompt: string;
  monthlyBudget: number;
}): string | null {
  if (!input.name.trim()) return '请输入智能体名称。';
  if (input.name.trim().length > BLUEPRINT_LIMITS.agentNameMax) return '智能体名称不能超过 60 字。';
  if (!input.role.trim()) return '请输入岗位角色。';
  if (!input.department.trim()) return '请输入所属部门。';
  if (!input.systemPrompt.trim()) return '请填写岗位提示词与职责说明。';
  if (Number.isNaN(input.monthlyBudget) || input.monthlyBudget < 0 || input.monthlyBudget > 100000) {
    return '月度预算需在 0 至 100,000 之间。';
  }
  return null;
}

export function validateTaskDraft(input: {
  title: string;
  description: string;
}): string | null {
  if (!input.title.trim()) return '请输入任务标题。';
  if (input.title.trim().length > BLUEPRINT_LIMITS.taskTitleMax) return '任务标题不能超过 160 字。';
  if (input.description.length > BLUEPRINT_LIMITS.taskDescriptionMax) return '任务描述过长。';
  return null;
}

export function validateWorkflowDraft(input: {
  name: string;
  steps: WorkflowStep[];
}): string | null {
  if (!input.name.trim()) return '请输入工作流名称。';
  if (input.name.trim().length > BLUEPRINT_LIMITS.workflowNameMax) return '工作流名称不能超过 120 字。';
  if (input.steps.length === 0) return '请至少配置 1 个智能体执行节点。';
  if (input.steps.length > BLUEPRINT_LIMITS.maxWorkflowSteps) return '单个工作流最多支持 10 个节点。';
  for (const step of input.steps) {
    if (!step.title.trim() || !step.agentId.trim()) {
      return '每个工作流节点都需要填写名称并指定执行智能体。';
    }
  }
  return null;
}

export function summarizeCompanyMetrics(agents: AgentConfig[], tasks: CompanyTask[]) {
  const activeAgents = agents.filter((a) => a.status === 'active').length;
  const totalBudget = agents.reduce((sum, a) => sum + (Number.isFinite(a.monthlyBudget) ? a.monthlyBudget : 0), 0);
  const completedTasks = tasks.filter((t) => t.status === 'completed' || t.status === 'archived').length;
  const activeTasks = tasks.filter((t) => t.status === 'in_progress' || t.status === 'review').length;
  return {
    totalAgents: agents.length,
    activeAgents,
    totalBudget,
    totalTasks: tasks.length,
    activeTasks,
    completedTasks,
  };
}
