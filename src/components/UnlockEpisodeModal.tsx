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
const REQUIRED_AD_WAIT_MS = REQUIRED_AD_WAIT_SECONDS * 1000;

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

  // Direct-link 30s visit & popup countdown state (NO iframe — opens exact URL directly)
  const [directVisitPhase, setDirectVisitPhase] = useState<'idle' | 'counting' | 'completed'>('idle');
  const [adLaunchedS2S, setAdLaunchedS2S] = useState(false);
  const [remainingSeconds, setRemainingSeconds] = useState(REQUIRED_AD_WAIT_SECONDS);
  const [isCurrentlyOnAdTab, setIsCurrentlyOnAdTab] = useState(false);
  const [verifyingDirect, setVerifyingDirect] = useState(false);
  const [earlyClosedWarning, setEarlyClosedWarning] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [unlockSucceeded, setUnlockSucceeded] = useState(false);

  const clickedAtRef = useRef<number>(0);
  const wentToAdTabRef = useRef<boolean>(false);
  const awaySinceRef = useRef<number | null>(null);
  const accumulatedAwayMsRef = useRef<number>(0);
  const directVisitPromiseRef = useRef<Promise<DirectVisitState | null> | null>(null);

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

  const resetAttemptTracking = useCallback(() => {
    clickedAtRef.current = 0;
    wentToAdTabRef.current = false;
    awaySinceRef.current = null;
    accumulatedAwayMsRef.current = 0;
    setIsCurrentlyOnAdTab(false);
  }, []);

  const failVisitEarly = useCallback(() => {
    resetAttemptTracking();
    setDirectVisit(null);
    directVisitPromiseRef.current = null;
    setDirectVisitPhase('idle');
    setRemainingSeconds(REQUIRED_AD_WAIT_SECONDS);
    setEarlyClosedWarning(
      language === 'bn'
        ? 'সতর্কবার্তা: ৩০ সেকেন্ড পূর্ণ হওয়ার আগেই আপনি বিজ্ঞাপনের পেজ থেকে ফিরে এসেছেন বা কেটে দিয়েছেন! ভিডিও আনলক হয়নি। আনলক করতে পুনরায় বিজ্ঞাপনে গিয়ে পুরো ৩০ সেকেন্ড সেখানে অবস্থান করুন।'
        : 'Warning: You returned or closed the ad page before the 30-second countdown finished. The episode remains locked. Reopen the ad and stay on that page for the full 30 seconds.',
    );
  }, [language, resetAttemptTracking]);

  // Triggered natively on <a target="_blank"> click so the exact direct link opens as a real page
  const handleStartDirectAdVisit = useCallback(() => {
    if (!destinationUrl) return;
    setErrorMsg(null);
    setEarlyClosedWarning(null);
    setVerifyingDirect(false);
    setDirectVisit(null);

    clickedAtRef.current = Date.now();
    wentToAdTabRef.current = false;
    awaySinceRef.current = null;
    accumulatedAwayMsRef.current = 0;
    setIsCurrentlyOnAdTab(false);
    setRemainingSeconds(REQUIRED_AD_WAIT_SECONDS);
    setDirectVisitPhase('counting');

    const tokenPromise = (async (): Promise<DirectVisitState | null> => {
      try {
        const token = auth.currentUser ? await auth.currentUser.getIdToken() : null;
        const res = await fetch('/api/ads/direct-start', {
          method: 'POST',
          keepalive: true,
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
        setDirectVisit(data);
        return data;
      } catch (err) {
        setDirectVisitPhase('idle');
        resetAttemptTracking();
        setErrorMsg(err instanceof Error ? err.message : 'Unable to start ad countdown.');
        return null;
      }
    })();

    directVisitPromiseRef.current = tokenPromise;
  }, [destinationUrl, episode.dramaId, episode.id, resetAttemptTracking, viewerSessionKey]);

  // Track time actually spent away on the opened Adsterra page (visibility + focus)
  useEffect(() => {
    if (directVisitPhase !== 'counting') return;

    const evaluateState = (isFocusReturnEvent = false) => {
      const now = Date.now();
      const awayNow = document.hidden || !document.hasFocus();

      if (awayNow) {
        if (!wentToAdTabRef.current) {
          wentToAdTabRef.current = true;
        }
        if (awaySinceRef.current === null) {
          awaySinceRef.current = now;
        }
        setIsCurrentlyOnAdTab(true);
      } else {
        setIsCurrentlyOnAdTab(false);
        if (awaySinceRef.current !== null) {
          const segmentMs = Math.max(0, now - awaySinceRef.current);
          accumulatedAwayMsRef.current += segmentMs;
          awaySinceRef.current = null;
        }
      }

      const totalAwayMs =
        accumulatedAwayMsRef.current +
        (awaySinceRef.current !== null ? Math.max(0, now - awaySinceRef.current) : 0);

      if (totalAwayMs >= REQUIRED_AD_WAIT_MS) {
        setRemainingSeconds(0);
        setDirectVisitPhase('completed');
        return;
      }

      // If user returned to NatokFlix after visiting the ad tab briefly (< 30s), fail immediately
      if (
        isFocusReturnEvent &&
        !awayNow &&
        wentToAdTabRef.current &&
        now - clickedAtRef.current >= 1800 &&
        totalAwayMs >= 1200
      ) {
        failVisitEarly();
        return;
      }

      setRemainingSeconds(
        Math.max(1, Math.ceil((REQUIRED_AD_WAIT_MS - totalAwayMs) / 1000)),
      );
    };

    const onVisibilityOrBlur = () => {
      evaluateState(document.visibilityState === 'visible' && document.hasFocus());
    };
    const onFocus = () => {
      evaluateState(true);
    };

    document.addEventListener('visibilitychange', onVisibilityOrBlur);
    window.addEventListener('blur', onVisibilityOrBlur);
    window.addEventListener('focus', onFocus);

    const timer = window.setInterval(() => {
      evaluateState(false);
    }, 250);

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityOrBlur);
      window.removeEventListener('blur', onVisibilityOrBlur);
      window.removeEventListener('focus', onFocus);
      window.clearInterval(timer);
    };
  }, [directVisitPhase, failVisitEarly]);

  // Show remaining seconds / completion hint in browser tab title during direct ad visit
  const originalTitleRef = useRef<string | null>(null);
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (directVisitPhase === 'idle') {
      if (originalTitleRef.current !== null) {
        document.title = originalTitleRef.current;
        originalTitleRef.current = null;
      }
      return;
    }
    if (originalTitleRef.current === null) {
      originalTitleRef.current = document.title;
    }
    if (directVisitPhase === 'counting') {
      document.title =
        language === 'bn'
          ? `⏳ বিজ্ঞাপন (${remainingSeconds}s) — অপেক্ষা করুন`
          : `⏳ Ad (${remainingSeconds}s) — Stay on Ad`;
    } else if (directVisitPhase === 'completed') {
      document.title =
        language === 'bn'
          ? '✓ ৩০ সেকেন্ড সম্পন্ন — ভিডিও আনলক করুন'
          : '✓ 30s Complete — Click Continue';
    }
  }, [directVisitPhase, language, remainingSeconds]);

  useEffect(() => {
    return () => {
      if (typeof document !== 'undefined' && originalTitleRef.current !== null) {
        document.title = originalTitleRef.current;
        originalTitleRef.current = null;
      }
    };
  }, []);

  const handleContinueAfterCountdown = useCallback(async () => {
    if (directVisitPhase !== 'completed' || verifyingDirect || unlockSucceeded) return;

    setVerifyingDirect(true);
    setErrorMsg(null);

    try {
      const visit = directVisit || (await directVisitPromiseRef.current);
      if (!visit || !visit.visitToken) {
        throw new Error('Ad verification session is missing. Please reopen the ad link.');
      }

      const token = auth.currentUser ? await auth.currentUser.getIdToken() : null;
      const res = await fetch('/api/ads/direct-complete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          visitToken: visit.visitToken,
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
        accumulatedAwayMsRef.current = Math.max(0, REQUIRED_AD_WAIT_MS - data.remainingMs);
        awaySinceRef.current = document.hidden || !document.hasFocus() ? Date.now() : null;
        setDirectVisitPhase('counting');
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
      onUnlocked();
    } catch (err) {
      setDirectVisitPhase('idle');
      resetAttemptTracking();
      setErrorMsg(err instanceof Error ? err.message : 'Unable to unlock episode.');
    } finally {
      setVerifyingDirect(false);
    }
  }, [
    campaign?.id,
    directVisit,
    directVisitPhase,
    episode.dramaId,
    episode.id,
    markEpisodeUnlocked,
    onUnlocked,
    resetAttemptTracking,
    unlockSucceeded,
    verifyingDirect,
    viewerSessionKey,
  ]);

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

  const handleCloseModal = () => {
    if (directVisitPhase === 'counting') {
      failVisitEarly();
      return;
    }
    onClose();
  };

  const modalContent = (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="unlock-modal-title"
      className="fixed inset-0 z-[9998] bg-black/85 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="w-full sm:max-w-lg max-h-[92dvh] overflow-y-auto bg-[#141418] border border-white/10 rounded-t-3xl sm:rounded-2xl p-6 space-y-5 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div
              className={`w-11 h-11 rounded-xl border flex items-center justify-center shrink-0 ${
                directVisitPhase === 'completed'
                  ? 'bg-emerald-500/15 border-emerald-500/30'
                  : 'bg-amber-500/15 border-amber-500/30'
              }`}
            >
              {directVisitPhase === 'completed' ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-400" />
              ) : (
                <Lock className="w-5 h-5 text-amber-400" />
              )}
            </div>
            <div>
              <h2 id="unlock-modal-title" className="text-lg font-semibold text-white">
                {directVisitPhase === 'completed'
                  ? language === 'bn'
                    ? 'বিজ্ঞাপন দেখা সম্পন্ন হয়েছে!'
                    : 'Ad Visit Complete!'
                  : t(language, 'episodeLockedTitle')}
              </h2>
              <p className="text-xs text-zinc-400 tabular-nums">
                {t(language, 'episodeLabel')} {episode.episodeNumber} · {epTitle}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleCloseModal}
            aria-label="Close modal"
            className="min-h-[40px] min-w-[40px] rounded-lg flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/5 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Red Warning Banner when visitor returned / closed ad before 30s */}
        {earlyClosedWarning && (
          <div
            role="alert"
            className="rounded-xl bg-red-600/20 border border-red-500/75 p-4 text-xs sm:text-sm text-red-200 flex items-start gap-3 shadow-lg"
          >
            <AlertTriangle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
            <span className="font-medium leading-relaxed">{earlyClosedWarning}</span>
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

        {!destinationUrl && (
          <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 p-4 flex items-start gap-3 text-xs text-amber-200">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
            <span>
              No Adsterra Direct Link or active rewarded ad campaign is assigned to this episode
              yet. Add a direct link in the Admin Dashboard to enable unlocking.
            </span>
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
        ) : directVisitPhase === 'counting' && destinationUrl ? (
          <div className="space-y-4">
            <div className="rounded-2xl bg-[#09090B] border border-amber-500/35 p-5 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div className="inline-flex items-center gap-2 text-amber-300 text-sm font-semibold">
                  <Clock className="w-4 h-4 animate-pulse shrink-0" />
                  <span className="font-mono-tabular">
                    {language === 'bn'
                      ? `${remainingSeconds} সেকেন্ড বাকি`
                      : `${remainingSeconds}s remaining`}
                  </span>
                </div>
                <span className="text-[11px] font-mono-tabular text-zinc-400">
                  {progressPct}%
                </span>
              </div>

              <div className="w-full h-2 rounded-full bg-zinc-800 overflow-hidden">
                <div
                  className="h-full bg-rose-600 transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>

              <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">
                {isCurrentlyOnAdTab
                  ? language === 'bn'
                    ? 'বিজ্ঞাপনের পেজে অবস্থান করার সময় গণনা চলছে...'
                    : 'Counting time spent on the sponsored ad page...'
                  : language === 'bn'
                    ? 'বিজ্ঞাপনের পেজটি নতুন ট্যাবে খুলেছে। টাইমার চালু রাখতে ও আনলক করতে পুরো ৩০ সেকেন্ড ওই বিজ্ঞাপনের পেজেই থাকুন — ৩০ সেকেন্ডের আগে ফিরে এলে বা কেটে দিলে আনলক হবে না।'
                    : 'The ad opened in a new tab. Stay on that ad page for the full 30 seconds for the countdown to complete — returning before 30 seconds cancels unlock.'}
              </p>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              <a
                href={destinationUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-200 text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
              >
                <span>
                  {language === 'bn' ? 'বিজ্ঞাপনের পেজ আবার খুলুন' : 'Switch to / Reopen Ad Page'}
                </span>
                <ExternalLink className="w-4 h-4" />
              </a>

              <button
                type="button"
                onClick={failVisitEarly}
                className="min-h-[44px] px-4 py-2.5 rounded-xl bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/40 text-rose-200 text-xs sm:text-sm font-medium transition-colors"
              >
                {language === 'bn' ? 'বাতিল করুন' : 'Cancel'}
              </button>
            </div>
          </div>
        ) : directVisitPhase === 'completed' ? (
          <div className="space-y-4">
            <div className="rounded-2xl bg-emerald-500/10 border border-emerald-500/35 p-5 space-y-2">
              <div className="flex items-center gap-2 text-emerald-300 text-sm font-semibold">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  {language === 'bn'
                    ? '৩০ সেকেন্ড ভিজিট সফলভাবে সম্পন্ন হয়েছে!'
                    : '30-second ad visit verified!'}
                </span>
              </div>
              <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">
                {language === 'bn'
                  ? 'এখন নিচের সবুজ "কন্টিনিউ" বাটনে ক্লিক করলেই ভিডিওটি আনলক হয়ে চালু হবে।'
                  : 'Click the Continue button below to unlock and watch the episode.'}
              </p>
            </div>

            <button
              type="button"
              disabled={verifyingDirect}
              onClick={() => void handleContinueAfterCountdown()}
              className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-sm sm:text-base font-semibold inline-flex items-center justify-center gap-2 transition-colors shadow-lg"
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
          </div>
        ) : (
          <>
            <p className="text-sm text-zinc-300 leading-relaxed">
              {language === 'bn'
                ? 'নিচের বাটনে ক্লিক করলে সরাসরি বিজ্ঞাপনের লিংকটি ওপেন হবে। ভিডিও আনলক করতে সেই বিজ্ঞাপনের পেজে পুরো ৩০ সেকেন্ড অবস্থান করা বাধ্যতামূলক। ৩০ সেকেন্ড শেষ হলে ফিরে এসে "কন্টিনিউ" ক্লিক করলেই ভিডিও চালু হবে।'
                : 'Click below to open the sponsored link directly. Staying on that ad page for a full 30 seconds is required — once 30 seconds complete, return here and click Continue to watch.'}
            </p>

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
                <a
                  href={destinationUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={handleStartDirectAdVisit}
                  className="flex-1 min-h-[44px] px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <span>{t(language, 'watchAdToUnlock')}</span>
                  <ExternalLink className="w-4 h-4" />
                </a>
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
                {language === 'bn' ? 'বাতিল' : 'Cancel'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
}
