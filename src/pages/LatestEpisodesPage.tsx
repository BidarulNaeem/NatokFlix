import { useEffect, useState } from 'react';
import { Clapperboard, Lock, Unlock } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useApp } from '../contexts/AppContext';
import { fetchLatestPublishedEpisodes } from '../lib/firestoreService';
import { t } from '../lib/i18n';
import { formatDuration } from '../lib/validation';
import type { Episode } from '../types/drama';

export function LatestEpisodesPage() {
  const { language, isEpisodeUnlocked } = useApp();
  const [episodes, setEpisodes] = useState<Episode[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setLoadError(null);
      try {
        const list = await fetchLatestPublishedEpisodes(30);
        if (!cancelled) setEpisodes(list);
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : 'Unable to load latest episodes.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [reloadNonce]);

  return (
    <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-6 min-h-[75vh]">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold text-white">
          {t(language, 'latestEpisodes')}
        </h1>
        <p className="text-sm text-zinc-400 mt-1">{t(language, 'recentlyAddedEpisodes')}</p>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-24 rounded-xl bg-zinc-900 animate-pulse" />
          ))}
        </div>
      ) : loadError ? (
        <div className="rounded-2xl bg-[#141418] border border-rose-500/30 p-10 text-center space-y-3">
          <Clapperboard className="w-8 h-8 text-rose-400 mx-auto" />
          <p className="text-sm text-zinc-300">{loadError}</p>
          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            className="min-h-[38px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold transition-colors"
          >
            Try Again
          </button>
        </div>
      ) : episodes.length === 0 ? (
        <div className="rounded-2xl bg-[#141418] border border-white/10 p-10 text-center space-y-2">
          <Clapperboard className="w-8 h-8 text-zinc-500 mx-auto" />
          <p className="text-sm text-zinc-400">{t(language, 'noResults')}</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {episodes.map((ep) => {
            const unlocked = isEpisodeUnlocked(ep);
            const epTitle = language === 'bn' && ep.titleBn ? ep.titleBn : ep.title;
            return (
              <Link
                key={ep.id}
                to={`/drama/${ep.dramaId}?ep=${ep.id}`}
                className="group flex items-center gap-4 p-3.5 rounded-xl bg-[#141418] border border-white/10 hover:border-white/25 transition-colors"
              >
                <div className="w-16 h-22 rounded-lg overflow-hidden bg-zinc-900 shrink-0">
                  {ep.thumbnailUrl || ep.dramaPosterUrl ? (
                    <img
                      src={ep.thumbnailUrl || ep.dramaPosterUrl}
                      alt={ep.dramaTitle}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-zinc-600">
                      <Clapperboard className="w-5 h-5" />
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="text-xs text-zinc-400 truncate">{ep.dramaTitle}</p>
                  <h2 className="text-sm sm:text-base font-semibold text-white truncate group-hover:text-rose-400 transition-colors">
                    <span className="font-mono-tabular">Ep {ep.episodeNumber}</span> · {epTitle}
                  </h2>
                  {ep.description && (
                    <p className="text-xs text-zinc-500 line-clamp-1">{ep.description}</p>
                  )}
                  <p className="text-xs text-zinc-400 flex items-center gap-2 tabular-nums pt-0.5">
                    {ep.isFree ? (
                      <span className="text-emerald-400 inline-flex items-center gap-1">
                        <Unlock className="w-3 h-3" />
                        {t(language, 'freeBadge')}
                      </span>
                    ) : unlocked ? (
                      <span className="text-emerald-400 inline-flex items-center gap-1">
                        <Unlock className="w-3 h-3" />
                        {t(language, 'unlockedBadge')}
                      </span>
                    ) : (
                      <span className="text-amber-400 inline-flex items-center gap-1">
                        <Lock className="w-3 h-3" />
                        {t(language, 'lockedBadge')}
                      </span>
                    )}
                    {ep.durationSeconds > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-tabular">
                          {formatDuration(ep.durationSeconds)}
                        </span>
                      </>
                    )}
                  </p>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </main>
  );
}
