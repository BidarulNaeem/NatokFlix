import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import {
  ADMIN_OWNER_EMAIL,
  auth,
  db,
  handleFirestoreError,
  isTransientFirestoreError,
  OperationType,
  storage,
} from './firebase';
import {
  isSafeExternalHttpUrl,
  isSafeHttpOrAssetUrl,
  isValidId,
  normalizeViewCount,
  parseAndValidateOdyseeEmbed,
  parseAndValidateYouTubeEmbed,
  SCHEMA_LIMITS,
  slugify,
  validateBloggerPostUrl,
} from './validation';
import type {
  AdCampaign,
  Drama,
  Episode,
  Language,
  WebsiteSettings,
} from '../types/drama';

function normalizeLanguageValue(raw: unknown): Language {
  if (raw === 'bn' || raw === 'hi' || raw === 'en') return raw;
  return 'en';
}

export const DEFAULT_WEBSITE_SETTINGS: WebsiteSettings = {
  siteName: 'NatokFlix',
  siteNameBn: 'নাটকফ্লিক্স',
  logoUrl: '',
  featuredDramaId: '',
  categories: ['Romance', 'Thriller', 'Family Drama', 'Comedy', 'Mystery'],
  seoTitle: 'NatokFlix — Short Drama Streaming',
  seoDescription:
    'Watch Bengali and English short dramas online with seamless episode streaming.',
  defaultLanguage: 'en',
  unlockPolicy: 'account_persistent',
  monetagEnabled: true,
};

export interface CatalogIntegrityReport {
  orphanEpisodes: Episode[];
  duplicateEpisodeNumbers: {
    dramaId: string;
    dramaTitle: string;
    episodeNumber: number;
    count: number;
  }[];
}

function toMillis(ts?: Timestamp | Date | null): number {
  if (!ts) return 0;
  if (ts instanceof Date) return ts.getTime();
  if (typeof (ts as Timestamp).toMillis === 'function') {
    return (ts as Timestamp).toMillis();
  }
  return 0;
}

function normalizeDrama(d: Drama): Drama {
  const dub =
    d.dubbingLanguage === 'en' || d.dubbingLanguage === 'bn' || d.dubbingLanguage === 'hi'
      ? d.dubbingLanguage
      : undefined;
  return {
    ...d,
    titleBn: d.titleBn || '',
    descriptionBn: d.descriptionBn || '',
    dubbingLanguage: dub,
    releaseInfo: d.releaseInfo || '',
    status: d.status === 'Completed' ? 'Completed' : 'Ongoing',
    viewCount: normalizeViewCount(d.viewCount),
  };
}

function normalizeEpisode(e: Episode): Episode {
  return {
    ...e,
    dramaPosterUrl: e.dramaPosterUrl || '',
    thumbnailUrl: e.thumbnailUrl || '',
    titleBn: e.titleBn || '',
    description: e.description || '',
    bloggerPostUrl: e.bloggerPostUrl || '',
    embedUrl: e.embedUrl || '',
    embedProvider: e.embedProvider || '',
    youtubeUrl: e.youtubeUrl || '',
    adDirectLink: e.adDirectLink || '',
    adCampaignId: e.adCampaignId || '',
  };
}

export function generateStableDocId(prefix: 'drama' | 'ep' | 'camp'): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 10)
      : Math.random().toString(36).slice(2, 12);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

async function withFirestoreRetry<T>(
  operation: () => Promise<T>,
  maxAttempts = 3,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (!isTransientFirestoreError(error) || attempt === maxAttempts) {
        throw error;
      }
      const delayMs = 300 * Math.pow(3, attempt - 1);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}

async function requireAuthenticatedFirebaseAdmin(): Promise<User> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error(
      'Cloud database session is not connected. Click "Connect Cloud Database" at the top of Admin Dashboard before saving.',
    );
  }
  if (!user.emailVerified) {
    throw new Error('Your Firebase account email must be verified to write to Firestore.');
  }
  const email = (user.email || '').toLowerCase();
  if (email === ADMIN_OWNER_EMAIL.toLowerCase()) {
    return user;
  }
  try {
    const adminDoc = await getDoc(doc(db, 'admins', user.uid));
    if (adminDoc.exists()) {
      return user;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `admins/${user.uid}`);
  }
  throw new Error(
    `Firebase account (${user.email || user.uid}) is not authorized for Firestore writes.`,
  );
}

export async function verifyAndBootstrapFirebaseAdmin(user: User): Promise<{
  authorized: boolean;
  reason?: string;
}> {
  if (!user.emailVerified) {
    return {
      authorized: false,
      reason: 'Google account email must be verified.',
    };
  }

  const email = (user.email || '').trim().toLowerCase();
  const isOwnerEmail = email === ADMIN_OWNER_EMAIL.toLowerCase();

  try {
    const adminRef = doc(db, 'admins', user.uid);
    const snap = await getDocFromServer(adminRef);
    if (snap.exists()) {
      return { authorized: true };
    }

    if (!isOwnerEmail) {
      return {
        authorized: false,
        reason: `Account "${user.email || 'unknown'}" is not authorized. Sign in with ${ADMIN_OWNER_EMAIL} to manage Firestore.`,
      };
    }

    await setDoc(adminRef, {
      uid: user.uid,
      email: user.email || ADMIN_OWNER_EMAIL,
      displayName: (user.displayName || 'NatokFlix Admin').slice(0, 120),
      role: 'super_admin',
      createdAt: serverTimestamp(),
    });

    const verified = await getDocFromServer(adminRef);
    if (!verified.exists()) {
      return {
        authorized: false,
        reason: 'Could not verify admin authorization record in Firestore.',
      };
    }

    return { authorized: true };
  } catch (error) {
    if (isOwnerEmail) {
      handleFirestoreError(error, OperationType.WRITE, `admins/${user.uid}`);
    }
    return {
      authorized: false,
      reason: `Account "${user.email || 'unknown'}" does not have Firestore admin permission. Sign in with ${ADMIN_OWNER_EMAIL}.`,
    };
  }
}

export async function isFirebaseUserAuthorizedAdmin(user: User | null): Promise<boolean> {
  if (!user || !user.emailVerified) return false;
  if ((user.email || '').trim().toLowerCase() === ADMIN_OWNER_EMAIL.toLowerCase()) {
    return true;
  }
  try {
    const snap = await getDoc(doc(db, 'admins', user.uid));
    return snap.exists();
  } catch {
    return false;
  }
}

// --- Public Read Queries (Firestore Source of Truth) ---

export function parseWebsiteSettingsData(
  raw: Partial<WebsiteSettings> | undefined,
): WebsiteSettings {
  const data = raw || {};
  return {
    siteName: data.siteName || DEFAULT_WEBSITE_SETTINGS.siteName,
    siteNameBn: data.siteNameBn || DEFAULT_WEBSITE_SETTINGS.siteNameBn,
    logoUrl: data.logoUrl || '',
    featuredDramaId: data.featuredDramaId || '',
    categories:
      Array.isArray(data.categories) && data.categories.length > 0
        ? data.categories
        : DEFAULT_WEBSITE_SETTINGS.categories,
    seoTitle: data.seoTitle || DEFAULT_WEBSITE_SETTINGS.seoTitle,
    seoDescription: data.seoDescription || DEFAULT_WEBSITE_SETTINGS.seoDescription,
    defaultLanguage: normalizeLanguageValue(data.defaultLanguage),
    unlockPolicy:
      data.unlockPolicy === 'session_only' ? 'session_only' : 'account_persistent',
    monetagEnabled:
      typeof data.monetagEnabled === 'boolean' ? data.monetagEnabled : true,
    updatedAt: data.updatedAt ?? null,
  };
}

