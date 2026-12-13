import { useEffect, useId, useRef, useState } from 'react';
import { Lock, PlayCircle } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { t } from '../lib/i18n';
import { extractYouTubeVideoId, formatDuration } from '../lib/validation';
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

export function YouTubeEpisodePlayer({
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
  const playerRef = useRef<YTPlayerInstance | null>(null);
  const endedCallbackRef = useRef(onEpisodeEnded);
  endedCallbackRef.current = onEpisodeEnded;

  const [currentSeconds, setCurrentSeconds] = useState(0);
  const [totalSeconds, setTotalSeconds] = useState(episode.durationSeconds || 0);

  const videoId = extractYouTubeVideoId(episode.youtubeUrl);
  const progressStorageKey = `natokflix_progress_${episode.id}`;

  useEffect(() => {
    if (isLocked || !videoId) {
      return;
    }

    let isCancelled = false;
    let progressTimer: number | null = null;

    const savedPos = Number(localStorage.getItem(progressStorageKey) || '0');
    const startSeconds = Number.isFinite(savedPos) && savedPos > 5 ? Math.floor(savedPos) : 0;

    void ensureYouTubeIframeApi().then(() => {
      if (isCancelled || !window.YT?.Player) return;

      if (playerRef.current?.destroy) {
        playerRef.current.destroy();
      }

      playerRef.current = new window.YT.Player(containerId, {
        videoId,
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
            } else {
              if (progressTimer) {
                window.clearInterval(progressTimer);
                progressTimer = null;
              }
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
      if (playerRef.current?.destroy) {
        playerRef.current.destroy();
        playerRef.current = null;
      }
    };
  }, [containerId, episode.durationSeconds, isLocked, progressStorageKey, videoId]);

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

  if (!videoId) {
    return (
      <div className="relative aspect-video w-full rounded-2xl overflow-hidden bg-[#121216] border border-white/10 flex flex-col items-center justify-center p-6 text-center">
        <PlayCircle className="w-10 h-10 text-zinc-500 mb-3" />
        <p className="text-sm text-zinc-300">Video source unavailable or invalid YouTube URL.</p>
      </div>
    );
  }

  const progressPct =
    totalSeconds > 0 ? Math.min(100, Math.round((currentSeconds / totalSeconds) * 100)) : 0;

  return (
    <div className="space-y-2.5">
      <div className="relative aspect-video w-full rounded-2xl overflow-hidden bg-black border border-white/10">
        <div id={containerId} className="w-full h-full" />
      </div>
      {totalSeconds > 0 && (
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
