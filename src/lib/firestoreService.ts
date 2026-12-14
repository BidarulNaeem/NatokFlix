import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  where,
  type Timestamp,
} from 'firebase/firestore';
import { db } from './firebase';
import { isValidId, SCHEMA_LIMITS, slugify } from './validation';
import type {
  AdCampaign,
  Drama,
  Episode,
  WebsiteSettings,
} from '../types/drama';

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
};

interface ServerDramaDTO {
  id: string;
  title: string;
  titleBn?: string;
  slug: string;
  description: string;
  descriptionBn?: string;
  category: string;
  posterUrl: string;
  coverUrl: string;
  releaseYear: number;
  releaseInfo?: string;
  status?: 'Ongoing' | 'Completed';
  totalEpisodes: number;
  isTrending: boolean;
  isFeatured: boolean;
  isPublished: boolean;
  createdBy: string;
  createdAtMs: number;
  updatedAtMs: number;
}

interface ServerEpisodeDTO {
  id: string;
  dramaId: string;
  dramaTitle: string;
  dramaPosterUrl?: string;
  thumbnailUrl?: string;
  episodeNumber: number;
  title: string;
  titleBn?: string;
  description?: string;
  bloggerPostUrl?: string;
  embedUrl?: string;
  embedProvider?: string;
  youtubeUrl?: string;
  durationSeconds: number;
  isFree: boolean;
  isPublished: boolean;
  adCampaignId?: string;
  createdAtMs: number;
  updatedAtMs: number;
}

interface ServerAdCampaignDTO {
  id: string;
  name: string;
  provider: string;
  campaignIdentifier: string;
  destinationUrl: string;
  rewardDurationSeconds: number;
  isActive: boolean;
  createdAtMs: number;
  updatedAtMs: number;
}

interface ServerWebsiteSettingsDTO extends Omit<WebsiteSettings, 'updatedAt'> {
  updatedAtMs?: number;
}

interface PublicCatalogPayload {
  dramas: ServerDramaDTO[];
  episodes: ServerEpisodeDTO[];
  campaigns: ServerAdCampaignDTO[];
  settings: ServerWebsiteSettingsDTO | null;
  deletedDramas: string[];
  deletedEpisodes: string[];
  deletedCampaigns: string[];
  unpublishedDramaIds?: string[];
  unpublishedEpisodeIds?: string[];
  inactiveCampaignIds?: string[];
}

interface AdminCatalogPayload {
  dramas: ServerDramaDTO[];
  episodes: ServerEpisodeDTO[];
  campaigns: ServerAdCampaignDTO[];
  settings: ServerWebsiteSettingsDTO | null;
  deletedDramas: string[];
  deletedEpisodes: string[];
  deletedCampaigns: string[];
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
  return {
    ...d,
    status: d.status === 'Completed' ? 'Completed' : 'Ongoing',
  };
}

function normalizeEpisode(e: Episode): Episode {
  return {
    ...e,
    thumbnailUrl: e.thumbnailUrl || '',
    bloggerPostUrl: e.bloggerPostUrl || '',
    embedUrl: e.embedUrl || '',
    embedProvider: e.embedProvider || '',
    youtubeUrl: e.youtubeUrl || '',
  };
}

function mapServerDrama(d: ServerDramaDTO): Drama {
  return {
    id: d.id,
    title: d.title,
    titleBn: d.titleBn || '',
    slug: d.slug,
    description: d.description,
    descriptionBn: d.descriptionBn || '',
    category: d.category,
    posterUrl: d.posterUrl,
    coverUrl: d.coverUrl,
    releaseYear: d.releaseYear,
    releaseInfo: d.releaseInfo || '',
    status: d.status === 'Completed' ? 'Completed' : 'Ongoing',
    totalEpisodes: d.totalEpisodes,
    isTrending: d.isTrending,
    isFeatured: d.isFeatured,
    isPublished: d.isPublished,
    createdBy: d.createdBy,
    createdAt: d.createdAtMs ? new Date(d.createdAtMs) : null,
    updatedAt: d.updatedAtMs ? new Date(d.updatedAtMs) : null,
  };
}

