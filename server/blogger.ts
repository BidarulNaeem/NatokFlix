import dns from 'node:dns/promises';
import net from 'node:net';
import { sanitizeEmbedInput } from './embedSanitizer.js';

export type BloggerPlayerMode = 'video_iframe' | 'post_iframe' | 'external_link';

export interface BloggerUrlValidationOk {
  ok: true;
  url: string;
  host: string;
}

export interface BloggerUrlValidationError {
  ok: false;
  error: string;
}

export interface BloggerPlayerResolution {
  ok: true;
  mode: BloggerPlayerMode;
  postUrl: string;
  playerUrl?: string;
  provider: string;
  reason?: string;
}

const BLOGSPOT_SUBDOMAIN_REGEX =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.blogspot\.[a-z]{2,6}(?:\.[a-z]{2,3})?$/i;
const DISALLOWED_BLOGGER_HOSTS = new Set(['blogspot.com', 'www.blogspot.com', 'www.blogger.com', 'blogger.com']);
const MAX_HTML_BYTES = 512 * 1024;
const FETCH_TIMEOUT_MS = 6000;
const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

interface CacheEntry {
  expiresAt: number;
  value: BloggerPlayerResolution;
}

const resolutionCache = new Map<string, CacheEntry>();

export function getAllowedBloggerDomains(): string[] {
  return (process.env.BLOGGER_ALLOWED_DOMAINS || '')
    .split(',')
    .map((d) => d.trim().toLowerCase())
    .filter((d) => /^[a-z0-9*.-]+$/.test(d) && d.includes('.') && !d.endsWith('.local') && !d.endsWith('.internal'));
}

function matchesCustomDomainAllowlist(hostname: string, allowlist: string[]): boolean {
  const host = hostname.toLowerCase();
  return allowlist.some((pattern) => {
    if (pattern.startsWith('*.')) {
      const suffix = pattern.slice(2);
      return host === suffix || host.endsWith(`.${suffix}`);
    }
    return host === pattern;
  });
}

function isDisallowedHostLiteral(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost') ||
    host === '[::1]'
  ) {
    return true;
  }
  if (net.isIP(host) !== 0) {
    return true;
  }
  if (host.includes(':')) {
    return true;
  }
  return false;
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const cleaned = ip.toLowerCase();
  if (net.isIPv4(cleaned)) {
    const parts = cleaned.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(cleaned)) {
    if (cleaned === '::' || cleaned === '::1') return true;
    if (cleaned.startsWith('::ffff:')) {
      return isPrivateOrReservedIp(cleaned.slice('::ffff:'.length));
    }
    // fc00::/7 (ULA) and fe80::/10 (link-local)
    if (/^(fc|fd|fe[89ab])/i.test(cleaned)) return true;
    return false;
  }
  return true;
}

export function isAllowedBloggerHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (isDisallowedHostLiteral(host) || DISALLOWED_BLOGGER_HOSTS.has(host)) {
    return false;
  }
  if (BLOGSPOT_SUBDOMAIN_REGEX.test(host)) {
    return true;
  }
  const custom = getAllowedBloggerDomains();
  return matchesCustomDomainAllowlist(host, custom);
}

export function validateBloggerPostUrl(
  rawInput: unknown,
): BloggerUrlValidationOk | BloggerUrlValidationError {
  if (typeof rawInput !== 'string') {
    return { ok: false, error: 'Blogger post URL is required.' };
  }

  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { ok: false, error: 'Blogger post URL cannot be empty.' };
  }
  if (trimmed.length > 1000) {
    return { ok: false, error: 'Blogger post URL exceeds the 1000-character maximum.' };
  }
  if (/[<>]/.test(trimmed) || /(javascript|vbscript|data)\s*:/i.test(trimmed)) {
    return {
      ok: false,
      error: 'Paste a direct Blogger post URL (not HTML iframe code or unsafe URL schemes).',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      error: 'Enter a valid HTTPS Blogger post URL (e.g., https://yourblog.blogspot.com/2026/12/episode-01.html).',
    };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Blogger post URL must use HTTPS (https://).' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Credentials are not allowed in Blogger post URLs.' };
  }

  if (parsed.port && parsed.port !== '443') {
    return { ok: false, error: 'Custom ports are not permitted in Blogger post URLs.' };
  }

  const host = parsed.hostname.toLowerCase();
  if (!isAllowedBloggerHost(host)) {
    return {
      ok: false,
      error: `Host "${host}" is not an allowed Blogger post domain. Use a *.blogspot.com post URL or configure BLOGGER_ALLOWED_DOMAINS for custom Blogger domains.`,
    };
  }

  if (!parsed.pathname || parsed.pathname === '/' || parsed.pathname.length < 2) {
    return {
      ok: false,
      error:
        'Enter an individual Blogger post URL (for example: https://yourblog.blogspot.com/2026/12/episode-01.html), not the blog homepage.',
    };
  }

  return {
    ok: true,
    url: parsed.toString(),
    host,
  };
}

