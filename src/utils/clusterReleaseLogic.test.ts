import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyMachineRollback,
  applyReleaseRollout,
  createInitialReleaseLedger,
  normalizeSemver,
  reconcileMachineVersions,
} from './clusterReleaseLogic.ts';

test('reconcileMachineVersions excludes simulated nodes and reports auditable excludedCount', () => {
  const ledger = applyReleaseRollout(createInitialReleaseLedger('1.0.0'), 'v1.1.0', 'Cycle 4');
  const { machines, summary, excludedCount } = reconcileMachineVersions(
    [
      {
        id: 'real_1',
        name: 'KA主力机-RTX3090',
        os: 'windows',
        gpuName: 'RTX 3090',
        connectionType: 'real_lan',
        status: 'online',
        lastHeartbeat: '2026-12-27T12:00:00Z',
        appVersion: '1.1.0',
      },
      {
        id: 'real_2',
        name: '渲染节点-02',
        os: 'windows',
        gpuName: 'RTX 4080',
        connectionType: 'real_lan',
        status: 'online',
        lastHeartbeat: '2026-12-27T12:00:00Z',
        appVersion: '1.0.0',
      },
      {
        id: 'real_3',
        name: '备用机-03',
        os: 'linux',
        gpuName: 'CPU',
        connectionType: 'real_lan',
        status: 'offline',
        lastHeartbeat: '2026-12-27T11:00:00Z',
        appVersion: '1.0.0',
      },
      {
        id: 'sim_1',
        name: '演示节点',
        os: 'macos',
        gpuName: 'Apple M4',
        connectionType: 'simulated',
        status: 'online',
        lastHeartbeat: '2026-12-27T12:00:00Z',
        appVersion: '1.0.0',
      },
    ],
    ledger
  );

  assert.equal(excludedCount, 1);
  assert.equal(summary.excludedCount, 1);
  assert.equal(summary.totalReal, 3);
  assert.equal(summary.synced, 1);
  assert.equal(summary.outdated, 1);
  assert.equal(summary.offline, 1);
  assert.equal(machines.find((m) => m.machineId === 'sim_1'), undefined);
});

test('applyReleaseRollout normalizes leading v prefix and rejects invalid semver', () => {
  assert.equal(normalizeSemver('v1.2.3'), '1.2.3');
  assert.equal(normalizeSemver('1.2.3'), '1.2.3');
  assert.equal(normalizeSemver('not-a-version'), null);

  const ledger = createInitialReleaseLedger('1.0.0');
  const next = applyReleaseRollout(ledger, 'v1.2.0', '归一化测试');
  assert.equal(next.desiredVersion, '1.2.0');

  assert.throws(() => applyReleaseRollout(ledger, 'abc.def', 'bad version'));
  assert.throws(() => applyReleaseRollout(ledger, '', 'empty version'));
});

test('applyMachineRollback records previous stable version and per-machine rolling_back state', () => {
  let ledger = createInitialReleaseLedger('1.0.0');
  ledger = applyReleaseRollout(ledger, '1.2.0', '升级测试');
  assert.equal(ledger.previousStableVersion, '1.0.0');
  assert.equal(ledger.desiredVersion, '1.2.0');

  ledger = applyMachineRollback(ledger, 'real_2', '渲染节点-02', 'SSE 超时');
  assert.equal(ledger.machineOverrides.real_2.targetVersion, '1.0.0');
  assert.equal(ledger.machineOverrides.real_2.status, 'rolling_back');
  assert.equal(ledger.history.length, 2);
  assert.equal(ledger.history[0].action, 'rollback');

  const { summary } = reconcileMachineVersions(
    [
      {
        id: 'real_2',
        name: '渲染节点-02',
        os: 'windows',
        gpuName: 'RTX 4080',
        connectionType: 'real_lan',
        status: 'online',
        lastHeartbeat: '2026-12-27T12:05:00Z',
        appVersion: '1.2.0',
      },
    ],
    ledger
  );
  assert.equal(summary.rollingBack, 1);
});
