import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import {
  Building2,
  Calendar,
  ChevronDown,
  ChevronRight,
  Cloud,
  Coins,
  Cpu,
  FileText,
  GitBranch,
  Globe,
  LayoutGrid,
  LogOut,
  MessageSquare,
  Plus,
  Search,
  Settings,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { SettingsModal } from './components/SettingsModal';
import { CommandPalette } from './components/CommandPalette';
import { ChatHubView } from './components/ChatHubView';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';
import { useI18n } from './i18n/I18nContext';
import { LOCALE_LIST, LOCALE_META } from './i18n/i18nLogic';
import { useWorkspaceStore } from './lib/workspaceStore';
import {
  fetchActionProposals,
  fetchAiStatus,
  fetchClusterState,
  type AiBrainStatus,
} from './lib/apiClient';
import type { LanMachine, StudioSceneTemplate, WorkspaceTab } from './types';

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
      <p className="text-xs text-slate-500">{label}…</p>
    </div>
  );
}

function formatRelativeHeartbeat(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '-';
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diffSec < 15) return 'now';
  if (diffSec < 60) return `${diffSec}s`;
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  return `${Math.round(diffMin / 60)}h`;
}

interface NavItemDef {
  id: WorkspaceTab;
  labelKey:
    | 'nav.chat'
    | 'nav.notes'
    | 'nav.schedule'
    | 'nav.company'
    | 'nav.collab'
    | 'nav.explore'
    | 'nav.cluster';
  icon: typeof MessageSquare;
}

const PRIMARY_NAV_ITEMS: NavItemDef[] = [
  { id: 'chat', labelKey: 'nav.chat', icon: MessageSquare },
  { id: 'notes', labelKey: 'nav.notes', icon: FileText },
  { id: 'schedule', labelKey: 'nav.schedule', icon: Calendar },
  { id: 'company', labelKey: 'nav.company', icon: Building2 },
];

const SECONDARY_NAV_ITEMS: NavItemDef[] = [
  { id: 'collab', labelKey: 'nav.collab', icon: GitBranch },
  { id: 'explore', labelKey: 'nav.explore', icon: Coins },
  { id: 'cluster', labelKey: 'nav.cluster', icon: Cpu },
];

const ALL_NAV_ITEMS: NavItemDef[] = [...PRIMARY_NAV_ITEMS, ...SECONDARY_NAV_ITEMS];
const SECONDARY_TAB_SET = new Set<WorkspaceTab>(SECONDARY_NAV_ITEMS.map((i) => i.id));
const SIDEBAR_SECONDARY_KEY = 'lemon_sidebar_secondary_open';

