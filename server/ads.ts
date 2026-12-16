import crypto from 'node:crypto';

export interface RewardedAdSession {
  sessionId: string;
  nonce: string;
  dramaId: string;
  episodeId: string;
  campaignId: string;
  provider: string;
  campaignIdentifier: string;
  destinationUrl: string;
  viewerKey: string;
  status: 'pending' | 'verified' | 'expired';
  createdAt: number;
  expiresAt: number;
  unlockToken?: string;
  verifiedTransactionId?: string;
}

export interface UnlockTokenClaims {
  jti: string;
  sessionId: string;
  dramaId: string;
  episodeId: string;
  campaignId: string;
  viewerKey: string;
  verifiedProvider: string;
  iat: number;
  exp: number;
}

function resolveUnlockTokenSecret(): string {
  const explicit = process.env.UNLOCK_TOKEN_SECRET?.trim();
  if (explicit) return explicit;
  const sessionSecret = process.env.ADMIN_SESSION_SECRET?.trim();
  if (sessionSecret) {
    return crypto.createHmac('sha256', sessionSecret).update('natokflix-unlock-v1').digest('hex');
  }
  return crypto.randomBytes(32).toString('hex');
}

const UNLOCK_TOKEN_SECRET = resolveUnlockTokenSecret();

const pendingSessions = new Map<string, RewardedAdSession>();
const usedTransactionIds = new Set<string>();
const redeemedTokenJtis = new Set<string>();

const SESSION_TTL_MS = 10 * 60 * 1000;
const UNLOCK_TOKEN_TTL_MS = 5 * 60 * 1000;
const CALLBACK_MAX_SKEW_MS = 5 * 60 * 1000;

export function isValidId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= 1 &&
    value.length <= 128 &&
    /^[a-zA-Z0-9_-]+$/.test(value)
  );
}

export function isSafeExternalHttpUrl(rawUrl: unknown): rawUrl is string {
  if (typeof rawUrl !== 'string' || rawUrl.length < 8 || rawUrl.length > 1000) {
    return false;
  }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function cleanupExpiredState(): void {
  const now = Date.now();
  for (const [id, session] of pendingSessions.entries()) {
    if (now > session.expiresAt) {
      pendingSessions.delete(id);
    }
  }
  if (usedTransactionIds.size > 10000) {
    usedTransactionIds.clear();
  }
  if (redeemedTokenJtis.size > 10000) {
    redeemedTokenJtis.clear();
  }
}

function signPayload(payloadBase64: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(payloadBase64).digest('base64url');
}

export function createAdSession(input: {
  dramaId: string;
  episodeId: string;
  campaignId: string;
  provider: string;
  campaignIdentifier: string;
  destinationUrl: string;
  viewerKey: string;
}): RewardedAdSession {
  cleanupExpiredState();
  const now = Date.now();
  const sessionId = crypto.randomUUID();
  const nonce = crypto.randomBytes(16).toString('hex');

  const session: RewardedAdSession = {
    sessionId,
    nonce,
    dramaId: input.dramaId,
    episodeId: input.episodeId,
    campaignId: input.campaignId,
    provider: input.provider,
    campaignIdentifier: input.campaignIdentifier,
    destinationUrl: input.destinationUrl,
    viewerKey: input.viewerKey,
    status: 'pending',
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
  };

  pendingSessions.set(sessionId, session);
  return session;
}

export function getAdSessionStatus(sessionId: string, viewerKey: string): {
  found: boolean;
  status?: 'pending' | 'verified' | 'expired';
  unlockToken?: string;
  verifiedProvider?: string;
} {
  cleanupExpiredState();
  const session = pendingSessions.get(sessionId);
  if (!session) {
    return { found: false };
  }
  if (session.viewerKey !== viewerKey) {
    return { found: false };
  }
  if (Date.now() > session.expiresAt && session.status !== 'verified') {
    session.status = 'expired';
  }
  return {
    found: true,
    status: session.status,
    unlockToken: session.status === 'verified' ? session.unlockToken : undefined,
    verifiedProvider: session.provider,
  };
}

export function mintUnlockToken(session: RewardedAdSession): string {
  const now = Date.now();
  const claims: UnlockTokenClaims = {
    jti: crypto.randomBytes(16).toString('hex'),
    sessionId: session.sessionId,
    dramaId: session.dramaId,
    episodeId: session.episodeId,
    campaignId: session.campaignId,
    viewerKey: session.viewerKey,
    verifiedProvider: session.provider,
    iat: now,
    exp: now + UNLOCK_TOKEN_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(claims), 'utf-8').toString('base64url');
  const sig = signPayload(encoded, UNLOCK_TOKEN_SECRET);
  return `${encoded}.${sig}`;
}

export interface ProviderCallbackPayload {
  sessionId: string;
  nonce: string;
  transactionId: string;
  timestamp: number;
  signature: string;
}

export function verifyProviderCallback(
  provider: string,
  payload: ProviderCallbackPayload,
): { ok: boolean; statusCode: number; error?: string; unlockToken?: string } {
  cleanupExpiredState();
  const webhookSecret = process.env.AD_WEBHOOK_SECRET;
  if (!webhookSecret || webhookSecret.trim().length < 16) {
    return {
      ok: false,
      statusCode: 503,
      error:
        'Rewarded ad callback verification is unavailable until AD_WEBHOOK_SECRET (min 16 chars) is configured on the server.',
    };
  }

  const session = pendingSessions.get(payload.sessionId);
  if (!session) {
    return { ok: false, statusCode: 404, error: 'Ad session not found or expired.' };
  }

  if (session.status === 'verified') {
    return { ok: false, statusCode: 409, error: 'Ad session already completed.' };
  }

  if (Date.now() > session.expiresAt) {
    session.status = 'expired';
    return { ok: false, statusCode: 410, error: 'Ad session expired.' };
  }

  if (Math.abs(Date.now() - payload.timestamp) > CALLBACK_MAX_SKEW_MS) {
    return { ok: false, statusCode: 400, error: 'Callback timestamp outside allowed clock skew.' };
  }

  if (session.nonce !== payload.nonce) {
    return { ok: false, statusCode: 403, error: 'Invalid session nonce.' };
  }

  const txKey = `${provider}:${payload.transactionId}`;
  if (usedTransactionIds.has(txKey)) {
    return { ok: false, statusCode: 409, error: 'Replay detected: transactionId already used.' };
  }

  const canonical = `${provider}|${payload.sessionId}|${payload.nonce}|${payload.transactionId}|${payload.timestamp}`;
  const expectedSig = crypto
    .createHmac('sha256', webhookSecret)
    .update(canonical)
    .digest('hex');

  const providedBuf = Buffer.from(payload.signature, 'utf-8');
  const expectedBuf = Buffer.from(expectedSig, 'utf-8');
  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return { ok: false, statusCode: 403, error: 'Invalid provider HMAC signature.' };
  }

  usedTransactionIds.add(txKey);
  session.status = 'verified';
  session.verifiedTransactionId = payload.transactionId;
  session.unlockToken = mintUnlockToken(session);

  return {
    ok: true,
    statusCode: 200,
    unlockToken: session.unlockToken,
  };
}

