import type { LanMachine } from '../types';

export type MachineReleaseStatus = 'synced' | 'outdated' | 'rolling_back' | 'offline';

export interface ClusterReleaseAuditEntry {
  id: string;
  action: 'deploy' | 'rollback';
  targetVersion: string;
  previousVersion: string;
  machineId?: string;
  machineName?: string;
  note: string;
  timestamp: string;
}

export interface ClusterReleaseLedger {
  masterVersion: string;
  desiredVersion: string;
  previousStableVersion: string;
  machineOverrides: Record<
    string,
    {
      targetVersion: string;
      status: 'rolling_back' | 'rolled_back';
      updatedAt: string;
    }
  >;
  history: ClusterReleaseAuditEntry[];
}

export interface ReconciledMachineRelease {
  machineId: string;
  machineName: string;
  os: LanMachine['os'];
  gpuName: string;
  currentVersion: string;
  desiredVersion: string;
  status: MachineReleaseStatus;
  lastHeartbeat: string;
}

export interface ClusterReleaseSummary {
  totalReal: number;
  synced: number;
  outdated: number;
  rollingBack: number;
  offline: number;
  excludedCount: number;
}

const SEMVER_RE = /^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/;

export function normalizeSemver(raw: string): string | null {
  const match = (raw || '').trim().match(SEMVER_RE);
  return match ? match[1] : null;
}

export function createInitialReleaseLedger(masterVersion = '1.0.0'): ClusterReleaseLedger {
  const clean = normalizeSemver(masterVersion) || '1.0.0';
  return {
    masterVersion: clean,
    desiredVersion: clean,
    previousStableVersion: clean,
    machineOverrides: {},
    history: [],
  };
}

export function reconcileMachineVersions(
  machines: Pick<LanMachine, 'id' | 'name' | 'os' | 'gpuName' | 'connectionType' | 'status' | 'lastHeartbeat' | 'appVersion'>[],
  ledger: ClusterReleaseLedger
): {
  machines: ReconciledMachineRelease[];
  summary: ClusterReleaseSummary;
  excludedCount: number;
} {
  // Strictly isolate real_lan nodes from simulated demo nodes and expose auditable excludedCount
  const realMachines = machines.filter((m) => m.connectionType === 'real_lan');
  const excludedCount = machines.length - realMachines.length;
  const summary: ClusterReleaseSummary = {
    totalReal: realMachines.length,
    synced: 0,
    outdated: 0,
    rollingBack: 0,
    offline: 0,
    excludedCount,
  };

  const reconciled: ReconciledMachineRelease[] = realMachines.map((m) => {
    const currentVersion = normalizeSemver(m.appVersion || ledger.masterVersion || '1.0.0') || ledger.masterVersion;
    const override = ledger.machineOverrides[m.id];
    const desired = normalizeSemver(override?.targetVersion || ledger.desiredVersion) || ledger.desiredVersion;
    let status: MachineReleaseStatus;

    if (m.status === 'offline') {
      status = 'offline';
      summary.offline += 1;
    } else if (override?.status === 'rolling_back') {
      status = 'rolling_back';
      summary.rollingBack += 1;
    } else if (currentVersion === desired) {
      status = 'synced';
      summary.synced += 1;
    } else {
      status = 'outdated';
      summary.outdated += 1;
    }

    return {
      machineId: m.id,
      machineName: m.name,
      os: m.os,
      gpuName: m.gpuName,
      currentVersion,
      desiredVersion: desired,
      status,
      lastHeartbeat: m.lastHeartbeat,
    };
  });

  return { machines: reconciled, summary, excludedCount };
}

export function applyReleaseRollout(
  ledger: ClusterReleaseLedger,
  targetVersion: string,
  note = '',
  nowIso = new Date().toISOString()
): ClusterReleaseLedger {
  const cleanTarget = normalizeSemver(targetVersion);
  if (!cleanTarget) {
    throw new Error(`版本号格式不合法（需为 X.Y.Z，例如 1.0.0）：${targetVersion}`);
  }
  const previous = ledger.desiredVersion;
  const entry: ClusterReleaseAuditEntry = {
    id: `rel_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    action: 'deploy',
    targetVersion: cleanTarget,
    previousVersion: previous,
    note: note.trim() || `发起全量版本对账至 v${cleanTarget}`,
    timestamp: nowIso,
  };
  return {
    ...ledger,
    previousStableVersion: previous !== cleanTarget ? previous : ledger.previousStableVersion,
    desiredVersion: cleanTarget,
    machineOverrides: {},
    history: [entry, ...ledger.history].slice(0, 30),
  };
}

export function applyMachineRollback(
  ledger: ClusterReleaseLedger,
  machineId: string | null,
  machineName: string,
  reason = '',
  nowIso = new Date().toISOString()
): ClusterReleaseLedger {
  const rollbackTarget = normalizeSemver(ledger.previousStableVersion || ledger.masterVersion) || ledger.masterVersion;
  const entry: ClusterReleaseAuditEntry = {
    id: `rb_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    action: 'rollback',
    targetVersion: rollbackTarget,
    previousVersion: ledger.desiredVersion,
    machineId: machineId || undefined,
    machineName,
    note: reason.trim() || `紧急回滚至上一稳定版 v${rollbackTarget}`,
    timestamp: nowIso,
  };

  if (!machineId) {
    return {
      ...ledger,
      desiredVersion: rollbackTarget,
      machineOverrides: {},
      history: [entry, ...ledger.history].slice(0, 30),
    };
  }

  return {
    ...ledger,
    machineOverrides: {
      ...ledger.machineOverrides,
      [machineId]: {
        targetVersion: rollbackTarget,
        status: 'rolling_back',
        updatedAt: nowIso,
      },
    },
    history: [entry, ...ledger.history].slice(0, 30),
  };
}
