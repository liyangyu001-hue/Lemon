import { useEffect, useState, type FormEvent } from 'react';
import { CheckCircle2, FolderOpen, KeyRound, Laptop, Monitor, Save, Settings, X } from 'lucide-react';
import { fetchSettings, saveSettings } from '../lib/apiClient';
import type { PublicSettingsView } from '../utils/settingsLogic';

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

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
}

export function SettingsModal({ open, onClose }: SettingsModalProps) {
  const bridge = getDesktopBridge();
  const [view, setView] = useState<PublicSettingsView | null>(null);
  const [dataDir, setDataDir] = useState('');
  const [primaryUrl, setPrimaryUrl] = useState('');

  // Form inputs (secrets stay blank unless user wants to replace them)
  const [geminiKey, setGeminiKey] = useState('');
  const [geminiModel, setGeminiModel] = useState('gemini-helium');
  const [clusterToken, setClusterToken] = useState('');
  const [ollamaUrl, setOllamaUrl] = useState('');
  const [deepseekKey, setDeepseekKey] = useState('');
  const [openaiKey, setOpenaiKey] = useState('');
  const [openrouterKey, setOpenrouterKey] = useState('');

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
    fetchSettings()
      .then((res) => {
        setView(res.settings);
        setDataDir(res.dataDir);
        setPrimaryUrl(res.networkInfo?.primaryUrl || '');
        setGeminiModel(res.settings.geminiModel || 'gemini-helium');
        setOllamaUrl(res.settings.ollamaBaseUrl || '');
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

  if (!open) return null;

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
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
      });
      setView(res.settings);
      setGeminiKey('');
      setClusterToken('');
      setDeepseekKey('');
      setOpenaiKey('');
      setOpenrouterKey('');

      if (bridge) {
        await bridge.saveConfig({
          autoLaunch,
          localWorkerEnabled,
          workerName: workerName.trim() || undefined,
          workerSlots: Number(workerSlots) || 4,
        });
      }
      setNotice('设置已保存并立即生效（无需重启或手改 .env）');
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存设置失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-2xl max-h-[90vh] bg-white rounded-2xl border border-slate-200 shadow-xl flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Settings className="w-5 h-5 text-[#2563EB]" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">Lemon 设置中心</h2>
              <p className="text-[11px] text-slate-500">直接填写密钥与桌面运行方式，保存即刻热生效</p>
            </div>
          </div>
          <button
            type="button"
            aria-label="关闭设置"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-800 rounded-lg hover:bg-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="flex-1 overflow-y-auto p-5 space-y-5">
          {notice && (
            <div className="px-3.5 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              {notice}
            </div>
          )}
          {error && (
            <div className="px-3.5 py-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {error}
            </div>
          )}

          {/* Keys section */}
          <section className="space-y-3">
            <h3 className="text-xs font-semibold text-slate-700 flex items-center gap-1.5 uppercase tracking-wide">
              <KeyRound className="w-3.5 h-3.5 text-[#2563EB]" />
              AI 模型与集群连接密钥（保存在本机，永不上传前端）
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="flex items-center justify-between text-xs text-slate-600 mb-1">
                  <span>Gemini API Key</span>
                  <span className={view?.configured.GEMINI_API_KEY ? 'text-emerald-600 font-medium' : 'text-amber-600'}>
                    {view?.configured.GEMINI_API_KEY ? `已配置 (${view.masked.GEMINI_API_KEY})` : '未配置'}
                  </span>
                </label>
                <input
                  type="password"
                  value={geminiKey}
                  onChange={(e) => setGeminiKey(e.target.value)}
                  placeholder={view?.configured.GEMINI_API_KEY ? '留空保持原密钥不变' : '粘贴 AIza...'}
                  className="w-full px-3 py-2 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs text-slate-600 mb-1">默认 Gemini 模型</label>
                <input
                  type="text"
                  value={geminiModel}
                  onChange={(e) => setGeminiModel(e.target.value)}
                  placeholder="gemini-helium"
                  className="w-full px-3 py-2 text-xs font-mono bg-[#F8FAFC] border border-slate-200 rounded-lg"
                />
              </div>

              <div>
                <label className="flex items-center justify-between text-xs text-slate-600 mb-1">
                  <span>局域网集群连接密钥</span>
                  <span className="text-emerald-600 font-medium">
                    {view?.clusterTokenConfigured ? '已配置' : '自动生成'}
                  </span>
                </label>
                <input
                  type="password"
                  value={clusterToken}
                  onChange={(e) => setClusterToken(e.target.value)}
                  placeholder="例如：KASTUDIO（留空保持不变）"
                  className="w-full px-3 py-2 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs text-slate-600 mb-1">本地 Ollama 地址（可选）</label>
                <input
                  type="text"
                  value={ollamaUrl}
                  onChange={(e) => setOllamaUrl(e.target.value)}
                  placeholder="http://127.0.0.1:11434"
                  className="w-full px-3 py-2 text-xs font-mono bg-[#F8FAFC] border border-slate-200 rounded-lg"
                />
              </div>

              <div>
                <label className="flex items-center justify-between text-xs text-slate-600 mb-1">
                  <span>DeepSeek API Key（可选）</span>
                  {view?.configured.DEEPSEEK_API_KEY && <span className="text-emerald-600">已配置</span>}
                </label>
                <input
                  type="password"
                  value={deepseekKey}
                  onChange={(e) => setDeepseekKey(e.target.value)}
                  placeholder="留空保持不变"
                  className="w-full px-3 py-2 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg"
                />
              </div>

              <div>
                <label className="flex items-center justify-between text-xs text-slate-600 mb-1">
                  <span>OpenAI / OpenRouter Key（可选）</span>
                  {(view?.configured.OPENAI_API_KEY || view?.configured.OPENROUTER_API_KEY) && (
                    <span className="text-emerald-600">已配置</span>
                  )}
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  <input
                    type="password"
                    value={openaiKey}
                    onChange={(e) => setOpenaiKey(e.target.value)}
                    placeholder="OpenAI"
                    className="w-full px-2.5 py-2 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg"
                  />
                  <input
                    type="password"
                    value={openrouterKey}
                    onChange={(e) => setOpenrouterKey(e.target.value)}
                    placeholder="OpenRouter"
                    className="w-full px-2.5 py-2 text-xs bg-[#F8FAFC] border border-slate-200 rounded-lg"
                  />
                </div>
              </div>
            </div>
          </section>

          {/* Desktop App Section */}
          {bridge && (
            <section className="pt-4 border-t border-slate-200 space-y-3">
              <h3 className="text-xs font-semibold text-slate-700 flex items-center gap-1.5 uppercase tracking-wide">
                <Monitor className="w-3.5 h-3.5 text-[#2563EB]" />
                桌面软件与工作机模式（仅桌面客户端显示）
              </h3>

              <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-slate-200 space-y-3">
                <label className="flex items-center justify-between gap-2 text-xs text-slate-800 cursor-pointer">
                  <span>开机自动启动并常驻系统托盘（关窗口手机照常连）</span>
                  <input
                    type="checkbox"
                    checked={autoLaunch}
                    onChange={(e) => setAutoLaunch(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300"
                  />
                </label>

                <label className="flex items-center justify-between gap-2 text-xs text-slate-800 cursor-pointer">
                  <span>同时将本机作为局域网实机算力节点（零黑框内置运行）</span>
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
                      placeholder="本机节点名称"
                      className="col-span-2 px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                    />
                    <input
                      type="number"
                      min={1}
                      max={12}
                      value={workerSlots}
                      onChange={(e) => setWorkerSlots(Number(e.target.value))}
                      className="px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-lg"
                    />
                    <p className="col-span-3 text-[11px] text-slate-500">内置节点状态：{workerStatusText || '运行中'}</p>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => void bridge.switchMode('worker')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg"
                  >
                    <Laptop className="w-3.5 h-3.5" />
                    切换为「算力工作机模式」（适合其余 7–8 台电脑）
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
            </section>
          )}

          {primaryUrl && (
            <p className="text-[11px] text-slate-500">
              手机局域网直连地址：<code className="font-mono text-slate-800">{primaryUrl}</code>
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg"
            >
              关闭
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? '保存中…' : '保存并立即生效'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
