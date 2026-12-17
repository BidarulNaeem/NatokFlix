import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  ExternalLink,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  PlayCircle,
  RectangleHorizontal,
  Repeat,
  ShieldAlert,
  SkipForward,
  Smartphone,
} from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import {
  resolveBloggerPlayerPublic,
  resolveOdyseeMetadataPublic,
  type BloggerPlayerResolutionDTO,
} from '../lib/firestoreService';
import { t } from '../lib/i18n';
import {
  extractOdyseeEmbedUrl,
  extractYouTubeVideoId,
  formatDuration,
  isVimeoEmbedUrl,
  resolveEpisodeEmbed,
} from '../lib/validation';
import type { Episode } from '../types/drama';

interface YTPlayerInstance {
  getCurrentTime?: () => number;
  getDuration?: () => number;
  playVideo?: () => void;
  destroy?: () => void;
}

declare global {
  interface Window {
    YT?: {
      Player: new (
        elementId: string,
        options: {
          width?: string | number;
          height?: string | number;
          videoId: string;
          host?: string;
          playerVars?: Record<string, number | string>;
          events?: {
            onReady?: (event: { target: YTPlayerInstance }) => void;
            onStateChange?: (event: { data: number; target: YTPlayerInstance }) => void;
          };
        },
      ) => YTPlayerInstance;
      PlayerState?: {
        ENDED: number;
        PLAYING: number;
        PAUSED: number;
      };
    };
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytApiPromise: Promise<void> | null = null;

function ensureYouTubeIframeApi(): Promise<boolean> {
  if (window.YT && window.YT.Player) {
    return Promise.resolve(true);
  }
  if (ytApiPromise) {
    return ytApiPromise.then(() => Boolean(window.YT && window.YT.Player));
  }
  ytApiPromise = new Promise<void>((resolve) => {
    const timer = window.setTimeout(() => {
      resolve();
    }, 4000);
    const prevReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      window.clearTimeout(timer);
      if (prevReady) prevReady();
      resolve();
    };
    const existingScript = document.querySelector(
      'script[src="https://www.youtube.com/iframe_api"]',
    );
    if (!existingScript) {
      const tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      tag.async = true;
      tag.onerror = () => {
        window.clearTimeout(timer);
        resolve();
      };
      document.head.appendChild(tag);
    }
  });
  return ytApiPromise.then(() => Boolean(window.YT && window.YT.Player));
}

function buildAutoPlayEmbedUrl(rawUrl: string, isVimeo: boolean, autoPlay: boolean): string {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    if (isVimeo) {
      if (!parsed.searchParams.has('api')) {
        parsed.searchParams.set('api', '1');
      }
      if (autoPlay) {
        parsed.searchParams.set('autoplay', '1');
      }
      return parsed.toString();
    }
    if (autoPlay) {
      if (extractOdyseeEmbedUrl(rawUrl) || host === 'iframe.mediadelivery.net') {
        parsed.searchParams.set('autoplay', 'true');
      } else if (
        host.includes('dailymotion.com') ||
        host === 'iframe.videodelivery.net' ||
        host === 'stream.mux.com' ||
        host === 'streamable.com'
      ) {
        parsed.searchParams.set('autoplay', '1');
      }
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

export function EpisodeEmbedPlayer({
  episode,
  isLocked,
  hasNextEpisode = false,
  autoNextEnabled = true,
  onToggleAutoNext,
  autoPlayOnLoad = false,
  onRequestUnlock,
  onEpisodeEnded,
}: {
  episode: Episode;
  isLocked: boolean;
  hasNextEpisode?: boolean;
  autoNextEnabled?: boolean;
  onToggleAutoNext?: () => void;
  autoPlayOnLoad?: boolean;
  onRequestUnlock: () => void;
  onEpisodeEnded: () => void;
}) {
  const { language } = useApp();
  const uniqueId = useId().replace(/:/g, '');
  const containerId = `yt-player-${uniqueId}`;
  const ytPlayerRef = useRef<YTPlayerInstance | null>(null);
  const vimeoIframeRef = useRef<HTMLIFrameElement | null>(null);
  const playerStageRef = useRef<HTMLDivElement | null>(null);
  const endedCallbackRef = useRef(onEpisodeEnded);
  endedCallbackRef.current = onEpisodeEnded;
  const autoNextEnabledRef = useRef(autoNextEnabled);
  autoNextEnabledRef.current = autoNextEnabled;
  const endedFiredForEpisodeRef = useRef<string | null>(null);

  const [currentSeconds, setCurrentSeconds] = useState(0);
  const [totalSeconds, setTotalSeconds] = useState(episode.durationSeconds || 0);
  const [ytApiUnavailable, setYtApiUnavailable] = useState(false);
  const [aspectMode, setAspectMode] = useState<'portrait' | 'landscape'>('portrait');
  const [isNativeFullscreen, setIsNativeFullscreen] = useState(false);
  const [isViewportFullscreen, setIsViewportFullscreen] = useState(false);
  const [blackoutActive, setBlackoutActive] = useState(false);
  const [watchTimerActive, setWatchTimerActive] = useState(false);
  const [watchTimerPaused, setWatchTimerPaused] = useState(false);
  const [watchElapsedSeconds, setWatchElapsedSeconds] = useState(0);
  const [iframeEndedSupported, setIframeEndedSupported] = useState(false);
  const [resolvedOdyseeDuration, setResolvedOdyseeDuration] = useState<number | null>(null);
  const iframeLoadTimerRef = useRef<number | null>(null);

  const directEmbed = resolveEpisodeEmbed(episode);
  const bloggerPostUrl = directEmbed ? '' : (episode.bloggerPostUrl || '').trim();
  const [bloggerResolving, setBloggerResolving] = useState(false);
  const [bloggerResolution, setBloggerResolution] = useState<BloggerPlayerResolutionDTO | null>(
    null,
  );

  const isFullscreen = isNativeFullscreen || isViewportFullscreen;

  useEffect(() => {
    const onFullscreenChange = () => {
      const doc = document as Document & { webkitFullscreenElement?: Element | null };
      const fsEl = document.fullscreenElement || doc.webkitFullscreenElement || null;
      setIsNativeFullscreen(Boolean(fsEl));
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('webkitfullscreenchange', onFullscreenChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', onFullscreenChange);
    };
  }, []);

  useEffect(() => {
    if (!isViewportFullscreen) return;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    const prevBodyOverflow = document.body.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsViewportFullscreen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.documentElement.style.overflow = prevHtmlOverflow;
      document.body.style.overflow = prevBodyOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isViewportFullscreen]);

  const handleToggleFullscreen = useCallback(async () => {
    if (isFullscreen) {
      if (isNativeFullscreen) {
        const doc = document as Document & { webkitExitFullscreen?: () => Promise<void> | void };
        try {
          if (document.exitFullscreen) {
            await document.exitFullscreen();
          } else if (doc.webkitExitFullscreen) {
            await doc.webkitExitFullscreen();
          }
        } catch {
          // Ignore exit fullscreen error
        }
      }
      setIsViewportFullscreen(false);
      return;
    }

    const el = playerStageRef.current as
      | (HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> | void })
      | null;
    if (el) {
      try {
        if (el.requestFullscreen) {
          await el.requestFullscreen();
          return;
        }
        if (el.webkitRequestFullscreen) {
          await el.webkitRequestFullscreen();
          return;
        }
      } catch {
        // Fallback to full-viewport cinema mode on iOS / restricted webviews
      }
    }
    setIsViewportFullscreen(true);
  }, [isFullscreen, isNativeFullscreen]);

  // Reset blackout and exit fullscreen cleanly if the newly selected episode is locked
  useEffect(() => {
    setBlackoutActive(false);
    endedFiredForEpisodeRef.current = null;
  }, [episode.id]);

  useEffect(() => {
    if (!isLocked) return;
    setIsViewportFullscreen(false);
    if (isNativeFullscreen) {
      const doc = document as Document & { webkitExitFullscreen?: () => Promise<void> | void };
      try {
        if (document.exitFullscreen) {
          void document.exitFullscreen();
        } else if (doc.webkitExitFullscreen) {
          void doc.webkitExitFullscreen();
        }
      } catch {
        // Ignore fullscreen exit errors
      }
    }
  }, [isLocked, isNativeFullscreen]);

  const triggerEpisodeEnded = useCallback(() => {
    if (!autoNextEnabledRef.current) return;
    if (endedFiredForEpisodeRef.current === episode.id) return;
    endedFiredForEpisodeRef.current = episode.id;
    endedCallbackRef.current();
  }, [episode.id]);

  // Web anti-capture blackout shield on tab switch, app switch, focus loss outside iframe, or screenshot hotkeys
  useEffect(() => {
    if (isLocked) {
      setBlackoutActive(false);
      return;
    }

    let blurTimer: number | null = null;

    const triggerBlackout = () => {
      setBlackoutActive(true);
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        triggerBlackout();
      }
    };

    const onPageHide = () => {
      triggerBlackout();
    };

    const onWindowBlur = () => {
      if (blurTimer) window.clearTimeout(blurTimer);
      blurTimer = window.setTimeout(() => {
        if (document.hidden) {
          triggerBlackout();
          return;
        }
        const activeEl = document.activeElement;
        const ytHolder = document.getElementById(containerId);
        const tappedInsidePlayerIframe =
          activeEl === vimeoIframeRef.current ||
          (activeEl instanceof HTMLIFrameElement &&
            (ytHolder?.contains(activeEl) || playerStageRef.current?.contains(activeEl)));
        if (tappedInsidePlayerIframe) {
          setWatchTimerActive(true);
          setWatchTimerPaused(false);
          return;
        }
        if (!document.hasFocus()) {
          triggerBlackout();
        }
      }, 60);
    };

    const onKeyDetect = (e: KeyboardEvent) => {
      const keyLower = e.key.toLowerCase();
      const isPrintScreen = e.key === 'PrintScreen' || keyLower === 'printscreen';
      const isPrintShortcut = (e.ctrlKey || e.metaKey) && keyLower === 'p';
      const isSnipShortcut =
        (e.ctrlKey || e.metaKey) && e.shiftKey && ['s', '3', '4', '5'].includes(keyLower);

      if (isPrintScreen || isPrintShortcut || isSnipShortcut) {
        e.preventDefault();
        triggerBlackout();
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('blur', onWindowBlur);
    window.addEventListener('keydown', onKeyDetect);
    window.addEventListener('keyup', onKeyDetect);

    return () => {
      if (blurTimer) window.clearTimeout(blurTimer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('blur', onWindowBlur);
      window.removeEventListener('keydown', onKeyDetect);
      window.removeEventListener('keyup', onKeyDetect);
    };
  }, [containerId, isLocked]);

  // Resolve Blogger post video cleanly on the server only for legacy Blogger episodes
  useEffect(() => {
    if (isLocked || !bloggerPostUrl) {
      setBloggerResolving(false);
      setBloggerResolution(null);
      return;
    }

    let cancelled = false;
    setBloggerResolving(true);
    setBloggerResolution(null);

    void resolveBloggerPlayerPublic(bloggerPostUrl, episode.id)
      .then((res) => {
        if (!cancelled) {
          setBloggerResolution(res);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setBloggerResolving(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [bloggerPostUrl, episode.id, isLocked]);

  // Determine effective embed URL (direct YouTube/embed source first, or legacy Blogger post iframe)
  const effectiveIframeUrl = bloggerPostUrl
    ? bloggerResolution && bloggerResolution.mode === 'post_iframe'
      ? bloggerResolution.playerUrl || bloggerPostUrl
      : ''
    : directEmbed?.embedUrl || '';

  const youtubeVideoId =
    !bloggerPostUrl && effectiveIframeUrl ? extractYouTubeVideoId(effectiveIframeUrl) : null;
  const isVimeo = Boolean(!bloggerPostUrl && effectiveIframeUrl && isVimeoEmbedUrl(effectiveIframeUrl));
  const isOdysee = Boolean(
    !bloggerPostUrl && effectiveIframeUrl && extractOdyseeEmbedUrl(effectiveIframeUrl),
  );
  const progressStorageKey = `natokflix_progress_${episode.id}`;

  useEffect(() => {
    setCurrentSeconds(0);
    setTotalSeconds(episode.durationSeconds || 0);
    setYtApiUnavailable(false);
    setWatchElapsedSeconds(0);
    setWatchTimerPaused(false);
    setIframeEndedSupported(false);
    setResolvedOdyseeDuration(null);
    setWatchTimerActive(Boolean(autoPlayOnLoad && !isLocked));
    if (iframeLoadTimerRef.current) {
      window.clearTimeout(iframeLoadTimerRef.current);
      iframeLoadTimerRef.current = null;
    }
  }, [autoPlayOnLoad, episode.durationSeconds, episode.id, isLocked]);

  // Fetch exact video duration directly from Odysee API so auto-next always matches real length
  useEffect(() => {
    if (isLocked || !isOdysee || !effectiveIframeUrl) return;
    let cancelled = false;
    void resolveOdyseeMetadataPublic(effectiveIframeUrl).then((meta) => {
      if (cancelled || !meta.ok || !meta.durationSeconds) return;
      setResolvedOdyseeDuration(meta.durationSeconds);
      setTotalSeconds(meta.durationSeconds);
    });
    return () => {
      cancelled = true;
    };
  }, [effectiveIframeUrl, isLocked, isOdysee]);

  // YouTube IFrame API (with automatic direct-iframe fallback if API script is blocked)
  useEffect(() => {
    if (isLocked || !youtubeVideoId) {
      return;
    }

    let isCancelled = false;
    let progressTimer: number | null = null;

    const savedPos = Number(localStorage.getItem(progressStorageKey) || '0');
    const startSeconds = Number.isFinite(savedPos) && savedPos > 5 ? Math.floor(savedPos) : 0;

    void ensureYouTubeIframeApi().then((ready) => {
      if (isCancelled) return;
      if (!ready || !window.YT?.Player) {
        setYtApiUnavailable(true);
        return;
      }

      if (ytPlayerRef.current?.destroy) {
        ytPlayerRef.current.destroy();
      }

      ytPlayerRef.current = new window.YT.Player(containerId, {
        width: '100%',
        height: '100%',
        videoId: youtubeVideoId,
        host: 'https://www.youtube-nocookie.com',
        playerVars: {
          autoplay: autoPlayOnLoad ? 1 : 0,
          rel: 0,
          modestbranding: 1,
          playsinline: 1,
          start: startSeconds,
        },
        events: {
          onReady: (event) => {
            const dur = event.target.getDuration?.() || episode.durationSeconds || 0;
            if (dur > 0) setTotalSeconds(Math.floor(dur));
            if (autoPlayOnLoad) {
              event.target.playVideo?.();
            }
          },
          onStateChange: (event) => {
            const playingState = window.YT?.PlayerState?.PLAYING ?? 1;
            const endedState = window.YT?.PlayerState?.ENDED ?? 0;

            if (event.data === playingState) {
              if (progressTimer) window.clearInterval(progressTimer);
              progressTimer = window.setInterval(() => {
                const pos = event.target.getCurrentTime?.() || 0;
                const dur = event.target.getDuration?.() || 0;
                setCurrentSeconds(Math.floor(pos));
                if (dur > 0) setTotalSeconds(Math.floor(dur));
                if (pos > 0) {
                  localStorage.setItem(progressStorageKey, String(Math.floor(pos)));
                }
              }, 2000);
            } else if (progressTimer) {
              window.clearInterval(progressTimer);
              progressTimer = null;
            }

            if (event.data === endedState) {
              localStorage.removeItem(progressStorageKey);
              triggerEpisodeEnded();
            }
          },
        },
      });
    });

    return () => {
      isCancelled = true;
      if (progressTimer) window.clearInterval(progressTimer);
      if (ytPlayerRef.current?.destroy) {
        ytPlayerRef.current.destroy();
        ytPlayerRef.current = null;
      }
    };
  }, [
    autoPlayOnLoad,
    containerId,
    episode.durationSeconds,
    isLocked,
    progressStorageKey,
    triggerEpisodeEnded,
    youtubeVideoId,
  ]);

  // Multi-provider iframe postMessage listener (Vimeo, Dailymotion, Bunny, Cloudflare, Streamable, Odysee)
  useEffect(() => {
    if (isLocked || !effectiveIframeUrl) {
      return;
    }

    const trustedOrigins = [
      'vimeo.com',
      'odysee.com',
      'dailymotion.com',
      'mediadelivery.net',
      'videodelivery.net',
      'streamable.com',
      'wistia.com',
      'wistia.net',
      'twitch.tv',
      'mux.com',
    ];

    const handleMessage = (event: MessageEvent) => {
      const originLower = (event.origin || '').toLowerCase();
      if (!trustedOrigins.some((domain) => originLower.includes(domain))) return;

      try {
        const raw = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
        if (!raw || typeof raw !== 'object') return;
        const payload = raw as {
          event?: string;
          type?: string;
          method?: string;
          data?: { seconds?: number; currentTime?: number; duration?: number };
          seconds?: number;
          duration?: number;
        };

        const evtName = String(payload.event || payload.type || '').toLowerCase();

        if (isVimeo && evtName === 'ready') {
          setIframeEndedSupported(true);
          const targetWindow = vimeoIframeRef.current?.contentWindow;
          targetWindow?.postMessage(
            JSON.stringify({ method: 'addEventListener', value: 'finish' }),
            '*',
          );
          targetWindow?.postMessage(
            JSON.stringify({ method: 'addEventListener', value: 'playProgress' }),
            '*',
          );
          if (autoPlayOnLoad) {
            targetWindow?.postMessage(JSON.stringify({ method: 'play' }), '*');
          }
          return;
        }

        if (evtName === 'play' || evtName === 'playing') {
          setWatchTimerActive(true);
          setWatchTimerPaused(false);
          return;
        }

        if (evtName === 'pause' || evtName === 'paused') {
          setWatchTimerPaused(true);
          return;
        }

        if (evtName === 'playprogress' || evtName === 'timeupdate') {
          setIframeEndedSupported(true);
          const sec =
            typeof payload.data?.seconds === 'number'
              ? payload.data.seconds
              : typeof payload.data?.currentTime === 'number'
                ? payload.data.currentTime
                : payload.seconds;
          const dur =
            typeof payload.data?.duration === 'number' ? payload.data.duration : payload.duration;
          if (typeof sec === 'number' && Number.isFinite(sec)) {
            setCurrentSeconds(Math.floor(sec));
          }
          if (typeof dur === 'number' && Number.isFinite(dur) && dur > 0) {
            setTotalSeconds(Math.floor(dur));
          }
          return;
        }

        if (
          evtName === 'finish' ||
          evtName === 'ended' ||
          evtName === 'complete' ||
          evtName === 'video_end' ||
          evtName === 'video-ended'
        ) {
          setIframeEndedSupported(true);
          triggerEpisodeEnded();
        }
      } catch {
        // Ignore unrelated postMessage frames
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [autoPlayOnLoad, effectiveIframeUrl, isLocked, isVimeo, triggerEpisodeEnded]);

  const effectiveDurationSeconds =
    resolvedOdyseeDuration && resolvedOdyseeDuration > 0
      ? resolvedOdyseeDuration
      : episode.durationSeconds;

  // Automatic duration-based watch timer for Odysee & iframes without cross-origin ended events
  const usesDurationAutoNext = Boolean(
    !isLocked &&
      hasNextEpisode &&
      autoNextEnabled &&
      (!youtubeVideoId || ytApiUnavailable) &&
      !isVimeo &&
      !iframeEndedSupported &&
      effectiveDurationSeconds > 0,
  );

  // Ensure watch timer starts reliably on both mobile & desktop even if cross-origin iframe taps skip window.blur
  useEffect(() => {
    if (!usesDurationAutoNext || watchTimerActive) return;
    const fallbackTimer = window.setTimeout(() => {
      if (!document.hidden) {
        setWatchTimerActive(true);
      }
    }, 2500);
    return () => window.clearTimeout(fallbackTimer);
  }, [usesDurationAutoNext, watchTimerActive]);

  const handleGenericIframeLoad = useCallback(() => {
    if (isLocked || youtubeVideoId || isVimeo) return;
    if (iframeLoadTimerRef.current) {
      window.clearTimeout(iframeLoadTimerRef.current);
    }
    iframeLoadTimerRef.current = window.setTimeout(() => {
      if (!document.hidden) {
        setWatchTimerActive(true);
      }
    }, 1000);
  }, [isLocked, isVimeo, youtubeVideoId]);

  useEffect(() => {
    if (
      !usesDurationAutoNext ||
      !watchTimerActive ||
      watchTimerPaused ||
      blackoutActive
    ) {
      return;
    }

    const timer = window.setInterval(() => {
      if (document.hidden) return;
      setWatchElapsedSeconds((prev) => prev + 1);
    }, 1000);

    return () => window.clearInterval(timer);
  }, [blackoutActive, usesDurationAutoNext, watchTimerActive, watchTimerPaused]);

  useEffect(() => {
    if (!usesDurationAutoNext || !watchTimerActive) return;
    setCurrentSeconds(Math.min(effectiveDurationSeconds, watchElapsedSeconds));
    if (watchElapsedSeconds >= effectiveDurationSeconds) {
      triggerEpisodeEnded();
    }
  }, [
    effectiveDurationSeconds,
    triggerEpisodeEnded,
    usesDurationAutoNext,
    watchElapsedSeconds,
    watchTimerActive,
  ]);

  const portraitBoxClass =
    'w-full max-w-[min(100%,calc(84dvh*9/16))] mx-auto aspect-[9/16]';

  if (isLocked) {
    return (
      <div className="w-full rounded-2xl bg-[#0b0b0f] border border-white/10 p-3 sm:p-4">
        <div
          className={`relative ${
            aspectMode === 'portrait' ? `${portraitBoxClass} min-h-[360px]` : 'aspect-video w-full'
          } rounded-xl overflow-hidden bg-[#121216] border border-white/10 flex flex-col items-center justify-center p-6 text-center`}
        >
          <div className="w-14 h-14 rounded-full bg-amber-500/15 border border-amber-500/30 flex items-center justify-center mb-4">
            <Lock className="w-6 h-6 text-amber-400" />
          </div>
          <h3 className="text-lg sm:text-xl font-semibold text-white">
            {t(language, 'episodeLockedTitle')}
          </h3>
          <p className="text-sm text-zinc-400 max-w-md mt-2 leading-relaxed">
            {t(language, 'episodeLockedDesc')}
          </p>
          <button
            type="button"
            onClick={onRequestUnlock}
            className="mt-5 min-h-[44px] px-6 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors"
          >
            <Lock className="w-4 h-4" />
            <span>{t(language, 'unlockEpisode')}</span>
          </button>
        </div>
      </div>
    );
  }

  if (bloggerPostUrl && bloggerResolving) {
    return (
      <div className="w-full rounded-2xl bg-[#0b0b0f] border border-white/10 p-3 sm:p-4">
        <div
          className={`relative ${
            aspectMode === 'portrait' ? `${portraitBoxClass} min-h-[360px]` : 'aspect-video w-full'
          } rounded-xl overflow-hidden bg-[#121216] border border-white/10 flex flex-col items-center justify-center p-6 text-center`}
        >
          <Loader2 className="w-8 h-8 text-rose-500 animate-spin mb-3" />
          <p className="text-sm text-zinc-300">{t(language, 'loadingVideoPlayer')}</p>
        </div>
      </div>
    );
  }

  // Fallback card when a Blogger post cannot be framed cleanly inline without bypassing security headers
  if (bloggerPostUrl && bloggerResolution && bloggerResolution.mode === 'external_link') {
    const backdrop = episode.thumbnailUrl || episode.dramaPosterUrl;
    return (
      <div className="w-full rounded-2xl bg-[#0b0b0f] border border-white/10 p-3 sm:p-4">
        <div
          className={`relative ${
            aspectMode === 'portrait' ? `${portraitBoxClass} min-h-[360px]` : 'aspect-video w-full'
          } rounded-xl overflow-hidden bg-[#121216] border border-white/10 flex flex-col items-center justify-center p-6 text-center`}
        >
          {backdrop && (
            <img
              src={backdrop}
              alt={episode.title}
              referrerPolicy="no-referrer"
              className="absolute inset-0 w-full h-full object-cover opacity-20"
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-[#09090B] via-[#09090B]/80 to-[#09090B]/60" />

          <div className="relative z-10 max-w-md space-y-4">
            <div className="w-14 h-14 mx-auto rounded-full bg-rose-600/15 border border-rose-500/30 flex items-center justify-center">
              <PlayCircle className="w-7 h-7 text-rose-400" />
            </div>
            <div className="space-y-1.5">
              <h3 className="text-base sm:text-lg font-semibold text-white">
                {language === 'bn' && episode.titleBn ? episode.titleBn : episode.title}
              </h3>
              <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">
                {bloggerResolution.reason || t(language, 'bloggerFallbackDesc')}
              </p>
            </div>
            <a
              href={bloggerResolution.postUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] px-6 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-semibold items-center gap-2 transition-colors shadow-lg"
            >
              <span>{t(language, 'watchOnBlogger')}</span>
              <ExternalLink className="w-4 h-4" />
            </a>
          </div>
        </div>
      </div>
    );
  }

  if (!effectiveIframeUrl) {
    return (
      <div className="w-full rounded-2xl bg-[#0b0b0f] border border-white/10 p-3 sm:p-4">
        <div
          className={`relative ${
            aspectMode === 'portrait' ? `${portraitBoxClass} min-h-[360px]` : 'aspect-video w-full'
          } rounded-xl overflow-hidden bg-[#121216] border border-white/10 flex flex-col items-center justify-center p-6 text-center`}
        >
          <PlayCircle className="w-10 h-10 text-zinc-500 mb-3" />
          <p className="text-sm text-zinc-300">Video source is unavailable for this episode.</p>
        </div>
      </div>
    );
  }

  const supportsPlaybackTelemetry = Boolean(youtubeVideoId || isVimeo);
  const progressPct =
    totalSeconds > 0 ? Math.min(100, Math.round((currentSeconds / totalSeconds) * 100)) : 0;

  const frameDimensionClass = isFullscreen
    ? aspectMode === 'portrait'
      ? 'w-full h-full max-w-[min(100vw,calc(100dvh*9/16))] mx-auto aspect-[9/16]'
      : 'w-full h-full'
    : bloggerPostUrl
      ? 'w-full aspect-[4/3] sm:aspect-video min-h-[340px]'
      : aspectMode === 'portrait'
        ? portraitBoxClass
        : 'w-full aspect-video';

  return (
    <div className="space-y-2.5">
      {/* Stage wrapper: keeps the exact same iframe mounted during fullscreen toggle */}
      <div
        ref={playerStageRef}
        onContextMenu={(e) => e.preventDefault()}
        onDragStart={(e) => e.preventDefault()}
        className={`select-none ${
          isViewportFullscreen
            ? 'fixed inset-0 z-[9999] h-[100dvh] w-screen bg-black flex items-center justify-center'
            : isNativeFullscreen
              ? 'w-full h-full bg-black flex items-center justify-center'
              : 'relative w-full rounded-2xl overflow-hidden bg-[#070709] border border-white/10 flex items-center justify-center'
        }`}
      >
        {isFullscreen && !blackoutActive && (
          <button
            type="button"
            onClick={() => void handleToggleFullscreen()}
            className="absolute top-3 right-3 z-20 min-h-[38px] px-3 py-1.5 rounded-xl bg-black/75 hover:bg-black/90 border border-white/20 text-white text-xs font-semibold inline-flex items-center gap-1.5 backdrop-blur-sm transition-colors"
          >
            <Minimize2 className="w-4 h-4" />
            <span>
              {language === 'bn'
                ? 'স্বাভাবিক স্ক্রিন'
                : language === 'hi'
                  ? 'सामान्य स्क्रीन'
                  : 'Exit Fullscreen'}
            </span>
          </button>
        )}

        {blackoutActive && (
          <div className="absolute inset-0 z-30 bg-black flex flex-col items-center justify-center p-6 text-center select-none">
            <div className="w-14 h-14 rounded-full bg-rose-600/15 border border-rose-500/40 flex items-center justify-center mb-4">
              <ShieldAlert className="w-6 h-6 text-rose-400" />
            </div>
            <h3 className="text-base sm:text-lg font-semibold text-white">
              {language === 'bn'
                ? 'স্ক্রিন সুরক্ষা সক্রিয় — ভিডিও আড়াল করা হয়েছে'
                : language === 'hi'
                  ? 'स्क्रीन सुरक्षा सक्रिय — वीडियो छिपाया गया है'
                  : 'Screen Protection Active'}
            </h3>
            <p className="text-xs sm:text-sm text-zinc-400 max-w-sm mt-2 leading-relaxed">
              {language === 'bn'
                ? 'অ্যাপ বা ট্যাব পরিবর্তন কিংবা স্ক্রিন ক্যাপচার শনাক্ত হওয়ায় ভিডিওটি কালো স্ক্রিনে আড়াল করা হয়েছে। পুনরায় দেখতে নিচে ট্যাপ করুন।'
                : language === 'hi'
                  ? 'ऐप या टैब बदलने अथवा स्क्रीन कैप्चर का पता चलने के कारण वीडियो को ब्लैक स्क्रीन पर छिपा दिया गया है। फिर से देखने के लिए नीचे टैप करें।'
                  : 'Video was hidden on a black screen due to focus loss or capture protection. Tap below to resume viewing.'}
            </p>
            <button
              type="button"
              onClick={() => setBlackoutActive(false)}
              className="mt-5 min-h-[42px] px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs sm:text-sm font-semibold transition-colors"
            >
              {language === 'bn'
                ? 'পুনরায় ভিডিও দেখুন'
                : language === 'hi'
                  ? 'फिर से वीडियो देखें'
                  : 'Tap to Resume Video'}
            </button>
          </div>
        )}

        <div
          key={episode.id}
          className={`relative overflow-hidden bg-black ${frameDimensionClass} ${
            blackoutActive ? 'opacity-0 pointer-events-none' : 'opacity-100'
          }`}
        >
          {youtubeVideoId && !ytApiUnavailable ? (
            <div className="w-full h-full">
              <div id={containerId} className="w-full h-full" />
            </div>
          ) : youtubeVideoId ? (
            <iframe
              src={`https://www.youtube-nocookie.com/embed/${youtubeVideoId}?rel=0&modestbranding=1&playsinline=1${autoPlayOnLoad ? '&autoplay=1' : ''}`}
              title={episode.title}
              allow="autoplay; accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
              className="w-full h-full border-0 bg-black"
            />
          ) : (
            <iframe
              ref={vimeoIframeRef}
              onLoad={handleGenericIframeLoad}
              src={buildAutoPlayEmbedUrl(effectiveIframeUrl, isVimeo, autoPlayOnLoad)}
              title={episode.title}
              allow="autoplay; accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
              className={`w-full h-full border-0 ${bloggerPostUrl ? 'bg-white' : 'bg-black'}`}
            />
          )}
        </div>
      </div>

      {/* Slim Player Ratio & Fullscreen Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#141418] border border-white/10 px-3 py-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setAspectMode('portrait')}
            className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
              aspectMode === 'portrait'
                ? 'bg-rose-600/20 border border-rose-500/50 text-rose-200'
                : 'bg-zinc-900 border border-white/10 text-zinc-400 hover:text-white'
            }`}
          >
            <Smartphone className="w-3.5 h-3.5" />
            <span>
              {language === 'bn'
                ? 'পোর্ট্রেট (9:16)'
                : language === 'hi'
                  ? 'पोर्ट्रेट (9:16)'
                  : 'Portrait (9:16)'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setAspectMode('landscape')}
            className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
              aspectMode === 'landscape'
                ? 'bg-rose-600/20 border border-rose-500/50 text-rose-200'
                : 'bg-zinc-900 border border-white/10 text-zinc-400 hover:text-white'
            }`}
          >
            <RectangleHorizontal className="w-3.5 h-3.5" />
            <span>
              {language === 'bn'
                ? 'ল্যান্ডস্কেপ (16:9)'
                : language === 'hi'
                  ? 'लैंडस्केप (16:9)'
                  : 'Landscape (16:9)'}
            </span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          {hasNextEpisode && onToggleAutoNext && (
            <button
              type="button"
              onClick={onToggleAutoNext}
              className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                autoNextEnabled
                  ? 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-300'
                  : 'bg-zinc-900 border border-white/10 text-zinc-400 hover:text-white'
              }`}
            >
              <Repeat className="w-3.5 h-3.5" />
              <span>
                {language === 'bn'
                  ? autoNextEnabled
                    ? 'অটো-নেক্সট চালু'
                    : 'অটো-নেক্সট বন্ধ'
                  : language === 'hi'
                    ? autoNextEnabled
                      ? 'ऑटो-नेक्स्ट चालू'
                      : 'ऑटो-नेक्स्ट बंद'
                    : autoNextEnabled
                      ? 'Auto-Next On'
                      : 'Auto-Next Off'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleToggleFullscreen()}
            className="min-h-[34px] px-3.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            <span>
              {language === 'bn'
                ? 'ফুল স্ক্রিন দেখুন'
                : language === 'hi'
                  ? 'फुल स्क्रीन देखें'
                  : 'Full Screen'}
            </span>
          </button>
        </div>
      </div>

      {/* Auto-Next Countdown Bar for duration-tracked embeds (e.g. Odysee) */}
      {usesDurationAutoNext && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#141418] border border-white/10 px-3.5 py-2 text-xs">
          <div className="flex items-center gap-2 text-zinc-300">
            <span
              className={`w-2 h-2 rounded-full ${
                watchTimerActive && !watchTimerPaused
                  ? 'bg-emerald-400 animate-pulse'
                  : 'bg-amber-400'
              }`}
            />
            {watchTimerActive ? (
              <span className="font-mono-tabular">
                {language === 'bn'
                  ? `পরবর্তী এপিসোড আসবে: ${formatDuration(Math.max(0, effectiveDurationSeconds - watchElapsedSeconds))} পর`
                  : language === 'hi'
                    ? `अगला एपिसोड आएगा: ${formatDuration(Math.max(0, effectiveDurationSeconds - watchElapsedSeconds))} में`
                    : `Next episode in ${formatDuration(Math.max(0, effectiveDurationSeconds - watchElapsedSeconds))}`}
              </span>
            ) : (
              <span>
                {language === 'bn'
                  ? 'ভিডিও প্লে করলে অটো-নেক্সট টাইমার চালু হবে'
                  : language === 'hi'
                    ? 'वीडियो चलाने पर ऑटो-नेक्स्ट टाइमर शुरू होगा'
                    : 'Auto-Next timer starts when you play'}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (!watchTimerActive) {
                  setWatchTimerActive(true);
                  setWatchTimerPaused(false);
                } else {
                  setWatchTimerPaused((prev) => !prev);
                }
              }}
              className="min-h-[30px] px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-zinc-200 inline-flex items-center gap-1 transition-colors"
            >
              {watchTimerActive && !watchTimerPaused ? (
                <>
                  <Pause className="w-3 h-3" />
                  <span>
                    {language === 'bn' ? 'বিরতি' : language === 'hi' ? 'रोकें' : 'Pause'}
                  </span>
                </>
              ) : (
                <>
                  <Play className="w-3 h-3" />
                  <span>
                    {language === 'bn' ? 'চালু' : language === 'hi' ? 'शुरू' : 'Start'}
                  </span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={triggerEpisodeEnded}
              className="min-h-[30px] px-2.5 py-1 rounded-lg bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/40 text-rose-200 inline-flex items-center gap-1 transition-colors"
            >
              <span>
                {language === 'bn' ? 'এখনই নেক্সট' : language === 'hi' ? 'अभी अगला' : 'Next Now'}
              </span>
              <SkipForward className="w-3 h-3" />
            </button>
          </div>
        </div>
      )}

      {supportsPlaybackTelemetry && totalSeconds > 0 && (
        <div className="flex items-center gap-3 text-xs text-zinc-400 tabular-nums">
          <span className="font-mono-tabular">{formatDuration(currentSeconds)}</span>
          <div className="flex-1 h-1.5 rounded-full bg-zinc-800 overflow-hidden">
            <div
              className="h-full bg-rose-600 transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <span className="font-mono-tabular">{formatDuration(totalSeconds)}</span>
        </div>
      )}

      {bloggerPostUrl && bloggerResolution?.mode === 'post_iframe' && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#141418] border border-white/10 px-3.5 py-2.5 text-xs text-zinc-400">
          <span className="truncate font-mono-tabular">{bloggerResolution.provider}</span>
          <a
            href={bloggerResolution.postUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-rose-400 hover:text-rose-300 font-medium inline-flex items-center gap-1.5 shrink-0"
          >
            <span>{t(language, 'watchOnBlogger')}</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      )}
    </div>
  );
}
