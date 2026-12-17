export interface OdyseeMetadataResult {
  ok: boolean;
  durationSeconds?: number;
  title?: string;
  thumbnailUrl?: string;
  error?: string;
}

const CACHE_TTL_MS = 30 * 60 * 1000;
const metadataCache = new Map<string, { value: OdyseeMetadataResult; expiresAt: number }>();

function extractLbryUriFromOdyseeUrl(rawUrl: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:') return null;
  const host = parsed.hostname.toLowerCase();
  if (host !== 'odysee.com' && host !== 'www.odysee.com') return null;

  let decodedPath = parsed.pathname || '/';
  try {
    decodedPath = decodeURIComponent(parsed.pathname || '/');
  } catch {
    decodedPath = parsed.pathname || '/';
  }

  let claimPath = decodedPath;
  if (claimPath.startsWith('/$/embed/')) {
    claimPath = claimPath.slice('/$/embed/'.length);
  } else if (claimPath.startsWith('/$/')) {
    return null;
  }

  const clean = claimPath.replace(/^\/+|\/+$/g, '');
  if (!clean) return null;

  // Odysee embed URLs use ':' for claim modifier; LBRY resolve supports both ':' and '#'
  return `lbry://${clean}`;
}

export async function resolveOdyseeMetadata(rawUrl: string): Promise<OdyseeMetadataResult> {
  const lbryUri = extractLbryUriFromOdyseeUrl(rawUrl);
  if (!lbryUri) {
    return { ok: false, error: 'Invalid Odysee video URL.' };
  }

  const now = Date.now();
  const cached = metadataCache.get(lbryUri);
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);

  try {
    const response = await fetch('https://api.na-backend.odysee.com/api/v1/proxy', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        method: 'resolve',
        params: {
          urls: [lbryUri],
        },
        id: 1,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      return { ok: false, error: `Odysee API returned HTTP ${response.status}.` };
    }

    const json = (await response.json()) as {
      result?: Record<
        string,
        {
          error?: string;
          value?: {
            title?: string;
            video?: { duration?: number };
            audio?: { duration?: number };
            thumbnail?: { url?: string };
          };
        }
      >;
    };

    const entry = json.result?.[lbryUri] || Object.values(json.result || {})[0];
    if (!entry || entry.error || !entry.value) {
      return { ok: false, error: 'Could not resolve Odysee video metadata.' };
    }

    const rawDuration = entry.value.video?.duration ?? entry.value.audio?.duration ?? 0;
    const durationSeconds =
      typeof rawDuration === 'number' && Number.isFinite(rawDuration) && rawDuration > 0
        ? Math.round(rawDuration)
        : 0;

    const result: OdyseeMetadataResult = {
      ok: true,
      durationSeconds,
      title: typeof entry.value.title === 'string' ? entry.value.title : undefined,
      thumbnailUrl:
        typeof entry.value.thumbnail?.url === 'string' ? entry.value.thumbnail.url : undefined,
    };

    if (metadataCache.size > 1000) {
      metadataCache.clear();
    }
    metadataCache.set(lbryUri, { value: result, expiresAt: now + CACHE_TTL_MS });

    return result;
  } catch {
    return { ok: false, error: 'Timed out resolving Odysee video metadata.' };
  } finally {
    clearTimeout(timer);
  }
}
