import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFanOutSubTasks,
  createDefaultAutopilotRules,
  isAutopilotRuleDue,
  markStaleRealWorkersOffline,
} from './autopilotLogic.ts';
import type { AutopilotRule, LanMachine } from '../types.ts';

function makePc(index: number, overrides: Partial<LanMachine> = {}): LanMachine {
  const id = `pc_${index}`;
  return {
    id,
    name: `PC-${index}`,
    hostname: `pc-${index}.local`,
    lanIp: `192.168.31.${100 + index}`,
    os: 'windows',
    cpuCores: index === 1 ? 32 : 12,
    ramGb: index === 1 ? 64 : 32,
    gpuName: index <= 2 ? 'RTX 3090' : 'Integrated',
    vramGb: index <= 2 ? 24 : 0,
    mode: 'split',
    isolationMode: 'process_sandbox',
    status: 'online',
    connectionType: 'real_lan',
    cpuLoadPct: 12,
    ramLoadPct: 28,
    tags: index <= 2 ? ['gpu', 'windows'] : ['cpu', 'windows'],
    slots: [
      {
        id: `${id}_slot_1`,
        name: `${id}-Slot-1`,
        personaRole: 'Worker',
        boundAgentId: 'agent_cto',
        capabilities: ['cpu'],
        cpuQuota: 6,
        ramQuotaGb: 16,
        vramQuotaGb: index <= 2 ? 12 : 0,
        isolationDir: `/tmp/${id}_1`,
        status: 'idle',
        currentTaskId: '',
        completedCount: 0,
      },
    ],
    lastHeartbeat: '2026-12-27T12:00:00.000Z',
    ...overrides,
  };
}

test('isAutopilotRuleDue evaluates interval and daily_time rules accurately', () => {
  const base: AutopilotRule = createDefaultAutopilotRules()[0];
  assert.equal(isAutopilotRuleDue(base, new Date('2026-12-27T10:00:00.000Z')), false);

  const enabledInterval: AutopilotRule = {
    ...base,
    enabled: true,
    intervalMinutes: 30,
    lastRunAt: '2026-12-27T09:40:00.000Z',
  };
  assert.equal(isAutopilotRuleDue(enabledInterval, new Date('2026-12-27T10:00:00.000Z')), false);
  assert.equal(isAutopilotRuleDue(enabledInterval, new Date('2026-12-27T10:11:00.000Z')), true);

  const daily: AutopilotRule = {
    ...base,
    enabled: true,
    scheduleType: 'daily_time',
    dailyTime: '08:30',
    lastRunAt: '',
  };
  assert.equal(isAutopilotRuleDue(daily, new Date(2026, 11, 27, 8, 29)), false);
  assert.equal(isAutopilotRuleDue(daily, new Date(2026, 11, 27, 8, 30)), true);

  const alreadyRanToday: AutopilotRule = {
    ...daily,
    lastRunAt: new Date(2026, 11, 27, 8, 31).toISOString(),
  };
  assert.equal(isAutopilotRuleDue(alreadyRanToday, new Date(2026, 11, 27, 15, 0)), false);
  assert.equal(isAutopilotRuleDue(alreadyRanToday, new Date(2026, 11, 28, 8, 35)), true);
});

test('buildFanOutSubTasks distributes across 8 PCs in parallel and DAG convergence modes', () => {
  const pcs = Array.from({ length: 8 }, (_, i) => makePc(i + 1));

  const parallel = buildFanOutSubTasks({
    goal: '检查所有机器状态',
    machines: pcs,
    mode: 'isolated_parallel',
    actionType: 'sys_health',
  });
  assert.equal(parallel.length, 8);
  assert.ok(parallel.every((st) => st.dependsOn.length === 0 && st.actionType === 'sys_health'));

  const dag = buildFanOutSubTasks({
    goal: '多机协同调研',
    machines: pcs,
    mode: 'cooperative_dag',
    actionType: 'ai_task',
  });
  assert.equal(dag.length, 9);
  const merge = dag[8];
  assert.equal(merge.targetMachineId, 'pc_1');
  assert.equal(merge.dependsOn.length, 8);

  const gpuOnly = buildFanOutSubTasks({
    goal: '本地 Ollama 批处理',
    machines: pcs,
    targetTags: ['gpu'],
    mode: 'isolated_parallel',
    actionType: 'local_ollama',
  });
  assert.equal(gpuOnly.length, 2);
});

test('markStaleRealWorkersOffline marks only stale real_lan workers offline', () => {
  const nowMs = Date.parse('2026-12-27T12:01:00.000Z');
  const pcs = [
    makePc(1, { connectionType: 'real_lan', lastHeartbeat: '2026-12-27T12:00:50.000Z' }),
    makePc(2, { connectionType: 'real_lan', lastHeartbeat: '2026-12-27T12:00:10.000Z' }),
    makePc(3, { connectionType: 'simulated', lastHeartbeat: '2026-12-27T10:00:00.000Z' }),
  ];

  const changed = markStaleRealWorkersOffline(pcs, nowMs, 35_000);
  assert.equal(changed, 1);
  assert.equal(pcs[0].status, 'online');
  assert.equal(pcs[1].status, 'offline');
  assert.equal(pcs[2].status, 'online');
});
