import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Cpu,
  Eye,
  FileCode2,
  GitBranch,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Wrench,
  XCircle,
} from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { MarkdownView } from './MarkdownView';
import {
  approveHarnessRun,
  cancelHarnessRun,
  createStandingOrder,
  deleteStandingOrder,
  fetchAutonomyStatus,
  fetchHarnessRunDetail,
  fetchHarnessRuns,
  fetchStandingOrders,
  rejectHarnessRun,
  startHarnessRun,
  streamHarnessRun,
  triggerStandingOrder,
  updateStandingOrder,
  type AgentRunRecord,
  type AgentRunStep,
  type AutonomyStatus,
  type HarnessAutonomyLevel,
  type HarnessRunStatus,
  type HarnessStepKind,
  type StandingOrder,
} from '../lib/apiClient';
import type { AgentConfig } from '../types';

interface AgentHarnessPanelProps {
  agents: AgentConfig[];
  onNotify?: (msg: string) => void;
}

const ACTIVE_STATUSES = new Set<HarnessRunStatus>(['queued', 'running', 'waiting_approval']);

function formatShortTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function getStatusBadgeClass(status: HarnessRunStatus): string {
  switch (status) {
    case 'running':
      return 'bg-indigo-50 text-indigo-700 border-indigo-200';
    case 'queued':
      return 'bg-slate-100 text-slate-600 border-slate-200';
    case 'waiting_approval':
      return 'bg-amber-50 text-amber-800 border-amber-300';
    case 'completed':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'failed':
      return 'bg-rose-50 text-rose-700 border-rose-200';
    case 'cancelled':
      return 'bg-slate-100 text-slate-500 border-slate-200';
    default:
      return 'bg-slate-100 text-slate-600 border-slate-200';
  }
}

function getStepStyle(kind: HarnessStepKind, ok: boolean): {
  ringClass: string;
  badgeClass: string;
  Icon: typeof Brain;
} {
  if (!ok || kind === 'error') {
    return {
      ringClass: 'bg-rose-100 text-rose-700 border-rose-200',
      badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
      Icon: XCircle,
    };
  }
  switch (kind) {
    case 'thought':
      return {
        ringClass: 'bg-indigo-100 text-indigo-700 border-indigo-200',
        badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200',
        Icon: Brain,
      };
    case 'tool_call':
      return {
        ringClass: 'bg-blue-100 text-blue-700 border-blue-200',
        badgeClass: 'bg-blue-50 text-blue-700 border-blue-200',
        Icon: Wrench,
      };
    case 'observation':
      return {
        ringClass: 'bg-slate-100 text-slate-700 border-slate-200',
        badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
        Icon: Eye,
      };
    case 'approval_gate':
      return {
        ringClass: 'bg-amber-100 text-amber-800 border-amber-300',
        badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
        Icon: ShieldAlert,
      };
    case 'verification':
      return {
        ringClass: 'bg-emerald-100 text-emerald-700 border-emerald-200',
        badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
        Icon: ShieldCheck,
      };
    case 'delegation':
      return {
        ringClass: 'bg-violet-100 text-violet-700 border-violet-200',
        badgeClass: 'bg-violet-50 text-violet-700 border-violet-200',
        Icon: GitBranch,
      };
    case 'final':
      return {
        ringClass: 'bg-emerald-100 text-emerald-700 border-emerald-200',
        badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
        Icon: CheckCircle2,
      };
    default:
      return {
        ringClass: 'bg-slate-100 text-slate-600 border-slate-200',
        badgeClass: 'bg-slate-100 text-slate-600 border-slate-200',
        Icon: Activity,
      };
  }
}

function ColorizedDiff({ diffText }: { diffText: string }) {
  const lines = diffText.split(/\r?\n/);
  return (
    <pre className="text-[11px] font-mono leading-relaxed overflow-x-auto rounded-lg border border-slate-200 bg-slate-950 text-slate-200 p-3 max-h-64 overflow-y-auto">
      {lines.map((line, idx) => {
        let cls = 'text-slate-300';
        if (line.startsWith('+') && !line.startsWith('+++')) {
          cls = 'text-emerald-300 bg-emerald-950/60';
        } else if (line.startsWith('-') && !line.startsWith('---')) {
          cls = 'text-rose-300 bg-rose-950/60';
        } else if (line.startsWith('@@') || line.startsWith('+++') || line.startsWith('---')) {
          cls = 'text-indigo-300';
        }
        return (
          <div key={idx} className={`px-1.5 -mx-1.5 rounded-xs whitespace-pre ${cls}`}>
            {line || ' '}
          </div>
        );
      })}
    </pre>
  );
}

