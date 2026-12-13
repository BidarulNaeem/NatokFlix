import { useEffect, useMemo, useState } from 'react';
import { Search as SearchIcon } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { DramaCard } from '../components/DramaCard';
import { useApp } from '../contexts/AppContext';
import { fetchPublishedDramas } from '../lib/firestoreService';
import { t } from '../lib/i18n';
import type { Drama } from '../types/drama';

export function SearchPage() {
  const { language } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialQuery = searchParams.get('q') || '';
  const [queryText, setQueryText] = useState(initialQuery);
  const [dramas, setDramas] = useState<Drama[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        const list = await fetchPublishedDramas(100);
        if (!cancelled) setDramas(list);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleInput = (value: string) => {
    setQueryText(value);
    if (value.trim()) {
      setSearchParams({ q: value });
    } else {
      setSearchParams({});
    }
  };

  const results = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    if (!q) return dramas;
    return dramas.filter(
      (d) =>
        d.title.toLowerCase().includes(q) ||
        (d.titleBn || '').toLowerCase().includes(q) ||
        d.category.toLowerCase().includes(q) ||
        d.description.toLowerCase().includes(q) ||
        (d.descriptionBn || '').toLowerCase().includes(q),
    );
  }, [dramas, queryText]);

  return (
    <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-6 min-h-[75vh]">
      <div className="max-w-2xl space-y-3">
        <h1 className="text-2xl sm:text-3xl font-bold text-white">{t(language, 'search')}</h1>
        <div className="relative flex items-center">
          <SearchIcon className="w-4 h-4 text-zinc-400 absolute left-4 pointer-events-none" />
          <input
            type="search"
            autoFocus
            value={queryText}
            onChange={(e) => handleInput(e.target.value)}
            placeholder={t(language, 'searchPlaceholder')}
            className="w-full min-h-[48px] pl-11 pr-4 py-3 rounded-xl bg-[#141418] border border-white/10 text-sm sm:text-base text-white placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-rose-500"
          />
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-6">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="aspect-[3/4] rounded-xl bg-zinc-900 animate-pulse" />
          ))}
        </div>
      ) : results.length === 0 ? (
        <div className="rounded-2xl bg-[#141418] border border-white/10 p-10 text-center space-y-2">
          <SearchIcon className="w-8 h-8 text-zinc-500 mx-auto" />
          <p className="text-sm text-zinc-400">{t(language, 'noResults')}</p>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-6">
          {results.map((drama) => (
            <DramaCard key={drama.id} drama={drama} />
          ))}
        </div>
      )}
    </main>
  );
}