export async function fetchWebsiteSettings(): Promise<WebsiteSettings> {
  const settingsRef = doc(db, 'websiteSettings', 'global');
  try {
    const snap = await withFirestoreRetry(() => getDocFromServer(settingsRef));
    if (!snap.exists()) {
      return DEFAULT_WEBSITE_SETTINGS;
    }
    return parseWebsiteSettingsData(snap.data() as Partial<WebsiteSettings>);
  } catch {
    try {
      const cachedSnap = await getDoc(settingsRef);
      if (cachedSnap.exists()) {
        return parseWebsiteSettingsData(cachedSnap.data() as Partial<WebsiteSettings>);
      }
    } catch {
      // Fall through to fail-closed defaults
    }
    return {
      ...DEFAULT_WEBSITE_SETTINGS,
      monetagEnabled: false,
    };
  }
}

export async function fetchPublishedDramas(maxResults = 60): Promise<Drama[]> {
  try {
    const q = query(
      collection(db, 'dramas'),
      where('isPublished', '==', true),
      limit(maxResults),
    );
    const snap = await withFirestoreRetry(() => getDocs(q));
    return snap.docs
      .map((d) => normalizeDrama({ id: d.id, ...(d.data() as Omit<Drama, 'id'>) }))
      .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'dramas');
  }
}

export async function fetchPublishedDramaById(dramaId: string): Promise<Drama | null> {
  if (!isValidId(dramaId)) return null;
  try {
    const snap = await withFirestoreRetry(() => getDoc(doc(db, 'dramas', dramaId)));
    if (!snap.exists()) return null;
    const data = snap.data() as Omit<Drama, 'id'>;
    if (!data.isPublished) return null;
    return normalizeDrama({ id: snap.id, ...data });
  } catch {
    return null;
  }
}

export async function fetchPublishedEpisodesForDrama(dramaId: string): Promise<Episode[]> {
  if (!isValidId(dramaId)) return [];
  try {
    const q = query(
      collection(db, 'episodes'),
      where('isPublished', '==', true),
      where('dramaId', '==', dramaId),
      limit(200),
    );
    const snap = await withFirestoreRetry(() => getDocs(q));
    return snap.docs
      .map((d) => normalizeEpisode({ id: d.id, ...(d.data() as Omit<Episode, 'id'>) }))
      .sort((a, b) => a.episodeNumber - b.episodeNumber);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'episodes');
  }
}

export async function fetchLatestPublishedEpisodes(maxResults = 16): Promise<Episode[]> {
  try {
    const epQuery = query(
      collection(db, 'episodes'),
      where('isPublished', '==', true),
      limit(Math.max(maxResults * 3, 60)),
    );
    const dramaQuery = query(
      collection(db, 'dramas'),
      where('isPublished', '==', true),
      limit(150),
    );
    const [epSnap, dramaSnap] = await withFirestoreRetry(() =>
      Promise.all([getDocs(epQuery), getDocs(dramaQuery)]),
    );
    const publishedDramaIds = new Set(dramaSnap.docs.map((d) => d.id));

    return epSnap.docs
      .map((d) => normalizeEpisode({ id: d.id, ...(d.data() as Omit<Episode, 'id'>) }))
      .filter((ep) => publishedDramaIds.has(ep.dramaId))
      .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt))
      .slice(0, maxResults);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'episodes');
  }
}

export async function fetchActiveAdCampaigns(): Promise<AdCampaign[]> {
  try {
    const q = query(collection(db, 'adCampaigns'), where('isActive', '==', true), limit(50));
    const snap = await withFirestoreRetry(() => getDocs(q));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AdCampaign, 'id'>) }));
  } catch {
    return [];
  }
}

// --- Protected Admin Queries (Returns ALL Published & Draft Records from Firestore) ---

export async function fetchAllDramasAdmin(): Promise<Drama[]> {
  await requireAuthenticatedFirebaseAdmin();
  try {
    const q = query(collection(db, 'dramas'), limit(200));
    const snap = await withFirestoreRetry(() => getDocs(q));
    return snap.docs
      .map((d) => normalizeDrama({ id: d.id, ...(d.data() as Omit<Drama, 'id'>) }))
      .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'dramas');
  }
}

export async function fetchAllEpisodesAdmin(dramaId?: string): Promise<Episode[]> {
  await requireAuthenticatedFirebaseAdmin();
  try {
    const q = dramaId
      ? query(collection(db, 'episodes'), where('dramaId', '==', dramaId), limit(500))
      : query(collection(db, 'episodes'), limit(500));
    const snap = await withFirestoreRetry(() => getDocs(q));
    return snap.docs
      .map((d) => normalizeEpisode({ id: d.id, ...(d.data() as Omit<Episode, 'id'>) }))
      .sort((a, b) => a.episodeNumber - b.episodeNumber);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'episodes');
  }
}

export async function fetchAllCampaignsAdmin(): Promise<AdCampaign[]> {
  await requireAuthenticatedFirebaseAdmin();
  try {
    const q = query(collection(db, 'adCampaigns'), limit(100));
    const snap = await withFirestoreRetry(() => getDocs(q));
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<AdCampaign, 'id'>) }))
      .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'adCampaigns');
  }
}

export async function fetchAdminDashboardCounts(): Promise<{
  totalDramas: number;
  publishedDramas: number;
  draftDramas: number;
  totalEpisodes: number;
}> {
  const [dramas, episodes] = await Promise.all([
    fetchAllDramasAdmin(),
    fetchAllEpisodesAdmin(),
  ]);
  const published = dramas.filter((d) => d.isPublished).length;
  return {
    totalDramas: dramas.length,
    publishedDramas: published,
    draftDramas: Math.max(0, dramas.length - published),
    totalEpisodes: episodes.length,
  };
}

// --- Blogger Resolver & Config (Backend URL Helpers) ---

async function adminApiRequest<T>(url: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(url, {
    ...options,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
      ...(options.headers || {}),
    },
  });

  const payload = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    throw new Error(payload.error || `Request failed (${res.status}).`);
  }
  return payload as T;
}

export async function fetchBloggerAllowedDomainsAdmin(): Promise<string[]> {
  const res = await adminApiRequest<{ allowedDomains: string[] }>('/api/admin/blogger-config', {
    method: 'GET',
  });
  return Array.isArray(res.allowedDomains) ? res.allowedDomains : [];
}

export interface BloggerPlayerResolutionDTO {
  ok: boolean;
  mode: 'post_iframe' | 'external_link';
  postUrl: string;
  playerUrl?: string;
  provider: string;
  reason?: string;
}

export async function resolveBloggerPlayerPublic(
  bloggerPostUrl: string,
  episodeId?: string,
): Promise<BloggerPlayerResolutionDTO> {
  const params = new URLSearchParams();
  if (bloggerPostUrl) params.set('url', bloggerPostUrl);
  if (episodeId) params.set('episodeId', episodeId);

  const res = await fetch(`/api/blogger/resolve?${params.toString()}`, {
    method: 'GET',
    credentials: 'include',
  });
  const payload = (await res.json().catch(() => ({}))) as Partial<BloggerPlayerResolutionDTO> & {
    error?: string;
  };
  if (!res.ok || !payload.mode) {
    return {
      ok: false,
      mode: 'external_link',
      postUrl: bloggerPostUrl,
      provider: 'Blogger',
      reason: payload.error || 'Unable to inspect the Blogger post inline.',
    };
  }
  return {
    ok: true,
    mode: payload.mode,
    postUrl: payload.postUrl || bloggerPostUrl,
    playerUrl: payload.playerUrl,
    provider: payload.provider || 'Blogger',
    reason: payload.reason,
  };
}

