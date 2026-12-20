import { useRef, useState, type ChangeEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clapperboard,
  Database,
  Download,
  Eye,
  FileCode2,
  FileText,
  Film,
  History,
  Plus,
  Upload,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { formatReadableFirestoreError } from '../../lib/firebase';
import {
  analyzeCatalogIntegrity,
  buildCatalogBackupPayload,
  fetchLegacyPublishedCatalogSnapshot,
  importCatalogPayloadAdmin,
  type CatalogBackupPayload,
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
  onReload,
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
  onReload: () => Promise<void>;
}) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [migrating, setMigrating] = useState(false);
  const [migrationStatus, setMigrationStatus] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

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

  const handleRestoreFromPreviousDb = async () => {
    setMigrating(true);
    setMigrationStatus(null);
    try {
      const snapshot = await fetchLegacyPublishedCatalogSnapshot();
      const summary = await importCatalogPayloadAdmin(snapshot);
      await onReload();
      setMigrationStatus({
        type: 'success',
        message: `Restored ${summary.dramasImported} drama(s), ${summary.episodesImported} episode(s), ${summary.campaignsImported} campaign(s)${summary.settingsImported ? ', and website settings' : ''} from the previous database.`,
      });
    } catch (err) {
      setMigrationStatus({
        type: 'error',
        message: formatReadableFirestoreError(
          err,
          'Could not restore data from the previous database.',
        ),
      });
    } finally {
      setMigrating(false);
    }
  };

  const handleImportJsonFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setMigrating(true);
    setMigrationStatus(null);
    try {
      const text = await file.text();
      const payload = JSON.parse(text) as CatalogBackupPayload;
      const summary = await importCatalogPayloadAdmin(payload);
      await onReload();
      setMigrationStatus({
        type: 'success',
        message: `Imported ${summary.dramasImported} drama(s), ${summary.episodesImported} episode(s), ${summary.campaignsImported} campaign(s)${summary.settingsImported ? ', and website settings' : ''} from JSON backup.`,
      });
    } catch (err) {
      setMigrationStatus({
        type: 'error',
        message: formatReadableFirestoreError(
          err,
          'Could not import JSON backup file. Please verify it is a valid NatokFlix export.',
        ),
      });
    } finally {
      setMigrating(false);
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
      <input
        ref={fileInputRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={(e) => void handleImportJsonFile(e)}
      />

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

      {migrationStatus && (
        <div
          className={`rounded-xl border p-4 text-xs sm:text-sm flex items-start gap-2.5 ${
            migrationStatus.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-200'
              : 'bg-rose-500/10 border-rose-500/25 text-rose-200'
          }`}
        >
          {migrationStatus.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          )}
          <span>{migrationStatus.message}</span>
        </div>
      )}

      {firebaseAdminAuthorized && counts.totalDramas === 0 && (
        <div className="rounded-2xl bg-[#141418] border border-white/10 p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <h3 className="text-base font-semibold text-white">No dramas published in Firestore yet</h3>
            <p className="text-sm text-zinc-400">
              Restore your existing dramas, episodes, and website settings from the previous
              database in one click, or add a new drama manually.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              disabled={migrating}
              onClick={() => void handleRestoreFromPreviousDb()}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-sm font-medium inline-flex items-center gap-2 transition-colors"
            >
              <History className="w-4 h-4" />
              <span>{migrating ? 'Restoring...' : 'Restore Previous Data'}</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('dramas')}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-medium inline-flex items-center gap-2 transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>Add First Drama</span>
            </button>
          </div>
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
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={!firebaseAdminAuthorized || migrating}
              onClick={() => void handleRestoreFromPreviousDb()}
              className="min-h-[38px] px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 border border-white/10 text-xs font-medium text-zinc-200 inline-flex items-center gap-2 transition-colors"
            >
              <History className="w-3.5 h-3.5" />
              <span>{migrating ? 'Restoring...' : 'Sync Previous DB'}</span>
            </button>
            <button
              type="button"
              disabled={!firebaseAdminAuthorized || migrating}
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[38px] px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 border border-white/10 text-xs font-medium text-zinc-200 inline-flex items-center gap-2 transition-colors"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Import JSON</span>
            </button>
            <button
              type="button"
              disabled={!firebaseAdminAuthorized}
              onClick={handleExportBackup}
              className="min-h-[38px] px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 border border-white/10 text-xs font-medium text-zinc-200 inline-flex items-center gap-2 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export JSON Backup</span>
            </button>
          </div>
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
          <Link
            to="/blogger-export"
            className="min-h-[48px] px-4 py-3 rounded-xl bg-rose-600/15 hover:bg-rose-600/25 border border-rose-500/30 text-left text-sm font-medium text-rose-200 inline-flex items-center gap-2 transition-colors sm:col-span-2 lg:col-span-4"
          >
            <FileCode2 className="w-4 h-4 text-rose-400" />
            <span>Download Blogger Theme Kit (XML Theme + Posts + Generator)</span>
          </Link>
        </div>
      </div>
    </div>
  );
}

