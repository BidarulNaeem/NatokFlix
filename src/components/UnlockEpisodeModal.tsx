import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, ExternalLink, Lock, ShieldCheck, X } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { auth } from '../lib/firebase';
import { t } from '../lib/i18n';
import { isSafeExternalHttpUrl } from '../lib/validation';
import type { AdCampaign, Episode } from '../types/drama';

interface AdSessionState {
  sessionId: string;
  nonce: string;
  expiresAt: number;
  callbackEndpoint: string;
  webhookSecretConfigured: boolean;
  verificationMode: 's2s_webhook_required' | 'provider_unconfigured';
}

export function UnlockEpisodeModal({
  episode,
  campaign,
  onClose,
  onUnlocked,
}: {
  episode: Episode;
  campaign: AdCampaign | null;
  onClose: () => void;
  onUnlocked: () => void;
}) {
  const { language, viewerSessionKey, markEpisodeUnlocked } = useApp();
  const [session, setSession] = useState<AdSessionState | null>(null);
  const [creatingSession, setCreatingSession] = useState(false);
  const [adLaunched, setAdLaunched] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [unlockSucceeded, setUnlockSucceeded] = useState(false);

  const epTitle = language === 'bn' && episode.titleBn ? episode.titleBn : episode.title;
  const safeDestinationUrl =
    campaign && isSafeExternalHttpUrl(campaign.destinationUrl) ? campaign.destinationUrl : null;

  useEffect(() => {
    if (!campaign || !safeDestinationUrl) return;
    let cancelled = false;

    async function initSession() {
      if (!campaign || !safeDestinationUrl) return;
      setCreatingSession(true);
      setErrorMsg(null);
      try {
        const token = auth.currentUser ? await auth.currentUser.getIdToken() : null;
        const response = await fetch('/api/ads/session', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({
            dramaId: episode.dramaId,
            episodeId: episode.id,
            campaignId: campaign.id,
            provider: campaign.provider,
            campaignIdentifier: campaign.campaignIdentifier,
            destinationUrl: safeDestinationUrl,
            viewerSessionKey,
          }),
        });
        const data = (await response.json()) as AdSessionState & { error?: string };
        if (!response.ok) {
          throw new Error(data.error || 'Could not initialize rewarded ad session.');
        }
        if (!cancelled) {
          setSession(data);
        }
      } catch (err) {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : 'Failed to start ad session.');
        }
      } finally {
        if (!cancelled) {
          setCreatingSession(false);
        }
      }
    }

    void initSession();
    return () => {
      cancelled = true;
    };
  }, [campaign, episode.dramaId, episode.id, safeDestinationUrl, viewerSessionKey]);

  useEffect(() => {
    if (!adLaunched || !session || unlockSucceeded) return;

    const timer = window.setInterval(async () => {
      try {
        const token = auth.currentUser ? await auth.currentUser.getIdToken() : null;
        const response = await fetch(
          `/api/ads/session/${encodeURIComponent(
            session.sessionId,
          )}/status?viewerSessionKey=${encodeURIComponent(viewerSessionKey)}`,
          {
            headers: token ? { Authorization: `Bearer ${token}` } : {},
          },
        );
        if (!response.ok) return;
        const data = (await response.json()) as {
          status: 'pending' | 'verified' | 'expired';
          unlockToken?: string;
        };

        if (data.status === 'verified' && data.unlockToken) {
          window.clearInterval(timer);
          const redeemRes = await fetch('/api/episodes/redeem-unlock', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
            body: JSON.stringify({
              unlockToken: data.unlockToken,
              dramaId: episode.dramaId,
              episodeId: episode.id,
              viewerSessionKey,
            }),
          });
          const redeemData = (await redeemRes.json()) as {
            unlocked?: boolean;
            tokenJti?: string;
            verifiedProvider?: string;
            error?: string;
          };
          if (!redeemRes.ok || !redeemData.unlocked || !redeemData.tokenJti) {
            setErrorMsg(redeemData.error || 'Failed to redeem unlock token.');
            return;
          }

          await markEpisodeUnlocked({
            dramaId: episode.dramaId,
            episodeId: episode.id,
            campaignId: campaign?.id,
            tokenJti: redeemData.tokenJti,
            verifiedProvider: redeemData.verifiedProvider || campaign?.provider || 'verified-ad',
          });
          setUnlockSucceeded(true);
          setStatusMessage('Ad completion verified by server. Episode unlocked.');
          onUnlocked();
        } else if (data.status === 'expired') {
          window.clearInterval(timer);
          setErrorMsg('Ad verification session expired. Close and reopen to try again.');
        }
      } catch {
        // Keep polling while pending
      }
    }, 3000);

    return () => window.clearInterval(timer);
  }, [
    adLaunched,
    campaign?.id,
    campaign?.provider,
    episode.dramaId,
    episode.id,
    markEpisodeUnlocked,
    onUnlocked,
    session,
    unlockSucceeded,
    viewerSessionKey,
  ]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="unlock-modal-title"
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="w-full sm:max-w-lg bg-[#141418] border border-white/10 rounded-t-3xl sm:rounded-2xl p-6 space-y-5 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0">
              <Lock className="w-5 h-5 text-amber-400" />
            </div>
            <div>
              <h2 id="unlock-modal-title" className="text-lg font-semibold text-white">
                {t(language, 'episodeLockedTitle')}
              </h2>
              <p className="text-xs text-zinc-400 tabular-nums">
                {t(language, 'episodeLabel')} {episode.episodeNumber} · {epTitle}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="min-h-[40px] min-w-[40px] rounded-lg flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/5 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <p className="text-sm text-zinc-300 leading-relaxed">{t(language, 'episodeLockedDesc')}</p>

        {campaign && safeDestinationUrl ? (
          <div className="rounded-xl bg-[#09090B] border border-white/10 p-4 space-y-2.5 text-xs">
            <div className="flex items-center justify-between text-zinc-300">
              <span>Campaign</span>
              <span className="font-medium text-white">{campaign.name}</span>
            </div>
            <div className="flex items-center justify-between text-zinc-400">
              <span>Provider</span>
              <span className="font-mono-tabular text-zinc-200">{campaign.provider}</span>
            </div>
            <div className="flex items-center justify-between text-zinc-400">
              <span>Campaign ID</span>
              <span className="font-mono-tabular text-zinc-200">{campaign.campaignIdentifier}</span>
            </div>
            <div className="flex items-center justify-between text-zinc-400">
              <span>Reward Requirement</span>
              <span className="font-mono-tabular text-zinc-200">
                {campaign.rewardDurationSeconds}s · S2S Verified
              </span>
            </div>
          </div>
        ) : (
          <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 p-4 flex items-start gap-3 text-xs text-amber-200">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
            <span>
              No active rewarded advertisement campaign is linked to this episode yet. An
              administrator must assign an active campaign in the Admin Studio.
            </span>
          </div>
        )}

        {errorMsg && (
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 p-3.5 text-xs text-rose-200 flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
            <span>{errorMsg}</span>
          </div>
        )}

        {unlockSucceeded ? (
          <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 p-4 flex items-center gap-3 text-sm text-emerald-200">
            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
            <span>{statusMessage}</span>
          </div>
        ) : (
          <>
            {adLaunched && session && (
              <div className="rounded-xl bg-zinc-900 border border-white/10 p-4 space-y-2">
                <div className="flex items-center gap-2 text-xs font-medium text-white">
                  <ShieldCheck className="w-4 h-4 text-rose-400" />
                  <span>{t(language, 'awaitingVerification')}</span>
                </div>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  {t(language, 'noAutoFakeUnlock')}
                </p>
                <p className="text-[11px] font-mono-tabular text-zinc-500 break-all">
                  Session: {session.sessionId} · Mode:{' '}
                  {session.webhookSecretConfigured ? 'S2S HMAC Ready' : 'Callback Secret Pending'}
                </p>
              </div>
            )}

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
              {campaign && safeDestinationUrl && (
                <a
                  href={safeDestinationUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setAdLaunched(true)}
                  className={`flex-1 min-h-[44px] px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors ${
                    creatingSession || !session ? 'pointer-events-none opacity-60' : ''
                  }`}
                >
                  <span>{t(language, 'watchAdToUnlock')}</span>
                  <ExternalLink className="w-4 h-4" />
                </a>
              )}
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-5 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-zinc-200 text-sm font-medium transition-colors"
              >
                Cancel
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
