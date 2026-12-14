import { useCallback, useEffect, useState } from 'react';
import {
  Clapperboard,
  ExternalLink,
  Film,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Settings,
  Shield,
} from 'lucide-react';
import { Link, Navigate } from 'react-router-dom';
import { AdminAdsPanel } from '../components/admin/AdminAdsPanel';
import { AdminDramasPanel } from '../components/admin/AdminDramasPanel';
import { AdminEpisodesPanel } from '../components/admin/AdminEpisodesPanel';
import { AdminOverviewPanel } from '../components/admin/AdminOverviewPanel';
import { AdminSecurityPanel } from '../components/admin/AdminSecurityPanel';
import { AdminSettingsPanel } from '../components/admin/AdminSettingsPanel';
import { useApp } from '../contexts/AppContext';
import {
  fetchAdminDashboardCounts,
  fetchAllCampaignsAdmin,
  fetchAllDramasAdmin,
  fetchAllEpisodesAdmin,
} from '../lib/firestoreService';
import type { AdCampaign, Drama, Episode } from '../types/drama';

type AdminTab = 'dashboard' | 'dramas' | 'episodes' | 'ads' | 'settings' | 'security';

export function AdminDashboardPage() {
  const {
    adminSessionReady,
    adminUser,
    isAdmin,
    adminRole,
    adminVerifying,
    settings,
    refreshSettings,
    logoutAdmin,
  } = useApp();

  const [activeTab, setActiveTab] = useState<AdminTab>('dashboard');
  const [selectedDramaId, setSelectedDramaId] = useState<string | null>(null);
  const [counts, setCounts] = useState({
    totalDramas: 0,
    publishedDramas: 0,
    draftDramas: 0,
    totalEpisodes: 0,
  });
  const [dramas, setDramas] = useState<Drama[]>([]);
  const [episodes, setEpisodes] = useState<Episode[]>([]);
  const [campaigns, setCampaigns] = useState<AdCampaign[]>([]);
  const [loading, setLoading] = useState(true);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [c, d, e, camps] = await Promise.all([
        fetchAdminDashboardCounts(),
        fetchAllDramasAdmin(),
        fetchAllEpisodesAdmin(),
        fetchAllCampaignsAdmin(),
      ]);
      setCounts(c);
      setDramas(d);
      setEpisodes(e);
      setCampaigns(camps);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (adminSessionReady && adminUser && isAdmin) {
      void loadAll();
    }
  }, [adminSessionReady, adminUser, isAdmin, loadAll]);

  if (!adminSessionReady || adminVerifying) {
    return (
      <div className="min-h-screen bg-[#09090B] flex items-center justify-center text-sm text-zinc-400">
        Verifying administrator session...
      </div>
    );
  }

  if (!adminUser || !isAdmin) {
    return <Navigate to="/admin" replace />;
  }

  const navItems: { id: AdminTab; label: string; icon: typeof LayoutDashboard }[] = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'dramas', label: 'Dramas', icon: Film },
    { id: 'episodes', label: 'Episodes', icon: Clapperboard },
    { id: 'ads', label: 'Ad Campaigns', icon: Megaphone },
    { id: 'settings', label: 'Website Settings', icon: Settings },
    { id: 'security', label: 'Security', icon: KeyRound },
  ];

  const handleSelectTab = (tab: AdminTab) => {
    setActiveTab(tab);
    if (tab !== 'dramas') {
      setSelectedDramaId(null);
    }
  };

  const selectedDrama =
    activeTab === 'dramas' && selectedDramaId
      ? dramas.find((d) => d.id === selectedDramaId) || null
      : null;

  const activeLabel = navItems.find((n) => n.id === activeTab)?.label || 'Dashboard';

  return (
    <div className="min-h-screen bg-[#09090B] text-zinc-100 flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col border-r border-white/10 bg-[#0D0D10] shrink-0">
        <div className="h-16 px-6 flex items-center gap-2.5 border-b border-white/10">
          <Shield className="w-5 h-5 text-rose-500" />
          <span className="font-bold text-white tracking-tight">Admin Studio</span>
        </div>

        <nav className="flex-1 p-4 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectTab(item.id)}
                className={`w-full min-h-[42px] px-3.5 py-2.5 rounded-xl text-sm font-medium flex items-center gap-3 transition-colors ${
                  active
                    ? 'bg-rose-600 text-white'
                    : 'text-zinc-400 hover:text-white hover:bg-white/5'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-white/10 space-y-3">
          <div className="text-xs">
            <p className="text-white font-medium truncate">{adminUser.username}</p>
            <p className="text-zinc-500 capitalize">{(adminRole || 'super_admin').replace('_', ' ')}</p>
          </div>
          <div className="flex items-center gap-2">
            <Link
              to="/"
              className="flex-1 min-h-[36px] px-3 rounded-lg bg-zinc-900 border border-white/10 text-xs text-zinc-200 inline-flex items-center justify-center gap-1.5 hover:bg-zinc-800"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>View Site</span>
            </Link>
            <button
              type="button"
              onClick={() => void logoutAdmin()}
              aria-label="Sign out"
              className="min-h-[36px] px-3 rounded-lg bg-zinc-900 border border-white/10 text-xs text-zinc-300 hover:text-white"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="h-16 px-4 sm:px-8 border-b border-white/10 bg-[#09090B]/95 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-sm min-w-0">
            <span className="text-zinc-500 shrink-0">Admin Studio</span>
            <span className="text-zinc-600 shrink-0">/</span>
            <span className="font-semibold text-white shrink-0">{activeLabel}</span>
            {selectedDrama && (
              <>
                <span className="text-zinc-600 shrink-0">/</span>
                <span className="text-rose-400 font-medium truncate">
                  {selectedDrama.title}
                </span>
              </>
            )}
          </div>

          <div className="flex items-center gap-3 lg:hidden">
            <Link
              to="/"
              className="min-h-[36px] px-3 rounded-lg bg-zinc-900 border border-white/10 text-xs text-zinc-200 inline-flex items-center gap-1.5"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Site</span>
            </Link>
            <button
              type="button"
              onClick={() => void logoutAdmin()}
              className="min-h-[36px] px-3 rounded-lg bg-zinc-900 border border-white/10 text-xs text-zinc-200"
            >
              Sign Out
            </button>
          </div>
        </header>

        {/* Mobile Tab Switcher */}
        <div className="lg:hidden flex items-center gap-1.5 px-4 py-2.5 border-b border-white/10 overflow-x-auto">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelectTab(item.id)}
              className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 ${
                activeTab === item.id
                  ? 'bg-rose-600 text-white'
                  : 'bg-[#141418] text-zinc-400 border border-white/10'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <main className="flex-1 p-4 sm:p-8 max-w-6xl w-full mx-auto">
          {loading && activeTab !== 'security' ? (
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="h-24 rounded-xl bg-zinc-900 animate-pulse" />
              ))}
            </div>
          ) : (
            <>
              {activeTab === 'dashboard' && (
                <AdminOverviewPanel
                  counts={counts}
                  adminUid={adminUser.username}
                  onReload={loadAll}
                  onNavigateTab={(tab) => handleSelectTab(tab)}
                />
              )}
              {activeTab === 'dramas' && (
                <AdminDramasPanel
                  dramas={dramas}
                  episodes={episodes}
                  campaigns={campaigns}
                  categories={settings.categories}
                  adminUid={adminUser.username}
                  selectedDramaId={selectedDramaId}
                  onSelectDramaId={setSelectedDramaId}
                  onReload={loadAll}
                />
              )}
              {activeTab === 'episodes' && (
                <AdminEpisodesPanel
                  dramas={dramas}
                  episodes={episodes}
                  campaigns={campaigns}
                  onOpenDramaManager={(id) => {
                    setSelectedDramaId(id);
                    setActiveTab('dramas');
                  }}
                  onReload={loadAll}
                />
              )}
              {activeTab === 'ads' && (
                <AdminAdsPanel campaigns={campaigns} onReload={loadAll} />
              )}
              {activeTab === 'settings' && (
                <AdminSettingsPanel
                  initialSettings={settings}
                  dramas={dramas}
                  onSaved={async () => {
                    await refreshSettings();
                    await loadAll();
                  }}
                />
              )}
              {activeTab === 'security' && <AdminSecurityPanel />}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
