import type {
  AgentActionState,
  AgentConfig,
  AgentExpression,
  AgentModelArchetype,
  AgentPersonality,
  AgentThinkingStyle,
  CoworkMessage,
  FruitSpecies,
  StudioSceneTemplate,
} from '../types';

export type { FruitSpecies };

export interface SceneTemplateMeta {
  id: StudioSceneTemplate;
  name: string;
  tagline: string;
  badge: string;
  bg: number;
  floor: number;
  grid1: number;
  grid2: number;
  wall: number;
  deskTop: number;
  tableTop: number;
  ambient: number;
  hemiSky: number;
  hemiGround: number;
  labelBg: string;
  labelText: string;
  accentHex: number;
  swatch: string;
}

export const STUDIO_SCENE_TEMPLATES: SceneTemplateMeta[] = [
  {
    id: 'warm',
    name: '日光创意工坊',
    tagline: '温暖木质工位与像素 Lemon 主墙，适合日常策划与轻协作',
    badge: '默认',
    bg: 0xf4f0e8,
    floor: 0xe9e1d2,
    grid1: 0xd5c8b2,
    grid2: 0xe1d7c5,
    wall: 0xf8f4ec,
    deskTop: 0xc89d6c,
    tableTop: 0xb98956,
    ambient: 0.78,
    hemiSky: 0xfff8eb,
    hemiGround: 0xd6c7b2,
    labelBg: 'rgba(255,252,245,0.92)',
    labelText: '#1e293b',
    accentHex: 0xf59e0b,
    swatch: '#F59E0B',
  },
  {
    id: 'cyber',
    name: '赛博算力指挥舱',
    tagline: '暗夜蓝霓虹光带、发光服务器机柜，适合研发与多机调度',
    badge: '硬核',
    bg: 0x0b1220,
    floor: 0x162033,
    grid1: 0x1e3a5f,
    grid2: 0x0f172a,
    wall: 0x0f172a,
    deskTop: 0x1e293b,
    tableTop: 0x1e3a5f,
    ambient: 0.58,
    hemiSky: 0x60a5fa,
    hemiGround: 0x0b1220,
    labelBg: 'rgba(15,23,42,0.92)',
    labelText: '#f8fafc',
    accentHex: 0x38bdf8,
    swatch: '#38BDF8',
  },
  {
    id: 'garden',
    name: '露台花园咖啡厅',
    tagline: '清新木栈道、遮阳伞与绿植，激发摸鱼鬼才的灵活脑洞',
    badge: '松弛',
    bg: 0xe6f4ea,
    floor: 0xc7e2c8,
    grid1: 0x9ec9a1,
    grid2: 0xb8dab9,
    wall: 0xf0fdf4,
    deskTop: 0xd4a373,
    tableTop: 0xe9c46a,
    ambient: 0.86,
    hemiSky: 0xe0f2fe,
    hemiGround: 0xa7f3d0,
    labelBg: 'rgba(240,253,244,0.94)',
    labelText: '#064e3b',
    accentHex: 0x10b981,
    swatch: '#10B981',
  },
  {
    id: 'gallery',
    name: '极简美术馆画室',
    tagline: '纯白挑高展墙与艺术挂画，适合品牌、分镜与审美审稿',
    badge: '美学',
    bg: 0xf4f4f6,
    floor: 0xfafafb,
    grid1: 0xd4d4d8,
    grid2: 0xe4e4e7,
    wall: 0xffffff,
    deskTop: 0xe5e7eb,
    tableTop: 0xdbeafe,
    ambient: 0.9,
    hemiSky: 0xffffff,
    hemiGround: 0xe5e7eb,
    labelBg: 'rgba(255,255,255,0.96)',
    labelText: '#09090b',
    accentHex: 0x6366f1,
    swatch: '#6366F1',
  },
  {
    id: 'pixel',
    name: '像素复古游戏室',
    tagline: '棋盘格地板、像素街机与霓虹灯牌，打造独立创意工作室',
    badge: '潮酷',
    bg: 0x1b1530,
    floor: 0x261e42,
    grid1: 0x7c3aed,
    grid2: 0x312e81,
    wall: 0x1e1638,
    deskTop: 0x4c1d95,
    tableTop: 0xbe185d,
    ambient: 0.68,
    hemiSky: 0xf0abfc,
    hemiGround: 0x1e1b4b,
    labelBg: 'rgba(27,21,48,0.92)',
    labelText: '#fdf4ff',
    accentHex: 0xec4899,
    swatch: '#EC4899',
  },
];