function mapServerEpisode(e: ServerEpisodeDTO): Episode {
  return {
    id: e.id,
    dramaId: e.dramaId,
    dramaTitle: e.dramaTitle,
    dramaPosterUrl: e.dramaPosterUrl || '',
    thumbnailUrl: e.thumbnailUrl || '',
    episodeNumber: e.episodeNumber,
    title: e.title,
    titleBn: e.titleBn || '',
    description: e.description || '',
    bloggerPostUrl: e.bloggerPostUrl || '',
    embedUrl: e.embedUrl || '',
    embedProvider: e.embedProvider || '',
    youtubeUrl: e.youtubeUrl || '',
    durationSeconds: e.durationSeconds,
    isFree: e.isFree,
    isPublished: e.isPublished,
    adCampaignId: e.adCampaignId || '',
    createdAt: e.createdAtMs ? new Date(e.createdAtMs) : null,
    updatedAt: e.updatedAtMs ? new Date(e.updatedAtMs) : null,
  };
}

function mapServerCampaign(c: ServerAdCampaignDTO): AdCampaign {
  return {
    id: c.id,
    name: c.name,
    provider: c.provider,
    campaignIdentifier: c.campaignIdentifier,
    destinationUrl: c.destinationUrl,
    rewardDurationSeconds: c.rewardDurationSeconds,
    isActive: c.isActive,
    createdAt: c.createdAtMs ? new Date(c.createdAtMs) : null,
    updatedAt: c.updatedAtMs ? new Date(c.updatedAtMs) : null,
  };
}

async function fetchPublicCatalogOverlay(): Promise<PublicCatalogPayload> {
  try {
    const res = await fetch('/api/catalog', { credentials: 'include' });
    if (!res.ok) {
      return {
        dramas: [],
        episodes: [],
        campaigns: [],
        settings: null,
        deletedDramas: [],
        deletedEpisodes: [],
        deletedCampaigns: [],
      };
    }
    return (await res.json()) as PublicCatalogPayload;
  } catch {
    return {
      dramas: [],
      episodes: [],
      campaigns: [],
      settings: null,
      deletedDramas: [],
      deletedEpisodes: [],
      deletedCampaigns: [],
    };
  }
}

async function fetchAdminCatalogOverlay(): Promise<AdminCatalogPayload> {
  const res = await fetch('/api/admin/catalog', {
    method: 'GET',
    credentials: 'include',
  });
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || 'Administrator session required.');
  }
  return (await res.json()) as AdminCatalogPayload;
}

async function fetchPublishedFirestoreDramasSafe(maxResults = 60): Promise<Drama[]> {
  try {
    const q = query(
      collection(db, 'dramas'),
      where('isPublished', '==', true),
      limit(maxResults),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) =>
      normalizeDrama({ id: d.id, ...(d.data() as Omit<Drama, 'id'>) }),
    );
  } catch {
    return [];
  }
}

async function fetchPublishedFirestoreEpisodesSafe(
  dramaId?: string,
  maxResults = 200,
): Promise<Episode[]> {
  try {
    const q = dramaId
      ? query(
          collection(db, 'episodes'),
          where('isPublished', '==', true),
          where('dramaId', '==', dramaId),
          limit(maxResults),
        )
      : query(collection(db, 'episodes'), where('isPublished', '==', true), limit(maxResults));
    const snap = await getDocs(q);
    return snap.docs.map((d) =>
      normalizeEpisode({ id: d.id, ...(d.data() as Omit<Episode, 'id'>) }),
    );
  } catch {
    return [];
  }
}

