import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  Calculator,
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

async function ensureServiceWorkerReady(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  try {
    const existing = await navigator.serviceWorker.getRegistration('/sw.js');
    if (!existing) {
      await navigator.serviceWorker.register('/sw.js');
    }
    const readyPromise = navigator.serviceWorker.ready;
    const timeoutPromise = new Promise<null>((resolve) => {
      window.setTimeout(() => resolve(null), 1500);
    });
    const reg = await Promise.race([readyPromise, timeoutPromise]);
    return reg || (await navigator.serviceWorker.getRegistration()) || null;
  } catch {
    return null;
  }
}

async function startSwAdCountdown(
  episodeId: string,
  durationSeconds: number,
  language: string,
): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (Notification.permission !== 'granted') return false;
  const reg = await ensureServiceWorkerReady();
  const worker = reg?.active || reg?.waiting || navigator.serviceWorker?.controller;
  if (!worker) return false;
  try {
    worker.postMessage({
      type: 'START_AD_COUNTDOWN',
      episodeId,
      durationSeconds,
      language,
    });
    return true;
  } catch {
    return false;
  }
}

function cancelSwAdCountdown(episodeId: string): void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  void navigator.serviceWorker
    .getRegistration()
    .then((reg) => {
      const worker = reg?.active || navigator.serviceWorker.controller;
      if (worker) {
        worker.postMessage({ type: 'CANCEL_AD_COUNTDOWN', episodeId });
      }
    })
    .catch(() => {});
}

function showSafeBrowserNotification(
  title: string,
  body: string,
  options: { tag: string; silent?: boolean; onClick?: () => void },
): void {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  try {
    const notif = new Notification(title, {
      body,
      tag: options.tag,
      silent: Boolean(options.silent),
      requireInteraction: !options.silent,
    });
    if (options.onClick) {
      const cb = options.onClick;
      notif.onclick = () => {
        cb();
        notif.close();
      };
    }
    return;
  } catch {
    // Fallback for Android Chrome / mobile browsers requiring ServiceWorkerRegistration.showNotification
  }

  void ensureServiceWorkerReady()
    .then((reg) => {
      if (!reg) return;
      return reg.showNotification(title, {
        body,
        tag: options.tag,
        silent: Boolean(options.silent),
      });
    })
    .catch(() => {});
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
  captcha: {
    a: number;
    b: number;
  };
}

