import crypto from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import {
  changeAdminPassword,
  checkLoginRateLimit,
  clearAdminSessionCookie,
  clearFailedLogins,
  getAdminSessionFromRequest,
  getAuthDiagnostics,
  IS_SERVERLESS,
  issueAdminSessionCookie,
  recordFailedLogin,
  requireAdminSession,
  revokeAdminSessionById,
  verifyAdminCredentials,
  verifyOptionalAuth,
  type AuthenticatedRequest,
} from './auth.js';
import {
  createAdSession,
  getAdIntegrationDiagnostics,
  getAdSessionStatus,
  isSafeExternalHttpUrl,
  isValidId,
  redeemUnlockToken,
  verifyProviderCallback,
} from './ads.js';
import {
  deleteCampaignInStore,
  deleteDramaInStore,
  deleteEpisodeInStore,
  getAdminCatalogView,
  getPublicCatalogView,
  readUploadedImage,
  reorderEpisodesInStore,
  saveSettingsInStore,
  saveUploadedImage,
  upsertCampaignInStore,
  upsertDramaInStore,
  upsertEpisodeInStore,
  type ServerAdCampaign,
  type ServerDrama,
  type ServerDramaStatus,
  type ServerEpisode,
  type ServerWebsiteSettings,
} from './catalogStore.js';
import {
  getAllowedBloggerDomains,
  resolveBloggerPostPlayer,
  validateBloggerPostUrl,
} from './blogger.js';
import { getAllowedEmbedDomains, sanitizeEmbedInput } from './embedSanitizer.js';

function resolveViewerKey(req: AuthenticatedRequest, clientSessionKey?: unknown): string {
  if (req.authUser?.uid) {
    return `uid:${req.authUser.uid}`;
  }
  if (typeof clientSessionKey === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(clientSessionKey)) {
    return `guest:${clientSessionKey}`;
  }
  return 'guest:anonymous';
}

function isSafeCatalogAssetUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (trimmed.length < 1 || trimmed.length > 1000) return false;
  if (trimmed.startsWith('/src/assets/') || trimmed.startsWith('/uploads/')) {
    return true;
  }
  return isSafeExternalHttpUrl(trimmed);
}

function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 140) || `drama-${Date.now()}`
  );
}

