import type {
  ClusterJob,
  ClusterNodeMode,
  ClusterSubTask,
  LanMachine,
  WorkerSlot,
} from '../types';

export interface SlotQuota {
  cpuCoresPerSlot: number;
  ramGbPerSlot: number;
  vramGbPerSlot: number;
  utilizationScore: number; // 0 - 100
  oversubscribed: boolean;
}

/**
 * Computes per-individual hardware isolation quotas when a single machine
 * splits into multiple worker personas or runs in unified max-performance mode.
 */
export function calculateSlotAllocation(params: {
  cpuCores: number;
  ramGb: number;
  vramGb: number;
  slotCount: number;
  mode: ClusterNodeMode;
}): SlotQuota {
  const safeCores = Math.max(1, Math.min(256, Math.floor(params.cpuCores || 4)));
  const safeRam = Math.max(1, Math.min(2048, Math.floor(params.ramGb || 8)));
  const safeVram = Math.max(0, Math.min(512, Math.floor(params.vramGb || 0)));
  const effectiveSlots =
    params.mode === 'unified'
      ? 1
      : Math.max(1, Math.min(16, Math.floor(params.slotCount || 1)));

  // Reserve a small host OS safety margin when running multiple isolated slots
  const hostCoreReserve = effectiveSlots > 1 && safeCores >= 6 ? 1 : 0;
  const hostRamReserve = effectiveSlots > 1 && safeRam >= 12 ? 2 : 0;

  const allocatableCores = Math.max(1, safeCores - hostCoreReserve);
  const allocatableRam = Math.max(1, safeRam - hostRamReserve);

  const cpuCoresPerSlot = Math.max(1, Math.floor(allocatableCores / effectiveSlots));
  const ramGbPerSlot = Math.max(1, Math.floor((allocatableRam / effectiveSlots) * 10) / 10);
  const vramGbPerSlot =
    safeVram > 0 ? Math.max(1, Math.floor((safeVram / effectiveSlots) * 10) / 10) : 0;

  const oversubscribed = effectiveSlots > safeCores || ramGbPerSlot < 1.5;
  const rawUtil = Math.min(100, Math.round(((cpuCoresPerSlot * effectiveSlots) / safeCores) * 100));

  return {
    cpuCoresPerSlot,
    ramGbPerSlot,
    vramGbPerSlot,
    utilizationScore: oversubscribed ? Math.max(40, rawUtil - 25) : rawUtil,
    oversubscribed,
  };
}

/**
 * Rebuilds a machine's worker slots cleanly when the user scales the number
 * of individuals (分化) or switches between unified / split / specialized modes.
 */
export function rebalanceMachineSlots(
  machine: LanMachine,
  targetCount: number,
  mode: ClusterNodeMode,
  defaultAgentIds: string[] = []
): WorkerSlot[] {
  const desiredCount = mode === 'unified' ? 1 : Math.max(1, Math.min(12, Math.floor(targetCount)));
  const quota = calculateSlotAllocation({
    cpuCores: machine.cpuCores,
    ramGb: machine.ramGb,
    vramGb: machine.vramGb,
    slotCount: desiredCount,
    mode,
  });

  const presetSpecs = [
    { label: '推理计算体', tags: ['llm', 'inference', 'python'] },
    { label: '研发编译体', tags: ['build', 'code', 'go'] },
    { label: '数据抓取体', tags: ['crawl', 'etl', 'http'] },
    { label: '媒体处理体', tags: ['media', 'batch', 'gpu'] },
    { label: '自动化巡检体', tags: ['ops', 'webhook', 'cron'] },
    { label: '知识归档体', tags: ['notes', 'rag', 'summary'] },
  ];

  const slots: WorkerSlot[] = [];
  for (let i = 0; i < desiredCount; i += 1) {
    const existing = machine.slots[i];
    const preset = presetSpecs[i % presetSpecs.length];
    const name =
      mode === 'unified'
        ? `${machine.name} · 全核主力个体`
        : existing?.name && machine.mode !== 'unified'
          ? existing.name
          : `${machine.name} #${i + 1} · ${preset.label}`;

    slots.push({
      id: existing?.id || `${machine.id}_slot_${i + 1}`,
      name,
      personaRole:
        mode === 'unified'
          ? '全资源高性能单体'
          : existing?.personaRole || preset.label,
      boundAgentId:
        existing?.boundAgentId || defaultAgentIds[i % Math.max(1, defaultAgentIds.length)] || '',
      capabilities:
        mode === 'unified'
          ? Array.from(new Set([...machine.tags, 'max_perf']))
          : existing?.capabilities?.length
            ? existing.capabilities
            : Array.from(new Set([...preset.tags, ...machine.tags.slice(0, 2)])),
      cpuQuota: quota.cpuCoresPerSlot,
      ramQuotaGb: quota.ramGbPerSlot,
      vramQuotaGb: quota.vramGbPerSlot,
      isolationDir: `~/.lemon-worker/slots/${machine.id}_slot_${i + 1}`,
      status: existing?.status === 'paused' ? 'paused' : 'idle',
      currentTaskId: existing?.currentTaskId || '',
      completedCount: existing?.completedCount || 0,
    });
  }
  return slots;
}

export interface SlotCandidate {
  machineId: string;
  machineName: string;
  slotId: string;
  slotName: string;
  score: number;
}

