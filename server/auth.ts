import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import type { NextFunction, Request, Response } from 'express';

// --- Optional Viewer Auth (lazy-loaded only when a Bearer token is supplied) ---

export interface AuthenticatedUser {
  uid: string;
  email: string | null;
  emailVerified: boolean;
}

export interface AdminSessionClaims {
  username: string;
  role: string;
  sid: string;
  sv: number;
  iat: number;
  exp: number;
}

export interface AuthenticatedRequest extends Request {
  authUser?: AuthenticatedUser;
  adminSession?: AdminSessionClaims;
}

function getFirebaseProjectId(): string {
  const fromEnv = cleanEnvValue(process.env.FIREBASE_PROJECT_ID);
  if (fromEnv) return fromEnv;

  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as { projectId?: string };
      if (parsed.projectId) return parsed.projectId;
    }
  } catch {
    // Fall back to default project ID
  }
  return 'gen-lang-client-0305117909';
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return null;
  }
  const token = header.slice(7).trim();
  return token.length > 0 ? token : null;
}

export async function verifyOptionalAuth(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  const token = extractBearerToken(req);
  if (!token) {
    next();
    return;
  }
  try {
    const [{ getApp, getApps, initializeApp }, { getAuth }] = await Promise.all([
      import('firebase-admin/app'),
      import('firebase-admin/auth'),
    ]);
    const adminApp = getApps().length
      ? getApp()
      : initializeApp({ projectId: getFirebaseProjectId() });
    const decoded = await getAuth(adminApp).verifyIdToken(token);
    req.authUser = {
      uid: decoded.uid,
      email: typeof decoded.email === 'string' ? decoded.email : null,
      emailVerified: decoded.email_verified === true,
    };
  } catch {
    // Ignore invalid optional token
  }
  next();
}

// --- Dedicated Server-Side Admin Username/Password Auth & HTTP-Only Cookie Sessions ---

export interface StoredAdminAuth {
  username: string;
  passwordHash: string;
  role: 'super_admin';
  sessionVersion: number;
  createdAt: string;
  updatedAt: string;
}

export const IS_SERVERLESS = Boolean(
  process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME,
);
const DATA_DIR = IS_SERVERLESS
  ? path.join(os.tmpdir(), 'natokflix-data')
  : path.resolve(process.cwd(), 'server', 'data');
const ADMIN_AUTH_FILE = path.join(DATA_DIR, 'admin-auth.json');
const SESSION_COOKIE_NAME = 'natokflix_admin_session';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const BCRYPT_ROUNDS = 12;

export function cleanEnvValue(raw: string | undefined): string {
  if (!raw) return '';
  let val = raw.trim();
  if (
    val.length >= 2 &&
    ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'")))
  ) {
    val = val.slice(1, -1).trim();
  }
  return val;
}

const SESSION_SIGNING_SECRET =
  cleanEnvValue(process.env.ADMIN_SESSION_SECRET) || crypto.randomBytes(32).toString('hex');

const revokedSessionIds = new Set<string>();
let memoryAdminOverride: StoredAdminAuth | null = null;

interface LoginAttemptRecord {
  failedCount: number;
  firstFailedAt: number;
  lockedUntil: number;
}

const loginAttempts = new Map<string, LoginAttemptRecord>();
const MAX_FAILED_ATTEMPTS = 5;
const ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000;

function isBcryptHash(value: string): boolean {
  return /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(value);
}

function parseStoredAdmin(raw: string): StoredAdminAuth | null {
  try {
    const parsed = JSON.parse(raw) as Partial<StoredAdminAuth>;
    if (
      typeof parsed.username === 'string' &&
      parsed.username.length > 0 &&
      typeof parsed.passwordHash === 'string' &&
      isBcryptHash(parsed.passwordHash) &&
      typeof parsed.sessionVersion === 'number'
    ) {
      return {
        username: parsed.username,
        passwordHash: parsed.passwordHash,
        role: 'super_admin',
        sessionVersion: parsed.sessionVersion,
        createdAt: parsed.createdAt || new Date().toISOString(),
        updatedAt: parsed.updatedAt || new Date().toISOString(),
      };
    }
  } catch {
    return null;
  }
  return null;
}

