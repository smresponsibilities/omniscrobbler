import { matchConnectorPattern } from '../core/site-pattern';
import type { MediaState, Connector } from '../types';
import { readVideoState, type DocumentLike } from './generic-video';
import { inheritPlayback } from '../core/playback-route';

// Top 100 video streaming sites with dynamic domain patterns
// ponytail: domain list is a static config; swap in a CDN-hosted list later. Deduped on load
// because a hand-maintained list acquires repeats, and a repeat is one more regex test per
// heartbeat for no benefit.
const DYNAMIC_DOMAINS = [
  ...new Set([
    '*://*.netflix.com/*',
    '*://*.crunchyroll.com/*',
    '*://*.disneyplus.com/*',
    '*://*.disneyplus.net/*',
    '*://*.max.com/*',
    '*://*.hbomax.com/*',
    '*://*.tubitv.com/*',
    '*://*.tubi.tv/*',
    '*://*.pluto.tv/*',
    '*://*.plutotv.com/*',
    '*://*.plex.tv/*',
    '*://*.primevideo.com/*',
    '*://*.imdb.com/*',
    '*://*.mubi.com/*',
    '*://*.britbox.com/*',
    '*://*.acorn.tv/*',
    '*://*.shudder.com/*',
    '*://*.fandor.com/*',
    '*://*.kanopy.com/*',
    '*://*.hoopla.com/*',
    '*://*.paramountplus.com/*',
    '*://*.peacocktv.com/*',
    '*://*.discoveryplus.com/*',
    '*://*.discovery.com/*',
    '*://*.hulu.com/*',
    '*://*.abc.com/*',
    '*://*.fox.com/*',
    '*://*.cbs.com/*',
    '*://*.nbc.com/*',
    '*://*.123moviesfree.com/*',
    '*://*.123movies.to/*',
    '*://*.123movieshub.net/*',
    '*://*.fmovies.to/*',
    '*://*.fmovies.site/*',
    '*://*.fmovies.click/*',
    '*://*.putlocker.la/*',
    '*://*.putlocker9.org/*',
    '*://*.putlocker.su/*',
    '*://*.popcornflix.com/*',
    '*://*.couchtuner.com/*',
    '*://*.couchtuner.org/*',
    '*://*.couchtuner.me/*',
    '*://*.solarmovie.to/*',
    '*://*.solarmovie.it/*',
    '*://*.solarmovie.pro/*',
    '*://*.solarmovies.to/*',
    '*://*.solarmovies.lc/*',
    '*://*.yesmovies.ac/*',
    '*://*.yesmovies.net/*',
    '*://*.streamanime.com/*',
    '*://*.animeflv.net/*',
    '*://*.animepahe.ru/*',
    '*://*.animeout.xyz/*',
    '*://*.animetosho.org/*',
    '*://*.gogoanime.in/*',
    '*://*.gogoanime.io/*',
    '*://*.gogoanime.to/*',
    '*://*.gogoanime.la/*',
    '*://*.gogoanime.co/*',
    '*://*.vidcloud.co/*',
    '*://*.vidcloud.ru/*',
    '*://*.mp4upload.com/*',
    '*://*.mp4upload.ru/*',
    '*://*.mp4upload.to/*',
    '*://*.streamlare.com/*',
    '*://*.streamlare.net/*',
    '*://*.streamlare.io/*',
    '*://*.streamlare.to/*',
    '*://*.vidsrc.me/*',
    '*://*.vidsrc.xyz/*',
    '*://*.vidsrc.rocks/*',
    '*://*.vidsrc.lol/*',
    '*://*.streamsb.us/*',
    '*://*.streamtape.com/*',
    '*://*.streamtape.net/*',
    '*://*.streamtape.org/*',
    '*://*.streamtape.cc/*',
    '*://*.streamtape.to/*',
    '*://*.watchseries.la/*',
    '*://*.watchseries.li/*',
    '*://*.watchseries.io/*',
    '*://*.watchseries.to/*',
    '*://*.watchseries.lol/*',
    '*://*.freefmovies.co/*',
    '*://*.freefmovies.to/*',
    '*://*.freefmovies.net/*',
    '*://*.freefmovies.org/*',
    '*://*.freefmovies.lol/*',
    '*://*.fzmovies.com/*',
    '*://*.fzmovies.net/*',
    '*://*.fzmovies.pro/*',
    '*://*.fzmovies.org/*',
    '*://*.fzmovies.click/*',
    '*://*.fzmovies.to/*',
    '*://*.flixhq.com/*',
    '*://*.flixhq.to/*',
    '*://*.flixhq.net/*',
    '*://*.flixhq.org/*',
    '*://*.flixhq.lol/*',
    '*://*.movie4k.to/*',
    '*://*.movie4k.net/*',
    '*://*.movie4k.org/*',
    '*://*.movie4k.cc/*',
    '*://*.movie4k.lol/*',
    '*://*.movie4k.is/*',
    '*://*.movie4k.la/*',
    '*://*.movie4k.guru/*',
    '*://*.movie4k.pics/*',
    '*://*.movie4k.xyz/*',
    '*://*.dmoviesto.com/*',
    '*://*.dmoviesto.net/*',
    '*://*.dmoviesto.org/*',
    '*://*.dmoviesto.cc/*',
    '*://*.dmoviesto.lol/*',
    '*://*.dmoviesto.shop/*',
    '*://*.dmoviesto.click/*',
    '*://*.dmoviesto.to/*',
    '*://*.dmoviesto.xyz/*',
    // Additional mainstream streaming
    '*://*.apple.com/tv/*',
    '*://*.tv.apple.com/*',
    '*://*.curiositystream.com/*',
    '*://*.ebscohost.com/*',
    '*://*.thefilmstore.com/*',
    '*://*.viki.com/*',
    '*://*.drakor.id/*',
    '*://*.dramacool.sr/*',
    '*://*.dramacool.sh/*',
    '*://*.dramacool.so/*',
    '*://*.kissasian.sh/*',
    '*://*.kissasian.ch/*',
    '*://*.myasiantv.si/*',
    '*://*.myasiantv.to/*',
    '*://*.asiancrush.com/*',
    '*://*.rakuten.tv/*',
    '*://*.vudu.com/*',
    '*://*.fandangonow.com/*',
    '*://*.moviesanywhere.com/*',
    '*://*.google.com/play/movies/*',
    '*://*.play.google.com/movies/*',
    '*://*.youtube.com/movies/*',
    '*://*.youtube.com/tv',
    '*://*.youtube.com/tv/*',
    '*://*.youtube.com/premium/*',
    // More piracy/free streaming
    '*://*.soap2day.to/*',
    '*://*.soap2day.se/*',
    '*://*.soap2day.rs/*',
    '*://*.soap2day.rs/*',
    '*://*.soap2day.mx/*',
    '*://*.soap2day.ac/*',
    '*://*.soap2day.ai/*',
    '*://*.soap2day.video/*',
    '*://*.soap2day.show/*',
    '*://*.soap2day.one/*',
    '*://*.soap2day.two/*',
    '*://*.soap2day.three/*',
    '*://*.soap2day.four/*',
    '*://*.soap2day.five/*',
    '*://*.soap2day.six/*',
    '*://*.soap2day.seven/*',
    '*://*.soap2day.eight/*',
    '*://*.soap2day.nine/*',
    '*://*.soap2day.ten/*',
    '*://*.fmoviesto.cc/*',
    '*://*.fmoviesto.cc/*',
    '*://*.fmovies2.to/*',
    '*://*.fmovies3.to/*',
    '*://*.fmovies4.to/*',
    '*://*.fmovies5.to/*',
    '*://*.fmovies6.to/*',
    '*://*.fmovies7.to/*',
    '*://*.fmovies8.to/*',
    '*://*.fmovies9.to/*',
    '*://*.fmovies10.to/*',
    '*://*.goojara.ch/*',
    '*://*.goojara.to/*',
    '*://*.goojara.net/*',
    '*://*.goojara.org/*',
    '*://*.yts.mx/*',
    '*://*.yts.mx/*',
    '*://*.yts.lt/*',
    '*://*.yts.ag/*',
    '*://*.yts.rs/*',
    '*://*.yts.gg/*',
    '*://*.yts.io/*',
    '*://*.1337x.to/*',
    '*://*.1337x.tw/*',
    '*://*.1337x.st/*',
    '*://*.1337x.is/*',
    '*://*.rarbg.to/*',
    '*://*.rarbg.is/*',
    '*://*.rarbg.to/*',
    '*://*.thepiratebay.org/*',
    '*://*.tpb.party/*',
    '*://*.piratebay.party/*',
    '*://*.kickasstorrents.to/*',
    '*://*.katcr.co/*',
    '*://*.limewire.com/*',
    '*://*.bittorrent.com/*',
    '*://*.utorrent.com/*',
    '*://*.qbittorrent.org/*',
    '*://*.putlocker.to/*',
    '*://*.putlocker.is/*',
    '*://*.putlockers.net/*',
    '*://*.putlockers.to/*',
    '*://*.putlockers.is/*',
    '*://*.putlockerfree.com/*',
    '*://*.putlockerfree.to/*',
    '*://*.yesmovies.to/*',
    '*://*.yesmovies.ag/*',
    '*://*.yesmovies.ms/*',
    '*://*.yesmovies.sx/*',
    '*://*.yesmovies.mn/*',
    '*://*.yesmovies.unblocked.mx/*',
    '*://*.yesmovies.unblocked.lol/*',
    '*://*.solarmovie.pe/*',
    '*://*.solarmovie.mom/*',
    '*://*.solarmovie.one/*',
    '*://*.solarmovie.two/*',
    '*://*.solarmovie.three/*',
    '*://*.solarmovie.four/*',
    '*://*.solarmovie.five/*',
    '*://*.solarmovie.six/*',
    '*://*.solarmovie.seven/*',
    '*://*.solarmovie.eight/*',
    '*://*.solarmovie.nine/*',
    '*://*.solarmovie.ten/*',
    '*://*.solarmovie.id/*',
    '*://*.solarmovie.doctor/*',
    '*://*.solarmovie.la/*',
    '*://*.solarmovie.hd/*',
    '*://*.solarmovie.pe/*',
    '*://*.fmovies.wtf/*',
    '*://*.fmovies.ac/*',
    '*://*.fmovies.se/*',
    '*://*.fmovies.sx/*',
    '*://*.fmovies.mn/*',
    '*://*.fmovies.unblocked.mx/*',
    '*://*.fmovies.unblocked.lol/*',
    '*://*.123movies.sc/*',
    '*://*.123movies.doctor/*',
    '*://*.123movies.la/*',
    '*://*.123movies.unblocked.mx/*',
    '*://*.123movies.unblocked.lol/*',
    '*://*.123movies.unblocked.sx/*',
    '*://*.123movies.unblocked.unblocked.mx/*',

    // Webnovel / web manga / webtoon sites (top 100+)
    '*://*.webnovel.com/*',
    '*://*.webtoons.com/*',
    '*://*.tapas.io/*',
    '*://*.tapas.app/*',
    '*://*.comico.jp/*',
    '*://*.comic.naver.com/*',
    '*://*.global.bookwalker.jp/*',
    '*://*.bookwalker.jp/*',
    '*://*.bookwalker.com/*',
    '*://*.mangaplus.shonenjump.com/*',
    '*://*.viz.com/*',
    '*://*.vizmedia.com/*',
    '*://*.mangamo.com/*',
    '*://*.mangamo.com/*',
    '*://*.mangadex.org/*',
    '*://*.mangadex.cc/*',
    '*://*.bato.to/*',
    '*://*.batoto.cc/*',
    '*://*.manhwa.com/*',
    '*://*.manhwa18.com/*',
    '*://*.manhwa18.mobi/*',
    '*://*.manhwa18.tv/*',
    '*://*.manhwainfo.com/*',
    '*://*.manhwahentai.com/*',
    '*://*.manhwahentai.me/*',
    '*://*.manhwahentai.net/*',
    '*://*.manhwahentai.tv/*',
    '*://*.manhwahentai.fun/*',
    '*://*.manhwahentai.xxx/*',
    '*://*.manhwahentai.life/*',
  ]),
];

