import type { Timestamp } from 'firebase/firestore';

export type Language = 'en' | 'bn' | 'hi';

export type DubbingLanguage = 'en' | 'bn' | 'hi';

export type DramaStatus = 'Ongoing' | 'Completed';

export interface Drama {
  id: string;
  title: string;
  titleBn?: string;
  slug: string;
  description: string;
  descriptionBn?: string;
  category: string;
  dubbingLanguage?: DubbingLanguage;
  posterUrl: string;
  coverUrl: string;
  releaseYear: number;
  releaseInfo?: string;
  status?: DramaStatus;
  totalEpisodes: number;
  viewCount?: number;
  isTrending: boolean;
  isFeatured: boolean;
  isPublished: boolean;
  createdBy: string;
  createdAt?: Timestamp | Date | null;
  updatedAt?: Timestamp | Date | null;
}

export interface Episode {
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
  adDirectLink?: string;
  adCampaignId?: string;
  createdAt?: Timestamp | Date | null;
  updatedAt?: Timestamp | Date | null;
}

export interface AdCampaign {
  id: string;
  name: string;
  provider: string;
  campaignIdentifier: string;
  destinationUrl: string;
  rewardDurationSeconds: number;
  isActive: boolean;
  createdAt?: Timestamp | Date | null;
  updatedAt?: Timestamp | Date | null;
}

export interface UnlockRecord {
  id: string;
  userId: string;
  dramaId: string;
  episodeId: string;
  campaignId?: string;
  tokenJti: string;
  verifiedProvider: string;
  unlockedAt?: Timestamp | Date | null;
}

export interface WebsiteSettings {
  siteName: string;
  siteNameBn?: string;
  logoUrl?: string;
  featuredDramaId?: string;
  categories: string[];
  seoTitle?: string;
  seoDescription?: string;
  defaultLanguage: Language;
  unlockPolicy: 'account_persistent' | 'session_only';
  monetagEnabled?: boolean;
  updatedAt?: Timestamp | Date | null;
}

export interface AdminUser {
  uid: string;
  email: string;
  displayName: string;
  role: 'super_admin' | 'editor';
  createdAt?: Timestamp | Date | null;
}

export interface AdIntegrationDiagnostics {
  webhookSecretConfigured: boolean;
  activePendingSessions: number;
  redeemedUnlockCount: number;
  callbackRouteTemplate: string;
  signatureAlgorithm: string;
  canonicalFormat: string;
}
