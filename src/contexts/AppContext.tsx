import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  DEFAULT_WEBSITE_SETTINGS,
  fetchWebsiteSettings,
} from '../lib/firestoreService';
import type { Episode, Language, WebsiteSettings } from '../types/drama';

interface SessionUnlockItem {
  episodeId: string;
  dramaId: string;
  tokenJti: string;
  verifiedProvider: string;
  unlockedAt: number;
}

export interface AdminSessionUser {
  username: string;
  role: string;
  expiresAt?: number;
}

interface AppContextValue {
  adminSessionReady: boolean;
  adminUser: AdminSessionUser | null;
  isAdmin: boolean;
  adminRole: string | null;
  adminVerifying: boolean;
  settings: WebsiteSettings;
  language: Language;
  setLanguage: (lang: Language) => void;
  toggleLanguage: () => void;
  refreshSettings: () => Promise<void>;
  viewerSessionKey: string;
  isEpisodeUnlocked: (episode: Episode) => boolean;
  markEpisodeUnlocked: (input: {
    dramaId: string;
    episodeId: string;
    campaignId?: string;
    tokenJti: string;
    verifiedProvider: string;
  }) => Promise<void>;
  loginAdmin: (username: string, password: string) => Promise<void>;
  logoutAdmin: () => Promise<void>;
  refreshAdminSession: () => Promise<boolean>;
  clearLocalAdminSession: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

function getOrCreateViewerSessionKey(): string {
  const keyName = 'natokflix_viewer_session_key';
  const existing = sessionStorage.getItem(keyName);
  if (existing && /^[a-zA-Z0-9_-]{8,64}$/.test(existing)) {
    return existing;
  }
  const generated = `vs_${Math.random().toString(36).slice(2)}_${Date.now().toString(36)}`;
  sessionStorage.setItem(keyName, generated);
  return generated;
}

function loadSessionUnlocks(): Record<string, SessionUnlockItem> {
  try {
    const raw = sessionStorage.getItem('natokflix_session_unlocks');
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, SessionUnlockItem>;
  } catch {
    return {};
  }
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [adminSessionReady, setAdminSessionReady] = useState(false);
  const [adminUser, setAdminUser] = useState<AdminSessionUser | null>(null);
  const [adminVerifying, setAdminVerifying] = useState(false);
  const [settings, setSettings] = useState<WebsiteSettings>(DEFAULT_WEBSITE_SETTINGS);
  const [language, setLanguageState] = useState<Language>(() => {
    const saved = localStorage.getItem('natokflix_lang');
    return saved === 'bn' ? 'bn' : 'en';
  });
  const [viewerSessionKey] = useState<string>(() => getOrCreateViewerSessionKey());
  const [sessionUnlocks, setSessionUnlocks] = useState<Record<string, SessionUnlockItem>>(() =>
    loadSessionUnlocks(),
  );

  const refreshSettings = useCallback(async () => {
    try {
      const loaded = await fetchWebsiteSettings();
      setSettings(loaded);
      if (loaded.seoTitle) {
        document.title = loaded.seoTitle;
      }
      if (!localStorage.getItem('natokflix_lang')) {
        setLanguageState(loaded.defaultLanguage);
      }
    } catch {
      // Keep defaults on transient error
    }
  }, []);

  const refreshAdminSession = useCallback(async (): Promise<boolean> => {
    setAdminVerifying(true);
    try {
      const response = await fetch('/api/admin/session', {
        method: 'GET',
        credentials: 'include',
      });
      if (!response.ok) {
        setAdminUser(null);
        return false;
      }
      const data = (await response.json()) as {
        authenticated: boolean;
        username?: string;
        role?: string;
        expiresAt?: number;
      };
      if (data.authenticated && data.username) {
        setAdminUser({
          username: data.username,
          role: data.role || 'super_admin',
          expiresAt: data.expiresAt,
        });
        return true;
      }
      setAdminUser(null);
      return false;
    } catch {
      setAdminUser(null);
      return false;
    } finally {
      setAdminSessionReady(true);
      setAdminVerifying(false);
    }
  }, []);

  useEffect(() => {
    void refreshSettings();
    void refreshAdminSession();
  }, [refreshSettings, refreshAdminSession]);

  const setLanguage = useCallback((lang: Language) => {
    setLanguageState(lang);
    localStorage.setItem('natokflix_lang', lang);
  }, []);

  const toggleLanguage = useCallback(() => {
    setLanguage(language === 'en' ? 'bn' : 'en');
  }, [language, setLanguage]);

  const isAdmin = Boolean(adminUser);
  const adminRole = adminUser?.role || null;

  const isEpisodeUnlocked = useCallback(
    (episode: Episode): boolean => {
      if (episode.isFree) return true;
      if (isAdmin) return true;
      if (sessionUnlocks[episode.id]) return true;
      return false;
    },
    [isAdmin, sessionUnlocks],
  );

  const markEpisodeUnlocked = useCallback(
    async (input: {
      dramaId: string;
      episodeId: string;
      campaignId?: string;
      tokenJti: string;
      verifiedProvider: string;
    }) => {
      const updated = {
        ...sessionUnlocks,
        [input.episodeId]: {
          episodeId: input.episodeId,
          dramaId: input.dramaId,
          tokenJti: input.tokenJti,
          verifiedProvider: input.verifiedProvider,
          unlockedAt: Date.now(),
        },
      };
      setSessionUnlocks(updated);
      sessionStorage.setItem('natokflix_session_unlocks', JSON.stringify(updated));
    },
    [sessionUnlocks],
  );

  const loginAdmin = useCallback(async (username: string, password: string) => {
    setAdminVerifying(true);
    try {
      const response = await fetch('/api/admin/login', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({ username: username.trim(), password }),
      });

      const rawText = await response.text();
      let data: {
        authenticated?: boolean;
        username?: string;
        role?: string;
        expiresAt?: number;
        error?: string;
      } = {};
      try {
        data = rawText ? (JSON.parse(rawText) as typeof data) : {};
      } catch {
        data = {};
      }

      if (!response.ok || !data.authenticated || !data.username) {
        setAdminUser(null);
        if (response.status >= 500) {
          throw new Error(
            data.error ||
              `Authentication service error (HTTP ${response.status}). Check Vercel function logs and environment variables.`,
          );
        }
        throw new Error(data.error || 'Invalid username or password.');
      }

      setAdminUser({
        username: data.username,
        role: data.role || 'super_admin',
        expiresAt: data.expiresAt,
      });
      setAdminSessionReady(true);
    } finally {
      setAdminVerifying(false);
    }
  }, []);

  const logoutAdmin = useCallback(async () => {
    try {
      await fetch('/api/admin/logout', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'X-Requested-With': 'XMLHttpRequest',
        },
      });
    } finally {
      setAdminUser(null);
    }
  }, []);

  const clearLocalAdminSession = useCallback(() => {
    setAdminUser(null);
  }, []);

  return (
    <AppContext.Provider
      value={{
        adminSessionReady,
        adminUser,
        isAdmin,
        adminRole,
        adminVerifying,
        settings,
        language,
        setLanguage,
        toggleLanguage,
        refreshSettings,
        viewerSessionKey,
        isEpisodeUnlocked,
        markEpisodeUnlocked,
        loginAdmin,
        logoutAdmin,
        refreshAdminSession,
        clearLocalAdminSession,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useApp must be used within AppProvider');
  }
  return ctx;
}