async function fetchActiveFirestoreCampaignsSafe(): Promise<AdCampaign[]> {
  try {
    const q = query(collection(db, 'adCampaigns'), where('isActive', '==', true), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AdCampaign, 'id'>) }));
  } catch {
    return [];
  }
}

export async function fetchWebsiteSettings(): Promise<WebsiteSettings> {
  const overlay = await fetchPublicCatalogOverlay();
  if (overlay.settings) {
    const s = overlay.settings;
    return {
      siteName: s.siteName || DEFAULT_WEBSITE_SETTINGS.siteName,
      siteNameBn: s.siteNameBn || DEFAULT_WEBSITE_SETTINGS.siteNameBn,
      logoUrl: s.logoUrl || '',
      featuredDramaId: s.featuredDramaId || '',
      categories:
        Array.isArray(s.categories) && s.categories.length > 0
          ? s.categories
          : DEFAULT_WEBSITE_SETTINGS.categories,
      seoTitle: s.seoTitle || DEFAULT_WEBSITE_SETTINGS.seoTitle,
      seoDescription: s.seoDescription || DEFAULT_WEBSITE_SETTINGS.seoDescription,
      defaultLanguage: s.defaultLanguage === 'bn' ? 'bn' : 'en',
      unlockPolicy: s.unlockPolicy === 'session_only' ? 'session_only' : 'account_persistent',
      updatedAt: s.updatedAtMs ? new Date(s.updatedAtMs) : null,
    };
  }

  try {
    const snap = await getDoc(doc(db, 'websiteSettings', 'global'));
    if (!snap.exists()) {
      return DEFAULT_WEBSITE_SETTINGS;
    }
    const data = snap.data() as Partial<WebsiteSettings>;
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
      defaultLanguage: data.defaultLanguage === 'bn' ? 'bn' : 'en',
      unlockPolicy:
        data.unlockPolicy === 'session_only' ? 'session_only' : 'account_persistent',
      updatedAt: data.updatedAt ?? null,
    };
  } catch {
    return DEFAULT_WEBSITE_SETTINGS;
  }
}

export async function fetchPublishedDramas(maxResults = 60): Promise<Drama[]> {
  const [fsList, overlay] = await Promise.all([
    fetchPublishedFirestoreDramasSafe(maxResults),
    fetchPublicCatalogOverlay(),
  ]);

  const hiddenIds = new Set([
    ...overlay.deletedDramas,
    ...(overlay.unpublishedDramaIds || []),
  ]);
  const map = new Map<string, Drama>();

  for (const d of fsList) {
    if (!hiddenIds.has(d.id)) {
      map.set(d.id, d);
    }
  }
  for (const d of overlay.dramas) {
    if (d.isPublished && !hiddenIds.has(d.id)) {
      map.set(d.id, mapServerDrama(d));
    }
  }

  return Array.from(map.values())
    .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt))
    .slice(0, maxResults);
}

