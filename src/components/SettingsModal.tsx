import { useEffect, useState, type FormEvent } from 'react';
import {
  Bell,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FolderLock,
  FolderOpen,
  Globe,
  KeyRound,
  Laptop,
  Monitor,
  Radar,
  Save,
  Settings,
  Share2,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { LOCALE_LIST, LOCALE_META } from '../i18n/i18nLogic';
import {
  discoverLocalModels,
  exportMcpRules,
  fetchSettings,
  saveSettings,
  testMcpEndpoint,
  testPushWebhook,
  type LocalModelDiscoveryResult,
} from '../lib/apiClient';
import { buildMcpClientConfigSnippet } from '../utils/mcpExportLogic';
import type { PublicSettingsView, RuntimeSettings } from '../utils/settingsLogic';

interface LemonDesktopBridge {
  isElectron: boolean;
  getConfig: () => Promise<{
    launchMode: 'host' | 'worker';
    autoLaunch: boolean;
    localWorkerEnabled: boolean;
    workerName: string;
    workerSlots: number;
    workerTags: string[];
  }>;
  saveConfig: (patch: Record<string, unknown>) => Promise<unknown>;
  setAutoLaunch: (enabled: boolean) => Promise<boolean>;
  getWorkerStatus: () => Promise<{ connected: boolean; gpuName: string; slotCount: number; lastError: string }>;
  switchMode: (mode: 'host' | 'worker') => Promise<void>;
  getAppInfo: () => Promise<{ version: string; dataDir: string; primaryUrl: string }>;
  openPath: (targetPath: string) => Promise<void>;
}

function getDesktopBridge(): LemonDesktopBridge | undefined {
  return (window as unknown as { lemonDesktop?: LemonDesktopBridge }).lemonDesktop;
}

type SettingsTabId = 'models' | 'mcp' | 'push_sandbox' | 'desktop_lang';

const HH_MM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  onOpenTour?: () => void;
}

