import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  BookmarkPlus,
  Check,
  Copy,
  Cpu,
  Download,
  Eye,
  EyeOff,
  HardDrive,
  Laptop,
  Layers,
  Monitor,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Server,
  Shield,
  Sparkles,
  Terminal,
  Trash2,
  Zap,
} from 'lucide-react';
import type {
  AgentConfig,
  ClusterJob,
  ClusterJobMode,
  ClusterNodeMode,
  IsolationMode,
  LanMachine,
  MachineOs,
  Note,
} from '../types';
import {
  addClusterMachine,
  createClusterJob,
  deleteClusterMachine,
  fetchClusterState,
  requestAiClusterPlan,
  runClusterJob,
  updateClusterMachine,
} from '../lib/apiClient';
import {
  calculateSlotAllocation,
  computeExecutionWaves,
  summarizeClusterCapacity,
} from '../utils/clusterLogic';
import {
  generateGoWorkerScript,
  generateNodeWorkerScript,
} from '../lib/clusterDaemonTemplates';
import { AgentAvatar } from './AgentAvatar';
import { MarkdownView } from './MarkdownView';

interface ClusterViewProps {
  agents: AgentConfig[];
  onSaveAsNote: (draft: Omit<Note, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>) => Promise<Note>;
}

const ISOLATION_LABELS: Record<IsolationMode, string> = {
  process_sandbox: '进程沙箱隔离',
  container_cgroup: '容器 cgroup 隔离',
  vm_isolated: '轻量虚拟机隔离',
};

const OS_LABELS: Record<MachineOs, string> = {
  windows: 'Windows',
  macos: 'macOS',
  linux: 'Linux',
};

const MODE_LABELS: Record<ClusterNodeMode, string> = {
  unified: '全核聚合（单个体满载）',
  split: '多体分化（并行隔离）',
  specialized: '专精分化（按技能锁定）',
};

interface SubTaskDraft {
  id: string;
  title: string;
  instruction: string;
  requiredCapabilities: string;
  targetMachineId: string;
  targetSlotId: string;
  dependsOn: string[];
}

