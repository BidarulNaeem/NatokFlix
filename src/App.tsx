/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Footer } from './components/Footer';
import { Navbar } from './components/Navbar';
import { AppProvider, useApp } from './contexts/AppContext';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { AdminLoginPage } from './pages/AdminLoginPage';
import { AllDramasPage } from './pages/AllDramasPage';
import { BloggerExportPage } from './pages/BloggerExportPage';
import { CategoriesPage } from './pages/CategoriesPage';
import { DramaDetailsPage } from './pages/DramaDetailsPage';
import { HomePage } from './pages/HomePage';
import { LatestEpisodesPage } from './pages/LatestEpisodesPage';
import { SearchPage } from './pages/SearchPage';

const MONETAG_SCRIPT_SRC = 'https://quge5.com/88/tag.min.js';
const MONETAG_ZONE_ID = '324691';

interface WindowWithMonetag extends Window {
  __natokflixMonetagInjected?: boolean;
}

function purgeMonetagArtifacts() {
  const selectors = [
    'script[data-natokflix-monetag="true"]',
    'script[src*="quge5.com"]',
    'script[src*="6opo.com"]',
    'script[src*="auqot.com"]',
    'script[src*="ekhay.com"]',
    'script[src*="b3mny.com"]',
    `script[data-zone="${MONETAG_ZONE_ID}"]`,
  ];
  document.querySelectorAll(selectors.join(', ')).forEach((node) => {
    node.parentNode?.removeChild(node);
  });

  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    void navigator.serviceWorker
      .getRegistrations()
      .then((registrations) => {
        registrations.forEach((reg) => {
          const scriptUrl =
            reg.active?.scriptURL || reg.waiting?.scriptURL || reg.installing?.scriptURL || '';
          if (scriptUrl && !scriptUrl.endsWith('/sw.js')) {
            void reg.unregister();
          }
        });
      })
      .catch(() => {});
  }
}

function MonetagScriptController({ isAdminRoute }: { isAdminRoute: boolean }) {
  const { settings, settingsLoaded } = useApp();
  const monetagEnabled = settings.monetagEnabled === true;

  useEffect(() => {
    if (!settingsLoaded) return;

    const win = window as WindowWithMonetag;

    if (!monetagEnabled) {
      purgeMonetagArtifacts();
      if (!isAdminRoute && win.__natokflixMonetagInjected) {
        win.__natokflixMonetagInjected = false;
        window.location.reload();
      }
      return;
    }

    if (isAdminRoute) {
      purgeMonetagArtifacts();
      return;
    }

    const existing =
      document.querySelector('script[data-natokflix-monetag="true"]') ||
      document.querySelector(`script[src="${MONETAG_SCRIPT_SRC}"]`);
    if (!existing) {
      const script = document.createElement('script');
      script.src = MONETAG_SCRIPT_SRC;
      script.dataset.zone = MONETAG_ZONE_ID;
      script.async = true;
      script.setAttribute('data-cfasync', 'false');
      script.setAttribute('data-natokflix-monetag', 'true');
      win.__natokflixMonetagInjected = true;
      document.head.appendChild(script);
    }
  }, [settingsLoaded, monetagEnabled, isAdminRoute]);

  useEffect(() => {
    if (!settingsLoaded || monetagEnabled || isAdminRoute) return;
    const handlePageShow = (e: PageTransitionEvent) => {
      if (e.persisted || (window as WindowWithMonetag).__natokflixMonetagInjected) {
        window.location.reload();
      }
    };
    window.addEventListener('pageshow', handlePageShow);
    return () => window.removeEventListener('pageshow', handlePageShow);
  }, [settingsLoaded, monetagEnabled, isAdminRoute]);

  return null;
}

function AppLayout() {
  const location = useLocation();
  const isAdminRoute = location.pathname.startsWith('/admin');
  const isUtilityRoute = location.pathname.startsWith('/blogger-export');

  return (
    <div className="min-h-screen flex flex-col bg-[#09090B] text-zinc-100">
      <MonetagScriptController isAdminRoute={isAdminRoute || isUtilityRoute} />
      <Navbar />
      <div className="flex-1">
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/dramas" element={<AllDramasPage />} />
          <Route path="/categories" element={<CategoriesPage />} />
          <Route path="/latest" element={<LatestEpisodesPage />} />
          <Route path="/search" element={<SearchPage />} />
          <Route path="/drama/:dramaId" element={<DramaDetailsPage />} />
          <Route path="/blogger-export" element={<BloggerExportPage />} />
          <Route path="/admin" element={<AdminLoginPage />} />
          <Route path="/admin/dashboard" element={<AdminDashboardPage />} />
          <Route path="/admin/login" element={<Navigate to="/admin" replace />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </div>
      {!isAdminRoute && <Footer />}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppProvider>
        <BrowserRouter>
          <AppLayout />
        </BrowserRouter>
      </AppProvider>
    </ErrorBoundary>
  );
}
