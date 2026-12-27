import type {
  AgentConfig,
  ChatMessage,
  CompanyTask,
  CoworkSession,
  Note,
  ScheduleEvent,
  ServerConnector,
  UserWorkspace,
  Workflow,
} from '../types';

export const AGENT_AVATARS = {
  chief: '/src/assets/images/lemon_brand_avatar_1798362339681.jpg',
  cpo: '/src/assets/images/peach_agent_avatar_1798362729831.jpg',
  cto: '/src/assets/images/blueberry_agent_avatar_1798362729092.jpg',
  ops: '/src/assets/images/avocado_agent_avatar_1798362750367.jpg',
} as const;

export function getTodayIso(): string {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function getOffsetDateIso(daysOffset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysOffset);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function createSeedWorkspace(ownerId = 'local_owner'): {
  profile: UserWorkspace;
  notes: Note[];
  events: ScheduleEvent[];
  agents: AgentConfig[];
  tasks: CompanyTask[];
  workflows: Workflow[];
  coworkSessions: CoworkSession[];
  chatMessages: ChatMessage[];
  connectors: ServerConnector[];
} {
  const now = new Date().toISOString();
  const today = getTodayIso();
  const tomorrow = getOffsetDateIso(1);

  const profile: UserWorkspace = {
    ownerId,
    displayName: '创始人',
    companyName: 'Lemon 智能工作室',
    companyMission: '以一人公司与多智能体协同的方式，高效完成知识沉淀、产品研发、服务编排与日常决策。',
    createdAt: now,
    updatedAt: now,
  };

  const agents: AgentConfig[] = [
    {
      id: 'agent_chief',
      ownerId,
      name: 'Lemon',
      role: '个人参谋长 / CEO',
      department: '总经办',
      managerId: '',
      avatar: AGENT_AVATARS.chief,
      systemPrompt:
        '统筹个人笔记、日程优先级与虚拟公司各部门协作，负责晨间简报、目标拆解与最终交付把关。',
      skills: ['日程规划', '知识梳理', '任务调度', '决策简报'],
      heartbeatSchedule: '每日 08:00 晨间巡检',
      monthlyBudget: 800,
      status: 'active',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'agent_cpo',
      ownerId,
      name: 'Peach',
      role: '产品与流程总监 / CPO',
      department: '产品设计部',
      managerId: 'agent_chief',
      avatar: AGENT_AVATARS.cpo,
      systemPrompt:
        '参考 MetaGPT SOP 规范，将模糊想法转化为清晰的需求文档（PRD）、用户旅程与验收清单。',
      skills: ['需求拆解', 'PRD编写', '用户研究', '体验评审'],
      heartbeatSchedule: '每 4 小时同步需求池',
      monthlyBudget: 950,
      status: 'active',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'agent_cto',
      ownerId,
      name: 'Blueberry',
      role: '系统架构师 / CTO',
      department: '研发工程部',
      managerId: 'agent_chief',
      avatar: AGENT_AVATARS.cto,
      systemPrompt:
        '负责全栈技术选型、局域网多机算力调度、服务网关对接与自动化脚本落地，输出清晰的技术方案。',
      skills: ['系统架构', '多机编排', '服务网关', '自动化编排'],
      heartbeatSchedule: '每 2 小时巡检研发与集群任务',
      monthlyBudget: 1200,
      status: 'active',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'agent_ops',
      ownerId,
      name: 'Avocado',
      role: '策略研究员 / 运营专家',
      department: '增长与研究部',
      managerId: 'agent_chief',
      avatar: AGENT_AVATARS.ops,
      systemPrompt:
        '专注行业资料检索、竞品对比分析、内容选题规划与周报复盘，提供数据化的行动建议。',
      skills: ['竞品调研', '内容策划', '运营复盘', '增长实验'],
      heartbeatSchedule: '每日 18:00 汇总日报',
      monthlyBudget: 700,
      status: 'idle',
      createdAt: now,
      updatedAt: now,
    },
  ];

  const notes: Note[] = [
    {
      id: 'note_arch_summary',
      ownerId,
      title: 'Lemon 架构笔记（开源框架与服务网关融合）',
      content: `# 核心架构融合思路

综合 **Paperclip**、**MetaGPT**、**ChatDev**、**CrewAI** 与轻量服务中继模式，将个人效率工具、AI 公司控制面与外部服务器对接层统一在一个工作台：

## 1. 组织治理层（参考 Paperclip）
- 建立清晰的汇报树：创始人 → Lemon 总管 → 产品 / 研发 / 运营智能体
- 为每个智能体配置独立的职责提示词、心跳巡检周期与月度预算上限

## 2. 结伴与流水线协作（参考 MetaGPT / ChatDev / CrewAI）
- **SOP 接力模式**：产品拆解需求 → 架构师输出方案 → 运营补充落地计划
- **多视角审辩模式**：多位智能体从不同专业维度指出风险并收敛共识

## 3. 中间服务网关层（Server Bridge / Gateway）
- 统一管理自建服务器、Webhook 推送与 MCP 工具节点，让个人助手与智能体可以直接触发外部系统并验证连通性。`,
      folder: '架构设计',
      tags: ['多智能体', '服务网关', 'SOP'],
      pinned: true,
      sourceAgent: 'Lemon',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'note_product_roadmap',
      ownerId,
      title: 'Q1 个人助手与移动端同步里程碑',
      content: `## 本阶段重点目标
1. 完成电脑端三栏工作台与手机端底部拇指导航的无缝适配
2. 接入云端账户同步，保证手机随时记灵感、电脑深度做编排
3. 打通「晨间简报」自动化工作流与外部 Webhook 服务中继

## 待确认事项
- 确定高优任务的自动派单阈值
- 为结伴工作台补充一键归档至笔记的快捷入口`,
      folder: '产品规划',
      tags: ['跨端', '移动端', '路线图'],
      pinned: false,
      sourceAgent: 'Peach',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'note_meeting_brief',
      ownerId,
      title: '本周深度工作复盘与精力分配观察',
      content: `## 复盘要点
- 上午 09:00 - 11:30 精力最集中，适合保留为无会议深度思考块
- 零散的资料调研和初稿撰写可以全面交由 Avocado 与 Peach 异步完成
- 每天 17:30 预留 20 分钟审阅 AI 团队交付物，避免信息堆积`,
      folder: '个人复盘',
      tags: ['复盘', '时间管理'],
      pinned: false,
      sourceAgent: '用户',
      createdAt: now,
      updatedAt: now,
    },
  ];

  const events: ScheduleEvent[] = [
    {
      id: 'evt_morning_sync',
      ownerId,
      title: '晨间目标校准与 AI 团队派单',
      date: today,
      startTime: '09:00',
      endTime: '09:30',
      priority: 'high',
      category: '规划',
      completed: true,
      notes: '由 Lemon 汇总昨日待办与今日高优事项。',
      assignedAgentId: 'agent_chief',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'evt_deep_work',
      ownerId,
      title: '核心产品交互与移动端适配评审',
      date: today,
      startTime: '10:00',
      endTime: '11:30',
      priority: 'high',
      category: '产品',
      completed: false,
      notes: '重点检查手机端单手触控区域与核心转化路径。',
      assignedAgentId: 'agent_cpo',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'evt_arch_review',
      ownerId,
      title: '服务网关对接与自动化工作流审阅',
      date: today,
      startTime: '14:30',
      endTime: '15:30',
      priority: 'medium',
      category: '研发',
      completed: false,
      notes: '与 Blueberry 确认局域网多机集群与 Webhook 回调格式。',
      assignedAgentId: 'agent_cto',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'evt_tomorrow_research',
      ownerId,
      title: '竞品周报审阅与内容发布排期',
      date: tomorrow,
      startTime: '10:30',
      endTime: '11:15',
      priority: 'medium',
      category: '运营',
      completed: false,
      notes: '审阅 Avocado 整理的开源社区新动态。',
      assignedAgentId: 'agent_ops',
      createdAt: now,
      updatedAt: now,
    },
  ];

  const tasks: CompanyTask[] = [
    {
      id: 'task_prd_mobile',
      ownerId,
      title: '输出移动端单手操作体验清单',
      description: '梳理手机端快速记笔记、智能对话、查看日程与审阅智能体产出的最短操作路径。',
      assigneeAgentId: 'agent_cpo',
      priority: 'high',
      status: 'in_progress',
      deliverable: '',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'task_workflow_sop',
      ownerId,
      title: '设计「服务网关与工作流中继」对接规范',
      description: '定义 Lemon 工作台向自建 Go/Node 服务器或 Webhook 节点分发任务指令与接收回执的标准协议。',
      assigneeAgentId: 'agent_cto',
      priority: 'high',
      status: 'review',
      deliverable: `### 服务网关中继协议建议
1. **统一信封结构**：包含 \`event\`、\`source\`、\`timestamp\` 与 \`data\` 字段，兼容 Go/Node 微服务与飞书/钉钉/企业微信 Webhook
2. **安全出站校验**：服务端代理层强制校验证书协议与公网地址，拦截内网探测
3. **闭环回写**：工作流运行结束后自动向绑定的服务节点推送结构化交付物`,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'task_oss_digest',
      ownerId,
      title: '整理本周多智能体开源项目亮点简报',
      description: '追踪 Paperclip、CrewAI、MetaGPT 等社区最新工作流编排与记忆管理实践。',
      assigneeAgentId: 'agent_ops',
      priority: 'medium',
      status: 'backlog',
      deliverable: '',
      createdAt: now,
      updatedAt: now,
    },
  ];

  const workflows: Workflow[] = [
    {
      id: 'wf_morning_brief',
      ownerId,
      name: '晨间简报与日程冲突巡检',
      description: '扫描今日日程与高优任务，排查时间冲突并输出一份可直接照做的行动清单。',
      triggerType: 'schedule',
      triggerSchedule: '每日 08:00',
      enabled: true,
      steps: [
        {
          id: 'step_1',
          title: '盘点今日日程与任务负载',
          agentId: 'agent_chief',
          instruction: '结合当前日程与未完成任务，找出潜在冲突并排定前三项核心目标。',
          outputAction: 'pass_next',
        },
        {
          id: 'step_2',
          title: '补充异步委派与深度工作建议',
          agentId: 'agent_cpo',
          instruction: '指出哪些事项可交给智能体异步完成，输出简明的晨间执行手册。',
          outputAction: 'save_note',
        },
      ],
      lastRunSummary: '',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'wf_idea_to_plan',
      ownerId,
      name: '灵感笔记 → 方案拆解 SOP 流水线',
      description: '模仿 MetaGPT 接力机制：产品总监拆解需求，架构师补充技术方案，运营补全发布计划。',
      triggerType: 'note_created',
      triggerSchedule: '新增架构/产品笔记时',
      enabled: true,
      steps: [
        {
          id: 'step_p1',
          title: '产品需求与用户场景拆解',
          agentId: 'agent_cpo',
          instruction: '基于最新工作台笔记，提炼核心用户痛点、MVP 功能清单与验收标准。',
          outputAction: 'pass_next',
        },
        {
          id: 'step_p2',
          title: '技术架构与服务对接方案',
          agentId: 'agent_cto',
          instruction: '承接产品方案，给出模块化架构设计、服务网关接口与实施排期建议。',
          outputAction: 'pass_next',
        },
        {
          id: 'step_p3',
          title: '上线推广与首周运营节奏',
          agentId: 'agent_ops',
          instruction: '制定首周验证指标与传播清单，汇总成完整项目策划案。',
          outputAction: 'save_note',
        },
      ],
      lastRunSummary: '',
      createdAt: now,
      updatedAt: now,
    },
  ];

  const coworkSessions: CoworkSession[] = [
    {
      id: 'cw_launch_sprint',
      ownerId,
      topic: 'Lemon V1 发布与服务网关联动冲刺',
      mode: 'relay',
      participantAgentIds: ['agent_chief', 'agent_cpo', 'agent_cto'],
      status: 'active',
      summary: '已完成首轮目标对齐：优先打磨对话提取日程、多智能体接力协作、服务网关中继与移动端拇指导航。',
      messages: [
        {
          id: 'cwm_1',
          senderType: 'agent',
          agentId: 'agent_chief',
          senderName: 'Lemon',
          senderRole: '个人参谋长 / CEO',
          content:
            '各位好，本次结伴冲刺的核心是让用户既能轻松管理个人笔记与日程，又能把复杂事务拆解到局域网多台电脑的独立个体上并行执行。请 Peach 先明确核心场景闭环，再由 Blueberry 敲定多机隔离与中继协议。',
          timestamp: now,
        },
        {
          id: 'cwm_2',
          senderType: 'agent',
          agentId: 'agent_cpo',
          senderName: 'Peach',
          senderRole: '产品与流程总监 / CPO',
          content:
            '收到。建议将高频操作控制在 2 步以内：1）对话回复可直接一键转存笔记或日程；2）公司看板支持「智能派单」与「立即执行」；3）局域网集群支持一键分化每台电脑的独立工作个体与跨机接力协作。',
          timestamp: now,
        },
      ],
      createdAt: now,
      updatedAt: now,
    },
  ];

  const connectors: ServerConnector[] = [
    {
      id: 'conn_go_bridge',
      name: 'Go 自建后端中继服务',
      protocol: 'self_hosted',
      endpointUrl: 'https://httpbin.org/post',
      description: '作为中间服务器对接层，接收 Lemon 工作流与智能体发出的结构化指令，转发至本地或云端 Go/Node 服务执行。',
      boundAgentId: 'agent_cto',
      enabled: true,
      lastStatus: '待检测',
      lastLatencyMs: null,
      updatedAt: now,
    },
    {
      id: 'conn_webhook_notify',
      name: '消息推送 Webhook 网关',
      protocol: 'webhook',
      endpointUrl: 'https://httpbin.org/anything',
      description: '用于将晨间简报、任务交付物与日程提醒实时推送到飞书、钉钉、Slack 或自建机器人。',
      boundAgentId: 'agent_chief',
      enabled: true,
      lastStatus: '待检测',
      lastLatencyMs: null,
      updatedAt: now,
    },
  ];

  const chatMessages: ChatMessage[] = [
    {
      id: 'chat_welcome',
      role: 'assistant',
      content:
        '你好，我是 **Lemon**，你的个人执行助手与 AI 公司总管。\n\n我已经同步了你的 **3 篇知识笔记**、**今日日程**、**Lemon 智能工作室** 的水果战队（**Lemon、Peach、Blueberry、Avocado**），以及 **局域网多机算力集群与服务网关**。你可以直接让我：\n- 帮你梳理今天的日程安排与时间冲突\n- 总结零散想法并一键存入笔记库\n- 拆解复杂任务并派发给 Peach、Blueberry、Avocado 或局域网内多台电脑并行协同推进',
      timestamp: now,
    },
  ];

  return {
    profile,
    notes,
    events,
    agents,
    tasks,
    workflows,
    coworkSessions,
    chatMessages,
    connectors,
  };
}
