import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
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

interface DocumentPictureInPictureApi {
  requestWindow: (options?: { width?: number; height?: number }) => Promise<Window>;
}

function getDocumentPipApi(): DocumentPictureInPictureApi | null {
  if (typeof window === 'undefined') return null;
  const candidate = (window as unknown as { documentPictureInPicture?: DocumentPictureInPictureApi })
    .documentPictureInPicture;
  if (candidate && typeof candidate.requestWindow === 'function') {
    return candidate;
  }
  return null;
}

function playCompletionChime(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    [587.33, 880].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.14);
      gain.gain.setValueAtTime(0.08, now + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.14 + 0.25);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.14);
      osc.stop(now + idx * 0.14 + 0.26);
    });
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 800);
  } catch {
    // Audio playback may be restricted in background tab
  }
}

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

const REQUIRED_AD_WAIT_SECONDS = 15;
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
  const [notifPermission, setNotifPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported',
  );
  const [pipActive, setPipActive] = useState(false);

  const clickedAtRef = useRef<number>(0);
  const wentToAdTabRef = useRef<boolean>(false);
  const awaySinceRef = useRef<number | null>(null);
  const accumulatedAwayMsRef = useRef<number>(0);
  const directVisitPromiseRef = useRef<Promise<DirectVisitState | null> | null>(null);
  const pipWindowRef = useRef<Window | null>(null);
  const completionAlertFiredRef = useRef<boolean>(false);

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

  const closePipWindow = useCallback(() => {
    const pipWin = pipWindowRef.current;
    pipWindowRef.current = null;
    setPipActive(false);
    if (pipWin && !pipWin.closed) {
      try {
        pipWin.close();
      } catch {
        // Ignore close errors
      }
    }
  }, []);

  const resetAttemptTracking = useCallback(() => {
    clickedAtRef.current = 0;
    wentToAdTabRef.current = false;
    awaySinceRef.current = null;
    accumulatedAwayMsRef.current = 0;
    completionAlertFiredRef.current = false;
    setIsCurrentlyOnAdTab(false);
    closePipWindow();
  }, [closePipWindow]);

  const failVisitEarly = useCallback(() => {
    resetAttemptTracking();
    setDirectVisit(null);
    directVisitPromiseRef.current = null;
    setDirectVisitPhase('idle');
    setRemainingSeconds(REQUIRED_AD_WAIT_SECONDS);
    setEarlyClosedWarning(
      language === 'bn'
        ? 'সতর্কবার্তা: ১৫ সেকেন্ড পূর্ণ হওয়ার আগেই আপনি বিজ্ঞাপনের পেজ থেকে ফিরে এসেছেন বা কেটে দিয়েছেন! ভিডিও আনলক হয়নি। আনলক করতে পুনরায় বিজ্ঞাপনে গিয়ে পুরো ১৫ সেকেন্ড সেখানে অবস্থান করুন।'
        : language === 'hi'
          ? 'चेतावनी: 15 सेकंड पूरे होने से पहले ही आप विज्ञापन पेज से वापस आ गए या उसे बंद कर दिया! एपिसोड अनलॉक नहीं हुआ। अनलॉक करने के लिए विज्ञापन फिर से खोलें और पूरे 15 सेकंड वहीं रहें।'
          : 'Warning: You returned or closed the ad page before the 15-second countdown finished. The episode remains locked. Reopen the ad and stay on that page for the full 15 seconds.',
    );
  }, [language, resetAttemptTracking]);

  const handleEnableNotifications = useCallback(async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    try {
      const result = await Notification.requestPermission();
      setNotifPermission(result);
    } catch {
      // Ignore permission rejection
    }
  }, []);

  const renderPipContent = useCallback(
    (pipWin: Window, phase: 'counting' | 'completed', secsLeft: number) => {
      if (pipWin.closed) return;
      const doc = pipWin.document;
      let root = doc.getElementById('natokflix-pip-root');
      if (!root) {
        doc.body.className = 'm-0 bg-[#09090B] text-zinc-100 font-sans select-none';
        root = doc.createElement('div');
        root.id = 'natokflix-pip-root';
        root.className = 'min-h-screen p-3.5 flex flex-col justify-between gap-2.5 bg-[#09090B]';
        doc.body.appendChild(root);
      }

      root.replaceChildren();

      const header = doc.createElement('div');
      header.className = 'flex items-center justify-between gap-2';

      const brand = doc.createElement('span');
      brand.className = 'text-[11px] font-semibold tracking-wide uppercase text-zinc-400';
      brand.textContent = 'NatokFlix · Ad Timer';
      header.appendChild(brand);

      const badge = doc.createElement('span');
      if (phase === 'completed') {
        badge.className =
          'px-2 py-0.5 rounded-md bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-xs font-semibold';
        badge.textContent =
          language === 'bn' ? 'সম্পন্ন ✓' : language === 'hi' ? 'पूर्ण ✓' : 'Done ✓';
      } else {
        badge.className =
          'px-2 py-0.5 rounded-md bg-amber-500/20 border border-amber-500/40 text-amber-300 text-xs font-semibold font-mono';
        badge.textContent = `${secsLeft}s`;
      }
      header.appendChild(badge);
      root.appendChild(header);

      const msg = doc.createElement('p');
      msg.className = 'text-xs leading-snug text-zinc-200 font-medium';
      msg.textContent =
        phase === 'completed'
          ? language === 'bn'
            ? '১৫ সেকেন্ড শেষ! এখন NatokFlix ট্যাবে গিয়ে "কন্টিনিউ" ক্লিক করুন।'
            : language === 'hi'
              ? '15 सेकंड पूरे हो गए! अब NatokFlix पर लौटकर "जारी रखें" पर क्लिक करें।'
              : '15 seconds complete! Return to NatokFlix and click Continue.'
          : language === 'bn'
            ? `বিজ্ঞাপন দেখুন: আর ${secsLeft} সেকেন্ড বাকি...`
            : language === 'hi'
              ? `विज्ञापन देखें: ${secsLeft} सेकंड बाकी...`
              : `Keep viewing ad: ${secsLeft}s remaining...`;
      root.appendChild(msg);

      const barTrack = doc.createElement('div');
      barTrack.className = 'w-full h-1.5 rounded-full bg-zinc-800 overflow-hidden';
      const barFill = doc.createElement('div');
      const pct = Math.min(
        100,
        Math.max(0, Math.round(((REQUIRED_AD_WAIT_SECONDS - secsLeft) / REQUIRED_AD_WAIT_SECONDS) * 100)),
      );
      barFill.className = `h-full transition-all duration-300 ${
        phase === 'completed' ? 'bg-emerald-500' : 'bg-rose-600'
      }`;
      barFill.style.width = `${phase === 'completed' ? 100 : pct}%`;
      barTrack.appendChild(barFill);
      root.appendChild(barTrack);

      if (phase === 'completed') {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className =
          'w-full py-1.5 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer';
        btn.textContent =
          language === 'bn'
            ? 'NatokFlix-এ ফিরে যান'
            : language === 'hi'
              ? 'NatokFlix पर लौटें'
              : 'Return to NatokFlix';
        btn.onclick = () => {
          try {
            window.focus();
          } catch {
            // Ignore focus restrictions
          }
          closePipWindow();
        };
        root.appendChild(btn);
      }
    },
    [closePipWindow, language],
  );

  // Triggered natively on <a target="_blank"> click so the exact direct link opens as a real page
  const handleStartDirectAdVisit = useCallback(() => {
    if (!destinationUrl) return;
    setErrorMsg(null);
    setEarlyClosedWarning(null);
    setVerifyingDirect(false);
    setDirectVisit(null);
    closePipWindow();

    clickedAtRef.current = Date.now();
    wentToAdTabRef.current = false;
    awaySinceRef.current = null;
    accumulatedAwayMsRef.current = 0;
    completionAlertFiredRef.current = false;
    setIsCurrentlyOnAdTab(false);
    setRemainingSeconds(REQUIRED_AD_WAIT_SECONDS);
    setDirectVisitPhase('counting');

    // Open floating Always-On-Top Countdown Widget (Chrome/Edge Desktop Document PiP) synchronously on user click
    const pipApi = getDocumentPipApi();
    if (pipApi) {
      void pipApi
        .requestWindow({ width: 320, height: 158 })
        .then((pipWin) => {
          document.querySelectorAll('style, link[rel="stylesheet"]').forEach((node) => {
            try {
              pipWin.document.head.appendChild(node.cloneNode(true));
            } catch {
              // Skip cross-origin stylesheet clone errors if any
            }
          });
          pipWindowRef.current = pipWin;
          setPipActive(true);
          renderPipContent(pipWin, 'counting', REQUIRED_AD_WAIT_SECONDS);
          pipWin.addEventListener('pagehide', () => {
            if (pipWindowRef.current === pipWin) {
              pipWindowRef.current = null;
              setPipActive(false);
            }
          });
        })
        .catch(() => {
          // Unsupported or blocked PiP falls back cleanly to tab title + notifications
        });
    }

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
  }, [
    closePipWindow,
    destinationUrl,
    episode.dramaId,
    episode.id,
    renderPipContent,
    resetAttemptTracking,
    viewerSessionKey,
  ]);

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
        now - clickedAtRef.current >= 2500 &&
        totalAwayMs >= 1500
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

  // Sync floating Picture-in-Picture window & trigger completion alert (Notification + Chime + Vibrate)
  useEffect(() => {
    const pipWin = pipWindowRef.current;
    if (pipWin && !pipWin.closed && (directVisitPhase === 'counting' || directVisitPhase === 'completed')) {
      renderPipContent(pipWin, directVisitPhase, remainingSeconds);
    }

    if (directVisitPhase === 'completed' && !completionAlertFiredRef.current) {
      completionAlertFiredRef.current = true;
      playCompletionChime();
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate([150, 80, 150]);
        } catch {
          // Ignore vibrate restrictions
        }
      }
      if (
        typeof window !== 'undefined' &&
        'Notification' in window &&
        Notification.permission === 'granted' &&
        (document.hidden || !document.hasFocus())
      ) {
        try {
          const notif = new Notification(
            language === 'bn'
              ? 'NatokFlix — ১৫ সেকেন্ড সম্পন্ন!'
              : language === 'hi'
                ? 'NatokFlix — 15 सेकंड पूरे!'
                : 'NatokFlix — 15s Complete!',
            {
              body:
                language === 'bn'
                  ? 'ভিডিও আনলক করতে এখানে ট্যাপ করে "কন্টিনিউ" বাটনে ক্লিক করুন।'
                  : language === 'hi'
                    ? 'एपिसोड अनलॉक करने के लिए यहाँ टैप करके "जारी रखें" पर क्लिक करें।'
                    : 'Tap to return and click Continue to unlock your episode.',
              tag: `natokflix-ad-${episode.id}`,
            },
          );
          notif.onclick = () => {
            window.focus();
            notif.close();
          };
        } catch {
          // Ignore Notification errors on unsupported mobile browsers
        }
      }
    }
  }, [directVisitPhase, episode.id, language, remainingSeconds, renderPipContent]);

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
          : language === 'hi'
            ? `⏳ विज्ञापन (${remainingSeconds}s) — प्रतीक्षा करें`
            : `⏳ Ad (${remainingSeconds}s) — Stay on Ad`;
    } else if (directVisitPhase === 'completed') {
      document.title =
        language === 'bn'
          ? '✓ ১৫ সেকেন্ড সম্পন্ন — ভিডিও আনলক করুন'
          : language === 'hi'
            ? '✓ 15 सेकंड पूरे — अनलॉक करें'
            : '✓ 15s Complete — Click Continue';
    }
  }, [directVisitPhase, language, remainingSeconds]);

  useEffect(() => {
    return () => {
      if (typeof document !== 'undefined' && originalTitleRef.current !== null) {
        document.title = originalTitleRef.current;
        originalTitleRef.current = null;
      }
      closePipWindow();
    };
  }, [closePipWindow]);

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
                    : language === 'hi'
                      ? 'विज्ञापन पूरा हो गया है!'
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
                : language === 'hi'
                  ? 'एपिसोड अनलॉक हो गया है! अब आप वीडियो देख सकते हैं।'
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
                      : language === 'hi'
                        ? `${remainingSeconds} सेकंड बाकी`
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
                    : language === 'hi'
                      ? 'विज्ञापन पेज पर बिताया गया समय गिना जा रहा है...'
                      : 'Counting time spent on the sponsored ad page...'
                  : language === 'bn'
                    ? 'বিজ্ঞাপনের পেজটি নতুন ট্যাবে খুলেছে। টাইমার চালু রাখতে ও আনলক করতে পুরো ১৫ সেকেন্ড ওই বিজ্ঞাপনের পেজেই থাকুন — ১৫ সেকেন্ডের আগে ফিরে এলে বা কেটে দিলে আনলক হবে না।'
                    : language === 'hi'
                      ? 'विज्ञापन नए टैब में खुला है। अनलॉक करने के लिए पूरे 15 सेकंड उसी विज्ञापन पेज पर बने रहें — 15 सेकंड से पहले वापस आने या बंद करने पर अनलॉक रद्द हो जाएगा।'
                      : 'The ad opened in a new tab. Stay on that ad page for the full 15 seconds for the countdown to complete — returning before 15 seconds cancels unlock.'}
              </p>

              {pipActive && (
                <p className="text-[11px] text-emerald-300">
                  {language === 'bn'
                    ? 'ফ্লোটিং টাইমার উইন্ডো চালু আছে।'
                    : language === 'hi'
                      ? 'फ्लोटिंग टाइमर विंडो सक्रिय है।'
                      : 'Floating countdown window is active.'}
                </p>
              )}
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              <a
                href={destinationUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-200 text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
              >
                <span>
                  {language === 'bn'
                    ? 'বিজ্ঞাপনের পেজ আবার খুলুন'
                    : language === 'hi'
                      ? 'विज्ञापन पेज फिर से खोलें'
                      : 'Switch to / Reopen Ad Page'}
                </span>
                <ExternalLink className="w-4 h-4" />
              </a>

              <button
                type="button"
                onClick={failVisitEarly}
                className="min-h-[44px] px-4 py-2.5 rounded-xl bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/40 text-rose-200 text-xs sm:text-sm font-medium transition-colors"
              >
                {language === 'bn'
                  ? 'বাতিল করুন'
                  : language === 'hi'
                    ? 'रद्द करें'
                    : 'Cancel'}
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
                    ? '১৫ সেকেন্ড ভিজিট সফলভাবে সম্পন্ন হয়েছে!'
                    : language === 'hi'
                      ? '15 सेकंड का विज्ञापन सफलतापूर्वक पूरा हुआ!'
                      : '15-second ad visit verified!'}
                </span>
              </div>
              <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">
                {language === 'bn'
                  ? 'এখন নিচের সবুজ "কন্টিনিউ" বাটনে ক্লিক করলেই ভিডিওটি আনলক হয়ে চালু হবে।'
                  : language === 'hi'
                    ? 'अब नीचे हरे रंग के "वीडियो देखें" बटन पर क्लिक करके एपिसोड अनलॉक करें।'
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
                  <span>
                    {language === 'bn'
                      ? 'আনলক হচ্ছে...'
                      : language === 'hi'
                        ? 'अनलॉक हो रहा है...'
                        : 'Unlocking...'}
                  </span>
                </>
              ) : (
                <>
                  <span>
                    {language === 'bn'
                      ? 'কন্টিনিউ (ভিডিও দেখুন)'
                      : language === 'hi'
                        ? 'जारी रखें (वीडियो देखें)'
                        : 'Continue to Video'}
                  </span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </div>
        ) : (
          <>
            <p className="text-sm text-zinc-300 leading-relaxed">
              {language === 'bn'
                ? 'নিচের বাটনে ক্লিক করলে সরাসরি বিজ্ঞাপনের লিংকটি ওপেন হবে। ভিডিও আনলক করতে সেই বিজ্ঞাপনের পেজে পুরো ১৫ সেকেন্ড অবস্থান করা বাধ্যতামূলক। ১৫ সেকেন্ড শেষ হলে ফিরে এসে "কন্টিনিউ" ক্লিক করলেই ভিডিও চালু হবে।'
                : language === 'hi'
                  ? 'नीचे दिए गए बटन पर क्लिक करने पर विज्ञापन लिंक सीधे खुलेगा। वीडियो अनलॉक करने के लिए उस विज्ञापन पेज पर पूरे 15 सेकंड रहना अनिवार्य है। 15 सेकंड पूरे होने पर वापस आकर "जारी रखें" क्लिक करें।'
                  : 'Click below to open the sponsored link directly. Staying on that ad page for a full 15 seconds is required — once 15 seconds complete, return here and click Continue to watch.'}
            </p>

            {prefersDirectVisit && notifPermission === 'default' && (
              <button
                type="button"
                onClick={() => void handleEnableNotifications()}
                className="w-full rounded-xl bg-zinc-900/90 hover:bg-zinc-800 border border-white/10 px-3.5 py-2.5 text-left text-xs text-zinc-300 flex items-center justify-between gap-2 transition-colors"
              >
                <span className="inline-flex items-center gap-2">
                  <Bell className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span>
                    {language === 'bn'
                      ? '১৫ সেকেন্ড শেষ হলে নোটিফিকেশন এলার্ট পেতে এখানে ট্যাপ করুন (ঐচ্ছিক)'
                      : language === 'hi'
                        ? '15 सेकंड पूरे होने पर नोटिफिकेशन अलर्ट पाने के लिए यहाँ टैप करें (वैकल्पिक)'
                        : 'Tap here to enable a 15s completion alert notification (optional)'}
                  </span>
                </span>
                <span className="text-[11px] text-amber-300 font-medium shrink-0">
                  {language === 'bn'
                    ? 'চালু করুন'
                    : language === 'hi'
                      ? 'चालू करें'
                      : 'Enable'}
                </span>
              </button>
            )}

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
                {language === 'bn'
                  ? 'বাতিল'
                  : language === 'hi'
                    ? 'रद्द करें'
                    : 'Cancel'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
}