function WorkspaceApp() {
  const { locale, setLocale, t, meta } = useI18n();
  const store = useWorkspaceStore();
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('chat');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [moreDrawerOpen, setMoreDrawerOpen] = useState(false);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [mobileLangOpen, setMobileLangOpen] = useState(false);
  const [secondaryOpen, setSecondaryOpen] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem(SIDEBAR_SECONDARY_KEY);
      return saved === null ? true : saved === '1';
    } catch {
      return true;
    }
  });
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
  const [companySubTab, setCompanySubTab] = useState<'org' | 'tasks' | 'spaces' | undefined>(undefined);
  const [focusedAgentId, setFocusedAgentId] = useState<string | null>(null);

  // Unified live status heartbeat (brain + real LAN nodes + BOTH cluster & sandbox pending approvals!)
  const [brainStatus, setBrainStatus] = useState<AiBrainStatus | null>(null);
  const [realMachines, setRealMachines] = useState<LanMachine[]>([]);
  const [statusPopoverOpen, setStatusPopoverOpen] = useState(false);
  const [clusterPendingCount, setClusterPendingCount] = useState<number>(0);
  const [sandboxPendingCount, setSandboxPendingCount] = useState<number>(0);
  const [statusSyncOk, setStatusSyncOk] = useState<boolean>(true);
  const [hubDiscovered, setHubDiscovered] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('lemon_hub_opened_v1') === '1';
    } catch {
      return false;
    }
  });

  const statusPopoverRef = useRef<HTMLDivElement>(null);
  const desktopLangRef = useRef<HTMLDivElement>(null);
  const mobileLangRef = useRef<HTMLDivElement>(null);

  const pendingApprovalCount = clusterPendingCount + sandboxPendingCount;
  const realOnlineCount = realMachines.filter((m) => m.status !== 'offline').length;
  const realOfflineCount = realMachines.filter((m) => m.status === 'offline').length;

  const toggleSecondaryGroup = () => {
    setSecondaryOpen((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_SECONDARY_KEY, next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  // Auto-expand secondary sidebar section when navigating into a secondary tab
  useEffect(() => {
    if (SECONDARY_TAB_SET.has(activeTab) && !secondaryOpen) {
      setSecondaryOpen(true);
      try {
        window.localStorage.setItem(SIDEBAR_SECONDARY_KEY, '1');
      } catch {
        // ignore storage errors
      }
    }
  }, [activeTab, secondaryOpen]);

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

  const openCapabilityHub = () => {
    setMoreDrawerOpen(false);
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

  const pollSystemHeartbeat = async () => {
    try {
      const [ai, cluster, actionsRes] = await Promise.all([
        fetchAiStatus(),
        fetchClusterState(),
        fetchActionProposals().catch(() => null),
      ]);
      setBrainStatus(ai);
      setRealMachines(cluster.machines.filter((m) => m.connectionType === 'real_lan'));
      setClusterPendingCount(
        cluster.jobs.filter((j) => j.status === 'pending_approval').length
      );
      if (actionsRes && Array.isArray(actionsRes.proposals)) {
        setSandboxPendingCount(
          actionsRes.proposals.filter((p) => p.status === 'pending_approval').length
        );
      }
      setStatusSyncOk(true);
    } catch {
      setStatusSyncOk(false);
    }
  };

  useEffect(() => {
    void pollSystemHeartbeat();
    const timer = window.setInterval(() => void pollSystemHeartbeat(), 15000);
    return () => window.clearInterval(timer);
  }, []);

  // Guard Ctrl+K so CommandPalette never stacks on top of an open SettingsModal / TourModal (#9 P0-1)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        if (settingsOpen || tourOpen) return;
        e.preventDefault();
        setMoreDrawerOpen(false);
        setPaletteOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        if (statusPopoverOpen) setStatusPopoverOpen(false);
        if (langMenuOpen) setLangMenuOpen(false);
        if (mobileLangOpen) setMobileLangOpen(false);
        if (moreDrawerOpen) setMoreDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [langMenuOpen, mobileLangOpen, moreDrawerOpen, settingsOpen, statusPopoverOpen, tourOpen]);

  // Close popovers on outside click
  useEffect(() => {
    if (!statusPopoverOpen && !langMenuOpen && !mobileLangOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (statusPopoverOpen && statusPopoverRef.current && !statusPopoverRef.current.contains(target)) {
        setStatusPopoverOpen(false);
      }
      if (langMenuOpen && desktopLangRef.current && !desktopLangRef.current.contains(target)) {
        setLangMenuOpen(false);
      }
      if (mobileLangOpen && mobileLangRef.current && !mobileLangRef.current.contains(target)) {
        setMobileLangOpen(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [langMenuOpen, mobileLangOpen, statusPopoverOpen]);

  const handleOpenAgentSpace = (agentId: string) => {
    setFocusedAgentId(agentId);
    setCompanySubTab('spaces');
    setActiveTab('company');
  };

  const handleStartChatDraft = (draft: string) => {
    setPendingChatDraft(draft);
    setActiveTab('chat');
  };

  const currentNav = ALL_NAV_ITEMS.find((item) => item.id === activeTab) || PRIMARY_NAV_ITEMS[0];
  const currentNavLabel = t(currentNav.labelKey);

  // Context-accurate primary CTA (fixes #6 handleHeaderAction mismatch on notes tab!)
  const headerCta =
    activeTab === 'notes'
      ? { label: t('header.ctaChat'), onClick: () => setActiveTab('chat') }
      : activeTab === 'company'
        ? { label: t('header.ctaCollab'), onClick: () => setActiveTab('collab') }
        : { label: t('header.ctaQuickNote'), onClick: () => setActiveTab('notes') };

  const handlePendingBadgeClick = () => {
    if (clusterPendingCount > 0) {
      setActiveTab('cluster');
    } else {
      setActiveTab('collab');
    }
  };

  const renderLocaleDropdown = (onPicked: () => void) => (
    <div
      role="menu"
      aria-label={t('header.langSwitcher')}
      className="absolute right-0 mt-2 w-60 bg-white border border-slate-200 rounded-xl shadow-xl p-2 z-50"
    >
      <div className="grid grid-cols-2 gap-1">
        {LOCALE_LIST.map((code) => {
          const item = LOCALE_META[code];
          const active = code === locale;
          return (
            <button
              key={code}
              type="button"
              role="menuitem"
              onClick={() => {
                setLocale(code);
                onPicked();
              }}
              className={`flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                active
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              <span className="truncate">{item.autonym}</span>
              <span
                className={`text-[10px] font-mono shrink-0 ${
                  active ? 'text-white/80' : 'text-slate-400'
                }`}
              >
                {item.short}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );

  const renderSidebarItem = (item: NavItemDef) => {
    const Icon = item.icon;
    const active = activeTab === item.id;
    const badgeCount =
      item.id === 'cluster'
        ? clusterPendingCount
        : item.id === 'collab'
          ? sandboxPendingCount
          : 0;
    return (
      <button
        key={item.id}
        type="button"
        aria-current={active ? 'page' : undefined}
        onClick={() => setActiveTab(item.id)}
        className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors ${
          active
            ? 'bg-slate-900 text-white'
            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
        }`}
      >
        <span className="flex items-center gap-3 min-w-0">
          <Icon className="w-4 h-4 shrink-0" />
          <span className="truncate">{t(item.labelKey)}</span>
        </span>
        {badgeCount > 0 && (
          <span
            className={`px-1.5 py-0.5 text-[10px] font-semibold rounded-full tabular-nums shrink-0 ${
              active ? 'bg-amber-400 text-slate-900' : 'bg-amber-100 text-amber-900'
            }`}
          >
            {badgeCount}
          </span>
        )}
      </button>
    );
  };

  return (
    <div className="min-h-screen bg-[#F7F8FA] text-[#111827] flex flex-col lg:flex-row">
      {/* Desktop Sidebar Navigation (256px) */}
      <aside className="hidden lg:flex lg:w-64 lg:shrink-0 lg:flex-col bg-white border-r border-slate-200 sticky top-0 h-screen">
        <div className="px-5 h-16 flex items-center border-b border-slate-200">
          <button
            type="button"
            title={`${t('header.quickCmd')} (Ctrl+K)`}
            onClick={openCapabilityHub}
            className="inline-flex items-center gap-2.5 text-lg font-bold tracking-tight text-slate-900 hover:opacity-85 transition-opacity whitespace-nowrap shrink-0"
          >
            <span className="relative shrink-0">
              <img
                src="/lemon-mark.svg"
                alt="Lemon"
                className="w-8 h-8 rounded-lg border border-amber-200 bg-amber-50 p-0.5 block"
              />
              {!hubDiscovered && (
                <span
                  aria-hidden="true"
                  className="w-2 h-2 rounded-full bg-amber-500 ring-2 ring-white absolute -top-0.5 -right-0.5 animate-pulse"
                />
              )}
            </span>
            <span>Lemon</span>
          </button>
        </div>

        <nav aria-label={t('nav.group.primary')} className="flex-1 px-3 py-4 space-y-5 overflow-y-auto">
          {/* Primary Group */}
          <div className="space-y-1">
            <p className="px-3.5 pb-1 text-[11px] font-semibold text-slate-400 uppercase tracking-wider truncate">
              {t('nav.group.primary')}
            </p>
            {PRIMARY_NAV_ITEMS.map(renderSidebarItem)}
          </div>

          {/* Collapsible Secondary Group */}
          <div className="space-y-1">
            <button
              type="button"
              aria-expanded={secondaryOpen}
              onClick={toggleSecondaryGroup}
              className="w-full flex items-center justify-between gap-2 px-3.5 py-1.5 rounded-lg text-[11px] font-semibold text-slate-400 hover:text-slate-700 hover:bg-slate-50 uppercase tracking-wider transition-colors"
            >
              <span className="flex items-center gap-1 min-w-0">
                {secondaryOpen ? (
                  <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                )}
                <span className="truncate">{t('nav.group.secondary')}</span>
              </span>
              {!secondaryOpen && pendingApprovalCount > 0 && (
                <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded-full bg-amber-100 text-amber-900 tabular-nums shrink-0">
                  {pendingApprovalCount}
                </span>
              )}
            </button>
            {secondaryOpen && <div className="space-y-1 pt-0.5">{SECONDARY_NAV_ITEMS.map(renderSidebarItem)}</div>}
          </div>
        </nav>

        {/* Cloud Sync & Settings Footer */}
        <div className="p-4 border-t border-slate-200 space-y-2">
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
                  {store.syncLoading ? t('common.loading') : t('common.sync')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void store.signOutUser()}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
              >
                <LogOut className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{t('common.sync')}</span>
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              <p className="text-[11px] text-slate-500 truncate">{t('nav.localWorkspace')}</p>
              <button
                type="button"
                onClick={() => void store.signInWithGoogle()}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors whitespace-nowrap"
              >
                <Cloud className="w-3.5 h-3.5 shrink-0" />
                <span>{t('common.sync')}</span>
              </button>
            </div>
          )}
          <PWAInstallButton />
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
          >
            <Settings className="w-3.5 h-3.5 shrink-0" />
            <span>{t('nav.settings')}</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col min-h-screen">
        {/* Desktop Top Header: 4 calm controls (+ amber pending badge only when > 0) */}
        <header className="hidden lg:flex items-center justify-between gap-4 h-16 px-8 bg-white border-b border-slate-200 sticky top-0 z-20">
          <div className="flex items-center gap-2 text-sm min-w-0">
            <span className="text-slate-400 whitespace-nowrap">{store.profile.companyName}</span>
            <span className="text-slate-300" aria-hidden="true">
              /
            </span>
            <h1 className="font-semibold text-slate-900 truncate">{currentNavLabel}</h1>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {/* Control 1: Unified Status Pill (Brain + Real LAN Nodes) */}
            <div className="relative" ref={statusPopoverRef}>
              <button
                type="button"
                onClick={() => setStatusPopoverOpen((prev) => !prev)}
                className={`inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-full border transition-colors whitespace-nowrap ${
                  !statusSyncOk
                    ? 'bg-rose-50 text-rose-700 border-rose-200'
                    : realOfflineCount > 0
                      ? 'bg-rose-50 text-rose-800 border-rose-200 hover:bg-rose-100'
                      : brainStatus?.ready
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                        : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    !statusSyncOk
                      ? 'bg-rose-500 animate-pulse'
                      : brainStatus?.ready
                        ? 'bg-emerald-500'
                        : 'bg-amber-500'
                  }`}
                />
                <span>
                  {!statusSyncOk
                    ? t('header.reconnecting')
                    : brainStatus?.ready
                      ? brainStatus.activeProviderName
                      : t('header.brainMissing')}
                </span>
                <span className="text-slate-300" aria-hidden="true">
                  |
                </span>
                <Cpu className="w-3.5 h-3.5 shrink-0" />
                <span>{t('header.onlineCount', { count: realOnlineCount })}</span>
                {realOfflineCount > 0 && (
                  <span className="text-rose-700 font-semibold">
                    · {t('header.offlineCount', { count: realOfflineCount })}
                  </span>
                )}
              </button>

              {statusPopoverOpen && (
                <div
                  role="region"
                  aria-label={t('header.statusTitle')}
                  className="absolute right-0 mt-2 w-80 bg-white border border-slate-200 rounded-xl shadow-xl p-3.5 space-y-3 z-40"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900">{t('header.statusTitle')}</span>
                    <button
                      type="button"
                      onClick={() => void pollSystemHeartbeat()}
                      className="text-[11px] font-medium text-slate-600 hover:text-slate-900"
                    >
                      {t('common.refresh')}
                    </button>
                  </div>

                  {/* Brain Status Row */}
                  <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-100 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-900 truncate">
                        {brainStatus?.ready ? brainStatus.activeProviderName : t('header.brainMissing')}
                      </p>
                      <p className="text-[10px] text-slate-500 truncate font-mono">
                        {brainStatus?.activeModel || '-'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setStatusPopoverOpen(false);
                        setSettingsOpen(true);
                      }}
                      className="text-[11px] font-medium text-[#2563EB] hover:underline whitespace-nowrap shrink-0"
                    >
                      {t('header.openSettings')}
                    </button>
                  </div>

                  {/* Pending Approvals Breakdown (Cluster + Sandbox) */}
                  {pendingApprovalCount > 0 && (
                    <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 space-y-1.5">
                      <p className="text-xs font-semibold text-amber-900 flex items-center gap-1.5">
                        <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                        {t('header.pendingApprovals', { count: pendingApprovalCount })}
                      </p>
                      <div className="flex items-center gap-2">
                        {clusterPendingCount > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setStatusPopoverOpen(false);
                              setActiveTab('cluster');
                            }}
                            className="text-[11px] font-medium text-amber-900 underline hover:opacity-80"
                          >
                            {t('nav.cluster')} ({clusterPendingCount})
                          </button>
                        )}
                        {sandboxPendingCount > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setStatusPopoverOpen(false);
                              setActiveTab('collab');
                            }}
                            className="text-[11px] font-medium text-amber-900 underline hover:opacity-80"
                          >
                            {t('collab.tabs.sandbox')} ({sandboxPendingCount})
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Real LAN Machines */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-slate-600">
                        {t('nav.cluster')} ({realMachines.length})
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setStatusPopoverOpen(false);
                          setActiveTab('cluster');
                        }}
                        className="text-[11px] font-medium text-[#2563EB] hover:underline"
                      >
                        {t('header.openCluster')}
                      </button>
                    </div>
                    {realMachines.length === 0 ? (
                      <p className="text-[11px] text-slate-500">{t('common.empty')}</p>
                    ) : (
                      <ul className="space-y-1.5 max-h-44 overflow-y-auto">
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
                              className={`text-[10px] whitespace-nowrap shrink-0 ${
                                m.status === 'offline' ? 'text-rose-600 font-medium' : 'text-slate-400'
                              }`}
                            >
                              {formatRelativeHeartbeat(m.lastHeartbeat)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Standalone Pending Approvals Badge (only when > 0, counts BOTH cluster & sandbox!) */}
            {pendingApprovalCount > 0 && (
              <button
                type="button"
                onClick={handlePendingBadgeClick}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-amber-900 bg-amber-100 hover:bg-amber-200 border border-amber-300 rounded-full whitespace-nowrap transition-colors"
              >
                <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                {t('header.pendingApprovals', { count: pendingApprovalCount })}
              </button>
            )}

            {/* Control 2: Ctrl+K Quick Command */}
            <button
              type="button"
              onClick={openCapabilityHub}
              className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-slate-600 bg-[#F8FAFC] hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors whitespace-nowrap"
            >
              <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span>{t('header.quickCmd')}</span>
              <kbd className="px-1.5 py-0.5 text-[10px] font-mono text-slate-500 bg-white border border-slate-200 rounded">
                Ctrl+K
              </kbd>
            </button>

            {/* Control 3: Compact Globe 9-Language Switcher */}
            <div className="relative" ref={desktopLangRef}>
              <button
                type="button"
                aria-label={t('header.langSwitcher')}
                aria-expanded={langMenuOpen}
                onClick={() => setLangMenuOpen((prev) => !prev)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-[#F8FAFC] hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors whitespace-nowrap"
              >
                <Globe className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <span>{meta.short}</span>
              </button>
              {langMenuOpen && renderLocaleDropdown(() => setLangMenuOpen(false))}
            </div>

            {/* Control 4: Context-Accurate Primary CTA */}
            <button
              type="button"
              onClick={headerCta.onClick}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span>{headerCta.label}</span>
            </button>
          </div>
        </header>

        {/* Mobile Compact Top Bar: 3 balanced items ([lemon-mark + currentNav] | [Search] + [Globe]) */}
        <header className="lg:hidden sticky top-0 z-30 h-[52px] px-4 bg-white/95 backdrop-blur-md border-b border-slate-200 flex items-center justify-between gap-2">
          <button
            type="button"
            aria-label={t('header.quickCmd')}
            onClick={openCapabilityHub}
            className="inline-flex items-center gap-2 min-w-0 flex-1 text-left"
          >
            <img
              src="/lemon-mark.svg"
              alt="Lemon"
              className="w-7 h-7 rounded-lg border border-amber-200 bg-amber-50 p-0.5 shrink-0"
            />
            <h1 className="text-sm font-semibold text-slate-900 truncate">{currentNavLabel}</h1>
          </button>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              aria-label={t('header.quickCmd')}
              onClick={openCapabilityHub}
              className="min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg shrink-0"
            >
              <Search className="w-4 h-4" />
            </button>
            <div className="relative" ref={mobileLangRef}>
              <button
                type="button"
                aria-label={t('header.langSwitcher')}
                aria-expanded={mobileLangOpen}
                onClick={() => setMobileLangOpen((prev) => !prev)}
                className="min-w-[36px] min-h-[36px] px-2 flex items-center justify-center gap-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg shrink-0"
              >
                <Globe className="w-3.5 h-3.5" />
                <span>{meta.short}</span>
              </button>
              {mobileLangOpen && renderLocaleDropdown(() => setMobileLangOpen(false))}
            </div>
          </div>
        </header>

        {/* Viewport Container */}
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
            <Suspense fallback={<RouteLoadingCard label={t('nav.notes')} />}>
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
            <Suspense fallback={<RouteLoadingCard label={t('nav.schedule')} />}>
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
            <Suspense fallback={<RouteLoadingCard label={t('nav.company')} />}>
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
            <Suspense fallback={<RouteLoadingCard label={t('nav.collab')} />}>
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
            <Suspense fallback={<RouteLoadingCard label={t('nav.explore')} />}>
              <ExploreEarnView
                agents={store.agents}
                onDirectChatAgent={(name) => handleStartChatDraft(`@${name} `)}
              />
            </Suspense>
          )}

          {activeTab === 'cluster' && (
            <Suspense fallback={<RouteLoadingCard label={t('nav.cluster')} />}>
              <ClusterView agents={store.agents} onSaveAsNote={store.createNote} />
            </Suspense>
          )}
        </main>

        {/* Mobile Bottom Tab Bar: 4 core + 1 More (grid-cols-5, plenty of room for DE/FR/ES!) */}
        <nav
          aria-label={t('nav.group.primary')}
          className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 pb-safe"
        >
          <div className="grid grid-cols-5 h-16">
            {PRIMARY_NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => {
                    setMoreDrawerOpen(false);
                    setActiveTab(item.id);
                  }}
                  className={`flex flex-col items-center justify-center min-w-0 min-h-[44px] px-1 gap-1 transition-colors ${
                    active ? 'text-[#2563EB]' : 'text-slate-500 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-5 h-5 shrink-0" />
                  <span className="text-[11px] font-medium leading-none truncate max-w-full">
                    {t(item.labelKey)}
                  </span>
                </button>
              );
            })}
            <button
              type="button"
              aria-expanded={moreDrawerOpen}
              onClick={() => setMoreDrawerOpen((prev) => !prev)}
              className={`relative flex flex-col items-center justify-center min-w-0 min-h-[44px] px-1 gap-1 transition-colors ${
                moreDrawerOpen || SECONDARY_TAB_SET.has(activeTab)
                  ? 'text-[#2563EB]'
                  : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              <span className="relative">
                <LayoutGrid className="w-5 h-5 shrink-0" />
                {pendingApprovalCount > 0 && (
                  <span
                    aria-hidden="true"
                    className="w-2 h-2 rounded-full bg-amber-500 ring-2 ring-white absolute -top-0.5 -right-1"
                  />
                )}
              </span>
              <span className="text-[11px] font-medium leading-none truncate max-w-full">
                {t('nav.more')}
              </span>
            </button>
          </div>
        </nav>

        {/* Mobile "More" Bottom Sheet Drawer */}
        {moreDrawerOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t('nav.moreTitle')}
            className="lg:hidden fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-xs flex items-end"
            onClick={() => setMoreDrawerOpen(false)}
          >
            <div
              className="w-full max-h-[82vh] bg-white rounded-t-2xl border-t border-slate-200 shadow-2xl flex flex-col overflow-hidden pb-safe"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="shrink-0 px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-900 truncate">{t('nav.moreTitle')}</h2>
                <button
                  type="button"
                  aria-label={t('common.close')}
                  onClick={() => setMoreDrawerOpen(false)}
                  className="p-1.5 text-slate-400 hover:text-slate-800 rounded-lg"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-4">
                {/* Secondary Modules */}
                <div className="space-y-1.5">
                  <p className="px-1 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                    {t('nav.group.secondary')}
                  </p>
                  {SECONDARY_NAV_ITEMS.map((item) => {
                    const Icon = item.icon;
                    const active = activeTab === item.id;
                    const badge =
                      item.id === 'cluster'
                        ? clusterPendingCount
                        : item.id === 'collab'
                          ? sandboxPendingCount
                          : 0;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setActiveTab(item.id);
                          setMoreDrawerOpen(false);
                        }}
                        className={`w-full flex items-center justify-between gap-2 px-3.5 py-3 rounded-xl border text-sm font-medium transition-colors ${
                          active
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-slate-50 text-slate-800 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        <span className="flex items-center gap-3 min-w-0">
                          <Icon className="w-4 h-4 shrink-0" />
                          <span className="truncate">{t(item.labelKey)}</span>
                        </span>
                        <span className="flex items-center gap-1.5 shrink-0">
                          {item.id === 'cluster' && (
                            <span
                              className={`text-[11px] ${
                                active ? 'text-white/75' : 'text-slate-500'
                              }`}
                            >
                              {t('header.onlineCount', { count: realOnlineCount })}
                            </span>
                          )}
                          {badge > 0 && (
                            <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded-full bg-amber-100 text-amber-900 tabular-nums">
                              {badge}
                            </span>
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Quick Utilities */}
                <div className="space-y-2">
                  <p className="px-1 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                    {t('nav.mobileUtils')}
                  </p>
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setMoreDrawerOpen(false);
                        openCapabilityHub();
                      }}
                      className="flex flex-col items-center justify-center gap-1.5 p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium text-slate-700"
                    >
                      <Search className="w-4 h-4 text-slate-600" />
                      <span className="truncate max-w-full">{t('header.quickCmd')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMoreDrawerOpen(false);
                        setSettingsOpen(true);
                      }}
                      className="flex flex-col items-center justify-center gap-1.5 p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium text-slate-700"
                    >
                      <Settings className="w-4 h-4 text-slate-600" />
                      <span className="truncate max-w-full">{t('nav.settings')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMoreDrawerOpen(false);
                        setTourOpen(true);
                      }}
                      className="flex flex-col items-center justify-center gap-1.5 p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs font-medium text-amber-900"
                    >
                      <Sparkles className="w-4 h-4 text-amber-700" />
                      <span className="truncate max-w-full">{t('common.tour')}</span>
                    </button>
                  </div>
                </div>

                {/* 9-Language Selector */}
                <div className="space-y-2">
                  <p className="px-1 text-[11px] font-semibold text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                    <Globe className="w-3.5 h-3.5" />
                    {t('settings.langLabel')}
                  </p>
                  <div className="grid grid-cols-3 gap-1.5">
                    {LOCALE_LIST.map((code) => {
                      const active = code === locale;
                      return (
                        <button
                          key={code}
                          type="button"
                          onClick={() => setLocale(code)}
                          className={`px-2 py-2 rounded-lg text-xs font-medium border truncate transition-colors ${
                            active
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-white text-slate-700 border-slate-200'
                          }`}
                        >
                          {LOCALE_META[code].autonym}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Install App & Cloud Sync */}
                <div className="space-y-2 pt-1">
                  <PWAInstallButton />
                  {store.user ? (
                    <button
                      type="button"
                      onClick={() => {
                        setMoreDrawerOpen(false);
                        void store.signOutUser();
                      }}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      {t('common.sync')}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setMoreDrawerOpen(false);
                        void store.signInWithGoogle();
                      }}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-medium text-white bg-[#2563EB] rounded-lg"
                    >
                      <Cloud className="w-3.5 h-3.5" />
                      {t('common.sync')}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      <OfflineIndicator />
      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onOpenTour={() => setTourOpen(true)}
      />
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
