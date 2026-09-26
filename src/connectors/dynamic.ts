import type { MediaState, Connector } from '../types';

// Top 100 video streaming sites with dynamic domain patterns
// ponytail: domain list is a static config; swap in a CDN-hosted list later
const DYNAMIC_DOMAINS = [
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
  return DYNAMIC_DOMAINS.some((pattern) => patternToRegex(pattern)?.test(url) ?? false);
}

/**
 * Convert a match-pattern string to a RegExp for testing.
 */
function patternToRegex(pattern: string): RegExp | null {
  const parsed = /^(\*|https?|wss?):\/\/(\*|(?:\*\.)?[^*/]+)\/(.*)$/.exec(pattern);
  if (!parsed) return null;
  const [, scheme = '', host = '', rawPath = '*'] = parsed;
  const schemeRe = scheme === '*' ? 'https?' : scheme;
  let hostRe: string;
  if (host === '*') {
    hostRe = '[^/]+';
  } else if (host.startsWith('*.')) {
    hostRe = `([^/]+\\.)?${escapeRegExp(host.slice(2))}`;
  } else {
    hostRe = escapeRegExp(host);
  }
  const pathRe = escapeRegExp(rawPath || '*').replace(/\\\*$/g, '.*');
  return new RegExp(`^${schemeRe}://${hostRe}/${pathRe}$`);
}

/**
 * Escape special regex characters in a string.
 */
function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Extract metadata from HTML using JSON-LD or OpenGraph tags.
 */
export function extractMetadata(
  html: string,
): { title: string; kind?: string; date?: string } | null {
  const jsonLdMatch = html.match(SEO_PATTERNS.jsonLd);
  if (jsonLdMatch) {
    try {
      const json = JSON.parse(jsonLdMatch[1]);
      const item = Array.isArray(json) ? json[0] : json;
      return {
        title: item.name || item.title || '',
        kind: item['@type'],
        date: item.datePublished,
      };
    } catch {
      // fall through to fallback
    }
  }

  const ogTitleMatch = html.match(SEO_PATTERNS.ogTitle);
  if (ogTitleMatch) {
    return { title: ogTitleMatch[1] };
  }

  const titleMatch = html.match(SEO_PATTERNS.title);
  if (titleMatch) {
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
  if (titleMatch) {
    return { title: titleMatch[1].trim() };
  }

  return null;
}

/**
 * The dynamic connector — handles streaming sites with dynamic domains.
 */
export const dynamic: Connector = {
  id: 'dynamic',
  kind: 'movie',
    matches: [...DYNAMIC_DOMAINS],

  async read(): Promise<MediaState | null> {
    const url = window.location.href;
    if (!matchesDynamicDomain(url)) return null;

    // ponytail: placeholder read; full DOM parsing is in site-specific connectors

    // In a real content script, this would read from the DOM.
    // For now, we return a placeholder state.
    return {
      connectorId: 'dynamic',
      kind: 'movie',
      url,
      rawTitle: 'Dynamic Site Title',
      progress: 0,
      paused: false,
      capturedAt: Date.now(),
    };
  },
};

export default dynamic;
