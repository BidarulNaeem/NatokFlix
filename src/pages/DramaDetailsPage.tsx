import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ChevronRight, Eye, Film, Lock, Play, Unlock } from 'lucide-react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { EpisodeEmbedPlayer } from '../components/EpisodeEmbedPlayer';
import { UnlockEpisodeModal } from '../components/UnlockEpisodeModal';
import { useApp } from '../contexts/AppContext';
import {
  fetchActiveAdCampaigns,
  fetchPublishedDramaById,
  fetchPublishedEpisodesForDrama,
} from '../lib/firestoreService';
import { t } from '../lib/i18n';
import { formatDuration, formatViewCount } from '../lib/validation';
import type { AdCampaign, Drama, Episode } from '../types/drama';

export function DramaDetailsPage() {
  const { dramaId } = useParams<{ dramaId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const { language, isEpisodeUnlocked } = useApp();

  const [drama, setDrama] = useState<Drama | null>(null);
  const [episodes, setEpisodes] = useState<Episode[]>([]);
  const [campaigns, setCampaigns] = useState<AdCampaign[]>([]);
  const [activeEpisodeId, setActiveEpisodeId] = useState<string | null>(null);
  const [unlockTargetEpisode, setUnlockTargetEpisode] = useState<Episode | null>(null);
  const [autoNextEnabled, setAutoNextEnabled] = useState(true);
  const [autoPlayOnLoad, setAutoPlayOnLoad] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const episodeRowRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const playerSectionRef = useRef<HTMLDivElement | null>(null);
  const initialRequestedEpRef = useRef<string | null>(searchParams.get('ep'));

  useEffect(() => {
    initialRequestedEpRef.current = searchParams.get('ep');
  }, [dramaId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!dramaId) return;
    let cancelled = false;
    async function load() {
      if (!dramaId) return;
      setLoading(true);
      setError(null);
      setAutoPlayOnLoad(false);
      try {
        const [dramaDoc, epList, campList] = await Promise.all([
          fetchPublishedDramaById(dramaId),
          fetchPublishedEpisodesForDrama(dramaId),
          fetchActiveAdCampaigns(),
        ]);
        if (cancelled) return;
        if (!dramaDoc) {
          setError('Drama not found or currently unpublished.');
          return;
        }
        const scopedEpisodes = epList
          .filter((e) => e.dramaId === dramaId)
          .sort((a, b) => a.episodeNumber - b.episodeNumber);
        setDrama(dramaDoc);
        setEpisodes(scopedEpisodes);
        setCampaigns(campList);

        const requestedEpId = initialRequestedEpRef.current;
        if (requestedEpId && scopedEpisodes.some((e) => e.id === requestedEpId)) {
          setActiveEpisodeId(requestedEpId);
        } else if (scopedEpisodes.length > 0) {
          setActiveEpisodeId(scopedEpisodes[0].id);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load drama details.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [dramaId]);

  useEffect(() => {
    if (episodes.length === 0) return;
    const requestedEpId = searchParams.get('ep');
    if (
      requestedEpId &&
      requestedEpId !== activeEpisodeId &&
      episodes.some((e) => e.id === requestedEpId)
    ) {
      setActiveEpisodeId(requestedEpId);
    }
  }, [activeEpisodeId, episodes, searchParams]);

  const activeEpisode = useMemo(
    () => episodes.find((e) => e.id === activeEpisodeId) || episodes[0] || null,
    [episodes, activeEpisodeId],
  );

  const nextEpisode = useMemo(() => {
    if (!activeEpisode) return null;
    const idx = episodes.findIndex((e) => e.id === activeEpisode.id);
    if (idx >= 0 && idx + 1 < episodes.length) {
      return episodes[idx + 1];
    }
    return null;
  }, [activeEpisode, episodes]);

  const activeEpisodeLocked = activeEpisode ? !isEpisodeUnlocked(activeEpisode) : false;

  const resolveCampaignForEpisode = useCallback(
    (ep: Episode): AdCampaign | null => {
      if (ep.adCampaignId) {
        const match = campaigns.find((c) => c.id === ep.adCampaignId);
        if (match) return match;
      }
      return campaigns[0] || null;
    },
    [campaigns],
  );

  const selectEpisode = (ep: Episode) => {
    setAutoPlayOnLoad(isEpisodeUnlocked(ep));
    setActiveEpisodeId(ep.id);
    setSearchParams({ ep: ep.id }, { replace: true });
    if (!isEpisodeUnlocked(ep)) {
      setUnlockTargetEpisode(ep);
    }
  };

  const handleEpisodeEnded = useCallback(() => {
    if (!nextEpisode) return;
    const nextRow = episodeRowRefs.current[nextEpisode.id];
    if (nextRow) {
      nextRow.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    if (!document.fullscreenElement) {
      playerSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    const nextUnlocked = isEpisodeUnlocked(nextEpisode);
    setAutoPlayOnLoad(nextUnlocked);
    setActiveEpisodeId(nextEpisode.id);
    setSearchParams({ ep: nextEpisode.id }, { replace: true });
    if (!nextUnlocked) {
      // Never auto-play a locked episode; show unlock modal instead
      setUnlockTargetEpisode(nextEpisode);
    }
  }, [isEpisodeUnlocked, nextEpisode, setSearchParams]);

  if (loading) {
    return (
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-6">
        <div className="h-64 rounded-2xl bg-zinc-900 animate-pulse" />
        <div className="h-96 rounded-2xl bg-zinc-900 animate-pulse" />
      </main>
    );
  }

  if (error || !drama) {
    return (
      <main className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-16 text-center space-y-4">
        <Film className="w-10 h-10 text-zinc-500 mx-auto" />
        <h1 className="text-xl font-semibold text-white">{error || 'Drama unavailable'}</h1>
        <Link
          to="/"
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-rose-600 text-white text-sm font-medium"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{t(language, 'home')}</span>
        </Link>
      </main>
    );
  }

  const dramaTitle = language === 'bn' && drama.titleBn ? drama.titleBn : drama.title;
  const dramaDesc =
    language === 'bn' && drama.descriptionBn ? drama.descriptionBn : drama.description;

  return (
    <main className="min-h-screen pb-16">
      {/* Drama Cover Banner */}
      <section className="relative border-b border-white/10 overflow-hidden">
        <div className="relative min-h-[280px] sm:min-h-[340px]">
          <img
            src={drama.coverUrl || drama.posterUrl}
            alt={dramaTitle}
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover opacity-40"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#09090B] via-[#09090B]/80 to-[#09090B]/50" />

          <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12">
            <Link
              to="/dramas"
              className="inline-flex items-center gap-1.5 text-xs sm:text-sm text-zinc-400 hover:text-white mb-6 transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>{t(language, 'allDramas')}</span>
            </Link>

            <div className="flex flex-col sm:flex-row gap-6 sm:gap-8 items-start">
              <div className="w-32 sm:w-44 aspect-[3/4] rounded-xl overflow-hidden bg-[#141418] border border-white/10 shrink-0 shadow-xl">
                <img
                  src={drama.posterUrl}
                  alt={dramaTitle}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>

              <div className="space-y-3 max-w-2xl">
                <p className="text-xs sm:text-sm text-zinc-400 flex flex-wrap items-center gap-2 tabular-nums">
                  <span className="text-rose-400 font-medium">{drama.category}</span>
                  <span aria-hidden="true">·</span>
                  <span
                    className={
                      drama.status === 'Completed' ? 'text-sky-300 font-medium' : 'text-amber-300 font-medium'
                    }
                  >
                    {drama.status === 'Completed'
                      ? t(language, 'statusCompleted')
                      : t(language, 'statusOngoing')}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{drama.releaseInfo || drama.releaseYear}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {episodes.length || drama.totalEpisodes} {t(language, 'episodesLabel')}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 text-zinc-200">
                    <Eye className="w-3.5 h-3.5 text-rose-400" />
                    <span>
                      {formatViewCount(drama.viewCount)} {t(language, 'viewsLabel')}
                    </span>
                  </span>
                </p>

                <h1 className="text-2xl sm:text-4xl font-bold text-white text-balance">
                  {dramaTitle}
                </h1>

                <p className="text-sm sm:text-base text-zinc-300 leading-relaxed">
                  {dramaDesc}
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Player + Chronological Episode List */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 mt-8 grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Video Player Column */}
        <div ref={playerSectionRef} className="lg:col-span-2 space-y-4 scroll-mt-20">
          {activeEpisode ? (
            <>
              <EpisodeEmbedPlayer
                episode={activeEpisode}
                isLocked={activeEpisodeLocked}
                hasNextEpisode={Boolean(nextEpisode)}
                autoNextEnabled={autoNextEnabled}
                onToggleAutoNext={() => setAutoNextEnabled((prev) => !prev)}
                autoPlayOnLoad={autoPlayOnLoad}
                onRequestUnlock={() => setUnlockTargetEpisode(activeEpisode)}
                onEpisodeEnded={handleEpisodeEnded}
              />

              <div className="rounded-2xl bg-[#141418] border border-white/10 p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-xs text-zinc-400 tabular-nums">
                      {t(language, 'episodeLabel')} {activeEpisode.episodeNumber}
                      {activeEpisode.durationSeconds > 0
                        ? ` · ${formatDuration(activeEpisode.durationSeconds)}`
                        : ''}
                    </p>
                    <h2 className="text-lg sm:text-xl font-semibold text-white mt-0.5">
                      {language === 'bn' && activeEpisode.titleBn
                        ? activeEpisode.titleBn
                        : activeEpisode.title}
                    </h2>
                  </div>

                  {activeEpisodeLocked ? (
                    <button
                      type="button"
                      onClick={() => setUnlockTargetEpisode(activeEpisode)}
                      className="min-h-[40px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition-colors"
                    >
                      <Lock className="w-4 h-4" />
                      <span>{t(language, 'unlockEpisode')}</span>
                    </button>
                  ) : (
                    <span className="text-xs font-medium text-emerald-400 inline-flex items-center gap-1.5">
                      <Unlock className="w-4 h-4" />
                      {activeEpisode.isFree
                        ? t(language, 'freeBadge')
                        : t(language, 'unlockedBadge')}
                    </span>
                  )}
                </div>

                {activeEpisode.description && (
                  <p className="text-sm text-zinc-400 leading-relaxed">
                    {activeEpisode.description}
                  </p>
                )}

                {nextEpisode && (
                  <div className="pt-3 border-t border-white/10 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <p className="text-xs text-zinc-500">{t(language, 'upNext')}</p>
                      <p className="text-sm font-medium text-zinc-200 truncate tabular-nums">
                        Ep {nextEpisode.episodeNumber} ·{' '}
                        {language === 'bn' && nextEpisode.titleBn
                          ? nextEpisode.titleBn
                          : nextEpisode.title}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => selectEpisode(nextEpisode)}
                      className="min-h-[40px] px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs sm:text-sm font-medium text-white inline-flex items-center gap-1.5 shrink-0 transition-colors"
                    >
                      {!isEpisodeUnlocked(nextEpisode) && (
                        <Lock className="w-3.5 h-3.5 text-amber-400" />
                      )}
                      <span>{t(language, 'nextEpisode')}</span>
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="rounded-2xl bg-[#141418] border border-white/10 p-10 text-center space-y-2">
              <Film className="w-8 h-8 text-zinc-500 mx-auto" />
              <p className="text-sm text-zinc-400">
                No episodes have been published for this drama yet.
              </p>
            </div>
          )}
        </div>

        {/* Chronological Episode List Column */}
        <aside className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base sm:text-lg font-semibold text-white">
              {t(language, 'episodesLabel')}
            </h2>
            <span className="text-xs text-zinc-400 font-mono-tabular">
              {episodes.length} Total
            </span>
          </div>

          <div className="space-y-2">
            {episodes.map((ep) => {
              const unlocked = isEpisodeUnlocked(ep);
              const isSelected = activeEpisode?.id === ep.id;
              const epTitle = language === 'bn' && ep.titleBn ? ep.titleBn : ep.title;
              return (
                <button
                  key={ep.id}
                  ref={(el) => {
                    episodeRowRefs.current[ep.id] = el;
                  }}
                  type="button"
                  onClick={() => selectEpisode(ep)}
                  className={`w-full min-h-[60px] p-3.5 rounded-xl border text-left flex items-center justify-between gap-3 transition-colors ${
                    isSelected
                      ? 'bg-rose-600/15 border-rose-500/50 text-white'
                      : 'bg-[#141418] border-white/10 text-zinc-200 hover:border-white/25'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {ep.thumbnailUrl ? (
                      <div className="relative w-14 h-9 rounded-lg overflow-hidden bg-zinc-900 shrink-0 border border-white/10">
                        <img
                          src={ep.thumbnailUrl}
                          alt={epTitle}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                        <span className="absolute bottom-0.5 left-0.5 px-1 rounded bg-black/75 text-[10px] font-mono-tabular text-white">
                          {ep.episodeNumber}
                        </span>
                      </div>
                    ) : (
                      <div
                        className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 font-mono-tabular text-xs font-semibold ${
                          isSelected ? 'bg-rose-600 text-white' : 'bg-zinc-900 text-zinc-300'
                        }`}
                      >
                        {isSelected && unlocked ? (
                          <Play className="w-4 h-4 fill-current" />
                        ) : (
                          ep.episodeNumber
                        )}
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-sm font-medium truncate">{epTitle}</p>
                      <p className="text-xs text-zinc-400 flex items-center gap-1.5 tabular-nums mt-0.5">
                        {ep.isFree ? (
                          <span className="text-emerald-400">{t(language, 'freeBadge')}</span>
                        ) : unlocked ? (
                          <span className="text-emerald-400">{t(language, 'unlockedBadge')}</span>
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
                  </div>
                </button>
              );
            })}
          </div>
        </aside>
      </section>

      {unlockTargetEpisode && (
        <UnlockEpisodeModal
          episode={unlockTargetEpisode}
          campaign={resolveCampaignForEpisode(unlockTargetEpisode)}
          onClose={() => setUnlockTargetEpisode(null)}
          onUnlocked={() => {
            setAutoPlayOnLoad(true);
            setUnlockTargetEpisode(null);
          }}
        />
      )}
    </main>
  );
}