export function createApiApp(): express.Express {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '8mb' }));

  // Serve uploaded images safely without requiring local writable cwd
  app.get('/uploads/:filename', (req, res) => {
    const file = readUploadedImage(String(req.params.filename || ''));
    if (!file) {
      res.status(404).json({ error: 'Image not found.' });
      return;
    }
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(file.buffer);
  });

  // Health endpoint (non-sensitive configuration flags only)
  app.get('/api/health', (_req, res) => {
    const authDiag = getAuthDiagnostics();
    res.json({
      ok: true,
      service: 'natokflix-api',
      runtime: IS_SERVERLESS ? 'serverless' : 'node',
      ...authDiag,
    });
  });

  // Public catalog overlay (returns only published/active records)
  app.get('/api/catalog', (_req, res) => {
    res.json(getPublicCatalogView());
  });

  // Public Blogger post video resolver (SSRF-hardened; never bypasses X-Frame-Options/CSP)
  app.get('/api/blogger/resolve', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const episodeId = typeof req.query.episodeId === 'string' ? req.query.episodeId.trim() : '';

    let targetUrl = rawUrl;
    if (!targetUrl && episodeId && isValidId(episodeId)) {
      const publicEp = getPublicCatalogView().episodes.find((ep) => ep.id === episodeId);
      if (publicEp?.bloggerPostUrl) {
        targetUrl = publicEp.bloggerPostUrl;
      }
    }

    if (!targetUrl) {
      res.status(400).json({ error: 'A valid Blogger post URL is required.' });
      return;
    }

    const result = await resolveBloggerPostPlayer(targetUrl);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }

    res.setHeader('Cache-Control', 'public, max-age=180');
    res.json(result);
  });

  // --- Admin Username & Password Authentication ---

  app.post('/api/admin/login', async (req, res) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const rate = checkLoginRateLimit(ip);
    if (!rate.allowed) {
      res.status(429).json({
        error: `Too many failed login attempts. Try again in ${Math.ceil(
          rate.retryAfterSeconds / 60,
        )} minute(s).`,
        retryAfterSeconds: rate.retryAfterSeconds,
      });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!username || !password || username.length > 100 || password.length > 128) {
      res.status(400).json({ error: 'Username and password are required.' });
      return;
    }

    const result = await verifyAdminCredentials(username, password);
    if (!result.ok || !result.record) {
      if (result.misconfigured) {
        res.status(503).json({ error: result.error });
        return;
      }
      const failState = recordFailedLogin(ip);
      if (failState.locked) {
        res.status(429).json({
          error:
            'Too many failed login attempts. Account sign-in temporarily locked for 15 minutes.',
          retryAfterSeconds: failState.retryAfterSeconds,
        });
        return;
      }
      res.status(401).json({ error: result.error || 'Invalid username or password.' });
      return;
    }

    clearFailedLogins(ip);
    const claims = issueAdminSessionCookie(req, res, result.record);
    res.json({
      authenticated: true,
      username: claims.username,
      role: claims.role,
      expiresAt: claims.exp,
    });
  });

  app.get('/api/admin/session', (req, res) => {
    const claims = getAdminSessionFromRequest(req);
    if (!claims) {
      res.status(401).json({ authenticated: false });
      return;
    }
    res.json({
      authenticated: true,
      username: claims.username,
      role: claims.role,
      expiresAt: claims.exp,
    });
  });

  app.post('/api/admin/logout', requireAdminSession, (req: AuthenticatedRequest, res) => {
    if (req.adminSession?.sid) {
      revokeAdminSessionById(req.adminSession.sid);
    }
    clearAdminSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.post(
    '/api/admin/change-password',
    requireAdminSession,
    async (req: AuthenticatedRequest, res) => {
      const body = (req.body || {}) as Record<string, unknown>;
      const currentPassword =
        typeof body.currentPassword === 'string' ? body.currentPassword : '';
      const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';

      if (!currentPassword || !newPassword) {
        res.status(400).json({ error: 'Current password and new password are required.' });
        return;
      }

      const result = await changeAdminPassword(currentPassword, newPassword);
      if (!result.ok) {
        res.status(400).json({ error: result.error });
        return;
      }

      if (req.adminSession?.sid) {
        revokeAdminSessionById(req.adminSession.sid);
      }
      clearAdminSessionCookie(req, res);
      res.json({
        ok: true,
        message: IS_SERVERLESS
          ? 'Password updated for this instance and current session invalidated. Update ADMIN_PASSWORD_HASH in your hosting environment variables to persist across cold starts.'
          : 'Password updated and all existing sessions invalidated. Please sign in again.',
      });
    },
  );

  // --- Protected Admin Operations (Cookie + Role Verified) ---

  app.get('/api/admin/ad-integration', requireAdminSession, (_req, res) => {
    res.json(getAdIntegrationDiagnostics());
  });

  app.get('/api/admin/embed-config', requireAdminSession, (_req, res) => {
    res.json({
      allowedDomains: getAllowedEmbedDomains(),
    });
  });

  app.get('/api/admin/blogger-config', requireAdminSession, (_req, res) => {
    res.json({
      allowedDomains: getAllowedBloggerDomains(),
    });
  });

  app.get('/api/admin/catalog', requireAdminSession, (_req, res) => {
    res.json(getAdminCatalogView());
  });

  app.post('/api/admin/upload-image', requireAdminSession, (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const dataUrl = typeof body.dataUrl === 'string' ? body.dataUrl : '';
    const mimeType = typeof body.mimeType === 'string' ? body.mimeType : '';
    try {
      const url = saveUploadedImage(dataUrl, mimeType);
      res.status(201).json({ url });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Image upload failed.',
      });
    }
  });

  app.post('/api/admin/dramas', requireAdminSession, (req: AuthenticatedRequest, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 140) : '';
    const description =
      typeof body.description === 'string' ? body.description.trim().slice(0, 2500) : '';
    const category = typeof body.category === 'string' ? body.category.trim().slice(0, 60) : '';

    if (!title || !description || !category) {
      res.status(400).json({ error: 'Title, description, and category are required.' });
      return;
    }
    if (!isSafeCatalogAssetUrl(body.posterUrl) || !isSafeCatalogAssetUrl(body.coverUrl)) {
      res.status(400).json({ error: 'Poster and Cover URLs must be valid image URLs.' });
      return;
    }

    const id = isValidId(body.id) ? body.id : `drama_${crypto.randomUUID().slice(0, 12)}`;
    const now = Date.now();
    const existing = getAdminCatalogView().dramas.find((d) => d.id === id);
    const status: ServerDramaStatus =
      body.status === 'Completed' ? 'Completed' : 'Ongoing';

    const saved: ServerDrama = {
      id,
      title,
      titleBn: typeof body.titleBn === 'string' ? body.titleBn.trim().slice(0, 140) : '',
      slug: slugify(typeof body.slug === 'string' && body.slug ? body.slug : title),
      description,
      descriptionBn:
        typeof body.descriptionBn === 'string' ? body.descriptionBn.trim().slice(0, 2500) : '',
      category,
      posterUrl: body.posterUrl.trim(),
      coverUrl: body.coverUrl.trim(),
      releaseYear: Math.min(2100, Math.max(1980, Math.floor(Number(body.releaseYear) || 2026))),
      releaseInfo:
        typeof body.releaseInfo === 'string' ? body.releaseInfo.trim().slice(0, 120) : '',
      status,
      totalEpisodes: Math.min(1000, Math.max(0, Math.floor(Number(body.totalEpisodes) || 0))),
      isTrending: Boolean(body.isTrending),
      isFeatured: Boolean(body.isFeatured),
      isPublished: Boolean(body.isPublished),
      createdBy: req.adminSession?.username || 'admin',
      createdAtMs: existing?.createdAtMs || now,
      updatedAtMs: now,
    };

    res.json(upsertDramaInStore(saved));
  });

  app.delete('/api/admin/dramas/:dramaId', requireAdminSession, (req, res) => {
    const { dramaId } = req.params;
    if (!isValidId(dramaId)) {
      res.status(400).json({ error: 'Invalid dramaId.' });
      return;
    }
    deleteDramaInStore(dramaId);
    res.json({ ok: true });
  });

  app.post('/api/admin/episodes', requireAdminSession, (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const dramaId = body.dramaId;
    const dramaTitle =
      typeof body.dramaTitle === 'string' ? body.dramaTitle.trim().slice(0, 140) : '';
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 160) : '';

    if (!isValidId(dramaId) || !dramaTitle || !title) {
      res.status(400).json({ error: 'Valid dramaId, dramaTitle, and episode title are required.' });
      return;
    }

    const rawBloggerUrl =
      typeof body.bloggerPostUrl === 'string' ? body.bloggerPostUrl.trim() : '';
    const allowLegacyPreserve = Boolean(body.preserveLegacyEmbed) && isValidId(body.id);

    let savedBloggerUrl = '';
    let savedEmbedUrl = '';
    let savedEmbedProvider = '';
    let savedYoutubeUrl = '';

    if (rawBloggerUrl) {
      const validatedBlogger = validateBloggerPostUrl(rawBloggerUrl);
      if (!validatedBlogger.ok) {
        res.status(400).json({ error: validatedBlogger.error });
        return;
      }
      savedBloggerUrl = validatedBlogger.url;
      savedEmbedProvider = validatedBlogger.host;
    } else if (allowLegacyPreserve) {
      const rawLegacy =
        typeof body.embedUrl === 'string' && body.embedUrl.trim()
          ? body.embedUrl
          : body.youtubeUrl;
      const sanitized = sanitizeEmbedInput(rawLegacy);
      if (!sanitized.ok) {
        res.status(400).json({
          error: 'Blogger post URL is required for this episode.',
        });
        return;
      }
      savedEmbedUrl = sanitized.embedUrl;
      savedEmbedProvider = sanitized.embedProvider;
      savedYoutubeUrl = sanitized.youtubeUrl;
    } else {
      res.status(400).json({
        error: 'A valid Blogger post URL is required (e.g., https://yourblog.blogspot.com/2026/12/episode-01.html).',
      });
      return;
    }

    const rawThumbnail = typeof body.thumbnailUrl === 'string' ? body.thumbnailUrl.trim() : '';
    if (rawThumbnail && !isSafeCatalogAssetUrl(rawThumbnail)) {
      res.status(400).json({ error: 'Episode thumbnail URL must be a valid image URL.' });
      return;
    }

    const id = isValidId(body.id) ? body.id : `ep_${crypto.randomUUID().slice(0, 12)}`;
    const now = Date.now();
    const existing = getAdminCatalogView().episodes.find((e) => e.id === id);

    const saved: ServerEpisode = {
      id,
      dramaId,
      dramaTitle,
      dramaPosterUrl: isSafeCatalogAssetUrl(body.dramaPosterUrl)
        ? body.dramaPosterUrl.trim()
        : '',
      thumbnailUrl: rawThumbnail.slice(0, 1000),
      episodeNumber: Math.min(1000, Math.max(1, Math.floor(Number(body.episodeNumber) || 1))),
      title,
      titleBn: typeof body.titleBn === 'string' ? body.titleBn.trim().slice(0, 160) : '',
      description:
        typeof body.description === 'string' ? body.description.trim().slice(0, 1500) : '',
      bloggerPostUrl: savedBloggerUrl,
      embedUrl: savedEmbedUrl,
      embedProvider: savedEmbedProvider,
      youtubeUrl: savedYoutubeUrl,
      durationSeconds: Math.min(
        86400,
        Math.max(0, Math.floor(Number(body.durationSeconds) || 0)),
      ),
      isFree: Boolean(body.isFree),
      isPublished: Boolean(body.isPublished),
      adCampaignId:
        typeof body.adCampaignId === 'string' ? body.adCampaignId.trim().slice(0, 128) : '',
      createdAtMs: existing?.createdAtMs || now,
      updatedAtMs: now,
    };

    res.json(upsertEpisodeInStore(saved));
  });

  app.post('/api/admin/episodes/reorder', requireAdminSession, (req, res) => {
    const body = (req.body || {}) as { dramaId?: string; episodes?: ServerEpisode[] };
    if (!Array.isArray(body.episodes)) {
      res.status(400).json({ error: 'Episodes array required.' });
      return;
    }
    if (body.dramaId && !isValidId(body.dramaId)) {
      res.status(400).json({ error: 'Invalid dramaId.' });
      return;
    }
    const filtered = body.dramaId
      ? body.episodes.filter((ep) => ep && ep.dramaId === body.dramaId && isValidId(ep.id))
      : body.episodes.filter((ep) => ep && isValidId(ep.id));
    reorderEpisodesInStore(filtered);
    res.json({ ok: true });
  });

  app.delete('/api/admin/episodes/:episodeId', requireAdminSession, (req, res) => {
    const { episodeId } = req.params;
    if (!isValidId(episodeId)) {
      res.status(400).json({ error: 'Invalid episodeId.' });
      return;
    }
    deleteEpisodeInStore(episodeId);
    res.json({ ok: true });
  });

  app.post('/api/admin/campaigns', requireAdminSession, (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 120) : '';
    const provider = typeof body.provider === 'string' ? body.provider.trim().slice(0, 60) : '';
    const campaignIdentifier =
      typeof body.campaignIdentifier === 'string'
        ? body.campaignIdentifier.trim().slice(0, 120)
        : '';
    const destinationUrl = body.destinationUrl;

    if (!name || !provider || !campaignIdentifier || !isSafeExternalHttpUrl(destinationUrl)) {
      res.status(400).json({ error: 'Valid campaign details and destination URL are required.' });
      return;
    }

    const id = isValidId(body.id) ? body.id : `camp_${crypto.randomUUID().slice(0, 12)}`;
    const now = Date.now();
    const existing = getAdminCatalogView().campaigns.find((c) => c.id === id);

    const saved: ServerAdCampaign = {
      id,
      name,
      provider,
      campaignIdentifier,
      destinationUrl: destinationUrl.trim(),
      rewardDurationSeconds: Math.min(
        600,
        Math.max(5, Math.floor(Number(body.rewardDurationSeconds) || 30)),
      ),
      isActive: Boolean(body.isActive),
      createdAtMs: existing?.createdAtMs || now,
      updatedAtMs: now,
    };

    res.json(upsertCampaignInStore(saved));
  });

  app.delete('/api/admin/campaigns/:campaignId', requireAdminSession, (req, res) => {
    const { campaignId } = req.params;
    if (!isValidId(campaignId)) {
      res.status(400).json({ error: 'Invalid campaignId.' });
      return;
    }
    deleteCampaignInStore(campaignId);
    res.json({ ok: true });
  });

  app.put('/api/admin/settings', requireAdminSession, (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const siteName = typeof body.siteName === 'string' ? body.siteName.trim().slice(0, 80) : '';
    if (!siteName) {
      res.status(400).json({ error: 'siteName is required.' });
      return;
    }
    const categories = Array.isArray(body.categories)
      ? body.categories
          .filter((c): c is string => typeof c === 'string')
          .map((c) => c.trim().slice(0, 60))
          .filter(Boolean)
          .slice(0, 25)
      : ['Drama'];
    if (categories.length === 0) categories.push('Drama');

    const saved: ServerWebsiteSettings = {
      siteName,
      siteNameBn: typeof body.siteNameBn === 'string' ? body.siteNameBn.trim().slice(0, 80) : '',
      logoUrl: isSafeCatalogAssetUrl(body.logoUrl) ? body.logoUrl.trim() : '',
      featuredDramaId:
        typeof body.featuredDramaId === 'string' ? body.featuredDramaId.trim().slice(0, 128) : '',
      categories,
      seoTitle: typeof body.seoTitle === 'string' ? body.seoTitle.trim().slice(0, 120) : '',
      seoDescription:
        typeof body.seoDescription === 'string' ? body.seoDescription.trim().slice(0, 320) : '',
      defaultLanguage: body.defaultLanguage === 'bn' ? 'bn' : 'en',
      unlockPolicy: body.unlockPolicy === 'session_only' ? 'session_only' : 'account_persistent',
      updatedAtMs: Date.now(),
    };

    res.json(saveSettingsInStore(saved));
  });

  app.post('/api/admin/seed-starter', requireAdminSession, (req: AuthenticatedRequest, res) => {
    const view = getAdminCatalogView();
    if (view.dramas.length > 0) {
      res.json({ seeded: false, message: 'Catalog already contains dramas.' });
      return;
    }
    const now = Date.now();
    const creator = req.adminSession?.username || 'admin';

    upsertCampaignInStore({
      id: 'camp_partner_reward_01',
      name: 'Partner Rewarded Sponsor',
      provider: 's2s-partner',
      campaignIdentifier: 'NATOK_REWARD_2026',
      destinationUrl: 'https://example.com/sponsored-partner',
      rewardDurationSeconds: 30,
      isActive: true,
      createdAtMs: now,
      updatedAtMs: now,
    });

    const starterDramas: ServerDrama[] = [
      {
        id: 'drama_monsoon_letters',
        title: 'Monsoon Letters',
        titleBn: 'বর্ষার চিঠি',
        slug: 'monsoon-letters',
        description:
          'Two estranged childhood friends reconnect during a relentless Dhaka monsoon when an unmailed bundle of letters surfaces at an old bookshop.',
        descriptionBn:
          'ঢাকার এক অবিরাম বর্ষায় পুরনো বইয়ের দোকানে পাওয়া না পাঠানো কিছু চিঠিকে কেন্দ্র করে দুই শৈশবের বন্ধুর নতুন করে ফিরে পাওয়ার গল্প।',
        category: 'Romance',
        posterUrl: '/src/assets/images/drama_poster_monsoon_1797170531356.jpg',
        coverUrl: '/src/assets/images/hero_cinema_backdrop_1797170531642.jpg',
        releaseYear: 2026,
        releaseInfo: 'Season 1 · Bangla & English Subtitles',
        status: 'Completed',
        totalEpisodes: 3,
        isTrending: true,
        isFeatured: true,
        isPublished: true,
        createdBy: creator,
        createdAtMs: now,
        updatedAtMs: now,
      },
      {
        id: 'drama_midnight_rooftop',
        title: 'Midnight at Dhanmondi',
        titleBn: 'মধ্যরাতের ধানমন্ডি',
        slug: 'midnight-at-dhanmondi',
        description:
          'A late-night radio host receives mysterious anonymous calls from someone who seems to know tomorrow’s headlines before they happen.',
        descriptionBn:
          'একজন গভীর রাতের রেডিও সঞ্চালকের কাছে অজানা কলার থেকে আসা রহস্যময় ফোন কল, যে আগামী দিনের ঘটনা আগে থেকেই বলে দেয়।',
        category: 'Mystery',
        posterUrl: '/src/assets/images/drama_poster_midnight_1797170531607.jpg',
        coverUrl: '/src/assets/images/hero_cinema_backdrop_1797170531642.jpg',
        releaseYear: 2026,
        releaseInfo: 'Mini Series · 4K Master',
        status: 'Ongoing',
        totalEpisodes: 2,
        isTrending: true,
        isFeatured: false,
        isPublished: true,
        createdBy: creator,
        createdAtMs: now - 1000,
        updatedAtMs: now,
      },
      {
        id: 'drama_platform_seven',
        title: 'Platform Seven',
        titleBn: 'প্ল্যাটফর্ম সাত',
        slug: 'platform-seven',
        description:
          'On a misty rural railway platform, a retired schoolteacher waits for the morning express while revisiting the sacrifices that shaped his family.',
        descriptionBn:
          'কুয়াশাচ্ছন্ন এক গ্রামীণ রেলস্টেশনে ভোরের ট্রেনের অপেক্ষায় থাকা এক অবসরপ্রাপ্ত শিক্ষকের পরিবারের ত্যাগ ও স্মৃতির আখ্যান।',
        category: 'Family Drama',
        posterUrl: '/src/assets/images/drama_poster_echoes_1797170531692.jpg',
        coverUrl: '/src/assets/images/hero_cinema_backdrop_1797170531642.jpg',
        releaseYear: 2025,
        releaseInfo: 'Critics Selection',
        status: 'Completed',
        totalEpisodes: 1,
        isTrending: false,
        isFeatured: false,
        isPublished: true,
        createdBy: creator,
        createdAtMs: now - 2000,
        updatedAtMs: now,
      },
      {
        id: 'drama_velvet_alibi',
        title: 'The Quiet Alibi',
        titleBn: 'নিঃশব্দ অজুহাত',
        slug: 'the-quiet-alibi',
        description:
          'When a prominent archivist vanishes from a locked gallery, a reluctant investigator uncovers a decades-old ledger hidden in plain sight.',
        descriptionBn:
          'তালাবদ্ধ গ্যালারি থেকে একজন প্রখ্যাত আর্কাইভিস্ট নিখোঁজ হওয়ার পর এক তদন্তকারীর সামনে উন্মোচিত হয় দশকের পর দশক লুকানো সত্য।',
        category: 'Thriller',
        posterUrl: '/src/assets/images/drama_poster_shadow_1797170533621.jpg',
        coverUrl: '/src/assets/images/hero_cinema_backdrop_1797170531642.jpg',
        releaseYear: 2026,
        releaseInfo: 'Limited Thriller',
        status: 'Ongoing',
        totalEpisodes: 1,
        isTrending: true,
        isFeatured: false,
        isPublished: true,
        createdBy: creator,
        createdAtMs: now - 3000,
        updatedAtMs: now,
      },
    ];

    for (const d of starterDramas) {
      upsertDramaInStore(d);
    }

    const starterEpisodes: ServerEpisode[] = [
      {
        id: 'ep_monsoon_1',
        dramaId: 'drama_monsoon_letters',
        dramaTitle: 'Monsoon Letters',
        dramaPosterUrl: '/src/assets/images/drama_poster_monsoon_1797170531356.jpg',
        thumbnailUrl: '',
        episodeNumber: 1,
        title: 'The Unmailed Envelope',
        titleBn: 'না পাঠানো খাম',
        description: 'An unexpected downpour brings Arko back to the Nilkhet bookstall.',
        embedUrl: 'https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ',
        embedProvider: 'www.youtube-nocookie.com',
        youtubeUrl: 'https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ',
        durationSeconds: 596,
        isFree: true,
        isPublished: true,
        adCampaignId: '',
        createdAtMs: now,
        updatedAtMs: now,
      },
      {
        id: 'ep_monsoon_2',
        dramaId: 'drama_monsoon_letters',
        dramaTitle: 'Monsoon Letters',
        dramaPosterUrl: '/src/assets/images/drama_poster_monsoon_1797170531356.jpg',
        thumbnailUrl: '',
        episodeNumber: 2,
        title: 'Rain Over Old Dhaka',
        titleBn: 'পুরান ঢাকার বৃষ্টি',
        description: 'Meera discovers the date stamped on the third letter.',
        embedUrl: 'https://www.youtube-nocookie.com/embed/YE7VzlLtp-4',
        embedProvider: 'www.youtube-nocookie.com',
        youtubeUrl: 'https://www.youtube-nocookie.com/embed/YE7VzlLtp-4',
        durationSeconds: 596,
        isFree: false,
        isPublished: true,
        adCampaignId: 'camp_partner_reward_01',
        createdAtMs: now - 1000,
        updatedAtMs: now,
      },
      {
        id: 'ep_monsoon_3',
        dramaId: 'drama_monsoon_letters',
        dramaTitle: 'Monsoon Letters',
        dramaPosterUrl: '/src/assets/images/drama_poster_monsoon_1797170531356.jpg',
        thumbnailUrl: '',
        episodeNumber: 3,
        title: 'Before the Last Ferry',
        titleBn: 'শেষ ফেরির আগে',
        description: 'Season finale under the Sadarghat evening lights.',
        embedUrl: 'https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ',
        embedProvider: 'www.youtube-nocookie.com',
        youtubeUrl: 'https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ',
        durationSeconds: 596,
        isFree: false,
        isPublished: true,
        adCampaignId: 'camp_partner_reward_01',
        createdAtMs: now - 2000,
        updatedAtMs: now,
      },
      {
        id: 'ep_midnight_1',
        dramaId: 'drama_midnight_rooftop',
        dramaTitle: 'Midnight at Dhanmondi',
        dramaPosterUrl: '/src/assets/images/drama_poster_midnight_1797170531607.jpg',
        thumbnailUrl: '',
        episodeNumber: 1,
        title: 'Static on Frequency 98',
        titleBn: 'ফ্রিকোয়েন্সি ৯৮',
        description: 'The first anonymous call interrupts the midnight broadcast.',
        embedUrl: 'https://www.youtube-nocookie.com/embed/YE7VzlLtp-4',
        embedProvider: 'www.youtube-nocookie.com',
        youtubeUrl: 'https://www.youtube-nocookie.com/embed/YE7VzlLtp-4',
        durationSeconds: 596,
        isFree: true,
        isPublished: true,
        adCampaignId: '',
        createdAtMs: now - 3000,
        updatedAtMs: now,
      },
      {
        id: 'ep_midnight_2',
        dramaId: 'drama_midnight_rooftop',
        dramaTitle: 'Midnight at Dhanmondi',
        dramaPosterUrl: '/src/assets/images/drama_poster_midnight_1797170531607.jpg',
        thumbnailUrl: '',
        episodeNumber: 2,
        title: 'The Morning Edition',
        titleBn: 'ভোরের সংস্করণ',
        description: 'Every detail from the caller appears in print.',
        embedUrl: 'https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ',
        embedProvider: 'www.youtube-nocookie.com',
        youtubeUrl: 'https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ',
        durationSeconds: 596,
        isFree: false,
        isPublished: true,
        adCampaignId: 'camp_partner_reward_01',
        createdAtMs: now - 4000,
        updatedAtMs: now,
      },
    ];

    for (const ep of starterEpisodes) {
      upsertEpisodeInStore(ep);
    }

    saveSettingsInStore({
      siteName: 'NatokFlix',
      siteNameBn: 'নাটকফ্লিক্স',
      logoUrl: '',
      featuredDramaId: 'drama_monsoon_letters',
      categories: ['Romance', 'Thriller', 'Family Drama', 'Comedy', 'Mystery'],
      seoTitle: 'NatokFlix — Short Drama Streaming',
      seoDescription:
        'Watch Bengali and English short dramas online with seamless episode streaming.',
      defaultLanguage: 'en',
      unlockPolicy: 'account_persistent',
      updatedAtMs: now,
    });

    res.json({ seeded: true });
  });

  // --- Rewarded-Ad Verification Endpoints ---

  app.post('/api/ads/session', verifyOptionalAuth, (req: AuthenticatedRequest, res) => {
    const body = req.body as Record<string, unknown>;
    const {
      dramaId,
      episodeId,
      campaignId,
      provider,
      campaignIdentifier,
      destinationUrl,
      viewerSessionKey,
    } = body;

    if (!isValidId(dramaId) || !isValidId(episodeId) || !isValidId(campaignId)) {
      res.status(400).json({ error: 'Invalid dramaId, episodeId, or campaignId.' });
      return;
    }
    if (
      typeof provider !== 'string' ||
      provider.trim().length < 1 ||
      provider.trim().length > 60
    ) {
      res.status(400).json({ error: 'Invalid ad provider.' });
      return;
    }
    if (
      typeof campaignIdentifier !== 'string' ||
      campaignIdentifier.trim().length < 1 ||
      campaignIdentifier.trim().length > 120
    ) {
      res.status(400).json({ error: 'Invalid campaign identifier.' });
      return;
    }
    if (!isSafeExternalHttpUrl(destinationUrl)) {
      res.status(400).json({ error: 'Destination URL must be a valid public http(s) URL.' });
      return;
    }

    const viewerKey = resolveViewerKey(req, viewerSessionKey);
    const session = createAdSession({
      dramaId,
      episodeId,
      campaignId,
      provider: provider.trim(),
      campaignIdentifier: campaignIdentifier.trim(),
      destinationUrl,
      viewerKey,
    });

    const diagnostics = getAdIntegrationDiagnostics();

    res.status(201).json({
      sessionId: session.sessionId,
      nonce: session.nonce,
      expiresAt: session.expiresAt,
      callbackEndpoint: `/api/ads/callback/${encodeURIComponent(session.provider)}`,
      webhookSecretConfigured: diagnostics.webhookSecretConfigured,
      verificationMode: diagnostics.webhookSecretConfigured
        ? 's2s_webhook_required'
        : 'provider_unconfigured',
    });
  });

  app.get(
    '/api/ads/session/:sessionId/status',
    verifyOptionalAuth,
    (req: AuthenticatedRequest, res) => {
      const { sessionId } = req.params;
      const viewerSessionKey = req.query.viewerSessionKey;
      if (typeof sessionId !== 'string' || !/^[a-zA-Z0-9-]{8,64}$/.test(sessionId)) {
        res.status(400).json({ error: 'Invalid sessionId.' });
        return;
      }

      const viewerKey = resolveViewerKey(req, viewerSessionKey);
      const status = getAdSessionStatus(sessionId, viewerKey);
      if (!status.found) {
        res.status(404).json({ error: 'Ad session not found.' });
        return;
      }

      res.json({
        status: status.status,
        unlockToken: status.unlockToken,
        verifiedProvider: status.verifiedProvider,
      });
    },
  );

  app.post('/api/ads/callback/:provider', (req, res) => {
    const provider = String(req.params.provider || '').trim();
    if (!provider || provider.length > 60 || !/^[a-zA-Z0-9_-]+$/.test(provider)) {
      res.status(400).json({ error: 'Invalid provider identifier.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const { sessionId, nonce, transactionId, timestamp, signature } = body;

    if (
      typeof sessionId !== 'string' ||
      typeof nonce !== 'string' ||
      typeof transactionId !== 'string' ||
      typeof signature !== 'string' ||
      typeof timestamp !== 'number' ||
      !Number.isFinite(timestamp)
    ) {
      res.status(400).json({
        error:
          'Callback payload must include sessionId, nonce, transactionId, timestamp, and signature.',
      });
      return;
    }

    if (!/^[a-zA-Z0-9_-]{4,128}$/.test(transactionId)) {
      res.status(400).json({ error: 'Invalid transactionId format.' });
      return;
    }

    const result = verifyProviderCallback(provider, {
      sessionId,
      nonce,
      transactionId,
      timestamp,
      signature,
    });

    if (!result.ok) {
      res.status(result.statusCode).json({ error: result.error });
      return;
    }

    res.json({
      verified: true,
      unlockToken: result.unlockToken,
    });
  });

  app.post('/api/episodes/redeem-unlock', verifyOptionalAuth, (req: AuthenticatedRequest, res) => {
    const body = req.body as Record<string, unknown>;
    const { unlockToken, dramaId, episodeId, viewerSessionKey } = body;

    if (typeof unlockToken !== 'string' || !isValidId(dramaId) || !isValidId(episodeId)) {
      res.status(400).json({ error: 'Invalid unlockToken, dramaId, or episodeId.' });
      return;
    }

    const viewerKey = resolveViewerKey(req, viewerSessionKey);
    const result = redeemUnlockToken(unlockToken, dramaId, episodeId, viewerKey);

    if (!result.ok || !result.claims) {
      res.status(403).json({ error: result.error || 'Unlock token verification failed.' });
      return;
    }

    res.json({
      unlocked: true,
      dramaId: result.claims.dramaId,
      episodeId: result.claims.episodeId,
      campaignId: result.claims.campaignId,
      tokenJti: result.claims.jti,
      verifiedProvider: result.claims.verifiedProvider,
      unlockedAt: Date.now(),
    });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('API Error:', err instanceof Error ? err.message : 'Unexpected server error');
    if (res.headersSent) return;
    res.status(500).json({ error: 'Internal server error.' });
  });

  return app;
}
