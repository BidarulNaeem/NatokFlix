export const SCHEMA_LIMITS = {
  ID_MAX: 128,
  ID_PATTERN: /^[a-zA-Z0-9_-]+$/,
  SLUG_MAX: 140,
  SLUG_PATTERN: /^[a-z0-9-]+$/,
  TITLE_MAX: 140,
  EPISODE_TITLE_MAX: 160,
  DESCRIPTION_MAX: 2500,
  EPISODE_DESC_MAX: 1500,
  CATEGORY_MAX: 60,
  URL_MAX: 1000,
  EMBED_CODE_MAX: 4000,
  YOUTUBE_URL_MAX: 500,
  CAMPAIGN_NAME_MAX: 120,
  PROVIDER_MAX: 60,
  CAMPAIGN_ID_MAX: 120,
  SITE_NAME_MAX: 80,
  SEO_TITLE_MAX: 120,
  SEO_DESC_MAX: 320,
  CATEGORIES_MAX_COUNT: 25,
};

export const DEFAULT_ALLOWED_EMBED_DOMAINS = [
  'youtube.com',
  'www.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
  'youtu.be',
  'player.vimeo.com',
  'vimeo.com',
  'dailymotion.com',
  'www.dailymotion.com',
  'geo.dailymotion.com',
  'drive.google.com',
  'streamable.com',
  'iframe.mediadelivery.net',
  'player.twitch.tv',
  'www.loom.com',
  'loom.com',
  'fast.wistia.net',
  'fast.wistia.com',
  'rumble.com',
  'odysee.com',
  'ok.ru',
  'vk.com',
  'bitchute.com',
  'www.bitchute.com',
  'play.vidyard.com',
  'iframe.videodelivery.net',
  'stream.mux.com',
];

export function isValidId(value: string): boolean {
  return value.length >= 1 && value.length <= SCHEMA_LIMITS.ID_MAX && SCHEMA_LIMITS.ID_PATTERN.test(value);
}

export function isValidSlug(value: string): boolean {
  return value.length >= 1 && value.length <= SCHEMA_LIMITS.SLUG_MAX && SCHEMA_LIMITS.SLUG_PATTERN.test(value);
}

export function slugify(text: string): string {
  const base = text
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SCHEMA_LIMITS.SLUG_MAX);
  return base || `drama-${Date.now()}`;
}

export function isSafeHttpOrAssetUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > SCHEMA_LIMITS.URL_MAX) {
    return false;
  }
  if (trimmed.startsWith('/src/assets/') || trimmed.startsWith('/uploads/')) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function isSafeExternalHttpUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > SCHEMA_LIMITS.URL_MAX) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function extractYouTubeVideoId(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    let candidate: string | null = null;

    if (host === 'youtu.be' || host === 'www.youtu.be') {
      candidate = parsed.pathname.split('/').filter(Boolean)[0] || null;
    } else if (
      host === 'youtube.com' ||
      host === 'www.youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'youtube-nocookie.com' ||
      host === 'www.youtube-nocookie.com'
    ) {
      if (parsed.pathname === '/watch') {
        candidate = parsed.searchParams.get('v');
      } else if (parsed.pathname.startsWith('/embed/')) {
        candidate = parsed.pathname.split('/')[2] || null;
      } else if (parsed.pathname.startsWith('/shorts/')) {
        candidate = parsed.pathname.split('/')[2] || null;
      } else if (parsed.pathname.startsWith('/live/')) {
        candidate = parsed.pathname.split('/')[2] || null;
      }
    }

    if (candidate && /^[a-zA-Z0-9_-]{11}$/.test(candidate)) {
      return candidate;
    }
    return null;
  } catch {
    return null;
  }
}

export function toYouTubeEmbedUrl(rawUrl: string): string | null {
  const id = extractYouTubeVideoId(rawUrl);
  if (!id) return null;
  return `https://www.youtube-nocookie.com/embed/${id}`;
}

export const YOUTUBE_EMBED_DOMAINS = [
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
  'youtu.be',
  'www.youtu.be',
];

