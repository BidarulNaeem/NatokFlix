import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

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
  episodeNumber: number;
  title: string;
  titleBn?: string;
  description?: string;
  youtubeUrl: string;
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

const DATA_DIR = path.resolve(process.cwd(), 'server', 'data');
const CATALOG_FILE = path.join(DATA_DIR, 'catalog.json');
export const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads');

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
  try {
    if (!fs.existsSync(CATALOG_FILE)) {
      return emptyCatalog();
    }
    const raw = fs.readFileSync(CATALOG_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<CatalogStoreData>;
    return {
      dramas: parsed.dramas || {},
      episodes: parsed.episodes || {},
      campaigns: parsed.campaigns || {},
      settings: parsed.settings ?? null,
      deletedDramas: Array.isArray(parsed.deletedDramas) ? parsed.deletedDramas : [],
      deletedEpisodes: Array.isArray(parsed.deletedEpisodes) ? parsed.deletedEpisodes : [],
      deletedCampaigns: Array.isArray(parsed.deletedCampaigns) ? parsed.deletedCampaigns : [],
    };
  } catch {
    return emptyCatalog();
  }
}

export function writeCatalogStore(data: CatalogStoreData): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(CATALOG_FILE, JSON.stringify(data, null, 2), { mode: 0o600 });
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
    store.episodes[ep.id] = {
      ...ep,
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
  const extMap: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
  };
  const ext = extMap[mimeType.toLowerCase()];
  if (!ext) {
    throw new Error('Only PNG, JPEG, and WebP images are supported.');
  }

  const cleaned = base64Data.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
  const buffer = Buffer.from(cleaned, 'base64');
  if (buffer.length === 0 || buffer.length > 5 * 1024 * 1024) {
    throw new Error('Image size must be between 1 byte and 5 MB.');
  }

  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  const fileName = `${crypto.randomUUID()}.${ext}`;
  const resolved = path.resolve(UPLOADS_DIR, fileName);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep)) {
    throw new Error('Invalid upload destination.');
  }
  fs.writeFileSync(resolved, buffer, { mode: 0o644 });
  return `/uploads/${fileName}`;
}