export function ClusterView({ agents, onSaveAsNote }: ClusterViewProps) {
  const [subTab, setSubTab] = useState<'nodes' | 'dispatch' | 'daemon'>('nodes');
  const [machines, setMachines] = useState<LanMachine[]>([]);
  const [jobs, setJobs] = useState<ClusterJob[]>([]);
  const [pairingToken, setPairingToken] = useState('');
  const [tokenConfiguredViaEnv, setTokenConfiguredViaEnv] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Add Machine Form
  const [showAddMachine, setShowAddMachine] = useState(false);
  const [newName, setNewName] = useState('');
  const [newIp, setNewIp] = useState('192.168.1.118');
  const [newOs, setNewOs] = useState<MachineOs>('windows');
  const [newCores, setNewCores] = useState(12);
  const [newRam, setNewRam] = useState(32);
  const [newGpu, setNewGpu] = useState('RTX 4070');
  const [newVram, setNewVram] = useState(12);
  const [newMode, setNewMode] = useState<ClusterNodeMode>('split');
  const [newIso, setNewIso] = useState<IsolationMode>('process_sandbox');
  const [newSlotCount, setNewSlotCount] = useState(3);
  const [newTags, setNewTags] = useState('gpu, python, build');
  const [busyMachineId, setBusyMachineId] = useState<string | null>(null);

  // Dispatch / AI Orchestrator Form
  const [goalInput, setGoalInput] = useState('');
  const [jobMode, setJobMode] = useState<ClusterJobMode>('cooperative_dag');
  const [jobTitle, setJobTitle] = useState('');
  const [subtaskDrafts, setSubtaskDrafts] = useState<SubTaskDraft[]>([]);
  const [planning, setPlanning] = useState(false);
  const [creatingJob, setCreatingJob] = useState(false);
  const [runningJobId, setRunningJobId] = useState<string | null>(null);

  // Daemon Script Generator
  const [daemonLang, setDaemonLang] = useState<'go' | 'node'>('go');
  const [daemonName, setDaemonName] = useState('书房主力电脑');
  const [daemonSlots, setDaemonSlots] = useState(4);
  const [daemonTags, setDaemonTags] = useState('gpu, python, go');
  const [showToken, setShowToken] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const flashToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 3200);
  };

  const refreshState = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const data = await fetchClusterState();
      setMachines(data.machines);
      setJobs(data.jobs);
      setPairingToken(data.pairingToken);
      setTokenConfiguredViaEnv(data.tokenConfiguredViaEnv);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载局域网集群状态失败。');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshState(false);
    const timer = window.setInterval(() => {
      void refreshState(true);
    }, 10000);
    return () => window.clearInterval(timer);
  }, [refreshState]);

  const capacity = useMemo(() => summarizeClusterCapacity(machines, jobs), [machines, jobs]);

  const agentById = useMemo(() => {
    const map = new Map<string, AgentConfig>();
    for (const a of agents) map.set(a.id, a);
    return map;
  }, [agents]);

  const handleAddMachine = async (e: FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) {
      setError('请输入局域网电脑名称。');
      return;
    }
    setError(null);
    try {
      const { machine } = await addClusterMachine({
        name: newName.trim(),
        hostname: `${newName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'lan-pc'}.local`,
        lanIp: newIp.trim() || '192.168.1.120',
        os: newOs,
        cpuCores: Number(newCores) || 8,
        ramGb: Number(newRam) || 16,
        gpuName: newGpu.trim() || 'Integrated GPU',
        vramGb: Number(newVram) || 0,
        mode: newMode,
        isolationMode: newIso,
        slotCount: newMode === 'unified' ? 1 : Number(newSlotCount) || 2,
        tags: newTags
          .split(/[,，\s]+/)
          .map((t) => t.trim())
          .filter(Boolean),
      });
      setMachines((prev) => [machine, ...prev]);
      setNewName('');
      setShowAddMachine(false);
      flashToast(`已接入电脑「${machine.name}」，并自动分化为 ${machine.slots.length} 个独立个体`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '新增电脑节点失败。');
    }
  };

  const handleScaleMachine = async (
    machineId: string,
    patch: Parameters<typeof updateClusterMachine>[1]
  ) => {
    setBusyMachineId(machineId);
    setError(null);
    try {
      const { machine } = await updateClusterMachine(machineId, patch);
      setMachines((prev) => prev.map((m) => (m.id === machine.id ? machine : m)));
      flashToast(`已更新「${machine.name}」：当前 ${machine.slots.length} 个隔离个体`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '调整节点配置失败。');
    } finally {
      setBusyMachineId(null);
    }
  };

  const handleDeleteMachine = async (machine: LanMachine) => {
    setBusyMachineId(machine.id);
    try {
      await deleteClusterMachine(machine.id);
      setMachines((prev) => prev.filter((m) => m.id !== machine.id));
      flashToast(`已移除局域网节点「${machine.name}」`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '移除节点失败。');
    } finally {
      setBusyMachineId(null);
    }
  };

  const handleAiPlan = async () => {
    if (!goalInput.trim()) {
      setError('请先输入需要多台电脑协同或并行执行的目标。');
      return;
    }
    setPlanning(true);
    setError(null);
    try {
      const plan = await requestAiClusterPlan({ goal: goalInput.trim(), mode: jobMode });
      setJobTitle(plan.title);
      setSubtaskDrafts(
        plan.subtasks.map((st) => ({
          id: st.id,
          title: st.title,
          instruction: st.instruction,
          requiredCapabilities: st.requiredCapabilities.join(', '),
          targetMachineId: st.targetMachineId,
          targetSlotId: st.targetSlotId,
          dependsOn: st.dependsOn,
        }))
      );
      flashToast(`Blueberry 已完成多机拆解：共 ${plan.subtasks.length} 个独立/协作子任务`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '智能编排失败，请重试。');
    } finally {
      setPlanning(false);
    }
  };

  const addManualSubTask = () => {
    const firstMachine = machines[0];
    const firstSlot = firstMachine?.slots[0];
    setSubtaskDrafts((prev) => [
      ...prev,
      {
        id: `st_${prev.length + 1}`,
        title: `子任务 #${prev.length + 1}`,
        instruction: '',
        requiredCapabilities: 'cpu',
        targetMachineId: firstMachine?.id || '',
        targetSlotId: firstSlot?.id || '',
        dependsOn: [],
      },
    ]);
  };

  const handleCreateJob = async (e: FormEvent) => {
    e.preventDefault();
    if (!jobTitle.trim() || subtaskDrafts.length === 0) {
      setError('请填写任务总标题，并至少添加 1 个子任务（或点击 AI 智能拆解）。');
      return;
    }
    setCreatingJob(true);
    setError(null);
    try {
      const { job } = await createClusterJob({
        title: jobTitle.trim(),
        mode: jobMode,
        subtasks: subtaskDrafts.map((st) => ({
          id: st.id,
          title: st.title.trim() || st.id,
          instruction: st.instruction.trim() || st.title.trim(),
          requiredCapabilities: st.requiredCapabilities
            .split(/[,，\s]+/)
            .map((c) => c.trim())
            .filter(Boolean),
          targetMachineId: st.targetMachineId,
          targetSlotId: st.targetSlotId,
          dependsOn: jobMode === 'isolated_parallel' ? [] : st.dependsOn,
        })),
      });
      setJobs((prev) => [job, ...prev]);
      setJobTitle('');
      setGoalInput('');
      setSubtaskDrafts([]);
      flashToast(`多机任务「${job.title}」已下发到集群队列`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建多机任务失败。');
    } finally {
      setCreatingJob(false);
    }
  };

  const handleRunJob = async (jobId: string) => {
    setRunningJobId(jobId);
    setError(null);
    try {
      const { job } = await runClusterJob(jobId);
      setJobs((prev) => prev.map((j) => (j.id === job.id ? job : j)));
      await refreshState(true);
      flashToast(
        job.status === 'completed'
          ? `跨机任务「${job.title}」全部波次执行完成`
          : `任务已推送至真实局域网节点，等待本地工作进程回报`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : '调度执行失败。');
    } finally {
      setRunningJobId(null);
    }
  };

  const controlPlaneUrl =
    typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';

  const generatedScript = useMemo(() => {
    const tags = daemonTags
      .split(/[,，\s]+/)
      .map((t) => t.trim())
      .filter(Boolean);
    return daemonLang === 'go'
      ? generateGoWorkerScript({
          controlPlaneUrl,
          machineName: daemonName,
          slots: daemonSlots,
          tags,
        })
      : generateNodeWorkerScript({
          controlPlaneUrl,
          machineName: daemonName,
          slots: daemonSlots,
          tags,
        });
  }, [controlPlaneUrl, daemonLang, daemonName, daemonSlots, daemonTags]);

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      setError('浏览器剪贴板受限，请手动全选复制。');
    }
  };

  const handleDownloadScript = () => {
    const filename = daemonLang === 'go' ? 'lemon-worker.go' : 'lemon-worker.mjs';
    const blob = new Blob([generatedScript], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    flashToast(`已下载局域网节点守护程序：${filename}`);
  };

  const newMachinePreviewQuota = useMemo(
    () =>
      calculateSlotAllocation({
        cpuCores: newCores,
        ramGb: newRam,
        vramGb: newVram,
        slotCount: newSlotCount,
        mode: newMode,
      }),
    [newCores, newRam, newVram, newSlotCount, newMode]
  );

  return (
    <div className="space-y-5">
      {/* Top Control Header & KPI Strip */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <Cpu className="w-5 h-5 text-[#2563EB]" />
              <h2 className="text-lg font-semibold text-slate-900">局域网多机算力集群与个体分化</h2>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              统一调度局域网内所有电脑：单机可动态分化为多个隔离个体互不干扰，也能跨机接力协作保持满载性能输出。
            </p>
          </div>

          <div className="grid grid-cols-3 w-full lg:w-auto lg:inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0">
            <button
              type="button"
              onClick={() => setSubTab('nodes')}
              className={`inline-flex items-center justify-center gap-1.5 px-2 sm:px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                subTab === 'nodes' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Monitor className="w-3.5 h-3.5 shrink-0" />
              <span className="sm:hidden">节点({machines.length})</span>
              <span className="hidden sm:inline">电脑节点（{machines.length}）</span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('dispatch')}
              className={`inline-flex items-center justify-center gap-1.5 px-2 sm:px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                subTab === 'dispatch' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Layers className="w-3.5 h-3.5 shrink-0" />
              <span className="sm:hidden">编排({jobs.length})</span>
              <span className="hidden sm:inline">跨机编排（{jobs.length}）</span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('daemon')}
              className={`inline-flex items-center justify-center gap-1.5 px-2 sm:px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                subTab === 'daemon' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Terminal className="w-3.5 h-3.5 shrink-0" />
              <span className="sm:hidden">接入脚本</span>
              <span className="hidden sm:inline">局域网接入脚本</span>
            </button>
          </div>
        </div>

        {/* 4-column Cluster Capacity Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-4 border-t border-slate-100">
          <div className="p-3.5 rounded-lg bg-[#F8FAFC] border border-slate-100">
            <p className="text-xs text-slate-500">在线电脑 / 真实接入</p>
            <p className="text-xl font-semibold text-slate-900 tabular-nums mt-1">
              {capacity.onlineMachines}
              <span className="text-xs font-normal text-slate-500 ml-1.5">
                （实机 {capacity.realConnectedMachines}）
              </span>
            </p>
          </div>
          <div className="p-3.5 rounded-lg bg-[#F8FAFC] border border-slate-100">
            <p className="text-xs text-slate-500">已分化独立工作个体</p>
            <p className="text-xl font-semibold text-slate-900 tabular-nums mt-1">
              {capacity.activeSlots} / {capacity.totalSlots}
            </p>
          </div>
          <div className="p-3.5 rounded-lg bg-[#F8FAFC] border border-slate-100">
            <p className="text-xs text-slate-500">聚合算力池</p>
            <p className="text-xl font-semibold text-slate-900 tabular-nums font-mono mt-1">
              {capacity.totalCores}C · {capacity.totalRamGb}G
            </p>
          </div>
          <div className="p-3.5 rounded-lg bg-[#F8FAFC] border border-slate-100">
            <p className="text-xs text-slate-500">显存池 / 已完结协作</p>
            <p className="text-xl font-semibold text-slate-900 tabular-nums font-mono mt-1">
              {capacity.totalVramGb}G · {capacity.completedJobs}项
            </p>
          </div>
        </div>
      </section>

      {toast && (
        <div
          role="status"
          className="px-4 py-2.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl"
        >
          {toast}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="px-4 py-2.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-xl"
        >
          {error}
        </div>
      )}

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
          正在读取局域网集群拓扑与个体状态...
        </div>
      ) : (
        <>
          {/* TAB 1: LAN MACHINES & DYNAMIC DIFFERENTIATION */}
          {subTab === 'nodes' && (
            <section className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <Shield className="w-4 h-4 text-[#2563EB]" />
                  <span>每台电脑的分化个体均拥有独立工作沙箱与核数配额，互不阻塞、独立容错。</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void refreshState(false)}
                    className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    刷新状态
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAddMachine((v) => !v)}
                    className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    接入局域网电脑
                  </button>
                </div>
              </div>

              {showAddMachine && (
                <form
                  onSubmit={handleAddMachine}
                  className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
                >
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-slate-900">登记局域网电脑并设置分化策略</h3>
                    <button
                      type="button"
                      onClick={() => setShowAddMachine(false)}
                      className="text-xs text-slate-500 hover:text-slate-900"
                    >
                      取消
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                    <div>
                      <label htmlFor="pc-name" className="block text-xs text-slate-600 mb-1">
                        电脑名称
                      </label>
                      <input
                        id="pc-name"
                        type="text"
                        value={newName}
                        onChange={(e) => setNewName(e.target.value)}
                        placeholder="例如：客厅主机 / 工作站 B"
                        className="w-full min-h-[40px] px-3 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg"
                      />
                    </div>
                    <div>
                      <label htmlFor="pc-ip" className="block text-xs text-slate-600 mb-1">
                        局域网 IP
                      </label>
                      <input
                        id="pc-ip"
                        type="text"
                        value={newIp}
                        onChange={(e) => setNewIp(e.target.value)}
                        placeholder="192.168.1.118"
                        className="w-full min-h-[40px] px-3 py-2 text-sm font-mono bg-[#F8FAFC] border border-slate-200 rounded-lg"
                      />
                    </div>
                    <div>
                      <label htmlFor="pc-os" className="block text-xs text-slate-600 mb-1">
                        操作系统
                      </label>
                      <select
                        id="pc-os"
                        value={newOs}
                        onChange={(e) => setNewOs(e.target.value as MachineOs)}
                        className="w-full min-h-[40px] px-3 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg"
                      >
                        <option value="windows">Windows</option>
                        <option value="macos">macOS</option>
                        <option value="linux">Linux</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="pc-iso" className="block text-xs text-slate-600 mb-1">
                        隔离层级
                      </label>
                      <select
                        id="pc-iso"
                        value={newIso}
                        onChange={(e) => setNewIso(e.target.value as IsolationMode)}
                        className="w-full min-h-[40px] px-3 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg"
                      >
                        <option value="process_sandbox">进程沙箱隔离</option>
                        <option value="container_cgroup">容器 cgroup 隔离</option>
                        <option value="vm_isolated">轻量虚拟机隔离</option>
                      </select>
                    </div>

                    <div>
                      <label htmlFor="pc-cores" className="block text-xs text-slate-600 mb-1">
                        CPU 核数
                      </label>
                      <input
                        id="pc-cores"
                        type="number"
                        min={1}
                        max={256}
                        value={newCores}
                        onChange={(e) => setNewCores(Number(e.target.value))}
                        className="w-full min-h-[40px] px-3 py-2 text-sm font-mono bg-[#F8FAFC] border border-slate-200 rounded-lg"
                      />
                    </div>
                    <div>
                      <label htmlFor="pc-ram" className="block text-xs text-slate-600 mb-1">
                        内存（GB）
                      </label>
                      <input
                        id="pc-ram"
                        type="number"
                        min={2}
                        max={2048}
                        value={newRam}
                        onChange={(e) => setNewRam(Number(e.target.value))}
                        className="w-full min-h-[40px] px-3 py-2 text-sm font-mono bg-[#F8FAFC] border border-slate-200 rounded-lg"
                      />
                    </div>
                    <div>
                      <label htmlFor="pc-gpu" className="block text-xs text-slate-600 mb-1">
                        显卡型号 / 显存（GB）
                      </label>
                      <div className="flex gap-2">
                        <input
                          id="pc-gpu"
                          type="text"
                          value={newGpu}
                          onChange={(e) => setNewGpu(e.target.value)}
                          placeholder="RTX 4070"
                          className="flex-1 min-w-0 min-h-[40px] px-2.5 py-2 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg"
                        />
                        <input
                          aria-label="显存 GB"
                          type="number"
                          min={0}
                          max={512}
                          value={newVram}
                          onChange={(e) => setNewVram(Number(e.target.value))}
                          className="w-16 min-h-[40px] px-2 py-2 text-xs font-mono bg-[#F8FAFC] border border-slate-200 rounded-lg"
                        />
                      </div>
                    </div>
                    <div>
                      <label htmlFor="pc-mode" className="block text-xs text-slate-600 mb-1">
                        分化模式与个体数
                      </label>
                      <div className="flex gap-2">
                        <select
                          id="pc-mode"
                          value={newMode}
                          onChange={(e) => setNewMode(e.target.value as ClusterNodeMode)}
                          className="flex-1 min-w-0 min-h-[40px] px-2 py-2 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg"
                        >
                          <option value="split">多体分化</option>
                          <option value="unified">全核聚合</option>
                          <option value="specialized">专精分化</option>
                        </select>
                        {newMode !== 'unified' && (
                          <input
                            aria-label="分化个体数"
                            type="number"
                            min={1}
                            max={12}
                            value={newSlotCount}
                            onChange={(e) => setNewSlotCount(Number(e.target.value))}
                            className="w-14 min-h-[40px] px-2 py-2 text-xs font-mono bg-[#F8FAFC] border border-slate-200 rounded-lg"
                          />
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-100">
                    <div className="text-xs text-slate-600">
                      自动配额预览：每个独立个体分配{' '}
                      <span className="font-mono font-semibold text-slate-900">
                        {newMachinePreviewQuota.cpuCoresPerSlot} 核 / {newMachinePreviewQuota.ramGbPerSlot}GB RAM
                        {newMachinePreviewQuota.vramGbPerSlot > 0
                          ? ` / ${newMachinePreviewQuota.vramGbPerSlot}GB VRAM`
                          : ''}
                      </span>{' '}
                      · 算力利用率{' '}
                      <span className="font-mono font-semibold text-[#2563EB]">
                        {newMachinePreviewQuota.utilizationScore}%
                      </span>
                      {newMachinePreviewQuota.oversubscribed && (
                        <span className="ml-2 text-amber-700 font-medium">（分化过多，建议减少个体数）</span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <input
                        aria-label="能力标签"
                        type="text"
                        value={newTags}
                        onChange={(e) => setNewTags(e.target.value)}
                        placeholder="能力标签，逗号分隔"
                        className="w-40 min-h-[38px] px-2.5 py-1.5 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg"
                      />
                      <button
                        type="submit"
                        className="min-h-[38px] px-4 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap"
                      >
                        加入集群
                      </button>
                    </div>
                  </div>
                </form>
              )}

              {/* Machine Cards */}
              <div className="space-y-4">
                {machines.map((machine) => {
                  const quota = calculateSlotAllocation({
                    cpuCores: machine.cpuCores,
                    ramGb: machine.ramGb,
                    vramGb: machine.vramGb,
                    slotCount: machine.slots.length,
                    mode: machine.mode,
                  });
                  const isBusy = busyMachineId === machine.id;
                  const MachineIcon = machine.os === 'macos' ? Laptop : machine.vramGb > 0 ? Monitor : Server;

                  return (
                    <article
                      key={machine.id}
                      className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
                    >
                      {/* Machine Top Header */}
                      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
                        <div className="flex items-start gap-3 min-w-0">
                          <div className="w-10 h-10 rounded-lg bg-[#F8FAFC] border border-slate-200 flex items-center justify-center shrink-0">
                            <MachineIcon className="w-5 h-5 text-slate-700" />
                          </div>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="text-sm font-semibold text-slate-900">{machine.name}</h3>
                              <span
                                className={`text-[11px] font-medium px-2 py-0.5 rounded-md ${
                                  machine.connectionType === 'real_lan'
                                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                    : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                {machine.connectionType === 'real_lan' ? '真实局域网实机' : '拓扑节点'}
                              </span>
                              <span className="text-xs font-mono text-slate-400">
                                {machine.lanIp} · {OS_LABELS[machine.os]}
                              </span>
                            </div>
                            <p className="text-xs text-slate-500 mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono">
                              <span>{machine.cpuCores} 核 CPU</span>
                              <span>{machine.ramGb}GB RAM</span>
                              <span>
                                {machine.gpuName}
                                {machine.vramGb > 0 ? ` (${machine.vramGb}G)` : ''}
                              </span>
                              <span className="font-sans text-[#2563EB]">
                                性能输出率 {quota.utilizationScore}%
                              </span>
                            </p>
                          </div>
                        </div>

                        {/* Dynamic Differentiation & Isolation Controls */}
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-lg">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                void handleScaleMachine(machine.id, { mode: 'unified', slotCount: 1 })
                              }
                              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                                machine.mode === 'unified'
                                  ? 'bg-white text-slate-900 shadow-xs'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              全核聚合
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                void handleScaleMachine(machine.id, {
                                  mode: 'split',
                                  slotCount: Math.max(2, machine.slots.length),
                                })
                              }
                              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                                machine.mode !== 'unified'
                                  ? 'bg-white text-slate-900 shadow-xs'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              多体分化
                            </button>
                          </div>

                          {machine.mode !== 'unified' && (
                            <div className="inline-flex items-center gap-1 bg-[#F8FAFC] border border-slate-200 rounded-lg px-2 py-1">
                              <span className="text-[11px] text-slate-500">分化体:</span>
                              {[2, 3, 4, 6].map((cnt) => (
                                <button
                                  key={cnt}
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    void handleScaleMachine(machine.id, { mode: 'split', slotCount: cnt })
                                  }
                                  className={`w-6 h-6 text-xs font-mono font-medium rounded transition-colors ${
                                    machine.slots.length === cnt
                                      ? 'bg-slate-900 text-white'
                                      : 'text-slate-600 hover:bg-slate-200'
                                  }`}
                                >
                                  {cnt}
                                </button>
                              ))}
                            </div>
                          )}

                          <select
                            aria-label={`${machine.name} 隔离模式`}
                            value={machine.isolationMode}
                            disabled={isBusy}
                            onChange={(e) =>
                              void handleScaleMachine(machine.id, {
                                isolationMode: e.target.value as IsolationMode,
                              })
                            }
                            className="min-h-[34px] px-2.5 py-1 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg text-slate-700"
                          >
                            {Object.entries(ISOLATION_LABELS).map(([k, label]) => (
                              <option key={k} value={k}>
                                {label}
                              </option>
                            ))}
                          </select>

                          {machines.length > 1 && (
                            <button
                              type="button"
                              aria-label={`移除节点 ${machine.name}`}
                              disabled={isBusy}
                              onClick={() => void handleDeleteMachine(machine)}
                              className="min-w-[34px] min-h-[34px] flex items-center justify-center text-slate-400 hover:text-red-600 border border-slate-200 rounded-lg hover:bg-red-50 transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Differentiated Isolated Worker Slots */}
                      <div className="pt-3 border-t border-slate-100">
                        <div className="flex items-center justify-between mb-2.5">
                          <span className="text-xs font-medium text-slate-600">
                            {MODE_LABELS[machine.mode]} · 共 {machine.slots.length} 个独立沙箱个体（互不抢占资源）
                          </span>
                          <span className="text-[11px] font-mono text-slate-400">
                            CPU {machine.cpuLoadPct}% · RAM {machine.ramLoadPct}%
                          </span>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
                          {machine.slots.map((slot) => {
                            const boundAgent = agentById.get(slot.boundAgentId);
                            const paused = slot.status === 'paused';
                            return (
                              <div
                                key={slot.id}
                                className={`p-3.5 rounded-lg border transition-colors space-y-2.5 ${
                                  paused
                                    ? 'bg-slate-50 border-slate-200 opacity-70'
                                    : slot.status === 'busy'
                                      ? 'bg-[#EFF6FF] border-[#BFDBFE]'
                                      : 'bg-[#F8FAFC] border-slate-200'
                                }`}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="flex items-center gap-2 min-w-0">
                                    {boundAgent && (
                                      <AgentAvatar
                                        src={boundAgent.avatar}
                                        name={boundAgent.name}
                                        size="sm"
                                      />
                                    )}
                                    <div className="min-w-0">
                                      <p className="text-xs font-semibold text-slate-900 truncate">
                                        {slot.name}
                                      </p>
                                      <p className="text-[11px] text-slate-500 truncate">
                                        {slot.personaRole}
                                      </p>
                                    </div>
                                  </div>
                                  <button
                                    type="button"
                                    aria-label={paused ? `恢复个体 ${slot.name}` : `暂停个体 ${slot.name}`}
                                    disabled={isBusy}
                                    onClick={() =>
                                      void handleScaleMachine(machine.id, {
                                        slotPatch: {
                                          slotId: slot.id,
                                          status: paused ? 'idle' : 'paused',
                                        },
                                      })
                                    }
                                    className="p-1.5 text-slate-500 hover:text-slate-900 bg-white border border-slate-200 rounded-md shrink-0"
                                  >
                                    {paused ? (
                                      <Play className="w-3 h-3" />
                                    ) : (
                                      <Pause className="w-3 h-3" />
                                    )}
                                  </button>
                                </div>

                                <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono text-slate-600">
                                  <span className="px-1.5 py-0.5 bg-white border border-slate-200 rounded">
                                    {slot.cpuQuota}C
                                  </span>
                                  <span className="px-1.5 py-0.5 bg-white border border-slate-200 rounded">
                                    {slot.ramQuotaGb}G
                                  </span>
                                  {slot.vramQuotaGb > 0 && (
                                    <span className="px-1.5 py-0.5 bg-white border border-slate-200 rounded text-[#2563EB]">
                                      VRAM {slot.vramQuotaGb}G
                                    </span>
                                  )}
                                  <span className="ml-auto text-slate-400">
                                    完成 {slot.completedCount}
                                  </span>
                                </div>

                                <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/70">
                                  <select
                                    aria-label={`绑定 ${slot.name} 的水果智能体`}
                                    value={slot.boundAgentId}
                                    disabled={isBusy}
                                    onChange={(e) =>
                                      void handleScaleMachine(machine.id, {
                                        slotPatch: {
                                          slotId: slot.id,
                                          boundAgentId: e.target.value,
                                        },
                                      })
                                    }
                                    className="flex-1 min-w-0 text-[11px] bg-white border border-slate-200 rounded px-2 py-1 text-slate-700"
                                  >
                                    <option value="">未绑定智能体</option>
                                    {agents.map((a) => (
                                      <option key={a.id} value={a.id}>
                                        由 {a.name} 驱动
                                      </option>
                                    ))}
                                  </select>
                                  <span className="text-[10px] font-mono text-slate-400 truncate max-w-[96px]">
                                    {slot.capabilities.slice(0, 2).join('/')}
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          {/* TAB 2: COOPERATIVE & ISOLATED PARALLEL DISPATCH */}
          {subTab === 'dispatch' && (
            <section className="space-y-5">
              {/* Smart Multi-Machine Orchestrator Composer */}
              <form
                onSubmit={handleCreateJob}
                className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">新建多机任务编排</h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      支持「多机独立并行（各自执行互不干扰）」与「跨机接力协作 DAG（先分机并行再汇聚交付）」。
                    </p>
                  </div>
                  <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg self-start">
                    <button
                      type="button"
                      onClick={() => setJobMode('cooperative_dag')}
                      className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        jobMode === 'cooperative_dag'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600'
                      }`}
                    >
                      跨机接力协作
                    </button>
                    <button
                      type="button"
                      onClick={() => setJobMode('isolated_parallel')}
                      className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        jobMode === 'isolated_parallel'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600'
                      }`}
                    >
                      多机独立并行
                    </button>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    aria-label="多机协同目标"
                    type="text"
                    value={goalInput}
                    onChange={(e) => setGoalInput(e.target.value)}
                    placeholder="输入大目标，例如：让台式机跑模型分析、Mac Mini 整理代码与笔记、笔记本汇总最终发布方案..."
                    className="flex-1 min-h-[42px] px-3.5 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
                  />
                  <button
                    type="button"
                    disabled={planning}
                    onClick={() => void handleAiPlan()}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-4 py-2 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg whitespace-nowrap disabled:opacity-50"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {planning ? 'Blueberry 拆解中...' : 'Blueberry 智能拆解编排'}
                  </button>
                </div>

                {/* Editable Subtasks */}
                {(subtaskDrafts.length > 0 || jobTitle) && (
                  <div className="space-y-3 pt-3 border-t border-slate-100">
                    <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                      <input
                        aria-label="任务总标题"
                        type="text"
                        value={jobTitle}
                        onChange={(e) => setJobTitle(e.target.value)}
                        placeholder="任务总标题"
                        className="flex-1 min-h-[38px] px-3 py-1.5 text-sm font-medium bg-[#F8FAFC] border border-slate-200 rounded-lg"
                      />
                      <button
                        type="button"
                        onClick={addManualSubTask}
                        className="inline-flex items-center justify-center gap-1 min-h-[38px] px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        追加子任务
                      </button>
                    </div>

                    <div className="space-y-2.5">
                      {subtaskDrafts.map((st, idx) => {
                        const targetPc = machines.find((m) => m.id === st.targetMachineId) || machines[0];
                        return (
                          <div
                            key={st.id}
                            className="p-3.5 rounded-lg bg-[#F8FAFC] border border-slate-200 space-y-2.5"
                          >
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                              <input
                                type="text"
                                value={st.title}
                                onChange={(e) =>
                                  setSubtaskDrafts((prev) =>
                                    prev.map((item, i) =>
                                      i === idx ? { ...item, title: e.target.value } : item
                                    )
                                  )
                                }
                                placeholder="子任务标题"
                                className="px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                              />
                              <select
                                aria-label="目标电脑"
                                value={st.targetMachineId}
                                onChange={(e) => {
                                  const nextPc = machines.find((m) => m.id === e.target.value);
                                  setSubtaskDrafts((prev) =>
                                    prev.map((item, i) =>
                                      i === idx
                                        ? {
                                            ...item,
                                            targetMachineId: e.target.value,
                                            targetSlotId: nextPc?.slots[0]?.id || '',
                                          }
                                        : item
                                    )
                                  );
                                }}
                                className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                              >
                                {machines.map((m) => (
                                  <option key={m.id} value={m.id}>
                                    {m.name}（{m.slots.length}个体）
                                  </option>
                                ))}
                              </select>
                              <select
                                aria-label="目标隔离个体"
                                value={st.targetSlotId}
                                onChange={(e) =>
                                  setSubtaskDrafts((prev) =>
                                    prev.map((item, i) =>
                                      i === idx ? { ...item, targetSlotId: e.target.value } : item
                                    )
                                  )
                                }
                                className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                              >
                                {(targetPc?.slots || []).map((sl) => (
                                  <option key={sl.id} value={sl.id}>
                                    {sl.name} ({sl.cpuQuota}C)
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div className="flex items-center gap-2">
                              <input
                                type="text"
                                value={st.instruction}
                                onChange={(e) =>
                                  setSubtaskDrafts((prev) =>
                                    prev.map((item, i) =>
                                      i === idx ? { ...item, instruction: e.target.value } : item
                                    )
                                  )
                                }
                                placeholder="该隔离个体的执行指令..."
                                className="flex-1 px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  setSubtaskDrafts((prev) => prev.filter((_, i) => i !== idx))
                                }
                                className="p-1.5 text-slate-400 hover:text-red-600"
                                aria-label="删除子任务"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={creatingJob}
                        className="min-h-[38px] px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-50"
                      >
                        {creatingJob ? '下发中...' : '下发至局域网集群'}
                      </button>
                    </div>
                  </div>
                )}
              </form>

              {/* Active & Completed Cluster Jobs */}
              <div className="space-y-4">
                {jobs.map((job) => {
                  const wavePlan = computeExecutionWaves(job.subtasks);
                  const isRunning = runningJobId === job.id;

                  return (
                    <article
                      key={job.id}
                      className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-sm font-semibold text-slate-900">{job.title}</h3>
                            <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                              {job.mode === 'cooperative_dag' ? '跨机接力协作 DAG' : '多机独立并行'}
                            </span>
                            <span
                              className={`text-[11px] font-medium px-2 py-0.5 rounded ${
                                job.status === 'completed'
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : job.status === 'running'
                                    ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                                    : job.status === 'failed'
                                      ? 'bg-red-50 text-red-700'
                                      : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              {job.status === 'completed'
                                ? '已完成'
                                : job.status === 'running'
                                  ? '并行调度中'
                                  : job.status === 'failed'
                                    ? '部分异常'
                                    : '待调度'}
                            </span>
                          </div>
                          <p className="text-xs text-slate-500 mt-1">
                            共 {job.subtasks.length} 个隔离计算子任务 · 分为 {wavePlan.waves.length} 个并行波次执行
                          </p>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {job.finalSummary && (
                            <button
                              type="button"
                              onClick={async () => {
                                await onSaveAsNote({
                                  title: `集群交付：${job.title}`,
                                  content: job.finalSummary,
                                  folder: '架构设计',
                                  tags: ['局域网集群', '多机协同'],
                                  pinned: false,
                                  sourceAgent: 'Blueberry',
                                });
                                flashToast('多机集群交付物已归档至知识笔记库');
                              }}
                              className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap"
                            >
                              <BookmarkPlus className="w-3.5 h-3.5" />
                              归档笔记
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isRunning}
                            onClick={() => void handleRunJob(job.id)}
                            className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg whitespace-nowrap disabled:opacity-50"
                          >
                            <Zap className="w-3.5 h-3.5" />
                            {isRunning ? '多机并行执行中...' : '立即并行调度'}
                          </button>
                        </div>
                      </div>

                      {/* Topological Waves Visualization */}
                      <div className="space-y-3 pt-2 border-t border-slate-100">
                        {wavePlan.waves.map((wave, waveIdx) => (
                          <div key={waveIdx} className="space-y-2">
                            <p className="text-[11px] font-semibold text-slate-500">
                              第 {waveIdx + 1} 波（{wave.length > 1 ? `${wave.length} 节点并发互不干扰` : '承接上游汇总'}）
                            </p>
                            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                              {wave.map((st) => {
                                const pc = machines.find((m) => m.id === st.targetMachineId);
                                const slot = pc?.slots.find((s) => s.id === st.targetSlotId);
                                return (
                                  <div
                                    key={st.id}
                                    className="p-3.5 rounded-lg bg-[#F8FAFC] border border-slate-200 space-y-2"
                                  >
                                    <div className="flex items-start justify-between gap-2">
                                      <div className="min-w-0">
                                        <p className="text-xs font-semibold text-slate-900">{st.title}</p>
                                        <p className="text-[11px] text-slate-500 mt-0.5">
                                          执行宿主机：{pc?.name || '自动路由'} → {slot?.name || '空闲个体'}
                                        </p>
                                      </div>
                                      <span className="text-[11px] font-mono text-slate-500 shrink-0">
                                        {st.durationMs > 0 ? `${st.durationMs}ms` : st.status}
                                      </span>
                                    </div>
                                    <p className="text-xs text-slate-600 leading-relaxed">{st.instruction}</p>
                                    {st.dependsOn.length > 0 && (
                                      <p className="text-[11px] text-[#2563EB]">
                                        协作依赖：等待上游 {st.dependsOn.length} 个节点完成后自动接力
                                      </p>
                                    )}
                                    {st.output && (
                                      <div className="mt-2 pt-2 border-t border-slate-200 bg-white rounded-md p-3">
                                        <MarkdownView content={st.output} />
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          {/* TAB 3: REAL LAN DAEMON SCRIPT GENERATOR (GO & NODE.JS) */}
          {subTab === 'daemon' && (
            <section className="space-y-4">
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      一键接入真实局域网电脑（Go / Node.js 零依赖守护进程）
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      将脚本放到局域网内任意 Windows / macOS / Linux 电脑上运行，每个分化个体会启动独立协程与隔离工作目录，自动向 Lemon 汇报心跳并认领任务。
                    </p>
                  </div>
                  <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg self-start shrink-0">
                    <button
                      type="button"
                      onClick={() => setDaemonLang('go')}
                      className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                        daemonLang === 'go' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                      }`}
                    >
                      Go 单文件版
                    </button>
                    <button
                      type="button"
                      onClick={() => setDaemonLang('node')}
                      className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                        daemonLang === 'node' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                      }`}
                    >
                      Node.js 版
                    </button>
                  </div>
                </div>

                {/* Pairing Token Row */}
                <div className="p-4 rounded-lg bg-[#F8FAFC] border border-slate-200 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                      <HardDrive className="w-3.5 h-3.5 text-[#2563EB]" />
                      局域网节点配对令牌（LEMON_CLUSTER_TOKEN）
                    </span>
                    <span className="text-[11px] text-slate-500">
                      {tokenConfiguredViaEnv
                        ? '已通过环境变量持久化配置'
                        : '当前为会话临时令牌，生产部署建议在 Secrets 中设置 LEMON_CLUSTER_TOKEN'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 min-w-0 px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-md text-slate-800 truncate">
                      {showToken ? pairingToken : '••••••••••••••••••••••••••••••••••••••••••••••••'}
                    </code>
                    <button
                      type="button"
                      aria-label={showToken ? '隐藏令牌' : '显示令牌'}
                      onClick={() => setShowToken((v) => !v)}
                      className="min-w-[36px] min-h-[36px] flex items-center justify-center bg-white border border-slate-200 rounded-md text-slate-600 hover:text-slate-900"
                    >
                      {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopy('token', pairingToken)}
                      className="inline-flex items-center gap-1 min-h-[36px] px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-md whitespace-nowrap"
                    >
                      {copiedKey === 'token' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedKey === 'token' ? '已复制' : '复制令牌'}
                    </button>
                  </div>
                </div>

                {/* Script Parameters */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="dm-name" className="block text-xs text-slate-600 mb-1">
                      该电脑节点名称
                    </label>
                    <input
                      id="dm-name"
                      type="text"
                      value={daemonName}
                      onChange={(e) => setDaemonName(e.target.value)}
                      className="w-full min-h-[38px] px-3 py-1.5 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label htmlFor="dm-slots" className="block text-xs text-slate-600 mb-1">
                      本机分化独立个体数
                    </label>
                    <input
                      id="dm-slots"
                      type="number"
                      min={1}
                      max={12}
                      value={daemonSlots}
                      onChange={(e) => setDaemonSlots(Number(e.target.value))}
                      className="w-full min-h-[38px] px-3 py-1.5 text-xs font-mono bg-[#F8FAFC] border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label htmlFor="dm-tags" className="block text-xs text-slate-600 mb-1">
                      本机特长标签（逗号分隔）
                    </label>
                    <input
                      id="dm-tags"
                      type="text"
                      value={daemonTags}
                      onChange={(e) => setDaemonTags(e.target.value)}
                      className="w-full min-h-[38px] px-3 py-1.5 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg"
                    />
                  </div>
                </div>

                {/* Generated Code Preview & Download */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-mono text-slate-600">
                      {daemonLang === 'go' ? 'lemon-worker.go' : 'lemon-worker.mjs'} · 安全沙箱隔离 + Bearer 鉴权
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleCopy('script', generatedScript)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                      >
                        {copiedKey === 'script' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        {copiedKey === 'script' ? '已复制脚本' : '复制脚本'}
                      </button>
                      <button
                        type="button"
                        onClick={handleDownloadScript}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg"
                      >
                        <Download className="w-3.5 h-3.5" />
                        下载文件
                      </button>
                    </div>
                  </div>
                  <pre className="p-4 rounded-xl bg-slate-900 text-slate-100 text-[11px] font-mono overflow-x-auto max-h-96 leading-relaxed">
                    <code>{generatedScript}</code>
                  </pre>
                </div>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
