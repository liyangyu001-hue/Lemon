import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateSlotAllocation,
  computeExecutionWaves,
  getRunnableSubTasks,
  rebalanceMachineSlots,
  selectOptimalSlot,
  summarizeClusterCapacity,
} from './clusterLogic.ts';
import type { ClusterJob, ClusterSubTask, LanMachine } from '../types.ts';

function makeMachine(overrides: Partial<LanMachine> = {}): LanMachine {
  const base: LanMachine = {
    id: 'pc_main',
    name: '主力台式机',
    hostname: 'workstation-01.local',
    lanIp: '192.168.1.101',
    os: 'windows',
    cpuCores: 16,
    ramGb: 64,
    gpuName: 'RTX 4090',
    vramGb: 24,
    mode: 'split',
    isolationMode: 'process_sandbox',
    status: 'online',
    connectionType: 'simulated',
    cpuLoadPct: 18,
    ramLoadPct: 32,
    tags: ['gpu', 'python', 'llm'],
    slots: [],
    lastHeartbeat: '2026-12-27T01:00:00.000Z',
    ...overrides,
  };
  if (base.slots.length === 0) {
    base.slots = rebalanceMachineSlots(base, base.mode === 'unified' ? 1 : 4, base.mode);
  }
  return base;
}

test('calculateSlotAllocation reserves host safety margin when splitting and unlocks full power in unified mode', () => {
  const split = calculateSlotAllocation({
    cpuCores: 16,
    ramGb: 64,
    vramGb: 24,
    slotCount: 4,
    mode: 'split',
  });
  assert.equal(split.cpuCoresPerSlot, 3); // (16 - 1) / 4 = 3
  assert.equal(split.vramGbPerSlot, 6);
  assert.equal(split.oversubscribed, false);

  const unified = calculateSlotAllocation({
    cpuCores: 16,
    ramGb: 64,
    vramGb: 24,
    slotCount: 4,
    mode: 'unified',
  });
  assert.equal(unified.cpuCoresPerSlot, 16);
  assert.equal(unified.ramGbPerSlot, 64);
  assert.equal(unified.vramGbPerSlot, 24);
  assert.equal(unified.utilizationScore, 100);
});

test('rebalanceMachineSlots differentiates a single PC into isolated slots with distinct dirs', () => {
  const pc = makeMachine({ cpuCores: 12, ramGb: 32, vramGb: 12, slots: [] });
  const slots = rebalanceMachineSlots(pc, 3, 'split', ['agent_cto', 'agent_cpo']);
  assert.equal(slots.length, 3);
  const dirs = new Set(slots.map((s) => s.isolationDir));
  assert.equal(dirs.size, 3);
  assert.equal(slots[0].cpuQuota, 3);
  assert.equal(slots[0].boundAgentId, 'agent_cto');
  assert.equal(slots[1].boundAgentId, 'agent_cpo');
});

test('selectOptimalSlot routes GPU jobs to GPU node and avoids busy or paused slots', () => {
  const gpuPc = makeMachine({ id: 'pc_gpu', name: 'GPU 主力机', vramGb: 24, tags: ['gpu', 'llm'] });
  const macMini = makeMachine({
    id: 'pc_mac',
    name: 'Mac Mini',
    os: 'macos',
    cpuCores: 10,
    ramGb: 24,
    gpuName: 'Apple M4',
    vramGb: 0,
    tags: ['macos', 'go', 'gateway'],
    slots: [],
  });
  macMini.slots = rebalanceMachineSlots(macMini, 2, 'split');

  const pickedGpu = selectOptimalSlot([gpuPc, macMini], ['gpu', 'llm'], true);
  assert.equal(pickedGpu?.machineId, 'pc_gpu');

  const pickedMac = selectOptimalSlot([gpuPc, macMini], ['macos', 'gateway'], false);
  assert.equal(pickedMac?.machineId, 'pc_mac');

  // If first slot is busy, scheduler picks a non-busy sibling slot so tasks never block each other
  const secondPick = selectOptimalSlot(
    [gpuPc],
    ['gpu'],
    true,
    new Set([gpuPc.slots[0].id])
  );
  assert.notEqual(secondPick?.slotId, gpuPc.slots[0].id);
});

test('computeExecutionWaves builds parallel waves for cooperative DAG and rejects cycles', () => {
  const tasks: ClusterSubTask[] = [
    {
      id: 'st_1',
      title: 'PC-A 数据抓取',
      instruction: '抓取资料',
      requiredCapabilities: ['http'],
      targetMachineId: 'pc_a',
      targetSlotId: 'pc_a_slot_1',
      dependsOn: [],
      status: 'queued',
      output: '',
      durationMs: 0,
    },
    {
      id: 'st_2',
      title: 'PC-B GPU 推理',
      instruction: '本地模型分析',
      requiredCapabilities: ['gpu'],
      targetMachineId: 'pc_b',
      targetSlotId: 'pc_b_slot_1',
      dependsOn: [],
      status: 'queued',
      output: '',
      durationMs: 0,
    },
    {
      id: 'st_3',
      title: 'PC-C 汇总交付',
      instruction: '合并结果输出报告',
      requiredCapabilities: ['summary'],
      targetMachineId: 'pc_c',
      targetSlotId: 'pc_c_slot_1',
      dependsOn: ['st_1', 'st_2'],
      status: 'queued',
      output: '',
      durationMs: 0,
    },
  ];

  const plan = computeExecutionWaves(tasks);
  assert.equal(plan.valid, true);
  assert.equal(plan.waves.length, 2);
  assert.equal(plan.waves[0].length, 2); // st_1 & st_2 run in parallel
  assert.equal(plan.waves[1].length, 1); // st_3 waits for both

  // Cycle detection
  const cyclic = tasks.map((t) =>
    t.id === 'st_1' ? { ...t, dependsOn: ['st_3'] } : t
  );
  const badPlan = computeExecutionWaves(cyclic);
  assert.equal(badPlan.valid, false);
});

test('getRunnableSubTasks unlocks downstream cooperative task only after upstream completes', () => {
  const job: ClusterJob = {
    id: 'job_1',
    title: '跨机协同分析',
    mode: 'cooperative_dag',
    status: 'running',
    createdAt: '2026-12-27T01:00:00.000Z',
    updatedAt: '2026-12-27T01:00:00.000Z',
    finalSummary: '',
    subtasks: [
      {
        id: 'a',
        title: 'A',
        instruction: 'A',
        requiredCapabilities: [],
        targetMachineId: 'pc1',
        targetSlotId: 's1',
        dependsOn: [],
        status: 'completed',
        output: 'done A',
        durationMs: 120,
      },
      {
        id: 'b',
        title: 'B',
        instruction: 'B',
        requiredCapabilities: [],
        targetMachineId: 'pc2',
        targetSlotId: 's2',
        dependsOn: [],
        status: 'running',
        output: '',
        durationMs: 0,
      },
      {
        id: 'c',
        title: 'C',
        instruction: 'C',
        requiredCapabilities: [],
        targetMachineId: 'pc3',
        targetSlotId: 's3',
        dependsOn: ['a', 'b'],
        status: 'queued',
        output: '',
        durationMs: 0,
      },
    ],
  };

  assert.equal(getRunnableSubTasks(job).length, 0);

  job.subtasks[1].status = 'completed';
  const unlocked = getRunnableSubTasks(job);
  assert.equal(unlocked.length, 1);
  assert.equal(unlocked[0].id, 'c');

  const cap = summarizeClusterCapacity([makeMachine()], [job]);
  assert.equal(cap.totalCores, 16);
  assert.equal(cap.totalSlots, 4);
});
