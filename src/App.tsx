import { useEffect, useState } from 'react';
import {
  Building2,
  Calendar,
  Cloud,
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
import { NotesView } from './components/NotesView';
import { ScheduleView } from './components/ScheduleView';
import { CompanyView } from './components/CompanyView';
import { CollabWorkflowView } from './components/CollabWorkflowView';
import { ClusterView } from './components/ClusterView';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';
import { useWorkspaceStore } from './lib/workspaceStore';
import { fetchAiStatus, fetchClusterState, type AiBrainStatus } from './lib/apiClient';
import type { WorkspaceTab } from './types';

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
  { id: 'cluster', label: '局域网集群', shortLabel: '集群', icon: Cpu },
];

function WorkspaceApp() {
  const store = useWorkspaceStore();
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('chat');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [pendingChatDraft, setPendingChatDraft] = useState<string | null>(null);
  const [companySubTab, setCompanySubTab] = useState<'org' | 'tasks' | 'spaces' | undefined>(undefined);
  const [focusedAgentId, setFocusedAgentId] = useState<string | null>(null);

  // Unified live status heartbeat (honest online/offline reporting, never fake online)
  const [brainStatus, setBrainStatus] = useState<AiBrainStatus | null>(null);
  const [realOnlineCount, setRealOnlineCount] = useState<number>(0);
  const [pendingApprovalCount, setPendingApprovalCount] = useState<number>(0);
  const [statusSyncOk, setStatusSyncOk] = useState<boolean>(true);

  useEffect(() => {
    let alive = true;
    const pollStatus = async () => {
      try {
        const [ai, cluster] = await Promise.all([fetchAiStatus(), fetchClusterState()]);
        if (!alive) return;
        setBrainStatus(ai);
        setRealOnlineCount(
          cluster.machines.filter(
            (m) => m.connectionType === 'real_lan' && m.status === 'online'
          ).length
        );
        setPendingApprovalCount(
          cluster.jobs.filter((j) => j.status === 'pending_approval').length
        );
        setStatusSyncOk(true);
      } catch {
        if (alive) setStatusSyncOk(false);
      }
    };
    void pollStatus();
    const timer = window.setInterval(() => void pollStatus(), 15000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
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
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('chat');
            }}
            className="inline-flex items-center gap-2.5 text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            <img
              src="/pwa-192x192.png"
              alt="Lemon"
              className="w-8 h-8 rounded-lg border border-amber-200 bg-amber-50 p-0.5 shrink-0"
              style={{ imageRendering: 'pixelated' }}
            />
            <span>Lemon</span>
          </a>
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

            {/* Real Cluster Nodes Pill */}
            <button
              type="button"
              onClick={() => setActiveTab('cluster')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-full whitespace-nowrap transition-colors"
            >
              <Cpu className="w-3.5 h-3.5 text-blue-600" />
              {realOnlineCount > 0 ? `${realOnlineCount} 台真机待命` : '暂无真机'}
            </button>

            {/* Pending Approvals Alert Badge */}
            {pendingApprovalCount > 0 && (
              <button
                type="button"
                onClick={() => setActiveTab('cluster')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-amber-900 bg-amber-100 hover:bg-amber-200 border border-amber-300 rounded-full whitespace-nowrap transition-colors"
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                {pendingApprovalCount} 待审批
              </button>
            )}

            {/* Global Ctrl+K Command Palette Trigger */}
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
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
          <span className="inline-flex items-center gap-2 text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            <img
              src="/pwa-192x192.png"
              alt="Lemon"
              className="w-7 h-7 rounded-lg border border-amber-200 bg-amber-50 p-0.5 shrink-0"
              style={{ imageRendering: 'pixelated' }}
            />
            <span>Lemon</span>
          </span>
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
            <NotesView
              notes={store.notes}
              agents={store.agents}
              onCreateNote={store.createNote}
              onUpdateNote={store.updateNote}
              onDeleteNote={store.deleteNote}
              onCreateTask={store.createTask}
              onCreateEvent={store.createEvent}
            />
          )}

          {activeTab === 'schedule' && (
            <ScheduleView
              events={store.events}
              agents={store.agents}
              tasks={store.tasks}
              onCreateEvent={store.createEvent}
              onToggleEvent={store.toggleEventCompleted}
              onDeleteEvent={store.deleteEvent}
            />
          )}

          {activeTab === 'company' && (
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
          )}

          {activeTab === 'collab' && (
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
            />
          )}
          {activeTab === 'cluster' && (
            <ClusterView agents={store.agents} onSaveAsNote={store.createNote} />
          )}
        </main>

        {/* Mobile Fixed Bottom Tab Bar (64px height, 44px+ hit targets) */}
        <nav
          aria-label="移动端底部导航"
          className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 pb-safe"
        >
          <div className="grid grid-cols-6 h-16">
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
        onNavigate={setActiveTab}
        onOpenSettings={() => setSettingsOpen(true)}
        onStartChatDraft={handleStartChatDraft}
        onOpenAgentSpace={handleOpenAgentSpace}
      />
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