export function loadOrBootstrapAdminRecord(): StoredAdminAuth | null {
  if (memoryAdminOverride) {
    return memoryAdminOverride;
  }

  try {
    if (fs.existsSync(ADMIN_AUTH_FILE)) {
      const parsed = parseStoredAdmin(fs.readFileSync(ADMIN_AUTH_FILE, 'utf-8'));
      if (parsed) {
        return parsed;
      }
    }
  } catch {
    // Ignore read errors and fall back to environment variables
  }

  const envUser = cleanEnvValue(process.env.ADMIN_USERNAME);
  const envHash = cleanEnvValue(process.env.ADMIN_PASSWORD_HASH);
  if (envUser && envHash && isBcryptHash(envHash)) {
    const now = new Date().toISOString();
    const record: StoredAdminAuth = {
      username: envUser,
      passwordHash: envHash,
      role: 'super_admin',
      sessionVersion: 1,
      createdAt: now,
      updatedAt: now,
    };
    if (!IS_SERVERLESS) {
      try {
        fs.mkdirSync(DATA_DIR, { recursive: true });
        fs.writeFileSync(ADMIN_AUTH_FILE, JSON.stringify(record, null, 2), { mode: 0o600 });
      } catch {
        // Ignore write failure on read-only disks
      }
    }
    return record;
  }

  return null;
}

export function isAdminConfigured(): boolean {
  return Boolean(loadOrBootstrapAdminRecord());
}

export function getAuthDiagnostics(): {
  adminConfigured: boolean;
  sessionSecretConfigured: boolean;
  bcryptHashValid: boolean;
} {
  const record = loadOrBootstrapAdminRecord();
  return {
    adminConfigured: Boolean(record),
    sessionSecretConfigured: Boolean(cleanEnvValue(process.env.ADMIN_SESSION_SECRET)),
    bcryptHashValid: Boolean(record && isBcryptHash(record.passwordHash)),
  };
}

function saveAdminRecord(record: StoredAdminAuth): boolean {
  memoryAdminOverride = record;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(ADMIN_AUTH_FILE, JSON.stringify(record, null, 2), { mode: 0o600 });
    return true;
  } catch {
    return false;
  }
}

function constantTimeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf-8');
  const bufB = Buffer.from(b, 'utf-8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function checkLoginRateLimit(ip: string): { allowed: boolean; retryAfterSeconds: number } {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry) {
    return { allowed: true, retryAfterSeconds: 0 };
  }
  if (entry.lockedUntil > now) {
    return {
      allowed: false,
      retryAfterSeconds: Math.ceil((entry.lockedUntil - now) / 1000),
    };
  }
  if (now - entry.firstFailedAt > ATTEMPT_WINDOW_MS) {
    loginAttempts.delete(ip);
    return { allowed: true, retryAfterSeconds: 0 };
  }
  return { allowed: true, retryAfterSeconds: 0 };
}

export function recordFailedLogin(ip: string): { locked: boolean; retryAfterSeconds: number } {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now - entry.firstFailedAt > ATTEMPT_WINDOW_MS) {
    loginAttempts.set(ip, {
      failedCount: 1,
      firstFailedAt: now,
      lockedUntil: 0,
    });
    return { locked: false, retryAfterSeconds: 0 };
  }
  const nextCount = entry.failedCount + 1;
  const lockedUntil = nextCount >= MAX_FAILED_ATTEMPTS ? now + LOCKOUT_DURATION_MS : 0;
  loginAttempts.set(ip, {
    failedCount: nextCount,
    firstFailedAt: entry.firstFailedAt,
    lockedUntil,
  });
  return {
    locked: lockedUntil > 0,
    retryAfterSeconds: lockedUntil > 0 ? Math.ceil(LOCKOUT_DURATION_MS / 1000) : 0,
  };
}

export function clearFailedLogins(ip: string): void {
  loginAttempts.delete(ip);
}

export async function verifyAdminCredentials(
  username: string,
  password: string,
): Promise<{ ok: boolean; misconfigured?: boolean; record?: StoredAdminAuth; error?: string }> {
  const record = loadOrBootstrapAdminRecord();
  if (!record) {
    return {
      ok: false,
      misconfigured: true,
      error:
        'Administrator credentials are not configured on the server. Set ADMIN_USERNAME and a valid bcrypt ADMIN_PASSWORD_HASH in environment variables.',
    };
  }

  const userMatches = constantTimeStringEqual(username.trim(), record.username);
  // Always run bcrypt compare even when username mismatches to reduce timing leaks
  const passMatches = await bcrypt.compare(password, record.passwordHash);

  if (!userMatches || !passMatches) {
    return { ok: false, error: 'Invalid username or password.' };
  }

  return { ok: true, record };
}

