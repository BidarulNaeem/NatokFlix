import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Edit2,
  PauseCircle,
  Plus,
  Power,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { formatReadableFirestoreError } from '../../lib/firebase';
import {
  deleteCampaignAdmin,
  generateStableDocId,
  saveCampaignAdmin,
  setCampaignActiveAdmin,
  setMonetagEnabledAdmin,
} from '../../lib/firestoreService';
import { isSafeExternalHttpUrl, SCHEMA_LIMITS } from '../../lib/validation';
import type { AdCampaign, AdIntegrationDiagnostics } from '../../types/drama';

interface CampaignFormState {
  id?: string;
  draftId: string;
  name: string;
  provider: string;
  campaignIdentifier: string;
  destinationUrl: string;
  rewardDurationSeconds: number;
  isActive: boolean;
}

export function AdminAdsPanel({
  campaigns,
  onReload,
}: {
  campaigns: AdCampaign[];
  onReload: () => Promise<void>;
}) {
  const {
    settings,
    refreshSettings,
    firebaseAdminAuthorized,
    firebaseConnecting,
    connectFirebaseAdmin,
  } = useApp();
  const monetagEnabled = settings.monetagEnabled === true;
  const [togglingMonetag, setTogglingMonetag] = useState(false);

  const [editing, setEditing] = useState<CampaignFormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [panelErrorMsg, setPanelErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [diagnostics, setDiagnostics] = useState<AdIntegrationDiagnostics | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function loadDiagnostics() {
      const res = await fetch('/api/admin/ad-integration', {
        credentials: 'include',
      });
      if (res.ok && !cancelled) {
        setDiagnostics((await res.json()) as AdIntegrationDiagnostics);
      }
    }
    void loadDiagnostics();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing || saving) return;
    setErrorMsg(null);
    setPanelErrorMsg(null);
    setToastMsg(null);

    if (!isSafeExternalHttpUrl(editing.destinationUrl)) {
      setErrorMsg('Destination URL must be a valid https:// or http:// URL.');
      return;
    }

    const savedName = editing.name.trim();
    const isUpdate = Boolean(editing.id);

    setSaving(true);
    try {
      await saveCampaignAdmin({
        id: editing.draftId,
        name: editing.name,
        provider: editing.provider,
        campaignIdentifier: editing.campaignIdentifier,
        destinationUrl: editing.destinationUrl,
        rewardDurationSeconds: editing.rewardDurationSeconds,
        isActive: editing.isActive,
      });
      await onReload();
      setEditing(null);
      setToastMsg(
        isUpdate
          ? `Campaign "${savedName}" updated and verified in Firestore.`
          : `Campaign "${savedName}" saved permanently to Firestore.`,
      );
    } catch (err) {
      setErrorMsg(formatReadableFirestoreError(err, 'Failed to save ad campaign.'));
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (c: AdCampaign) => {
    if (togglingId) return;
    setTogglingId(c.id);
    setPanelErrorMsg(null);
    setToastMsg(null);
    const nextActive = !c.isActive;
    try {
      await setCampaignActiveAdmin(c.id, nextActive);
      await onReload();
      setToastMsg(
        nextActive
          ? `Campaign "${c.name}" activated in Firestore.`
          : `Campaign "${c.name}" paused in Firestore.`,
      );
    } catch (err) {
      setPanelErrorMsg(formatReadableFirestoreError(err, 'Failed to update campaign status.'));
    } finally {
      setTogglingId(null);
    }
  };

  const handleDelete = async (c: AdCampaign) => {
    setPanelErrorMsg(null);
    setToastMsg(null);
    try {
      await deleteCampaignAdmin(c.id);
      await onReload();
      setToastMsg(`Campaign "${c.name}" deleted from Firestore.`);
    } catch (err) {
      setPanelErrorMsg(formatReadableFirestoreError(err, 'Failed to delete campaign.'));
    }
  };

  const handleToggleMonetag = async () => {
    if (togglingMonetag) return;
    setTogglingMonetag(true);
    setPanelErrorMsg(null);
    setToastMsg(null);
    const nextEnabled = !monetagEnabled;
    try {
      if (!firebaseAdminAuthorized) {
        const connected = await connectFirebaseAdmin();
        if (!connected) {
          return;
        }
      }
      await setMonetagEnabledAdmin(nextEnabled);
      await refreshSettings();
      setToastMsg(
        nextEnabled
          ? 'Monetag ads turned ON globally across the site.'
          : 'Monetag ads turned OFF globally across the site.',
      );
    } catch (err) {
      setPanelErrorMsg(
        formatReadableFirestoreError(err, 'Failed to update Monetag ads status.'),
      );
    } finally {
      setTogglingMonetag(false);
    }
  };

  return (
    <div className="space-y-6">
      {toastMsg && (
        <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-3.5 text-xs text-emerald-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{toastMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setToastMsg(null)}
            aria-label="Dismiss notification"
            className="text-emerald-300 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {panelErrorMsg && (
        <div
          role="alert"
          className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3.5 text-xs text-rose-200 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{panelErrorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setPanelErrorMsg(null)}
            aria-label="Dismiss error"
            className="text-rose-300 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Monetag Ads Master On/Off Switch */}
      <div className="rounded-2xl bg-[#141418] border border-white/10 p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h3 className="text-base font-semibold text-white flex items-center gap-2">
                <Power
                  className={`w-4 h-4 ${monetagEnabled ? 'text-emerald-400' : 'text-zinc-500'}`}
                />
                <span>Monetag Ads Master Switch</span>
              </h3>
              <span
                className={`text-xs font-medium px-2.5 py-0.5 rounded-lg border ${
                  monetagEnabled
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                    : 'border-zinc-700 bg-zinc-900 text-zinc-400'
                }`}
              >
                {monetagEnabled ? 'ON — Ads Active' : 'OFF — Ads Disabled'}
              </span>
            </div>
            <p className="text-xs text-zinc-400 leading-relaxed">
              When ON, all Monetag Multitag ads (Zone 324691) run across the site. Turn OFF to keep
              all Monetag ads disabled for every visitor.
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="text-xs font-mono-tabular text-zinc-300">
              {togglingMonetag ? 'Saving...' : monetagEnabled ? 'ON' : 'OFF'}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={monetagEnabled}
              aria-label="Toggle Monetag Ads"
              disabled={togglingMonetag || firebaseConnecting}
              onClick={() => void handleToggleMonetag()}
              className={`relative inline-flex h-7 w-13 shrink-0 cursor-pointer items-center rounded-full border transition-colors focus:outline-none focus:ring-2 focus:ring-rose-500 disabled:opacity-50 ${
                monetagEnabled
                  ? 'bg-emerald-600 border-emerald-500/40'
                  : 'bg-zinc-800 border-white/10'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                  monetagEnabled ? 'translate-x-7' : 'translate-x-1'
                }`}
              />
            </button>
          </div>
        </div>

        {!firebaseAdminAuthorized && (
          <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs text-amber-200">
            <span>
              Connect Cloud Database (Firestore) first to save Monetag ON/OFF changes permanently.
            </span>
            <button
              type="button"
              disabled={firebaseConnecting}
              onClick={() => void connectFirebaseAdmin()}
              className="min-h-[32px] px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-100 font-semibold shrink-0 disabled:opacity-50"
            >
              {firebaseConnecting ? 'Connecting...' : 'Connect Cloud Database'}
            </button>
          </div>
        )}
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-white">Rewarded Ad Campaigns</h3>
          <p className="text-xs text-zinc-400">
            Configure external or S2S rewarded advertisement campaigns linked to locked episodes.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setErrorMsg(null);
            setPanelErrorMsg(null);
            setEditing({
              draftId: generateStableDocId('camp'),
              name: '',
              provider: 's2s-partner',
              campaignIdentifier: '',
              destinationUrl: 'https://',
              rewardDurationSeconds: 15,
              isActive: true,
            });
          }}
          className="min-h-[40px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-medium inline-flex items-center justify-center gap-2 shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>Add Campaign</span>
        </button>
      </div>

      {/* Provider Integration Architecture Card */}
      <div className="rounded-2xl bg-[#141418] border border-white/10 p-5 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h4 className="text-sm font-semibold text-white flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-rose-400" />
            <span>Server-Side S2S Verification Integration</span>
          </h4>
          {diagnostics && (
            <span
              className={`text-xs font-medium px-2.5 py-1 rounded-lg border ${
                diagnostics.webhookSecretConfigured
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
              }`}
            >
              {diagnostics.webhookSecretConfigured
                ? 'AD_WEBHOOK_SECRET Configured'
                : 'AD_WEBHOOK_SECRET Not Set'}
            </span>
          )}
        </div>
        <p className="text-xs text-zinc-400 leading-relaxed">
          Episode unlocking never relies on frontend timers. Compatible rewarded-ad providers must
          POST an HMAC-SHA256 signed completion callback to the backend verification endpoint before
          the server issues a single-use unlock token.
        </p>
        <div className="rounded-xl bg-[#09090B] border border-white/10 p-3.5 text-xs font-mono-tabular text-zinc-300 space-y-1">
          <p>POST {diagnostics?.callbackRouteTemplate || '/api/ads/callback/:provider'}</p>
          <p className="text-zinc-500">
            Canonical HMAC input:{' '}
            {diagnostics?.canonicalFormat ||
              '{provider}|{sessionId}|{nonce}|{transactionId}|{timestamp}'}
          </p>
        </div>
      </div>

      {campaigns.length === 0 ? (
        <div className="rounded-2xl bg-[#141418] border border-white/10 p-10 text-center text-sm text-zinc-400">
          No advertisement campaigns configured yet.
        </div>
      ) : (
        <div className="rounded-2xl bg-[#141418] border border-white/10 overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-white/10 text-xs text-zinc-400">
                <th className="py-3 px-4 font-medium">Campaign</th>
                <th className="py-3 px-4 font-medium">Provider</th>
                <th className="py-3 px-4 font-medium">Identifier</th>
                <th className="py-3 px-4 font-medium text-right">Duration</th>
                <th className="py-3 px-4 font-medium">Status</th>
                <th className="py-3 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10">
              {campaigns.map((c) => {
                const toggling = togglingId === c.id;
                return (
                  <tr key={c.id} className="hover:bg-white/[0.02]">
                    <td className="py-3 px-4">
                      <p className="font-medium text-white">{c.name}</p>
                      <p className="text-xs text-zinc-500 truncate max-w-[220px]">
                        {c.destinationUrl}
                      </p>
                    </td>
                    <td className="py-3 px-4 font-mono-tabular text-xs text-zinc-300">
                      {c.provider}
                    </td>
                    <td className="py-3 px-4 font-mono-tabular text-xs text-zinc-300">
                      {c.campaignIdentifier}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular text-zinc-300">
                      {c.rewardDurationSeconds}s
                    </td>
                    <td className="py-3 px-4">
                      <button
                        type="button"
                        disabled={Boolean(togglingId)}
                        onClick={() => void handleToggleActive(c)}
                        className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-lg border disabled:opacity-50 ${
                          c.isActive
                            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                            : 'border-zinc-700 bg-zinc-900 text-zinc-400'
                        }`}
                      >
                        {toggling ? (
                          <span>Saving...</span>
                        ) : c.isActive ? (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Active</span>
                          </>
                        ) : (
                          <>
                            <PauseCircle className="w-3.5 h-3.5" />
                            <span>Disabled</span>
                          </>
                        )}
                      </button>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setErrorMsg(null);
                            setPanelErrorMsg(null);
                            setEditing({
                              id: c.id,
                              draftId: c.id,
                              name: c.name,
                              provider: c.provider,
                              campaignIdentifier: c.campaignIdentifier,
                              destinationUrl: c.destinationUrl,
                              rewardDurationSeconds: c.rewardDurationSeconds,
                              isActive: c.isActive,
                            });
                          }}
                          className="min-h-[34px] px-3 rounded-lg bg-zinc-900 border border-white/10 text-xs text-zinc-200 inline-flex items-center gap-1.5"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(c)}
                          aria-label={`Delete ${c.name}`}
                          className="min-h-[34px] px-2.5 rounded-lg bg-zinc-900 border border-white/10 text-rose-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {editing && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleSave}
            className="w-full max-w-lg bg-[#141418] border border-white/10 rounded-2xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold text-white">
                {editing.id ? 'Edit Ad Campaign' : 'New Ad Campaign'}
              </h3>
              <button
                type="button"
                disabled={saving}
                onClick={() => setEditing(null)}
                className="p-2 rounded-lg text-zinc-400 hover:text-white disabled:opacity-40"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {errorMsg && (
              <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg p-3">
                {errorMsg}
              </p>
            )}

            <label className="block space-y-1.5 text-xs text-zinc-300">
              <span>Campaign Name *</span>
              <input
                required
                maxLength={SCHEMA_LIMITS.CAMPAIGN_NAME_MAX}
                value={editing.name}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white"
              />
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block space-y-1.5 text-xs text-zinc-300">
                <span>Ad Provider *</span>
                <input
                  required
                  maxLength={SCHEMA_LIMITS.PROVIDER_MAX}
                  placeholder="e.g. ima-rewarded, s2s-partner"
                  value={editing.provider}
                  onChange={(e) => setEditing({ ...editing, provider: e.target.value })}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white"
                />
              </label>

              <label className="block space-y-1.5 text-xs text-zinc-300">
                <span>Campaign Identifier *</span>
                <input
                  required
                  maxLength={SCHEMA_LIMITS.CAMPAIGN_ID_MAX}
                  value={editing.campaignIdentifier}
                  onChange={(e) => setEditing({ ...editing, campaignIdentifier: e.target.value })}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white font-mono-tabular"
                />
              </label>
            </div>

            <label className="block space-y-1.5 text-xs text-zinc-300">
              <span>Destination URL *</span>
              <input
                required
                type="url"
                maxLength={SCHEMA_LIMITS.URL_MAX}
                value={editing.destinationUrl}
                onChange={(e) => setEditing({ ...editing, destinationUrl: e.target.value })}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white"
              />
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
              <label className="block space-y-1.5 text-xs text-zinc-300">
                <span>Reward Duration (Seconds)</span>
                <input
                  type="number"
                  min={5}
                  max={600}
                  value={editing.rewardDurationSeconds}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      rewardDurationSeconds: Number(e.target.value) || 15,
                    })
                  }
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[#09090B] border border-white/10 text-sm text-white font-mono-tabular"
                />
              </label>

              <label className="inline-flex items-center gap-2 text-sm text-zinc-200 pt-5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editing.isActive}
                  onChange={(e) => setEditing({ ...editing, isActive: e.target.checked })}
                  className="rounded border-zinc-700 bg-zinc-900 text-rose-600"
                />
                <span>Campaign Enabled</span>
              </label>
            </div>

            <div className="flex items-center justify-end gap-3 pt-4 border-t border-white/10">
              <button
                type="button"
                disabled={saving}
                onClick={() => setEditing(null)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-zinc-900 border border-white/10 text-sm text-zinc-300 disabled:opacity-40"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[40px] px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-sm font-semibold"
              >
                {saving ? 'Saving to Firestore...' : 'Save Campaign'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
