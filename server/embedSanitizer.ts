const DEFAULT_ALLOWED_EMBED_DOMAINS = [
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
] as const;

const DISALLOWED_PATTERNS: Array<{ pattern: RegExp; message: string }> = [
  { pattern: /<script\b/i, message: 'Script tags are not permitted in video embed codes.' },
  { pattern: /<\/script/i, message: 'Script tags are not permitted in video embed codes.' },
  {
    pattern: /\bon[a-z]+\s*=/i,
    message: 'Inline event handlers (such as onload or onclick) are not permitted.',
  },
  {
    pattern: /(javascript|vbscript|data)\s*:/i,
    message: 'Unsafe URL schemes (javascript:, vbscript:, data:) are not permitted.',
  },
  { pattern: /\bsrcdoc\s*=/i, message: 'Inline srcdoc attributes are not permitted on iframes.' },
];

export interface SanitizedEmbedResult {
  ok: true;
  embedUrl: string;
  embedProvider: string;
  youtubeUrl: string;
}

export interface SanitizedEmbedError {
  ok: false;
  error: string;
}

export function getAllowedEmbedDomains(): string[] {
  const configured = (process.env.EMBED_ALLOWED_DOMAINS || '')
    .split(',')
    .map((d) => d.trim().toLowerCase())
    .filter((d) => /^[a-z0-9*.-]+$/.test(d) && d.includes('.'));

  return Array.from(new Set([...DEFAULT_ALLOWED_EMBED_DOMAINS, ...configured]));
}

function isDisallowedPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === '[::1]'
  ) {
    return true;
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
    return true;
  }
  if (host.includes(':')) {
    return true;
  }
  return false;
}

function matchesAllowedDomain(hostname: string, allowlist: string[]): boolean {
  const host = hostname.toLowerCase();
  return allowlist.some((pattern) => {
    if (pattern.startsWith('*.')) {
      const suffix = pattern.slice(2);
      return host === suffix || host.endsWith(`.${suffix}`);
    }
    return host === pattern;
  });
}

function decodeBasicHtmlEntities(value: string): string {
  return value
    .replace(/&amp;/gi, '&')
    .replace(/&#38;/g, '&')
    .replace(/&#x26;/gi, '&');
}

function extractYouTubeIdFromUrl(parsed: URL): string | null {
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
}

function extractIframeSrc(rawInput: string): { ok: true; src: string } | SanitizedEmbedError {
  const trimmed = rawInput.trim();

  // If the input contains angle brackets, it MUST be a single standalone <iframe> element
  if (trimmed.includes('<') || trimmed.includes('>')) {
    const singleIframeRegex = /^<iframe\b([^>]*)>(?:\s*<\/iframe\s*>)?$|^<iframe\b([^>]*)\/\s*>$/i;
    const match = trimmed.match(singleIframeRegex);
    if (!match) {
      return {
        ok: false,
        error:
          'Only a single standalone <iframe> embed tag is allowed (no surrounding HTML or nested tags).',
      };
    }

    const attrs = (match[1] ?? match[2] ?? '').trim();
    if (attrs.includes('<') || attrs.includes('>')) {
      return {
        ok: false,
        error: 'Malformed iframe attributes detected.',
      };
    }

    const srcDouble = attrs.match(/\bsrc\s*=\s*"([^"]+)"/i);
    const srcSingle = attrs.match(/\bsrc\s*=\s*'([^']+)'/i);
    const srcUnquoted = attrs.match(/\bsrc\s*=\s*([^\s"'=<>`]+)/i);
    const rawSrc = srcDouble?.[1] || srcSingle?.[1] || srcUnquoted?.[1] || '';

    if (!rawSrc.trim()) {
      return {
        ok: false,
        error: 'The <iframe> embed code must include a valid HTTPS src attribute.',
      };
    }

    return { ok: true, src: decodeBasicHtmlEntities(rawSrc.trim()) };
  }

  return { ok: true, src: trimmed };
}

export function sanitizeEmbedInput(
  rawInput: unknown,
  options: { requireIframeTag?: boolean } = {},
): SanitizedEmbedResult | SanitizedEmbedError {
  if (typeof rawInput !== 'string') {
    return { ok: false, error: 'Video embed code is required.' };
  }

  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { ok: false, error: 'Video embed code cannot be empty.' };
  }
  if (trimmed.length > 4000) {
    return { ok: false, error: 'Video embed code exceeds the 4000-character limit.' };
  }

  for (const rule of DISALLOWED_PATTERNS) {
    if (rule.pattern.test(trimmed)) {
      return { ok: false, error: rule.message };
    }
  }

  if (options.requireIframeTag && !/^<iframe\b/i.test(trimmed)) {
    return {
      ok: false,
      error:
        'Video embed code must be a valid HTML <iframe> element (e.g., <iframe src="https://..." allowfullscreen></iframe>).',
    };
  }

  const extracted = extractIframeSrc(trimmed);
  if (!extracted.ok) {
    return extracted;
  }

  let parsed: URL;
  try {
    parsed = new URL(extracted.src);
  } catch {
    return {
      ok: false,
      error:
        'Invalid embed URL inside <iframe>. Paste a valid embed code like <iframe src="https://..." allowfullscreen></iframe>.',
    };
  }

  if (parsed.protocol !== 'https:') {
    return {
      ok: false,
      error: 'Video embed src URL must use HTTPS (https://).',
    };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      error: 'Credentials are not allowed inside video embed URLs.',
    };
  }

  const hostname = parsed.hostname.toLowerCase();
  if (isDisallowedPrivateHost(hostname)) {
    return {
      ok: false,
      error: 'Private, loopback, or local network hosts cannot be used as video embed sources.',
    };
  }

  const allowlist = getAllowedEmbedDomains();
  if (!matchesAllowedDomain(hostname, allowlist)) {
    return {
      ok: false,
      error: `Video host "${hostname}" is not in the trusted embed provider allowlist. Configure EMBED_ALLOWED_DOMAINS to authorize additional HTTPS embed hosts.`,
    };
  }

  const ytId = extractYouTubeIdFromUrl(parsed);
  if (ytId) {
    const canonicalYt = `https://www.youtube-nocookie.com/embed/${ytId}`;
    return {
      ok: true,
      embedUrl: canonicalYt,
      embedProvider: 'www.youtube-nocookie.com',
      youtubeUrl: canonicalYt,
    };
  }

  if (parsed.toString().length > 1000) {
    return {
      ok: false,
      error: 'Extracted video embed URL exceeds the 1000-character maximum.',
    };
  }

  return {
    ok: true,
    embedUrl: parsed.toString(),
    embedProvider: hostname,
    youtubeUrl: '',
  };
}