export async function fetchPublishedDramaById(dramaId: string): Promise<Drama | null> {
  if (!isValidId(dramaId)) return null;
  const overlay = await fetchPublicCatalogOverlay();
  const hiddenIds = new Set([
    ...overlay.deletedDramas,
    ...(overlay.unpublishedDramaIds || []),
  ]);
  if (hiddenIds.has(dramaId)) return null;

  const fromOverlay = overlay.dramas.find((d) => d.id === dramaId && d.isPublished);
  if (fromOverlay) {
    return mapServerDrama(fromOverlay);
  }

  try {
    const snap = await getDoc(doc(db, 'dramas', dramaId));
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
  const [fsList, overlay] = await Promise.all([
    fetchPublishedFirestoreEpisodesSafe(dramaId, 200),
    fetchPublicCatalogOverlay(),
  ]);

  const hiddenIds = new Set([
    ...overlay.deletedEpisodes,
    ...(overlay.unpublishedEpisodeIds || []),
  ]);
  const map = new Map<string, Episode>();

  for (const ep of fsList) {
    if (!hiddenIds.has(ep.id)) {
      map.set(ep.id, ep);
    }
  }
  for (const ep of overlay.episodes) {
    if (ep.dramaId === dramaId && ep.isPublished && !hiddenIds.has(ep.id)) {
      map.set(ep.id, mapServerEpisode(ep));
    }
  }

  return Array.from(map.values()).sort((a, b) => a.episodeNumber - b.episodeNumber);
}

export async function fetchLatestPublishedEpisodes(maxResults = 16): Promise<Episode[]> {
  const [fsList, overlay] = await Promise.all([
    fetchPublishedFirestoreEpisodesSafe(undefined, 60),
    fetchPublicCatalogOverlay(),
  ]);

  const hiddenEpIds = new Set([
    ...overlay.deletedEpisodes,
    ...(overlay.unpublishedEpisodeIds || []),
  ]);
  const hiddenDramaIds = new Set([
    ...overlay.deletedDramas,
    ...(overlay.unpublishedDramaIds || []),
  ]);

  const map = new Map<string, Episode>();
  for (const ep of fsList) {
    if (!hiddenEpIds.has(ep.id) && !hiddenDramaIds.has(ep.dramaId)) {
      map.set(ep.id, ep);
    }
  }
  for (const ep of overlay.episodes) {
    if (ep.isPublished && !hiddenEpIds.has(ep.id) && !hiddenDramaIds.has(ep.dramaId)) {
      map.set(ep.id, mapServerEpisode(ep));
    }
  }

  return Array.from(map.values())
    .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt))
    .slice(0, maxResults);
}

export async function fetchActiveAdCampaigns(): Promise<AdCampaign[]> {
  const [fsList, overlay] = await Promise.all([
    fetchActiveFirestoreCampaignsSafe(),
    fetchPublicCatalogOverlay(),
  ]);

  const hiddenIds = new Set([
    ...overlay.deletedCampaigns,
    ...(overlay.inactiveCampaignIds || []),
  ]);
  const map = new Map<string, AdCampaign>();

  for (const c of fsList) {
    if (!hiddenIds.has(c.id)) {
      map.set(c.id, c);
    }
  }
  for (const c of overlay.campaigns) {
    if (c.isActive && !hiddenIds.has(c.id)) {
      map.set(c.id, mapServerCampaign(c));
    }
  }

  return Array.from(map.values());
}

// --- Protected Admin Operations (HTTP-only Cookie Authenticated Backend APIs) ---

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

export async function fetchAllDramasAdmin(): Promise<Drama[]> {
  const [fsList, overlay] = await Promise.all([
    fetchPublishedFirestoreDramasSafe(150),
    fetchAdminCatalogOverlay(),
  ]);

  const deleted = new Set(overlay.deletedDramas);
  const map = new Map<string, Drama>();

  for (const d of fsList) {
    if (!deleted.has(d.id)) {
      map.set(d.id, d);
    }
  }
  for (const d of overlay.dramas) {
    if (!deleted.has(d.id)) {
      map.set(d.id, mapServerDrama(d));
    }
  }

  return Array.from(map.values()).sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
}

export async function fetchAllEpisodesAdmin(dramaId?: string): Promise<Episode[]> {
  const [fsList, overlay] = await Promise.all([
    fetchPublishedFirestoreEpisodesSafe(dramaId, 200),
    fetchAdminCatalogOverlay(),
  ]);

  const deleted = new Set(overlay.deletedEpisodes);
  const map = new Map<string, Episode>();

  for (const ep of fsList) {
    if (!deleted.has(ep.id)) {
      map.set(ep.id, ep);
    }
  }
  for (const ep of overlay.episodes) {
    if (!deleted.has(ep.id) && (!dramaId || ep.dramaId === dramaId)) {
      map.set(ep.id, mapServerEpisode(ep));
    }
  }

  return Array.from(map.values()).sort((a, b) => a.episodeNumber - b.episodeNumber);
}

