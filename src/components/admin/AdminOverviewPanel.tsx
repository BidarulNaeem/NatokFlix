import {
  AlertTriangle,
  CheckCircle2,
  Clapperboard,
  Database,
  Download,
  Eye,
  FileText,
  Film,
  Plus,
} from 'lucide-react';
import {
  analyzeCatalogIntegrity,
  buildCatalogBackupPayload,
} from '../../lib/firestoreService';
import type { AdCampaign, Drama, Episode, WebsiteSettings } from '../../types/drama';

export function AdminOverviewPanel({
  counts,
  dramas,
  episodes,
  campaigns,
  settings,
  firebaseAdminAuthorized,
  onNavigateTab,
}: {
  counts: {
    totalDramas: number;
    publishedDramas: number;
    draftDramas: number;
    totalEpisodes: number;
  };
  dramas: Drama[];
  episodes: Episode[];
  campaigns: AdCampaign[];
  settings: WebsiteSettings;
  firebaseAdminAuthorized: boolean;
  onNavigateTab: (tab: 'dramas' | 'episodes' | 'ads' | 'settings') => void;
}) {
  const integrity = analyzeCatalogIntegrity(dramas, episodes);
  const hasIntegrityIssues =
    integrity.orphanEpisodes.length > 0 || integrity.duplicateEpisodeNumbers.length > 0;

  const handleExportBackup = () => {
    const payload = buildCatalogBackupPayload(dramas, episodes, campaigns, settings);
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `natokflix-firestore-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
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

      {firebaseAdminAuthorized && counts.totalDramas === 0 && (
        <div className="rounded-2xl bg-[#141418] border border-white/10 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h3 className="text-base font-semibold text-white">No dramas published in Firestore yet</h3>
            <p className="text-sm text-zinc-400">
              Add your first drama and episodes directly. Every record is stored permanently in
              Firebase Firestore.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab('dramas')}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-medium inline-flex items-center gap-2 shrink-0 transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>Add First Drama</span>
          </button>
        </div>
      )}

      {/* Permanent Firestore Storage & Integrity Card */}
      <div className="rounded-2xl bg-[#141418] border border-white/10 p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <h3 className="text-base font-semibold text-white flex items-center gap-2">
              <Database className="w-4 h-4 text-rose-400" />
              <span>Firestore Persistence &amp; Catalog Health</span>
            </h3>
            <p className="text-xs text-zinc-400">
              All dramas, episodes, ad campaigns, and settings read and write directly to Firebase
              Firestore with server write verification.
            </p>
          </div>
          <button
            type="button"
            disabled={!firebaseAdminAuthorized}
            onClick={handleExportBackup}
            className="min-h-[38px] px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 border border-white/10 text-xs font-medium text-zinc-200 inline-flex items-center gap-2 shrink-0 transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export JSON Backup</span>
          </button>
        </div>

        {firebaseAdminAuthorized && (
          <div
            className={`rounded-xl border p-3.5 text-xs flex items-start gap-2.5 ${
              hasIntegrityIssues
                ? 'bg-amber-500/10 border-amber-500/25 text-amber-200'
                : 'bg-emerald-500/10 border-emerald-500/25 text-emerald-200'
            }`}
          >
            {hasIntegrityIssues ? (
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            )}
            <div className="space-y-1">
              {!hasIntegrityIssues ? (
                <p>
                  Catalog integrity verified: {counts.totalDramas} dramas and {counts.totalEpisodes}{' '}
                  episodes have valid links and clean episode numbering.
                </p>
              ) : (
                <>
                  <p className="font-medium">Non-destructive integrity notice:</p>
                  {integrity.orphanEpisodes.length > 0 && (
                    <p>
                      • {integrity.orphanEpisodes.length} episode(s) reference a missing parent drama.
                    </p>
                  )}
                  {integrity.duplicateEpisodeNumbers.map((dup) => (
                    <p key={`${dup.dramaId}-${dup.episodeNumber}`}>
                      • &ldquo;{dup.dramaTitle}&rdquo; has {dup.count} episodes using Episode{' '}
                      {dup.episodeNumber}. Open that drama to reorder them.
                    </p>
                  ))}
                </>
              )}
            </div>
          </div>
        )}
      </div>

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
