import { lazy, Suspense, useEffect, useState } from 'react';
import {
  Building2,
  Calendar,
  Cloud,
  Coins,
  Cpu,
  FileText,
  GitBranch,
  LogOut,
  MessageSquare,
  Plus,
  Search,
  Settings,
  ShieldAlert,
} from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { SettingsModal } from './components/SettingsModal';
import { CommandPalette } from './components/CommandPalette';
import { ChatHubView } from './components/ChatHubView';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';

const NotesView = lazy(() =>
  import('./components/NotesView').then((m) => ({ default: m.NotesView }))
);
const ScheduleView = lazy(() =>
  import('./components/ScheduleView').then((m) => ({ default: m.ScheduleView }))
);
const CompanyView = lazy(() =>
  import('./components/CompanyView').then((m) => ({ default: m.CompanyView }))
);
const CollabWorkflowView = lazy(() =>
  import('./components/CollabWorkflowView').then((m) => ({ default: m.CollabWorkflowView }))
);
const ExploreEarnView = lazy(() =>
  import('./components/ExploreEarnView').then((m) => ({ default: m.ExploreEarnView }))
);
const ClusterView = lazy(() =>
  import('./components/ClusterView').then((m) => ({ default: m.ClusterView }))
);
const StudioTourModal = lazy(() =>
  import('./components/StudioTourModal').then((m) => ({ default: m.StudioTourModal }))
);

function RouteLoadingCard({ label }: { label: string }) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
      <div className="w-6 h-6 border-2 border-slate-200 border-t-[#2563EB] rounded-full animate-spin mx-auto" />
      <p className="text-xs text-slate-500">正在按需加载 {label}…</p>
    </div>
  );
}
import { useWorkspaceStore } from './lib/workspaceStore';
import { fetchAiStatus, fetchClusterState, type AiBrainStatus } from './lib/apiClient';
import type { LanMachine, StudioSceneTemplate, WorkspaceTab } from './types';

