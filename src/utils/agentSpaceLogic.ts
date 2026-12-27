import type {
  AgentMemoryCategory,
  AgentMemoryItem,
  AgentSkillItem,
  AgentSpaceSnapshot,
  AgentWorkspaceFile,
} from '../types';

const ALLOWED_EXTENSIONS = new Set(['.md', '.txt', '.json']);
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const SAFE_FILENAME_RE = /^[a-zA-Z0-9_\-\u4e00-\u9fa5.]{1,80}$/;

export function sanitizeAgentId(raw: string): string {
  const trimmed = String(raw || '').trim();
  const cleaned = trimmed
    .replace(/\.\./g, '')
    .replace(/[\\/:\s*?"<>|]+/g, '_')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  if (!cleaned || !SAFE_ID_RE.test(cleaned)) {
    return 'agent_default';
  }
  return cleaned;
}

export function sanitizeWorkspaceFileName(raw: string): string | null {
  let name = String(raw || '').trim();
  if (!name) return null;
  if (name.includes('..') || name.includes('/') || name.includes('\\')) return null;
  if (name.startsWith('.')) return null;

  // Replace spaces with hyphens for clean paths
  name = name.replace(/\s+/g, '-');
  if (!SAFE_FILENAME_RE.test(name)) return null;

  const dotIdx = name.lastIndexOf('.');
  if (dotIdx === -1) {
    name = `${name}.md`;
  } else {
    const ext = name.slice(dotIdx).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      return null;
    }
  }
  if (name.length > 80) return null;
  return name;
}

export interface AgentSpaceSeedMeta {
  agentId: string;
  name?: string;
  role?: string;
  department?: string;
  defaultSkills?: string[];
}

export interface AgentSpaceSeed {
  memories: AgentMemoryItem[];
  skills: AgentSkillItem[];
  files: Array<{ name: string; content: string }>;
}

function makeMemory(
  id: string,
  title: string,
  content: string,
  category: AgentMemoryCategory,
  pinned: boolean,
  tags: string[],
  now: string
): AgentMemoryItem {
  return { id, title, content, category, pinned, tags, createdAt: now, updatedAt: now };
}

function makeSkill(
  id: string,
  name: string,
  description: string,
  trigger: string,
  instructions: string,
  now: string
): AgentSkillItem {
  return { id, name, description, trigger, instructions, enabled: true, createdAt: now, updatedAt: now };
}

