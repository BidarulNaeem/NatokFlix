import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  ExternalLink,
  Loader2,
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

  // In-site Adsterra Direct Link viewer state
  const [inSiteAdOpen, setInSiteAdOpen] = useState(false);
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const [adLaunchedS2S, setAdLaunchedS2S] = useState(false);
  const [remainingSeconds, setRemainingSeconds] = useState(REQUIRED_AD_WAIT_SECONDS);
  const [countdownDone, setCountdownDone] = useState(false);
  const [verifyingDirect, setVerifyingDirect] = useState(false);
  const [earlyClosedWarning, setEarlyClosedWarning] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [unlockSucceeded, setUnlockSucceeded] = useState(false);

  const targetEndTimeRef = useRef<number>(0);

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

  // Initialize S2S campaign session only when no direct episode link is configured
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

  const handleOpenInSiteAd = useCallback(async () => {
    if (!destinationUrl) return;
    setErrorMsg(null);
    setEarlyClosedWarning(null);
    setCountdownDone(false);
    setIframeLoaded(false);
    setVerifyingDirect(false);
    setDirectVisit(null);

    const now = Date.now();
    targetEndTimeRef.current = now + REQUIRED_AD_WAIT_SECONDS * 1000;
    setRemainingSeconds(REQUIRED_AD_WAIT_SECONDS);
    setInSiteAdOpen(true);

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
        throw new Error(data.error || 'Could not initialize ad timer.');
      }
      const waitSec = data.minWaitSeconds || REQUIRED_AD_WAIT_SECONDS;
      targetEndTimeRef.current = Date.now() + waitSec * 1000;
      setRemainingSeconds(waitSec);
      setDirectVisit(data);
    } catch (err) {
      setInSiteAdOpen(false);
      setErrorMsg(err instanceof Error ? err.message : 'Unable to start ad countdown.');
    }
  }, [destinationUrl, episode.dramaId, episode.id, viewerSessionKey]);

  const handleCloseInSiteAdEarly = useCallback(() => {
    if (countdownDone) {
      return;
    }
    setInSiteAdOpen(false);
    setDirectVisit(null);
    setCountdownDone(false);
    setRemainingSeconds(REQUIRED_AD_WAIT_SECONDS);
    targetEndTimeRef.current = 0;
    setEarlyClosedWarning(
      language === 'bn'
        ? 'সতর্কবার্তা: ৩০ সেকেন্ড কাউন্টডাউন শেষ হওয়ার আগেই আপনি বিজ্ঞাপনটি কেটে দিয়েছেন! ভিডিও আনলক হয়নি। ভিডিওটি আনলক করতে পুনরায় বিজ্ঞাপনে প্রবেশ করে পুরো ৩০ সেকেন্ড অপেক্ষা করুন।'
        : 'Warning: You closed the ad before the 30-second countdown finished. The episode remains locked. Reopen the ad and wait the full 30 seconds to unlock.',
    );
  }, [countdownDone, language]);

  const handleContinueAfterCountdown = useCallback(async () => {
    if (!countdownDone || verifyingDirect || unlockSucceeded) return;
    if (!directVisit) {
      setErrorMsg('Ad verification token is missing. Please try opening the ad again.');
      setInSiteAdOpen(false);
      return;
    }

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
        const extraSec = Math.max(1, Math.ceil(data.remainingMs / 1000));
        targetEndTimeRef.current = Date.now() + data.remainingMs;
        setCountdownDone(false);
        setRemainingSeconds(extraSec);
        setVerifyingDirect(false);
        return;
      }

      if (!res.ok || !data.unlocked || !data.tokenJti) {
        throw new Error(data.error || 'Unable to verify ad completion.');
      }

      await markEpisodeUnlocked({
        dramaId: episode.dramaId,
        episodeId: episode.id,
        campaignId: campaign?.id,
        tokenJti: data.tokenJti,
        verifiedProvider: data.verifiedProvider || 'adsterra-direct',
      });

      setUnlockSucceeded(true);
      setInSiteAdOpen(false);
      onUnlocked();
    } catch (err) {
      setInSiteAdOpen(false);
      setErrorMsg(err instanceof Error ? err.message : 'Unable to unlock episode.');
    } finally {
      setVerifyingDirect(false);
    }
  }, [
    campaign?.id,
    countdownDone,
    directVisit,
    episode.dramaId,
    episode.id,
    markEpisodeUnlocked,
    onUnlocked,
    unlockSucceeded,
    verifyingDirect,
    viewerSessionKey,
  ]);

  // Wall-clock 30-second countdown while the in-site ad viewer is open
  useEffect(() => {
    if (!inSiteAdOpen || countdownDone) return;

    const timer = window.setInterval(() => {
      const msLeft = targetEndTimeRef.current - Date.now();
      if (msLeft <= 0) {
        setRemainingSeconds(0);
        setCountdownDone(true);
        window.clearInterval(timer);
      } else {
        setRemainingSeconds(Math.ceil(msLeft / 1000));
      }
    }, 250);

    return () => window.clearInterval(timer);
  }, [countdownDone, inSiteAdOpen]);

  // Escape key while in-site ad viewer is open triggers early close warning
  useEffect(() => {
    if (!inSiteAdOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !countdownDone) {
        handleCloseInSiteAdEarly();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [countdownDone, handleCloseInSiteAdEarly, inSiteAdOpen]);

  // Lock background page scroll while in-site ad viewer is open so touch gestures stay inside the ad
  useEffect(() => {
    if (!inSiteAdOpen || typeof document === 'undefined') return;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    const prevBodyOverflow = document.body.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
    return () => {
      document.documentElement.style.overflow = prevHtmlOverflow;
      document.body.style.overflow = prevBodyOverflow;
    };
  }, [inSiteAdOpen]);

  // Fallback timer so a stalled third-party subresource never keeps the loading overlay visible
  useEffect(() => {
    if (!inSiteAdOpen || iframeLoaded) return;
    const timer = window.setTimeout(() => {
      setIframeLoaded(true);
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [iframeLoaded, inSiteAdOpen]);

  // S2S webhook polling fallback (only when S2S webhook verification is active without a direct link)
  useEffect(() => {
    if (!adLaunchedS2S || prefersDirectVisit || !session || unlockSucceeded) return;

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
    adLaunchedS2S,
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

  // Full-screen in-site Ad Viewer Overlay
  if (inSiteAdOpen && destinationUrl) {
    const adOverlay = (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Sponsored Advertisement Viewer"
        className="fixed inset-0 h-[100dvh] w-full z-[9999] bg-[#09090B] flex flex-col overflow-hidden overscroll-none"
      >
        {/* Top Countdown & Action Bar */}
        <div className="bg-[#141418] border-b border-white/10 px-4 sm:px-6 py-3 shrink-0 space-y-2.5">
          <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              {countdownDone ? (
                <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-xs sm:text-sm font-semibold">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>
                    {language === 'bn'
                      ? '৩০ সেকেন্ড সম্পন্ন! এখন কন্টিনিউ ক্লিক করুন'
                      : '30 seconds complete! Click Continue to unlock'}
                  </span>
                </div>
              ) : (
                <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-300 text-xs sm:text-sm font-semibold">
                  <Clock className="w-4 h-4 shrink-0 animate-pulse" />
                  <span className="font-mono-tabular">
                    {language === 'bn'
                      ? `বিজ্ঞাপন চলছে · ${remainingSeconds} সেকেন্ড বাকি`
                      : `Sponsored Ad · ${remainingSeconds}s remaining`}
                  </span>
                </div>
              )}

              <p className="hidden md:block text-xs text-zinc-400 truncate">
                {t(language, 'episodeLabel')} {episode.episodeNumber} · {epTitle}
              </p>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              {countdownDone ? (
                <button
                  type="button"
                  disabled={verifyingDirect}
                  onClick={() => void handleContinueAfterCountdown()}
                  className="min-h-[40px] px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition-colors shadow-lg"
                >
                  {verifyingDirect ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>{language === 'bn' ? 'আনলক হচ্ছে...' : 'Unlocking...'}</span>
                    </>
                  ) : (
                    <>
                      <span>{language === 'bn' ? 'কন্টিনিউ (ভিডিও দেখুন)' : 'Continue to Video'}</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleCloseInSiteAdEarly}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/40 text-rose-200 text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
                >
                  <X className="w-4 h-4" />
                  <span>{language === 'bn' ? 'এডস কেটে দিন' : 'Close Ad'}</span>
                </button>
              )}
            </div>
          </div>

          {/* Progress Bar */}
          <div className="max-w-6xl mx-auto w-full h-1.5 rounded-full bg-zinc-800 overflow-hidden">
            <div
              className={`h-full transition-all duration-300 ${
                countdownDone ? 'bg-emerald-500' : 'bg-rose-600'
              }`}
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        {/* In-Site Ad Iframe Content (Touch-scrollable container for mobile & desktop) */}
        <div
          className="relative flex-1 min-h-0 w-full overflow-auto overscroll-contain bg-white"
          style={{ WebkitOverflowScrolling: 'touch', touchAction: 'auto' }}
        >
          {!iframeLoaded && (
            <div className="absolute inset-0 bg-[#09090B] flex flex-col items-center justify-center p-6 text-center z-10 pointer-events-none">
              <Loader2 className="w-8 h-8 text-rose-500 animate-spin mb-3" />
              <p className="text-sm text-zinc-300">
                {language === 'bn' ? 'বিজ্ঞাপন লোড হচ্ছে...' : 'Loading sponsored page...'}
              </p>
            </div>
          )}

          <iframe
            src={destinationUrl}
            title="Sponsored Advertisement"
            onLoad={() => setIframeLoaded(true)}
            allow="autoplay; fullscreen; clipboard-write; encrypted-media; picture-in-picture; web-share"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals allow-presentation"
            referrerPolicy="no-referrer-when-downgrade"
            style={{ touchAction: 'auto' }}
            className="block w-full h-full min-h-full border-0 bg-white"
          />
        </div>

        {/* Bottom Status / Fallback Strip */}
        <div className="bg-[#141418] border-t border-white/10 px-4 sm:px-6 py-2.5 shrink-0">
          <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
            <span>
              {countdownDone
                ? language === 'bn'
                  ? 'উপরের সবুজ "কন্টিনিউ" বাটনে ক্লিক করে ভিডিও পেজে ফিরে যান।'
                  : 'Click "Continue to Video" above to unlock and watch.'
                : language === 'bn'
                  ? '৩০ সেকেন্ড শেষ হওয়ার আগে এডস কেটে দিলে ভিডিও আনলক হবে না।'
                  : 'Closing before 30 seconds will cancel unlock and keep the episode locked.'}
            </span>
            <a
              href={destinationUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-zinc-200 hover:text-white inline-flex items-center gap-1 underline underline-offset-2 font-medium"
            >
              <span>
                {language === 'bn'
                  ? 'স্ক্রোল বা ক্লিক না হলে আলাদা ট্যাবে দেখুন'
                  : 'Open full page in tab if restricted'}
              </span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>
      </div>
    );
    return typeof document !== 'undefined' ? createPortal(adOverlay, document.body) : adOverlay;
  }

  const lockModal = (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="unlock-modal-title"
      className="fixed inset-0 z-[9998] bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="w-full sm:max-w-lg max-h-[90dvh] overflow-y-auto bg-[#141418] border border-white/10 rounded-t-3xl sm:rounded-2xl p-6 space-y-5 shadow-2xl">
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

        {/* Red Warning Banner when closed before 30s */}
        {earlyClosedWarning && (
          <div
            role="alert"
            className="rounded-xl bg-red-600/20 border border-red-500/70 p-4 text-xs sm:text-sm text-red-200 flex items-start gap-3 shadow-lg"
          >
            <AlertTriangle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
            <span className="font-medium leading-relaxed">{earlyClosedWarning}</span>
          </div>
        )}

        <p className="text-sm text-zinc-300 leading-relaxed">
          {language === 'bn'
            ? 'নিচের বাটনে ক্লিক করলে সাইটের ভেতরেই বিজ্ঞাপনটি খুলবে এবং ৩০ সেকেন্ড কাউন্টডাউন শুরু হবে। ৩০ সেকেন্ড শেষ হলে "কন্টিনিউ" বাটনে ক্লিক করলেই ভিডিও আনলক হয়ে চালু হবে।'
            : 'Click below to view the sponsored ad right inside the site with a 30-second countdown. Once it reaches 0, click Continue to unlock and play the episode.'}
        </p>

        {!destinationUrl && (
          <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 p-4 flex items-start gap-3 text-xs text-amber-200">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
            <span>
              No Adsterra Direct Link or active rewarded ad campaign is assigned to this episode
              yet. Add a direct link in the Admin Dashboard to enable unlocking.
            </span>
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="rounded-xl bg-red-600/15 border border-red-500/50 p-3.5 text-xs text-red-200 flex items-start gap-2.5"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
            <span>{errorMsg}</span>
          </div>
        )}

        {unlockSucceeded ? (
          <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 p-4 flex items-center gap-3 text-sm text-emerald-200">
            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
            <span>
              {language === 'bn'
                ? 'এপিসোড আনলক করা হয়েছে! এখন ভিডিও দেখতে পারবেন।'
                : 'Episode unlocked! Enjoy watching.'}
            </span>
          </div>
        ) : (
          <>
            {adLaunchedS2S && !prefersDirectVisit && session && (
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
              {destinationUrl && prefersDirectVisit && (
                <button
                  type="button"
                  onClick={() => void handleOpenInSiteAd()}
                  className="flex-1 min-h-[44px] px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <span>{t(language, 'watchAdToUnlock')}</span>
                  <Clock className="w-4 h-4" />
                </button>
              )}

              {destinationUrl && !prefersDirectVisit && (
                <a
                  href={destinationUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setAdLaunchedS2S(true)}
                  className={`flex-1 min-h-[44px] px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors ${
                    !session || creatingSession ? 'pointer-events-none opacity-60' : ''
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

  return typeof document !== 'undefined' ? createPortal(lockModal, document.body) : lockModal;
}
