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
  completeDirectAdVisit,
  createAdSession,
  createDirectAdVisitToken,
  getAdIntegrationDiagnostics,
  getAdSessionStatus,
  isSafeExternalHttpUrl,
  isValidId,
  redeemUnlockToken,
  verifyProviderCallback,
} from './ads.js';
import {
  getAllowedBloggerDomains,
  resolveBloggerPostPlayer,
} from './blogger.js';
import { getAllowedEmbedDomains } from './embedSanitizer.js';
import { resolveOdyseeMetadata } from './odysee.js';

function resolveViewerKey(req: AuthenticatedRequest, clientSessionKey?: unknown): string {
  if (req.authUser?.uid) {
    return `uid:${req.authUser.uid}`;
  }
  if (typeof clientSessionKey === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(clientSessionKey)) {
    return `guest:${clientSessionKey}`;
  }
  return 'guest:anonymous';
}

export function createApiApp(): express.Express {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '8mb' }));

  // Health endpoint (non-sensitive configuration flags only)
  app.get('/api/health', (_req, res) => {
    const authDiag = getAuthDiagnostics();
    res.json({
      ok: true,
      service: 'natokflix-api',
      runtime: IS_SERVERLESS ? 'serverless' : 'node',
      persistence: 'firestore',
      ...authDiag,
    });
  });

  // Public Blogger post video resolver (SSRF-hardened; never bypasses X-Frame-Options/CSP)
  app.get('/api/blogger/resolve', async (req, res) => {
    const targetUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';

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

  // Public Odysee metadata resolver (extracts exact video duration for Auto-Next)
  app.get('/api/odysee/metadata', async (req, res) => {
    const targetUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!targetUrl) {
      res.status(400).json({ error: 'A valid Odysee URL is required.' });
      return;
    }

    const result = await resolveOdyseeMetadata(targetUrl);
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'Could not resolve Odysee metadata.' });
      return;
    }

    res.setHeader('Cache-Control', 'public, max-age=1800');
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

  app.post('/api/ads/direct-start', verifyOptionalAuth, (req: AuthenticatedRequest, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const { dramaId, episodeId, destinationUrl, viewerSessionKey } = body;

    if (!isValidId(dramaId) || !isValidId(episodeId)) {
      res.status(400).json({ error: 'Invalid dramaId or episodeId.' });
      return;
    }
    if (!isSafeExternalHttpUrl(destinationUrl)) {
      res.status(400).json({ error: 'Direct link URL must be a valid public http(s) URL.' });
      return;
    }

    const viewerKey = resolveViewerKey(req, viewerSessionKey);
    const issued = createDirectAdVisitToken({
      dramaId,
      episodeId,
      viewerKey,
    });

    res.status(201).json(issued);
  });

  app.post('/api/ads/direct-complete', verifyOptionalAuth, (req: AuthenticatedRequest, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const { visitToken, dramaId, episodeId, viewerSessionKey, captchaAnswer } = body;

    if (typeof visitToken !== 'string' || !isValidId(dramaId) || !isValidId(episodeId)) {
      res.status(400).json({ error: 'Invalid visitToken, dramaId, or episodeId.' });
      return;
    }

    const viewerKey = resolveViewerKey(req, viewerSessionKey);
    const result = completeDirectAdVisit(visitToken, dramaId, episodeId, viewerKey, captchaAnswer);

    if (!result.ok || !result.tokenJti) {
      res.status(result.statusCode).json({
        error: result.error || 'Ad visit verification failed.',
        remainingMs: result.remainingMs,
        captchaInvalid: result.captchaInvalid,
      });
      return;
    }

    res.json({
      unlocked: true,
      dramaId,
      episodeId,
      tokenJti: result.tokenJti,
      verifiedProvider: 'adsterra-direct',
      unlockedAt: Date.now(),
    });
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('API Error:', err instanceof Error ? err.message : 'Unexpected server error');
    if (res.headersSent) return;
    res.status(500).json({ error: 'Internal server error.' });
  });

  return app;
}