export function parseAndValidateYouTubeEmbed(
  rawInput: string,
):
  | {
      ok: true;
      videoId: string;
      embedUrl: string;
      youtubeUrl: string;
      embedProvider: 'YouTube';
    }
  | { ok: false; error: string } {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return {
      ok: false,
      error: 'YouTube embed code (<iframe>) or YouTube video URL is required.',
    };
  }
  if (trimmed.length > SCHEMA_LIMITS.EMBED_CODE_MAX) {
    return { ok: false, error: 'Embed code exceeds the 4000-character limit.' };
  }
  if (/<script\b|<\/script/i.test(trimmed)) {
    return { ok: false, error: 'Script tags are not permitted in embed code.' };
  }
  if (/\bon[a-z]+\s*=/i.test(trimmed)) {
    return { ok: false, error: 'Inline event handlers are not permitted in embed code.' };
  }
  if (/(javascript|vbscript|data)\s*:/i.test(trimmed)) {
    return { ok: false, error: 'Unsafe URL schemes are not permitted.' };
  }
  if (/\bsrcdoc\s*=/i.test(trimmed)) {
    return { ok: false, error: 'Inline srcdoc attributes are not permitted.' };
  }

  let candidateUrl = '';
  if (trimmed.toLowerCase().startsWith('<iframe')) {
    const parsedIframe = parseAndValidateIframeEmbed(trimmed, YOUTUBE_EMBED_DOMAINS);
    if (parsedIframe.ok === false) {
      return parsedIframe;
    }
    candidateUrl = parsedIframe.embedUrl;
  } else {
    if (/[<>]/.test(trimmed)) {
      return {
        ok: false,
        error:
          'Paste a valid YouTube <iframe> embed code (from YouTube Share → Embed) or a direct YouTube video link.',
      };
    }
    candidateUrl = trimmed;
  }

  const videoId = extractYouTubeVideoId(candidateUrl);
  if (!videoId) {
    return {
      ok: false,
      error:
        'Could not find a valid YouTube video ID. Paste YouTube <iframe> embed code (e.g., src="https://www.youtube.com/embed/VIDEO_ID") or a youtube.com / youtu.be link.',
    };
  }

  return {
    ok: true,
    videoId,
    embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}`,
    youtubeUrl: `https://www.youtube.com/watch?v=${videoId}`,
    embedProvider: 'YouTube',
  };
}

export const ODYSEE_EMBED_DOMAINS = ['odysee.com', 'www.odysee.com'];

export function extractOdyseeEmbedUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:') {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== 'odysee.com' && host !== 'www.odysee.com') {
    return null;
  }
  if (parsed.username || parsed.password) {
    return null;
  }

  const rawPath = parsed.pathname || '/';
  let decodedPath = rawPath;
  try {
    decodedPath = decodeURIComponent(rawPath);
  } catch {
    decodedPath = rawPath;
  }

  // Already an Odysee embed path: /$/embed/...
  if (decodedPath.startsWith('/$/embed/')) {
    const rest = decodedPath.slice('/$/embed/'.length).replace(/^\/+/, '');
    if (!rest) return null;
    return `https://odysee.com${rawPath}${parsed.search}`;
  }

  // Reject homepage or non-embed system routes (/$/following, /$/explore, etc.)
  if (rawPath === '/' || decodedPath.startsWith('/$/')) {
    return null;
  }

  const segments = rawPath.split('/').filter(Boolean);
  if (segments.length === 0) {
    return null;
  }
  // Channel page alone like /@channelName without a video segment is not a video
  if (segments.length === 1 && segments[0].startsWith('@')) {
    return null;
  }

  return `https://odysee.com/$/embed/${segments.join('/')}${parsed.search}`;
}