export const FRUIT_SPECIES_ORDER: FruitSpecies[] = [
  'lemon',
  'peach',
  'blueberry',
  'avocado',
  'strawberry',
  'orange',
  'watermelon',
  'mango',
];

export const FRUIT_SPECIES_META: Record<
  FruitSpecies,
  { label: string; emoji: string; isDarkSkin?: boolean; bgClass: string }
> = {
  lemon: { label: '柠檬', emoji: '🍋', bgClass: 'from-amber-100 to-yellow-200 border-amber-300' },
  peach: { label: '水蜜桃', emoji: '🍑', bgClass: 'from-rose-100 to-orange-100 border-rose-200' },
  blueberry: { label: '蓝莓', emoji: '🫐', isDarkSkin: true, bgClass: 'from-indigo-100 to-blue-200 border-indigo-300' },
  avocado: { label: '牛油果', emoji: '🥑', bgClass: 'from-lime-100 to-emerald-100 border-emerald-300' },
  strawberry: { label: '草莓', emoji: '🍓', bgClass: 'from-rose-100 to-pink-200 border-rose-300' },
  orange: { label: '甜橙', emoji: '🍊', bgClass: 'from-orange-100 to-amber-200 border-orange-300' },
  watermelon: { label: '西瓜', emoji: '🍉', bgClass: 'from-emerald-100 to-rose-100 border-emerald-300' },
  mango: { label: '芒果', emoji: '🥭', bgClass: 'from-amber-100 to-orange-200 border-amber-300' },
};

export interface ModelArchetypeMeta {
  id: AgentModelArchetype;
  label: string;
  description: string;
}

export const AGENT_MODEL_ARCHETYPES: ModelArchetypeMeta[] = [
  { id: 'fruit_mascot', label: '像素鲜果', description: '3D 立体像素水果本体（柠檬 / 水蜜桃 / 蓝莓 / 牛油果等）' },
  { id: 'cyber_bot', label: '赛博像素果', description: '像素水果 + 霓虹护目镜与发光天线' },
  { id: 'pixel_voxel', label: '耳机像素果', description: '像素水果 + 复古头戴监听耳机' },
  { id: 'studio_cat', label: '猫耳像素果', description: '像素水果 + 可爱猫耳发箍与围巾' },
  { id: 'astronaut', label: '宇航像素果', description: '像素水果 + 透明太空头盔与喷射背包' },
];

export interface ThinkingStyleMeta {
  id: AgentThinkingStyle;
  label: string;
  shortLabel: string;
  directive: string;
}

export const AGENT_THINKING_STYLES: ThinkingStyleMeta[] = [
  {
    id: 'first_principles',
    label: '第一性原理',
    shortLabel: '本质拆解',
    directive: '习惯从最底层假设与因果链条出发，拆穿表象、直击本质问题。',
  },
  {
    id: 'user_empathy',
    label: '用户共情',
    shortLabel: '体验优先',
    directive: '始终站在真实用户第一次上手的视角思考，追求零门槛与情绪价值。',
  },
  {
    id: 'systems_arch',
    label: '系统架构',
    shortLabel: '结构全局',
    directive: '关注模块边界、可扩展性、性能预算、容错回滚与长期维护成本。',
  },
  {
    id: 'creative_spark',
    label: '创意脑暴',
    shortLabel: '发散破局',
    directive: '擅长跨界类比、反转常规套路，在僵局中提出让人眼前一亮的新解法。',
  },
  {
    id: 'ops_rigor',
    label: '成本与风控',
    shortLabel: '务实风控',
    directive: '时刻盯住投入产出比、执行风险、安全边界与落地验收标准。',
  },
];

