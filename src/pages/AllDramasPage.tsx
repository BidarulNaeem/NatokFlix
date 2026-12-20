import { useEffect, useMemo, useState } from 'react';
import { Film, Headphones } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { DramaCard } from '../components/DramaCard';
import { useApp } from '../contexts/AppContext';
import { fetchPublishedDramas } from '../lib/firestoreService';
import { t } from '../lib/i18n';
import type { Drama, DubbingLanguage } from '../types/drama';

export function AllDramasPage() {
  const { language, settings } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialDub = searchParams.get('dub');
  const validInitialDub: 'All' | DubbingLanguage =
    initialDub === 'en' || initialDub === 'bn' || initialDub === 'hi' ? initialDub : 'All';

  const [dramas, setDramas] = useState<Drama[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [category, setCategory] = useState('All');
  const [dubbing, setDubbing] = useState<'All' | DubbingLanguage>(validInitialDub);
  const [sortBy, setSortBy] = useState<'latest' | 'trending' | 'az'>('latest');

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setLoadError(null);
      try {
        const list = await fetchPublishedDramas(100);
        if (!cancelled) setDramas(list);
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : 'Unable to load dramas.');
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

  const handleSelectDubbing = (next: 'All' | DubbingLanguage) => {
    setDubbing(next);
    if (next === 'All') {
      searchParams.delete('dub');
      setSearchParams(searchParams, { replace: true });
    } else {
      setSearchParams({ dub: next }, { replace: true });
    }
  };

  const visibleDramas = useMemo(() => {
    const filtered = dramas.filter((d) => {
      if (category !== 'All' && d.category !== category) return false;
      if (dubbing !== 'All' && d.dubbingLanguage !== dubbing) return false;
      return true;
    });
    if (sortBy === 'trending') {
      return [...filtered].sort((a, b) => Number(b.isTrending) - Number(a.isTrending));
    }
    if (sortBy === 'az') {
      return [...filtered].sort((a, b) => a.title.localeCompare(b.title));
    }
    return filtered;
  }, [category, dramas, dubbing, sortBy]);

  return (
    <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-6 min-h-[75vh]">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-white">
            {t(language, 'allDramas')}
          </h1>
          <p className="text-sm text-zinc-400 mt-1 tabular-nums">
            {visibleDramas.length} {visibleDramas.length === 1 ? 'Series' : 'Series'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            aria-label="Sort dramas"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'latest' | 'trending' | 'az')}
            className="min-h-[40px] px-3 py-2 rounded-xl bg-[#141418] border border-white/10 text-xs sm:text-sm text-zinc-200 focus:outline-none focus:ring-2 focus:ring-rose-500"
          >
            <option value="latest">Latest Releases</option>
            <option value="trending">Trending First</option>
            <option value="az">Title A–Z</option>
          </select>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row sm:flex-wrap items-start sm:items-center gap-3">
        <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-xl bg-[#141418] border border-white/10">
          <span className="inline-flex items-center gap-1 px-2 text-xs text-rose-400 font-semibold">
            <Headphones className="w-3.5 h-3.5" />
          </span>
          {(
            [
              { value: 'All', label: t(language, 'allDubbing') },
              { value: 'en', label: t(language, 'dubEn') },
              { value: 'bn', label: t(language, 'dubBn') },
              { value: 'hi', label: t(language, 'dubHi') },
            ] as const
          ).map((opt) => {
            const active = dubbing === opt.value;
            const activeStyle =
              opt.value === 'en'
                ? 'bg-sky-600 text-white'
                : opt.value === 'bn'
                  ? 'bg-emerald-600 text-white'
                  : opt.value === 'hi'
                    ? 'bg-amber-500 text-zinc-950'
                    : 'bg-rose-600 text-white';
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => handleSelectDubbing(opt.value)}
                className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                  active ? activeStyle : 'text-zinc-400 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-xl bg-[#141418] border border-white/10 w-fit">
          <button
            type="button"
            onClick={() => setCategory('All')}
            className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
              category === 'All' ? 'bg-rose-600 text-white' : 'text-zinc-400 hover:text-white'
            }`}
          >
            {t(language, 'allCategories')}
          </button>
          {settings.categories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                category === cat ? 'bg-rose-600 text-white' : 'text-zinc-400 hover:text-white'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-6">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="aspect-[3/4] rounded-xl bg-zinc-900 animate-pulse" />
          ))}
        </div>
      ) : loadError ? (
        <div className="rounded-2xl bg-[#141418] border border-rose-500/30 p-10 text-center space-y-3">
          <Film className="w-8 h-8 text-rose-400 mx-auto" />
          <p className="text-sm text-zinc-300">{loadError}</p>
          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            className="min-h-[38px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold transition-colors"
          >
            Try Again
          </button>
        </div>
      ) : visibleDramas.length === 0 ? (
        <div className="rounded-2xl bg-[#141418] border border-white/10 p-10 text-center space-y-2">
          <Film className="w-8 h-8 text-zinc-500 mx-auto" />
          <p className="text-sm text-zinc-400">{t(language, 'noResults')}</p>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-6">
          {visibleDramas.map((drama) => (
            <DramaCard key={drama.id} drama={drama} />
          ))}
        </div>
      )}
    </main>
  );
}