export function parseAndValidateOdyseeEmbed(
  rawInput: string,
):
  | {
      ok: true;
      embedUrl: string;
      embedProvider: 'Odysee';
    }
  | { ok: false; error: string } {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return {
      ok: false,
      error: 'Odysee embed code (<iframe>) or Odysee video URL is required.',
    };
  }
  if (trimmed.length > SCHEMA_LIMITS.EMBED_CODE_MAX) {
    return { ok: false, error: 'Embed code exceeds the 4000-character limit.' };
  }
  if (/<script\b|<\/script/i.test(trimmed)) {
    return { ok: false, error: 'Script tags are not permitted in embed code.' };
  }
  if (/\bon[a-z]+\s*=/i.test(trimmed)) {
    return { ok: false, error: 'Inline event handlers are not permitted in embed code.' };
  }
  if (/(javascript|vbscript|data)\s*:/i.test(trimmed)) {
    return { ok: false, error: 'Unsafe URL schemes are not permitted.' };
  }
  if (/\bsrcdoc\s*=/i.test(trimmed)) {
    return { ok: false, error: 'Inline srcdoc attributes are not permitted.' };
  }

  let candidateUrl = '';
  if (trimmed.toLowerCase().startsWith('<iframe')) {
    const parsedIframe = parseAndValidateIframeEmbed(trimmed, ODYSEE_EMBED_DOMAINS);
    if (parsedIframe.ok === false) {
      return parsedIframe;
    }
    candidateUrl = parsedIframe.embedUrl;
  } else {
    if (/[<>]/.test(trimmed)) {
      return {
        ok: false,
        error:
          'Paste a valid Odysee <iframe> embed code (from Odysee Share → Embed) or a direct Odysee video link.',
      };
    }
    candidateUrl = trimmed;
  }

  const embedUrl = extractOdyseeEmbedUrl(candidateUrl);
  if (!embedUrl) {
    return {
      ok: false,
      error:
        'Could not verify a valid Odysee video embed URL. Paste Odysee <iframe> embed code (src="https://odysee.com/$/embed/...") or a valid Odysee video link.',
    };
  }
  if (embedUrl.length > SCHEMA_LIMITS.URL_MAX) {
    return { ok: false, error: 'Odysee embed URL exceeds the 1000-character limit.' };
  }

  return {
    ok: true,
    embedUrl,
    embedProvider: 'Odysee',
  };
}

function matchesAllowlist(hostname: string, allowlist: string[]): boolean {
  const host = hostname.toLowerCase();
  return allowlist.some((pattern) => {
    const clean = pattern.trim().toLowerCase();
    if (!clean) return false;
    if (clean.startsWith('*.')) {
      const suffix = clean.slice(2);
      return host === suffix || host.endsWith(`.${suffix}`);
    }
    return host === clean;
  });
}

