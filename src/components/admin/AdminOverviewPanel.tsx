import { useState } from 'react';
import { Clapperboard, Database, Eye, FileText, Film, Sparkles } from 'lucide-react';
import { seedStarterCatalogAdmin } from '../../lib/firestoreService';

export function AdminOverviewPanel({
  counts,
  adminUid,
  onReload,
  onNavigateTab,
}: {
  counts: {
    totalDramas: number;
    publishedDramas: number;
    draftDramas: number;
    totalEpisodes: number;
  };
  adminUid: string;
  onReload: () => Promise<void>;
  onNavigateTab: (tab: 'dramas' | 'episodes' | 'ads' | 'settings') => void;
}) {
  const [seeding, setSeeding] = useState(false);
  const [seedError, setSeedError] = useState<string | null>(null);

  const handleSeed = async () => {
    setSeeding(true);
    setSeedError(null);
    try {
      await seedStarterCatalogAdmin(adminUid);
      await onReload();
    } catch (err) {
      setSeedError(err instanceof Error ? err.message : 'Failed to import starter catalog.');
    } finally {
      setSeeding(false);
    }
  };

  const kpis = [
    { label: 'Total Dramas', value: counts.totalDramas, icon: Film },
    { label: 'Total Episodes', value: counts.totalEpisodes, icon: Clapperboard },
    { label: 'Published Dramas', value: counts.publishedDramas, icon: Eye },
    { label: 'Draft Dramas', value: counts.draftDramas, icon: FileText },
  ];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {kpis.map((item) => {
          const Icon = item.icon;
          return (
            <div
              key={item.label}
              className="rounded-xl bg-[#141418] border border-white/10 p-5 flex items-center justify-between gap-4"
            >
              <div>
                <p className="text-xs text-zinc-400">{item.label}</p>
                <p className="text-2xl sm:text-3xl font-bold text-white font-mono-tabular mt-1">
                  {item.value}
                </p>
              </div>
              <div className="w-10 h-10 rounded-lg bg-zinc-900 border border-white/10 flex items-center justify-center text-zinc-300">
                <Icon className="w-5 h-5" />
              </div>
            </div>
          );
        })}
      </div>

      {counts.totalDramas === 0 && (
        <div className="rounded-2xl bg-[#141418] border border-white/10 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h3 className="text-base font-semibold text-white flex items-center gap-2">
              <Database className="w-4 h-4 text-rose-400" />
              <span>Your drama catalog is empty</span>
            </h3>
            <p className="text-sm text-zinc-400">
              Start by adding your first short drama manually or import 4 starter dramas with
              sample episodes and an ad campaign.
            </p>
            {seedError && <p className="text-xs text-rose-400">{seedError}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              disabled={seeding}
              onClick={() => void handleSeed()}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-sm font-medium inline-flex items-center gap-2 transition-colors"
            >
              <Sparkles className="w-4 h-4" />
              <span>{seeding ? 'Importing...' : 'Import Starter Catalog'}</span>
            </button>
          </div>
        </div>
      )}

      <div className="rounded-2xl bg-[#141418] border border-white/10 p-6 space-y-4">
        <h3 className="text-base font-semibold text-white">Quick Management</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <button
            type="button"
            onClick={() => onNavigateTab('dramas')}
            className="min-h-[48px] px-4 py-3 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-left text-sm font-medium text-zinc-100 transition-colors"
          >
            Manage Dramas
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('episodes')}
            className="min-h-[48px] px-4 py-3 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-left text-sm font-medium text-zinc-100 transition-colors"
          >
            Manage Episodes
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('ads')}
            className="min-h-[48px] px-4 py-3 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-left text-sm font-medium text-zinc-100 transition-colors"
          >
            Configure Ad Campaigns
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('settings')}
            className="min-h-[48px] px-4 py-3 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-left text-sm font-medium text-zinc-100 transition-colors"
          >
            Website Settings
          </button>
        </div>
      </div>
    </div>
  );
}