export function createDefaultAgentSpaceSeed(meta: AgentSpaceSeedMeta): AgentSpaceSeed {
  const now = new Date().toISOString();
  const safeId = sanitizeAgentId(meta.agentId);
  const displayName = meta.name?.trim() || safeId;
  const roleLabel = meta.role?.trim() || '智能体成员';
  const deptLabel = meta.department?.trim() || '通用协作部';

  if (safeId === 'agent_chief') {
    return {
      memories: [
        makeMemory(
          'mem_chief_pref_1',
          '汇报风格偏好：先结论后清单',
          '向创始人汇报时，优先给出 3 行以内核心结论，再列出可执行待办（附负责人与截止时间），避免冗长寒暄。',
          'preference',
          true,
          ['沟通', '汇报'],
          now
        ),
        makeMemory(
          'mem_chief_fact_1',
          '工作室协作准则',
          'Lemon 战队以本地优先与隐私可控为底线，重大决策或跨部门任务优先召集 Peach、Blueberry、Avocado 圆桌审辩后再定案。',
          'decision',
          true,
          ['原则', '治理'],
          now
        ),
      ],
      skills: [
        makeSkill(
          'sk_chief_brief',
          '晨间目标简报',
          '聚合日程、未完成高优任务与风险提醒，输出当日作战简报。',
          '每日巡检 / 询问今日安排时',
          '1. 列出今日高优日程与潜在时间冲突；\n2. 标出最值得优先推进的 3 项任务并指定推荐智能体；\n3. 给出一条精力管理或风险提醒。',
          now
        ),
        makeSkill(
          'sk_chief_dispatch',
          '跨部门任务拆解与派单',
          '将模糊想法拆分为带依赖顺序的部门子任务。',
          '接收到复合型目标或项目想法时',
          '按「产品(Peach) → 研发(Blueberry) → 运营(Avocado)」拆分任务，明确每步交付物格式与验收标准。',
          now
        ),
      ],
      files: [
        {
          name: 'README.md',
          content: `# Lemon 专属工作空间\n\n- 岗位：${roleLabel}\n- 部门：${deptLabel}\n- 目录：\`data/agent-workspaces/${safeId}/\`\n\n这里保管 Lemon 的长期记忆、专属技能 SOP 与私人参考文件。执行任务或参与圆桌协作时，置顶记忆与已启用技能会自动注入上下文。\n`,
        },
        {
          name: 'workspace-notes.md',
          content: `# 决策备忘录\n\n- [ ] 记录本周最重要的一件里程碑交付\n- [ ] 定期将复盘经验沉淀为置顶记忆\n`,
        },
      ],
    };
  }

  if (safeId === 'agent_cpo') {
    return {
      memories: [
        makeMemory(
          'mem_cpo_pref_1',
          'PRD 交付规范',
          '每份 PRD 必须包含：核心痛点、目标用户、MVP 范围、非目标（Out of Scope）与可验证验收标准。',
          'preference',
          true,
          ['PRD', '规范'],
          now
        ),
      ],
      skills: [
        makeSkill(
          'sk_cpo_prd',
          'MVP 需求收敛',
          '将宏大想法裁剪为可在 1 周内验证的最小可用方案。',
          '讨论新功能或产品立项时',
          '先列出 P0 核心闭环、P1 体验增强与暂缓项，并写出每条 P0 功能的验收标准。',
          now
        ),
      ],
      files: [
        {
          name: 'README.md',
          content: `# Peach 专属工作空间\n\n- 岗位：${roleLabel}\n- 部门：${deptLabel}\n- 用途：沉淀产品假设、用户调研笔记、PRD 模板与评审清单。\n`,
        },
        {
          name: 'prd-template.md',
          content: `# 功能 PRD 模板\n\n## 1. 背景与痛点\n\n## 2. MVP 范围（P0）\n\n## 3. 明确不做（Non-Goals）\n\n## 4. 验收清单\n- [ ] 桌面端与移动端 PWA 正常显示\n- [ ] 空态与错误态文案清晰\n`,
        },
      ],
    };
  }

  if (safeId === 'agent_cto') {
    return {
      memories: [
        makeMemory(
          'mem_cto_fact_1',
          '工程架构底线',
          '优先采用本地优先、零多余依赖与服务端密钥隔离设计；所有 API Key 与局域网配对令牌绝不进入前端代码。',
          'decision',
          true,
          ['架构', '安全'],
          now
        ),
        makeMemory(
          'mem_cto_lesson_1',
          '避坑记录：保持 CI 可零配置通过',
          '第三方可选云服务（如 Firebase）必须采用动态/可选加载，确保新克隆仓库在无密钥状态下也能完成 lint、test 与 build。',
          'lesson',
          true,
          ['避坑', 'CI'],
          now
        ),
      ],
      skills: [
        makeSkill(
          'sk_cto_arch',
          '技术方案与风险评估',
          '输出模块边界、接口契约、数据流与回滚策略。',
          '涉及后端接口、集群调度或重构时',
          '必须说明：1) 文件与数据结构变更；2) 安全与边界校验；3) 测试策略与验证命令。',
          now
        ),
      ],
      files: [
        {
          name: 'README.md',
          content: `# Blueberry 专属工作空间\n\n- 岗位：${roleLabel}\n- 部门：${deptLabel}\n- 用途：存放架构草图、接口契约、部署说明与集群调优记录。\n`,
        },
        {
          name: 'workspace-notes.md',
          content: `# 技术待办与调优笔记\n\n- [ ] 局域网物理机守护脚本一键配对脚本\n- [ ] 为核心工作流增加审批确认卡片\n`,
        },
      ],
    };
  }

  if (safeId === 'agent_ops') {
    return {
      memories: [
        makeMemory(
          'mem_ops_pref_1',
          '竞品分析框架',
          '调研竞品时坚持排除买量与营销噪音，聚焦：自然增长钩子、真实优缺点、与 Lemon 的差异化护城河、可执行行动项。',
          'preference',
          true,
          ['调研', '竞品'],
          now
        ),
      ],
      skills: [
        makeSkill(
          'sk_ops_research',
          '去噪竞品对比',
          '快速拆解产品口碑来源、风险痛点与借鉴机会。',
          '分析外部产品、增长策略或内容选题时',
          '按「爆火驱动力 → 用户真实槽点 → 可复用打法 → 差异化机会」四段输出结构化结论。',
          now
        ),
      ],
      files: [
        {
          name: 'README.md',
          content: `# Avocado 专属工作空间\n\n- 岗位：${roleLabel}\n- 部门：${deptLabel}\n- 用途：归档市场情报、竞品对比表、内容选题库与复盘数据。\n`,
        },
        {
          name: 'research-log.md',
          content: `# 调研档案\n\n- 记录每一次行业观察与真实用户反馈来源。\n`,
        },
      ],
    };
  }

  const starterSkills = (meta.defaultSkills || []).filter(Boolean).slice(0, 3);
  return {
    memories: [
      makeMemory(
        `mem_${safeId}_welcome`,
        `${displayName} 的工作准则`,
        `作为 ${deptLabel} 的 ${roleLabel}，保持结论清晰、可验证，并把复用价值高的经验及时存入本空间的长期记忆。`,
        'preference',
        true,
        ['初始化'],
        now
      ),
    ],
    skills:
      starterSkills.length > 0
        ? starterSkills.map((sk, idx) =>
            makeSkill(
              `sk_${safeId}_${idx + 1}`,
              sk,
              `${displayName} 的核心专项能力：${sk}`,
              `当任务涉及「${sk}」时自动启用`,
              `围绕「${sk}」输出结构化、可直接落地的中文专业交付物。`,
              now
            )
          )
        : [
            makeSkill(
              `sk_${safeId}_1`,
              '专项任务执行',
              `${displayName} 的默认工作流技能`,
              '执行分派任务时自动启用',
              '先明确目标与约束，再给出步骤化方案与验收建议。',
              now
            ),
          ],
    files: [
      {
        name: 'README.md',
        content: `# ${displayName} 专属工作空间\n\n- 岗位：${roleLabel}\n- 部门：${deptLabel}\n- 目录：\`data/agent-workspaces/${safeId}/\`\n\n本目录存放该智能体独享的长期记忆、技能 SOP 与参考文档。\n`,
      },
    ],
  };
}