async function assertPublicDns(hostname: string): Promise<boolean> {
  try {
    const records = await dns.lookup(hostname, { all: true });
    if (!records || records.length === 0) return false;
    return records.every((rec) => !isPrivateOrReservedIp(rec.address));
  } catch {
    return false;
  }
}

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&amp;/gi, '&')
    .replace(/&#38;/g, '&')
    .replace(/&#x26;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'");
}

function normalizeBloggerVideoIframeSrc(rawSrc: string): string | null {
  const decoded = decodeHtmlEntities(rawSrc).trim();
  if (!decoded) return null;

  let candidate = decoded;
  if (candidate.startsWith('//')) {
    candidate = `https:${candidate}`;
  } else if (candidate.startsWith('/video.g')) {
    candidate = `https://www.blogger.com${candidate}`;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (host !== 'www.blogger.com' && host !== 'blogger.com') return null;
    if (parsed.pathname !== '/video.g') return null;
    const token = parsed.searchParams.get('token');
    if (!token || token.length < 4) return null;
    if (parsed.toString().length > 1000) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function areHeadersPermittingFraming(headers: Headers): {
  allowed: boolean;
  reason?: string;
} {
  const xfo = (headers.get('x-frame-options') || '').trim().toUpperCase();
  if (xfo === 'DENY' || xfo === 'SAMEORIGIN' || xfo.startsWith('ALLOW-FROM')) {
    return {
      allowed: false,
      reason: `The Blogger post specifies X-Frame-Options: ${xfo}, which forbids inline framing.`,
    };
  }

  const csp = headers.get('content-security-policy') || '';
  if (csp) {
    const directives = csp
      .split(';')
      .map((d) => d.trim())
      .filter(Boolean);
    const frameAncestors = directives.find((d) => /^frame-ancestors\b/i.test(d));
    if (frameAncestors) {
      const tokens = frameAncestors.split(/\s+/).slice(1);
      // Only allow post_iframe if wildcard '*' is explicitly present
      if (!tokens.includes('*')) {
        return {
          allowed: false,
          reason:
            'The Blogger post Content-Security-Policy (frame-ancestors) restricts inline framing.',
        };
      }
    }
  }

  return { allowed: true };
}

export function extractVideoPlayerFromBloggerHtml(
  html: string,
  postUrl: string,
  framingCheck: { allowed: boolean; reason?: string },
): BloggerPlayerResolution {
  const iframeRegex = /<iframe\b([^>]*)>/gi;
  let match: RegExpExecArray | null;
  let embeddedThirdPartyCandidate: { playerUrl: string; provider: string } | null = null;
  let inspected = 0;

  while ((match = iframeRegex.exec(html)) !== null && inspected < 40) {
    inspected += 1;
    const attrs = match[1] || '';
    const srcDouble = attrs.match(/\bsrc\s*=\s*"([^"]+)"/i);
    const srcSingle = attrs.match(/\bsrc\s*=\s*'([^']+)'/i);
    const srcUnquoted = attrs.match(/\bsrc\s*=\s*([^\s"'=<>`]+)/i);
    const rawSrc = (srcDouble?.[1] || srcSingle?.[1] || srcUnquoted?.[1] || '').trim();
    if (!rawSrc) continue;

    const bloggerVideoUrl = normalizeBloggerVideoIframeSrc(rawSrc);
    if (bloggerVideoUrl) {
      return {
        ok: true,
        mode: 'video_iframe',
        postUrl,
        playerUrl: bloggerVideoUrl,
        provider: 'Blogger Video',
      };
    }

    if (!embeddedThirdPartyCandidate) {
      const decodedSrc = decodeHtmlEntities(rawSrc);
      const normalizedSrc = decodedSrc.startsWith('//') ? `https:${decodedSrc}` : decodedSrc;
      const sanitized = sanitizeEmbedInput(normalizedSrc);
      if (sanitized.ok) {
        embeddedThirdPartyCandidate = {
          playerUrl: sanitized.embedUrl,
          provider: sanitized.embedProvider,
        };
      }
    }
  }

  if (embeddedThirdPartyCandidate) {
    return {
      ok: true,
      mode: 'video_iframe',
      postUrl,
      playerUrl: embeddedThirdPartyCandidate.playerUrl,
      provider: embeddedThirdPartyCandidate.provider,
    };
  }

  if (framingCheck.allowed) {
    return {
      ok: true,
      mode: 'post_iframe',
      postUrl,
      playerUrl: postUrl,
      provider: 'Blogger Post',
      reason:
        'No standalone video-only embed was found on the Blogger post. Showing the Blogger post preview cleanly inside the player.',
    };
  }

  return {
    ok: true,
    mode: 'external_link',
    postUrl,
    provider: 'Blogger',
    reason:
      framingCheck.reason ||
      'This Blogger post cannot be framed inline without bypassing browser security policies.',
  };
}

async function readHtmlWithLimit(response: globalThis.Response, maxBytes: number): Promise<string> {
  if (!response.body) {
    return (await response.text()).slice(0, maxBytes);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      const remaining = maxBytes - total;
      const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
      chunks.push(slice);
      total += slice.byteLength;
      if (total >= maxBytes) break;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }

  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf-8');
}

function setResolutionCache(key: string, value: BloggerPlayerResolution): void {
  if (resolutionCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = resolutionCache.keys().next().value;
    if (oldestKey) resolutionCache.delete(oldestKey);
  }
  resolutionCache.set(key, {
    expiresAt: Date.now() + CACHE_TTL_MS,
    value,
  });
}

export async function resolveBloggerPostPlayer(
  rawUrl: unknown,
  options?: {
    fetchImpl?: typeof fetch;
    skipDnsCheck?: boolean;
    bypassCache?: boolean;
  },
): Promise<BloggerPlayerResolution | BloggerUrlValidationError> {
  const validated = validateBloggerPostUrl(rawUrl);
  if (!validated.ok) {
    return validated;
  }

  if (!options?.bypassCache) {
    const cached = resolutionCache.get(validated.url);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }
  }

  const fetchFn = options?.fetchImpl || fetch;
  let currentUrl = validated.url;
  let finalResponse: globalThis.Response | null = null;

  for (let hop = 0; hop <= 3; hop += 1) {
    const parsedHop = new URL(currentUrl);
    if (!options?.skipDnsCheck) {
      const publicDns = await assertPublicDns(parsedHop.hostname);
      if (!publicDns) {
        const fallback: BloggerPlayerResolution = {
          ok: true,
          mode: 'external_link',
          postUrl: validated.url,
          provider: 'Blogger',
          reason: 'Unable to verify public Blogger host connectivity right now.',
        };
        return fallback;
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetchFn(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'NatokFlix-Player-Resolver/1.0',
          Accept: 'text/html,application/xhtml+xml',
        },
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        await res.body?.cancel().catch(() => {});
        if (!location || hop === 3) {
          break;
        }
        let nextParsed: URL;
        try {
          nextParsed = new URL(location, currentUrl);
        } catch {
          break;
        }
        const revalidated = validateBloggerPostUrl(nextParsed.toString());
        if (!revalidated.ok) {
          const blockedRedirect: BloggerPlayerResolution = {
            ok: true,
            mode: 'external_link',
            postUrl: validated.url,
            provider: 'Blogger',
            reason: 'Blogger post redirected outside allowed Blogger domains.',
          };
          return blockedRedirect;
        }
        currentUrl = revalidated.url;
        continue;
      }

      finalResponse = res;
      break;
    } catch {
      const fallback: BloggerPlayerResolution = {
        ok: true,
        mode: 'external_link',
        postUrl: validated.url,
        provider: 'Blogger',
        reason: 'Could not reach the Blogger post to extract a standalone video embed.',
      };
      return fallback;
    } finally {
      clearTimeout(timer);
    }
  }

  if (!finalResponse || !finalResponse.ok) {
    const fallback: BloggerPlayerResolution = {
      ok: true,
      mode: 'external_link',
      postUrl: validated.url,
      provider: 'Blogger',
      reason: finalResponse
        ? `Blogger post returned HTTP ${finalResponse.status}.`
        : 'Unable to inspect the Blogger post right now.',
    };
    return fallback;
  }

  const framingCheck = areHeadersPermittingFraming(finalResponse.headers);
  const contentType = (finalResponse.headers.get('content-type') || '').toLowerCase();
  if (contentType && !contentType.includes('text/html') && !contentType.includes('application/xhtml')) {
    await finalResponse.body?.cancel().catch(() => {});
    const fallback: BloggerPlayerResolution = {
      ok: true,
      mode: 'external_link',
      postUrl: validated.url,
      provider: 'Blogger',
      reason: 'The Blogger URL did not return an HTML post page.',
    };
    return fallback;
  }

  const html = await readHtmlWithLimit(finalResponse, MAX_HTML_BYTES);
  const resolved = extractVideoPlayerFromBloggerHtml(html, validated.url, framingCheck);

  if (!options?.bypassCache) {
    setResolutionCache(validated.url, resolved);
  }
  return resolved;
}
