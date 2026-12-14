import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export type ServerDramaStatus = 'Ongoing' | 'Completed';

export interface ServerDrama {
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
  status?: ServerDramaStatus;
  totalEpisodes: number;
  isTrending: boolean;
  isFeatured: boolean;
  isPublished: boolean;
  createdBy: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface ServerEpisode {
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

export interface ServerAdCampaign {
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

export interface ServerWebsiteSettings {
  siteName: string;
  siteNameBn?: string;
  logoUrl?: string;
  featuredDramaId?: string;
  categories: string[];
  seoTitle?: string;
  seoDescription?: string;
  defaultLanguage: 'en' | 'bn';
  unlockPolicy: 'account_persistent' | 'session_only';
  updatedAtMs: number;
}

export interface CatalogStoreData {
  dramas: Record<string, ServerDrama>;
  episodes: Record<string, ServerEpisode>;
  campaigns: Record<string, ServerAdCampaign>;
  settings: ServerWebsiteSettings | null;
  deletedDramas: string[];
  deletedEpisodes: string[];
  deletedCampaigns: string[];
}

const IS_SERVERLESS = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
const DATA_DIR = IS_SERVERLESS
  ? path.join(os.tmpdir(), 'natokflix-data')
  : path.resolve(process.cwd(), 'server', 'data');
const CATALOG_FILE = path.join(DATA_DIR, 'catalog.json');
export const UPLOADS_DIR = IS_SERVERLESS
  ? path.join(os.tmpdir(), 'natokflix-uploads')
  : path.resolve(process.cwd(), 'uploads');

let memoryStore: CatalogStoreData | null = null;
const memoryUploads = new Map<string, { buffer: Buffer; contentType: string }>();

function emptyCatalog(): CatalogStoreData {
  return {
    dramas: {},
    episodes: {},
    campaigns: {},
    settings: null,
    deletedDramas: [],
    deletedEpisodes: [],
    deletedCampaigns: [],
  };
}

export function readCatalogStore(): CatalogStoreData {
  if (memoryStore) {
    return memoryStore;
  }
  try {
    if (!fs.existsSync(CATALOG_FILE)) {
      memoryStore = emptyCatalog();
      return memoryStore;
    }
    const raw = fs.readFileSync(CATALOG_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<CatalogStoreData>;
    memoryStore = {
      dramas: parsed.dramas || {},
      episodes: parsed.episodes || {},
      campaigns: parsed.campaigns || {},
      settings: parsed.settings ?? null,
      deletedDramas: Array.isArray(parsed.deletedDramas) ? parsed.deletedDramas : [],
      deletedEpisodes: Array.isArray(parsed.deletedEpisodes) ? parsed.deletedEpisodes : [],
      deletedCampaigns: Array.isArray(parsed.deletedCampaigns) ? parsed.deletedCampaigns : [],
    };
    return memoryStore;
  } catch {
    memoryStore = emptyCatalog();
    return memoryStore;
  }
}

export function writeCatalogStore(data: CatalogStoreData): void {
  memoryStore = data;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(CATALOG_FILE, JSON.stringify(data, null, 2), { mode: 0o600 });
  } catch {
    // Serverless environments with read-only fallback still keep memoryStore updated
  }
}

export function getPublicCatalogView() {
  const store = readCatalogStore();
  return {
    dramas: Object.values(store.dramas).filter((d) => d.isPublished),
    episodes: Object.values(store.episodes).filter((e) => e.isPublished),
    campaigns: Object.values(store.campaigns).filter((c) => c.isActive),
    settings: store.settings,
    deletedDramas: store.deletedDramas,
    deletedEpisodes: store.deletedEpisodes,
    deletedCampaigns: store.deletedCampaigns,
    unpublishedDramaIds: Object.values(store.dramas)
      .filter((d) => !d.isPublished)
      .map((d) => d.id),
    unpublishedEpisodeIds: Object.values(store.episodes)
      .filter((e) => !e.isPublished)
      .map((e) => e.id),
    inactiveCampaignIds: Object.values(store.campaigns)
      .filter((c) => !c.isActive)
      .map((c) => c.id),
  };
}

export function getAdminCatalogView() {
  const store = readCatalogStore();
  return {
    dramas: Object.values(store.dramas),
    episodes: Object.values(store.episodes),
    campaigns: Object.values(store.campaigns),
    settings: store.settings,
    deletedDramas: store.deletedDramas,
    deletedEpisodes: store.deletedEpisodes,
    deletedCampaigns: store.deletedCampaigns,
  };
}

export function upsertDramaInStore(drama: ServerDrama): ServerDrama {
  const store = readCatalogStore();
  store.dramas[drama.id] = drama;
  store.deletedDramas = store.deletedDramas.filter((id) => id !== drama.id);
  writeCatalogStore(store);
  return drama;
}

export function deleteDramaInStore(dramaId: string): void {
  const store = readCatalogStore();
  delete store.dramas[dramaId];
  if (!store.deletedDramas.includes(dramaId)) {
    store.deletedDramas.push(dramaId);
  }
  for (const [epId, ep] of Object.entries(store.episodes)) {
    if (ep.dramaId === dramaId) {
      delete store.episodes[epId];
      if (!store.deletedEpisodes.includes(epId)) {
        store.deletedEpisodes.push(epId);
      }
    }
  }
  writeCatalogStore(store);
}

export function upsertEpisodeInStore(episode: ServerEpisode): ServerEpisode {
  const store = readCatalogStore();
  store.episodes[episode.id] = episode;
  store.deletedEpisodes = store.deletedEpisodes.filter((id) => id !== episode.id);
  writeCatalogStore(store);
  return episode;
}

export function deleteEpisodeInStore(episodeId: string): void {
  const store = readCatalogStore();
  delete store.episodes[episodeId];
  if (!store.deletedEpisodes.includes(episodeId)) {
    store.deletedEpisodes.push(episodeId);
  }
  writeCatalogStore(store);
}

export function reorderEpisodesInStore(orderedEpisodes: ServerEpisode[]): void {
  const store = readCatalogStore();
  const now = Date.now();
  orderedEpisodes.forEach((ep, idx) => {
    const existing = store.episodes[ep.id];
    store.episodes[ep.id] = {
      ...(existing || {}),
      ...ep,
      bloggerPostUrl: existing?.bloggerPostUrl || ep.bloggerPostUrl || '',
      embedUrl: existing?.embedUrl || ep.embedUrl || '',
      embedProvider: existing?.embedProvider || ep.embedProvider || '',
      thumbnailUrl: ep.thumbnailUrl ?? existing?.thumbnailUrl ?? '',
      youtubeUrl: existing?.youtubeUrl ?? ep.youtubeUrl ?? '',
      episodeNumber: idx + 1,
      updatedAtMs: now,
    };
  });
  writeCatalogStore(store);
}

export function upsertCampaignInStore(campaign: ServerAdCampaign): ServerAdCampaign {
  const store = readCatalogStore();
  store.campaigns[campaign.id] = campaign;
  store.deletedCampaigns = store.deletedCampaigns.filter((id) => id !== campaign.id);
  writeCatalogStore(store);
  return campaign;
}

export function deleteCampaignInStore(campaignId: string): void {
  const store = readCatalogStore();
  delete store.campaigns[campaignId];
  if (!store.deletedCampaigns.includes(campaignId)) {
    store.deletedCampaigns.push(campaignId);
  }
  writeCatalogStore(store);
}

export function saveSettingsInStore(settings: ServerWebsiteSettings): ServerWebsiteSettings {
  const store = readCatalogStore();
  store.settings = settings;
  writeCatalogStore(store);
  return settings;
}

export function saveUploadedImage(base64Data: string, mimeType: string): string {
  const extMap: Record<string, { ext: string; contentType: string }> = {
    'image/jpeg': { ext: 'jpg', contentType: 'image/jpeg' },
    'image/jpg': { ext: 'jpg', contentType: 'image/jpeg' },
    'image/png': { ext: 'png', contentType: 'image/png' },
    'image/webp': { ext: 'webp', contentType: 'image/webp' },
  };
  const info = extMap[mimeType.toLowerCase()];
  if (!info) {
    throw new Error('Only PNG, JPEG, and WebP images are supported.');
  }

  const cleaned = base64Data.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
  const buffer = Buffer.from(cleaned, 'base64');
  if (buffer.length === 0 || buffer.length > 5 * 1024 * 1024) {
    throw new Error('Image size must be between 1 byte and 5 MB.');
  }

  const fileName = `${crypto.randomUUID()}.${info.ext}`;
  memoryUploads.set(fileName, { buffer, contentType: info.contentType });

  try {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    const resolved = path.resolve(UPLOADS_DIR, fileName);
    if (!resolved.startsWith(UPLOADS_DIR + path.sep)) {
      throw new Error('Invalid upload destination.');
    }
    fs.writeFileSync(resolved, buffer, { mode: 0o644 });
  } catch {
    // Memory cache serves upload if filesystem is unavailable
  }

  return `/uploads/${fileName}`;
}

export function readUploadedImage(
  fileName: string,
): { buffer: Buffer; contentType: string } | null {
  if (!/^[a-zA-Z0-9_-]+\.(jpg|png|webp)$/.test(fileName)) {
    return null;
  }

  const fromMem = memoryUploads.get(fileName);
  if (fromMem) {
    return fromMem;
  }

  try {
    const resolved = path.resolve(UPLOADS_DIR, fileName);
    if (!resolved.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(resolved)) {
      return null;
    }
    const ext = path.extname(fileName).toLowerCase();
    const contentType =
      ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    return { buffer: fs.readFileSync(resolved), contentType };
  } catch {
    return null;
  }
}
