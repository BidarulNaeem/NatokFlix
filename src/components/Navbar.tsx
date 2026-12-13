import { Clapperboard, Film, Globe, Grid, Home, Search } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { useApp } from '../contexts/AppContext';
import { t } from '../lib/i18n';

export function Navbar() {
  const { language, toggleLanguage, settings } = useApp();
  const location = useLocation();

  const isAdminRoute = location.pathname.startsWith('/admin');
  if (isAdminRoute) return null;

  const siteLabel =
    language === 'bn' && settings.siteNameBn ? settings.siteNameBn : settings.siteName;

  const navItems = [
    { to: '/', label: t(language, 'home'), icon: Home },
    { to: '/dramas', label: t(language, 'allDramas'), icon: Film },
    { to: '/categories', label: t(language, 'categories'), icon: Grid },
    { to: '/latest', label: t(language, 'latestEpisodes'), icon: Clapperboard },
    { to: '/search', label: t(language, 'search'), icon: Search },
  ];

  const isActive = (path: string) =>
    path === '/' ? location.pathname === '/' : location.pathname.startsWith(path);

  return (
    <>
      {/* Desktop & Mobile Top Navigation — Strictly 3-Zone Contract */}
      <header className="sticky top-0 z-40 bg-[#09090B]/90 backdrop-blur-md border-b border-white/10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-14 sm:h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Brand Wordmark */}
          <Link
            to="/"
            className="flex items-center gap-2.5 text-lg sm:text-xl font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            {settings.logoUrl ? (
              <img
                src={settings.logoUrl}
                alt={siteLabel}
                referrerPolicy="no-referrer"
                className="h-7 w-7 rounded-md object-cover"
              />
            ) : null}
            <span>{siteLabel}</span>
          </Link>

          {/* Zone 2: 5 Concise Single-Line Links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
            {navItems.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
                  isActive(item.to)
                    ? 'text-white border-rose-500'
                    : 'text-zinc-400 border-transparent hover:text-white hover:border-zinc-700'
                }`}
              >
                {item.label}
              </Link>
            ))}
          </nav>

          {/* Zone 3: 1 Primary Action (Language Toggle) */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={toggleLanguage}
              className="min-h-[40px] px-4 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-zinc-200 text-xs sm:text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors"
            >
              <Globe className="w-4 h-4 text-zinc-400" />
              <span>{t(language, 'languageToggle')}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Bottom Tab Bar (Thumb-Zone Navigation, <= 15% Viewport Cap) */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#09090B]/95 backdrop-blur-md border-t border-white/10"
      >
        <div className="grid grid-cols-5 h-16">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = isActive(item.to);
            return (
              <Link
                key={item.to}
                to={item.to}
                className={`min-h-[44px] flex flex-col items-center justify-center gap-1 px-1 transition-colors ${
                  active ? 'text-rose-500' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="text-[10px] font-medium truncate max-w-full">
                  {item.label}
                </span>
              </Link>
            );
          })}
        </div>
      </nav>
    </>
  );
}