export function parseAndValidateIframeEmbed(
  rawInput: string,
  allowedDomains: string[] = DEFAULT_ALLOWED_EMBED_DOMAINS,
): { ok: true; embedUrl: string; embedProvider: string } | { ok: false; error: string } {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { ok: false, error: 'Video embed code is required.' };
  }
  if (trimmed.length > SCHEMA_LIMITS.EMBED_CODE_MAX) {
    return { ok: false, error: 'Embed code exceeds the 4000-character limit.' };
  }
  if (/<script\b|<\/script/i.test(trimmed)) {
    return { ok: false, error: 'Script tags are not permitted in embed code.' };
  }
  if (/\bon[a-z]+\s*=/i.test(trimmed)) {
    return { ok: false, error: 'Inline event handlers are not permitted in embed code.' };
  }
  if (/(javascript|vbscript|data)\s*:/i.test(trimmed)) {
    return { ok: false, error: 'Unsafe URL schemes are not permitted.' };
  }
  if (/\bsrcdoc\s*=/i.test(trimmed)) {
    return { ok: false, error: 'Inline srcdoc attributes are not permitted.' };
  }

  const singleIframeRegex = /^<iframe\b([^>]*)>(?:\s*<\/iframe\s*>)?$|^<iframe\b([^>]*)\/\s*>$/i;
  const match = trimmed.match(singleIframeRegex);
  if (!match) {
    return {
      ok: false,
      error:
        'Paste a valid HTML <iframe> embed tag (e.g., <iframe src="https://..." allowfullscreen></iframe>).',
    };
  }

  const attrs = (match[1] ?? match[2] ?? '').trim();
  if (attrs.includes('<') || attrs.includes('>')) {
    return { ok: false, error: 'Malformed <iframe> attributes.' };
  }

  const srcDouble = attrs.match(/\bsrc\s*=\s*"([^"]+)"/i);
  const srcSingle = attrs.match(/\bsrc\s*=\s*'([^']+)'/i);
  const srcUnquoted = attrs.match(/\bsrc\s*=\s*([^\s"'=<>`]+)/i);
  const rawSrc = (srcDouble?.[1] || srcSingle?.[1] || srcUnquoted?.[1] || '')
    .replace(/&amp;/gi, '&')
    .trim();

  if (!rawSrc) {
    return { ok: false, error: 'The <iframe> tag must include a valid https:// src URL.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawSrc);
  } catch {
    return { ok: false, error: 'The <iframe> src attribute is not a valid URL.' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'The <iframe> src URL must use HTTPS (https://).' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Credentials are not allowed in video embed URLs.' };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^\d{1,3}(\.\d{1,3}){3}$/.test(host) ||
    host.includes(':')
  ) {
    return { ok: false, error: 'Private or local network hosts are not allowed.' };
  }

  if (!matchesAllowlist(host, allowedDomains)) {
    return {
      ok: false,
      error: `Host "${host}" is not in the trusted video embed provider allowlist.`,
    };
  }

  const ytId = extractYouTubeVideoId(parsed.toString());
  if (ytId) {
    return {
      ok: true,
      embedUrl: `https://www.youtube-nocookie.com/embed/${ytId}`,
      embedProvider: 'www.youtube-nocookie.com',
    };
  }

  if (parsed.toString().length > SCHEMA_LIMITS.URL_MAX) {
    return { ok: false, error: 'Embed URL exceeds the 1000-character limit.' };
  }

  return {
    ok: true,
    embedUrl: parsed.toString(),
    embedProvider: host,
  };
}

const BLOGSPOT_SUBDOMAIN_REGEX =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.blogspot\.[a-z]{2,6}(?:\.[a-z]{2,3})?$/i;
const DISALLOWED_BLOGGER_HOSTS = new Set([
  'blogspot.com',
  'www.blogspot.com',
  'blogger.com',
  'www.blogger.com',
]);

export function validateBloggerPostUrl(
  rawInput: string,
  customAllowedDomains: string[] = [],
): { ok: true; url: string; host: string } | { ok: false; error: string } {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { ok: false, error: 'Blogger post URL is required.' };
  }
  if (trimmed.length > SCHEMA_LIMITS.URL_MAX) {
    return { ok: false, error: 'Blogger post URL exceeds the 1000-character limit.' };
  }
  if (/[<>]/.test(trimmed) || /(javascript|vbscript|data)\s*:/i.test(trimmed)) {
    return {
      ok: false,
      error: 'Enter a clean Blogger post URL (HTML iframe code or script URLs are not allowed).',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      error:
        'Enter a valid HTTPS Blogger post URL (e.g., https://yourblog.blogspot.com/2026/12/episode-01.html).',
    };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Blogger post URL must use HTTPS (https://).' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Credentials are not allowed in Blogger post URLs.' };
  }
  if (parsed.port && parsed.port !== '443') {
    return { ok: false, error: 'Custom ports are not allowed in Blogger post URLs.' };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost') ||
    /^\d{1,3}(\.\d{1,3}){3}$/.test(host) ||
    host.includes(':') ||
    DISALLOWED_BLOGGER_HOSTS.has(host)
  ) {
    return { ok: false, error: 'Enter a valid individual Blogger blog post URL.' };
  }

  const isAllowedBlogspot = BLOGSPOT_SUBDOMAIN_REGEX.test(host);
  const isCustomAllowed = matchesAllowlist(host, customAllowedDomains);
  if (!isAllowedBlogspot && !isCustomAllowed) {
    return {
      ok: false,
      error: `Domain "${host}" is not an allowed Blogger domain. Use a *.blogspot.com post URL or configure BLOGGER_ALLOWED_DOMAINS on the server.`,
    };
  }

  if (!parsed.pathname || parsed.pathname === '/' || parsed.pathname.length < 2) {
    return {
      ok: false,
      error:
        'Paste the individual Blogger post URL (e.g., /2026/12/episode-01.html), not the blog homepage.',
    };
  }

  return {
    ok: true,
    url: parsed.toString(),
    host,
  };
}

export function getEpisodeSourceDisplay(ep: {
  bloggerPostUrl?: string;
  embedUrl?: string;
  embedProvider?: string;
  youtubeUrl?: string;
}): string {
  const embedResolved = resolveEpisodeEmbed(ep);
  if (embedResolved) {
    try {
      const host = new URL(embedResolved.embedUrl).hostname.toLowerCase();
      if (host === 'odysee.com' || host === 'www.odysee.com') {
        return 'Odysee';
      }
    } catch {
      // ignore URL parse error
    }
    if (extractYouTubeVideoId(embedResolved.embedUrl)) {
      return 'YouTube';
    }
    return embedResolved.embedProvider || 'Embed';
  }
  const bloggerRaw = (ep.bloggerPostUrl || '').trim();
  if (bloggerRaw) {
    try {
      return new URL(bloggerRaw).hostname.toLowerCase();
    } catch {
      return 'Blogger';
    }
  }
  return 'Unavailable';
}

export function getBloggerSourceDisplay(ep: {
  bloggerPostUrl?: string;
  embedUrl?: string;
  embedProvider?: string;
  youtubeUrl?: string;
}): string {
  return getEpisodeSourceDisplay(ep);
}

export function resolveEpisodeEmbed(ep: {
  embedUrl?: string;
  embedProvider?: string;
  youtubeUrl?: string;
}): { embedUrl: string; embedProvider: string } | null {
  const candidate = (ep.embedUrl || '').trim();
  if (candidate) {
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol === 'https:') {
        const ytId = extractYouTubeVideoId(candidate);
        if (ytId) {
          return {
            embedUrl: `https://www.youtube-nocookie.com/embed/${ytId}`,
            embedProvider: 'www.youtube-nocookie.com',
          };
        }
        return {
          embedUrl: parsed.toString(),
          embedProvider: ep.embedProvider || parsed.hostname.toLowerCase(),
        };
      }
    } catch {
      // fall through to youtubeUrl check
    }
  }

  const legacy = (ep.youtubeUrl || '').trim();
  if (legacy) {
    const ytEmbed = toYouTubeEmbedUrl(legacy);
    if (ytEmbed) {
      return {
        embedUrl: ytEmbed,
        embedProvider: 'www.youtube-nocookie.com',
      };
    }
    try {
      const parsed = new URL(legacy);
      if (parsed.protocol === 'https:') {
        return {
          embedUrl: parsed.toString(),
          embedProvider: parsed.hostname.toLowerCase(),
        };
      }
    } catch {
      return null;
    }
  }

  return null;
}

export function isYouTubeEmbedUrl(url: string): boolean {
  return extractYouTubeVideoId(url) !== null;
}

export function isVimeoEmbedUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    return host === 'player.vimeo.com' || host === 'vimeo.com';
  } catch {
    return false;
  }
}

export function formatIframeFromEmbedUrl(embedUrl: string): string {
  if (!embedUrl) return '';
  if (extractOdyseeEmbedUrl(embedUrl)) {
    return `<iframe id="odysee-iframe" width="560" height="315" src="${embedUrl}" allowfullscreen></iframe>`;
  }
  return `<iframe width="560" height="315" src="${embedUrl}" title="Video player" frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>`;
}

export function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export const VIEW_COUNT_MAX = 1_000_000_000;

export function normalizeViewCount(raw: unknown): number {
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.min(VIEW_COUNT_MAX, Math.floor(num));
}

export function formatViewCount(rawCount?: number | null): string {
  const count = normalizeViewCount(rawCount);
  if (count >= 1_000_000_000) {
    const val = (count / 1_000_000_000).toFixed(1).replace(/\.0$/, '');
    return `${val}B`;
  }
  if (count >= 1_000_000) {
    const val = (count / 1_000_000).toFixed(1).replace(/\.0$/, '');
    return `${val}M`;
  }
  if (count >= 1_000) {
    const val = (count / 1_000).toFixed(1).replace(/\.0$/, '');
    return `${val}K`;
  }
  return String(count);
}