export interface OdyseeMetadataDTO {
  ok: boolean;
  durationSeconds?: number;
  title?: string;
  thumbnailUrl?: string;
}

const odyseeMetadataClientCache = new Map<string, OdyseeMetadataDTO>();

export async function resolveOdyseeMetadataPublic(
  odyseeUrl: string,
): Promise<OdyseeMetadataDTO> {
  const key = odyseeUrl.trim();
  if (!key) return { ok: false };
  const cached = odyseeMetadataClientCache.get(key);
  if (cached) return cached;

  try {
    const res = await fetch(`/api/odysee/metadata?url=${encodeURIComponent(key)}`, {
      method: 'GET',
    });
    const payload = (await res.json().catch(() => ({}))) as Partial<OdyseeMetadataDTO>;
    if (!res.ok || !payload.ok) {
      return { ok: false };
    }
    const result: OdyseeMetadataDTO = {
      ok: true,
      durationSeconds:
        typeof payload.durationSeconds === 'number' && payload.durationSeconds > 0
          ? payload.durationSeconds
          : undefined,
      title: typeof payload.title === 'string' ? payload.title : undefined,
      thumbnailUrl: typeof payload.thumbnailUrl === 'string' ? payload.thumbnailUrl : undefined,
    };
    odyseeMetadataClientCache.set(key, result);
    return result;
  } catch {
    return { ok: false };
  }
}

// --- Verified Admin Write Operations (Firestore Permanent Persistence) ---

export async function saveDramaAdmin(
  input: Omit<Drama, 'id' | 'createdAt' | 'updatedAt' | 'createdBy'> & { id?: string },
  _adminUsername?: string,
): Promise<string> {
  const adminUser = await requireAuthenticatedFirebaseAdmin();

  const cleanTitle = input.title.trim().slice(0, SCHEMA_LIMITS.TITLE_MAX);
  const cleanTitleBn = (input.titleBn || '').trim().slice(0, SCHEMA_LIMITS.TITLE_MAX);
  const cleanDescription = input.description.trim().slice(0, SCHEMA_LIMITS.DESCRIPTION_MAX);
  const cleanDescriptionBn = (input.descriptionBn || '').trim().slice(0, SCHEMA_LIMITS.DESCRIPTION_MAX);
  const cleanCategory = input.category.trim().slice(0, SCHEMA_LIMITS.CATEGORY_MAX);
  const cleanPosterUrl = input.posterUrl.trim().slice(0, SCHEMA_LIMITS.URL_MAX);
  const cleanCoverUrl = input.coverUrl.trim().slice(0, SCHEMA_LIMITS.URL_MAX);
  const cleanSlug = slugify(input.slug || cleanTitle);
  const cleanReleaseYear = Math.min(
    2100,
    Math.max(1980, Math.floor(Number(input.releaseYear) || 2026)),
  );
  const cleanReleaseInfo = (input.releaseInfo || '').trim().slice(0, 120);
  const cleanStatus: 'Ongoing' | 'Completed' =
    input.status === 'Completed' ? 'Completed' : 'Ongoing';
  const cleanTotalEpisodes = Math.min(
    1000,
    Math.max(0, Math.floor(Number(input.totalEpisodes) || 0)),
  );
  const cleanViewCount = normalizeViewCount(input.viewCount);
  const cleanDubbing =
    input.dubbingLanguage === 'en' || input.dubbingLanguage === 'bn' || input.dubbingLanguage === 'hi'
      ? input.dubbingLanguage
      : undefined;
  const cleanIsTrending = Boolean(input.isTrending);
  const cleanIsFeatured = Boolean(input.isFeatured);
  const cleanIsPublished = Boolean(input.isPublished);

  if (!cleanTitle || !cleanDescription || !cleanCategory) {
    throw new Error('Drama title, description, and category are required.');
  }
  if (!isSafeHttpOrAssetUrl(cleanPosterUrl) || !isSafeHttpOrAssetUrl(cleanCoverUrl)) {
    throw new Error('Poster and Cover URLs must be valid image URLs.');
  }

  const dramaId = input.id && isValidId(input.id) ? input.id : generateStableDocId('drama');
  const dramaRef = doc(db, 'dramas', dramaId);

  try {
    const existingSnap = await withFirestoreRetry(() => getDoc(dramaRef));
    if (existingSnap.exists()) {
      const prev = existingSnap.data() as Partial<Drama>;
      const updatePayload: Record<string, unknown> = {
        title: cleanTitle,
        titleBn: cleanTitleBn,
        slug: cleanSlug,
        description: cleanDescription,
        descriptionBn: cleanDescriptionBn,
        category: cleanCategory,
        posterUrl: cleanPosterUrl,
        coverUrl: cleanCoverUrl,
        releaseYear: cleanReleaseYear,
        releaseInfo: cleanReleaseInfo,
        status: cleanStatus,
        totalEpisodes: cleanTotalEpisodes,
        viewCount: cleanViewCount,
        isTrending: cleanIsTrending,
        isFeatured: cleanIsFeatured,
        isPublished: cleanIsPublished,
        updatedAt: serverTimestamp(),
      };
      if (cleanDubbing) {
        updatePayload.dubbingLanguage = cleanDubbing;
      }
      await withFirestoreRetry(() => updateDoc(dramaRef, updatePayload));

      // Keep linked episode dramaTitle / dramaPosterUrl synchronized if modified
      if (prev.title !== cleanTitle || prev.posterUrl !== cleanPosterUrl) {
        const epSnap = await withFirestoreRetry(() =>
          getDocs(query(collection(db, 'episodes'), where('dramaId', '==', dramaId), limit(500))),
        );
        if (!epSnap.empty) {
          for (let i = 0; i < epSnap.docs.length; i += 400) {
            const batch = writeBatch(db);
            for (const epDoc of epSnap.docs.slice(i, i + 400)) {
              batch.update(epDoc.ref, {
                dramaTitle: cleanTitle,
                dramaPosterUrl: cleanPosterUrl,
                updatedAt: serverTimestamp(),
              });
            }
            await withFirestoreRetry(() => batch.commit());
          }
        }
      }
    } else {
      const createPayload: Record<string, unknown> = {
        title: cleanTitle,
        titleBn: cleanTitleBn,
        slug: cleanSlug,
        description: cleanDescription,
        descriptionBn: cleanDescriptionBn,
        category: cleanCategory,
        posterUrl: cleanPosterUrl,
        coverUrl: cleanCoverUrl,
        releaseYear: cleanReleaseYear,
        releaseInfo: cleanReleaseInfo,
        status: cleanStatus,
        totalEpisodes: cleanTotalEpisodes,
        viewCount: cleanViewCount,
        isTrending: cleanIsTrending,
        isFeatured: cleanIsFeatured,
        isPublished: cleanIsPublished,
        createdBy: adminUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (cleanDubbing) {
        createPayload.dubbingLanguage = cleanDubbing;
      }
      await withFirestoreRetry(() => setDoc(dramaRef, createPayload));
    }

    // Readback verification from Firestore server
    const verifiedSnap = await withFirestoreRetry(() => getDocFromServer(dramaRef));
    if (!verifiedSnap.exists()) {
      throw new Error('Save verification failed: drama was not found in Firestore after write.');
    }
    const verifiedData = verifiedSnap.data() as Partial<Drama>;
    if (verifiedData.title !== cleanTitle || verifiedData.isPublished !== cleanIsPublished) {
      throw new Error('Save verification mismatch in Firestore. Please retry.');
    }

    return dramaId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `dramas/${dramaId}`);
  }
}

