import { useState } from 'react';
import { Eye, Film, Headphones, Play } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useApp } from '../contexts/AppContext';
import { getDubbingBadge, t } from '../lib/i18n';
import { formatViewCount } from '../lib/validation';
import type { Drama } from '../types/drama';

const DUB_BADGE_STYLES: Record<'en' | 'bn' | 'hi', string> = {
  en: 'bg-sky-500/90 text-white border-sky-300/40',
  bn: 'bg-emerald-600/90 text-white border-emerald-300/40',
  hi: 'bg-amber-500/90 text-zinc-950 border-amber-200/50',
};

export function DramaCard({ drama }: { drama: Drama }) {
  const { language } = useApp();
  const [imgError, setImgError] = useState(false);

  const displayTitle =
    language === 'bn' && drama.titleBn ? drama.titleBn : drama.title;
  const dubBadge = drama.dubbingLanguage
    ? getDubbingBadge(language, drama.dubbingLanguage)
    : '';

  return (
    <Link
      to={`/drama/${drama.id}`}
      className="group block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 rounded-xl"
    >
      <div className="relative aspect-[3/4] w-full overflow-hidden rounded-xl bg-[#141418] border border-white/10">
        {!imgError && drama.posterUrl ? (
          <img
            src={drama.posterUrl}
            alt={displayTitle}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
            className="h-full w-full object-cover transition-transform duration-200 ease-out group-hover:scale-[1.03]"
          />
        ) : (
          <div className="h-full w-full flex flex-col items-center justify-center gap-3 p-4 bg-gradient-to-br from-zinc-900 via-[#141418] to-zinc-950 text-center">
            <Film className="w-8 h-8 text-zinc-600" />
            <span className="text-xs font-medium text-zinc-400 line-clamp-2">
              {displayTitle}
            </span>
          </div>
        )}

        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 to-transparent opacity-80 group-hover:opacity-95 transition-opacity duration-200" />

        {drama.dubbingLanguage && dubBadge && (
          <div
            className={`absolute top-2.5 left-2.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-bold tracking-wide shadow-md ${
              DUB_BADGE_STYLES[drama.dubbingLanguage]
            }`}
          >
            <Headphones className="w-3 h-3 shrink-0" />
            <span>{dubBadge}</span>
          </div>
        )}

        <div className="absolute bottom-3 left-3 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-black/70 backdrop-blur-sm border border-white/10 text-[11px] font-medium text-zinc-100 tabular-nums">
          <Eye className="w-3 h-3 text-rose-400 shrink-0" />
          <span>{formatViewCount(drama.viewCount)}</span>
        </div>

        <div className="absolute bottom-3 right-3 h-10 w-10 rounded-full bg-rose-600 text-white flex items-center justify-center opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 transition-all duration-200 shadow-lg">
          <Play className="w-4 h-4 fill-current ml-0.5" />
        </div>
      </div>

      <div className="mt-2.5 space-y-1">
        <h3 className="text-sm sm:text-base font-semibold text-zinc-100 group-hover:text-white truncate">
          {displayTitle}
        </h3>
        <p className="text-xs text-zinc-400 flex items-center gap-1.5 truncate tabular-nums">
          <span className="truncate">{drama.category}</span>
          <span aria-hidden="true">·</span>
          <span>
            {drama.totalEpisodes} {t(language, 'episodesLabel')}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            {drama.status === 'Completed'
              ? t(language, 'statusCompleted')
              : t(language, 'statusOngoing')}
          </span>
        </p>
      </div>
    </Link>
  );
}
