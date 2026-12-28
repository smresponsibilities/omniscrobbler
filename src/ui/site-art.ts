/**
 * Artwork for history rows and site tiles (CS-116).
 *
 * Nothing here loads by itself. Bundled brand marks are local SVG. Thumbnails and favicons
 * are remote images, so callers show them only when `webArtwork(settings)` is true: the user
 * turned on "Show thumbnails and site icons", which names both destinations.
 */

const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
]);
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

function parse(url: string | undefined): URL | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed : undefined;
  } catch {
    return undefined;
  }
}

export function youtubeVideoId(url: string | undefined): string | undefined {
  const parsed = parse(url);
  if (!parsed) return undefined;
  let id: string | null | undefined;
  if (parsed.hostname === 'youtu.be') id = parsed.pathname.split('/')[1];
  else if (YOUTUBE_HOSTS.has(parsed.hostname)) {
    const [, first, second] = parsed.pathname.split('/');
    id =
      first === 'watch'
        ? parsed.searchParams.get('v')
        : ['shorts', 'live', 'embed'].includes(first ?? '')
          ? second
          : undefined;
  }
  return id && VIDEO_ID.test(id) ? id : undefined;
}

/** The 320x180 still YouTube serves for every public video, from its one image host. */
export function videoThumbnail(url: string | undefined): string | undefined {
  const id = youtubeVideoId(url);
  return id ? `https://i.ytimg.com/vi/${id}/mqdefault.jpg` : undefined;
}

/** A page URL's host, or the host a match pattern names; never a wildcard. */
export function siteHost(urlOrPattern: string | undefined): string | undefined {
  if (!urlOrPattern) return undefined;
  if (urlOrPattern.startsWith('*://')) {
    const host = (urlOrPattern.slice(4).split('/')[0] ?? '').replace(/^\*\./, '');
    return host && !host.includes('*') ? host : undefined;
  }
  return parse(urlOrPattern)?.hostname || undefined;
}

/** The site's own icon: the site already sees this user's visits, so no third party learns of them. */
export function faviconUrl(host: string): string {
  return `https://${host}/favicon.ico`;
}

export type BrandMark = 'youtube' | 'netflix' | 'twitch' | 'spotify';

const BRANDS: Array<[BrandMark, string[]]> = [
  ['youtube', ['youtube.com', 'youtu.be']],
  ['netflix', ['netflix.com']],
  ['twitch', ['twitch.tv']],
  ['spotify', ['spotify.com']],
];

export function brandMark(host: string | undefined): BrandMark | undefined {
  if (!host) return undefined;
  return BRANDS.find(([, domains]) =>
    domains.some((domain) => host === domain || host.endsWith('.' + domain)),
  )?.[0];
}

export function webArtwork(settings: unknown): boolean {
  return Boolean(
    settings &&
    typeof settings === 'object' &&
    'webArtwork' in settings &&
    settings.webArtwork === true,
  );
}