export function buildAgentSpacePromptContext(
  space: Pick<AgentSpaceSnapshot, 'memories' | 'skills' | 'files'>,
  maxChars = 2200
): string {
  const sections: string[] = [];

  const sortedMemories = [...space.memories].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.updatedAt.localeCompare(a.updatedAt);
  });

  if (sortedMemories.length > 0) {
    const lines = sortedMemories.slice(0, 12).map((m) => {
      const badge = m.pinned ? '[置顶]' : `[${m.category}]`;
      return `- ${badge} ${m.title}：${m.content.replace(/\s+/g, ' ').trim()}`;
    });
    sections.push(`【专属长期记忆】\n${lines.join('\n')}`);
  }

  const enabledSkills = space.skills.filter((s) => s.enabled);
  if (enabledSkills.length > 0) {
    const lines = enabledSkills.slice(0, 8).map((s) => {
      const triggerPart = s.trigger ? `（触发：${s.trigger}）` : '';
      return `- ${s.name}${triggerPart}：${s.description}\n  执行要点：${s.instructions.replace(/\s+/g, ' ').trim()}`;
    });
    sections.push(`【已启用专属技能】\n${lines.join('\n')}`);
  }

  if (space.files.length > 0) {
    const fileNames = space.files.map((f: AgentWorkspaceFile) => f.name).slice(0, 12).join('、');
    sections.push(`【专属文件柜清单】\n可参考工作空间文件：${fileNames}`);
  }

  if (sections.length === 0) return '';
  const combined = sections.join('\n\n');
  if (combined.length <= maxChars) return combined;
  return `${combined.slice(0, Math.max(0, maxChars - 1))}…`;
}
