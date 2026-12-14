import { useEffect, useId, useRef, useState } from 'react';
import { Lock, PlayCircle } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { t } from '../lib/i18n';
import {
  extractYouTubeVideoId,
  formatDuration,
  isVimeoEmbedUrl,
  resolveEpisodeEmbed,
} from '../lib/validation';
import type { Episode } from '../types/drama';

interface YTPlayerInstance {
  getCurrentTime?: () => number;
  getDuration?: () => number;
  destroy?: () => void;
}

declare global {
  interface Window {
    YT?: {
      Player: new (
        elementId: string,
        options: {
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

function ensureYouTubeIframeApi(): Promise<void> {
  if (window.YT && window.YT.Player) {
    return Promise.resolve();
  }
  if (ytApiPromise) {
    return ytApiPromise;
  }
  ytApiPromise = new Promise((resolve) => {
    const prevReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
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
      document.head.appendChild(tag);
    }
  });
  return ytApiPromise;
}

function buildSafeVimeoEmbedUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (!parsed.searchParams.has('api')) {
      parsed.searchParams.set('api', '1');
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

export function EpisodeEmbedPlayer({
  episode,
  isLocked,
  onRequestUnlock,
  onEpisodeEnded,
}: {
  episode: Episode;
  isLocked: boolean;
  onRequestUnlock: () => void;
  onEpisodeEnded: () => void;
}) {
  const { language } = useApp();
  const uniqueId = useId().replace(/:/g, '');
  const containerId = `yt-player-${uniqueId}`;
  const ytPlayerRef = useRef<YTPlayerInstance | null>(null);
  const vimeoIframeRef = useRef<HTMLIFrameElement | null>(null);
  const endedCallbackRef = useRef(onEpisodeEnded);
  endedCallbackRef.current = onEpisodeEnded;

  const [currentSeconds, setCurrentSeconds] = useState(0);
  const [totalSeconds, setTotalSeconds] = useState(episode.durationSeconds || 0);

  const resolvedEmbed = resolveEpisodeEmbed(episode);
  const embedUrl = resolvedEmbed?.embedUrl || '';
  const youtubeVideoId = embedUrl ? extractYouTubeVideoId(embedUrl) : null;
  const isVimeo = Boolean(embedUrl && isVimeoEmbedUrl(embedUrl));
  const progressStorageKey = `natokflix_progress_${episode.id}`;

  useEffect(() => {
    setCurrentSeconds(0);
    setTotalSeconds(episode.durationSeconds || 0);
  }, [episode.id, episode.durationSeconds]);

  // YouTube IFrame API (real playback progress & ended event)
  useEffect(() => {
    if (isLocked || !youtubeVideoId) {
      return;
    }

    let isCancelled = false;
    let progressTimer: number | null = null;

    const savedPos = Number(localStorage.getItem(progressStorageKey) || '0');
    const startSeconds = Number.isFinite(savedPos) && savedPos > 5 ? Math.floor(savedPos) : 0;

    void ensureYouTubeIframeApi().then(() => {
      if (isCancelled || !window.YT?.Player) return;

      if (ytPlayerRef.current?.destroy) {
        ytPlayerRef.current.destroy();
      }

      ytPlayerRef.current = new window.YT.Player(containerId, {
        videoId: youtubeVideoId,
        host: 'https://www.youtube-nocookie.com',
        playerVars: {
          autoplay: 0,
          rel: 0,
          modestbranding: 1,
          playsinline: 1,
          start: startSeconds,
        },
        events: {
          onReady: (event) => {
            const dur = event.target.getDuration?.() || episode.durationSeconds || 0;
            if (dur > 0) setTotalSeconds(Math.floor(dur));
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
              endedCallbackRef.current();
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
  }, [containerId, episode.durationSeconds, isLocked, progressStorageKey, youtubeVideoId]);

  // Vimeo postMessage listener (real playback finish event when supported)
  useEffect(() => {
    if (isLocked || !isVimeo || !embedUrl) {
      return;
    }

    const handleMessage = (event: MessageEvent) => {
      if (!event.origin.includes('vimeo.com')) return;
      try {
        const data =
          typeof event.data === 'string'
            ? (JSON.parse(event.data) as { event?: string; data?: { seconds?: number; duration?: number } })
            : (event.data as { event?: string; data?: { seconds?: number; duration?: number } });

        if (!data || typeof data !== 'object') return;
        if (data.event === 'ready') {
          const targetWindow = vimeoIframeRef.current?.contentWindow;
          targetWindow?.postMessage(JSON.stringify({ method: 'addEventListener', value: 'finish' }), '*');
          targetWindow?.postMessage(JSON.stringify({ method: 'addEventListener', value: 'playProgress' }), '*');
        } else if (data.event === 'playProgress' && data.data) {
          if (typeof data.data.seconds === 'number') {
            setCurrentSeconds(Math.floor(data.data.seconds));
          }
          if (typeof data.data.duration === 'number' && data.data.duration > 0) {
            setTotalSeconds(Math.floor(data.data.duration));
          }
        } else if (data.event === 'finish') {
          endedCallbackRef.current();
        }
      } catch {
        // Ignore unrelated postMessage frames
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [embedUrl, isLocked, isVimeo]);

  if (isLocked) {
    return (
      <div className="relative aspect-video w-full rounded-2xl overflow-hidden bg-[#121216] border border-white/10 flex flex-col items-center justify-center p-6 text-center">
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
    );
  }

  if (!embedUrl) {
    return (
      <div className="relative aspect-video w-full rounded-2xl overflow-hidden bg-[#121216] border border-white/10 flex flex-col items-center justify-center p-6 text-center">
        <PlayCircle className="w-10 h-10 text-zinc-500 mb-3" />
        <p className="text-sm text-zinc-300">Video embed source is unavailable for this episode.</p>
      </div>
    );
  }

  const supportsPlaybackTelemetry = Boolean(youtubeVideoId || isVimeo);
  const progressPct =
    totalSeconds > 0 ? Math.min(100, Math.round((currentSeconds / totalSeconds) * 100)) : 0;

  return (
    <div className="space-y-2.5">
      <div className="relative aspect-video w-full rounded-2xl overflow-hidden bg-black border border-white/10">
        {youtubeVideoId ? (
          <div id={containerId} className="w-full h-full" />
        ) : (
          <iframe
            ref={vimeoIframeRef}
            src={isVimeo ? buildSafeVimeoEmbedUrl(embedUrl) : embedUrl}
            title={episode.title}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
            className="w-full h-full border-0"
          />
        )}
      </div>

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
    </div>
  );
}