export async function setDramaPublishedAdmin(
  dramaId: string,
  isPublished: boolean,
): Promise<void> {
  if (!isValidId(dramaId)) {
    throw new Error('Invalid drama ID.');
  }
  await requireAuthenticatedFirebaseAdmin();
  const dramaRef = doc(db, 'dramas', dramaId);

  try {
    await withFirestoreRetry(() =>
      updateDoc(dramaRef, {
        isPublished: Boolean(isPublished),
        updatedAt: serverTimestamp(),
      }),
    );
    const verifiedSnap = await withFirestoreRetry(() => getDocFromServer(dramaRef));
    if (!verifiedSnap.exists() || verifiedSnap.data()?.isPublished !== Boolean(isPublished)) {
      throw new Error('Publish status could not be confirmed in Firestore.');
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `dramas/${dramaId}`);
  }
}

export async function deleteDramaAdmin(dramaId: string): Promise<void> {
  if (!isValidId(dramaId)) {
    throw new Error('Invalid drama ID.');
  }
  await requireAuthenticatedFirebaseAdmin();
  const dramaRef = doc(db, 'dramas', dramaId);

  try {
    const epSnap = await withFirestoreRetry(() =>
      getDocs(query(collection(db, 'episodes'), where('dramaId', '==', dramaId), limit(500))),
    );
    const epDocs = epSnap.docs;

    for (let i = 0; i < epDocs.length; i += 400) {
      const batch = writeBatch(db);
      for (const epDoc of epDocs.slice(i, i + 400)) {
        batch.delete(epDoc.ref);
      }
      if (i + 400 >= epDocs.length) {
        batch.delete(dramaRef);
      }
      await withFirestoreRetry(() => batch.commit());
    }

    if (epDocs.length === 0) {
      await withFirestoreRetry(() => deleteDoc(dramaRef));
    }

    const verifiedSnap = await withFirestoreRetry(() => getDocFromServer(dramaRef));
    if (verifiedSnap.exists()) {
      throw new Error('Delete verification failed: drama still exists in Firestore.');
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `dramas/${dramaId}`);
  }
}

export async function saveEpisodeAdmin(
  input: Omit<Episode, 'id' | 'createdAt' | 'updatedAt'> & {
    id?: string;
    embedCode?: string;
    preserveLegacyEmbed?: boolean;
    customAllowedDomains?: string[];
  },
): Promise<string> {
  await requireAuthenticatedFirebaseAdmin();

  if (!isValidId(input.dramaId)) {
    throw new Error('Please select a valid parent drama.');
  }

  const dramaRef = doc(db, 'dramas', input.dramaId);
  let parentDramaData: Partial<Drama> | null = null;
  try {
    const parentSnap = await withFirestoreRetry(() => getDoc(dramaRef));
    if (!parentSnap.exists()) {
      throw new Error('Parent drama does not exist in Firestore. Save the drama first.');
    }
    parentDramaData = parentSnap.data() as Partial<Drama>;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `dramas/${input.dramaId}`);
  }

  const cleanDramaTitle = (parentDramaData?.title || input.dramaTitle || '')
    .trim()
    .slice(0, SCHEMA_LIMITS.TITLE_MAX);
  const cleanDramaPosterUrl = (parentDramaData?.posterUrl || input.dramaPosterUrl || '')
    .trim()
    .slice(0, SCHEMA_LIMITS.URL_MAX);
  const cleanTitle = input.title.trim().slice(0, SCHEMA_LIMITS.EPISODE_TITLE_MAX);
  const cleanTitleBn = (input.titleBn || '').trim().slice(0, SCHEMA_LIMITS.EPISODE_TITLE_MAX);
  const cleanDesc = (input.description || '').trim().slice(0, SCHEMA_LIMITS.EPISODE_DESC_MAX);
  const cleanThumbnail = (input.thumbnailUrl || '').trim().slice(0, SCHEMA_LIMITS.URL_MAX);
  const cleanEpisodeNumber = Math.min(
    1000,
    Math.max(1, Math.floor(Number(input.episodeNumber) || 1)),
  );
  const cleanDuration = Math.min(
    86400,
    Math.max(0, Math.floor(Number(input.durationSeconds) || 0)),
  );
  const cleanIsFree = Boolean(input.isFree);
  const cleanIsPublished = Boolean(input.isPublished);
  const cleanAdDirectLink = cleanIsFree
    ? ''
    : (input.adDirectLink || '').trim().slice(0, SCHEMA_LIMITS.URL_MAX);
  const cleanAdCampaignId = cleanIsFree
    ? ''
    : (input.adCampaignId || '').trim().slice(0, SCHEMA_LIMITS.ID_MAX);

  if (!cleanDramaTitle || !cleanTitle) {
    throw new Error('Parent drama title and episode title are required.');
  }
  if (cleanThumbnail && !isSafeHttpOrAssetUrl(cleanThumbnail)) {
    throw new Error('Episode thumbnail URL must be a valid https:// or asset URL.');
  }
  if (cleanAdDirectLink && !isSafeExternalHttpUrl(cleanAdDirectLink)) {
    throw new Error('Adsterra Direct Link must be a valid public https:// or http:// URL.');
  }

  const rawEmbedInput = (input.embedCode || input.embedUrl || input.youtubeUrl || '').trim();
  const rawBloggerUrl = (input.bloggerPostUrl || '').trim();
  let savedBloggerUrl = '';
  let savedEmbedUrl = '';
  let savedEmbedProvider = '';
  let savedYoutubeUrl = '';

  if (rawEmbedInput) {
    const parsedOdysee = parseAndValidateOdyseeEmbed(rawEmbedInput);
    if (parsedOdysee.ok) {
      savedEmbedUrl = parsedOdysee.embedUrl;
      savedEmbedProvider = parsedOdysee.embedProvider;
      savedYoutubeUrl = '';
      savedBloggerUrl = '';
    } else if (input.preserveLegacyEmbed) {
      const parsedYt = parseAndValidateYouTubeEmbed(rawEmbedInput);
      if (parsedYt.ok) {
        savedEmbedUrl = parsedYt.embedUrl;
        savedEmbedProvider = parsedYt.embedProvider;
        savedYoutubeUrl = parsedYt.youtubeUrl;
        savedBloggerUrl = '';
      } else if (input.embedUrl || input.youtubeUrl) {
        savedEmbedUrl = (input.embedUrl || '').trim().slice(0, SCHEMA_LIMITS.URL_MAX);
        savedEmbedProvider = (input.embedProvider || '').trim().slice(0, 120);
        savedYoutubeUrl = (input.youtubeUrl || '').trim().slice(0, SCHEMA_LIMITS.YOUTUBE_URL_MAX);
      } else {
        throw new Error(parsedOdysee.error);
      }
    } else {
      throw new Error(parsedOdysee.error);
    }
  } else if (rawBloggerUrl) {
    const validated = validateBloggerPostUrl(rawBloggerUrl, input.customAllowedDomains || []);
    if (validated.ok === false) {
      throw new Error(validated.error);
    }
    savedBloggerUrl = validated.url;
    savedEmbedProvider = validated.host;
  } else {
    throw new Error(
      'Odysee embed code (<iframe>) or Odysee video URL is required.',
    );
  }

  const episodeId = input.id && isValidId(input.id) ? input.id : generateStableDocId('ep');
  const episodeRef = doc(db, 'episodes', episodeId);

  try {
    const existingSnap = await withFirestoreRetry(() => getDoc(episodeRef));
    const fieldsPayload = {
      dramaId: input.dramaId,
      dramaTitle: cleanDramaTitle,
      dramaPosterUrl: cleanDramaPosterUrl,
      thumbnailUrl: cleanThumbnail,
      episodeNumber: cleanEpisodeNumber,
      title: cleanTitle,
      titleBn: cleanTitleBn,
      description: cleanDesc,
      bloggerPostUrl: savedBloggerUrl,
      embedUrl: savedEmbedUrl,
      embedProvider: savedEmbedProvider,
      youtubeUrl: savedYoutubeUrl,
      durationSeconds: cleanDuration,
      isFree: cleanIsFree,
      isPublished: cleanIsPublished,
      adDirectLink: cleanAdDirectLink,
      adCampaignId: cleanAdCampaignId,
    };

    if (existingSnap.exists()) {
      await withFirestoreRetry(() =>
        updateDoc(episodeRef, {
          ...fieldsPayload,
          updatedAt: serverTimestamp(),
        }),
      );
    } else {
      await withFirestoreRetry(() =>
        setDoc(episodeRef, {
          ...fieldsPayload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );
    }

    const verifiedSnap = await withFirestoreRetry(() => getDocFromServer(episodeRef));
    if (!verifiedSnap.exists()) {
      throw new Error('Save verification failed: episode was not found in Firestore.');
    }
    const verified = verifiedSnap.data() as Partial<Episode>;
    if (
      verified.dramaId !== input.dramaId ||
      verified.title !== cleanTitle ||
      verified.isPublished !== cleanIsPublished
    ) {
      throw new Error('Episode save verification mismatch in Firestore. Please retry.');
    }

    return episodeId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `episodes/${episodeId}`);
  }
}

