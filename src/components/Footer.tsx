import { Globe } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useApp } from '../contexts/AppContext';
import { t } from '../lib/i18n';

export function Footer() {
  const { language, toggleLanguage, settings } = useApp();
  const siteLabel =
    language === 'bn' && settings.siteNameBn ? settings.siteNameBn : settings.siteName;

  return (
    <footer className="border-t border-white/10 bg-[#09090B] pb-20 md:pb-8 mt-16">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
        <div className="space-y-1">
          <p className="text-sm font-semibold text-white">{siteLabel}</p>
          <p className="text-xs text-zinc-500">
            © {new Date().getFullYear()} {siteLabel}. {t(language, 'footerRights')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs text-zinc-400">
          <Link to="/dramas" className="hover:text-white transition-colors py-2">
            {t(language, 'allDramas')}
          </Link>
          <Link to="/categories" className="hover:text-white transition-colors py-2">
            {t(language, 'categories')}
          </Link>
          <Link to="/latest" className="hover:text-white transition-colors py-2">
            {t(language, 'latestEpisodes')}
          </Link>
          <button
            type="button"
            onClick={toggleLanguage}
            className="min-h-[36px] px-3 py-1.5 rounded-lg border border-white/10 bg-zinc-900 hover:bg-zinc-800 text-zinc-200 inline-flex items-center gap-1.5 transition-colors"
          >
            <Globe className="w-3.5 h-3.5 text-zinc-400" />
            <span>{t(language, 'languageToggle')}</span>
          </button>
        </div>
      </div>
    </footer>
  );
}
