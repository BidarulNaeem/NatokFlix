import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import {
  ADMIN_OWNER_EMAIL,
  auth,
  createGoogleAuthProvider,
  db,
} from '../lib/firebase';
import {
  DEFAULT_WEBSITE_SETTINGS,
  fetchWebsiteSettings,
  isFirebaseUserAuthorizedAdmin,
  parseWebsiteSettingsData,
  verifyAndBootstrapFirebaseAdmin,
} from '../lib/firestoreService';
import { isSafeHttpOrAssetUrl } from '../lib/validation';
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
  firebaseAuthReady: boolean;
  firebaseAdminAuthorized: boolean;
  firebaseAdminEmail: string | null;
  firebaseConnecting: boolean;
  firebaseAuthError: string | null;
  connectFirebaseAdmin: () => Promise<boolean>;
  disconnectFirebaseAdmin: () => Promise<void>;
  settings: WebsiteSettings;
  settingsLoaded: boolean;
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

  const [firebaseAuthReady, setFirebaseAuthReady] = useState(false);
  const [firebaseAdminAuthorized, setFirebaseAdminAuthorized] = useState(false);
  const [firebaseAdminEmail, setFirebaseAdminEmail] = useState<string | null>(null);
  const [firebaseConnecting, setFirebaseConnecting] = useState(false);
  const [firebaseAuthError, setFirebaseAuthError] = useState<string | null>(null);

  const [settings, setSettings] = useState<WebsiteSettings>(DEFAULT_WEBSITE_SETTINGS);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const snapshotReceivedRef = useRef(false);
  const [language, setLanguageState] = useState<Language>(() => {
    const saved = localStorage.getItem('natokflix_lang');
    if (saved === 'bn' || saved === 'hi' || saved === 'en') {
      return saved;
    }
    return 'en';
  });
  const [viewerSessionKey] = useState<string>(() => getOrCreateViewerSessionKey());
  const [sessionUnlocks, setSessionUnlocks] = useState<Record<string, SessionUnlockItem>>(() =>
    loadSessionUnlocks(),
  );

  const refreshSettings = useCallback(async (force = false) => {
    try {
      const loaded = await fetchWebsiteSettings();
      if (!force && snapshotReceivedRef.current) {
        return;
      }
      setSettings(loaded);
      if (loaded.seoTitle) {
        document.title = loaded.seoTitle;
      }
      if (!localStorage.getItem('natokflix_lang')) {
        setLanguageState(loaded.defaultLanguage);
      }
    } catch {
      // Keep defaults on transient error
    } finally {
      setSettingsLoaded(true);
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

  useEffect(() => {
    const settingsRef = doc(db, 'websiteSettings', 'global');
    const unsubscribe = onSnapshot(
      settingsRef,
      (snap) => {
        snapshotReceivedRef.current = true;
        if (!snap.exists()) {
          setSettings(DEFAULT_WEBSITE_SETTINGS);
          setSettingsLoaded(true);
          return;
        }
        const loaded = parseWebsiteSettingsData(snap.data() as Partial<WebsiteSettings>);
        setSettings(loaded);
        setSettingsLoaded(true);
        if (loaded.seoTitle) {
          document.title = loaded.seoTitle;
        }
      },
      () => {
        // Keep current state if snapshot listener is transiently interrupted
      },
    );
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const rawLogo = (settings.logoUrl || '').trim();
    const targetHref = rawLogo && isSafeHttpOrAssetUrl(rawLogo) ? rawLogo : '/favicon.svg';

    document
      .querySelectorAll('link[rel="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"]')
      .forEach((node) => {
        node.parentNode?.removeChild(node);
      });

    const rels = ['icon', 'shortcut icon', 'apple-touch-icon'] as const;
    rels.forEach((rel) => {
      const link = document.createElement('link');
      link.rel = rel;
      link.href = targetHref;
      link.referrerPolicy = 'no-referrer';
      if (targetHref === '/favicon.svg' && rel === 'icon') {
        link.type = 'image/svg+xml';
      }
      document.head.appendChild(link);
    });
  }, [settings.logoUrl]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      try {
        if (!fbUser) {
          setFirebaseAdminAuthorized(false);
          setFirebaseAdminEmail(null);
          return;
        }
        const ok = await isFirebaseUserAuthorizedAdmin(fbUser);
        setFirebaseAdminAuthorized(ok);
        setFirebaseAdminEmail(ok ? fbUser.email || ADMIN_OWNER_EMAIL : null);
      } catch {
        setFirebaseAdminAuthorized(false);
        setFirebaseAdminEmail(null);
      } finally {
        setFirebaseAuthReady(true);
      }
    });
    return unsubscribe;
  }, []);

  const connectFirebaseAdmin = useCallback(async (): Promise<boolean> => {
    if (!adminUser) {
      setFirebaseAuthError('Sign in with your administrator username and password first.');
      return false;
    }

    setFirebaseConnecting(true);
    setFirebaseAuthError(null);
    try {
      const cred = await signInWithPopup(auth, createGoogleAuthProvider());
      const check = await verifyAndBootstrapFirebaseAdmin(cred.user);
      if (!check.authorized) {
        await signOut(auth).catch(() => {});
        setFirebaseAdminAuthorized(false);
        setFirebaseAdminEmail(null);
        setFirebaseAuthError(
          check.reason ||
            `Unauthorized account. Use ${ADMIN_OWNER_EMAIL} to authorize Firestore persistence.`,
        );
        return false;
      }

      setFirebaseAdminAuthorized(true);
      setFirebaseAdminEmail(cred.user.email || ADMIN_OWNER_EMAIL);
      setFirebaseAuthReady(true);
      return true;
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code || '')
          : '';
      if (code === 'auth/unauthorized-domain') {
        const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
        setFirebaseAuthError(
          `Domain "${host}" is not authorized in Firebase Authentication. Add "${host}" under Firebase Console -> Authentication -> Settings -> Authorized domains, then retry.`,
        );
      } else if (code === 'auth/popup-closed-by-user') {
        setFirebaseAuthError('Google authorization popup was closed before completing.');
      } else if (code === 'auth/popup-blocked') {
        setFirebaseAuthError('Popup blocked by browser. Allow popups for this site and try again.');
      } else {
        setFirebaseAuthError(
          error instanceof Error ? error.message : 'Unable to connect Firestore admin session.',
        );
      }
      return false;
    } finally {
      setFirebaseConnecting(false);
    }
  }, [adminUser]);

  const disconnectFirebaseAdmin = useCallback(async () => {
    await signOut(auth).catch(() => {});
    setFirebaseAdminAuthorized(false);
    setFirebaseAdminEmail(null);
  }, []);

  const setLanguage = useCallback((lang: Language) => {
    setLanguageState(lang);
    localStorage.setItem('natokflix_lang', lang);
  }, []);

  const toggleLanguage = useCallback(() => {
    const next: Language = language === 'en' ? 'bn' : language === 'bn' ? 'hi' : 'en';
    setLanguage(next);
  }, [language, setLanguage]);

  const isAdmin = Boolean(adminUser);
  const adminRole = adminUser?.role || null;

  const isEpisodeUnlocked = useCallback(
    (episode: Episode): boolean => {
      if (episode.isFree) return true;
      if (sessionUnlocks[episode.id]) return true;
      return false;
    },
    [sessionUnlocks],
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
      await signOut(auth).catch(() => {});
      setFirebaseAdminAuthorized(false);
      setFirebaseAdminEmail(null);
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
        firebaseAuthReady,
        firebaseAdminAuthorized,
        firebaseAdminEmail,
        firebaseConnecting,
        firebaseAuthError,
        connectFirebaseAdmin,
        disconnectFirebaseAdmin,
        settings,
        settingsLoaded,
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