export async function setEpisodePublishedAdmin(
  episodeId: string,
  isPublished: boolean,
): Promise<void> {
  if (!isValidId(episodeId)) {
    throw new Error('Invalid episode ID.');
  }
  await requireAuthenticatedFirebaseAdmin();
  const episodeRef = doc(db, 'episodes', episodeId);

  try {
    await withFirestoreRetry(() =>
      updateDoc(episodeRef, {
        isPublished: Boolean(isPublished),
        updatedAt: serverTimestamp(),
      }),
    );
    const verifiedSnap = await withFirestoreRetry(() => getDocFromServer(episodeRef));
    if (!verifiedSnap.exists() || verifiedSnap.data()?.isPublished !== Boolean(isPublished)) {
      throw new Error('Episode publish status could not be confirmed in Firestore.');
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `episodes/${episodeId}`);
  }
}

export async function deleteEpisodeAdmin(episodeId: string): Promise<void> {
  if (!isValidId(episodeId)) {
    throw new Error('Invalid episode ID.');
  }
  await requireAuthenticatedFirebaseAdmin();
  const episodeRef = doc(db, 'episodes', episodeId);

  try {
    await withFirestoreRetry(() => deleteDoc(episodeRef));
    const verifiedSnap = await withFirestoreRetry(() => getDocFromServer(episodeRef));
    if (verifiedSnap.exists()) {
      throw new Error('Delete verification failed: episode still exists in Firestore.');
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `episodes/${episodeId}`);
  }
}

