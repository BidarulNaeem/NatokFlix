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
  YOUTUBE_URL_MAX: 500,
  CAMPAIGN_NAME_MAX: 120,
  PROVIDER_MAX: 60,
  CAMPAIGN_ID_MAX: 120,
  SITE_NAME_MAX: 80,
  SEO_TITLE_MAX: 120,
  SEO_DESC_MAX: 320,
  CATEGORIES_MAX_COUNT: 25,
};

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
  return `https://www.youtube.com/embed/${id}`;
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
