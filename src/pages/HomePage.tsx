import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Clapperboard, Globe, Lock, Play, Search, Unlock } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { DramaCard } from '../components/DramaCard';
import { useApp } from '../contexts/AppContext';
import { fetchLatestPublishedEpisodes, fetchPublishedDramas } from '../lib/firestoreService';
import { t } from '../lib/i18n';
import { formatDuration } from '../lib/validation';
import type { Drama, Episode } from '../types/drama';

const HERO_FALLBACK_IMAGE = '/src/assets/images/hero_cinema_backdrop_1797170531642.jpg';

export function HomePage() {
  const { language, toggleLanguage, settings, isEpisodeUnlocked } = useApp();
  const navigate = useNavigate();

  const [dramas, setDramas] = useState<Drama[]>([]);
  const [latestEpisodes, setLatestEpisodes] = useState<Episode[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [quickSearch, setQuickSearch] = useState('');

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setLoadError(null);
      try {
        const [dramaList, epList] = await Promise.all([
          fetchPublishedDramas(60),
          fetchLatestPublishedEpisodes(8),
        ]);
        if (!cancelled) {
          setDramas(dramaList);
          setLatestEpisodes(epList);
        }
      } catch (err) {
        if (!cancelled) {
          setLoadError(
            err instanceof Error ? err.message : 'Unable to load dramas right now. Please try again.',
          );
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

  const featuredDrama = useMemo(() => {
    if (dramas.length === 0) return null;
    if (settings.featuredDramaId) {
      const bySetting = dramas.find((d) => d.id === settings.featuredDramaId);
      if (bySetting) return bySetting;
    }
    return dramas.find((d) => d.isFeatured) || dramas[0];
  }, [dramas, settings.featuredDramaId]);

  const trendingDramas = useMemo(
    () => dramas.filter((d) => d.isTrending).slice(0, 8),
    [dramas],
  );

  const filteredCategoryDramas = useMemo(() => {
    if (selectedCategory === 'All') return dramas.slice(0, 8);
    return dramas.filter((d) => d.category === selectedCategory).slice(0, 8);
  }, [dramas, selectedCategory]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = quickSearch.trim();
    navigate(q ? `/search?q=${encodeURIComponent(q)}` : '/search');
  };

  const heroTitle = featuredDrama
    ? language === 'bn' && featuredDrama.titleBn
      ? featuredDrama.titleBn
      : featuredDrama.title
    : t(language, 'noDramasTitle');

  const heroDesc = featuredDrama
    ? language === 'bn' && featuredDrama.descriptionBn
      ? featuredDrama.descriptionBn
      : featuredDrama.description
    : t(language, 'noDramasSubtitle');

  const heroImage = featuredDrama?.coverUrl || HERO_FALLBACK_IMAGE;

  return (
    <main className="min-h-screen pb-16">
      {/* Featured Hero Banner */}
      <section className="relative w-full overflow-hidden border-b border-white/10">
        <div className="relative min-h-[440px] sm:min-h-[540px] lg:min-h-[600px] flex items-end">
          <img
            src={heroImage}
            alt={heroTitle}
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#09090B] via-[#09090B]/65 to-black/30" />
          <div className="absolute inset-0 bg-gradient-to-r from-[#09090B]/95 via-[#09090B]/55 to-transparent" />

          <div className="relative z-10 max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-10 sm:py-16">
            <div className="max-w-2xl space-y-4">
              {featuredDrama ? (
                <p className="text-xs sm:text-sm font-medium text-rose-400 tracking-wide">
                  {t(language, 'featuredDrama')} · {featuredDrama.category} ·{' '}
                  <span className="tabular-nums">{featuredDrama.releaseYear}</span>
                </p>
              ) : (
                <p className="text-xs sm:text-sm font-medium text-zinc-400">
                  {settings.siteName}
                </p>
              )}

              <h1 className="text-3xl sm:text-5xl font-bold text-white tracking-tight text-balance">
                {heroTitle}
              </h1>

              <p className="text-sm sm:text-base text-zinc-300 leading-relaxed line-clamp-3 max-w-xl">
                {heroDesc}
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                {featuredDrama ? (
                  <>
                    <Link
                      to={`/drama/${featuredDrama.id}`}
                      className="min-h-[44px] px-6 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors"
                    >
                      <Play className="w-4 h-4 fill-current" />
                      <span>{t(language, 'watchNow')}</span>
                    </Link>
                    <Link
                      to={`/drama/${featuredDrama.id}`}
                      className="min-h-[44px] px-5 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white text-sm font-medium inline-flex items-center gap-2 transition-colors"
                    >
                      <span>{t(language, 'viewDetails')}</span>
                    </Link>
                  </>
                ) : (
                  <Link
                    to="/dramas"
                    className="min-h-[44px] px-6 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors"
                  >
                    <span>{t(language, 'allDramas')}</span>
                    <ArrowRight className="w-4 h-4" />
                  </Link>
                )}

                <button
                  type="button"
                  onClick={toggleLanguage}
                  className="min-h-[44px] px-4 py-2.5 rounded-xl bg-zinc-900/90 hover:bg-zinc-800 border border-white/10 text-zinc-200 text-sm font-medium inline-flex items-center gap-2 transition-colors"
                >
                  <Globe className="w-4 h-4 text-zinc-400" />
                  <span>{t(language, 'languageToggle')}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-12 mt-8">
        {/* Quick Search Bar */}
        <form onSubmit={handleSearchSubmit} className="max-w-2xl">
          <div className="relative flex items-center">
            <Search className="w-4 h-4 text-zinc-400 absolute left-4 pointer-events-none" />
            <input
              type="search"
              value={quickSearch}
              onChange={(e) => setQuickSearch(e.target.value)}
              placeholder={t(language, 'searchPlaceholder')}
              className="w-full min-h-[44px] pl-11 pr-24 py-2.5 rounded-xl bg-[#141418] border border-white/10 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-rose-500"
            />
            <button
              type="submit"
              className="absolute right-1.5 min-h-[36px] px-4 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-white transition-colors"
            >
              {t(language, 'search')}
            </button>
          </div>
        </form>

        {loading ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-6">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="space-y-2.5 animate-pulse">
                <div className="aspect-[3/4] rounded-xl bg-zinc-900 border border-white/5" />
                <div className="h-4 w-3/4 rounded bg-zinc-900" />
                <div className="h-3 w-1/2 rounded bg-zinc-900" />
              </div>
            ))}
          </div>
        ) : loadError ? (
          <section className="rounded-2xl bg-[#141418] border border-rose-500/30 p-8 sm:p-10 text-center space-y-4">
            <Clapperboard className="w-10 h-10 text-rose-400 mx-auto" />
            <h2 className="text-lg font-semibold text-white">Unable to load catalog</h2>
            <p className="text-sm text-zinc-400 max-w-md mx-auto">{loadError}</p>
            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              className="min-h-[40px] px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs sm:text-sm font-semibold transition-colors"
            >
              Try Again
            </button>
          </section>
        ) : dramas.length === 0 ? (
          <section className="rounded-2xl bg-[#141418] border border-white/10 p-8 sm:p-12 text-center space-y-4">
            <Clapperboard className="w-10 h-10 text-zinc-500 mx-auto" />
            <h2 className="text-xl font-semibold text-white">{t(language, 'noDramasTitle')}</h2>
            <p className="text-sm text-zinc-400 max-w-md mx-auto">
              {t(language, 'noDramasSubtitle')}
            </p>
          </section>
        ) : (
          <>
            {/* Trending Dramas */}
            {trendingDramas.length > 0 && (
              <section className="space-y-4">
                <div className="flex items-center justify-between gap-4">
                  <h2 className="text-xl sm:text-2xl font-bold text-white">
                    {t(language, 'trendingDramas')}
                  </h2>
                  <Link
                    to="/dramas"
                    className="text-xs sm:text-sm font-medium text-zinc-400 hover:text-white inline-flex items-center gap-1 transition-colors"
                  >
                    <span>{t(language, 'allDramas')}</span>
                    <ArrowRight className="w-4 h-4" />
                  </Link>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-6">
                  {trendingDramas.map((drama) => (
                    <DramaCard key={drama.id} drama={drama} />
                  ))}
                </div>
              </section>
            )}

            {/* Recently Added Episodes */}
            {latestEpisodes.length > 0 && (
              <section className="space-y-4">
                <div className="flex items-center justify-between gap-4">
                  <h2 className="text-xl sm:text-2xl font-bold text-white">
                    {t(language, 'recentlyAddedEpisodes')}
                  </h2>
                  <Link
                    to="/latest"
                    className="text-xs sm:text-sm font-medium text-zinc-400 hover:text-white inline-flex items-center gap-1 transition-colors"
                  >
                    <span>{t(language, 'latestEpisodes')}</span>
                    <ArrowRight className="w-4 h-4" />
                  </Link>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  {latestEpisodes.map((ep) => {
                    const unlocked = isEpisodeUnlocked(ep);
                    const epTitle = language === 'bn' && ep.titleBn ? ep.titleBn : ep.title;
                    return (
                      <Link
                        key={ep.id}
                        to={`/drama/${ep.dramaId}?ep=${ep.id}`}
                        className="group flex items-center gap-3.5 p-3 rounded-xl bg-[#141418] border border-white/10 hover:border-white/25 transition-colors"
                      >
                        <div className="w-16 h-20 rounded-lg overflow-hidden bg-zinc-900 shrink-0">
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
                          <h3 className="text-sm font-semibold text-white truncate group-hover:text-rose-400 transition-colors">
                            <span className="font-mono-tabular">Ep {ep.episodeNumber}</span> ·{' '}
                            {epTitle}
                          </h3>
                          <p className="text-xs text-zinc-400 flex items-center gap-1.5 tabular-nums">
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
              </section>
            )}

            {/* Browse by Category */}
            <section className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <h2 className="text-xl sm:text-2xl font-bold text-white">
                  {t(language, 'browseByCategory')}
                </h2>
                <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-xl bg-[#141418] border border-white/10">
                  <button
                    type="button"
                    onClick={() => setSelectedCategory('All')}
                    className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                      selectedCategory === 'All'
                        ? 'bg-rose-600 text-white'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    {t(language, 'allCategories')}
                  </button>
                  {settings.categories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setSelectedCategory(cat)}
                      className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                        selectedCategory === cat
                          ? 'bg-rose-600 text-white'
                          : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-6">
                {filteredCategoryDramas.map((drama) => (
                  <DramaCard key={drama.id} drama={drama} />
                ))}
              </div>
            </section>

            {/* Latest Dramas */}
            <section className="space-y-4">
              <div className="flex items-center justify-between gap-4">
                <h2 className="text-xl sm:text-2xl font-bold text-white">
                  {t(language, 'latestDramas')}
                </h2>
                <Link
                  to="/dramas"
                  className="text-xs sm:text-sm font-medium text-zinc-400 hover:text-white inline-flex items-center gap-1 transition-colors"
                >
                  <span>{t(language, 'allDramas')}</span>
                  <ArrowRight className="w-4 h-4" />
                </Link>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-6">
                {dramas.slice(0, 8).map((drama) => (
                  <DramaCard key={drama.id} drama={drama} />
                ))}
              </div>
            </section>
          </>
        )}
      </div>
    </main>
  );
}