/**
 * Selects the optimal isolated worker slot across all online LAN machines
 * based on capability match, isolation availability, hardware headroom, and load balance.
 */
export function selectOptimalSlot(
  machines: LanMachine[],
  requiredCapabilities: string[],
  preferHighPerf = false,
  busySlotIds: Set<string> = new Set()
): SlotCandidate | null {
  const req = requiredCapabilities.map((c) => c.trim().toLowerCase()).filter(Boolean);
  const candidates: SlotCandidate[] = [];

  for (const machine of machines) {
    if (machine.status === 'offline') continue;
    for (const slot of machine.slots) {
      if (slot.status === 'paused') continue;

      let score = 10;
      const isBusy = slot.status === 'busy' || busySlotIds.has(slot.id);
      if (isBusy) score -= 40;
      if (machine.connectionType === 'real_lan') score += 8;

      const haystack = [
        ...slot.capabilities,
        ...machine.tags,
        machine.os,
        slot.personaRole,
      ].map((s) => s.toLowerCase());

      for (const cap of req) {
        if (haystack.some((h) => h.includes(cap) || cap.includes(h))) {
          score += 18;
        }
      }

      // Prefer hardware headroom for high-performance tasks
      if (preferHighPerf) {
        score += Math.min(20, slot.cpuQuota * 2);
        score += Math.min(20, slot.vramQuotaGb);
        if (machine.mode === 'unified') score += 10;
      } else {
        // Prefer lower current load to spread work cleanly without mutual interference
        score -= Math.round((machine.cpuLoadPct || 0) / 10);
        score -= Math.min(10, slot.completedCount);
      }

      candidates.push({
        machineId: machine.id,
        machineName: machine.name,
        slotId: slot.id,
        slotName: slot.name,
        score,
      });
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0];
}

/**
 * Detects cyclic dependencies in cooperative multi-machine DAG jobs and
 * computes topological execution waves (subtasks in the same wave run in parallel).
 */
export function computeExecutionWaves(subtasks: ClusterSubTask[]): {
  valid: boolean;
  error?: string;
  waves: ClusterSubTask[][];
} {
  if (subtasks.length === 0) {
    return { valid: false, error: '至少需要 1 个子任务节点。', waves: [] };
  }

  const byId = new Map<string, ClusterSubTask>();
  for (const st of subtasks) {
    byId.set(st.id, st);
  }

  const inDegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();

  for (const st of subtasks) {
    const validDeps = st.dependsOn.filter((depId) => depId !== st.id && byId.has(depId));
    inDegree.set(st.id, validDeps.length);
    for (const depId of validDeps) {
      const list = dependents.get(depId) || [];
      list.push(st.id);
      dependents.set(depId, list);
    }
  }

  const waves: ClusterSubTask[][] = [];
  let remaining = subtasks.length;
  const processed = new Set<string>();

  while (remaining > 0) {
    const ready: ClusterSubTask[] = [];
    for (const st of subtasks) {
      if (!processed.has(st.id) && (inDegree.get(st.id) || 0) === 0) {
        ready.push(st);
      }
    }
    if (ready.length === 0) {
      return {
        valid: false,
        error: '检测到子任务之间存在循环依赖，请检查协作编排关系。',
        waves: [],
      };
    }
    waves.push(ready);
    for (const st of ready) {
      processed.add(st.id);
      remaining -= 1;
      for (const nextId of dependents.get(st.id) || []) {
        inDegree.set(nextId, Math.max(0, (inDegree.get(nextId) || 0) - 1));
      }
    }
  }

  return { valid: true, waves };
}

/**
 * Returns subtasks whose upstream dependencies are all completed so isolated
 * LAN worker slots can claim and run them in parallel without blocking each other.
 */
export function getRunnableSubTasks(job: ClusterJob): ClusterSubTask[] {
  const completedIds = new Set(
    job.subtasks.filter((s) => s.status === 'completed').map((s) => s.id)
  );
  return job.subtasks.filter(
    (s) =>
      s.status === 'queued' &&
      s.dependsOn.every((depId) => completedIds.has(depId))
  );
}

export function summarizeClusterCapacity(machines: LanMachine[], jobs: ClusterJob[]) {
  const onlineMachines = machines.filter((m) => m.status !== 'offline');
  const totalCores = onlineMachines.reduce((s, m) => s + m.cpuCores, 0);
  const totalRamGb = onlineMachines.reduce((s, m) => s + m.ramGb, 0);
  const totalVramGb = onlineMachines.reduce((s, m) => s + m.vramGb, 0);
  const totalSlots = onlineMachines.reduce((s, m) => s + m.slots.length, 0);
  const activeSlots = onlineMachines.reduce(
    (s, m) => s + m.slots.filter((sl) => sl.status !== 'paused').length,
    0
  );
  const busySlots = onlineMachines.reduce(
    (s, m) => s + m.slots.filter((sl) => sl.status === 'busy').length,
    0
  );
  const realConnectedMachines = onlineMachines.filter((m) => m.connectionType === 'real_lan').length;
  const completedJobs = jobs.filter((j) => j.status === 'completed').length;

  return {
    totalMachines: machines.length,
    onlineMachines: onlineMachines.length,
    realConnectedMachines,
    totalCores,
    totalRamGb,
    totalVramGb,
    totalSlots,
    activeSlots,
    busySlots,
    totalJobs: jobs.length,
    completedJobs,
  };
}
