import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  BookmarkPlus,
  Check,
  Clock,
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
  Send,
  Server,
  Shield,
  ShieldAlert,
  Smartphone,
  Sparkles,
  Terminal,
  Trash2,
  XCircle,
  Zap,
} from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import type {
  AgentConfig,
  AutopilotPolicy,
  AutopilotRule,
  AutopilotScheduleType,
  ClusterActionType,
  ClusterJob,
  ClusterJobMode,
  ClusterNetworkInfo,
  ClusterNodeMode,
  IsolationMode,
  LanMachine,
  MachineOs,
  Note,
} from '../types';
import {
  addClusterMachine,
  approveClusterJob,
  createAutopilotRule,
  createClusterJob,
  deleteAutopilotRule,
  deleteClusterMachine,
  deployClusterRelease,
  fetchClusterReleases,
  fetchClusterState,
  quickDispatchCluster,
  rejectClusterJob,
  requestAiClusterPlan,
  rollbackClusterRelease,
  runClusterJob,
  triggerAutopilotRule,
  updateAutopilotRule,
  updateClusterMachine,
  type ClusterReleaseResponse,
} from '../lib/apiClient';
import {
  calculateSlotAllocation,
  computeExecutionWaves,
  summarizeClusterCapacity,
} from '../utils/clusterLogic';
import {
  generateGoWorkerScript,
  generateNodeWorkerScript,
  generateQuickJoinCommands,
} from '../lib/clusterDaemonTemplates';
import { AgentAvatar } from './AgentAvatar';
import { LanPairingCard } from './LanPairingCard';
import { MarkdownView } from './MarkdownView';
import { RemoteControlPanel } from './RemoteControlPanel';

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
  const { t } = useI18n();
  const isLanClient =
    typeof window !== 'undefined' &&
    window.location.hostname !== '127.0.0.1' &&
    window.location.hostname !== 'localhost';
  const [subTab, setSubTab] = useState<'command' | 'autopilot' | 'nodes' | 'dispatch' | 'daemon' | 'remote'>('command');
  const [machines, setMachines] = useState<LanMachine[]>([]);
  const [jobs, setJobs] = useState<ClusterJob[]>([]);
  const [autopilotRules, setAutopilotRules] = useState<AutopilotRule[]>([]);
  const [networkInfo, setNetworkInfo] = useState<ClusterNetworkInfo | null>(null);
  const [pairingToken, setPairingToken] = useState('');
  const [tokenConfiguredViaEnv, setTokenConfiguredViaEnv] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Real vs Demo node visibility (persisted in localStorage, honest empty state)
  const [onlyRealMachines, setOnlyRealMachines] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem('lemon_cluster_only_real_v1');
      if (saved === '1') return true;
      if (saved === '0') return false;
    } catch {
      // ignore storage errors
    }
    return false;
  });
  const [autoFilterApplied, setAutoFilterApplied] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('lemon_cluster_only_real_v1') !== null;
    } catch {
      return false;
    }
  });
  const [clearingDemo, setClearingDemo] = useState(false);
  const [releaseInfo, setReleaseInfo] = useState<ClusterReleaseResponse | null>(null);
  const [busyRelease, setBusyRelease] = useState(false);

  const realMachines = useMemo(
    () => machines.filter((m) => m.connectionType === 'real_lan'),
    [machines]
  );
  const simulatedMachines = useMemo(
    () => machines.filter((m) => m.connectionType !== 'real_lan'),
    [machines]
  );
  const visibleMachines = useMemo(
    () => (onlyRealMachines ? realMachines : machines),
    [machines, onlyRealMachines, realMachines]
  );

  const setOnlyRealPersisted = (next: boolean) => {
    setOnlyRealMachines(next);
    setAutoFilterApplied(true);
    try {
      window.localStorage.setItem('lemon_cluster_only_real_v1', next ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  };

  useEffect(() => {
    if (!autoFilterApplied && realMachines.length > 0) {
      setOnlyRealMachines(true);
      setAutoFilterApplied(true);
      try {
        window.localStorage.setItem('lemon_cluster_only_real_v1', '1');
      } catch {
        // ignore storage errors
      }
    }
  }, [autoFilterApplied, realMachines.length]);

  const handleDeployRelease = async () => {
    if (busyRelease) return;
    setBusyRelease(true);
    setError(null);
    try {
      const target = releaseInfo?.masterVersion || '1.0.0';
      const updated = await deployClusterRelease({
        targetVersion: target,
        note: `主控端发起全量版本对账至 v${target}`,
      });
      setReleaseInfo(updated);
      flashToast(`已完成版本对账：目标 v${updated.desiredVersion}（已同步 ${updated.summary.synced}/${updated.summary.totalReal} 台）`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '版本对账下发失败。');
    } finally {
      setBusyRelease(false);
    }
  };

  const handleRollbackRelease = async (machineId?: string, machineName?: string) => {
    if (busyRelease) return;
    setBusyRelease(true);
    setError(null);
    try {
      const updated = await rollbackClusterRelease({
        machineId,
        reason: machineName
          ? `节点 ${machineName} 触发 3 分钟一键回滚`
          : '全部真实电脑回滚至上一稳定版',
      });
      setReleaseInfo(updated);
      flashToast(
        machineName
          ? `已将 ${machineName} 回滚至 v${updated.previousStableVersion}`
          : `已全量回滚至稳定版 v${updated.previousStableVersion}`
      );
      await refreshState(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : '回滚失败。');
    } finally {
      setBusyRelease(false);
    }
  };

  const handleClearSimulatedMachines = async () => {
    if (simulatedMachines.length === 0 || clearingDemo) return;
    setClearingDemo(true);
    setError(null);
    try {
      const targets = [...simulatedMachines];
      for (const m of targets) {
        await deleteClusterMachine(m.id);
      }
      setMachines((prev) => prev.filter((m) => m.connectionType === 'real_lan'));
      flashToast(`已清除 ${targets.length} 个演示节点，仅保留真实设备`);
      await refreshState(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : '清除演示节点失败。');
    } finally {
      setClearingDemo(false);
    }
  };

  // Mobile Quick Command State
  const [quickGoal, setQuickGoal] = useState('');
  const [quickMode, setQuickMode] = useState<ClusterJobMode>('isolated_parallel');
  const [quickAction, setQuickAction] = useState<ClusterActionType>('sys_health');
  const [quickTags, setQuickTags] = useState('');
  const [quickPolicy, setQuickPolicy] = useState<AutopilotPolicy>('require_approval');
  const [dispatchingQuick, setDispatchingQuick] = useState(false);
  const [approvingJobId, setApprovingJobId] = useState<string | null>(null);

  // Autopilot Rule Form
  const [showRuleForm, setShowRuleForm] = useState(false);
  const [ruleName, setRuleName] = useState('');
  const [ruleGoal, setRuleGoal] = useState('');
  const [ruleAction, setRuleAction] = useState<ClusterActionType>('sys_health');
  const [ruleMode, setRuleMode] = useState<ClusterJobMode>('isolated_parallel');
  const [ruleScheduleType, setRuleScheduleType] = useState<AutopilotScheduleType>('interval_minutes');
  const [ruleInterval, setRuleInterval] = useState(30);
  const [ruleDailyTime, setRuleDailyTime] = useState('08:30');
  const [ruleTags, setRuleTags] = useState('');
  const [rulePolicy, setRulePolicy] = useState<AutopilotPolicy>('require_approval');
  const [triggeringRuleId, setTriggeringRuleId] = useState<string | null>(null);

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
  const [daemonLang, setDaemonLang] = useState<'node' | 'go'>('node');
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
      const [data, rel] = await Promise.all([
        fetchClusterState(),
        fetchClusterReleases().catch(() => null),
      ]);
      setMachines(data.machines);
      setJobs(data.jobs);
      setAutopilotRules(data.autopilotRules || []);
      if (rel) setReleaseInfo(rel);
      if (data.networkInfo) setNetworkInfo(data.networkInfo);
      setPairingToken(data.pairingToken);
      setTokenConfiguredViaEnv(data.tokenConfiguredViaEnv);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载局域网集群状态失败。');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  const hasActiveWork = useMemo(
    () => jobs.some((j) => j.status === 'running' || j.status === 'pending_approval'),
    [jobs]
  );

  useEffect(() => {
    void refreshState(false);
  }, [refreshState]);

  useEffect(() => {
    const ms = hasActiveWork ? 3000 : 8000;
    const timer = window.setInterval(() => {
      void refreshState(true);
    }, ms);
    return () => window.clearInterval(timer);
  }, [refreshState, hasActiveWork]);

  const pendingApprovalJobs = useMemo(
    () => jobs.filter((j) => j.status === 'pending_approval'),
    [jobs]
  );

  const handleQuickDispatch = async (
    override?: Partial<{
      goal: string;
      mode: ClusterJobMode;
      actionType: ClusterActionType;
      targetTags: string[];
      approvalPolicy: AutopilotPolicy;
    }>
  ) => {
    const goal = (override?.goal ?? quickGoal).trim();
    if (!goal) {
      setError('请先输入要下发给多台电脑的目标指令，或点击快捷模板。');
      return;
    }
    setDispatchingQuick(true);
    setError(null);
    try {
      const tags = override?.targetTags ?? quickTags.split(/[,，\s]+/).map((t) => t.trim()).filter(Boolean);
      const { job } = await quickDispatchCluster({
        goal,
        mode: override?.mode ?? quickMode,
        actionType: override?.actionType ?? quickAction,
        targetTags: tags,
        approvalPolicy: override?.approvalPolicy ?? quickPolicy,
      });
      setJobs((prev) => [job, ...prev.filter((j) => j.id !== job.id)]);
      if (!override?.goal) setQuickGoal('');
      flashToast(
        job.status === 'pending_approval'
          ? `已进入待审批队列（涉及 ${job.subtasks.length} 个节点任务），请在上方确认批准`
          : job.status === 'completed'
          ? `已完成多机任务「${job.title}」`
          : `已下发至真实局域网节点执行中`
      );
      await refreshState(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : '快速派单失败。');
    } finally {
      setDispatchingQuick(false);
    }
  };

  const handleApproveJob = async (jobId: string) => {
    setApprovingJobId(jobId);
    setError(null);
    try {
      const { job } = await approveClusterJob(jobId);
      setJobs((prev) => prev.map((j) => (j.id === job.id ? job : j)));
      flashToast(`已批准并启动：${job.title}`);
      await refreshState(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : '审批执行失败。');
    } finally {
      setApprovingJobId(null);
    }
  };

  const handleRejectJob = async (jobId: string) => {
    setApprovingJobId(jobId);
    try {
      const { job } = await rejectClusterJob(jobId);
      setJobs((prev) => prev.map((j) => (j.id === job.id ? job : j)));
      flashToast(`已驳回任务：${job.title}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '驳回失败。');
    } finally {
      setApprovingJobId(null);
    }
  };

  const handleCreateRule = async (e: FormEvent) => {
    e.preventDefault();
    if (!ruleName.trim() || !ruleGoal.trim()) {
      setError('请填写自治规则名称与目标。');
      return;
    }
    setError(null);
    try {
      const res = await createAutopilotRule({
        name: ruleName.trim(),
        goal: ruleGoal.trim(),
        mode: ruleMode,
        actionType: ruleAction,
        targetTags: ruleTags.split(/[,，\s]+/).map((t) => t.trim()).filter(Boolean),
        scheduleType: ruleScheduleType,
        intervalMinutes: Number(ruleInterval) || 30,
        dailyTime: ruleDailyTime || '08:30',
        approvalPolicy: rulePolicy,
        enabled: true,
      });
      setAutopilotRules(res.rules);
      setRuleName('');
      setRuleGoal('');
      setRuleTags('');
      setShowRuleForm(false);
      flashToast(`已启用自治规则：${res.rule.name}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建自治规则失败。');
    }
  };

  const handleToggleRule = async (rule: AutopilotRule) => {
    try {
      const res = await updateAutopilotRule(rule.id, { enabled: !rule.enabled });
      setAutopilotRules(res.rules);
      flashToast(`${rule.name} 已${!rule.enabled ? '开启' : '暂停'}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '切换规则状态失败。');
    }
  };

  const handleTriggerRule = async (rule: AutopilotRule) => {
    setTriggeringRuleId(rule.id);
    setError(null);
    try {
      const res = await triggerAutopilotRule(rule.id);
      setJobs((prev) => [res.job, ...prev.filter((j) => j.id !== res.job.id)]);
      setAutopilotRules((prev) => prev.map((r) => (r.id === res.rule.id ? res.rule : r)));
      flashToast(
        res.job.status === 'pending_approval'
          ? `已触发「${rule.name}」，等待你在手机指挥台审批执行`
          : `已触发「${rule.name}」`
      );
      setSubTab('command');
    } catch (err) {
      setError(err instanceof Error ? err.message : '触发规则失败。');
    } finally {
      setTriggeringRuleId(null);
    }
  };

  const handleDeleteRule = async (ruleId: string) => {
    try {
      const res = await deleteAutopilotRule(ruleId);
      setAutopilotRules(res.rules);
      flashToast('已删除自治规则');
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除规则失败。');
    }
  };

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
    networkInfo?.primaryUrl ||
    (typeof window !== 'undefined' && !window.location.hostname.startsWith('localhost')
      ? window.location.origin
      : 'http://localhost:3000');

  const quickJoinCmds = useMemo(() => {
    const tags = daemonTags
      .split(/[,，\s]+/)
      .map((t) => t.trim())
      .filter(Boolean);
    return generateQuickJoinCommands({
      controlPlaneUrl,
      token: pairingToken,
      machineName: daemonName,
      slots: daemonSlots,
      tags,
    });
  }, [controlPlaneUrl, pairingToken, daemonName, daemonSlots, daemonTags]);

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

          <div className="inline-flex overflow-x-auto no-scrollbar max-w-full items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0">
            <button
              type="button"
              onClick={() => setSubTab('command')}
              className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                subTab === 'command' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5 shrink-0" />
              <span>{t('cluster.tabs.command')}</span>
              {pendingApprovalJobs.length > 0 && (
                <span className="px-1.5 py-0.2 rounded-full text-[11px] bg-amber-500 text-white font-semibold">
                  {pendingApprovalJobs.length}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setSubTab('autopilot')}
              className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                subTab === 'autopilot' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Clock className="w-3.5 h-3.5 shrink-0" />
              <span>{t('cluster.tabs.autopilot')} ({autopilotRules.filter((r) => r.enabled).length})</span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('nodes')}
              className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                subTab === 'nodes' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Monitor className="w-3.5 h-3.5 shrink-0" />
              <span>{t('cluster.tabs.nodes')} ({machines.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('dispatch')}
              className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                subTab === 'dispatch' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Layers className="w-3.5 h-3.5 shrink-0" />
              <span>{t('cluster.tabs.dispatch')}</span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('daemon')}
              className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                subTab === 'daemon' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Terminal className="w-3.5 h-3.5 shrink-0" />
              <span>{t('cluster.tabs.daemon')}</span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('remote')}
              className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                subTab === 'remote' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Eye className="w-3.5 h-3.5 shrink-0" />
              <span>{t('cluster.tabs.remote')}</span>
            </button>
          </div>
        </div>

        {/* 4-column Cluster Capacity Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-4 border-t border-slate-100">
          <div className="p-3.5 rounded-lg bg-[#F8FAFC] border border-slate-100">
            <p className="text-xs text-slate-500">实机在线 · 演示节点</p>
            <p className="text-xl font-semibold text-slate-900 tabular-nums mt-1">
              {capacity.realConnectedMachines}
              <span className="text-xs font-normal text-slate-500 ml-1.5">
                · 演示 {Math.max(0, capacity.onlineMachines - capacity.realConnectedMachines)}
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
          {/* TAB 0: MOBILE MULTI-PC COMMAND CENTER & APPROVAL GATE */}
          {subTab === 'command' && (
            <section className="space-y-4">
              {/* Mobile LAN Access Bar — compact when already connected via LAN IP */}
              {isLanClient ? (
                <div className="px-3.5 py-2 rounded-xl bg-slate-900 text-slate-100 flex items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-2 min-w-0 truncate">
                    <Smartphone className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                    <span className="font-mono truncate">{networkInfo?.primaryUrl || controlPlaneUrl}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopy('lan_url', networkInfo?.primaryUrl || controlPlaneUrl)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-white text-slate-900 rounded-md shrink-0"
                  >
                    {copiedKey === 'lan_url' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedKey === 'lan_url' ? t('common.copied') : t('common.copy')}
                  </button>
                </div>
              ) : (
                <div className="bg-gradient-to-r from-slate-900 to-slate-800 text-white rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
                      <Smartphone className="w-4 h-4 shrink-0" />
                      手机连同一 Wi-Fi 打开下方地址，即可随时指挥多台电脑（支持添加到主屏幕 PWA）
                    </div>
                    <p className="font-mono text-sm sm:text-base font-bold truncate">
                      {networkInfo?.primaryUrl || controlPlaneUrl}
                    </p>
                    <p className="text-[11px] text-slate-300 hidden sm:block">
                      外网远程控制可搭配免费组网工具 Tailscale 使用相同端口直连；零公网暴露更安全。
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopy('lan_url', networkInfo?.primaryUrl || controlPlaneUrl)}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-white text-slate-900 hover:bg-slate-100 rounded-lg shrink-0"
                  >
                    {copiedKey === 'lan_url' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedKey === 'lan_url' ? t('common.copied') : t('common.copy')}
                  </button>
                </div>
              )}

              {/* Approval Gate Queue */}
              {pendingApprovalJobs.length > 0 && (
                <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 space-y-3">
                  <div className="flex items-center gap-2 text-sm font-semibold text-amber-900">
                    <ShieldAlert className="w-4 h-4 text-amber-600" />
                    待我审批队列（{pendingApprovalJobs.length} 项）— 确认安全后再派发至电脑执行
                  </div>
                  <div className="space-y-2.5">
                    {pendingApprovalJobs.map((job) => (
                      <div
                        key={job.id}
                        className="bg-white border border-amber-200 rounded-lg p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-slate-900">{job.title}</span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-medium">
                              {job.triggerSource === 'autopilot' ? '自治触发' : '手机派单'} · {job.subtasks.length} 个子任务
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 truncate">
                            目标节点：{job.subtasks.map((s) => s.title).join(' / ')}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={approvingJobId === job.id}
                            onClick={() => void handleRejectJob(job.id)}
                            className="inline-flex items-center justify-center gap-1 min-h-[38px] px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg disabled:opacity-50"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            驳回
                          </button>
                          <button
                            type="button"
                            disabled={approvingJobId === job.id}
                            onClick={() => void handleApproveJob(job.id)}
                            className="inline-flex items-center justify-center gap-1 min-h-[38px] px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg disabled:opacity-50"
                          >
                            <Check className="w-3.5 h-3.5" />
                            {approvingJobId === job.id ? '派发中…' : '批准并开工'}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Mobile One-Tap Quick Dispatch */}
              <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900">一句话极速指挥多机干活</h3>
                  <span className="text-[11px] text-slate-500">自动扇出到所有匹配的在线电脑（支持 7–8+ 台并发）</span>
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      void handleQuickDispatch({
                        goal: '采集所有在线电脑的 CPU、内存、显卡显存与运行状态',
                        actionType: 'sys_health',
                        mode: 'isolated_parallel',
                        approvalPolicy: 'auto_execute',
                        targetTags: [],
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-lg hover:bg-emerald-100"
                  >
                    <Zap className="w-3.5 h-3.5" />
                    一键全机健康与 GPU 巡检
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void handleQuickDispatch({
                        goal: '并行整理今日重点任务与风险点，最后由主力机汇总行动清单',
                        actionType: 'ai_task',
                        mode: 'cooperative_dag',
                        approvalPolicy: quickPolicy,
                        targetTags: [],
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-50 text-blue-700 border border-blue-200 rounded-lg hover:bg-blue-100"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    一键多机接力汇总
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setQuickAction('local_ollama');
                      setQuickTags('gpu');
                      setQuickGoal('请用 3 条要点总结当前显卡节点适合跑的本地 AI 任务');
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-100 text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-200"
                  >
                    <Cpu className="w-3.5 h-3.5" />
                    填充：显卡节点本地 Ollama
                  </button>
                </div>

                <textarea
                  value={quickGoal}
                  onChange={(e) => setQuickGoal(e.target.value)}
                  rows={2}
                  placeholder="输入目标指令，或若选择「安全白名单脚本」请在开头填脚本名（如 backup.py）…"
                  className="w-full px-3.5 py-2.5 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg resize-y"
                />

                <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                  <select
                    aria-label="动作类型"
                    value={quickAction}
                    onChange={(e) => setQuickAction(e.target.value as ClusterActionType)}
                    className="min-h-[38px] px-2.5 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg"
                  >
                    <option value="sys_health">真实健康/GPU 巡检</option>
                    <option value="ai_task">AI 智能协同任务</option>
                    <option value="local_ollama">本地 Ollama 推理</option>
                    <option value="allowlisted_script">安全白名单脚本</option>
                  </select>
                  <select
                    aria-label="编排模式"
                    value={quickMode}
                    onChange={(e) => setQuickMode(e.target.value as ClusterJobMode)}
                    className="min-h-[38px] px-2.5 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg"
                  >
                    <option value="isolated_parallel">多机独立并行</option>
                    <option value="cooperative_dag">跨机接力汇总 DAG</option>
                  </select>
                  <select
                    aria-label="审批策略"
                    value={quickPolicy}
                    onChange={(e) => setQuickPolicy(e.target.value as AutopilotPolicy)}
                    className="min-h-[38px] px-2.5 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg"
                  >
                    <option value="require_approval">需我审批再执行（推荐）</option>
                    <option value="auto_execute">全自动立即开工</option>
                  </select>
                  <input
                    type="text"
                    value={quickTags}
                    onChange={(e) => setQuickTags(e.target.value)}
                    placeholder="过滤标签，如 gpu（留空全员）"
                    className="min-h-[38px] px-2.5 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg"
                  />
                </div>

                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setSubTab('dispatch')}
                    className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 hover:underline"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    打开高级 DAG 依赖编排
                  </button>
                  <button
                    type="button"
                    disabled={dispatchingQuick}
                    onClick={() => void handleQuickDispatch()}
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-5 py-2 text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {dispatchingQuick ? '派发中…' : quickPolicy === 'require_approval' ? '提交审批并预览' : '立即下发给电脑'}
                  </button>
                </div>
              </div>

              {/* Multi-PC Compact Grid Matrix (2-col mobile, 4-col desktop for 7-8 PCs) */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-sm font-semibold text-slate-900">
                      多机实时状态方阵（{visibleMachines.length} 台
                      {onlyRealMachines && simulatedMachines.length > 0 ? ` · 已隐藏 ${simulatedMachines.length} 台演示` : ''}）
                    </h3>
                    <button
                      type="button"
                      onClick={() => setOnlyRealPersisted(!onlyRealMachines)}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded-full border transition-colors ${
                        onlyRealMachines
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-slate-100 text-slate-600 border-slate-200'
                      }`}
                    >
                      {onlyRealMachines ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                      {onlyRealMachines ? t('cluster.onlyReal') : '显示含演示'}
                    </button>
                    {simulatedMachines.length > 0 && (
                      <button
                        type="button"
                        disabled={clearingDemo}
                        onClick={() => void handleClearSimulatedMachines()}
                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-full transition-colors disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        {clearingDemo ? t('common.loading') : `${t('cluster.clearDemo')} (${simulatedMachines.length})`}
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setSubTab('daemon')}
                    className="text-xs font-medium text-[#2563EB] hover:underline"
                  >
                    + 30秒接入更多电脑
                  </button>
                </div>
                {visibleMachines.length === 0 ? (
                  <div className="p-5 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 text-center space-y-2">
                    <p className="text-xs font-medium text-slate-700">
                      {onlyRealMachines && simulatedMachines.length > 0
                        ? `当前无真实设备在线，已隐藏 ${simulatedMachines.length} 个演示节点`
                        : '暂无已接入的电脑节点'}
                    </p>
                    {onlyRealMachines && simulatedMachines.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setOnlyRealPersisted(false)}
                        className="px-3 py-1.5 text-xs font-medium text-[#2563EB] bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
                      >
                        临时显示演示节点
                      </button>
                    )}
                  </div>
                ) : (
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                  {visibleMachines.map((m) => {
                    const busy = m.slots.filter((s) => s.status === 'busy').length;
                    const online = m.status !== 'offline';
                    return (
                      <div
                        key={m.id}
                        className={`p-3 rounded-xl border bg-white space-y-1.5 ${
                          online ? 'border-slate-200' : 'border-slate-200 opacity-60'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="inline-flex items-center gap-1.5 min-w-0">
                            <span
                              className={`w-2 h-2 rounded-full shrink-0 ${
                                !online ? 'bg-slate-300' : busy > 0 ? 'bg-amber-500 animate-pulse' : 'bg-emerald-500'
                              }`}
                            />
                            <span className="text-xs font-semibold text-slate-900 truncate">{m.name}</span>
                          </span>
                          <span
                            className={`text-[10px] px-1.5 py-0.5 rounded shrink-0 ${
                              m.connectionType === 'real_lan'
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-slate-100 text-slate-500'
                            }`}
                          >
                            {m.connectionType === 'real_lan' ? '实机' : '演示'}
                          </span>
                        </div>
                        <p className="text-[11px] font-mono text-slate-500 truncate">
                          {m.cpuCores}C · {m.ramGb}G{m.vramGb > 0 ? ` · ${m.vramGb}G显存` : ''}
                        </p>
                        <div className="flex items-center justify-between text-[10px] text-slate-400">
                          <span>CPU {m.cpuLoadPct}% · 内存 {m.ramLoadPct}%</span>
                          <span>忙碌 {busy}/{m.slots.length}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
                )}
              </div>

              {/* Recent Job Stream */}
              <div className="space-y-2.5">
                <h3 className="text-sm font-semibold text-slate-900">最近执行与回报记录（{jobs.length}）</h3>
                {jobs.slice(0, 8).map((job) => (
                  <article key={job.id} className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <h4 className="text-sm font-semibold text-slate-900 truncate">{job.title}</h4>
                        <span
                          className={`text-[10px] px-2 py-0.5 rounded-full font-medium ${
                            job.status === 'completed'
                              ? 'bg-emerald-50 text-emerald-700'
                              : job.status === 'running'
                              ? 'bg-blue-50 text-blue-700'
                              : job.status === 'pending_approval'
                              ? 'bg-amber-100 text-amber-800'
                              : job.status === 'rejected'
                              ? 'bg-slate-200 text-slate-600'
                              : 'bg-red-50 text-red-700'
                          }`}
                        >
                          {job.status === 'completed'
                            ? '已完成'
                            : job.status === 'running'
                            ? '执行中'
                            : job.status === 'pending_approval'
                            ? '待审批'
                            : job.status === 'rejected'
                            ? '已驳回'
                            : job.status === 'failed'
                            ? '失败'
                            : '排队中'}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        {job.status === 'queued' && (
                          <button
                            type="button"
                            disabled={runningJobId === job.id}
                            onClick={() => void handleRunJob(job.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-[#2563EB] rounded-md"
                          >
                            <Play className="w-3 h-3" />
                            执行
                          </button>
                        )}
                        {job.finalSummary && (
                          <button
                            type="button"
                            onClick={async () => {
                              await onSaveAsNote({
                                title: `集群汇报：${job.title}`,
                                content: job.finalSummary,
                                folder: '架构设计',
                                tags: ['多机集群'],
                                pinned: false,
                                sourceAgent: 'Lemon 集群',
                              });
                              flashToast('已归档至知识笔记库');
                            }}
                            className="inline-flex items-center gap-1 text-xs font-medium text-[#2563EB] hover:underline"
                          >
                            <BookmarkPlus className="w-3.5 h-3.5" />
                            存笔记
                          </button>
                        )}
                      </div>
                    </div>
                    {job.finalSummary && (
                      <div className="p-3 rounded-lg bg-[#F8FAFC] border border-slate-100 max-h-60 overflow-y-auto">
                        <MarkdownView content={job.finalSummary} />
                      </div>
                    )}
                  </article>
                ))}
              </div>
            </section>
          )}

          {/* TAB 1: AUTOPILOT SCHEDULER */}
          {subTab === 'autopilot' && (
            <section className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">自治定时调度（Autopilot）</h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    开启后，后台每 30 秒自动检查到期规则，按策略「全自动执行」或「推到手机审批队列等你点头」。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowRuleForm((v) => !v)}
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-lg"
                >
                  <Plus className="w-3.5 h-3.5" />
                  新建自治规则
                </button>
              </div>

              {showRuleForm && (
                <form
                  onSubmit={handleCreateRule}
                  className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="text"
                      value={ruleName}
                      onChange={(e) => setRuleName(e.target.value)}
                      placeholder="规则名称（如：晚间素材节点整理）"
                      className="px-3 py-2 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg"
                    />
                    <input
                      type="text"
                      value={ruleTags}
                      onChange={(e) => setRuleTags(e.target.value)}
                      placeholder="目标标签（如 gpu, render；留空全员）"
                      className="px-3 py-2 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg"
                    />
                  </div>
                  <textarea
                    value={ruleGoal}
                    onChange={(e) => setRuleGoal(e.target.value)}
                    rows={2}
                    placeholder="定时自动派发给电脑的目标指令…"
                    className="w-full px-3 py-2 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg"
                  />
                  <div className="grid grid-cols-2 lg:grid-cols-5 gap-2.5">
                    <select
                      value={ruleAction}
                      onChange={(e) => setRuleAction(e.target.value as ClusterActionType)}
                      className="px-2.5 py-2 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg"
                    >
                      <option value="sys_health">健康/GPU 巡检</option>
                      <option value="ai_task">AI 协同任务</option>
                      <option value="local_ollama">本地 Ollama</option>
                      <option value="allowlisted_script">白名单脚本</option>
                    </select>
                    <select
                      value={ruleMode}
                      onChange={(e) => setRuleMode(e.target.value as ClusterJobMode)}
                      className="px-2.5 py-2 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg"
                    >
                      <option value="isolated_parallel">多机并行</option>
                      <option value="cooperative_dag">跨机接力 DAG</option>
                    </select>
                    <select
                      value={ruleScheduleType}
                      onChange={(e) => setRuleScheduleType(e.target.value as AutopilotScheduleType)}
                      className="px-2.5 py-2 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg"
                    >
                      <option value="interval_minutes">每隔 N 分钟</option>
                      <option value="daily_time">每天固定时间</option>
                    </select>
                    {ruleScheduleType === 'interval_minutes' ? (
                      <input
                        type="number"
                        min={1}
                        max={1440}
                        value={ruleInterval}
                        onChange={(e) => setRuleInterval(Number(e.target.value))}
                        className="px-2.5 py-2 text-xs font-mono bg-[#F8FAFC] border border-slate-200 rounded-lg"
                        placeholder="分钟"
                      />
                    ) : (
                      <input
                        type="time"
                        value={ruleDailyTime}
                        onChange={(e) => setRuleDailyTime(e.target.value)}
                        className="px-2.5 py-2 text-xs font-mono bg-[#F8FAFC] border border-slate-200 rounded-lg"
                      />
                    )}
                    <select
                      value={rulePolicy}
                      onChange={(e) => setRulePolicy(e.target.value as AutopilotPolicy)}
                      className="px-2.5 py-2 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg"
                    >
                      <option value="require_approval">需我审批再执行</option>
                      <option value="auto_execute">全自动执行</option>
                    </select>
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowRuleForm(false)}
                      className="px-3 py-1.5 text-xs text-slate-600"
                    >
                      取消
                    </button>
                    <button
                      type="submit"
                      className="px-4 py-1.5 text-xs font-medium text-white bg-[#2563EB] rounded-lg"
                    >
                      保存并启用
                    </button>
                  </div>
                </form>
              )}

              <div className="space-y-3">
                {autopilotRules.map((rule) => (
                  <div
                    key={rule.id}
                    className={`bg-white border rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-4 ${
                      rule.enabled ? 'border-emerald-200' : 'border-slate-200'
                    }`}
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="text-sm font-semibold text-slate-900">{rule.name}</h4>
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${
                            rule.approvalPolicy === 'auto_execute'
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-amber-50 text-amber-800'
                          }`}
                        >
                          {rule.approvalPolicy === 'auto_execute' ? '全自动' : '需审批'}
                        </span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-mono">
                          {rule.scheduleType === 'interval_minutes'
                            ? `每 ${rule.intervalMinutes} 分钟`
                            : `每日 ${rule.dailyTime}`}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600">{rule.goal}</p>
                      <p className="text-[11px] text-slate-400">
                        动作：{rule.actionType} · 目标：{rule.targetTags.length ? rule.targetTags.join('/') : '全部在线电脑'} · 已触发 {rule.runCount} 次
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleToggleRule(rule)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-lg border ${
                          rule.enabled
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                            : 'bg-slate-50 border-slate-200 text-slate-600'
                        }`}
                      >
                        {rule.enabled ? '运行中（点暂停）' : '已暂停（点开启）'}
                      </button>
                      <button
                        type="button"
                        disabled={triggeringRuleId === rule.id}
                        onClick={() => void handleTriggerRule(rule)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg disabled:opacity-50"
                      >
                        <Play className="w-3 h-3" />
                        立即触发
                      </button>
                      <button
                        type="button"
                        aria-label={`删除规则 ${rule.name}`}
                        onClick={() => void handleDeleteRule(rule.id)}
                        className="p-1.5 text-slate-400 hover:text-red-600 border border-slate-200 rounded-lg"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* TAB 2: LAN MACHINES & DYNAMIC DIFFERENTIATION */}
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

              {/* Cluster Release Reconciliation & 3-Min Rollback Panel (Avocado C1) */}
              {releaseInfo && (
                <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-semibold text-slate-900">版本对账与 3 分钟回滚闭环</span>
                      <span className="px-2 py-0.5 rounded bg-slate-100 font-mono text-[11px] text-slate-700">
                        主控 v{releaseInfo.masterVersion}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-700 font-medium">
                        已同步 {releaseInfo.summary.synced}/{releaseInfo.summary.totalReal}
                      </span>
                      {(releaseInfo.excludedCount ?? releaseInfo.summary.excludedCount ?? 0) > 0 && (
                        <span
                          title="演示数据：非真实设备，不影响你的真实局域网集群"
                          className="px-2 py-0.5 rounded bg-slate-100 text-slate-600 font-medium cursor-help"
                        >
                          {releaseInfo.excludedCount ?? releaseInfo.summary.excludedCount} 台为演示数据，未计入
                        </span>
                      )}
                      {releaseInfo.summary.outdated > 0 && (
                        <span className="px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 font-medium">
                          待更新 {releaseInfo.summary.outdated}
                        </span>
                      )}
                      {releaseInfo.summary.offline > 0 && (
                        <span className="px-2 py-0.5 rounded bg-rose-50 border border-rose-200 text-rose-700 font-medium">
                          离线 {releaseInfo.summary.offline}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busyRelease}
                        onClick={() => void handleDeployRelease()}
                        className="px-2.5 py-1.5 text-[11px] font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-50"
                      >
                        批量版本对账
                      </button>
                      {releaseInfo.summary.totalReal > 0 && (
                        <button
                          type="button"
                          disabled={busyRelease}
                          onClick={() => void handleRollbackRelease()}
                          className="px-2.5 py-1.5 text-[11px] font-medium text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg disabled:opacity-50"
                        >
                          回滚至 v{releaseInfo.previousStableVersion}
                        </button>
                      )}
                    </div>
                  </div>
                  {releaseInfo.machines.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                      {releaseInfo.machines.map((rm) => (
                        <div
                          key={rm.machineId}
                          className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 border border-slate-100 text-[11px]"
                        >
                          <div className="min-w-0">
                            <p className="font-medium text-slate-900 truncate">{rm.machineName}</p>
                            <p className="text-slate-500 font-mono">
                              v{rm.currentVersion} → v{rm.desiredVersion}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span
                              className={`px-1.5 py-0.5 rounded font-medium ${
                                rm.status === 'synced'
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : rm.status === 'offline'
                                    ? 'bg-rose-50 text-rose-700'
                                    : 'bg-amber-50 text-amber-800'
                              }`}
                            >
                              {rm.status === 'synced'
                                ? '已同步'
                                : rm.status === 'offline'
                                  ? '离线'
                                  : rm.status === 'rolling_back'
                                    ? '回滚中'
                                    : '待更新'}
                            </span>
                            <button
                              type="button"
                              disabled={busyRelease}
                              onClick={() => void handleRollbackRelease(rm.machineId, rm.machineName)}
                              className="px-1.5 py-0.5 text-[10px] text-slate-600 hover:text-rose-700 bg-white border border-slate-200 rounded disabled:opacity-50"
                            >
                              回滚
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                  {releaseInfo.history.length > 0 && (
                    <p className="text-[11px] text-slate-500 truncate">
                      最近审计：{releaseInfo.history[0].action === 'rollback' ? '回滚' : '发布对账'} · {releaseInfo.history[0].note}
                    </p>
                  )}
                </div>
              )}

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
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setOnlyRealPersisted(!onlyRealMachines)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                      onlyRealMachines
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-slate-100 text-slate-600 border-slate-200'
                    }`}
                  >
                    {onlyRealMachines ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                    {onlyRealMachines
                      ? `仅看真实电脑（${realMachines.length} 台）`
                      : `显示全部节点（${machines.length} 台）`}
                  </button>
                  {simulatedMachines.length > 0 && (
                    <button
                      type="button"
                      disabled={clearingDemo}
                      onClick={() => void handleClearSimulatedMachines()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg transition-colors disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      {clearingDemo ? '清除中…' : `一键清除 ${simulatedMachines.length} 个演示节点`}
                    </button>
                  )}
                </div>
              </div>
              <div className="space-y-4">
                {visibleMachines.map((machine) => {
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
          {/* TAB 3: DAEMON SCRIPT */}
          {subTab === 'remote' && <RemoteControlPanel machines={machines} />}

          {subTab === 'daemon' && (
            <section className="space-y-4">
              <LanPairingCard />
              {/* 30-Second One-Line Quick Join Card */}
              <div className="bg-blue-50/70 border border-blue-200 rounded-xl p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      30 秒接入新电脑（一行命令上线，自动识别 NVIDIA 显卡）
                    </h3>
                    <p className="text-xs text-slate-600 mt-0.5">
                      先在下方改好电脑名称和个体数，然后复制对应命令到目标电脑终端运行一次，几秒后即会出现在「手机指挥台」。
                    </p>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-slate-700">Windows PowerShell（粘贴回车即上线）</span>
                    <button
                      type="button"
                      onClick={() => void handleCopy('ps_join', quickJoinCmds.powershell)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-slate-900 text-white rounded-md"
                    >
                      {copiedKey === 'ps_join' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      {copiedKey === 'ps_join' ? '已复制' : '复制 Windows 命令'}
                    </button>
                  </div>
                  <pre className="p-3 rounded-lg bg-slate-900 text-slate-100 text-[11px] font-mono overflow-x-auto">
                    <code>{quickJoinCmds.powershell}</code>
                  </pre>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-slate-700">macOS / Linux Bash</span>
                    <button
                      type="button"
                      onClick={() => void handleCopy('sh_join', quickJoinCmds.bash)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-slate-900 text-white rounded-md"
                    >
                      {copiedKey === 'sh_join' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      {copiedKey === 'sh_join' ? '已复制' : '复制 Mac/Linux 命令'}
                    </button>
                  </div>
                  <pre className="p-3 rounded-lg bg-slate-900 text-slate-100 text-[11px] font-mono overflow-x-auto">
                    <code>{quickJoinCmds.bash}</code>
                  </pre>
                </div>
              </div>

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
