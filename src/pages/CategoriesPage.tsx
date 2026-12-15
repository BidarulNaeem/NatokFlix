import { useEffect, useMemo, useState } from 'react';
import { Grid } from 'lucide-react';
import { DramaCard } from '../components/DramaCard';
import { useApp } from '../contexts/AppContext';
import { fetchPublishedDramas } from '../lib/firestoreService';
import { t } from '../lib/i18n';
import type { Drama } from '../types/drama';

export function CategoriesPage() {
  const { language, settings } = useApp();
  const [dramas, setDramas] = useState<Drama[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [activeCategory, setActiveCategory] = useState<string>('All');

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
          setLoadError(err instanceof Error ? err.message : 'Unable to load categories.');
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

  const countsByCategory = useMemo(() => {
    const map: Record<string, number> = {};
    for (const d of dramas) {
      map[d.category] = (map[d.category] || 0) + 1;
    }
    return map;
  }, [dramas]);

  const filtered = useMemo(() => {
    if (activeCategory === 'All') return dramas;
    return dramas.filter((d) => d.category === activeCategory);
  }, [activeCategory, dramas]);

  return (
    <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-6 min-h-[75vh]">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold text-white">
          {t(language, 'categories')}
        </h1>
        <p className="text-sm text-zinc-400 mt-1">{t(language, 'browseByCategory')}</p>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-3">
        <button
          type="button"
          onClick={() => setActiveCategory('All')}
          className={`min-h-[56px] p-3.5 rounded-xl border text-left transition-colors ${
            activeCategory === 'All'
              ? 'bg-rose-600 border-rose-500 text-white'
              : 'bg-[#141418] border-white/10 text-zinc-200 hover:border-white/25'
          }`}
        >
          <p className="text-sm font-semibold truncate">{t(language, 'allCategories')}</p>
          <p className="text-xs opacity-75 tabular-nums mt-0.5">{dramas.length} Series</p>
        </button>

        {settings.categories.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setActiveCategory(cat)}
            className={`min-h-[56px] p-3.5 rounded-xl border text-left transition-colors ${
              activeCategory === cat
                ? 'bg-rose-600 border-rose-500 text-white'
                : 'bg-[#141418] border-white/10 text-zinc-200 hover:border-white/25'
            }`}
          >
            <p className="text-sm font-semibold truncate">{cat}</p>
            <p className="text-xs opacity-75 tabular-nums mt-0.5">
              {countsByCategory[cat] || 0} Series
            </p>
          </button>
        ))}
      </div>

      {loading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-6">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="aspect-[3/4] rounded-xl bg-zinc-900 animate-pulse" />
          ))}
        </div>
      ) : loadError ? (
        <div className="rounded-2xl bg-[#141418] border border-rose-500/30 p-10 text-center space-y-3">
          <Grid className="w-8 h-8 text-rose-400 mx-auto" />
          <p className="text-sm text-zinc-300">{loadError}</p>
          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            className="min-h-[38px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold transition-colors"
          >
            Try Again
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl bg-[#141418] border border-white/10 p-10 text-center space-y-2">
          <Grid className="w-8 h-8 text-zinc-500 mx-auto" />
          <p className="text-sm text-zinc-400">{t(language, 'noResults')}</p>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-6">
          {filtered.map((drama) => (
            <DramaCard key={drama.id} drama={drama} />
          ))}
        </div>
      )}
    </main>
  );
}