// Standard web player patterns
const PLAYER_TEMPLATES = {
  jwplayer: {
    containerId: 'jwplayer-container',
    titleClass: 'jwplayer-title',
    playerClass: 'jwplayer-player',
  },
  vidcloud: {
    containerId: 'vidcloud-player',
    titleClass: 'vidcloud-title',
  },
};

// SEO metadata patterns
const SEO_PATTERNS = {
  jsonLd: /<script[^>]*type=["']application\/ld\+json["'][^>]*>(.*?)<\/script>/is,
  ogTitle: /property=["']og:title["'][^>]*content=["']([^"']+)["']/i,
  title: /<title>(.*?)<\/title>/i,
};

/**
 * Detect if a URL is a dynamic domain that should be handled by this connector.
 */
export function matchesDynamicDomain(url: string): boolean {
  return DYNAMIC_DOMAINS.some((pattern) => matchConnectorPattern(pattern, url));
}

function metadataFromJson(node: unknown): { title: string; kind?: string; date?: string } | null {
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = metadataFromJson(item);
      if (found) return found;
    }
    return null;
  }
  if (!node || typeof node !== 'object') return null;
  const item = node as Record<string, unknown>;
  const graph = metadataFromJson(item['@graph']);
  if (graph) return graph;
  const title = [item.name, item.title].find(
    (v): v is string => typeof v === 'string' && !!v.trim(),
  );
  if (!title) return null;
  const types = Array.isArray(item['@type']) ? item['@type'] : [item['@type']];
  const kind = types.find(
    (v): v is string => typeof v === 'string' && ['Movie', 'TVEpisode', 'VideoObject'].includes(v),
  );
  return {
    title,
    ...(kind ? { kind } : {}),
    ...(typeof item.datePublished === 'string' ? { date: item.datePublished } : {}),
  };
}

/**
 * Extract metadata from HTML using JSON-LD or OpenGraph tags.
 */
export function extractMetadata(
  html: string,
): { title: string; kind?: string; date?: string } | null {
  const jsonLdMatch = html.match(SEO_PATTERNS.jsonLd);
  if (jsonLdMatch?.[1]) {
    try {
      const metadata = metadataFromJson(JSON.parse(jsonLdMatch[1]));
      if (metadata) return metadata;
    } catch {
      // fall through to fallback
    }
  }

  const ogTitleMatch = html.match(SEO_PATTERNS.ogTitle);
  if (ogTitleMatch?.[1]) {
    return { title: ogTitleMatch[1] };
  }

  const titleMatch = html.match(SEO_PATTERNS.title);
  if (titleMatch?.[1]) {
    return { title: titleMatch[1] };
  }

  return null;
}

/**
 * Extract player info from HTML using player templates.
 */
export function extractPlayerInfo(
  html: string,
  playerType: 'jwplayer' | 'vidcloud',
): { title?: string } | null {
  const template = PLAYER_TEMPLATES[playerType];
  if (!template) return null;

  const titleMatch = html.match(
    new RegExp(`class=["']${template.titleClass}["'][^>]*>(.*?)<`, 'i'),
  );
  if (titleMatch?.[1]) {
    return { title: titleMatch[1].trim() };
  }

  return null;
}

/** The two things a page can tell this connector: where it is and what it says about itself. */
export interface DynamicPage {
  url: string;
  html: string;
  now?: number;
}

/**
 * Identity-only read for a domain-hopping streaming site: the connector claims the origin
 * but knows nothing about the markup, so it reports what the page's own SEO metadata says
 * and nothing else. Returns null rather than inventing a title, which would poison the
 * history with a fake entry the user cannot correct.
 *
 * Playback position is deliberately absent (progress 0): the generic video connector owns
 * the player, this only owns the title on domains it recognises.
 */
export function readDynamicState(page: DynamicPage): MediaState | null {
  if (
    !matchesDynamicDomain(page.url) ||
    !Number.isSafeInteger(page.now ?? Date.now()) ||
    (page.now ?? 0) < 0
  )
    return null;
  const metadata = extractMetadata(page.html);
  const rawTitle = metadata?.title?.trim();
  if (!rawTitle) return null;
  // ponytail: only TVEpisode is distinguished; extend the @type map when a site reports
  // TVSeries/TVEpisode variants this misses.
  const kind = metadata?.kind === 'TVEpisode' ? 'show' : 'movie';
  return {
    connectorId: 'dynamic',
    kind,
    url: page.url,
    rawTitle,
    progress: 0,
    paused: false,
    capturedAt: page.now ?? Date.now(),
  };
}

/**
 * Everything this connector reports for one page: the player if the page has one, and
 * otherwise only what the page's own metadata says about itself.
 *
 * The player branch is not optional, and it is the difference between this connector working
 * and it silently disabling video scrobbling on every domain it claims. Registration hands the
 * page to this connector and the generic video connector is only consulted by `pickConnector`
 * when nothing in the registry matches, so a version that reported identity alone would report
 * `progress: 0` on every heartbeat and the tracker would never open a session.
 */
export function readDynamicPage(
  doc: DocumentLike,
  url: string,
  html: string,
  now: number,
): MediaState | null {
  if (!matchesDynamicDomain(url)) return null;
  const playing = readVideoState(doc, url, now);
  if (playing) return inheritPlayback(playing, { ...playing, connectorId: 'dynamic' });
  return readDynamicState({ url, html, now });
}

/**
 * The dynamic connector; handles streaming sites with dynamic domains.
 *
 * It stays last in the registry: a site-specific connector for the same origin is more
 * accurate, and this one only fills the gap the domain list creates.
 */
export const dynamic: Connector = {
  id: 'dynamic',
  kind: 'movie',
  matches: [...DYNAMIC_DOMAINS],

  read(): MediaState | null {
    // Guarded so the module stays importable outside a page (tests, background worker).
    if (typeof window === 'undefined' || typeof document === 'undefined') return null;
    const doc = document as unknown as DocumentLike;
    const url = window.location.href;
    if (!matchesDynamicDomain(url)) return null;
    const now = Date.now();
    const playing = readVideoState(doc, url, now);
    if (playing) return inheritPlayback(playing, { ...playing, connectorId: 'dynamic' });
    // Read only metadata fields. Do not serialize the document or private page content.
    let metadata: ReturnType<typeof metadataFromJson> = null;
    for (const script of Array.from(doc.querySelectorAll('script[type="application/ld+json"]'))) {
      try {
        metadata = metadataFromJson(JSON.parse(script.textContent ?? ''));
        if (metadata) break;
      } catch {
        // Malformed metadata is not a title.
      }
    }
    const title = (
      metadata?.title ??
      doc.querySelector('meta[property="og:title"]')?.getAttribute('content') ??
      doc.title
    ).trim();
    if (!title) return null;
    return {
      connectorId: 'dynamic',
      kind: metadata?.kind === 'TVEpisode' ? 'show' : 'movie',
      url,
      rawTitle: title,
      progress: 0,
      paused: false,
      capturedAt: now,
    };
  },
};

export default dynamic;
