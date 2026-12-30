import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  Copy,
  Cpu,
  Eye,
  Keyboard,
  MousePointerClick,
  Play,
  Radio,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
} from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import type { LanMachine } from '../types';
import {
  captureRemoteScreenshot,
  executeRemoteGuiAction,
  fetchLlmPool,
  fetchRemotePolicy,
  planRemoteGuiStep,
  saveRemotePolicy,
  testLanLlmPool,
  type GuiActionPayload,
  type LlmPoolResponse,
  type RemotePolicyConfig,
} from '../lib/apiClient';

interface RemoteControlPanelProps {
  machines: LanMachine[];
}

type ExtendedMachine = LanMachine & {
  screenEnabled?: boolean;
  guiControlEnabled?: boolean;
  healthAlerts?: string[];
  localModels?: Array<{ id: string; provider: string; sizeMb: number }>;
  transport?: string;
};

export function RemoteControlPanel({ machines }: RemoteControlPanelProps) {
  const { t } = useI18n();
  const realNodes = (machines as ExtendedMachine[]).filter(
    (m) => m.connectionType === 'real_lan' && m.status !== 'offline'
  );
  const [selectedId, setSelectedId] = useState<string>('');
  const [policy, setPolicy] = useState<RemotePolicyConfig>({
    lanTokenPoolOpen: false,
    hostScreenEnabled: false,
    hostGuiControlEnabled: false,
    guiMode: 'step_approval',
    guiMaxSteps: 6,
  });
  const [pool, setPool] = useState<LlmPoolResponse | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  // Token Pool quick test
  const [testPrompt, setTestPrompt] = useState('用一句话确认局域网本地算力池已连通');
  const [testReply, setTestReply] = useState('');
  const [testingPool, setTestingPool] = useState(false);

  // Screen monitoring state
  const [screenshot, setScreenshot] = useState<{ b64: string; width: number; height: number } | null>(null);
  const [liveMode, setLiveMode] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [targetPt, setTargetPt] = useState<{ x: number; y: number } | null>(null);
  const [typeInput, setTypeInput] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // AI GUI Operator state
  const [guiGoal, setGuiGoal] = useState('');
  const [planning, setPlanning] = useState(false);
  const [proposed, setProposed] = useState<{
    observation: string;
    thought: string;
    riskLevel: string;
    action: GuiActionPayload;
    provider: string;
    model: string;
  } | null>(null);
  const [executing, setExecuting] = useState(false);
  const liveTimerRef = useRef<number | null>(null);

  const activeNode = realNodes.find((n) => n.id === selectedId) || realNodes[0] || null;

  const refreshMeta = useCallback(async () => {
    try {
      const [pol, pl] = await Promise.all([fetchRemotePolicy(), fetchLlmPool()]);
      setPolicy(pol);
      setPool(pl);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    void refreshMeta();
  }, [refreshMeta]);

  useEffect(() => {
    if (!selectedId && realNodes.length > 0) {
      setSelectedId(realNodes[0].id);
    }
  }, [realNodes, selectedId]);

  const handleTogglePolicy = async (patch: Partial<RemotePolicyConfig>) => {
    setErrorMsg(null);
    try {
      const next = await saveRemotePolicy(patch);
      setPolicy(next);
      setStatusMsg(t('remote.policySaved'));
      if (patch.hostScreenEnabled === false) {
        setLiveMode(false);
        setScreenshot(null);
      }
      setTimeout(() => void refreshMeta(), 400);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    }
  };

  const handleCapture = useCallback(async () => {
    if (!activeNode) return;
    setCapturing(true);
    setErrorMsg(null);
    try {
      const res = await captureRemoteScreenshot(activeNode.id, 960, 68);
      if (res.ok && res.dataB64) {
        setScreenshot({ b64: res.dataB64, width: res.width, height: res.height });
      }
    } catch (e) {
      setLiveMode(false);
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setCapturing(false);
    }
  }, [activeNode]);

  useEffect(() => {
    if (liveMode && activeNode) {
      void handleCapture();
      liveTimerRef.current = window.setInterval(() => void handleCapture(), 1200);
    }
    return () => {
      if (liveTimerRef.current !== null) {
        window.clearInterval(liveTimerRef.current);
        liveTimerRef.current = null;
      }
    };
  }, [liveMode, activeNode, handleCapture]);

  const handleImageClick = (e: MouseEvent<HTMLImageElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = Math.round(((e.clientX - rect.left) / rect.width) * 1000);
    const y = Math.round(((e.clientY - rect.top) / rect.height) * 1000);
    setTargetPt({ x: Math.max(0, Math.min(1000, x)), y: Math.max(0, Math.min(1000, y)) });
  };

  const runGuiAction = async (action: GuiActionPayload, dryRun = false) => {
    if (!activeNode) return;
    setExecuting(true);
    setErrorMsg(null);
    try {
      const res = await executeRemoteGuiAction(activeNode.id, action, dryRun);
      setStatusMsg(res.message);
      if (res.afterScreenshotB64) {
        setScreenshot({
          b64: res.afterScreenshotB64,
          width: res.width || screenshot?.width || 960,
          height: res.height || screenshot?.height || 540,
        });
      }
      setProposed(null);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setExecuting(false);
    }
  };

  const handlePlanStep = async () => {
    if (!activeNode || !guiGoal.trim()) return;
    setPlanning(true);
    setErrorMsg(null);
    try {
      const res = await planRemoteGuiStep(activeNode.id, guiGoal.trim(), screenshot?.b64);
      setScreenshot({ b64: res.screenshotB64, width: screenshot?.width || 960, height: screenshot?.height || 540 });
      setProposed(res);
      if (res.action.kind === 'click' || res.action.kind === 'move') {
        setTargetPt({ x: res.action.x, y: res.action.y });
      }
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setPlanning(false);
    }
  };

  const handleTestPool = async () => {
    setTestingPool(true);
    setTestReply('');
    setErrorMsg(null);
    try {
      const model = pool?.models[0]?.id || 'auto';
      const reply = await testLanLlmPool(model, testPrompt);
      setTestReply(reply);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setTestingPool(false);
    }
  };

  const handleCopyGateway = async () => {
    if (!pool?.openaiBaseUrl) return;
    await navigator.clipboard.writeText(pool.openaiBaseUrl).catch(() => {});
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 1800);
  };

  return (
    <section className="space-y-4">
      {/* 1. LAN Local LLM Token Broadcast Pool */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Radio className="w-4 h-4 text-indigo-600" />
            <h3 className="text-sm font-semibold text-slate-900">{t('remote.poolTitle')}</h3>
            <span
              className={`px-2 py-0.5 text-[10px] font-medium rounded-full ${
                pool?.broadcastActive
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-slate-100 text-slate-600'
              }`}
            >
              {pool?.modelCount || 0} {t('remote.modelsCount')}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={policy.lanTokenPoolOpen}
                onChange={(e) => void handleTogglePolicy({ lanTokenPoolOpen: e.target.checked })}
                className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              {t('remote.poolOpenToggle')}
            </label>
            <button
              type="button"
              onClick={() => void refreshMeta()}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-slate-50 border border-slate-200 rounded-md text-slate-700 hover:bg-slate-100"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {t('common.refresh')}
            </button>
          </div>
        </div>

        <p className="text-xs text-slate-600">{t('remote.poolDesc')}</p>

        {pool && (
          <div className="flex flex-wrap items-center gap-2 p-3 rounded-lg bg-slate-50 border border-slate-200">
            <span className="text-[11px] font-semibold text-slate-700">OpenAI Base URL:</span>
            <code className="flex-1 min-w-[200px] text-xs font-mono text-indigo-700 truncate">
              {pool.openaiBaseUrl}
            </code>
            <button
              type="button"
              onClick={() => void handleCopyGateway()}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-slate-900 text-white rounded-md"
            >
              {copiedUrl ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              {copiedUrl ? t('common.copied') : t('common.copy')}
            </button>
          </div>
        )}

        {pool && pool.models.length > 0 ? (
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {pool.models.map((m) => (
              <div key={`${m.machineId}-${m.id}`} className="p-2.5 rounded-lg border border-slate-200 bg-indigo-50/40">
                <div className="text-xs font-semibold text-slate-900 truncate">{m.id}</div>
                <div className="text-[11px] text-slate-500 flex items-center gap-1.5 mt-0.5 truncate">
                  <Cpu className="w-3 h-3 shrink-0" />
                  <span className="truncate">{m.machineName} · {m.provider}</span>
                  {m.sizeMb > 0 && <span>{(m.sizeMb / 1024).toFixed(1)}G</span>}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="text-xs text-slate-500 bg-slate-50 border border-dashed border-slate-200 rounded-lg p-3">
            {t('remote.poolEmpty')}
          </div>
        )}

        {pool && pool.models.length > 0 && (
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              value={testPrompt}
              onChange={(e) => setTestPrompt(e.target.value)}
              className="flex-1 px-3 py-1.5 text-xs border border-slate-200 rounded-md"
            />
            <button
              type="button"
              disabled={testingPool}
              onClick={() => void handleTestPool()}
              className="inline-flex items-center justify-center gap-1 px-3 py-1.5 text-xs font-medium bg-indigo-600 text-white rounded-md hover:bg-indigo-700 disabled:opacity-50 shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              {t('remote.poolTestBtn')}
            </button>
          </div>
        )}
        {testReply && (
          <div className="text-xs text-slate-800 bg-indigo-50 border border-indigo-200 rounded-md p-2.5 whitespace-pre-wrap">
            {testReply}
          </div>
        )}
      </div>

      {/* 2. Opt-In Remote Screen Monitoring & Visual GUI Operator */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Eye className="w-4 h-4 text-emerald-700" />
            <h3 className="text-sm font-semibold text-slate-900">{t('remote.screenTitle')}</h3>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium rounded-full bg-amber-100 text-amber-800">
              <ShieldCheck className="w-3 h-3" />
              {t('remote.optInBadge')}
            </span>
          </div>
          {liveMode && (
            <button
              type="button"
              onClick={() => {
                setLiveMode(false);
                setProposed(null);
              }}
              className="inline-flex items-center gap-1 px-3 py-1 text-xs font-medium bg-rose-600 text-white rounded-md hover:bg-rose-700"
            >
              <Square className="w-3 h-3" />
              {t('remote.emergencyStop')}
            </button>
          )}
        </div>

        {/* Opt-In Privacy Switches */}
        <div className="grid gap-3 md:grid-cols-3 p-3.5 rounded-lg bg-slate-50 border border-slate-200">
          <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={policy.hostScreenEnabled}
              onChange={(e) => void handleTogglePolicy({ hostScreenEnabled: e.target.checked })}
              className="mt-0.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
            />
            <div>
              <div className="font-semibold text-slate-900">{t('remote.enableScreen')}</div>
              <div className="text-[11px] text-slate-500">{t('remote.enableScreenHint')}</div>
            </div>
          </label>
          <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={policy.hostGuiControlEnabled}
              onChange={(e) => void handleTogglePolicy({ hostGuiControlEnabled: e.target.checked })}
              className="mt-0.5 rounded border-slate-300 text-rose-600 focus:ring-rose-500"
            />
            <div>
              <div className="font-semibold text-slate-900">{t('remote.enableGui')}</div>
              <div className="text-[11px] text-slate-500">{t('remote.enableGuiHint')}</div>
            </div>
          </label>
          <div className="space-y-1">
            <div className="text-xs font-semibold text-slate-900">{t('remote.guiModeLabel')}</div>
            <select
              value={policy.guiMode}
              onChange={(e) =>
                void handleTogglePolicy({
                  guiMode: e.target.value as RemotePolicyConfig['guiMode'],
                })
              }
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
            >
              <option value="observe">{t('remote.modeObserve')}</option>
              <option value="step_approval">{t('remote.modeStep')}</option>
              <option value="auto_loop">{t('remote.modeAuto')}</option>
            </select>
          </div>
        </div>

        {/* Node Picker + Watchdog Alerts */}
        {realNodes.length === 0 ? (
          <div className="text-xs text-slate-500 p-4 rounded-lg border border-dashed border-slate-200">
            {t('remote.noNodes')}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {realNodes.map((n) => (
              <button
                key={n.id}
                type="button"
                onClick={() => {
                  setSelectedId(n.id);
                  setScreenshot(null);
                  setProposed(null);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                  activeNode?.id === n.id
                    ? 'bg-emerald-50 border-emerald-400 text-emerald-900'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <span>{n.name}</span>
                <span className="text-[10px] text-slate-500">
                  CPU {Math.round(n.cpuLoadPct)}% · RAM {Math.round(n.ramLoadPct)}%
                </span>
                {n.screenEnabled && <Camera className="w-3 h-3 text-emerald-600" />}
                {n.guiControlEnabled && <MousePointerClick className="w-3 h-3 text-rose-600" />}
                {n.healthAlerts && n.healthAlerts.length > 0 && (
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                )}
              </button>
            ))}
          </div>
        )}

        {activeNode?.healthAlerts && activeNode.healthAlerts.length > 0 && (
          <div className="flex items-center gap-2 p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>{activeNode.healthAlerts.join(' · ')}</span>
          </div>
        )}

        {errorMsg && (
          <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-md px-3 py-2">
            {errorMsg}
          </div>
        )}
        {statusMsg && (
          <div className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md px-3 py-2">
            {statusMsg}
          </div>
        )}

        {/* Controls */}
        {activeNode && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={capturing}
              onClick={() => void handleCapture()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-50"
            >
              <Camera className="w-3.5 h-3.5" />
              {t('remote.captureBtn')}
            </button>
            <button
              type="button"
              onClick={() => setLiveMode((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border ${
                liveMode
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {liveMode ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              {liveMode ? t('remote.stopLive') : t('remote.startLive')}
            </button>
            {targetPt && (
              <span className="text-[11px] font-mono text-slate-600 px-2 py-1 rounded bg-slate-100">
                ({targetPt.x}, {targetPt.y})
              </span>
            )}
          </div>
        )}

        {/* Screenshot Canvas */}
        {screenshot && (
          <div className="space-y-3">
            <div className="relative inline-block max-w-full rounded-lg overflow-hidden border border-slate-300 bg-slate-950">
              <img
                src={`data:image/jpeg;base64,${screenshot.b64}`}
                alt="Remote screen snapshot"
                onClick={handleImageClick}
                className="block max-w-full h-auto cursor-crosshair select-none"
              />
              {targetPt && (
                <div
                  style={{ left: `${targetPt.x / 10}%`, top: `${targetPt.y / 10}%` }}
                  className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 w-6 h-6 rounded-full border-2 border-rose-500 bg-rose-500/20 shadow"
                />
              )}
            </div>

            {/* Manual Quick Action Bar */}
            <div className="flex flex-wrap items-center gap-2 p-3 rounded-lg bg-slate-50 border border-slate-200">
              <button
                type="button"
                disabled={!targetPt || executing}
                onClick={() =>
                  targetPt && void runGuiAction({ kind: 'click', x: targetPt.x, y: targetPt.y, button: 'left' })
                }
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md hover:bg-slate-100 disabled:opacity-40"
              >
                <MousePointerClick className="w-3.5 h-3.5" />
                {t('remote.clickTarget')}
              </button>
              <button
                type="button"
                disabled={!targetPt || executing}
                onClick={() =>
                  targetPt && void runGuiAction({ kind: 'click', x: targetPt.x, y: targetPt.y, button: 'left' }, true)
                }
                className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-200 text-slate-600 rounded-md hover:bg-slate-100 disabled:opacity-40"
              >
                Dry-Run
              </button>
              <div className="flex items-center gap-1.5 flex-1 min-w-[200px]">
                <Keyboard className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <input
                  value={typeInput}
                  onChange={(e) => setTypeInput(e.target.value)}
                  placeholder={t('remote.typePlaceholder')}
                  className="flex-1 px-2.5 py-1 text-xs border border-slate-200 rounded-md bg-white"
                />
                <button
                  type="button"
                  disabled={!typeInput || executing}
                  onClick={() => void runGuiAction({ kind: 'type_text', text: typeInput })}
                  className="px-2.5 py-1 text-xs font-medium bg-slate-900 text-white rounded-md disabled:opacity-40"
                >
                  {t('common.confirm')}
                </button>
              </div>
              <button
                type="button"
                disabled={executing}
                onClick={() => void runGuiAction({ kind: 'key_press', keys: ['enter'] })}
                className="px-2 py-1 text-[11px] font-mono bg-white border border-slate-200 rounded"
              >
                Enter
              </button>
              <button
                type="button"
                disabled={executing}
                onClick={() => void runGuiAction({ kind: 'key_press', keys: ['esc'] })}
                className="px-2 py-1 text-[11px] font-mono bg-white border border-slate-200 rounded"
              >
                Esc
              </button>
            </div>
          </div>
        )}

        {/* AI Vision Planner */}
        {activeNode && (
          <div className="p-3.5 rounded-lg bg-emerald-50/60 border border-emerald-200 space-y-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-900">
              <Sparkles className="w-3.5 h-3.5" />
              {t('remote.aiPlannerTitle')}
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                value={guiGoal}
                onChange={(e) => setGuiGoal(e.target.value)}
                placeholder={t('remote.aiGoalPlaceholder')}
                className="flex-1 px-3 py-1.5 text-xs bg-white border border-emerald-200 rounded-md"
              />
              <button
                type="button"
                disabled={planning || !guiGoal.trim()}
                onClick={() => void handlePlanStep()}
                className="inline-flex items-center justify-center gap-1 px-3 py-1.5 text-xs font-medium bg-emerald-700 text-white rounded-md hover:bg-emerald-800 disabled:opacity-50 shrink-0"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {t('remote.aiPlanBtn')}
              </button>
            </div>

            {proposed && (
              <div className="p-3 rounded-lg bg-white border border-emerald-300 space-y-2">
                <div className="text-xs text-slate-700">
                  <strong>{t('remote.aiObservation')}:</strong> {proposed.observation}
                </div>
                <div className="text-xs text-slate-600">
                  <strong>{t('remote.aiThought')}:</strong> {proposed.thought}
                </div>
                <pre className="p-2 rounded bg-slate-900 text-slate-100 text-[11px] font-mono overflow-x-auto">
                  {JSON.stringify(proposed.action, null, 2)}
                </pre>
                {policy.guiMode !== 'observe' && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={executing}
                      onClick={() => void runGuiAction(proposed.action, false)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-rose-600 text-white rounded-md hover:bg-rose-700 disabled:opacity-50"
                    >
                      <Check className="w-3.5 h-3.5" />
                      {t('remote.approveStep')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setProposed(null)}
                      className="px-3 py-1.5 text-xs font-medium bg-slate-100 text-slate-700 rounded-md hover:bg-slate-200"
                    >
                      {t('common.cancel')}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