const REQUIRED_AD_WAIT_SECONDS = 25;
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

  // Step 1: Mandatory 1-click browser countdown permission before Ad button
  const [notifPermission, setNotifPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported',
  );
  const [browserTimerConfirmed, setBrowserTimerConfirmed] = useState(false);
  const [requestingPermission, setRequestingPermission] = useState(false);

  // Step 2 & 3: Direct-link 25s browser countdown -> Sum Captcha
  const [directVisitPhase, setDirectVisitPhase] = useState<'idle' | 'counting' | 'completed'>('idle');
  const [adLaunchedS2S, setAdLaunchedS2S] = useState(false);
  const [remainingSeconds, setRemainingSeconds] = useState(REQUIRED_AD_WAIT_SECONDS);
  const [isCurrentlyOnAdTab, setIsCurrentlyOnAdTab] = useState(false);
  const [captchaInput, setCaptchaInput] = useState('');
  const [captchaError, setCaptchaError] = useState<string | null>(null);
  const [verifyingDirect, setVerifyingDirect] = useState(false);
  const [earlyClosedWarning, setEarlyClosedWarning] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [unlockSucceeded, setUnlockSucceeded] = useState(false);
  const [pipActive, setPipActive] = useState(false);

  const clickedAtRef = useRef<number>(0);
  const wentToAdTabRef = useRef<boolean>(false);
  const awaySinceRef = useRef<number | null>(null);
  const accumulatedAwayMsRef = useRef<number>(0);
  const directVisitPromiseRef = useRef<Promise<DirectVisitState | null> | null>(null);
  const pipWindowRef = useRef<Window | null>(null);
  const completionAlertFiredRef = useRef<boolean>(false);
  const lastNotifiedSecRef = useRef<number>(-1);
  const swCountdownActiveRef = useRef<boolean>(false);
  const captchaInputRef = useRef<HTMLInputElement | null>(null);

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

  const countdownPermissionReady =
    notifPermission === 'granted' ||
    ((notifPermission === 'unsupported' || notifPermission === 'denied') && browserTimerConfirmed);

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
    lastNotifiedSecRef.current = -1;
    swCountdownActiveRef.current = false;
    setIsCurrentlyOnAdTab(false);
    closePipWindow();
  }, [closePipWindow]);

  const failVisitEarly = useCallback(() => {
    cancelSwAdCountdown(episode.id);
    resetAttemptTracking();
    setDirectVisit(null);
    directVisitPromiseRef.current = null;
    setDirectVisitPhase('idle');
    setRemainingSeconds(REQUIRED_AD_WAIT_SECONDS);
    setCaptchaInput('');
    setCaptchaError(null);
    setEarlyClosedWarning(
      language === 'bn'
        ? 'সতর্কবার্তা: ২৫ সেকেন্ড পূর্ণ হওয়ার আগেই আপনি বিজ্ঞাপনের পেজ থেকে ফিরে এসেছেন বা কেটে দিয়েছেন! ভিডিও আনলক হয়নি। আনলক করতে পুনরায় বিজ্ঞাপনে গিয়ে পুরো ২৫ সেকেন্ড সেখানে অবস্থান করুন।'
        : language === 'hi'
          ? 'चेतावनी: 25 सेकंड पूरे होने से पहले ही आप विज्ञापन पेज से वापस आ गए या उसे बंद कर दिया! एपिसोड अनलॉक नहीं हुआ। अनलॉक करने के लिए विज्ञापन फिर से खोलें और पूरे 25 सेकंड वहीं रहें।'
          : 'Warning: You returned or closed the ad page before the 25-second countdown finished. The episode remains locked. Reopen the ad and stay on that page for the full 25 seconds.',
    );
  }, [episode.id, language, resetAttemptTracking]);

  // 1-Click mandatory browser countdown permission handler
  const handleGrantCountdownPermission = useCallback(async () => {
    setErrorMsg(null);
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setNotifPermission('unsupported');
      setBrowserTimerConfirmed(true);
      return;
    }

    if (Notification.permission === 'granted') {
      setNotifPermission('granted');
      setBrowserTimerConfirmed(true);
      void ensureServiceWorkerReady();
      return;
    }

    if (Notification.permission === 'denied') {
      setNotifPermission('denied');
      return;
    }

    setRequestingPermission(true);
    try {
      const result = await Notification.requestPermission();
      setNotifPermission(result);
      if (result === 'granted') {
        setBrowserTimerConfirmed(true);
        await ensureServiceWorkerReady();
      }
    } catch {
      // Fallback for webviews where requestPermission throws
      setNotifPermission('unsupported');
      setBrowserTimerConfirmed(true);
    } finally {
      setRequestingPermission(false);
    }
  }, []);

  const renderPipContent = useCallback(
    (pipWin: Window, phase: 'counting' | 'completed', secsLeft: number) => {
      if (pipWin.closed) return;
      const doc = pipWin.document;

      if (!doc.getElementById('natokflix-pip-style')) {
        const styleEl = doc.createElement('style');
        styleEl.id = 'natokflix-pip-style';
        styleEl.textContent = `
          * { box-sizing: border-box; }
          html, body { margin: 0; padding: 0; background: #09090B; color: #F4F4F5; font-family: system-ui, -apple-system, sans-serif; user-select: none; }
          #natokflix-pip-root { min-height: 100vh; padding: 14px; display: flex; flex-direction: column; justify-content: space-between; gap: 10px; background: #09090B; }
          .nf-header { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
          .nf-brand { font-size: 11px; font-weight: 700; letter-spacing: 0.05em; text-transform: uppercase; color: #A1A1AA; }
          .nf-badge { padding: 3px 8px; border-radius: 6px; font-size: 12px; font-weight: 700; font-family: ui-monospace, monospace; }
          .nf-badge-wait { background: rgba(245, 158, 11, 0.18); border: 1px solid rgba(245, 158, 11, 0.45); color: #FCD34D; }
          .nf-badge-done { background: rgba(16, 185, 129, 0.18); border: 1px solid rgba(16, 185, 129, 0.45); color: #6EE7B7; }
          .nf-msg { margin: 0; font-size: 12px; line-height: 1.4; color: #E4E4E7; font-weight: 500; }
          .nf-track { width: 100%; height: 6px; border-radius: 999px; background: #27272A; overflow: hidden; }
          .nf-fill { height: 100%; transition: width 0.25s ease; }
          .nf-btn { width: 100%; padding: 8px 12px; border: 0; border-radius: 8px; background: #059669; color: #FFFFFF; font-size: 12px; font-weight: 600; cursor: pointer; }
          .nf-btn:hover { background: #10B981; }
        `;
        doc.head.appendChild(styleEl);
      }

      let root = doc.getElementById('natokflix-pip-root');
      if (!root) {
        root = doc.createElement('div');
        root.id = 'natokflix-pip-root';
        doc.body.appendChild(root);
      }

      root.replaceChildren();

      const header = doc.createElement('div');
      header.className = 'nf-header';

      const brand = doc.createElement('span');
      brand.className = 'nf-brand';
      brand.textContent = 'NatokFlix · Ad Timer';
      header.appendChild(brand);

      const badge = doc.createElement('span');
      if (phase === 'completed') {
        badge.className = 'nf-badge nf-badge-done';
        badge.textContent =
          language === 'bn' ? 'সম্পন্ন ✓' : language === 'hi' ? 'पूर्ण ✓' : 'Done ✓';
      } else {
        badge.className = 'nf-badge nf-badge-wait';
        badge.textContent = `${secsLeft}s`;
      }
      header.appendChild(badge);
      root.appendChild(header);

      const msg = doc.createElement('p');
      msg.className = 'nf-msg';
      msg.textContent =
        phase === 'completed'
          ? language === 'bn'
            ? '২৫ সেকেন্ড শেষ! এখন NatokFlix-এ ফিরে যোগফল ক্যাপচা পূরণ করুন।'
            : language === 'hi'
              ? '25 सेकंड पूरे! अब NatokFlix पर लौटकर जोड़ कैप्चा भरें।'
              : '25s complete! Return to NatokFlix to solve the sum captcha.'
          : language === 'bn'
            ? `বিজ্ঞাপন দেখুন: আর ${secsLeft} সেকেন্ড বাকি...`
            : language === 'hi'
              ? `विज्ञापन देखें: ${secsLeft} सेकंड बाकी...`
              : `Keep viewing ad: ${secsLeft}s remaining...`;
      root.appendChild(msg);

      const barTrack = doc.createElement('div');
      barTrack.className = 'nf-track';
      const barFill = doc.createElement('div');
      const pct = Math.min(
        100,
        Math.max(0, Math.round(((REQUIRED_AD_WAIT_SECONDS - secsLeft) / REQUIRED_AD_WAIT_SECONDS) * 100)),
      );
      barFill.className = 'nf-fill';
      barFill.style.background = phase === 'completed' ? '#10B981' : '#E11D48';
      barFill.style.width = `${phase === 'completed' ? 100 : pct}%`;
      barTrack.appendChild(barFill);
      root.appendChild(barTrack);

      if (phase === 'completed') {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'nf-btn';
        btn.textContent =
          language === 'bn'
            ? 'ক্যাপচা পূরণ করতে ফিরে যান'
            : language === 'hi'
              ? 'कैप्चा भरने के लिए लौटें'
              : 'Return to Solve Captcha';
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
  const handleStartDirectAdVisit = useCallback(
    (e: React.MouseEvent<HTMLAnchorElement>) => {
      if (!destinationUrl || !countdownPermissionReady) {
        e.preventDefault();
        return;
      }

      setErrorMsg(null);
      setEarlyClosedWarning(null);
      setVerifyingDirect(false);
      setDirectVisit(null);
      setCaptchaInput('');
      setCaptchaError(null);
      closePipWindow();

      clickedAtRef.current = Date.now();
      wentToAdTabRef.current = false;
      awaySinceRef.current = null;
      accumulatedAwayMsRef.current = 0;
      completionAlertFiredRef.current = false;
      lastNotifiedSecRef.current = -1;
      swCountdownActiveRef.current = false;
      setIsCurrentlyOnAdTab(false);
      setRemainingSeconds(REQUIRED_AD_WAIT_SECONDS);
      setDirectVisitPhase('counting');

      // Start background Service Worker notification countdown immediately so mobile & desktop stay updated while viewing the ad tab
      void startSwAdCountdown(episode.id, REQUIRED_AD_WAIT_SECONDS, language).then((started) => {
        swCountdownActiveRef.current = started;
      });

      // Open floating Always-On-Top Countdown Widget (Chrome/Edge Desktop Document PiP) synchronously on user click
      const pipApi = getDocumentPipApi();
      if (pipApi) {
        void pipApi
          .requestWindow({ width: 320, height: 162 })
          .then((pipWin) => {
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
            // Unsupported or blocked PiP falls back cleanly to Service Worker notifications + tab title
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
          if (!res.ok || !data.visitToken || !data.captcha) {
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
    },
    [
      closePipWindow,
      countdownPermissionReady,
      destinationUrl,
      episode.dramaId,
      episode.id,
      renderPipContent,
      resetAttemptTracking,
      viewerSessionKey,
    ],
  );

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

      // If user returned to NatokFlix after visiting the ad tab briefly (< 25s), fail immediately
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

    evaluateState(false);
    const immediateCheck = window.setTimeout(() => {
      evaluateState(false);
    }, 80);

    const timer = window.setInterval(() => {
      evaluateState(false);
    }, 250);

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityOrBlur);
      window.removeEventListener('blur', onVisibilityOrBlur);
      window.removeEventListener('focus', onFocus);
      window.clearTimeout(immediateCheck);
      window.clearInterval(timer);
    };
  }, [directVisitPhase, failVisitEarly]);

  // Sync floating PiP window, live browser notification countdown, and completion alert
  useEffect(() => {
    const pipWin = pipWindowRef.current;
    if (pipWin && !pipWin.closed && (directVisitPhase === 'counting' || directVisitPhase === 'completed')) {
      renderPipContent(pipWin, directVisitPhase, remainingSeconds);
    }

    // Fallback page-driven notification countdown when Service Worker is unavailable
    if (
      directVisitPhase === 'counting' &&
      isCurrentlyOnAdTab &&
      !swCountdownActiveRef.current &&
      remainingSeconds > 0 &&
      lastNotifiedSecRef.current !== remainingSeconds
    ) {
      const isInitialNotif = lastNotifiedSecRef.current === -1;
      lastNotifiedSecRef.current = remainingSeconds;
      showSafeBrowserNotification(
        language === 'bn'
          ? `⏳ বিজ্ঞাপন চলছে: ${remainingSeconds} সেকেন্ড বাকি`
          : language === 'hi'
            ? `⏳ विज्ञापन चल रहा है: ${remainingSeconds} सेकंड बाकी`
            : `⏳ Ad Countdown: ${remainingSeconds}s remaining`,
        language === 'bn'
          ? 'ক্যাপচা পেতে বিজ্ঞাপনের পেজেই অবস্থান করুন...'
          : language === 'hi'
            ? 'कैप्चा पाने के लिए विज्ञापन पेज पर बने रहें...'
            : 'Stay on the ad page until countdown finishes...',
        {
          tag: `natokflix-ad-countdown-${episode.id}`,
          silent: !isInitialNotif,
        },
      );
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
      if (!swCountdownActiveRef.current) {
        showSafeBrowserNotification(
          language === 'bn'
            ? '✓ ২৫ সেকেন্ড শেষ! ক্যাপচা পূরণ করুন'
            : language === 'hi'
              ? '✓ 25 सेकंड पूरे! कैप्चा भरें'
              : '✓ 25s Complete! Solve Captcha',
          language === 'bn'
            ? 'এখানে ট্যাপ করে ফিরে যান এবং যোগফল ক্যাপচা পূরণ করে ভিডিও দেখুন।'
            : language === 'hi'
              ? 'यहाँ टैप करके वापस जाएं और जोड़ कैप्चा भरकर वीडियो देखें।'
              : 'Tap to return and solve the sum captcha to unlock your episode.',
          {
            tag: `natokflix-ad-countdown-${episode.id}`,
            silent: false,
            onClick: () => {
              window.focus();
            },
          },
        );
      }
    }
  }, [
    directVisitPhase,
    episode.id,
    isCurrentlyOnAdTab,
    language,
    remainingSeconds,
    renderPipContent,
  ]);

  // Focus the sum captcha input automatically once 25 seconds finish
  useEffect(() => {
    if (directVisitPhase === 'completed') {
      window.setTimeout(() => {
        captchaInputRef.current?.focus();
      }, 120);
    }
  }, [directVisitPhase]);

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
          ? '✓ ২৫ সেকেন্ড শেষ — ক্যাপচা পূরণ করুন'
          : language === 'hi'
            ? '✓ 25 सेकंड पूरे — कैप्चा भरें'
            : '✓ 25s Complete — Solve Captcha';
    }
  }, [directVisitPhase, language, remainingSeconds]);

  useEffect(() => {
    return () => {
      if (typeof document !== 'undefined' && originalTitleRef.current !== null) {
        document.title = originalTitleRef.current;
        originalTitleRef.current = null;
      }
      cancelSwAdCountdown(episode.id);
      closePipWindow();
    };
  }, [closePipWindow, episode.id]);

  const handleSubmitCaptchaAndUnlock = useCallback(
    async (e?: React.FormEvent) => {
      if (e) e.preventDefault();
      if (directVisitPhase !== 'completed' || verifyingDirect || unlockSucceeded) return;

      const trimmed = captchaInput.trim();
      const parsedAnswer = trimmed !== '' ? Number(trimmed) : NaN;
      if (!Number.isInteger(parsedAnswer)) {
        setCaptchaError(
          language === 'bn'
            ? 'অনুগ্রহ করে সঠিক যোগফল সংখ্যাটি লিখুন।'
            : language === 'hi'
              ? 'कृपया सही जोड़ संख्या दर्ज करें।'
              : 'Please enter the sum as a whole number.',
        );
        captchaInputRef.current?.focus();
        return;
      }

      setVerifyingDirect(true);
      setCaptchaError(null);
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
            captchaAnswer: parsedAnswer,
          }),
        });
        const data = (await res.json()) as {
          unlocked?: boolean;
          tokenJti?: string;
          verifiedProvider?: string;
          remainingMs?: number;
          captchaInvalid?: boolean;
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

        if (res.status === 400 && data.captchaInvalid) {
          setCaptchaError(
            language === 'bn'
              ? 'যোগফলটি সঠিক হয়নি। অনুগ্রহ করে আবার হিসাব করে লিখুন।'
              : language === 'hi'
                ? 'जोड़ सही नहीं है। कृपया सही उत्तर लिखें।'
                : 'Incorrect sum. Please check the addition and try again.',
          );
          setCaptchaInput('');
          captchaInputRef.current?.focus();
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

        cancelSwAdCountdown(episode.id);
        closePipWindow();
        setUnlockSucceeded(true);
        onUnlocked();
      } catch (err) {
        setDirectVisitPhase('idle');
        resetAttemptTracking();
        setErrorMsg(err instanceof Error ? err.message : 'Unable to unlock episode.');
      } finally {
        setVerifyingDirect(false);
      }
    },
    [
      campaign?.id,
      captchaInput,
      closePipWindow,
      directVisit,
      directVisitPhase,
      episode.dramaId,
      episode.id,
      language,
      markEpisodeUnlocked,
      onUnlocked,
      resetAttemptTracking,
      unlockSucceeded,
      verifyingDirect,
      viewerSessionKey,
    ],
  );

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
                <Calculator className="w-5 h-5 text-emerald-400" />
              ) : (
                <Lock className="w-5 h-5 text-amber-400" />
              )}
            </div>
            <div>
              <h2 id="unlock-modal-title" className="text-lg font-semibold text-white">
                {directVisitPhase === 'completed'
                  ? language === 'bn'
                    ? 'যোগফল ক্যাপচা পূরণ করুন'
                    : language === 'hi'
                      ? 'जोड़ कैप्चा पूरा करें'
                      : 'Solve Addition Captcha'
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

        {/* Red Warning Banner when visitor returned / closed ad before 25s */}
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
                    ? 'ব্রাউজারে ২৫ সেকেন্ড কাউন্টডাউন চলছে — শেষ হলেই যোগফল ক্যাপচা আসবে...'
                    : language === 'hi'
                      ? 'ब्राउज़र में 25 सेकंड काउंटडाउन चल रहा है — पूरा होते ही जोड़ कैप्चा आएगा...'
                      : 'Browser countdown running — the sum captcha will appear once 25s finish...'
                  : language === 'bn'
                    ? 'বিজ্ঞাপনের পেজটি নতুন ট্যাবে খুলেছে। টাইমার চালু রাখতে ও যোগফল ক্যাপচা পেতে পুরো ২৫ সেকেন্ড ওই বিজ্ঞাপনের পেজেই থাকুন — ২৫ সেকেন্ডের আগে ফিরে এলে আনলক হবে না।'
                    : language === 'hi'
                      ? 'विज्ञापन नए टैब में खुला है। जोड़ कैप्चा पाने के लिए पूरे 25 सेकंड उसी विज्ञापन पेज पर बने रहें — 25 सेकंड से पहले वापस आने पर अनलॉक रद्द हो जाएगा।'
                      : 'The ad opened in a new tab. Stay on that ad page for the full 25 seconds to unlock the addition captcha — returning early cancels unlock.'}
              </p>

              {pipActive && (
                <p className="text-[11px] text-emerald-300">
                  {language === 'bn'
                    ? 'ফ্লোটিং ব্রাউজার টাইমার চালু আছে।'
                    : language === 'hi'
                      ? 'फ्लोटिंग ब्राउज़र टाइमर सक्रिय है।'
                      : 'Floating browser timer window is active.'}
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
          <form onSubmit={handleSubmitCaptchaAndUnlock} className="space-y-4">
            <div className="rounded-2xl bg-emerald-500/10 border border-emerald-500/35 p-4 space-y-1.5">
              <div className="flex items-center gap-2 text-emerald-300 text-sm font-semibold">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  {language === 'bn'
                    ? '২৫ সেকেন্ড দেখা সম্পন্ন হয়েছে!'
                    : language === 'hi'
                      ? '25 सेकंड का विज्ञापन पूरा हो गया है!'
                      : '25-second ad visit verified!'}
                </span>
              </div>
              <p className="text-xs text-zinc-300 leading-relaxed">
                {language === 'bn'
                  ? 'ভিডিও আনলক করতে নিচের যোগফল ক্যাপচাটি পূরণ করুন।'
                  : language === 'hi'
                    ? 'वीडियो अनलॉक करने के लिए नीचे दिया गया जोड़ कैप्चा भरें।'
                    : 'Solve the quick addition captcha below to unlock and watch the video.'}
              </p>
            </div>

            {directVisit?.captcha ? (
              <div className="rounded-2xl bg-[#09090B] border border-white/15 p-5 space-y-4">
                <div className="flex items-center justify-between gap-2 text-xs text-zinc-400">
                  <span className="inline-flex items-center gap-1.5 font-medium text-zinc-200">
                    <Calculator className="w-4 h-4 text-rose-400" />
                    <span>
                      {language === 'bn'
                        ? 'যোগফল ক্যাপচা'
                        : language === 'hi'
                          ? 'जोड़ कैप्चा'
                          : 'Sum Captcha'}
                    </span>
                  </span>
                  <span className="text-[11px] text-zinc-500">
                    {language === 'bn'
                      ? 'সঠিক যোগফল লিখুন'
                      : language === 'hi'
                        ? 'सही उत्तर लिखें'
                        : 'Enter total'}
                  </span>
                </div>

                <div className="flex items-center justify-center gap-3 py-2">
                  <div className="px-4 py-2.5 rounded-xl bg-[#141418] border border-white/10 text-xl sm:text-2xl font-bold text-white font-mono-tabular tracking-wide">
                    {directVisit.captcha.a} + {directVisit.captcha.b} =
                  </div>
                  <input
                    ref={captchaInputRef}
                    type="number"
                    inputMode="numeric"
                    required
                    value={captchaInput}
                    onChange={(e) => {
                      setCaptchaInput(e.target.value);
                      if (captchaError) setCaptchaError(null);
                    }}
                    placeholder="?"
                    aria-label="Sum captcha answer"
                    className="w-24 h-12 px-3 rounded-xl bg-[#141418] border border-rose-500/40 focus:border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-500/40 text-center text-xl font-bold text-white font-mono-tabular"
                  />
                </div>

                {captchaError && (
                  <p
                    role="alert"
                    className="text-xs text-red-300 bg-red-500/15 border border-red-500/40 rounded-lg px-3 py-2 text-center font-medium"
                  >
                    {captchaError}
                  </p>
                )}
              </div>
            ) : (
              <div className="rounded-2xl bg-[#09090B] border border-white/10 p-5 flex items-center justify-center gap-2 text-xs text-zinc-300">
                <Loader2 className="w-4 h-4 animate-spin text-rose-400" />
                <span>
                  {language === 'bn'
                    ? 'ক্যাপচা লোড হচ্ছে...'
                    : language === 'hi'
                      ? 'कैप्चा लोड हो रहा है...'
                      : 'Loading captcha...'}
                </span>
              </div>
            )}

            <button
              type="submit"
              disabled={verifyingDirect || !directVisit?.captcha}
              className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-sm sm:text-base font-semibold inline-flex items-center justify-center gap-2 transition-colors shadow-lg"
            >
              {verifyingDirect ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>
                    {language === 'bn'
                      ? 'যাচাই ও আনলক হচ্ছে...'
                      : language === 'hi'
                        ? 'सत्यापित और अनलॉक हो रहा है...'
                        : 'Verifying & Unlocking...'}
                  </span>
                </>
              ) : (
                <>
                  <span>
                    {language === 'bn'
                      ? 'ভেরিফাই ও ভিডিও আনলক করুন'
                      : language === 'hi'
                        ? 'सत्यापित करें और वीडियो देखें'
                        : 'Verify Sum & Unlock Video'}
                  </span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>
        ) : (
          <>
            <p className="text-sm text-zinc-300 leading-relaxed">
              {language === 'bn'
                ? 'ভিডিও আনলক করতে প্রথমে ১ ক্লিকে ব্রাউজার কাউন্টডাউন পারমিশন চালু করুন, এরপর বিজ্ঞাপনের লিংকে গিয়ে পুরো ২৫ সেকেন্ড থাকুন। ২৫ সেকেন্ড পর একটি যোগফল ক্যাপচা আসবে—সেটি পূরণ করলেই ভিডিও চালু হবে।'
                : language === 'hi'
                  ? 'वीडियो अनलॉक करने के लिए पहले 1 क्लिक में ब्राउज़र काउंटडाउन परमिशन चालू करें, फिर विज्ञापन लिंक पर पूरे 25 सेकंड रुकें। 25 सेकंड बाद एक जोड़ कैप्चा आएगा—उसे भरते ही वीडियो चल जाएगा।'
                  : 'First enable browser countdown permission in 1 click, then open the sponsored ad and stay for 25 seconds. After 25 seconds, solve the sum captcha to unlock the video.'}
            </p>

            {/* Step 1: Mandatory 1-Click Browser Countdown Permission */}
            {prefersDirectVisit && destinationUrl && (
              <div
                className={`rounded-2xl border p-4 space-y-3 ${
                  countdownPermissionReady
                    ? 'bg-emerald-500/10 border-emerald-500/35'
                    : 'bg-amber-500/10 border-amber-500/40'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    {countdownPermissionReady ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    ) : (
                      <Bell className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    )}
                    <div className="space-y-1">
                      <p
                        className={`text-xs sm:text-sm font-semibold ${
                          countdownPermissionReady ? 'text-emerald-200' : 'text-amber-200'
                        }`}
                      >
                        {countdownPermissionReady
                          ? language === 'bn'
                            ? 'ধাপ ১: ব্রাউজার কাউন্টডাউন পারমিশন চালু আছে ✓'
                            : language === 'hi'
                              ? 'चरण 1: ब्राउज़र काउंटडाउन परमिशन चालू है ✓'
                              : 'Step 1: Browser Countdown Permission Enabled ✓'
                          : language === 'bn'
                            ? 'ধাপ ১: ব্রাউজার কাউন্টডাউন পারমিশন দিন (বাধ্যতামূলক)'
                            : language === 'hi'
                              ? 'चरण 1: ब्राउज़र काउंटडाउन परमिशन दें (अनिवार्य)'
                              : 'Step 1: Allow Browser Countdown (Required)'}
                      </p>
                      <p className="text-xs text-zinc-300 leading-relaxed">
                        {countdownPermissionReady
                          ? language === 'bn'
                            ? 'এখন নিচের "স্পন্সরড বিজ্ঞাপন দেখুন" বাটনে ক্লিক করে ২৫ সেকেন্ড অপেক্ষা করুন।'
                            : language === 'hi'
                              ? 'अब नीचे "स्पॉन्सर्ड विज्ञापन देखें" पर क्लिक करें और 25 सेकंड प्रतीक्षा करें।'
                              : 'Now click Open Sponsored Ad below and stay on that page for 25 seconds.'
                          : notifPermission === 'denied'
                            ? language === 'bn'
                              ? 'ব্রাউজারে নোটিফিকেশন ব্লক করা আছে। ব্রাউজার অ্যাড্রেস বারের লক আইকন থেকে Notifications -> Allow দিন, অথবা নিচের ১-ক্লিক বাটনে ব্রাউজার টাইমার নিশ্চিত করুন।'
                              : language === 'hi'
                                ? 'ब्राउज़र में नोटिफिकेशन ब्लॉक है। एड्रेस बार के लॉक आइकन से Notifications -> Allow करें, या नीचे 1-क्लिक से ब्राउज़र टाइमर चालू करें।'
                                : 'Browser notifications are blocked. Allow Notifications in site settings, or confirm browser tab timer below.'
                            : language === 'bn'
                              ? 'বিজ্ঞাপনের পেজে থাকাকালীন ব্রাউজারে ২৫ সেকেন্ড কাউন্টডাউন দেখার জন্য ১ ক্লিকে পারমিশন চালু করুন।'
                              : language === 'hi'
                                ? 'विज्ञापन पेज पर रहते हुए ब्राउज़र में 25 सेकंड काउंटडाउन देखने के लिए 1 क्लिक में परमिशन चालू करें।'
                                : 'Enable 1-click permission to display the 25-second countdown in your browser while viewing the ad.'}
                      </p>
                    </div>
                  </div>
                </div>

                {!countdownPermissionReady && (
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    {notifPermission === 'denied' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            if (typeof window !== 'undefined' && 'Notification' in window) {
                              setNotifPermission(Notification.permission);
                              if (Notification.permission === 'granted') {
                                setBrowserTimerConfirmed(true);
                              }
                            }
                          }}
                          className="min-h-[40px] px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/15 text-zinc-100 text-xs font-semibold transition-colors"
                        >
                          {language === 'bn'
                            ? 'পারমিশন পুনরায় চেক করুন'
                            : language === 'hi'
                              ? 'परमिशन फिर से जांचें'
                              : 'Re-check Permission'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setBrowserTimerConfirmed(true)}
                          className="flex-1 min-h-[40px] px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-black text-xs sm:text-sm font-semibold transition-colors"
                        >
                          {language === 'bn'
                            ? '১ ক্লিকে ব্রাউজার ট্যাব কাউন্টডাউন চালু করুন'
                            : language === 'hi'
                              ? '1 क्लिक में ब्राउज़र टैब काउंटडाउन चालू करें'
                              : 'Enable Browser Tab Countdown (1 Click)'}
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={requestingPermission}
                        onClick={() => void handleGrantCountdownPermission()}
                        className="w-full min-h-[42px] px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-black text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors shadow"
                      >
                        <Bell className="w-4 h-4 shrink-0" />
                        <span>
                          {requestingPermission
                            ? language === 'bn'
                              ? 'পারমিশন চাওয়া হচ্ছে...'
                              : language === 'hi'
                                ? 'परमिशन माँगी जा रही है...'
                                : 'Requesting Permission...'
                            : language === 'bn'
                              ? '১ ক্লিকে ব্রাউজার কাউন্টডাউন পারমিশন দিন'
                              : language === 'hi'
                                ? '1 क्लिक में ब्राउज़र काउंटडाउन परमिशन दें'
                                : 'Allow Browser Countdown (1 Click)'}
                        </span>
                      </button>
                    )}
                  </div>
                )}
              </div>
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
                countdownPermissionReady ? (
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
                ) : (
                  <button
                    type="button"
                    disabled
                    aria-disabled="true"
                    className="flex-1 min-h-[44px] px-5 py-2.5 rounded-xl bg-zinc-800 border border-white/10 text-zinc-400 text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-not-allowed opacity-75"
                  >
                    <Lock className="w-4 h-4 shrink-0" />
                    <span>
                      {language === 'bn'
                        ? 'আগে ধাপ ১-এ কাউন্টডাউন পারমিশন দিন'
                        : language === 'hi'
                          ? 'पहले चरण 1 में काउंटडाउन परमिशन दें'
                          : 'Allow Countdown Permission First'}
                    </span>
                  </button>
                )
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
