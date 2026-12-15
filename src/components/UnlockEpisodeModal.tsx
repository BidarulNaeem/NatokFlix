import { useCallback, useEffect, useRef, useState } from 'react';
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

const REQUIRED_AD_WAIT_SECONDS = 30;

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
  const [remainingSeconds, setRemainingSeconds] = useState(REQUIRED_AD_WAIT_SECONDS);
  const [verifyingDirect, setVerifyingDirect] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [unlockSucceeded, setUnlockSucceeded] = useState(false);

  const targetEndTimeRef = useRef<number>(0);
  const adClickedAtRef = useRef<number>(0);
  const leftSiteRef = useRef<boolean>(false);
  const completingRef = useRef<boolean>(false);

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
  const prefersDirectVisit =
    Boolean(safeEpisodeDirectLink) ||
    (Boolean(safeCampaignUrl) && session?.verificationMode === 'provider_unconfigured');

  // Initialize S2S campaign session only when no direct episode link is set
  useEffect(() => {
    if (safeEpisodeDirectLink || !campaign || !safeCampaignUrl) return;
    let cancelled = false;

    async function initCampaignSession() {
      if (!campaign || !safeCampaignUrl) return;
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

    void initCampaignSession();
    return () => {
      cancelled = true;
    };
  }, [campaign, episode.dramaId, episode.id, safeCampaignUrl, safeEpisodeDirectLink, viewerSessionKey]);

  const cancelDirectVisitEarly = useCallback(
    (reasonBn: string, reasonEn: string) => {
      setAdLaunched(false);
      setDirectVisit(null);
      setVerifyingDirect(false);
      setRemainingSeconds(REQUIRED_AD_WAIT_SECONDS);
      targetEndTimeRef.current = 0;
      adClickedAtRef.current = 0;
      leftSiteRef.current = false;
      completingRef.current = false;
      setErrorMsg(language === 'bn' ? reasonBn : reasonEn);
    },
    [language],
  );

  const startDirectAdVisit = useCallback(async () => {
    if (!destinationUrl) return;
    setErrorMsg(null);
    setStatusMessage(null);
    setVerifyingDirect(false);
    completingRef.current = false;
    leftSiteRef.current = false;

    const now = Date.now();
    adClickedAtRef.current = now;
    targetEndTimeRef.current = now + REQUIRED_AD_WAIT_SECONDS * 1000;
    setRemainingSeconds(REQUIRED_AD_WAIT_SECONDS);
    setAdLaunched(true);
    setDirectVisit(null);

    try {
      const token = auth.currentUser ? await auth.currentUser.getIdToken() : null;
      const res = await fetch('/api/ads/direct-start', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          dramaId: episode.dramaId,
          episodeId: episode.id,
          destinationUrl,
          viewerSessionKey,
        }),
      });
      const data = (await res.json()) as DirectVisitState & { error?: string };
      if (!res.ok || !data.visitToken) {
        throw new Error(data.error || 'Could not start ad countdown.');
      }
      const waitSec = data.minWaitSeconds || REQUIRED_AD_WAIT_SECONDS;
      targetEndTimeRef.current = Date.now() + waitSec * 1000;
      setRemainingSeconds(waitSec);
      setDirectVisit(data);
    } catch (err) {
      setAdLaunched(false);
      setErrorMsg(err instanceof Error ? err.message : 'Unable to start ad verification.');
    }
  }, [destinationUrl, episode.dramaId, episode.id, viewerSessionKey]);

  const completeVisit = useCallback(async () => {
    if (!directVisit || completingRef.current || unlockSucceeded) return;
    completingRef.current = true;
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
        completingRef.current = false;
        setVerifyingDirect(false);
        targetEndTimeRef.current = Date.now() + data.remainingMs;
        setRemainingSeconds(Math.max(1, Math.ceil(data.remainingMs / 1000)));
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

      setUnlockSucceeded(true);
      setStatusMessage(
        language === 'bn'
          ? '৩০ সেকেন্ড বিজ্ঞাপন দেখা সফল হয়েছে! এপিসোড আনলক করা হয়েছে।'
          : '30-second ad visit verified. Episode unlocked!',
      );
      onUnlocked();
    } catch (err) {
      completingRef.current = false;
      setAdLaunched(false);
      setErrorMsg(err instanceof Error ? err.message : 'Unable to unlock episode.');
    } finally {
      setVerifyingDirect(false);
    }
  }, [
    campaign?.id,
    directVisit,
    episode.dramaId,
    episode.id,
    language,
    markEpisodeUnlocked,
    onUnlocked,
    unlockSucceeded,
    viewerSessionKey,
  ]);

  // Enforce staying on the opened ad page for the full 30-second countdown
  useEffect(() => {
    if (!adLaunched || !prefersDirectVisit || unlockSucceeded) return;

    const handleLeftTab = () => {
      if (document.hidden || !document.hasFocus()) {
        leftSiteRef.current = true;
      }
    };

    const handleReturnedToNatokFlix = () => {
      const now = Date.now();
      const sinceClick = now - adClickedAtRef.current;

      // Ignore brief browser focus transition right after anchor click (<1s)
      if (sinceClick < 1000) return;

      if (!document.hidden && document.hasFocus()) {
        const msRemaining = targetEndTimeRef.current - now;
        if (leftSiteRef.current && msRemaining > 500) {
          cancelDirectVisitEarly(
            `আপনি ${Math.ceil(msRemaining / 1000)} সেকেন্ড বাকি থাকতেই বিজ্ঞাপন পেজ থেকে ফিরে এসেছেন! এপিসোড আনলক করতে বিজ্ঞাপন পেজে পুরো ৩০ সেকেন্ড থাকা বাধ্যতামূলক।`,
            `You returned ${Math.ceil(msRemaining / 1000)}s before the 30-second countdown finished. Stay on the sponsored ad page for the full 30 seconds to unlock.`,
          );
          return;
        }

        if (msRemaining <= 0 && directVisit) {
          setRemainingSeconds(0);
          void completeVisit();
        }
      }
    };

    document.addEventListener('visibilitychange', handleLeftTab);
    document.addEventListener('visibilitychange', handleReturnedToNatokFlix);
    window.addEventListener('blur', handleLeftTab);
    window.addEventListener('focus', handleReturnedToNatokFlix);

    const timer = window.setInterval(() => {
      const now = Date.now();
      const sinceClick = now - adClickedAtRef.current;

      if (document.hidden || !document.hasFocus()) {
        leftSiteRef.current = true;
      }

      // If 2.5 seconds after clicking, the user is STILL focused on NatokFlix (never stayed on ad tab)
      if (sinceClick >= 2500 && !leftSiteRef.current && !document.hidden && document.hasFocus()) {
        cancelDirectVisitEarly(
          'বিজ্ঞাপনের পেজে যাওয়া হয়নি বা সাথে সাথেই কেটে দেওয়া হয়েছে। আনলক করতে বিজ্ঞাপনের পেজে পুরো ৩০ সেকেন্ড অবস্থান করুন।',
          'You stayed on this tab instead of viewing the sponsored ad page. Keep the ad page open for 30 seconds to unlock.',
        );
        return;
      }

      const msRemaining = targetEndTimeRef.current - now;
      if (msRemaining <= 0) {
        setRemainingSeconds(0);
        if (directVisit && !completingRef.current) {
          void completeVisit();
        }
      } else {
        setRemainingSeconds(Math.ceil(msRemaining / 1000));
      }
    }, 500);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleLeftTab);
      document.removeEventListener('visibilitychange', handleReturnedToNatokFlix);
      window.removeEventListener('blur', handleLeftTab);
      window.removeEventListener('focus', handleReturnedToNatokFlix);
    };
  }, [
    adLaunched,
    cancelDirectVisitEarly,
    completeVisit,
    directVisit,
    prefersDirectVisit,
    unlockSucceeded,
  ]);

  // S2S webhook polling fallback (only when S2S webhook verification is active without direct link)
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

  const progressPct = Math.min(
    100,
    Math.max(
      0,
      Math.round(
        ((REQUIRED_AD_WAIT_SECONDS - remainingSeconds) / REQUIRED_AD_WAIT_SECONDS) * 100,
      ),
    ),
  );

  const readyToClick = prefersDirectVisit
    ? Boolean(destinationUrl && !adLaunched)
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
            ? 'নিচের বাটনে ক্লিক করলে বিজ্ঞাপনের পেজ খুলবে। এপিসোড আনলক করতে সেই বিজ্ঞাপন পেজে পুরো ৩০ সেকেন্ড অবস্থান করা বাধ্যতামূলক—সময়ের আগে কেটে দিলে বা ফিরে এলে আনলক হবে না।'
            : 'Click below to open the sponsored ad page. Staying on that page for the full 30-second countdown is mandatory—closing it or returning early will cancel the unlock.'}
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
              <div className="rounded-xl bg-zinc-900 border border-amber-500/30 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2 text-xs font-medium text-white">
                  <span className="inline-flex items-center gap-2">
                    <Clock className="w-4 h-4 text-amber-400" />
                    <span>
                      {verifyingDirect
                        ? language === 'bn'
                          ? 'আনলক যাচাই করা হচ্ছে...'
                          : 'Verifying 30s ad visit...'
                        : language === 'bn'
                          ? `বিজ্ঞাপন পেজে থাকুন — ${remainingSeconds} সেকেন্ড বাকি`
                          : `Stay on ad page — ${remainingSeconds}s remaining`}
                    </span>
                  </span>
                  <span className="font-mono-tabular text-amber-300">{remainingSeconds}s</span>
                </div>

                <div className="w-full h-2 rounded-full bg-zinc-800 overflow-hidden">
                  <div
                    className="h-full bg-rose-600 transition-all duration-300"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>

                <p className="text-[11px] text-zinc-400 leading-relaxed">
                  {language === 'bn'
                    ? 'কাউন্টডাউন শেষ না হওয়া পর্যন্ত খোলা বিজ্ঞাপনের ট্যাবটি কাটবেন না। ৩০ সেকেন্ড পূর্ণ হলে ফিরে এলেই ভিডিও চালু হবে।'
                    : 'Do not close the opened ad tab before the 30-second countdown reaches 0.'}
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
                  onClick={() => {
                    if (prefersDirectVisit) {
                      void startDirectAdVisit();
                    } else {
                      setAdLaunched(true);
                    }
                  }}
                  className={`flex-1 min-h-[44px] px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors ${
                    !readyToClick ? 'pointer-events-none opacity-60' : ''
                  }`}
                >
                  <span>
                    {adLaunched && prefersDirectVisit
                      ? language === 'bn'
                        ? `বিজ্ঞাপন চলছে (${remainingSeconds}s)...`
                        : `Ad Active (${remainingSeconds}s)...`
                      : t(language, 'watchAdToUnlock')}
                  </span>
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
