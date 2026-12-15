import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Lock,
  ShieldCheck,
  X,
} from 'lucide-react';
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

interface DirectVisitState {
  visitToken: string;
  minWaitSeconds: number;
  expiresAt: number;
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
  const [directVisit, setDirectVisit] = useState<DirectVisitState | null>(null);
  const [creatingSession, setCreatingSession] = useState(false);
  const [adLaunched, setAdLaunched] = useState(false);
  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const [verifyingDirect, setVerifyingDirect] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [unlockSucceeded, setUnlockSucceeded] = useState(false);

  const epTitle = language === 'bn' && episode.titleBn ? episode.titleBn : episode.title;

  const safeEpisodeDirectLink =
    episode.adDirectLink && isSafeExternalHttpUrl(episode.adDirectLink)
      ? episode.adDirectLink.trim()
      : null;
  const safeCampaignUrl =
    campaign && isSafeExternalHttpUrl(campaign.destinationUrl)
      ? campaign.destinationUrl.trim()
      : null;

  const destinationUrl = safeEpisodeDirectLink || safeCampaignUrl;
  // Direct link mode applies whenever the episode has a direct Adsterra link or the campaign doesn't use S2S webhook
  const prefersDirectVisit = Boolean(safeEpisodeDirectLink) || (
    Boolean(safeCampaignUrl) && session?.verificationMode === 'provider_unconfigured'
  );

  // Initialize direct-link visit token OR S2S campaign session
  useEffect(() => {
    if (!destinationUrl) return;
    let cancelled = false;

    async function init() {
      if (!destinationUrl) return;
      setCreatingSession(true);
      setErrorMsg(null);
      try {
        const token = auth.currentUser ? await auth.currentUser.getIdToken() : null;
        if (safeEpisodeDirectLink) {
          const res = await fetch('/api/ads/direct-start', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
            body: JSON.stringify({
              dramaId: episode.dramaId,
              episodeId: episode.id,
              destinationUrl: safeEpisodeDirectLink,
              viewerSessionKey,
            }),
          });
          const data = (await res.json()) as DirectVisitState & { error?: string };
          if (!res.ok || !data.visitToken) {
            throw new Error(data.error || 'Could not prepare ad unlock link.');
          }
          if (!cancelled) {
            setDirectVisit(data);
          }
          return;
        }

        if (campaign && safeCampaignUrl) {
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
              destinationUrl: safeCampaignUrl,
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
          if (data.verificationMode === 'provider_unconfigured') {
            const directRes = await fetch('/api/ads/direct-start', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
              },
              body: JSON.stringify({
                dramaId: episode.dramaId,
                episodeId: episode.id,
                destinationUrl: safeCampaignUrl,
                viewerSessionKey,
              }),
            });
            const directData = (await directRes.json()) as DirectVisitState & { error?: string };
            if (directRes.ok && directData.visitToken && !cancelled) {
              setDirectVisit(directData);
            }
          }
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

    void init();
    return () => {
      cancelled = true;
    };
  }, [
    campaign,
    destinationUrl,
    episode.dramaId,
    episode.id,
    safeCampaignUrl,
    safeEpisodeDirectLink,
    viewerSessionKey,
  ]);