export async function changeAdminPassword(
  currentPassword: string,
  newPassword: string,
): Promise<{ ok: boolean; error?: string; persistedToDisk?: boolean }> {
  const record = loadOrBootstrapAdminRecord();
  if (!record) {
    return { ok: false, error: 'Administrator account configuration not found.' };
  }

  const currentValid = await bcrypt.compare(currentPassword, record.passwordHash);
  if (!currentValid) {
    return { ok: false, error: 'Current password is incorrect.' };
  }

  if (newPassword.length < 8 || newPassword.length > 128) {
    return { ok: false, error: 'New password must be between 8 and 128 characters.' };
  }

  const sameAsCurrent = await bcrypt.compare(newPassword, record.passwordHash);
  if (sameAsCurrent) {
    return { ok: false, error: 'New password must be different from your current password.' };
  }

  const newHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
  const updated: StoredAdminAuth = {
    ...record,
    passwordHash: newHash,
    sessionVersion: record.sessionVersion + 1,
    updatedAt: new Date().toISOString(),
  };

  const persistedToDisk = saveAdminRecord(updated);
  return { ok: true, persistedToDisk };
}

function signSessionToken(claims: AdminSessionClaims): string {
  const encoded = Buffer.from(JSON.stringify(claims), 'utf-8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SIGNING_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

function verifySessionToken(token: string): AdminSessionClaims | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SIGNING_SECRET)
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf-8');
  const expectedBuf = Buffer.from(expectedSig, 'utf-8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const claims = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf-8'),
    ) as AdminSessionClaims;
    if (!claims || typeof claims.exp !== 'number' || Date.now() > claims.exp) {
      return null;
    }
    if (revokedSessionIds.has(claims.sid)) {
      return null;
    }
    const record = loadOrBootstrapAdminRecord();
    if (!record || claims.sv !== record.sessionVersion || claims.username !== record.username) {
      return null;
    }
    return claims;
  } catch {
    return null;
  }
}

function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  if (!header) return {};
  const result: Record<string, string> = {};
  for (const part of header.split(';')) {
    const eqIndex = part.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = part.slice(0, eqIndex).trim();
    const val = part.slice(eqIndex + 1).trim();
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

function isHttpsRequest(req: Request): boolean {
  const fwdProto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  return (
    req.secure ||
    fwdProto.includes('https') ||
    Boolean(process.env.VERCEL) ||
    process.env.NODE_ENV === 'production'
  );
}

export function issueAdminSessionCookie(
  req: Request,
  res: Response,
  record: StoredAdminAuth,
): AdminSessionClaims {
  const now = Date.now();
  const claims: AdminSessionClaims = {
    username: record.username,
    role: record.role,
    sid: crypto.randomUUID(),
    sv: record.sessionVersion,
    iat: now,
    exp: now + SESSION_TTL_MS,
  };
  const token = signSessionToken(claims);
  const https = isHttpsRequest(req);

  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    path: '/',
    maxAge: SESSION_TTL_MS,
    secure: https,
    sameSite: https ? 'none' : 'lax',
    ...(https ? { partitioned: true } : {}),
  });

  return claims;
}

export function clearAdminSessionCookie(req: Request, res: Response): void {
  const https = isHttpsRequest(req);
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    path: '/',
    secure: https,
    sameSite: https ? 'none' : 'lax',
    ...(https ? { partitioned: true } : {}),
  });
}

export function revokeAdminSessionById(sid: string): void {
  revokedSessionIds.add(sid);
  if (revokedSessionIds.size > 5000) {
    revokedSessionIds.clear();
  }
}

function verifyCsrfOrigin(req: Request): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return true;
  }
  if (req.headers['x-requested-with'] === 'XMLHttpRequest') {
    return true;
  }
  const origin = req.headers.origin;
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '');
  if (!origin || !host) {
    return false;
  }
  try {
    const parsedOrigin = new URL(origin);
    return parsedOrigin.host === host;
  } catch {
    return false;
  }
}

export function getAdminSessionFromRequest(req: Request): AdminSessionClaims | null {
  const cookies = parseCookies(req);
  const token = cookies[SESSION_COOKIE_NAME];
  if (!token) return null;
  return verifySessionToken(token);
}

export function requireAdminSession(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): void {
  if (!verifyCsrfOrigin(req)) {
    res.status(403).json({ error: 'CSRF validation failed.' });
    return;
  }
  const claims = getAdminSessionFromRequest(req);
  if (!claims) {
    res.status(401).json({ error: 'Administrator authentication required.' });
    return;
  }
  req.adminSession = claims;
  next();
}
