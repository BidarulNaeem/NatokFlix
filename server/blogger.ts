import dns from 'node:dns/promises';
import net from 'node:net';

export type BloggerPlayerMode = 'post_iframe' | 'external_link';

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
const DISALLOWED_BLOGGER_HOSTS = new Set([
  'blogspot.com',
  'www.blogspot.com',
  'blogger.com',
  'www.blogger.com',
]);
const MAX_HTML_BYTES = 256 * 1024;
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
    .filter(
      (d) =>
        /^[a-z0-9*.-]+$/.test(d) &&
        d.includes('.') &&
        !d.endsWith('.local') &&
        !d.endsWith('.internal'),
    );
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
      error:
        'Enter a valid HTTPS Blogger post URL (e.g., https://viralhubbd24.blogspot.com/2026/12/youtube-video-player.html).',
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
      error: `Host "${host}" is not an allowed Blogger domain. Use a *.blogspot.com post URL or configure BLOGGER_ALLOWED_DOMAINS for custom Blogger domains.`,
    };
  }

  if (!parsed.pathname || parsed.pathname === '/' || parsed.pathname.length < 2) {
    return {
      ok: false,
      error:
        'Enter an individual Blogger post URL (for example: https://viralhubbd24.blogspot.com/2026/12/youtube-video-player.html), not the blog homepage.',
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

export function areHeadersPermittingFraming(headers: Headers): {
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

function hasFrameBustingScript(html: string): boolean {
  return (
    /\btop\.location\s*(?:\.href\s*)?=/i.test(html) ||
    /\bparent\.location\s*(?:\.href\s*)?=/i.test(html)
  );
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
        return {
          ok: true,
          mode: 'external_link',
          postUrl: validated.url,
          provider: 'Blogger',
          reason: 'Unable to verify public Blogger host connectivity right now.',
        };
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
          return {
            ok: true,
            mode: 'external_link',
            postUrl: validated.url,
            provider: 'Blogger',
            reason: 'Blogger post redirected outside allowed Blogger domains.',
          };
        }
        currentUrl = revalidated.url;
        continue;
      }

      finalResponse = res;
      break;
    } catch {
      return {
        ok: true,
        mode: 'external_link',
        postUrl: validated.url,
        provider: 'Blogger',
        reason: 'Could not reach the Blogger post right now. Open it directly on Blogger.',
      };
    } finally {
      clearTimeout(timer);
    }
  }

  if (!finalResponse || !finalResponse.ok) {
    return {
      ok: true,
      mode: 'external_link',
      postUrl: validated.url,
      provider: 'Blogger',
      reason: finalResponse
        ? `Blogger post returned HTTP ${finalResponse.status}.`
        : 'Unable to inspect the Blogger post right now.',
    };
  }

  const framingCheck = areHeadersPermittingFraming(finalResponse.headers);
  if (!framingCheck.allowed) {
    await finalResponse.body?.cancel().catch(() => {});
    const blockedResult: BloggerPlayerResolution = {
      ok: true,
      mode: 'external_link',
      postUrl: validated.url,
      provider: 'Blogger',
      reason: framingCheck.reason,
    };
    if (!options?.bypassCache) {
      setResolutionCache(validated.url, blockedResult);
    }
    return blockedResult;
  }

  const contentType = (finalResponse.headers.get('content-type') || '').toLowerCase();
  if (contentType && !contentType.includes('text/html') && !contentType.includes('application/xhtml')) {
    await finalResponse.body?.cancel().catch(() => {});
    return {
      ok: true,
      mode: 'external_link',
      postUrl: validated.url,
      provider: 'Blogger',
      reason: 'The Blogger URL did not return an HTML post page.',
    };
  }

  const html = await readHtmlWithLimit(finalResponse, MAX_HTML_BYTES);
  if (hasFrameBustingScript(html)) {
    const bustedResult: BloggerPlayerResolution = {
      ok: true,
      mode: 'external_link',
      postUrl: validated.url,
      provider: 'Blogger',
      reason: 'This Blogger page prevents inline iframe framing.',
    };
    if (!options?.bypassCache) {
      setResolutionCache(validated.url, bustedResult);
    }
    return bustedResult;
  }

  // Embed the complete original Blogger post URL directly without modifying or substituting URLs
  const resolved: BloggerPlayerResolution = {
    ok: true,
    mode: 'post_iframe',
    postUrl: validated.url,
    playerUrl: validated.url,
    provider: validated.host,
  };

  if (!options?.bypassCache) {
    setResolutionCache(validated.url, resolved);
  }
  return resolved;
}
