import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Eye,
  Globe,
  Play,
  Search,
} from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { DramaCard } from '../components/DramaCard';
import { useApp } from '../contexts/AppContext';
import { fetchPublishedDramas } from '../lib/firestoreService';
import { t } from '../lib/i18n';
import { formatViewCount } from '../lib/validation';
import type { Drama } from '../types/drama';

const HERO_FALLBACK_IMAGE = '/src/assets/images/hero_cinema_backdrop_1797170531642.jpg';

export function HomePage() {
  const { language, toggleLanguage, settings } = useApp();
  const navigate = useNavigate();

  const [dramas, setDramas] = useState<Drama[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [quickSearch, setQuickSearch] = useState('');

  // Top Hero Drama Slider state
  const [activeSlide, setActiveSlide] = useState(0);
  const [isSliderPaused, setIsSliderPaused] = useState(false);
  const touchStartXRef = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setLoadError(null);
      try {
        const dramaList = await fetchPublishedDramas(60);
        if (!cancelled) {
          setDramas(dramaList);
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

  const sliderDramas = useMemo(() => {
    if (dramas.length === 0) return [];
    const ordered: Drama[] = [];
    const seen = new Set<string>();

    const pushUnique = (d: Drama | undefined) => {
      if (d && !seen.has(d.id)) {
        seen.add(d.id);
        ordered.push(d);
      }
    };

    if (settings.featuredDramaId) {
      pushUnique(dramas.find((d) => d.id === settings.featuredDramaId));
    }
    dramas.filter((d) => d.isFeatured).forEach(pushUnique);
    dramas.filter((d) => d.isTrending).forEach(pushUnique);
    dramas.forEach(pushUnique);

    return ordered.slice(0, 8);
  }, [dramas, settings.featuredDramaId]);

  useEffect(() => {
    if (activeSlide >= sliderDramas.length && sliderDramas.length > 0) {
      setActiveSlide(0);
    }
  }, [activeSlide, sliderDramas.length]);

  const goToNextSlide = useCallback(() => {
    if (sliderDramas.length <= 1) return;
    setActiveSlide((prev) => (prev + 1) % sliderDramas.length);
  }, [sliderDramas.length]);

  const goToPrevSlide = useCallback(() => {
    if (sliderDramas.length <= 1) return;
    setActiveSlide((prev) => (prev - 1 + sliderDramas.length) % sliderDramas.length);
  }, [sliderDramas.length]);

  useEffect(() => {
    if (sliderDramas.length <= 1 || isSliderPaused) return;
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReducedMotion) return;

    const timer = window.setInterval(() => {
      setActiveSlide((prev) => (prev + 1) % sliderDramas.length);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [isSliderPaused, sliderDramas.length]);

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

  return (
    <main className="min-h-screen pb-16">
      {/* Top Sliding Drama Hero Carousel */}
      <section
        aria-label="Featured Drama Slider"
        onMouseEnter={() => setIsSliderPaused(true)}
        onMouseLeave={() => setIsSliderPaused(false)}
        onTouchStart={(e) => {
          setIsSliderPaused(true);
          touchStartXRef.current = e.changedTouches[0]?.clientX ?? null;
        }}
        onTouchEnd={(e) => {
          const startX = touchStartXRef.current;
          const endX = e.changedTouches[0]?.clientX ?? null;
          touchStartXRef.current = null;
          setIsSliderPaused(false);
          if (startX !== null && endX !== null) {
            const delta = endX - startX;
            if (delta < -45) goToNextSlide();
            else if (delta > 45) goToPrevSlide();
          }
        }}
        className="relative w-full overflow-hidden border-b border-white/10"
      >
        {sliderDramas.length === 0 ? (
          <div className="relative min-h-[420px] sm:min-h-[520px] lg:min-h-[580px] flex items-end">
            <img
              src={HERO_FALLBACK_IMAGE}
              alt={settings.siteName}
              referrerPolicy="no-referrer"
              className="absolute inset-0 w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#09090B] via-[#09090B]/65 to-black/30" />
            <div className="absolute inset-0 bg-gradient-to-r from-[#09090B]/95 via-[#09090B]/55 to-transparent" />

            <div className="relative z-10 max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-10 sm:py-16">
              <div className="max-w-2xl space-y-4">
                <p className="text-xs sm:text-sm font-medium text-zinc-400">
                  {settings.siteName}
                </p>
                <h1 className="text-3xl sm:text-5xl font-bold text-white tracking-tight text-balance">
                  {t(language, 'noDramasTitle')}
                </h1>
                <p className="text-sm sm:text-base text-zinc-300 leading-relaxed line-clamp-3 max-w-xl">
                  {t(language, 'noDramasSubtitle')}
                </p>
                <div className="flex flex-wrap items-center gap-3 pt-2">
                  <Link
                    to="/dramas"
                    className="min-h-[44px] px-6 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors"
                  >
                    <span>{t(language, 'allDramas')}</span>
                    <ArrowRight className="w-4 h-4" />
                  </Link>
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
        ) : (
          <div className="relative w-full overflow-hidden">
            <div
              className="flex transition-transform duration-500 ease-out"
              style={{ transform: `translateX(-${activeSlide * 100}%)` }}
            >
              {sliderDramas.map((drama, idx) => {
                const slideTitle =
                  language === 'bn' && drama.titleBn ? drama.titleBn : drama.title;
                const slideDesc =
                  language === 'bn' && drama.descriptionBn
                    ? drama.descriptionBn
                    : drama.description;
                const slideImage = drama.coverUrl || drama.posterUrl || HERO_FALLBACK_IMAGE;

                return (
                  <div
                    key={drama.id}
                    aria-hidden={idx !== activeSlide}
                    className="w-full shrink-0 relative min-h-[440px] sm:min-h-[540px] lg:min-h-[600px] flex items-end"
                  >
                    <img
                      src={slideImage}
                      alt={slideTitle}
                      referrerPolicy="no-referrer"
                      className="absolute inset-0 w-full h-full object-cover"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#09090B] via-[#09090B]/65 to-black/30" />
                    <div className="absolute inset-0 bg-gradient-to-r from-[#09090B]/95 via-[#09090B]/55 to-transparent" />

                    <div className="relative z-10 max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 pt-12 pb-16 sm:py-16">
                      <div className="max-w-2xl space-y-4">
                        <p className="text-xs sm:text-sm font-medium text-rose-400 tracking-wide flex flex-wrap items-center gap-2">
                          <span>{drama.category}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{drama.releaseYear}</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {drama.totalEpisodes} {t(language, 'episodesLabel')}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 text-zinc-200 tabular-nums">
                            <Eye className="w-3.5 h-3.5 text-rose-400" />
                            <span>
                              {formatViewCount(drama.viewCount)} {t(language, 'viewsLabel')}
                            </span>
                          </span>
                        </p>

                        <h1 className="text-3xl sm:text-5xl font-bold text-white tracking-tight text-balance">
                          {slideTitle}
                        </h1>

                        <p className="text-sm sm:text-base text-zinc-300 leading-relaxed line-clamp-3 max-w-xl">
                          {slideDesc}
                        </p>

                        <div className="flex flex-wrap items-center gap-3 pt-2">
                          <Link
                            to={`/drama/${drama.id}`}
                            className="min-h-[44px] px-6 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors"
                          >
                            <Play className="w-4 h-4 fill-current" />
                            <span>{t(language, 'watchNow')}</span>
                          </Link>
                          <Link
                            to={`/drama/${drama.id}`}
                            className="min-h-[44px] px-5 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white text-sm font-medium inline-flex items-center gap-2 transition-colors"
                          >
                            <span>{t(language, 'viewDetails')}</span>
                          </Link>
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
                );
              })}
            </div>

            {sliderDramas.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={goToPrevSlide}
                  aria-label="Previous drama"
                  className="hidden sm:flex absolute left-4 top-1/2 -translate-y-1/2 z-20 w-10 h-10 rounded-full bg-black/55 hover:bg-black/80 border border-white/15 text-white items-center justify-center backdrop-blur-sm transition-colors"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
                <button
                  type="button"
                  onClick={goToNextSlide}
                  aria-label="Next drama"
                  className="hidden sm:flex absolute right-4 top-1/2 -translate-y-1/2 z-20 w-10 h-10 rounded-full bg-black/55 hover:bg-black/80 border border-white/15 text-white items-center justify-center backdrop-blur-sm transition-colors"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>

                <div
                  role="tablist"
                  aria-label="Hero drama slides"
                  className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 px-3 py-1.5 rounded-full bg-black/45 backdrop-blur-sm border border-white/10"
                >
                  {sliderDramas.map((drama, idx) => (
                    <button
                      key={drama.id}
                      type="button"
                      role="tab"
                      aria-selected={idx === activeSlide}
                      aria-label={`Slide ${idx + 1}: ${drama.title}`}
                      onClick={() => setActiveSlide(idx)}
                      className={`h-2 rounded-full transition-all duration-300 ${
                        idx === activeSlide
                          ? 'w-6 bg-rose-500'
                          : 'w-2 bg-white/40 hover:bg-white/70'
                      }`}
                    />
                  ))}
                </div>
              </>
            )}
          </div>
        )}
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