export async function reorderEpisodesAdmin(
  orderedEpisodes: Episode[],
  dramaId?: string,
): Promise<void> {
  await requireAuthenticatedFirebaseAdmin();
  const targetList = dramaId
    ? orderedEpisodes.filter((ep) => ep.dramaId === dramaId && isValidId(ep.id))
    : orderedEpisodes.filter((ep) => isValidId(ep.id));

  if (targetList.length === 0) return;

  try {
    for (let i = 0; i < targetList.length; i += 400) {
      const batch = writeBatch(db);
      const chunk = targetList.slice(i, i + 400);
      chunk.forEach((ep, offset) => {
        batch.update(doc(db, 'episodes', ep.id), {
          episodeNumber: i + offset + 1,
          updatedAt: serverTimestamp(),
        });
      });
      await withFirestoreRetry(() => batch.commit());
    }

    // Verify first & last episode order persisted on server
    const checkIndices = Array.from(new Set([0, targetList.length - 1]));
    for (const idx of checkIndices) {
      const verified = await withFirestoreRetry(() =>
        getDocFromServer(doc(db, 'episodes', targetList[idx].id)),
      );
      if (!verified.exists() || verified.data()?.episodeNumber !== idx + 1) {
        throw new Error('Episode reorder verification failed in Firestore.');
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'episodes');
  }
}

export async function saveCampaignAdmin(
  input: Omit<AdCampaign, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
): Promise<string> {
  await requireAuthenticatedFirebaseAdmin();

  const cleanName = input.name.trim().slice(0, SCHEMA_LIMITS.CAMPAIGN_NAME_MAX);
  const cleanProvider = input.provider.trim().slice(0, SCHEMA_LIMITS.PROVIDER_MAX);
  const cleanIdentifier = input.campaignIdentifier.trim().slice(0, SCHEMA_LIMITS.CAMPAIGN_ID_MAX);
  const cleanDest = input.destinationUrl.trim().slice(0, SCHEMA_LIMITS.URL_MAX);
  const cleanDuration = Math.min(
    600,
    Math.max(5, Math.floor(Number(input.rewardDurationSeconds) || 25)),
  );
  const cleanActive = Boolean(input.isActive);

  if (!cleanName || !cleanProvider || !cleanIdentifier || !isSafeExternalHttpUrl(cleanDest)) {
    throw new Error('Valid campaign details and destination URL are required.');
  }

  const campaignId = input.id && isValidId(input.id) ? input.id : generateStableDocId('camp');
  const campaignRef = doc(db, 'adCampaigns', campaignId);

  try {
    const existingSnap = await withFirestoreRetry(() => getDoc(campaignRef));
    const fields = {
      name: cleanName,
      provider: cleanProvider,
      campaignIdentifier: cleanIdentifier,
      destinationUrl: cleanDest,
      rewardDurationSeconds: cleanDuration,
      isActive: cleanActive,
    };

    if (existingSnap.exists()) {
      await withFirestoreRetry(() =>
        updateDoc(campaignRef, {
          ...fields,
          updatedAt: serverTimestamp(),
        }),
      );
    } else {
      await withFirestoreRetry(() =>
        setDoc(campaignRef, {
          ...fields,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );
    }

    const verified = await withFirestoreRetry(() => getDocFromServer(campaignRef));
    if (!verified.exists() || verified.data()?.name !== cleanName) {
      throw new Error('Campaign verification failed in Firestore.');
    }
    return campaignId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `adCampaigns/${campaignId}`);
  }
}

export async function setCampaignActiveAdmin(
  campaignId: string,
  isActive: boolean,
): Promise<void> {
  if (!isValidId(campaignId)) {
    throw new Error('Invalid campaign ID.');
  }
  await requireAuthenticatedFirebaseAdmin();
  const campaignRef = doc(db, 'adCampaigns', campaignId);

  try {
    await withFirestoreRetry(() =>
      updateDoc(campaignRef, {
        isActive: Boolean(isActive),
        updatedAt: serverTimestamp(),
      }),
    );
    const verified = await withFirestoreRetry(() => getDocFromServer(campaignRef));
    if (!verified.exists() || verified.data()?.isActive !== Boolean(isActive)) {
      throw new Error('Campaign status could not be confirmed in Firestore.');
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `adCampaigns/${campaignId}`);
  }
}

export async function deleteCampaignAdmin(campaignId: string): Promise<void> {
  if (!isValidId(campaignId)) {
    throw new Error('Invalid campaign ID.');
  }
  await requireAuthenticatedFirebaseAdmin();
  const campaignRef = doc(db, 'adCampaigns', campaignId);

  try {
    await withFirestoreRetry(() => deleteDoc(campaignRef));
    const verified = await withFirestoreRetry(() => getDocFromServer(campaignRef));
    if (verified.exists()) {
      throw new Error('Delete verification failed: campaign still exists in Firestore.');
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `adCampaigns/${campaignId}`);
  }
}

export async function saveWebsiteSettingsAdmin(settings: WebsiteSettings): Promise<void> {
  await requireAuthenticatedFirebaseAdmin();

  const cleanCategories = settings.categories
    .map((c) => c.trim().slice(0, SCHEMA_LIMITS.CATEGORY_MAX))
    .filter(Boolean)
    .slice(0, SCHEMA_LIMITS.CATEGORIES_MAX_COUNT);

  if (cleanCategories.length === 0) {
    cleanCategories.push('Drama');
  }

  const cleanLogo = (settings.logoUrl || '').trim().slice(0, SCHEMA_LIMITS.URL_MAX);
  if (cleanLogo && !isSafeHttpOrAssetUrl(cleanLogo)) {
    throw new Error('Logo URL must be a valid https:// or asset URL.');
  }

  const cleanSiteName =
    settings.siteName.trim().slice(0, SCHEMA_LIMITS.SITE_NAME_MAX) || 'NatokFlix';

  const settingsRef = doc(db, 'websiteSettings', 'global');
  const payload = {
    siteName: cleanSiteName,
    siteNameBn: (settings.siteNameBn || '').trim().slice(0, SCHEMA_LIMITS.SITE_NAME_MAX),
    logoUrl: cleanLogo,
    featuredDramaId: (settings.featuredDramaId || '').trim().slice(0, SCHEMA_LIMITS.ID_MAX),
    categories: cleanCategories,
    seoTitle: (settings.seoTitle || '').trim().slice(0, SCHEMA_LIMITS.SEO_TITLE_MAX),
    seoDescription: (settings.seoDescription || '')
      .trim()
      .slice(0, SCHEMA_LIMITS.SEO_DESC_MAX),
    defaultLanguage: normalizeLanguageValue(settings.defaultLanguage),
    unlockPolicy:
      settings.unlockPolicy === 'session_only' ? 'session_only' : 'account_persistent',
    monetagEnabled:
      typeof settings.monetagEnabled === 'boolean' ? settings.monetagEnabled : true,
    updatedAt: serverTimestamp(),
  };

  try {
    const existingSnap = await withFirestoreRetry(() => getDoc(settingsRef));
    if (existingSnap.exists()) {
      await withFirestoreRetry(() => updateDoc(settingsRef, payload));
    } else {
      await withFirestoreRetry(() => setDoc(settingsRef, payload));
    }

    const verified = await withFirestoreRetry(() => getDocFromServer(settingsRef));
    if (!verified.exists() || verified.data()?.siteName !== cleanSiteName) {
      throw new Error('Website settings verification failed in Firestore.');
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'websiteSettings/global');
  }
}

export async function setMonetagEnabledAdmin(enabled: boolean): Promise<boolean> {
  await requireAuthenticatedFirebaseAdmin();

  const cleanEnabled = Boolean(enabled);
  const settingsRef = doc(db, 'websiteSettings', 'global');

  try {
    const existingSnap = await withFirestoreRetry(() => getDoc(settingsRef));
    if (existingSnap.exists()) {
      await withFirestoreRetry(() =>
        updateDoc(settingsRef, {
          monetagEnabled: cleanEnabled,
          updatedAt: serverTimestamp(),
        }),
      );
    } else {
      await withFirestoreRetry(() =>
        setDoc(settingsRef, {
          siteName: DEFAULT_WEBSITE_SETTINGS.siteName,
          siteNameBn: DEFAULT_WEBSITE_SETTINGS.siteNameBn || '',
          logoUrl: DEFAULT_WEBSITE_SETTINGS.logoUrl || '',
          featuredDramaId: DEFAULT_WEBSITE_SETTINGS.featuredDramaId || '',
          categories: DEFAULT_WEBSITE_SETTINGS.categories,
          seoTitle: DEFAULT_WEBSITE_SETTINGS.seoTitle || '',
          seoDescription: DEFAULT_WEBSITE_SETTINGS.seoDescription || '',
          defaultLanguage: DEFAULT_WEBSITE_SETTINGS.defaultLanguage,
          unlockPolicy: DEFAULT_WEBSITE_SETTINGS.unlockPolicy,
          monetagEnabled: cleanEnabled,
          updatedAt: serverTimestamp(),
        }),
      );
    }

    const verified = await withFirestoreRetry(() => getDocFromServer(settingsRef));
    if (!verified.exists() || verified.data()?.monetagEnabled !== cleanEnabled) {
      throw new Error('Monetag setting verification failed in Firestore.');
    }

    return cleanEnabled;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'websiteSettings/global');
  }
}

export async function uploadImageToStorage(
  file: File,
  folder: 'posters' | 'covers' | 'logos',
): Promise<string> {
  await requireAuthenticatedFirebaseAdmin();

  const lower = file.type.toLowerCase();
  if (!['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(lower)) {
    throw new Error('Only PNG, JPEG, and WebP images are allowed.');
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error('Image size must be 5 MB or less.');
  }

  const ext = lower === 'image/png' ? 'png' : lower === 'image/webp' ? 'webp' : 'jpg';
  const fileName = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}.${ext}`;
  const storageRef = ref(storage, `${folder}/${fileName}`);

  try {
    await uploadBytes(storageRef, file, { contentType: lower });
    return await getDownloadURL(storageRef);
  } catch {
    throw new Error(
      'Firebase Storage upload is not enabled for this bucket. Paste a permanent HTTPS image URL instead (external image hosts never expire on Vercel).',
    );
  }
}

// --- Non-Destructive Integrity Check & Safe JSON Export ---

export function analyzeCatalogIntegrity(
  dramas: Drama[],
  episodes: Episode[],
): CatalogIntegrityReport {
  const dramaIds = new Set(dramas.map((d) => d.id));
  const orphanEpisodes = episodes.filter((ep) => !dramaIds.has(ep.dramaId));

  const counts = new Map<
    string,
    { dramaId: string; dramaTitle: string; episodeNumber: number; count: number }
  >();
  for (const ep of episodes) {
    const key = `${ep.dramaId}::${ep.episodeNumber}`;
    const existing = counts.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      counts.set(key, {
        dramaId: ep.dramaId,
        dramaTitle: ep.dramaTitle,
        episodeNumber: ep.episodeNumber,
        count: 1,
      });
    }
  }

  const duplicateEpisodeNumbers = Array.from(counts.values()).filter((item) => item.count > 1);
  return { orphanEpisodes, duplicateEpisodeNumbers };
}

export function buildCatalogBackupPayload(
  dramas: Drama[],
  episodes: Episode[],
  campaigns: AdCampaign[],
  settings: WebsiteSettings,
) {
  return {
    exportedAt: new Date().toISOString(),
    source: 'firestore',
    dramas: dramas.map((d) => ({
      ...d,
      createdAtMs: toMillis(d.createdAt),
      updatedAtMs: toMillis(d.updatedAt),
    })),
    episodes: episodes.map((e) => ({
      ...e,
      createdAtMs: toMillis(e.createdAt),
      updatedAtMs: toMillis(e.updatedAt),
    })),
    campaigns: campaigns.map((c) => ({
      ...c,
      createdAtMs: toMillis(c.createdAt),
      updatedAtMs: toMillis(c.updatedAt),
    })),
    settings,
  };
}

// --- Non-Destructive Backup Import & Previous-Database Migration ---

const LEGACY_FIRESTORE_REST_BASE =
  'https://firestore.googleapis.com/v1/projects/gen-lang-client-0305117909/databases/ai-studio-404d495d-1c24-41ed-9bbd-272a5cae9c15/documents';

export interface CatalogBackupPayload {
  exportedAt?: string;
  source?: string;
  dramas?: Partial<Drama>[];
  episodes?: Partial<Episode>[];
  campaigns?: Partial<AdCampaign>[];
  settings?: Partial<WebsiteSettings> | null;
}

export interface CatalogImportSummary {
  dramasImported: number;
  episodesImported: number;
  campaignsImported: number;
  settingsImported: boolean;
}

interface FirestoreRestValue {
  stringValue?: string;
  booleanValue?: boolean;
  integerValue?: string;
  doubleValue?: number;
  timestampValue?: string;
  nullValue?: null;
  arrayValue?: { values?: FirestoreRestValue[] };
  mapValue?: { fields?: Record<string, FirestoreRestValue> };
}

function decodeRestValue(val: FirestoreRestValue | undefined): unknown {
  if (!val) return undefined;
  if ('stringValue' in val) return val.stringValue;
  if ('booleanValue' in val) return val.booleanValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return val.doubleValue;
  if ('nullValue' in val) return null;
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) {
    return (val.arrayValue?.values || []).map((item) => decodeRestValue(item));
  }
  if ('mapValue' in val) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val.mapValue?.fields || {})) {
      out[k] = decodeRestValue(v);
    }
    return out;
  }
  return undefined;
}

function decodeRestDocument(docObj: {
  name: string;
  fields?: Record<string, FirestoreRestValue>;
}): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: docObj.name.split('/').pop() || '',
  };
  for (const [k, v] of Object.entries(docObj.fields || {})) {
    out[k] = decodeRestValue(v);
  }
  return out;
}

async function runLegacyPublicQuery(
  collectionId: string,
  booleanFilterField: string,
): Promise<Record<string, unknown>[]> {
  const res = await fetch(`${LEGACY_FIRESTORE_REST_BASE}:runQuery`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId }],
        where: {
          fieldFilter: {
            field: { fieldPath: booleanFilterField },
            op: 'EQUAL',
            value: { booleanValue: true },
          },
        },
        limit: 500,
      },
    }),
  });
  if (!res.ok) {
    throw new Error(`Could not read ${collectionId} from previous database (HTTP ${res.status}).`);
  }
  const rows = (await res.json()) as {
    document?: { name: string; fields?: Record<string, FirestoreRestValue> };
  }[];
  if (!Array.isArray(rows)) return [];
  return rows.filter((r) => Boolean(r.document)).map((r) => decodeRestDocument(r.document!));
}

export async function fetchLegacyPublishedCatalogSnapshot(): Promise<CatalogBackupPayload> {
  const [dramas, episodes, campaigns, settingsRes] = await Promise.all([
    runLegacyPublicQuery('dramas', 'isPublished'),
    runLegacyPublicQuery('episodes', 'isPublished'),
    runLegacyPublicQuery('adCampaigns', 'isActive'),
    fetch(`${LEGACY_FIRESTORE_REST_BASE}/websiteSettings/global`),
  ]);

  let settings: Partial<WebsiteSettings> | null = null;
  if (settingsRes.ok) {
    const rawSettings = (await settingsRes.json()) as {
      name: string;
      fields?: Record<string, FirestoreRestValue>;
    };
    if (rawSettings?.fields) {
      settings = decodeRestDocument(rawSettings) as Partial<WebsiteSettings>;
    }
  }

  return {
    exportedAt: new Date().toISOString(),
    source: 'legacy-firestore-gen-lang-client-0305117909',
    dramas: dramas as Partial<Drama>[],
    episodes: episodes as Partial<Episode>[],
    campaigns: campaigns as Partial<AdCampaign>[],
    settings,
  };
}

function buildDramaPayloadForImport(
  raw: Partial<Drama>,
  adminUid: string,
  includeImmutable: boolean,
): Record<string, unknown> {
  const out: Record<string, unknown> = {
    title: String(raw.title || '').trim().slice(0, SCHEMA_LIMITS.TITLE_MAX),
    slug: String(raw.slug || slugify(String(raw.title || 'drama')))
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, SCHEMA_LIMITS.SLUG_MAX) || 'drama',
    description:
      String(raw.description || '').trim().slice(0, SCHEMA_LIMITS.DESCRIPTION_MAX) || 'No description',
    category: String(raw.category || 'Romance').trim().slice(0, SCHEMA_LIMITS.CATEGORY_MAX) || 'Romance',
    posterUrl: String(raw.posterUrl || '').trim().slice(0, SCHEMA_LIMITS.URL_MAX),
    coverUrl: String(raw.coverUrl || raw.posterUrl || '').trim().slice(0, SCHEMA_LIMITS.URL_MAX),
    releaseYear:
      typeof raw.releaseYear === 'number' && Number.isFinite(raw.releaseYear)
        ? Math.min(2100, Math.max(1980, Math.round(raw.releaseYear)))
        : new Date().getFullYear(),
    totalEpisodes:
      typeof raw.totalEpisodes === 'number' && Number.isFinite(raw.totalEpisodes)
        ? Math.min(1000, Math.max(0, Math.round(raw.totalEpisodes)))
        : 0,
    isTrending: Boolean(raw.isTrending),
    isFeatured: Boolean(raw.isFeatured),
    isPublished: raw.isPublished !== false,
    updatedAt: serverTimestamp(),
  };
  if (typeof raw.titleBn === 'string') out.titleBn = raw.titleBn.slice(0, SCHEMA_LIMITS.TITLE_MAX);
  if (typeof raw.descriptionBn === 'string') {
    out.descriptionBn = raw.descriptionBn.slice(0, SCHEMA_LIMITS.DESCRIPTION_MAX);
  }
  if (typeof raw.releaseInfo === 'string') out.releaseInfo = raw.releaseInfo.slice(0, 120);
  if (raw.dubbingLanguage === 'en' || raw.dubbingLanguage === 'bn' || raw.dubbingLanguage === 'hi') {
    out.dubbingLanguage = raw.dubbingLanguage;
  }
  if (raw.status === 'Ongoing' || raw.status === 'Completed') out.status = raw.status;
  if (typeof raw.viewCount === 'number' && Number.isFinite(raw.viewCount)) {
    out.viewCount = normalizeViewCount(raw.viewCount);
  }
  if (includeImmutable) {
    out.createdBy = adminUid;
    out.createdAt = serverTimestamp();
  }
  return out;
}

function buildEpisodePayloadForImport(
  raw: Partial<Episode>,
  includeImmutable: boolean,
): Record<string, unknown> {
  const out: Record<string, unknown> = {
    dramaId: String(raw.dramaId || '').trim(),
    dramaTitle: String(raw.dramaTitle || '').trim().slice(0, SCHEMA_LIMITS.TITLE_MAX) || 'Untitled Drama',
    episodeNumber:
      typeof raw.episodeNumber === 'number' && Number.isFinite(raw.episodeNumber)
        ? Math.min(1000, Math.max(1, Math.round(raw.episodeNumber)))
        : 1,
    title: String(raw.title || '').trim().slice(0, SCHEMA_LIMITS.EPISODE_TITLE_MAX) || 'Episode',
    durationSeconds:
      typeof raw.durationSeconds === 'number' && Number.isFinite(raw.durationSeconds)
        ? Math.min(86400, Math.max(0, Math.round(raw.durationSeconds)))
        : 0,
    isFree: Boolean(raw.isFree),
    isPublished: raw.isPublished !== false,
    updatedAt: serverTimestamp(),
  };
  if (typeof raw.dramaPosterUrl === 'string') {
    out.dramaPosterUrl = raw.dramaPosterUrl.slice(0, SCHEMA_LIMITS.URL_MAX);
  }
  if (typeof raw.thumbnailUrl === 'string') {
    out.thumbnailUrl = raw.thumbnailUrl.slice(0, SCHEMA_LIMITS.URL_MAX);
  }
  if (typeof raw.titleBn === 'string') out.titleBn = raw.titleBn.slice(0, SCHEMA_LIMITS.EPISODE_TITLE_MAX);
  if (typeof raw.description === 'string') out.description = raw.description.slice(0, SCHEMA_LIMITS.EPISODE_DESC_MAX);
  if (typeof raw.bloggerPostUrl === 'string' && raw.bloggerPostUrl.trim()) {
    out.bloggerPostUrl = raw.bloggerPostUrl.trim().slice(0, SCHEMA_LIMITS.URL_MAX);
  }
  if (typeof raw.embedUrl === 'string' && raw.embedUrl.trim()) {
    out.embedUrl = raw.embedUrl.trim().slice(0, SCHEMA_LIMITS.URL_MAX);
  }
  if (typeof raw.embedProvider === 'string' && raw.embedProvider.trim()) {
    out.embedProvider = raw.embedProvider.trim().slice(0, 120);
  }
  if (typeof raw.youtubeUrl === 'string' && raw.youtubeUrl.trim()) {
    out.youtubeUrl = raw.youtubeUrl.trim().slice(0, SCHEMA_LIMITS.YOUTUBE_URL_MAX);
  }
  if (typeof raw.adDirectLink === 'string') {
    out.adDirectLink = raw.adDirectLink.trim().slice(0, SCHEMA_LIMITS.URL_MAX);
  }
  if (typeof raw.adCampaignId === 'string') {
    out.adCampaignId = raw.adCampaignId.trim().slice(0, SCHEMA_LIMITS.ID_MAX);
  }
  if (includeImmutable) {
    out.createdAt = serverTimestamp();
  }
  return out;
}

function buildCampaignPayloadForImport(
  raw: Partial<AdCampaign>,
  includeImmutable: boolean,
): Record<string, unknown> {
  const out: Record<string, unknown> = {
    name: String(raw.name || 'Ad Campaign').trim().slice(0, SCHEMA_LIMITS.CAMPAIGN_NAME_MAX) || 'Ad Campaign',
    provider: String(raw.provider || 'Direct').trim().slice(0, SCHEMA_LIMITS.PROVIDER_MAX) || 'Direct',
    campaignIdentifier:
      String(raw.campaignIdentifier || 'default').trim().slice(0, SCHEMA_LIMITS.CAMPAIGN_ID_MAX) || 'default',
    destinationUrl: String(raw.destinationUrl || '').trim().slice(0, SCHEMA_LIMITS.URL_MAX),
    rewardDurationSeconds:
      typeof raw.rewardDurationSeconds === 'number' && Number.isFinite(raw.rewardDurationSeconds)
        ? Math.min(600, Math.max(5, Math.round(raw.rewardDurationSeconds)))
        : 25,
    isActive: Boolean(raw.isActive),
    updatedAt: serverTimestamp(),
  };
  if (includeImmutable) {
    out.createdAt = serverTimestamp();
  }
  return out;
}

export async function importCatalogPayloadAdmin(
  payload: CatalogBackupPayload,
): Promise<CatalogImportSummary> {
  const adminUser = await requireAuthenticatedFirebaseAdmin();
  const summary: CatalogImportSummary = {
    dramasImported: 0,
    episodesImported: 0,
    campaignsImported: 0,
    settingsImported: false,
  };

  // 1. Import parent dramas first so episode rules' exists() check succeeds.
  const dramas = Array.isArray(payload.dramas) ? payload.dramas : [];
  for (const raw of dramas) {
    const id = typeof raw.id === 'string' && isValidId(raw.id) ? raw.id : '';
    if (!id || !raw.title || !raw.posterUrl) continue;
    const ref = doc(db, 'dramas', id);
    try {
      const existing = await getDoc(ref);
      const data = buildDramaPayloadForImport(raw, adminUser.uid, !existing.exists());
      if (existing.exists()) {
        await updateDoc(ref, data);
      } else {
        await setDoc(ref, data);
      }
      summary.dramasImported += 1;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `dramas/${id}`);
    }
  }

  // 2. Import episodes referencing those dramas.
  const episodes = Array.isArray(payload.episodes) ? payload.episodes : [];
  for (const raw of episodes) {
    const id = typeof raw.id === 'string' && isValidId(raw.id) ? raw.id : '';
    if (!id || !raw.dramaId || !isValidId(raw.dramaId)) continue;
    if (!raw.bloggerPostUrl && !raw.embedUrl && !raw.youtubeUrl) continue;
    const ref = doc(db, 'episodes', id);
    try {
      const existing = await getDoc(ref);
      const data = buildEpisodePayloadForImport(raw, !existing.exists());
      if (existing.exists()) {
        await updateDoc(ref, data);
      } else {
        await setDoc(ref, data);
      }
      summary.episodesImported += 1;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `episodes/${id}`);
    }
  }

  // 3. Import ad campaigns.
  const campaigns = Array.isArray(payload.campaigns) ? payload.campaigns : [];
  for (const raw of campaigns) {
    const id = typeof raw.id === 'string' && isValidId(raw.id) ? raw.id : '';
    if (!id || !raw.destinationUrl) continue;
    const ref = doc(db, 'adCampaigns', id);
    try {
      const existing = await getDoc(ref);
      const data = buildCampaignPayloadForImport(raw, !existing.exists());
      if (existing.exists()) {
        await updateDoc(ref, data);
      } else {
        await setDoc(ref, data);
      }
      summary.campaignsImported += 1;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `adCampaigns/${id}`);
    }
  }

  // 4. Import global website settings.
  if (payload.settings && typeof payload.settings === 'object') {
    const parsed = parseWebsiteSettingsData(payload.settings);
    const categories = parsed.categories
      .map((c) => String(c || '').trim().slice(0, SCHEMA_LIMITS.CATEGORY_MAX))
      .filter(Boolean)
      .slice(0, SCHEMA_LIMITS.CATEGORIES_MAX_COUNT);
    const settingsData: Record<string, unknown> = {
      siteName: parsed.siteName.slice(0, SCHEMA_LIMITS.SITE_NAME_MAX) || 'NatokFlix',
      siteNameBn: (parsed.siteNameBn || '').slice(0, SCHEMA_LIMITS.SITE_NAME_MAX),
      logoUrl: (parsed.logoUrl || '').slice(0, SCHEMA_LIMITS.URL_MAX),
      featuredDramaId: (parsed.featuredDramaId || '').slice(0, SCHEMA_LIMITS.ID_MAX),
      categories: categories.length > 0 ? categories : DEFAULT_WEBSITE_SETTINGS.categories,
      seoTitle: (parsed.seoTitle || '').slice(0, SCHEMA_LIMITS.SEO_TITLE_MAX),
      seoDescription: (parsed.seoDescription || '').slice(0, SCHEMA_LIMITS.SEO_DESC_MAX),
      defaultLanguage: normalizeLanguageValue(parsed.defaultLanguage),
      unlockPolicy: parsed.unlockPolicy === 'session_only' ? 'session_only' : 'account_persistent',
      monetagEnabled: typeof parsed.monetagEnabled === 'boolean' ? parsed.monetagEnabled : false,
      updatedAt: serverTimestamp(),
    };
    const settingsRef = doc(db, 'websiteSettings', 'global');
    try {
      const existing = await getDoc(settingsRef);
      if (existing.exists()) {
        await updateDoc(settingsRef, settingsData);
      } else {
        await setDoc(settingsRef, settingsData);
      }
      summary.settingsImported = true;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'websiteSettings/global');
    }
  }

  return summary;
}