export function redeemUnlockToken(
  token: string,
  dramaId: string,
  episodeId: string,
  viewerKey: string,
): { ok: boolean; error?: string; claims?: UnlockTokenClaims } {
  cleanupExpiredState();
  const parts = token.split('.');
  if (parts.length !== 2) {
    return { ok: false, error: 'Malformed unlock token.' };
  }
  const [encoded, providedSig] = parts;
  const expectedSig = signPayload(encoded, UNLOCK_TOKEN_SECRET);

  const a = Buffer.from(providedSig, 'utf-8');
  const b = Buffer.from(expectedSig, 'utf-8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, error: 'Invalid unlock token signature.' };
  }

  let claims: UnlockTokenClaims;
  try {
    claims = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf-8')) as UnlockTokenClaims;
  } catch {
    return { ok: false, error: 'Corrupt unlock token payload.' };
  }

  if (Date.now() > claims.exp) {
    return { ok: false, error: 'Unlock token has expired.' };
  }

  if (claims.dramaId !== dramaId || claims.episodeId !== episodeId) {
    return { ok: false, error: 'Unlock token does not match requested episode.' };
  }

  if (claims.viewerKey !== viewerKey) {
    return { ok: false, error: 'Unlock token is bound to a different viewer session.' };
  }

  if (redeemedTokenJtis.has(claims.jti)) {
    return { ok: false, error: 'Replay detected: unlock token has already been redeemed.' };
  }

  redeemedTokenJtis.add(claims.jti);
  return { ok: true, claims };
}

export interface DirectVisitTokenClaims {
  kind: 'direct_visit';
  jti: string;
  dramaId: string;
  episodeId: string;
  viewerKey: string;
  captchaA: number;
  captchaB: number;
  iat: number;
  exp: number;
}

const DIRECT_VISIT_TTL_MS = 10 * 60 * 1000;
const DIRECT_VISIT_MIN_WAIT_MS = 14000;