export function AgentHarnessPanel({ agents, onNotify }: AgentHarnessPanelProps) {
  const { t } = useI18n();

  const [status, setStatus] = useState<AutonomyStatus | null>(null);
  const [runs, setRuns] = useState<AgentRunRecord[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string>('');
  const [selectedRun, setSelectedRun] = useState<AgentRunRecord | null>(null);
  const [steps, setSteps] = useState<AgentRunStep[]>([]);
  const [streaming, setStreaming] = useState(false);

  const [orders, setOrders] = useState<StandingOrder[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  // Mission launcher state
  const [launchAgentId, setLaunchAgentId] = useState<string>(agents[0]?.id || '');
  const [autonomyLevel, setAutonomyLevel] = useState<HarnessAutonomyLevel>('l1_workspace');
  const [maxSteps, setMaxSteps] = useState<number>(8);
  const [goal, setGoal] = useState('');
  const [launching, setLaunching] = useState(false);

  // Approval gate state
  const [rejectReason, setRejectReason] = useState('');
  const [actingRun, setActingRun] = useState(false);

  // Collapsible step outputs
  const [expandedStepIds, setExpandedStepIds] = useState<Record<string, boolean>>({});

  // Standing order form & trigger state
  const [showOrderForm, setShowOrderForm] = useState(false);
  const [orderTitle, setOrderTitle] = useState('');
  const [orderObjective, setOrderObjective] = useState('');
  const [orderAgentId, setOrderAgentId] = useState<string>(agents[0]?.id || '');
  const [orderTriggerKind, setOrderTriggerKind] = useState<'daily_time' | 'interval_minutes'>('daily_time');
  const [orderDailyTime, setOrderDailyTime] = useState('09:00');
  const [orderIntervalMinutes, setOrderIntervalMinutes] = useState('120');
  const [orderAutonomy, setOrderAutonomy] = useState<HarnessAutonomyLevel>('l1_workspace');
  const [orderPreferLocal, setOrderPreferLocal] = useState(false);
  const [creatingOrder, setCreatingOrder] = useState(false);
  const [triggeringOrderId, setTriggeringOrderId] = useState<string | null>(null);

  const streamAbortRef = useRef<AbortController | null>(null);
  const selectedRunIdRef = useRef<string>('');
  selectedRunIdRef.current = selectedRunId;

  useEffect(() => {
    if (!launchAgentId && agents[0]?.id) setLaunchAgentId(agents[0].id);
    if (!orderAgentId && agents[0]?.id) setOrderAgentId(agents[0].id);
  }, [agents, launchAgentId, orderAgentId]);

  const upsertRun = useCallback((nextRun: AgentRunRecord) => {
    setRuns((prev) => {
      const idx = prev.findIndex((r) => r.id === nextRun.id);
      if (idx === -1) return [nextRun, ...prev];
      const clone = [...prev];
      clone[idx] = nextRun;
      return clone;
    });
    if (selectedRunIdRef.current === nextRun.id) {
      setSelectedRun(nextRun);
    }
  }, []);

  const refreshAll = useCallback(async (selectFirstIfEmpty = false) => {
    setRefreshing(true);
    try {
      const [statusRes, runsRes, ordersRes] = await Promise.allSettled([
        fetchAutonomyStatus(),
        fetchHarnessRuns({ limit: 30 }),
        fetchStandingOrders(),
      ]);
      if (statusRes.status === 'fulfilled') setStatus(statusRes.value);
      if (runsRes.status === 'fulfilled') {
        const list = runsRes.value.runs;
        setRuns(list);
        if (selectFirstIfEmpty && !selectedRunIdRef.current && list.length > 0) {
          setSelectedRunId(list[0].id);
          setSelectedRun(list[0]);
        }
      }
      if (ordersRes.status === 'fulfilled') setOrders(ordersRes.value.orders);

      const firstErr =
        (runsRes.status === 'rejected' && runsRes.reason) ||
        (ordersRes.status === 'rejected' && ordersRes.reason) ||
        (statusRes.status === 'rejected' && statusRes.reason);
      if (firstErr) {
        setError(firstErr instanceof Error ? firstErr.message : String(firstErr));
      } else {
        setError(null);
      }
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void refreshAll(true);
  }, [refreshAll]);

  // Load selected run detail + attach live SSE stream when active
  useEffect(() => {
    if (!selectedRunId) {
      setSelectedRun(null);
      setSteps([]);
      setStreaming(false);
      return;
    }

    let cancelled = false;
    streamAbortRef.current?.abort();
    const controller = new AbortController();
    streamAbortRef.current = controller;

    const loadAndStream = async () => {
      try {
        const detail = await fetchHarnessRunDetail(selectedRunId);
        if (cancelled) return;
        setSelectedRun(detail.run);
        setSteps(detail.steps);
        upsertRun(detail.run);

        if (!ACTIVE_STATUSES.has(detail.run.status)) {
          setStreaming(false);
          return;
        }

        setStreaming(true);
        await streamHarnessRun(
          selectedRunId,
          (evt) => {
            if (cancelled) return;
            if (evt.type === 'snapshot') {
              setSelectedRun(evt.run);
              setSteps(evt.steps);
              upsertRun(evt.run);
            } else if (evt.type === 'step') {
              setSteps((prev) => {
                if (prev.some((s) => s.id === evt.step.id)) return prev;
                return [...prev, evt.step].sort((a, b) => a.stepIndex - b.stepIndex);
              });
              if (evt.run) upsertRun(evt.run);
            } else if (evt.type === 'status') {
              upsertRun(evt.run);
            } else if (evt.type === 'done') {
              if (evt.run) upsertRun(evt.run);
              if (evt.steps) setSteps(evt.steps);
              setStreaming(false);
              void fetchAutonomyStatus().then(setStatus).catch(() => {});
            }
          },
          controller.signal
        );
        if (!cancelled) {
          setStreaming(false);
          const refreshed = await fetchHarnessRunDetail(selectedRunId).catch(() => null);
          if (refreshed && !cancelled) {
            setSelectedRun(refreshed.run);
            setSteps(refreshed.steps);
            upsertRun(refreshed.run);
          }
          void fetchAutonomyStatus().then(setStatus).catch(() => {});
        }
      } catch (err) {
        if (!cancelled && !(err instanceof Error && err.name === 'AbortError')) {
          setStreaming(false);
          setError(err instanceof Error ? err.message : String(err));
        }
      }
    };

    void loadAndStream();

    return () => {
      cancelled = true;
      controller.abort();
      setStreaming(false);
    };
  }, [selectedRunId, upsertRun]);

  const handleLaunch = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = goal.trim();
    if (!trimmed || launching) return;
    const agent = agents.find((a) => a.id === launchAgentId) || agents[0];
    if (!agent) return;

    setLaunching(true);
    setError(null);
    try {
      const res = await startHarnessRun({
        agentId: agent.id,
        agentName: agent.name,
        agentRole: agent.role,
        goal: trimmed,
        autonomyLevel,
        maxSteps,
        systemPrompt: agent.systemPrompt,
        trigger: 'manual_ui',
      });
      setGoal('');
      setSteps([]);
      upsertRun(res.run);
      setSelectedRunId(res.run.id);
      setSelectedRun(res.run);
      void fetchAutonomyStatus().then(setStatus).catch(() => {});
      onNotify?.(`${agent.name}: ${t('harness.status.running')}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLaunching(false);
    }
  };

  const handleApprove = async () => {
    if (!selectedRun || actingRun) return;
    setActingRun(true);
    setError(null);
    try {
      const res = await approveHarnessRun(selectedRun.id);
      upsertRun(res.run);
      setRejectReason('');
      onNotify?.(t('harness.approval.approveBtn'));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setActingRun(false);
    }
  };

  const handleReject = async () => {
    if (!selectedRun || actingRun) return;
    setActingRun(true);
    setError(null);
    try {
      const res = await rejectHarnessRun(selectedRun.id, rejectReason);
      upsertRun(res.run);
      setRejectReason('');
      onNotify?.(t('harness.approval.rejectBtn'));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setActingRun(false);
    }
  };

  const handleCancel = async () => {
    if (!selectedRun || actingRun) return;
    setActingRun(true);
    setError(null);
    try {
      const res = await cancelHarnessRun(selectedRun.id);
      upsertRun(res.run);
      setStreaming(false);
      onNotify?.(t('harness.status.cancelled'));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setActingRun(false);
    }
  };

  const handleToggleOrder = async (order: StandingOrder) => {
    try {
      const res = await updateStandingOrder(order.id, { enabled: !order.enabled });
      setOrders(res.orders);
      void fetchAutonomyStatus().then(setStatus).catch(() => {});
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteOrder = async (orderId: string) => {
    try {
      const res = await deleteStandingOrder(orderId);
      setOrders(res.orders);
      void fetchAutonomyStatus().then(setStatus).catch(() => {});
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleTriggerOrder = async (order: StandingOrder) => {
    if (triggeringOrderId) return;
    setTriggeringOrderId(order.id);
    setError(null);
    try {
      const res = await triggerStandingOrder(order.id);
      setOrders((prev) => prev.map((o) => (o.id === res.order.id ? res.order : o)));
      if (res.triggered && res.run) {
        upsertRun(res.run);
        setSelectedRunId(res.run.id);
        setSelectedRun(res.run);
        onNotify?.(`${order.title}: ${res.decision}`);
      } else {
        onNotify?.(`${order.title}: ${res.decision} — ${res.reason}`);
      }
      void fetchAutonomyStatus().then(setStatus).catch(() => {});
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setTriggeringOrderId(null);
    }
  };

  const handleCreateOrder = async (e: FormEvent) => {
    e.preventDefault();
    if (!orderTitle.trim() || !orderObjective.trim() || creatingOrder) return;
    const agent = agents.find((a) => a.id === orderAgentId) || agents[0];
    if (!agent) return;
    setCreatingOrder(true);
    setError(null);
    try {
      const res = await createStandingOrder({
        agentId: agent.id,
        agentName: agent.name,
        agentRole: agent.role,
        title: orderTitle.trim(),
        objective: orderObjective.trim(),
        triggerKind: orderTriggerKind,
        dailyTime: orderDailyTime || '09:00',
        intervalMinutes: Math.max(5, Number(orderIntervalMinutes) || 120),
        autonomyLevel: orderAutonomy,
        enabled: false,
        preferLocalLlm: orderPreferLocal,
      });
      setOrders(res.orders);
      setOrderTitle('');
      setOrderObjective('');
      setShowOrderForm(false);
      void fetchAutonomyStatus().then(setStatus).catch(() => {});
      onNotify?.(res.order.title);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setCreatingOrder(false);
    }
  };

  const exampleGoals = useMemo(
    () => [
      t('harness.launcher.example1'),
      t('harness.launcher.example2'),
      t('harness.launcher.example3'),
    ],
    [t]
  );

  const statusLabel = (s: HarnessRunStatus) => t(`harness.status.${s}`);
  const stepKindLabel = (k: HarnessStepKind) => t(`harness.step.${k}`);
  const isSelectedActive = selectedRun ? ACTIVE_STATUSES.has(selectedRun.status) : false;

  return (
    <div className="space-y-5">
      {/* Header Metrics Strip */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-indigo-50 border border-indigo-200 flex items-center justify-center shrink-0">
              <Bot className="w-4.5 h-4.5 text-indigo-600" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-slate-900 truncate">
                {t('harness.title')}
              </h3>
              <p className="text-xs text-slate-500 truncate mt-0.5">
                {t('harness.subtitle')}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void refreshAll(false)}
            className="inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            {t('harness.refresh')}
          </button>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
          <div className="p-3.5 rounded-xl bg-indigo-50/60 border border-indigo-100">
            <p className="text-xs text-indigo-700/80 font-medium">
              {t('harness.metrics.activeRuns')}
            </p>
            <p className="text-xl font-semibold text-indigo-950 tabular-nums mt-1 flex items-center gap-2">
              {status?.activeRuns ?? runs.filter((r) => ACTIVE_STATUSES.has(r.status)).length}
              {(status?.activeRuns ?? 0) > 0 && (
                <span className="w-2 h-2 rounded-full bg-indigo-500 animate-pulse" />
              )}
            </p>
          </div>
          <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-slate-200/80">
            <p className="text-xs text-slate-500 font-medium">
              {t('harness.metrics.runsToday')}
            </p>
            <p className="text-xl font-semibold text-slate-900 tabular-nums font-mono mt-1">
              {status?.runsToday ?? 0}
              <span className="text-sm font-normal text-slate-400">
                {' '}
                / {status?.dailyBudgetCap ?? 20}
              </span>
            </p>
          </div>
          <div className="p-3.5 rounded-xl bg-emerald-50/60 border border-emerald-100">
            <p className="text-xs text-emerald-700 font-medium">
              {t('harness.metrics.enabledOrders')}
            </p>
            <p className="text-xl font-semibold text-emerald-900 tabular-nums mt-1">
              {status?.enabledOrders ?? orders.filter((o) => o.enabled).length}
              <span className="text-sm font-normal text-emerald-700/60">
                {' '}
                / {status?.totalOrders ?? orders.length}
              </span>
            </p>
          </div>
          <div className="p-3.5 rounded-xl bg-amber-50/50 border border-amber-100">
            <p className="text-xs text-amber-800/80 font-medium">
              {t('harness.metrics.autonomyState')}
            </p>
            <p className="text-sm font-semibold text-amber-900 mt-2 flex items-center gap-1.5">
              <span
                className={`w-2 h-2 rounded-full ${
                  status?.enabled ? 'bg-emerald-500' : 'bg-amber-400'
                }`}
              />
              {status?.enabled
                ? t('harness.metrics.autonomyOn')
                : t('harness.metrics.autonomyOff')}
            </p>
          </div>
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="px-4 py-3 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-xl flex items-center justify-between gap-3"
        >
          <span className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span className="truncate">{error}</span>
          </span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-rose-500 hover:text-rose-800 text-xs shrink-0"
          >
            ✕
          </button>
        </div>
      )}

      {/* Mission Launcher */}
      <form
        onSubmit={handleLaunch}
        className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
      >
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-indigo-600" />
          <h4 className="text-sm font-semibold text-slate-900">{t('harness.launcher.title')}</h4>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label
              htmlFor="harness-agent-select"
              className="block text-xs font-medium text-slate-600 mb-1"
            >
              {t('harness.launcher.agentLabel')}
            </label>
            <select
              id="harness-agent-select"
              value={launchAgentId}
              onChange={(e) => setLaunchAgentId(e.target.value)}
              className="w-full min-h-[38px] px-3 py-1.5 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg text-slate-800"
            >
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} · {a.role}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="harness-autonomy-select"
              className="block text-xs font-medium text-slate-600 mb-1"
            >
              {t('harness.launcher.autonomyLabel')}
            </label>
            <select
              id="harness-autonomy-select"
              value={autonomyLevel}
              onChange={(e) => setAutonomyLevel(e.target.value as HarnessAutonomyLevel)}
              className="w-full min-h-[38px] px-3 py-1.5 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg text-slate-800"
            >
              <option value="l1_workspace">{t('harness.launcher.autonomyL1')}</option>
              <option value="l0_supervised">{t('harness.launcher.autonomyL0')}</option>
              <option value="l2_observe">{t('harness.launcher.autonomyL2')}</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="harness-maxsteps-select"
              className="block text-xs font-medium text-slate-600 mb-1"
            >
              {t('harness.launcher.maxStepsLabel')}
            </label>
            <select
              id="harness-maxsteps-select"
              value={maxSteps}
              onChange={(e) => setMaxSteps(Number(e.target.value))}
              className="w-full min-h-[38px] px-3 py-1.5 text-xs font-mono bg-[#F8FAFC] border border-slate-200 rounded-lg text-slate-800"
            >
              <option value={4}>4</option>
              <option value={8}>8</option>
              <option value={12}>12</option>
            </select>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="text"
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            placeholder={t('harness.launcher.goalPlaceholder')}
            className="flex-1 min-h-[42px] px-3.5 py-2 text-sm bg-[#F8FAFC] border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
          />
          <button
            type="submit"
            disabled={launching || !goal.trim() || agents.length === 0}
            className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            {launching ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Play className="w-3.5 h-3.5" />
            )}
            {launching ? t('harness.launcher.launching') : t('harness.launcher.launchBtn')}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {exampleGoals.map((ex) => (
            <button
              key={ex}
              type="button"
              onClick={() => setGoal(ex)}
              className="px-2.5 py-1 text-[11px] font-medium text-slate-600 bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 border border-slate-200/80 hover:border-indigo-200 rounded-full transition-colors"
            >
              {ex}
            </button>
          ))}
        </div>
      </form>

      {/* Split Live Trace & Run History */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left: Recent Runs */}
        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
            <h4 className="text-xs font-semibold text-slate-900 uppercase tracking-wide">
              {t('harness.runs.title')} ({runs.length})
            </h4>
          </div>

          {runs.length === 0 ? (
            <p className="p-6 text-xs text-slate-500 text-center leading-relaxed">
              {t('harness.runs.empty')}
            </p>
          ) : (
            <div className="divide-y divide-slate-100 max-h-[580px] overflow-y-auto">
              {runs.map((run) => {
                const selected = run.id === selectedRunId;
                return (
                  <button
                    key={run.id}
                    type="button"
                    onClick={() => setSelectedRunId(run.id)}
                    className={`w-full text-left p-3.5 transition-colors space-y-2 ${
                      selected
                        ? 'bg-indigo-50/70 border-l-2 border-indigo-600'
                        : 'hover:bg-slate-50 border-l-2 border-transparent'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 truncate">
                        {run.agentName}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium rounded-full border whitespace-nowrap shrink-0 ${getStatusBadgeClass(
                          run.status
                        )}`}
                      >
                        {run.status === 'running' && (
                          <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 animate-pulse" />
                        )}
                        {run.status === 'waiting_approval' && (
                          <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                        )}
                        {statusLabel(run.status)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 line-clamp-2 leading-snug">{run.goal}</p>
                    <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-400">
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-mono">
                        <Wrench className="w-2.5 h-2.5" />
                        {run.toolCallsCount}
                      </span>
                      {run.verified && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-medium">
                          <ShieldCheck className="w-2.5 h-2.5" />
                          {typeof run.criticScore === 'number' ? run.criticScore : 'OK'}
                        </span>
                      )}
                      <span className="font-mono">
                        {t('harness.runs.stepProgress', {
                          current: run.currentStep,
                          max: run.maxSteps,
                        })}
                      </span>
                      <span className="ml-auto font-mono">{formatShortTime(run.createdAt)}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Selected Run Detail */}
        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-5 space-y-4 min-h-[360px]">
          {!selectedRun ? (
            <div className="h-full min-h-[300px] flex flex-col items-center justify-center text-center gap-2 text-slate-400">
              <Cpu className="w-8 h-8 text-slate-300" />
              <p className="text-xs">{t('harness.runs.selectHint')}</p>
            </div>
          ) : (
            <>
              {/* Run Header */}
              <div className="flex flex-wrap items-start justify-between gap-3 pb-3.5 border-b border-slate-100">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="text-sm font-semibold text-slate-900">
                      {selectedRun.agentName}
                    </h4>
                    <span className="text-xs text-slate-500">{selectedRun.agentRole}</span>
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded-full border ${getStatusBadgeClass(
                        selectedRun.status
                      )}`}
                    >
                      {selectedRun.status === 'running' && (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      )}
                      {statusLabel(selectedRun.status)}
                    </span>
                    {streaming && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded-full bg-indigo-600 text-white">
                        <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                        {t('harness.runs.live')}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 font-mono">
                    <span>{selectedRun.autonomyLevel}</span>
                    <span>·</span>
                    <span>
                      {t('harness.runs.stepProgress', {
                        current: selectedRun.currentStep,
                        max: selectedRun.maxSteps,
                      })}
                    </span>
                    <span>·</span>
                    <span>
                      {t('harness.runs.toolCalls', { count: selectedRun.toolCallsCount })}
                    </span>
                    {selectedRun.usedProvider && (
                      <>
                        <span>·</span>
                        <span>
                          {selectedRun.usedProvider}
                          {selectedRun.usedModel ? ` / ${selectedRun.usedModel}` : ''}
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {selectedRun.verified && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      {t('harness.detail.verified')}
                      {typeof selectedRun.criticScore === 'number' && (
                        <span className="font-mono ml-1">
                          {t('harness.detail.criticScore', { score: selectedRun.criticScore })}
                        </span>
                      )}
                    </span>
                  )}
                  {isSelectedActive && (
                    <button
                      type="button"
                      disabled={actingRun}
                      onClick={() => void handleCancel()}
                      className="inline-flex items-center gap-1 min-h-[32px] px-3 py-1 text-xs font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg transition-colors disabled:opacity-50"
                    >
                      <Square className="w-3 h-3 fill-current" />
                      {t('harness.detail.cancelBtn')}
                    </button>
                  )}
                </div>
              </div>

              {/* Goal & Critic Note */}
              <div className="p-3.5 rounded-lg bg-[#F8FAFC] border border-slate-200/80 space-y-1.5">
                <p className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
                  {t('harness.detail.goalLabel')}
                </p>
                <p className="text-sm text-slate-800 leading-relaxed">{selectedRun.goal}</p>
                {selectedRun.criticNote && (
                  <p className="text-xs text-emerald-800 bg-emerald-50/80 border border-emerald-200 rounded-md px-2.5 py-1.5 mt-2">
                    {selectedRun.criticNote}
                  </p>
                )}
              </div>

              {/* Inline Approval Gate Card */}
              {selectedRun.status === 'waiting_approval' && selectedRun.pendingApproval && (
                <div className="p-4 rounded-xl bg-amber-50/90 border border-amber-300 space-y-3">
                  <div className="flex items-center gap-2 text-amber-900">
                    <ShieldAlert className="w-4.5 h-4.5 shrink-0" />
                    <h5 className="text-sm font-semibold">{t('harness.approval.title')}</h5>
                    <span className="ml-auto px-2 py-0.5 text-[11px] font-mono bg-white/80 border border-amber-200 rounded-md text-amber-800">
                      {t('harness.approval.toolLabel')}: {selectedRun.pendingApproval.toolName}
                    </span>
                  </div>
                  <p className="text-xs text-amber-900 leading-relaxed">
                    {selectedRun.pendingApproval.reason}
                  </p>
                  {selectedRun.pendingApproval.argsPreview && (
                    <pre className="text-[11px] font-mono bg-white/90 border border-amber-200 rounded-lg p-2.5 text-slate-800 overflow-x-auto max-h-40 overflow-y-auto">
                      {selectedRun.pendingApproval.argsPreview}
                    </pre>
                  )}
                  {selectedRun.pendingApproval.diffText && (
                    <div className="space-y-1">
                      <p className="text-[11px] font-medium text-amber-800">
                        {t('harness.approval.diffTitle')}
                      </p>
                      <ColorizedDiff diffText={selectedRun.pendingApproval.diffText} />
                    </div>
                  )}
                  <div className="flex flex-col sm:flex-row gap-2 pt-1">
                    <input
                      type="text"
                      value={rejectReason}
                      onChange={(e) => setRejectReason(e.target.value)}
                      placeholder={t('harness.approval.reasonPlaceholder')}
                      className="flex-1 min-h-[36px] px-3 py-1.5 text-xs bg-white border border-amber-200 rounded-lg text-slate-800"
                    />
                    <button
                      type="button"
                      disabled={actingRun}
                      onClick={() => void handleApprove()}
                      className="inline-flex items-center justify-center gap-1.5 min-h-[36px] px-4 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {t('harness.approval.approveBtn')}
                    </button>
                    <button
                      type="button"
                      disabled={actingRun}
                      onClick={() => void handleReject()}
                      className="inline-flex items-center justify-center gap-1.5 min-h-[36px] px-4 py-1.5 text-xs font-semibold text-rose-700 bg-white hover:bg-rose-50 border border-rose-200 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      {t('harness.approval.rejectBtn')}
                    </button>
                  </div>
                </div>
              )}

              {/* Artifacts Chips */}
              {selectedRun.artifacts && selectedRun.artifacts.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-xs font-semibold text-slate-700">
                    {t('harness.detail.artifactsTitle')} ({selectedRun.artifacts.length})
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {selectedRun.artifacts.map((art) => (
                      <span
                        key={art}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-mono bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-lg"
                      >
                        <FileCode2 className="w-3.5 h-3.5 text-emerald-600" />
                        {art}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Error Banner */}
              {selectedRun.error && (
                <div className="p-3.5 rounded-lg bg-rose-50 border border-rose-200 space-y-1">
                  <p className="text-xs font-semibold text-rose-800">
                    {t('harness.detail.errorTitle')}
                  </p>
                  <p className="text-xs text-rose-700 font-mono whitespace-pre-wrap break-words">
                    {selectedRun.error}
                  </p>
                </div>
              )}

              {/* Step-by-Step Timeline */}
              <div className="space-y-2.5">
                <p className="text-xs font-semibold text-slate-700">
                  {t('harness.detail.timelineTitle')} ({steps.length})
                </p>

                {steps.length === 0 ? (
                  <p className="text-xs text-slate-400 py-6 text-center border border-dashed border-slate-200 rounded-xl">
                    {t('harness.detail.noSteps')}
                  </p>
                ) : (
                  <div className="space-y-2.5 border-l-2 border-slate-200 pl-4 ml-2.5">
                    {steps.map((step) => {
                      const style = getStepStyle(step.kind, step.ok);
                      const StepIcon = style.Icon;
                      const outText = step.output || '';
                      const isLong = outText.length > 280 || outText.split('\n').length > 6;
                      const expanded = Boolean(expandedStepIds[step.id]);
                      const displayOut =
                        isLong && !expanded ? `${outText.slice(0, 280)}…` : outText;

                      return (
                        <div
                          key={step.id}
                          className="relative bg-[#F8FAFC] border border-slate-200/90 rounded-xl p-3 space-y-2"
                        >
                          <span
                            className={`absolute -left-[27px] top-3 w-5 h-5 rounded-full border flex items-center justify-center ${style.ringClass}`}
                          >
                            <StepIcon className="w-2.5 h-2.5" />
                          </span>

                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                              <span
                                className={`px-1.5 py-0.5 text-[10px] font-semibold rounded border ${style.badgeClass}`}
                              >
                                {stepKindLabel(step.kind)}
                              </span>
                              <span className="text-xs font-semibold text-slate-900 truncate">
                                {step.title}
                              </span>
                              {step.toolName && (
                                <span className="px-1.5 py-0.5 text-[10px] font-mono bg-white border border-slate-200 rounded text-slate-600">
                                  {step.toolName}
                                </span>
                              )}
                            </div>
                            <span className="text-[10px] font-mono text-slate-400 whitespace-nowrap">
                              #{step.stepIndex} · {step.durationMs}ms
                            </span>
                          </div>

                          {step.argsJson && (
                            <pre className="text-[11px] font-mono bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-600 overflow-x-auto max-h-28 overflow-y-auto">
                              {step.argsJson}
                            </pre>
                          )}

                          {outText && (
                            <div className="space-y-1">
                              <pre className="text-[11px] font-mono whitespace-pre-wrap break-words text-slate-700 leading-relaxed bg-white border border-slate-200/80 rounded-lg p-2.5">
                                {displayOut}
                              </pre>
                              {isLong && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedStepIds((prev) => ({
                                      ...prev,
                                      [step.id]: !prev[step.id],
                                    }))
                                  }
                                  className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 hover:underline"
                                >
                                  {expanded ? (
                                    <ChevronUp className="w-3 h-3" />
                                  ) : (
                                    <ChevronDown className="w-3 h-3" />
                                  )}
                                  {expanded
                                    ? t('harness.detail.collapseOutput')
                                    : t('harness.detail.expandOutput')}
                                </button>
                              )}
                            </div>
                          )}

                          {step.diffText && <ColorizedDiff diffText={step.diffText} />}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Final Summary */}
              {selectedRun.finalSummary && (
                <div className="p-4 rounded-xl bg-emerald-50/40 border border-emerald-200 space-y-2">
                  <p className="text-xs font-semibold text-emerald-800 flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {t('harness.detail.summaryTitle')}
                  </p>
                  <MarkdownView content={selectedRun.finalSummary} />
                </div>
              )}
            </>
          )}
        </div>
      </section>

      {/* Standing Orders (自驱职责看板) */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h4 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Clock className="w-4 h-4 text-amber-600" />
              {t('harness.orders.title')}
            </h4>
            <p className="text-xs text-slate-500 mt-0.5">{t('harness.orders.subtitle')}</p>
          </div>
          <button
            type="button"
            onClick={() => setShowOrderForm((v) => !v)}
            className="inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            {t('harness.orders.newBtn')}
          </button>
        </div>

        {showOrderForm && (
          <form
            onSubmit={handleCreateOrder}
            className="p-4 rounded-xl bg-[#F8FAFC] border border-slate-200 space-y-3"
          >
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  {t('harness.orders.titleLabel')}
                </label>
                <input
                  type="text"
                  value={orderTitle}
                  onChange={(e) => setOrderTitle(e.target.value)}
                  className="w-full min-h-[36px] px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  {t('harness.launcher.agentLabel')}
                </label>
                <select
                  value={orderAgentId}
                  onChange={(e) => setOrderAgentId(e.target.value)}
                  className="w-full min-h-[36px] px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                >
                  {agents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} · {a.role}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                {t('harness.orders.objectiveLabel')}
              </label>
              <textarea
                rows={2}
                value={orderObjective}
                onChange={(e) => setOrderObjective(e.target.value)}
                className="w-full p-2.5 text-xs bg-white border border-slate-200 rounded-lg"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  {t('harness.orders.scheduleLabel')}
                </label>
                <select
                  value={orderTriggerKind}
                  onChange={(e) =>
                    setOrderTriggerKind(e.target.value as 'daily_time' | 'interval_minutes')
                  }
                  className="w-full min-h-[36px] px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                >
                  <option value="daily_time">{t('harness.orders.scheduleDaily')}</option>
                  <option value="interval_minutes">{t('harness.orders.scheduleInterval')}</option>
                </select>
              </div>

              {orderTriggerKind === 'daily_time' ? (
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    {t('harness.orders.timeLabel')}
                  </label>
                  <input
                    type="text"
                    value={orderDailyTime}
                    onChange={(e) => setOrderDailyTime(e.target.value)}
                    placeholder="09:00"
                    className="w-full min-h-[36px] px-3 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-lg"
                  />
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    {t('harness.orders.intervalLabel')}
                  </label>
                  <input
                    type="number"
                    min={5}
                    value={orderIntervalMinutes}
                    onChange={(e) => setOrderIntervalMinutes(e.target.value)}
                    className="w-full min-h-[36px] px-3 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-lg"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  {t('harness.launcher.autonomyLabel')}
                </label>
                <select
                  value={orderAutonomy}
                  onChange={(e) => setOrderAutonomy(e.target.value as HarnessAutonomyLevel)}
                  className="w-full min-h-[36px] px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                >
                  <option value="l1_workspace">{t('harness.launcher.autonomyL1')}</option>
                  <option value="l0_supervised">{t('harness.launcher.autonomyL0')}</option>
                  <option value="l2_observe">{t('harness.launcher.autonomyL2')}</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={orderPreferLocal}
                  onChange={(e) => setOrderPreferLocal(e.target.checked)}
                  className="rounded border-slate-300"
                />
                {t('harness.orders.preferLocal')}
              </label>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowOrderForm(false)}
                  className="px-3 py-1.5 text-xs text-slate-600"
                >
                  {t('harness.orders.cancelBtn')}
                </button>
                <button
                  type="submit"
                  disabled={creatingOrder || !orderTitle.trim() || !orderObjective.trim()}
                  className="px-3.5 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg disabled:opacity-50"
                >
                  {t('harness.orders.createBtn')}
                </button>
              </div>
            </div>
          </form>
        )}

        {orders.length === 0 ? (
          <p className="text-xs text-slate-500 text-center py-6">{t('harness.orders.empty')}</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {orders.map((order) => {
              const isTriggering = triggeringOrderId === order.id;
              const scheduleText =
                order.triggerKind === 'daily_time'
                  ? t('harness.orders.dailyAt', { time: order.dailyTime })
                  : t('harness.orders.everyMinutes', { minutes: order.intervalMinutes });
              const decisionLabel =
                order.lastDecision === 'act'
                  ? t('harness.orders.decisionAct')
                  : order.lastDecision === 'idle_noop'
                    ? t('harness.orders.decisionIdle')
                    : order.lastDecision;

              return (
                <div
                  key={order.id}
                  className="rounded-xl border border-slate-200 bg-[#F8FAFC] p-4 space-y-3 flex flex-col justify-between"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h5 className="text-sm font-semibold text-slate-900 truncate">
                          {order.title}
                        </h5>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          {order.agentName} · {order.agentRole}
                        </p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={order.enabled}
                        aria-label={order.enabled ? t('harness.orders.enabled') : t('harness.orders.disabled')}
                        onClick={() => void handleToggleOrder(order)}
                        className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                          order.enabled ? 'bg-emerald-600' : 'bg-slate-300'
                        }`}
                      >
                        <span
                          className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                            order.enabled ? 'translate-x-4' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>

                    <p className="text-xs text-slate-600 leading-relaxed line-clamp-2">
                      {order.objective}
                    </p>

                    <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                      <span className="px-2 py-0.5 rounded-full bg-white border border-slate-200 text-slate-700 font-mono">
                        {scheduleText}
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-700 font-mono">
                        {t('harness.orders.runCount', { count: order.runCount })}
                      </span>
                      {decisionLabel && (
                        <span
                          className={`px-2 py-0.5 rounded-full border font-medium ${
                            order.lastDecision === 'act'
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                              : 'bg-slate-100 border-slate-200 text-slate-600'
                          }`}
                        >
                          {t('harness.orders.lastDecision', { decision: decisionLabel })}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200/80">
                    <button
                      type="button"
                      disabled={isTriggering}
                      onClick={() => void handleTriggerOrder(order)}
                      className="inline-flex items-center gap-1.5 min-h-[32px] px-3 py-1 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                    >
                      {isTriggering ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Play className="w-3.5 h-3.5" />
                      )}
                      {isTriggering
                        ? t('harness.orders.triggering')
                        : t('harness.orders.triggerBtn')}
                    </button>

                    <button
                      type="button"
                      aria-label={t('harness.common.delete')}
                      onClick={() => void handleDeleteOrder(order.id)}
                      className="min-w-[32px] min-h-[32px] flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 border border-slate-200 rounded-lg transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
