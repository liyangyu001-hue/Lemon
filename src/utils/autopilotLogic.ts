import type {
  AutopilotRule,
  ClusterActionType,
  ClusterJobMode,
  ClusterSubTask,
  LanMachine,
} from '../types';

function formatLocalDate(d: Date): string {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function isAutopilotRuleDue(rule: AutopilotRule, now: Date): boolean {
  if (!rule.enabled) return false;

  if (rule.scheduleType === 'interval_minutes') {
    const intervalMs = Math.max(1, Math.floor(rule.intervalMinutes || 30)) * 60_000;
    if (!rule.lastRunAt) return true;
    const lastMs = Date.parse(rule.lastRunAt);
    if (!Number.isFinite(lastMs)) return true;
    return now.getTime() - lastMs >= intervalMs;
  }

  // daily_time: HH:MM local time, run at most once per calendar day
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(rule.dailyTime || '').trim());
  if (!match) return false;
  const targetH = Number(match[1]);
  const targetM = Number(match[2]);
  if (targetH < 0 || targetH > 23 || targetM < 0 || targetM > 59) return false;

  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const targetMinutes = targetH * 60 + targetM;
  if (nowMinutes < targetMinutes) return false;

  if (!rule.lastRunAt) return true;
  const lastDate = new Date(rule.lastRunAt);
  if (Number.isNaN(lastDate.getTime())) return true;
  return formatLocalDate(lastDate) !== formatLocalDate(now);
}

export function buildFanOutSubTasks(params: {
  goal: string;
  machines: LanMachine[];
  targetTags?: string[];
  mode: ClusterJobMode;
  actionType: ClusterActionType;
}): ClusterSubTask[] {
  const cleanGoal = String(params.goal || '').trim().slice(0, 1200) || '执行多机协同任务';
  const onlineMachines = params.machines.filter((m) => m.status !== 'offline');
  if (onlineMachines.length === 0) return [];

  const normalizedTags = (params.targetTags || [])
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);

  let selected =
    normalizedTags.length > 0
      ? onlineMachines.filter((m) => {
          const machineTags = m.tags.map((t) => t.toLowerCase());
          const hasGpuMatch = normalizedTags.includes('gpu') && m.vramGb > 0;
          return hasGpuMatch || normalizedTags.some((t) => machineTags.includes(t));
        })
      : onlineMachines;

  if (selected.length === 0) {
    selected = onlineMachines;
  }

  const capped = selected.slice(0, 12);
  const stamp = Date.now().toString(36);

  const fanOut: ClusterSubTask[] = capped.map((m, idx) => {
    const activeSlot = m.slots.find((s) => s.status !== 'paused') || m.slots[0];
    return {
      id: `st_${stamp}_${idx + 1}`,
      title: `${m.name} · ${
        params.actionType === 'sys_health'
          ? '健康与 GPU 巡检'
          : params.actionType === 'local_ollama'
          ? '本地 Ollama 推理'
          : params.actionType === 'allowlisted_script'
          ? '安全白名单脚本'
          : '并行任务执行'
      }`,
      instruction: cleanGoal,
      requiredCapabilities: normalizedTags,
      targetMachineId: m.id,
      targetSlotId: activeSlot?.id || `${m.id}_slot_1`,
      dependsOn: [],
      status: 'queued',
      output: '',
      durationMs: 0,
      actionType: params.actionType,
    };
  });

  if (params.mode === 'cooperative_dag' && fanOut.length >= 2) {
    // Pick highest-capacity online machine for final convergence wave
    const leader = [...capped].sort(
      (a, b) => b.cpuCores * 2 + b.ramGb + b.vramGb * 4 - (a.cpuCores * 2 + a.ramGb + a.vramGb * 4)
    )[0];
    const leaderSlot = leader.slots.find((s) => s.status !== 'paused') || leader.slots[0];
    fanOut.push({
      id: `st_${stamp}_merge`,
      title: `${leader.name} · 汇总收敛交付`,
      instruction: `汇总以上 ${fanOut.length} 台电脑的并行产出，提炼核心结论、风险提醒与下一步行动项：${cleanGoal}`,
      requiredCapabilities: ['summary'],
      targetMachineId: leader.id,
      targetSlotId: leaderSlot?.id || `${leader.id}_slot_1`,
      dependsOn: fanOut.map((t) => t.id),
      status: 'queued',
      output: '',
      durationMs: 0,
      actionType: 'ai_task',
    });
  }

  return fanOut;
}

export function markStaleRealWorkersOffline(
  machines: LanMachine[],
  nowMs: number,
  staleMs = 35_000
): number {
  let transitioned = 0;
  for (const m of machines) {
    if (m.connectionType !== 'real_lan') continue;
    if (m.status === 'offline') continue;
    const lastMs = Date.parse(m.lastHeartbeat);
    if (!Number.isFinite(lastMs) || nowMs - lastMs > staleMs) {
      m.status = 'offline';
      transitioned += 1;
    }
  }
  return transitioned;
}

export function createDefaultAutopilotRules(): AutopilotRule[] {
  const now = new Date().toISOString();
  return [
    {
      id: 'rule_health_30m',
      name: '全机健康与 GPU 巡检',
      goal: '采集所有在线电脑的 CPU、内存、显卡显存与运行状态',
      mode: 'isolated_parallel',
      actionType: 'sys_health',
      targetTags: [],
      scheduleType: 'interval_minutes',
      intervalMinutes: 30,
      dailyTime: '09:00',
      approvalPolicy: 'auto_execute',
      enabled: false,
      lastRunAt: '',
      runCount: 0,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'rule_morning_brief',
      name: '晨间多机协同简报',
      goal: '各节点并行整理待办重点与素材状态，由主力机汇总输出今日工作简报',
      mode: 'cooperative_dag',
      actionType: 'ai_task',
      targetTags: [],
      scheduleType: 'daily_time',
      intervalMinutes: 60,
      dailyTime: '08:30',
      approvalPolicy: 'require_approval',
      enabled: false,
      lastRunAt: '',
      runCount: 0,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'rule_gpu_ollama_night',
      name: '夜间显卡节点本地 Ollama 批处理',
      goal: '请用简洁中文整理今日工作要点并给出 3 条明日优先建议',
      mode: 'isolated_parallel',
      actionType: 'local_ollama',
      targetTags: ['gpu'],
      scheduleType: 'daily_time',
      intervalMinutes: 120,
      dailyTime: '22:30',
      approvalPolicy: 'require_approval',
      enabled: false,
      lastRunAt: '',
      runCount: 0,
      createdAt: now,
      updatedAt: now,
    },
  ];
}