  // Direct-link countdown & server verification
  useEffect(() => {
    if (!adLaunched || !prefersDirectVisit || !directVisit || unlockSucceeded) return;

    const waitSeconds = directVisit.minWaitSeconds || 5;
    setRemainingSeconds(waitSeconds);

    const interval = window.setInterval(() => {
      setRemainingSeconds((prev) => {
        if (prev <= 1) {
          window.clearInterval(interval);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => window.clearInterval(interval);
  }, [adLaunched, directVisit, prefersDirectVisit, unlockSucceeded]);

  useEffect(() => {
    if (
      !adLaunched ||
      !prefersDirectVisit ||
      !directVisit ||
      remainingSeconds > 0 ||
      verifyingDirect ||
      unlockSucceeded
    ) {
      return;
    }

    let cancelled = false;
    async function completeVisit() {
      if (!directVisit) return;
      setVerifyingDirect(true);
      setErrorMsg(null);
      try {
        const token = auth.currentUser ? await auth.currentUser.getIdToken() : null;
        const res = await fetch('/api/ads/direct-complete', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({
            visitToken: directVisit.visitToken,
            dramaId: episode.dramaId,
            episodeId: episode.id,
            viewerSessionKey,
          }),
        });
        const data = (await res.json()) as {
          unlocked?: boolean;
          tokenJti?: string;
          verifiedProvider?: string;
          remainingMs?: number;
          error?: string;
        };

        if (res.status === 425 && typeof data.remainingMs === 'number') {
          if (!cancelled) {
            setRemainingSeconds(Math.max(1, Math.ceil(data.remainingMs / 1000)));
          }
          return;
        }

        if (!res.ok || !data.unlocked || !data.tokenJti) {
          throw new Error(data.error || 'Unable to verify sponsored ad visit.');
        }

        await markEpisodeUnlocked({
          dramaId: episode.dramaId,
          episodeId: episode.id,
          campaignId: campaign?.id,
          tokenJti: data.tokenJti,
          verifiedProvider: data.verifiedProvider || 'adsterra-direct',
        });

        if (!cancelled) {
          setUnlockSucceeded(true);
          setStatusMessage(
            language === 'bn'
              ? 'বিজ্ঞাপন দেখা সফল হয়েছে! এপিসোড আনলক করা হয়েছে।'
              : 'Ad visit verified. Episode unlocked!',
          );
          onUnlocked();
        }
      } catch (err) {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : 'Unable to unlock episode.');
        }
      } finally {
        if (!cancelled) {
          setVerifyingDirect(false);
        }
      }
    }

    void completeVisit();
    return () => {
      cancelled = true;
    };
  }, [
    adLaunched,
    campaign?.id,
    directVisit,
    episode.dramaId,
    episode.id,
    language,
    markEpisodeUnlocked,
    onUnlocked,
    prefersDirectVisit,
    remainingSeconds,
    unlockSucceeded,
    verifyingDirect,
    viewerSessionKey,
  ]);

  // S2S webhook polling fallback (only when S2S webhook verification is active without a direct link)
  useEffect(() => {
    if (!adLaunched || prefersDirectVisit || !session || unlockSucceeded) return;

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
    prefersDirectVisit,
    session,
    unlockSucceeded,
    viewerSessionKey,
  ]);

  const readyToClick = prefersDirectVisit
    ? Boolean(destinationUrl && directVisit && !creatingSession)
    : Boolean(destinationUrl && session && !creatingSession);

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

        <p className="text-sm text-zinc-300 leading-relaxed">
          {language === 'bn'
            ? 'এই এপিসোডটি লক করা আছে। নিচের বাটনে ক্লিক করে স্পন্সরড বিজ্ঞাপনটি ভিজিট করলে এপিসোডটি আনলক হয়ে যাবে।'
            : t(language, 'episodeLockedDesc')}
        </p>

        {!destinationUrl && (
          <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 p-4 flex items-start gap-3 text-xs text-amber-200">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
            <span>
              No Adsterra Direct Link or active rewarded ad campaign is assigned to this episode
              yet. Add a direct link in the Admin Dashboard to enable unlocking.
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
            {adLaunched && prefersDirectVisit && (
              <div className="rounded-xl bg-zinc-900 border border-white/10 p-4 space-y-2">
                <div className="flex items-center gap-2 text-xs font-medium text-white">
                  <Clock className="w-4 h-4 text-amber-400" />
                  <span>
                    {verifyingDirect
                      ? language === 'bn'
                        ? 'আনলক যাচাই করা হচ্ছে...'
                        : 'Verifying and unlocking...'
                      : language === 'bn'
                        ? `অনুগ্রহ করে স্পন্সরড পেজটি দেখুন (${remainingSeconds} সেকেন্ড)...`
                        : `Viewing sponsored page (${remainingSeconds}s remaining)...`}
                  </span>
                </div>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  {language === 'bn'
                    ? 'সময় শেষ হলেই এপিসোডটি স্বয়ংক্রিয়ভাবে আনলক হয়ে চালু হবে।'
                    : 'Your episode will unlock automatically once the brief verification finishes.'}
                </p>
              </div>
            )}

            {adLaunched && !prefersDirectVisit && session && (
              <div className="rounded-xl bg-zinc-900 border border-white/10 p-4 space-y-2">
                <div className="flex items-center gap-2 text-xs font-medium text-white">
                  <ShieldCheck className="w-4 h-4 text-rose-400" />
                  <span>{t(language, 'awaitingVerification')}</span>
                </div>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  {t(language, 'noAutoFakeUnlock')}
                </p>
              </div>
            )}

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
              {destinationUrl && (
                <a
                  href={destinationUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setAdLaunched(true)}
                  className={`flex-1 min-h-[44px] px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors ${
                    !readyToClick ? 'pointer-events-none opacity-60' : ''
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