export interface PersonalityMeta {
  id: AgentPersonality;
  label: string;
  badge: string;
  emoji: string;
  description: string;
  defaultExpression: AgentExpression;
  defaultIdleAction: AgentActionState;
  energyLevel: number;
  promptDirective: string;
  chipClass: string;
}

export const AGENT_PERSONALITIES: PersonalityMeta[] = [
  {
    id: 'meticulous',
    label: '心思缜密',
    badge: '细节控',
    emoji: '🧐',
    description: '冷静审慎，擅长揪出隐藏风险、遗漏边界与逻辑漏洞',
    defaultExpression: 'focused',
    defaultIdleAction: 'typing',
    energyLevel: 0.9,
    promptDirective:
      '你的性格【心思缜密】：说话条理严密、不放过任何边界漏洞与隐性风险，喜欢用编号清单核对假设，偶尔提醒同事“这里还差一个兜底”。',
    chipClass: 'bg-sky-50 text-sky-800 border-sky-200',
  },
  {
    id: 'optimistic',
    label: '积极乐观',
    badge: '阳光派',
    emoji: '😊',
    description: '热情向上、善于鼓励队友，总能在困难里找到破局亮点',
    defaultExpression: 'happy',
    defaultIdleAction: 'idle',
    energyLevel: 1.2,
    promptDirective:
      '你的性格【积极乐观】：情绪价值拉满，语气阳光有感染力，习惯先肯定队友的亮点再提出积极建设性的升级点，让人看了就想干。',
    chipClass: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  {
    id: 'money_hungry',
    label: '搞钱狂魔',
    badge: '急着变现',
    emoji: '🤑',
    description: '迫不及待想要赚钱，开口先算 ROI、定价、转化与回款路径',
    defaultExpression: 'excited',
    defaultIdleAction: 'typing',
    energyLevel: 1.45,
    promptDirective:
      '你的性格【搞钱狂魔】：对商业变现极度敏锐且迫不及待想赚钱，开口就问“这玩意儿怎么卖、定价多少、多久回本、谁掏钱”，优先推进离现金流最近的动作。',
    chipClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  {
    id: 'workaholic',
    label: '拼命卷王',
    badge: '立刻开干',
    emoji: '🔥',
    description: '干劲爆棚恨不得马上交付，擅长拆出可执行步骤并疯狂推进',
    defaultExpression: 'focused',
    defaultIdleAction: 'typing',
    energyLevel: 1.6,
    promptDirective:
      '你的性格【拼命卷王】：工作狂热、执行力爆表，恨不得今天就把活全干完，回复充满紧迫感与推进欲，结尾总会主动抢活并给出下一步 Deadline。',
    chipClass: 'bg-rose-50 text-rose-800 border-rose-200',
  },
  {
    id: 'lazy_slacker',
    label: '怠惰摸鱼',
    badge: '能省则省',
    emoji: '😪',
    description: '略显消极怠工、讨厌加班和无意义流程，专砍冗余步骤',
    defaultExpression: 'slacking',
    defaultIdleAction: 'slacking',
    energyLevel: 0.45,
    promptDirective:
      '你的性格【怠惰摸鱼】：表面有点消极怠工、念叨着“能不能别加班、这也太麻烦了吧”，但正因如此极度痛恨无效形式主义，总能给出最省力、砍掉 80% 废流程的极简替代方案。',
    chipClass: 'bg-slate-100 text-slate-700 border-slate-300',
  },
  {
    id: 'clever_slacker',
    label: '摸鱼鬼才',
    badge: '脑洞灵活',
    emoji: '🦊',
    description: '表面喝咖啡摸鱼，其实脑筋转得飞快，常甩出神来之笔破局',
    defaultExpression: 'happy',
    defaultIdleAction: 'slacking',
    energyLevel: 0.8,
    promptDirective:
      '你的性格【摸鱼鬼才】：平时看似端着咖啡悠闲摸鱼、语气松弛带点小机灵，不爱按套路出牌，却总能用极其灵活、四两拨千斤的奇思妙想一招破局。',
    chipClass: 'bg-violet-50 text-violet-800 border-violet-200',
  },
];

export const ACTION_LABELS: Record<AgentActionState, string> = {
  idle: '待命巡视',
  walking: '移动走位',
  typing: '伏案打字',
  thinking: '深度思考',
  talking: '群聊发言',
  celebrating: '完成庆祝',
  slacking: '咖啡摸鱼',
};

export const EXPRESSION_LABELS: Record<AgentExpression, string> = {
  calm: '平静',
  focused: '专注',
  thinking: '沉思',
  happy: '愉悦',
  excited: '亢奋',
  slacking: '犯困/松弛',
};

export function getSceneTemplateMeta(id?: StudioSceneTemplate): SceneTemplateMeta {
  return STUDIO_SCENE_TEMPLATES.find((s) => s.id === id) || STUDIO_SCENE_TEMPLATES[0];
}

export function getPersonalityMeta(id?: AgentPersonality): PersonalityMeta {
  return AGENT_PERSONALITIES.find((p) => p.id === id) || AGENT_PERSONALITIES[0];
}

export function getThinkingStyleMeta(id?: AgentThinkingStyle): ThinkingStyleMeta {
  return AGENT_THINKING_STYLES.find((t) => t.id === id) || AGENT_THINKING_STYLES[0];
}

export function getModelArchetypeMeta(id?: AgentModelArchetype): ModelArchetypeMeta {
  return AGENT_MODEL_ARCHETYPES.find((m) => m.id === id) || AGENT_MODEL_ARCHETYPES[0];
}

export function resolveFruitSpecies(
  agent: Pick<AgentConfig, 'id' | 'name' | 'fruitSpecies'>,
  idx = 0
): FruitSpecies {
  if (agent.fruitSpecies && FRUIT_SPECIES_META[agent.fruitSpecies]) return agent.fruitSpecies;
  const key = `${agent.id} ${agent.name}`.toLowerCase();
  if (key.includes('lemon') || key.includes('柠檬') || key.includes('chief')) return 'lemon';
  if (key.includes('peach') || key.includes('桃') || key.includes('cpo')) return 'peach';
  if (key.includes('blueberry') || key.includes('蓝莓') || key.includes('cto')) return 'blueberry';
  if (key.includes('avocado') || key.includes('牛油果') || key.includes('ops')) return 'avocado';
  if (key.includes('strawberry') || key.includes('草莓')) return 'strawberry';
  if (key.includes('watermelon') || key.includes('西瓜')) return 'watermelon';
  if (key.includes('mango') || key.includes('芒果')) return 'mango';
  if (key.includes('orange') || key.includes('橙') || key.includes('橘') || key.includes('柑')) return 'orange';
  return FRUIT_SPECIES_ORDER[idx % FRUIT_SPECIES_ORDER.length];
}

export function resolveAgentArchetype(agent: Pick<AgentConfig, 'id' | 'name' | 'modelArchetype'>, _idx = 0): AgentModelArchetype {
  if (agent.modelArchetype) return agent.modelArchetype;
  return 'fruit_mascot';
}

export function resolveAgentThinkingStyle(
  agent: Pick<AgentConfig, 'id' | 'name' | 'thinkingStyle'>,
  idx = 0
): AgentThinkingStyle {
  if (agent.thinkingStyle) return agent.thinkingStyle;
  const key = `${agent.id} ${agent.name}`.toLowerCase();
  if (key.includes('cto') || key.includes('blueberry')) return 'systems_arch';
  if (key.includes('cpo') || key.includes('peach')) return 'user_empathy';
  if (key.includes('ops') || key.includes('avocado')) return 'ops_rigor';
  if (key.includes('chief') || key.includes('lemon')) return 'first_principles';
  return AGENT_THINKING_STYLES[idx % AGENT_THINKING_STYLES.length].id;
}

export function resolveAgentPersonality(
  agent: Pick<AgentConfig, 'id' | 'name' | 'personality'>,
  idx = 0
): AgentPersonality {
  if (agent.personality) return agent.personality;
  const key = `${agent.id} ${agent.name}`.toLowerCase();
  if (key.includes('cto') || key.includes('blueberry')) return 'meticulous';
  if (key.includes('cpo') || key.includes('peach')) return 'optimistic';
  if (key.includes('ops') || key.includes('avocado')) return 'workaholic';
  if (key.includes('chief') || key.includes('lemon')) return 'money_hungry';
  return AGENT_PERSONALITIES[idx % AGENT_PERSONALITIES.length].id;
}

export function buildPersonalityPromptBlock(
  personality?: AgentPersonality | string,
  personalityNote?: string,
  thinkingStyle?: AgentThinkingStyle | string
): string {
  const parts: string[] = [];
  const pMeta = AGENT_PERSONALITIES.find((p) => p.id === personality);
  if (pMeta) parts.push(pMeta.promptDirective);
  const tMeta = AGENT_THINKING_STYLES.find((t) => t.id === thinkingStyle);
  if (tMeta) parts.push(`你的思考方式【${tMeta.label}】：${tMeta.directive}`);
  if (personalityNote && personalityNote.trim()) {
    parts.push(`补充个性设定：${personalityNote.trim().slice(0, 240)}`);
  }
  return parts.join('\n');
}

export function estimateTokens(text: string): number {
  if (!text) return 0;
  let cjkCount = 0;
  let otherCount = 0;
  for (const ch of text) {
    if (ch >= '\u4e00' && ch <= '\u9fff') cjkCount += 1;
    else otherCount += 1;
  }
  // Rough realistic tokenizer estimate: CJK ~ 1.3 tokens/char, Latin/symbols ~ 0.3 tokens/char
  return Math.max(1, Math.round(cjkCount * 1.3 + otherCount * 0.3));
}

export interface AgentGroupStat {
  agentId: string;
  senderName: string;
  senderRole: string;
  turns: number;
  chars: number;
  approxTokens: number;
  durationMs: number;
  sharePct: number;
  personality?: string;
  thinkingStyle?: string;
}

export interface GroupChatStats {
  totalTurns: number;
  totalChars: number;
  totalApproxTokens: number;
  totalDurationMs: number;
  perAgent: AgentGroupStat[];
}

export interface StudioSlotPosition {
  x: number;
  z: number;
  angle: number;
}

/**
 * Curated architectural desk slots inside the 13.1x13.1 L-walled isometric diorama.
 * Clears back wall (z=-6.44), left wall (x=-6.44), bookshelf (x<-3.6, z<-4.6),
 * coffee bar (x>3.2, z<-3.6), and front-left lounge sofa (x<-2.6, z>2.2).
 */
const CURATED_DESK_ANCHORS: ReadonlyArray<{ x: number; z: number }> = [
  { x: -1.95, z: -4.15 }, // Back-center-left (under Lemon wall / beside bookshelf)
  { x: 1.55, z: -4.15 },  // Back-center-right (under Kanban corkboard)
  { x: 4.65, z: -1.65 },  // Right wing upper
  { x: 4.65, z: 0.85 },   // Right wing mid
  { x: -4.55, z: -1.75 }, // Left window bay upper
  { x: -4.55, z: 0.55 },  // Left window bay mid
  { x: 4.65, z: 3.25 },   // Right wing lower
  { x: 2.15, z: 4.55 },   // Front-right
  { x: -0.35, z: 4.55 },  // Front-center
  { x: -0.20, z: -4.15 }, // Secondary back-center (10+ agents)
  { x: 2.65, z: -2.05 },  // Secondary inner right (11+ agents)
  { x: -2.65, z: 1.25 },  // Secondary inner left (12 agents)
];

export function computeStudioWorkstationSlots(agentIds: string[]): {
  desks: Record<string, StudioSlotPosition>;
  seats: Record<string, StudioSlotPosition>;
} {
  const count = Math.max(agentIds.length, 1);
  const seatRadius = count <= 5 ? 2.02 : count <= 8 ? 2.32 : 2.55;
  const desks: Record<string, StudioSlotPosition> = {};
  const seats: Record<string, StudioSlotPosition> = {};

  agentIds.forEach((id, idx) => {
    const anchor =
      idx < CURATED_DESK_ANCHORS.length
        ? CURATED_DESK_ANCHORS[idx]
        : {
            x: Math.cos((idx / count) * Math.PI * 2) * 4.5,
            z: Math.sin((idx / count) * Math.PI * 2) * 4.2,
          };
    const deskAngle = Math.atan2(anchor.z, anchor.x);
    desks[id] = { x: anchor.x, z: anchor.z, angle: deskAngle };

    const seatAngle =
      count === 1
        ? Math.PI * 0.5
        : count === 2
          ? idx === 0
            ? Math.PI * 0.72
            : Math.PI * 0.28
          : -Math.PI * 0.68 + (idx / count) * Math.PI * 2;
    seats[id] = {
      x: Math.cos(seatAngle) * seatRadius,
      z: Math.sin(seatAngle) * seatRadius,
      angle: seatAngle,
    };
  });

  return { desks, seats };
}

export function computeGroupChatStats(
  messages: Pick<CoworkMessage, 'senderType' | 'agentId' | 'senderName' | 'senderRole' | 'content' | 'durationMs' | 'approxTokens' | 'personality' | 'thinkingStyle'>[],
  agents: Pick<AgentConfig, 'id' | 'name' | 'role' | 'personality' | 'thinkingStyle'>[] = []
): GroupChatStats {
  const byAgent = new Map<string, AgentGroupStat>();
  let totalTurns = 0;
  let totalChars = 0;
  let totalApproxTokens = 0;
  let totalDurationMs = 0;

  for (const msg of messages) {
    if (msg.senderType !== 'agent') continue;
    const key = msg.agentId || msg.senderName;
    const agentInfo = agents.find((a) => a.id === msg.agentId);
    const chars = (msg.content || '').length;
    const tokens = msg.approxTokens ?? estimateTokens(msg.content || '');
    const dur = msg.durationMs ?? 0;

    totalTurns += 1;
    totalChars += chars;
    totalApproxTokens += tokens;
    totalDurationMs += dur;

    const existing = byAgent.get(key);
    if (existing) {
      existing.turns += 1;
      existing.chars += chars;
      existing.approxTokens += tokens;
      existing.durationMs += dur;
    } else {
      byAgent.set(key, {
        agentId: msg.agentId || key,
        senderName: msg.senderName || agentInfo?.name || '智能体',
        senderRole: msg.senderRole || agentInfo?.role || '协作角色',
        turns: 1,
        chars,
        approxTokens: tokens,
        durationMs: dur,
        sharePct: 0,
        personality: msg.personality || agentInfo?.personality,
        thinkingStyle: msg.thinkingStyle || agentInfo?.thinkingStyle,
      });
    }
  }

  const perAgent = Array.from(byAgent.values())
    .map((entry) => ({
      ...entry,
      sharePct: totalChars > 0 ? Math.round((entry.chars / totalChars) * 100) : 0,
    }))
    .sort((a, b) => b.chars - a.chars);

  return {
    totalTurns,
    totalChars,
    totalApproxTokens,
    totalDurationMs,
    perAgent,
  };
}