function formatRelativeHeartbeat(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '未知';
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diffSec < 15) return '刚刚';
  if (diffSec < 60) return `${diffSec} 秒前`;
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分钟前`;
  return `${Math.round(diffMin / 60)} 小时前`;
}

const NAV_ITEMS: Array<{
  id: WorkspaceTab;
  label: string;
  shortLabel: string;
  icon: typeof MessageSquare;
}> = [
  { id: 'chat', label: '对话中枢', shortLabel: '对话', icon: MessageSquare },
  { id: 'notes', label: '知识笔记', shortLabel: '笔记', icon: FileText },
  { id: 'schedule', label: '日程管理', shortLabel: '日程', icon: Calendar },
  { id: 'company', label: 'AI 公司', shortLabel: '公司', icon: Building2 },
  { id: 'collab', label: '结伴与工作流', shortLabel: '协作', icon: GitBranch },
  { id: 'explore', label: '自主探索与接单', shortLabel: '赚钱', icon: Coins },
  { id: 'cluster', label: '局域网集群', shortLabel: '集群', icon: Cpu },
];

function WorkspaceApp() {
  const store = useWorkspaceStore();
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('chat');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [tourOpen, setTourOpen] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('lemon_studio_tour_v1_done') !== '1';
    } catch {
      return false;
    }
  });
  const [tourScenePreset, setTourScenePreset] = useState<StudioSceneTemplate | undefined>(undefined);
  const [tourPromptPreset, setTourPromptPreset] = useState<string | undefined>(undefined);
  const [pendingChatDraft, setPendingChatDraft] = useState<string | null>(null);

  const handleCloseTour = (markDone: boolean) => {
    setTourOpen(false);
    if (markDone) {
      try {
        window.localStorage.setItem('lemon_studio_tour_v1_done', '1');
      } catch {
        // ignore storage errors
      }
    }
  };

  const handleLaunchStudioFromTour = (scene: StudioSceneTemplate, prompt: string) => {
    setTourScenePreset(scene);
    setTourPromptPreset(prompt);
    setActiveTab('collab');
  };
  const [companySubTab, setCompanySubTab] = useState<'org' | 'tasks' | 'spaces' | undefined>(undefined);
  const [focusedAgentId, setFocusedAgentId] = useState<string | null>(null);

  // Unified live status heartbeat (honest online/offline reporting, never fake online)
  const [brainStatus, setBrainStatus] = useState<AiBrainStatus | null>(null);
  const [realMachines, setRealMachines] = useState<LanMachine[]>([]);
  const [clusterPopoverOpen, setClusterPopoverOpen] = useState(false);
  const [pendingApprovalCount, setPendingApprovalCount] = useState<number>(0);
  const [statusSyncOk, setStatusSyncOk] = useState<boolean>(true);
  const [hubDiscovered, setHubDiscovered] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('lemon_hub_opened_v1') === '1';
    } catch {
      return false;
    }
  });

  const openCapabilityHub = () => {
    setPaletteOpen(true);
    if (!hubDiscovered) {
      setHubDiscovered(true);
      try {
        window.localStorage.setItem('lemon_hub_opened_v1', '1');
      } catch {
        // ignore storage errors
      }
    }
  };

  const realOnlineCount = realMachines.filter((m) => m.status !== 'offline').length;
  const realOfflineCount = realMachines.filter((m) => m.status === 'offline').length;

  const pollClusterHeartbeat = async () => {
    try {
      const [ai, cluster] = await Promise.all([fetchAiStatus(), fetchClusterState()]);
      setBrainStatus(ai);
      setRealMachines(cluster.machines.filter((m) => m.connectionType === 'real_lan'));
      setPendingApprovalCount(
        cluster.jobs.filter((j) => j.status === 'pending_approval').length
      );
      setStatusSyncOk(true);
    } catch {
      setStatusSyncOk(false);
    }
  };

  useEffect(() => {
    void pollClusterHeartbeat();
    const timer = window.setInterval(() => void pollClusterHeartbeat(), 15000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleOpenAgentSpace = (agentId: string) => {
    setFocusedAgentId(agentId);
    setCompanySubTab('spaces');
    setActiveTab('company');
  };

  const handleStartChatDraft = (draft: string) => {
    setPendingChatDraft(draft);
    setActiveTab('chat');
  };

  const currentNav = NAV_ITEMS.find((item) => item.id === activeTab) || NAV_ITEMS[0];

  const handleHeaderAction = () => {
    if (activeTab === 'notes') {
      setActiveTab('chat');
    } else if (activeTab === 'company') {
      setActiveTab('collab');
    } else {
      setActiveTab('notes');
    }
  };

  return (
    <div className="min-h-screen bg-[#F7F8FA] text-[#111827] flex flex-col lg:flex-row">
      {/* Desktop Sidebar Navigation (256px) */}
      <aside className="hidden lg:flex lg:w-64 lg:shrink-0 lg:flex-col bg-white border-r border-slate-200 sticky top-0 h-screen">
        <div className="px-5 h-16 flex items-center border-b border-slate-200">
          <button
            type="button"
            title="点击打开 Lemon 能力面板 (Ctrl+K)"
            onClick={openCapabilityHub}
            className="relative inline-flex items-center gap-2.5 text-lg font-bold tracking-tight text-slate-900 hover:opacity-85 transition-opacity whitespace-nowrap shrink-0"
          >
            <img
              src="/pwa-192x192.png"
              alt="Lemon"
              className="w-8 h-8 rounded-lg border border-amber-200 bg-amber-50 p-0.5 shrink-0"
              style={{ imageRendering: 'pixelated' }}
            />
            {!hubDiscovered && (
              <span
                aria-hidden="true"
                className="w-2 h-2 rounded-full bg-amber-500 ring-2 ring-white absolute -top-0.5 left-6 animate-pulse"
              />
            )}
            <span>Lemon</span>
            <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
              能力面板
            </span>
          </button>
        </div>

        <nav aria-label="主导航" className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Cloud Sync & Account Footer */}
        <div className="p-4 border-t border-slate-200 space-y-2.5">
          {store.authError && (
            <p className="text-[11px] text-red-600 leading-snug">{store.authError}</p>
          )}
          {store.user ? (
            <div className="space-y-2">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-900 truncate">
                  {store.user.displayName || store.profile.displayName}
                </p>
                <p className="text-[11px] text-slate-500 truncate">
                  {store.syncLoading ? '正在同步云端数据...' : '云端多端实时同步已开启'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void store.signOutUser()}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
              >
                <LogOut className="w-3.5 h-3.5" />
                退出云端账号
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              <p className="text-[11px] text-slate-500 leading-relaxed">
                当前为本地工作空间，登录 Google 账号即可在手机端与电脑端实时同步。
              </p>
              <button
                type="button"
                onClick={() => void store.signInWithGoogle()}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors whitespace-nowrap"
              >
                <Cloud className="w-3.5 h-3.5" />
                开启云端跨端同步
              </button>
            </div>
          )}
          <PWAInstallButton />
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
          >
            <Settings className="w-3.5 h-3.5" />
            设置中心（密钥 / 托盘）
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col min-h-screen">
        {/* Desktop Top Header: Mission Control Bar */}
        <header className="hidden lg:flex items-center justify-between gap-4 h-16 px-8 bg-white border-b border-slate-200 sticky top-0 z-20">
          <div className="flex items-center gap-2 text-sm min-w-0">
            <span className="text-slate-400 whitespace-nowrap">{store.profile.companyName}</span>
            <span className="text-slate-300" aria-hidden="true">
              /
            </span>
            <h1 className="font-semibold text-slate-900 truncate">{currentNav.label}</h1>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {/* Live Brain Status Pill */}
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-full border transition-colors whitespace-nowrap ${
                !statusSyncOk
                  ? 'bg-rose-50 text-rose-700 border-rose-200'
                  : brainStatus?.ready
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                    : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  !statusSyncOk
                    ? 'bg-rose-500 animate-pulse'
                    : brainStatus?.ready
                      ? 'bg-emerald-500'
                      : 'bg-amber-500'
                }`}
              />
              {!statusSyncOk
                ? '连接重连中'
                : brainStatus?.ready
                  ? `${brainStatus.activeProviderName} 就绪`
                  : '待配置密钥'}
            </button>

            {/* 3-State Honest Cluster Heartbeat Pill + Detail Popover (Avocado T4) */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setClusterPopoverOpen((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-full border whitespace-nowrap transition-colors ${
                  realOfflineCount > 0
                    ? 'text-rose-800 bg-rose-50 border-rose-200 hover:bg-rose-100'
                    : 'text-slate-700 bg-slate-100 border-transparent hover:bg-slate-200'
                }`}
              >
                <Cpu className={`w-3.5 h-3.5 ${realOfflineCount > 0 ? 'text-rose-600' : 'text-blue-600'}`} />
                <span className="text-emerald-700">在线 {realOnlineCount}</span>
                {realOfflineCount > 0 && (
                  <span className="text-rose-700 font-semibold">· 离线 {realOfflineCount}</span>
                )}
              </button>

              {clusterPopoverOpen && (
                <div
                  role="region"
                  aria-label="真实算力节点心跳明细"
                  className="absolute right-0 mt-2 w-72 bg-white border border-slate-200 rounded-xl shadow-xl p-3 space-y-2.5 z-40"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900">
                      真实局域网节点（{realMachines.length} 台）
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void pollClusterHeartbeat()}
                        className="text-[11px] font-medium text-slate-600 hover:text-slate-900"
                      >
                        重新探测
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setClusterPopoverOpen(false);
                          setActiveTab('cluster');
                        }}
                        className="text-[11px] font-medium text-[#2563EB] hover:underline"
                      >
                        进入集群
                      </button>
                    </div>
                  </div>
                  {realMachines.length === 0 ? (
                    <p className="text-[11px] text-slate-500 py-1">
                      当前暂无真实设备在线，可前往集群页 30 秒接入。
                    </p>
                  ) : (
                    <ul className="space-y-1.5 max-h-52 overflow-y-auto">
                      {realMachines.map((m) => (
                        <li
                          key={m.id}
                          className="p-2 rounded-lg bg-slate-50 border border-slate-100 flex items-start justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-slate-900 truncate flex items-center gap-1.5">
                              <span
                                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                  m.status === 'offline' ? 'bg-rose-500' : 'bg-emerald-500'
                                }`}
                              />
                              {m.name}
                            </p>
                            <p className="text-[10px] text-slate-500 truncate mt-0.5">
                              {m.gpuName || 'CPU'} · v{m.appVersion || '1.0.0'}
                            </p>
                          </div>
                          <span
                            className={`text-[10px] whitespace-nowrap shrink-0 text-right ${
                              m.status === 'offline' ? 'text-rose-600 font-medium' : 'text-slate-400'
                            }`}
                          >
                            {m.status === 'offline'
                              ? `可能已休眠 · ${formatRelativeHeartbeat(m.lastHeartbeat)}`
                              : formatRelativeHeartbeat(m.lastHeartbeat)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>

            {/* Pending Approvals Alert Badge */}
            {pendingApprovalCount > 0 && (
              <button
                type="button"
                onClick={() => setActiveTab('cluster')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-amber-900 bg-amber-100 hover:bg-amber-200 border border-amber-300 rounded-full whitespace-nowrap transition-colors"
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                {pendingApprovalCount} 待确认
              </button>
            )}

            {/* Global Ctrl+K Command Palette Trigger */}
            <button
              type="button"
              onClick={openCapabilityHub}
              className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-slate-600 bg-[#F8FAFC] hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors whitespace-nowrap"
            >
              <Search className="w-3.5 h-3.5 text-slate-400" />
              <span>快速指令</span>
              <kbd className="px-1.5 py-0.5 text-[10px] font-mono text-slate-500 bg-white border border-slate-200 rounded">
                Ctrl+K
              </kbd>
            </button>

            <button
              type="button"
              onClick={() => setTourOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg transition-colors whitespace-nowrap"
            >
              <span>动画引导</span>
            </button>

            <button
              type="button"
              onClick={handleHeaderAction}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              {activeTab === 'company' ? '发起结伴协作' : '速记笔记'}
            </button>
          </div>
        </header>

        {/* Mobile Compact Top Bar (52px height, keeps sticky total <= 15% of 844px) */}
        <header className="lg:hidden sticky top-0 z-30 h-[52px] px-4 bg-white/95 backdrop-blur-md border-b border-slate-200 flex items-center justify-between gap-2">
          <button
            type="button"
            aria-label="打开 Lemon 能力面板"
            onClick={openCapabilityHub}
            className="relative inline-flex items-center gap-2 text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            <img
              src="/pwa-192x192.png"
              alt="Lemon"
              className="w-7 h-7 rounded-lg border border-amber-200 bg-amber-50 p-0.5 shrink-0"
              style={{ imageRendering: 'pixelated' }}
            />
            <span>Lemon</span>
          </button>
          <h1 className="text-sm font-semibold text-slate-700 truncate">{currentNav.label}</h1>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              aria-label="打开快速指令面板"
              onClick={() => setPaletteOpen(true)}
              className="min-w-[34px] min-h-[34px] flex items-center justify-center text-slate-600 bg-slate-100 rounded-lg shrink-0"
            >
              <Search className="w-4 h-4" />
            </button>
            <button
              type="button"
              aria-label="打开设置"
              onClick={() => setSettingsOpen(true)}
              className="min-w-[34px] min-h-[34px] flex items-center justify-center text-slate-600 bg-slate-100 rounded-lg shrink-0"
            >
              <Settings className="w-4 h-4" />
            </button>
            <PWAInstallButton compact />
          </div>
        </header>

        {/* Viewport Container (extra bottom padding on mobile for fixed tab bar) */}
        <main className="flex-1 w-full max-w-7xl mx-auto px-4 py-4 sm:px-6 lg:px-8 lg:py-6 pb-24 lg:pb-8">
          {activeTab === 'chat' && (
            <ChatHubView
              profile={store.profile}
              notes={store.notes}
              events={store.events}
              agents={store.agents}
              tasks={store.tasks}
              chatMessages={store.chatMessages}
              onAppendMessage={store.appendChatMessage}
              onSaveAsNote={store.createNote}
              onCreateTask={store.createTask}
              onToggleEvent={store.toggleEventCompleted}
              onNavigate={setActiveTab}
              pendingDraft={pendingChatDraft}
              onConsumeDraft={() => setPendingChatDraft(null)}
            />
          )}

          {activeTab === 'notes' && (
            <Suspense fallback={<RouteLoadingCard label="知识笔记" />}>
              <NotesView
                notes={store.notes}
                agents={store.agents}
                onCreateNote={store.createNote}
                onUpdateNote={store.updateNote}
                onDeleteNote={store.deleteNote}
                onCreateTask={store.createTask}
                onCreateEvent={store.createEvent}
              />
            </Suspense>
          )}

          {activeTab === 'schedule' && (
            <Suspense fallback={<RouteLoadingCard label="日程管理" />}>
              <ScheduleView
                events={store.events}
                agents={store.agents}
                tasks={store.tasks}
                onCreateEvent={store.createEvent}
                onToggleEvent={store.toggleEventCompleted}
                onDeleteEvent={store.deleteEvent}
              />
            </Suspense>
          )}

          {activeTab === 'company' && (
            <Suspense fallback={<RouteLoadingCard label="AI 公司" />}>
              <CompanyView
                profile={store.profile}
                agents={store.agents}
                tasks={store.tasks}
                onUpdateProfile={store.updateCompanyProfile}
                onCreateAgent={store.createAgent}
                onUpdateAgent={store.updateAgent}
                onDeleteAgent={store.deleteAgent}
                onCreateTask={store.createTask}
                onUpdateTask={store.updateTask}
                onDeleteTask={store.deleteTask}
                onSaveDeliverableToNote={store.createNote}
                initialSubTab={companySubTab}
                focusedAgentId={focusedAgentId}
                onConsumeFocus={() => {
                  setCompanySubTab(undefined);
                  setFocusedAgentId(null);
                }}
              />
            </Suspense>
          )}

          {activeTab === 'collab' && (
            <Suspense fallback={<RouteLoadingCard label="3D 协作工作室" />}>
              <CollabWorkflowView
                profile={store.profile}
                notes={store.notes}
                events={store.events}
                agents={store.agents}
                tasks={store.tasks}
                workflows={store.workflows}
                coworkSessions={store.coworkSessions}
                connectors={store.connectors}
                onCreateCowork={store.createCoworkSession}
                onUpdateCowork={store.updateCoworkSession}
                onCreateWorkflow={store.createWorkflow}
                onUpdateWorkflow={store.updateWorkflow}
                onDeleteWorkflow={store.deleteWorkflow}
                onSaveAsNote={store.createNote}
                onCreateConnector={store.createConnector}
                onUpdateConnector={store.updateConnector}
                onDeleteConnector={store.deleteConnector}
                onOpenAgentSpace={handleOpenAgentSpace}
                onDirectChatAgent={(name) => handleStartChatDraft(`@${name} `)}
                initialSceneTemplate={tourScenePreset}
                initialCoworkPrompt={tourPromptPreset}
                onConsumeTourPreset={() => {
                  setTourScenePreset(undefined);
                  setTourPromptPreset(undefined);
                }}
              />
            </Suspense>
          )}

          {activeTab === 'explore' && (
            <Suspense fallback={<RouteLoadingCard label="自主探索与接单中心" />}>
              <ExploreEarnView
                agents={store.agents}
                onDirectChatAgent={(name) => handleStartChatDraft(`@${name} `)}
              />
            </Suspense>
          )}

          {activeTab === 'cluster' && (
            <Suspense fallback={<RouteLoadingCard label="局域网集群" />}>
              <ClusterView agents={store.agents} onSaveAsNote={store.createNote} />
            </Suspense>
          )}
        </main>

        {/* Mobile Fixed Bottom Tab Bar (64px height, 44px+ hit targets) */}
        <nav
          aria-label="移动端底部导航"
          className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 pb-safe"
        >
          <div className="grid grid-cols-7 h-16">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => setActiveTab(item.id)}
                  className={`flex flex-col items-center justify-center min-h-[44px] gap-1 transition-colors ${
                    active ? 'text-[#2563EB]' : 'text-slate-500 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-5 h-5" />
                  <span className="text-[11px] font-medium leading-none">{item.shortLabel}</span>
                </button>
              );
            })}
          </div>
        </nav>
      </div>
      <OfflineIndicator />
      <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        agents={store.agents}
        notes={store.notes}
        brainStatus={brainStatus}
        realMachines={realMachines}
        pendingApprovalCount={pendingApprovalCount}
        statusSyncOk={statusSyncOk}
        onNavigate={setActiveTab}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenTour={() => setTourOpen(true)}
        onStartChatDraft={handleStartChatDraft}
        onOpenAgentSpace={handleOpenAgentSpace}
      />
      {tourOpen && (
        <Suspense fallback={null}>
          <StudioTourModal
            open={tourOpen}
            onClose={handleCloseTour}
            profile={store.profile}
            agents={store.agents}
            brainStatus={brainStatus}
            onOpenSettings={() => setSettingsOpen(true)}
            onUpdateProfile={store.updateCompanyProfile}
            onCreateAgent={store.createAgent}
            onLaunchStudio={handleLaunchStudioFromTour}
          />
        </Suspense>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <WorkspaceApp />
    </ErrorBoundary>
  );
}