export function SettingsModal({ open, onClose, onOpenTour }: SettingsModalProps) {
  const { locale, setLocale, t } = useI18n();
  const bridge = getDesktopBridge();
  const [activeTab, setActiveTab] = useState<SettingsTabId>('models');
  const [view, setView] = useState<PublicSettingsView | null>(null);
  const [dataDir, setDataDir] = useState('');
  const [primaryUrl, setPrimaryUrl] = useState('');
  const [copiedUrl, setCopiedUrl] = useState(false);

  // Form inputs (secrets stay blank unless user wants to replace them)
  const [geminiKey, setGeminiKey] = useState('');
  const [geminiModel, setGeminiModel] = useState('gemini-helium');
  const [clusterToken, setClusterToken] = useState('');
  const [ollamaUrl, setOllamaUrl] = useState('');
  const [deepseekKey, setDeepseekKey] = useState('');
  const [openaiKey, setOpenaiKey] = useState('');
  const [openrouterKey, setOpenrouterKey] = useState('');
  const [pushWebhookUrl, setPushWebhookUrl] = useState('');
  const [pushDailyTime, setPushDailyTime] = useState('');
  const [pushDryRun, setPushDryRun] = useState(true);
  const [actionWorkspaceDir, setActionWorkspaceDir] = useState('');
  const [localDiscovery, setLocalDiscovery] = useState<LocalModelDiscoveryResult | null>(null);
  const [discovering, setDiscovering] = useState(false);
  const [testingPush, setTestingPush] = useState(false);
  const [clearingKey, setClearingKey] = useState<string | null>(null);
  const [mcpStatus, setMcpStatus] = useState<string | null>(null);

  // Desktop controls
  const [autoLaunch, setAutoLaunch] = useState(false);
  const [localWorkerEnabled, setLocalWorkerEnabled] = useState(true);
  const [workerName, setWorkerName] = useState('');
  const [workerSlots, setWorkerSlots] = useState(4);
  const [workerStatusText, setWorkerStatusText] = useState('');

  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setNotice(null);
    setError(null);
    setCopiedUrl(false);
    fetchSettings()
      .then((res) => {
        setView(res.settings);
        setDataDir(res.dataDir);
        setPrimaryUrl(res.networkInfo?.primaryUrl || '');
        setGeminiModel(res.settings.geminiModel || 'gemini-helium');
        setOllamaUrl(res.settings.ollamaBaseUrl || '');
        setPushDailyTime(res.settings.pushDailyTime || '');
        setActionWorkspaceDir(res.settings.actionWorkspaceDir || '');
      })
      .catch((err) => setError(err instanceof Error ? err.message : '加载设置失败'));

    if (bridge) {
      Promise.all([bridge.getConfig(), bridge.getWorkerStatus(), bridge.getAppInfo()])
        .then(([cfg, ws, info]) => {
          setAutoLaunch(cfg.autoLaunch);
          setLocalWorkerEnabled(cfg.localWorkerEnabled);
          setWorkerName(cfg.workerName);
          setWorkerSlots(cfg.workerSlots);
          setPrimaryUrl(info.primaryUrl);
          setDataDir(info.dataDir);
          setWorkerStatusText(
            ws.connected ? `已上线 · ${ws.gpuName || 'CPU'} · ${ws.slotCount} 个体` : ws.lastError || '未连接'
          );
        })
        .catch(() => {});
    }
  }, [open]);

  // Escape key closes SettingsModal cleanly (fixes #9 P0-1)
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const trimmedPushTime = pushDailyTime.trim();
  const pushTimeInvalid = trimmedPushTime.length > 0 && !HH_MM_RE.test(trimmedPushTime);

  const handleClearSecret = async (key: keyof RuntimeSettings, label: string) => {
    const ok = window.confirm(t('settings.clearKeyConfirm', { name: label }));
    if (!ok) return;
    setClearingKey(key);
    setError(null);
    setNotice(null);
    try {
      const res = await saveSettings({ clearKeys: [key] });
      setView(res.settings);
      if (key === 'GEMINI_API_KEY') setGeminiKey('');
      if (key === 'DEEPSEEK_API_KEY') setDeepseekKey('');
      if (key === 'OPENAI_API_KEY') setOpenaiKey('');
      if (key === 'OPENROUTER_API_KEY') setOpenrouterKey('');
      if (key === 'LEMON_CLUSTER_TOKEN') setClusterToken('');
      if (key === 'PUSH_WEBHOOK_URL') setPushWebhookUrl('');
      setNotice(`${label} · ${t('settings.saved')}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '清除失败');
    } finally {
      setClearingKey(null);
    }
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (pushTimeInvalid) {
      setActiveTab('push_sandbox');
      setError(t('settings.pushTimeInvalid'));
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await saveSettings({
        GEMINI_API_KEY: geminiKey || undefined,
        GEMINI_MODEL: geminiModel,
        LEMON_CLUSTER_TOKEN: clusterToken || undefined,
        OLLAMA_BASE_URL: ollamaUrl,
        DEEPSEEK_API_KEY: deepseekKey || undefined,
        OPENAI_API_KEY: openaiKey || undefined,
        OPENROUTER_API_KEY: openrouterKey || undefined,
        PUSH_WEBHOOK_URL: pushWebhookUrl || undefined,
        PUSH_DAILY_TIME: trimmedPushTime,
        ACTION_WORKSPACE_DIR: actionWorkspaceDir,
      });
      setView(res.settings);
      setGeminiKey('');
      setClusterToken('');
      setDeepseekKey('');
      setOpenaiKey('');
      setOpenrouterKey('');
      setPushWebhookUrl('');

      if (bridge) {
        await bridge.saveConfig({
          autoLaunch,
          localWorkerEnabled,
          workerName: workerName.trim() || undefined,
          workerSlots: Number(workerSlots) || 4,
        });
      }
      setNotice(t('settings.saved'));
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存设置失败');
    } finally {
      setSaving(false);
    }
  };

  const handleCopyPrimaryUrl = async () => {
    if (!primaryUrl) return;
    await navigator.clipboard.writeText(primaryUrl).catch(() => {});
    setCopiedUrl(true);
    window.setTimeout(() => setCopiedUrl(false), 2000);
  };

  const tabs: Array<{ id: SettingsTabId; label: string; icon: typeof KeyRound }> = [
    { id: 'models', label: t('settings.tabs.models'), icon: KeyRound },
    { id: 'mcp', label: t('settings.tabs.mcp'), icon: Share2 },
    { id: 'push_sandbox', label: t('settings.tabs.pushSandbox'), icon: Bell },
    { id: 'desktop_lang', label: t('settings.tabs.desktopLang'), icon: Globe },
  ];

  const renderSecretBadgeAndClear = (
    key: keyof RuntimeSettings,
    label: string,
    configured: boolean | undefined,
    masked?: string
  ) => (
    <span className="inline-flex items-center gap-1.5 shrink-0">
      <span className={configured ? 'text-emerald-600 font-medium' : 'text-amber-600'}>
        {configured
          ? masked
            ? `${t('settings.configured')} (${masked})`
            : t('settings.configured')
          : t('settings.notConfigured')}
      </span>
      {configured && (
        <button
          type="button"
          disabled={clearingKey === key}
          onClick={() => void handleClearSecret(key, label)}
          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-medium text-rose-600 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded transition-colors disabled:opacity-50"
        >
          <Trash2 className="w-2.5 h-2.5" />
          {t('settings.clearKey')}
        </button>
      )}
    </span>
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[90vh] bg-white rounded-2xl border border-slate-200 shadow-xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="shrink-0 px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Settings className="w-5 h-5 text-[#2563EB] shrink-0" />
            <div className="min-w-0">
              <h2 id="settings-modal-title" className="text-base font-semibold text-slate-900 truncate">
                {t('settings.title')}
              </h2>
              <p className="text-[11px] text-slate-500 truncate">{t('settings.subtitle')}</p>
            </div>
          </div>
          <button
            type="button"
            aria-label={t('settings.close')}
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-800 rounded-lg hover:bg-slate-100 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 4-Tab Bar */}
        <div
          role="tablist"
          aria-label={t('settings.title')}
          className="shrink-0 flex items-center gap-1 px-4 py-2 bg-slate-50/90 border-b border-slate-200 overflow-x-auto no-scrollbar"
        >
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-white hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Form Body + Pinned Sticky Save Footer */}
        <form onSubmit={handleSave} className="flex-1 min-h-0 flex flex-col">
          <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
            {notice && (
              <div className="px-3.5 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{notice}</span>
              </div>
            )}
            {error && (
              <div className="px-3.5 py-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                {error}
              </div>
            )}

            {/* TAB 1: Models & Keys */}
            {activeTab === 'models' && (
              <section className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="flex items-center justify-between gap-2 text-xs text-slate-700 mb-1.5">
                      <span className="font-medium">Gemini {t('settings.apiKey')}</span>
                      {renderSecretBadgeAndClear(
                        'GEMINI_API_KEY',
                        'Gemini API Key',
                        view?.configured.GEMINI_API_KEY,
                        view?.masked.GEMINI_API_KEY
                      )}
                    </label>
                    <input
                      type="password"
                      value={geminiKey}
                      onChange={(e) => setGeminiKey(e.target.value)}
                      placeholder={view?.configured.GEMINI_API_KEY ? '留空保持原密钥不变' : 'AIza...'}
                      className="w-full px-3 py-2 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      {t('settings.modelName')} (Gemini)
                    </label>
                    <input
                      type="text"
                      value={geminiModel}
                      onChange={(e) => setGeminiModel(e.target.value)}
                      placeholder="gemini-helium"
                      className="w-full px-3 py-2 text-xs font-mono bg-[#F8FAFC] border border-slate-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
                    />
                  </div>

                  <div>
                    <label className="flex items-center justify-between gap-2 text-xs text-slate-700 mb-1.5">
                      <span className="font-medium">DeepSeek</span>
                      {renderSecretBadgeAndClear(
                        'DEEPSEEK_API_KEY',
                        'DeepSeek API Key',
                        view?.configured.DEEPSEEK_API_KEY,
                        view?.masked.DEEPSEEK_API_KEY
                      )}
                    </label>
                    <input
                      type="password"
                      value={deepseekKey}
                      onChange={(e) => setDeepseekKey(e.target.value)}
                      placeholder={view?.configured.DEEPSEEK_API_KEY ? '留空保持不变' : 'sk-...'}
                      className="w-full px-3 py-2 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
                    />
                  </div>

                  <div>
                    <label className="flex items-center justify-between gap-2 text-xs text-slate-700 mb-1.5">
                      <span className="font-medium">OpenAI</span>
                      {renderSecretBadgeAndClear(
                        'OPENAI_API_KEY',
                        'OpenAI API Key',
                        view?.configured.OPENAI_API_KEY,
                        view?.masked.OPENAI_API_KEY
                      )}
                    </label>
                    <input
                      type="password"
                      value={openaiKey}
                      onChange={(e) => setOpenaiKey(e.target.value)}
                      placeholder={view?.configured.OPENAI_API_KEY ? '留空保持不变' : 'sk-...'}
                      className="w-full px-3 py-2 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
                    />
                  </div>

                  <div>
                    <label className="flex items-center justify-between gap-2 text-xs text-slate-700 mb-1.5">
                      <span className="font-medium">OpenRouter</span>
                      {renderSecretBadgeAndClear(
                        'OPENROUTER_API_KEY',
                        'OpenRouter API Key',
                        view?.configured.OPENROUTER_API_KEY,
                        view?.masked.OPENROUTER_API_KEY
                      )}
                    </label>
                    <input
                      type="password"
                      value={openrouterKey}
                      onChange={(e) => setOpenrouterKey(e.target.value)}
                      placeholder={view?.configured.OPENROUTER_API_KEY ? '留空保持不变' : 'sk-or-...'}
                      className="w-full px-3 py-2 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
                    />
                  </div>

                  <div>
                    <label className="flex items-center justify-between gap-2 text-xs text-slate-700 mb-1.5">
                      <span className="font-medium">{t('settings.clusterToken')}</span>
                      {renderSecretBadgeAndClear(
                        'LEMON_CLUSTER_TOKEN',
                        t('settings.clusterToken'),
                        view?.clusterTokenConfigured,
                        view?.clusterTokenPreview
                      )}
                    </label>
                    <input
                      type="password"
                      value={clusterToken}
                      onChange={(e) => setClusterToken(e.target.value)}
                      placeholder="留空保持不变"
                      className="w-full px-3 py-2 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
                    />
                  </div>
                </div>

                {/* Local Ollama / LM Studio Card */}
                <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-medium text-slate-700">
                      {t('settings.ollamaUrl')} / LM Studio
                    </label>
                    <button
                      type="button"
                      disabled={discovering}
                      onClick={async () => {
                        setDiscovering(true);
                        setError(null);
                        try {
                          const res = await discoverLocalModels();
                          setLocalDiscovery(res);
                          if (res.recommendedBaseUrl) {
                            setOllamaUrl(res.recommendedBaseUrl);
                            setNotice(`已探测到本机模型服务：${res.recommendedBaseUrl}`);
                          } else {
                            setNotice('暂未探测到运行中的 Ollama / LM Studio');
                          }
                        } catch (err) {
                          setError(err instanceof Error ? err.message : '探测失败');
                        } finally {
                          setDiscovering(false);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium text-[#2563EB] bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg disabled:opacity-50"
                    >
                      <Radar className="w-3.5 h-3.5" />
                      {discovering ? t('settings.detecting') : t('settings.detectLocal')}
                    </button>
                  </div>
                  <input
                    type="text"
                    value={ollamaUrl}
                    onChange={(e) => setOllamaUrl(e.target.value)}
                    placeholder="http://127.0.0.1:11434"
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
                  />
                  {localDiscovery && (
                    <p className="text-[11px] text-slate-500">
                      Ollama: {localDiscovery.ollama.online ? `在线 (${localDiscovery.ollama.models.join(', ') || '无模型'})` : '离线'} · LM Studio:{' '}
                      {localDiscovery.lmStudio.online ? `在线 (${localDiscovery.lmStudio.models.join(', ') || '无模型'})` : '离线'}
                    </p>
                  )}
                </div>
              </section>
            )}

            {/* TAB 2: Cross-Tool MCP */}
            {activeTab === 'mcp' && (
              <section className="space-y-4">
                <div className="p-4 rounded-xl bg-[#F8FAFC] border border-slate-200 space-y-3">
                  <div className="space-y-1">
                    <h3 className="text-xs font-semibold text-slate-800">{t('settings.mcpEndpoint')}</h3>
                    <div className="flex items-center gap-2">
                      <code className="flex-1 min-w-0 truncate font-mono text-xs text-slate-900 bg-white px-3 py-2 rounded-lg border border-slate-200">
                        {window.location.origin}/api/mcp
                      </code>
                      <button
                        type="button"
                        onClick={async () => {
                          const snippet = buildMcpClientConfigSnippet(window.location.origin);
                          await navigator.clipboard.writeText(snippet).catch(() => {});
                          setNotice(t('common.copied'));
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg shrink-0 whitespace-nowrap"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        {t('settings.mcpCopyConfig')}
                      </button>
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    Cursor / Claude Desktop / Antigravity 可通过此端点（支持 <code className="font-mono">Authorization: Bearer</code> 与 <code className="font-mono">X-Lemon-Token</code>）共享 Lemon 记忆与技能。
                  </p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const res = await testMcpEndpoint();
                          setMcpStatus(`正常 · ${res.toolCount} tools (${res.toolNames.join(', ')})`);
                        } catch (err) {
                          setMcpStatus(`失败：${err instanceof Error ? err.message : '未知错误'}`);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg"
                    >
                      {t('settings.mcpTest')}
                    </button>
                    {(['cursorrules', 'claudemd'] as const).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        onClick={async () => {
                          try {
                            const res = await exportMcpRules(fmt);
                            const blob = new Blob([res.content], { type: res.mimeType });
                            const url = URL.createObjectURL(blob);
                            const a = document.createElement('a');
                            a.href = url;
                            a.download = res.filename;
                            a.click();
                            URL.revokeObjectURL(url);
                            setNotice(`已导出 ${res.filename}（${res.memoryCount} · ${res.skillCount}）`);
                          } catch (err) {
                            setError(err instanceof Error ? err.message : '导出失败');
                          }
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-lg"
                      >
                        <Download className="w-3.5 h-3.5" />
                        {fmt === 'cursorrules' ? t('settings.mcpExportCursor') : t('settings.mcpExportClaude')}
                      </button>
                    ))}
                  </div>
                  {mcpStatus && <p className="text-xs text-slate-600 pt-1">{mcpStatus}</p>}
                </div>
              </section>
            )}

            {/* TAB 3: Push & Sandbox */}
            {activeTab === 'push_sandbox' && (
              <section className="space-y-4">
                {/* Webhook Push Card — Test button directly with Webhook URL! */}
                <div className="p-4 rounded-xl bg-[#F8FAFC] border border-slate-200 space-y-3">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                    <Bell className="w-4 h-4 text-[#2563EB]" />
                    <span>{t('settings.webhookUrl')}</span>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-600">
                      <span>飞书 / 钉钉 / 企业微信 / Telegram</span>
                      {renderSecretBadgeAndClear(
                        'PUSH_WEBHOOK_URL',
                        t('settings.webhookUrl'),
                        view?.configured.PUSH_WEBHOOK_URL,
                        view?.masked.PUSH_WEBHOOK_URL
                      )}
                    </div>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="password"
                        value={pushWebhookUrl}
                        onChange={(e) => setPushWebhookUrl(e.target.value)}
                        placeholder={
                          view?.configured.PUSH_WEBHOOK_URL ? '留空保持原地址不变' : 'https://open.feishu.cn/...'
                        }
                        className="flex-1 min-w-0 px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
                      />
                      <button
                        type="button"
                        disabled={testingPush}
                        onClick={async () => {
                          setTestingPush(true);
                          setError(null);
                          try {
                            const res = await testPushWebhook({
                              webhookUrl: pushWebhookUrl || undefined,
                              dryRun: pushDryRun,
                            });
                            setNotice(
                              `${res.dryRun ? t('settings.pushDryRun') : t('settings.pushTest')} ✓（${res.channel}${
                                res.status ? ` · HTTP ${res.status}` : ''
                              }）`
                            );
                          } catch (err) {
                            setError(err instanceof Error ? err.message : '推送测试失败');
                          } finally {
                            setTestingPush(false);
                          }
                        }}
                        className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap shrink-0 disabled:opacity-50"
                      >
                        {testingPush ? t('common.loading') : pushDryRun ? t('settings.pushDryRun') : t('settings.pushTest')}
                      </button>
                    </div>
                    <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer pt-0.5">
                      <input
                        type="checkbox"
                        checked={pushDryRun}
                        onChange={(e) => setPushDryRun(e.target.checked)}
                        className="w-3.5 h-3.5 rounded border-slate-300"
                      />
                      <span>{t('settings.pushDryRun')}</span>
                    </label>
                  </div>

                  <div className="pt-2 border-t border-slate-200">
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {t('settings.pushTime')}
                    </label>
                    <input
                      type="text"
                      value={pushDailyTime}
                      onChange={(e) => setPushDailyTime(e.target.value)}
                      placeholder="09:00"
                      aria-invalid={pushTimeInvalid}
                      className={`w-full sm:w-40 px-3 py-2 text-xs font-mono bg-white border rounded-lg focus:outline-none ${
                        pushTimeInvalid
                          ? 'border-rose-400 focus:border-rose-500 text-rose-700'
                          : 'border-slate-200 focus:border-[#2563EB]'
                      }`}
                    />
                    {pushTimeInvalid && (
                      <p className="text-[11px] text-rose-600 mt-1">{t('settings.pushTimeInvalid')}</p>
                    )}
                  </div>
                </div>

                {/* Sandbox Workspace Dir — its own dedicated card */}
                <div className="p-4 rounded-xl bg-[#F8FAFC] border border-slate-200 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                    <FolderLock className="w-4 h-4 text-[#2563EB]" />
                    <span>{t('settings.sandboxDir')}</span>
                  </div>
                  <p className="text-[11px] text-slate-500">{t('settings.sandboxDirHint')}</p>
                  <input
                    type="text"
                    value={actionWorkspaceDir}
                    onChange={(e) => setActionWorkspaceDir(e.target.value)}
                    placeholder="data/workbench"
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
              </section>
            )}

            {/* TAB 4: Desktop & Language */}
            {activeTab === 'desktop_lang' && (
              <section className="space-y-4">
                {/* 9-Language Switcher (always visible on both Web & Electron!) */}
                <div className="p-4 rounded-xl bg-[#F8FAFC] border border-slate-200 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                      <Globe className="w-4 h-4 text-[#2563EB]" />
                      <span>{t('settings.langLabel')}</span>
                    </div>
                    <span className="text-[11px] text-slate-500">{t('settings.langHint')}</span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {LOCALE_LIST.map((code) => {
                      const metaItem = LOCALE_META[code];
                      const active = code === locale;
                      return (
                        <button
                          key={code}
                          type="button"
                          onClick={() => setLocale(code)}
                          className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs font-medium border transition-colors ${
                            active
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          <span className="truncate">{metaItem.autonym}</span>
                          <span
                            className={`text-[10px] font-mono px-1.5 py-0.5 rounded shrink-0 ${
                              active ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-500'
                            }`}
                          >
                            {metaItem.short}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* LAN URL with Copy Button */}
                {primaryUrl && (
                  <div className="p-4 rounded-xl bg-[#F8FAFC] border border-slate-200 space-y-2">
                    <p className="text-xs font-semibold text-slate-800">{t('settings.lanUrl')}</p>
                    <div className="flex items-center gap-2">
                      <code className="flex-1 min-w-0 truncate px-3 py-2 text-xs font-mono text-slate-900 bg-white border border-slate-200 rounded-lg">
                        {primaryUrl}
                      </code>
                      <button
                        type="button"
                        onClick={() => void handleCopyPrimaryUrl()}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg shrink-0 whitespace-nowrap"
                      >
                        {copiedUrl ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                            {t('common.copied')}
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            {t('common.copy')}
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                )}

                {/* Replay Tour */}
                {onOpenTour && (
                  <div className="p-4 rounded-xl bg-amber-50/70 border border-amber-200 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Sparkles className="w-4 h-4 text-amber-700 shrink-0" />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-amber-950 truncate">{t('settings.replayTour')}</p>
                        <p className="text-[11px] text-amber-800/80 truncate">{t('tour.title')}</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenTour();
                      }}
                      className="px-3 py-1.5 text-xs font-medium text-amber-950 bg-white border border-amber-300 hover:bg-amber-100 rounded-lg shrink-0 whitespace-nowrap"
                    >
                      {t('common.tour')}
                    </button>
                  </div>
                )}

                {/* Electron Desktop Bridge Controls */}
                {bridge && (
                  <div className="p-4 rounded-xl bg-[#F8FAFC] border border-slate-200 space-y-3">
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                      <Monitor className="w-4 h-4 text-[#2563EB]" />
                      <span>Desktop / Worker</span>
                    </div>

                    <label className="flex items-center justify-between gap-2 text-xs text-slate-800 cursor-pointer">
                      <span>{t('settings.autoLaunch')}</span>
                      <input
                        type="checkbox"
                        checked={autoLaunch}
                        onChange={(e) => setAutoLaunch(e.target.checked)}
                        className="w-4 h-4 rounded border-slate-300"
                      />
                    </label>

                    <label className="flex items-center justify-between gap-2 text-xs text-slate-800 cursor-pointer">
                      <span>{t('settings.localWorker')}</span>
                      <input
                        type="checkbox"
                        checked={localWorkerEnabled}
                        onChange={(e) => setLocalWorkerEnabled(e.target.checked)}
                        className="w-4 h-4 rounded border-slate-300"
                      />
                    </label>

                    {localWorkerEnabled && (
                      <div className="grid grid-cols-3 gap-2 pt-1">
                        <input
                          type="text"
                          value={workerName}
                          onChange={(e) => setWorkerName(e.target.value)}
                          placeholder={t('settings.workerName')}
                          className="col-span-2 px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                        />
                        <input
                          type="number"
                          min={1}
                          max={12}
                          aria-label={t('settings.workerSlots')}
                          value={workerSlots}
                          onChange={(e) => setWorkerSlots(Number(e.target.value))}
                          className="px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-lg"
                        />
                        <p className="col-span-3 text-[11px] text-slate-500">
                          {workerStatusText || '运行中'}
                        </p>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
                      <button
                        type="button"
                        onClick={() => void bridge.switchMode('worker')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg"
                      >
                        <Laptop className="w-3.5 h-3.5" />
                        切换为算力工作机模式
                      </button>
                      {dataDir && (
                        <button
                          type="button"
                          onClick={() => void bridge.openPath(dataDir)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#2563EB] hover:underline"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                          打开数据目录
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </section>
            )}
          </div>

          {/* Sticky Save Footer */}
          <div className="shrink-0 px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-200/70 rounded-lg"
            >
              {t('settings.close')}
            </button>
            <button
              type="submit"
              disabled={saving || pushTimeInvalid}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? t('settings.saving') : t('settings.save')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