export function createDirectAdVisitToken(input: {
  dramaId: string;
  episodeId: string;
  viewerKey: string;
}): {
  visitToken: string;
  minWaitSeconds: number;
  expiresAt: number;
  captcha: { a: number; b: number };
} {
  cleanupExpiredState();
  const now = Date.now();
  const captchaA = crypto.randomInt(2, 20);
  const captchaB = crypto.randomInt(2, 20);
  const claims: DirectVisitTokenClaims = {
    kind: 'direct_visit',
    jti: crypto.randomBytes(16).toString('hex'),
    dramaId: input.dramaId,
    episodeId: input.episodeId,
    viewerKey: input.viewerKey,
    captchaA,
    captchaB,
    iat: now,
    exp: now + DIRECT_VISIT_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(claims), 'utf-8').toString('base64url');
  const sig = signPayload(encoded, UNLOCK_TOKEN_SECRET);
  return {
    visitToken: `${encoded}.${sig}`,
    minWaitSeconds: 15,
    expiresAt: claims.exp,
    captcha: { a: captchaA, b: captchaB },
  };
}

export function completeDirectAdVisit(
  visitToken: string,
  dramaId: string,
  episodeId: string,
  viewerKey: string,
  captchaAnswer?: unknown,
): {
  ok: boolean;
  statusCode: number;
  error?: string;
  remainingMs?: number;
  captchaInvalid?: boolean;
  tokenJti?: string;
} {
  cleanupExpiredState();
  const parts = visitToken.split('.');
  if (parts.length !== 2) {
    return { ok: false, statusCode: 400, error: 'Malformed ad visit token.' };
  }
  const [encoded, providedSig] = parts;
  const expectedSig = signPayload(encoded, UNLOCK_TOKEN_SECRET);
  const a = Buffer.from(providedSig, 'utf-8');
  const b = Buffer.from(expectedSig, 'utf-8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, statusCode: 403, error: 'Invalid ad visit token signature.' };
  }

  let claims: DirectVisitTokenClaims;
  try {
    claims = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf-8')) as DirectVisitTokenClaims;
  } catch {
    return { ok: false, statusCode: 400, error: 'Corrupt ad visit token.' };
  }

  if (claims.kind !== 'direct_visit') {
    return { ok: false, statusCode: 403, error: 'Invalid ad visit token type.' };
  }
  if (Date.now() > claims.exp) {
    return { ok: false, statusCode: 410, error: 'Ad visit session expired. Please reopen the episode.' };
  }
  if (claims.dramaId !== dramaId || claims.episodeId !== episodeId) {
    return { ok: false, statusCode: 403, error: 'Ad visit token does not match this episode.' };
  }
  if (claims.viewerKey !== viewerKey) {
    return { ok: false, statusCode: 403, error: 'Ad visit token belongs to a different viewer session.' };
  }
  if (redeemedTokenJtis.has(claims.jti)) {
    return { ok: false, statusCode: 409, error: 'This ad visit token has already been redeemed.' };
  }

  const elapsed = Date.now() - claims.iat;
  if (elapsed < DIRECT_VISIT_MIN_WAIT_MS) {
    return {
      ok: false,
      statusCode: 425,
      remainingMs: DIRECT_VISIT_MIN_WAIT_MS - elapsed,
      error: 'Please view the sponsored ad page for the full 15 seconds before solving the captcha.',
    };
  }

  const parsedAnswer =
    typeof captchaAnswer === 'number'
      ? captchaAnswer
      : typeof captchaAnswer === 'string' && captchaAnswer.trim() !== ''
        ? Number(captchaAnswer.trim())
        : NaN;

  if (
    !Number.isInteger(parsedAnswer) ||
    parsedAnswer !== claims.captchaA + claims.captchaB
  ) {
    return {
      ok: false,
      statusCode: 400,
      captchaInvalid: true,
      error: 'Incorrect sum answer. Please solve the addition captcha correctly.',
    };
  }

  redeemedTokenJtis.add(claims.jti);
  return {
    ok: true,
    statusCode: 200,
    tokenJti: claims.jti,
  };
}

export function getAdIntegrationDiagnostics() {
  const secretConfigured = Boolean(
    process.env.AD_WEBHOOK_SECRET && process.env.AD_WEBHOOK_SECRET.trim().length >= 16,
  );
  return {
    webhookSecretConfigured: secretConfigured,
    activePendingSessions: pendingSessions.size,
    redeemedUnlockCount: redeemedTokenJtis.size,
    callbackRouteTemplate: '/api/ads/callback/:provider',
    signatureAlgorithm: 'HMAC-SHA256',
    canonicalFormat: '{provider}|{sessionId}|{nonce}|{transactionId}|{timestamp}',
  };
}
