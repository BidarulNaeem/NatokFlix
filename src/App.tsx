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
import { CategoriesPage } from './pages/CategoriesPage';
import { DramaDetailsPage } from './pages/DramaDetailsPage';
import { HomePage } from './pages/HomePage';
import { LatestEpisodesPage } from './pages/LatestEpisodesPage';
import { SearchPage } from './pages/SearchPage';

const MONETAG_SCRIPT_SRC = 'https://quge5.com/88/tag.min.js';
const MONETAG_ZONE_ID = '324691';

function removeMonetagScripts() {
  const selectors = [
    'script[data-natokflix-monetag="true"]',
    'script[src*="quge5.com"]',
    `script[data-zone="${MONETAG_ZONE_ID}"]`,
  ];
  document.querySelectorAll(selectors.join(', ')).forEach((node) => {
    node.parentNode?.removeChild(node);
  });
}

function MonetagScriptController({ isAdminRoute }: { isAdminRoute: boolean }) {
  const { settings, settingsLoaded } = useApp();
  const monetagEnabled = settings.monetagEnabled !== false;

  useEffect(() => {
    if (!settingsLoaded) return;

    if (!monetagEnabled || isAdminRoute) {
      removeMonetagScripts();
      return;
    }

    const existing = document.querySelector('script[data-natokflix-monetag="true"]');
    if (!existing) {
      const script = document.createElement('script');
      script.src = MONETAG_SCRIPT_SRC;
      script.setAttribute('data-zone', MONETAG_ZONE_ID);
      script.async = true;
      script.setAttribute('data-cfasync', 'false');
      script.setAttribute('data-natokflix-monetag', 'true');
      document.head.appendChild(script);
    }
  }, [settingsLoaded, monetagEnabled, isAdminRoute]);

  return null;
}

function AppLayout() {
  const location = useLocation();
  const isAdminRoute = location.pathname.startsWith('/admin');

  return (
    <div className="min-h-screen flex flex-col bg-[#09090B] text-zinc-100">
      <MonetagScriptController isAdminRoute={isAdminRoute} />
      <Navbar />
      <div className="flex-1">
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/dramas" element={<AllDramasPage />} />
          <Route path="/categories" element={<CategoriesPage />} />
          <Route path="/latest" element={<LatestEpisodesPage />} />
          <Route path="/search" element={<SearchPage />} />
          <Route path="/drama/:dramaId" element={<DramaDetailsPage />} />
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