export async function fetchAllCampaignsAdmin(): Promise<AdCampaign[]> {
  const [fsList, overlay] = await Promise.all([
    fetchActiveFirestoreCampaignsSafe(),
    fetchAdminCatalogOverlay(),
  ]);

  const deleted = new Set(overlay.deletedCampaigns);
  const map = new Map<string, AdCampaign>();

  for (const c of fsList) {
    if (!deleted.has(c.id)) {
      map.set(c.id, c);
    }
  }
  for (const c of overlay.campaigns) {
    if (!deleted.has(c.id)) {
      map.set(c.id, mapServerCampaign(c));
    }
  }

  return Array.from(map.values()).sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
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

export async function fetchAllowedEmbedDomainsAdmin(): Promise<string[]> {
  const res = await adminApiRequest<{ allowedDomains: string[] }>('/api/admin/embed-config', {
    method: 'GET',
  });
  return Array.isArray(res.allowedDomains) ? res.allowedDomains : [];
}

export async function fetchBloggerAllowedDomainsAdmin(): Promise<string[]> {
  const res = await adminApiRequest<{ allowedDomains: string[] }>('/api/admin/blogger-config', {
    method: 'GET',
  });
  return Array.isArray(res.allowedDomains) ? res.allowedDomains : [];
}

export interface BloggerPlayerResolutionDTO {
  ok: boolean;
  mode: 'video_iframe' | 'post_iframe' | 'external_link';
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

export async function saveDramaAdmin(
  input: Omit<Drama, 'id' | 'createdAt' | 'updatedAt' | 'createdBy'> & { id?: string },
  _adminUsername?: string,
): Promise<string> {
  const saved = await adminApiRequest<ServerDramaDTO>('/api/admin/dramas', {
    method: 'POST',
    body: JSON.stringify({
      id: input.id && isValidId(input.id) ? input.id : undefined,
      title: input.title.trim().slice(0, SCHEMA_LIMITS.TITLE_MAX),
      titleBn: (input.titleBn || '').trim().slice(0, SCHEMA_LIMITS.TITLE_MAX),
      slug: slugify(input.slug || input.title),
      description: input.description.trim().slice(0, SCHEMA_LIMITS.DESCRIPTION_MAX),
      descriptionBn: (input.descriptionBn || '').trim().slice(0, SCHEMA_LIMITS.DESCRIPTION_MAX),
      category: input.category.trim().slice(0, SCHEMA_LIMITS.CATEGORY_MAX),
      posterUrl: input.posterUrl.trim().slice(0, SCHEMA_LIMITS.URL_MAX),
      coverUrl: input.coverUrl.trim().slice(0, SCHEMA_LIMITS.URL_MAX),
      releaseYear: Math.min(2100, Math.max(1980, Math.floor(Number(input.releaseYear) || 2026))),
      releaseInfo: (input.releaseInfo || '').trim().slice(0, 120),
      status: input.status === 'Completed' ? 'Completed' : 'Ongoing',
      totalEpisodes: Math.min(1000, Math.max(0, Math.floor(Number(input.totalEpisodes) || 0))),
      isTrending: Boolean(input.isTrending),
      isFeatured: Boolean(input.isFeatured),
      isPublished: Boolean(input.isPublished),
    }),
  });
  return saved.id;
}

export async function deleteDramaAdmin(dramaId: string): Promise<void> {
  if (!isValidId(dramaId)) {
    throw new Error('Invalid drama ID.');
  }
  await adminApiRequest<{ ok: boolean }>(`/api/admin/dramas/${encodeURIComponent(dramaId)}`, {
    method: 'DELETE',
  });
}

export async function saveEpisodeAdmin(
  input: Omit<Episode, 'id' | 'createdAt' | 'updatedAt'> & {
    id?: string;
    preserveLegacyEmbed?: boolean;
  },
): Promise<string> {
  const saved = await adminApiRequest<ServerEpisodeDTO>('/api/admin/episodes', {
    method: 'POST',
    body: JSON.stringify({
      id: input.id && isValidId(input.id) ? input.id : undefined,
      dramaId: input.dramaId,
      dramaTitle: input.dramaTitle.trim().slice(0, SCHEMA_LIMITS.TITLE_MAX),
      dramaPosterUrl: (input.dramaPosterUrl || '').trim().slice(0, SCHEMA_LIMITS.URL_MAX),
      thumbnailUrl: (input.thumbnailUrl || '').trim().slice(0, SCHEMA_LIMITS.URL_MAX),
      episodeNumber: Math.min(1000, Math.max(1, Math.floor(Number(input.episodeNumber) || 1))),
      title: input.title.trim().slice(0, SCHEMA_LIMITS.EPISODE_TITLE_MAX),
      titleBn: (input.titleBn || '').trim().slice(0, SCHEMA_LIMITS.EPISODE_TITLE_MAX),
      description: (input.description || '').trim().slice(0, SCHEMA_LIMITS.EPISODE_DESC_MAX),
      bloggerPostUrl: (input.bloggerPostUrl || '').trim().slice(0, SCHEMA_LIMITS.URL_MAX),
      preserveLegacyEmbed: Boolean(input.preserveLegacyEmbed),
      embedUrl: input.preserveLegacyEmbed
        ? (input.embedUrl || '').trim().slice(0, SCHEMA_LIMITS.URL_MAX)
        : '',
      youtubeUrl: input.preserveLegacyEmbed
        ? (input.youtubeUrl || '').trim().slice(0, SCHEMA_LIMITS.YOUTUBE_URL_MAX)
        : '',
      durationSeconds: Math.min(86400, Math.max(0, Math.floor(Number(input.durationSeconds) || 0))),
      isFree: Boolean(input.isFree),
      isPublished: Boolean(input.isPublished),
      adCampaignId: (input.adCampaignId || '').trim().slice(0, SCHEMA_LIMITS.ID_MAX),
    }),
  });
  return saved.id;
}

export async function deleteEpisodeAdmin(episodeId: string): Promise<void> {
  if (!isValidId(episodeId)) {
    throw new Error('Invalid episode ID.');
  }
  await adminApiRequest<{ ok: boolean }>(`/api/admin/episodes/${encodeURIComponent(episodeId)}`, {
    method: 'DELETE',
  });
}

export async function reorderEpisodesAdmin(
  orderedEpisodes: Episode[],
  dramaId?: string,
): Promise<void> {
  const payload = orderedEpisodes.map((ep, idx) => ({
    id: ep.id,
    dramaId: ep.dramaId,
    dramaTitle: ep.dramaTitle,
    dramaPosterUrl: ep.dramaPosterUrl || '',
    thumbnailUrl: ep.thumbnailUrl || '',
    episodeNumber: idx + 1,
    title: ep.title,
    titleBn: ep.titleBn || '',
    description: ep.description || '',
    bloggerPostUrl: ep.bloggerPostUrl || '',
    embedUrl: ep.embedUrl || '',
    embedProvider: ep.embedProvider || '',
    youtubeUrl: ep.youtubeUrl || '',
    durationSeconds: ep.durationSeconds,
    isFree: ep.isFree,
    isPublished: ep.isPublished,
    adCampaignId: ep.adCampaignId || '',
    createdAtMs: toMillis(ep.createdAt) || Date.now(),
    updatedAtMs: Date.now(),
  }));

  await adminApiRequest<{ ok: boolean }>('/api/admin/episodes/reorder', {
    method: 'POST',
    body: JSON.stringify({ dramaId, episodes: payload }),
  });
}

export async function saveCampaignAdmin(
  input: Omit<AdCampaign, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
): Promise<string> {
  const saved = await adminApiRequest<ServerAdCampaignDTO>('/api/admin/campaigns', {
    method: 'POST',
    body: JSON.stringify({
      id: input.id && isValidId(input.id) ? input.id : undefined,
      name: input.name.trim().slice(0, SCHEMA_LIMITS.CAMPAIGN_NAME_MAX),
      provider: input.provider.trim().slice(0, SCHEMA_LIMITS.PROVIDER_MAX),
      campaignIdentifier: input.campaignIdentifier.trim().slice(0, SCHEMA_LIMITS.CAMPAIGN_ID_MAX),
      destinationUrl: input.destinationUrl.trim().slice(0, SCHEMA_LIMITS.URL_MAX),
      rewardDurationSeconds: Math.min(
        600,
        Math.max(5, Math.floor(Number(input.rewardDurationSeconds) || 30)),
      ),
      isActive: Boolean(input.isActive),
    }),
  });
  return saved.id;
}

export async function deleteCampaignAdmin(campaignId: string): Promise<void> {
  if (!isValidId(campaignId)) {
    throw new Error('Invalid campaign ID.');
  }
  await adminApiRequest<{ ok: boolean }>(
    `/api/admin/campaigns/${encodeURIComponent(campaignId)}`,
    { method: 'DELETE' },
  );
}

export async function saveWebsiteSettingsAdmin(settings: WebsiteSettings): Promise<void> {
  const cleanCategories = settings.categories
    .map((c) => c.trim().slice(0, SCHEMA_LIMITS.CATEGORY_MAX))
    .filter(Boolean)
    .slice(0, SCHEMA_LIMITS.CATEGORIES_MAX_COUNT);

  if (cleanCategories.length === 0) {
    cleanCategories.push('Drama');
  }

  await adminApiRequest<ServerWebsiteSettingsDTO>('/api/admin/settings', {
    method: 'PUT',
    body: JSON.stringify({
      siteName: settings.siteName.trim().slice(0, SCHEMA_LIMITS.SITE_NAME_MAX) || 'NatokFlix',
      siteNameBn: (settings.siteNameBn || '').trim().slice(0, SCHEMA_LIMITS.SITE_NAME_MAX),
      logoUrl: (settings.logoUrl || '').trim().slice(0, SCHEMA_LIMITS.URL_MAX),
      featuredDramaId: (settings.featuredDramaId || '').trim().slice(0, SCHEMA_LIMITS.ID_MAX),
      categories: cleanCategories,
      seoTitle: (settings.seoTitle || '').trim().slice(0, SCHEMA_LIMITS.SEO_TITLE_MAX),
      seoDescription: (settings.seoDescription || '')
        .trim()
        .slice(0, SCHEMA_LIMITS.SEO_DESC_MAX),
      defaultLanguage: settings.defaultLanguage === 'bn' ? 'bn' : 'en',
      unlockPolicy:
        settings.unlockPolicy === 'session_only' ? 'session_only' : 'account_persistent',
    }),
  });
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to read image file.'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });
}

export async function uploadImageToStorage(
  file: File,
  _folder: 'posters' | 'covers' | 'logos',
): Promise<string> {
  if (!['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(file.type.toLowerCase())) {
    throw new Error('Only PNG, JPEG, and WebP images are allowed.');
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error('Image size must be 5 MB or less.');
  }
  const dataUrl = await readFileAsDataUrl(file);
  const result = await adminApiRequest<{ url: string }>('/api/admin/upload-image', {
    method: 'POST',
    body: JSON.stringify({ dataUrl, mimeType: file.type }),
  });
  return result.url;
}

export async function seedStarterCatalogAdmin(_adminUsername?: string): Promise<void> {
  const existing = await fetchAllDramasAdmin();
  if (existing.length > 0) {
    return;
  }
  await adminApiRequest<{ seeded: boolean }>('/api/admin/seed-starter', {
    method: 'POST',
  });
}
