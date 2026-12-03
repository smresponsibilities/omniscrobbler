export type SiteCategoryId =
  'video-platforms' | 'movies-tv' | 'anime' | 'manga' | 'webtoons' | 'books-novels';

export interface SiteCatalogEntry {
  id: string;
  label: string;
  category: SiteCategoryId;
  patterns: readonly string[];
  connectorType: 'site' | 'book' | 'generic';
}

export interface SiteCategoryGroup {
  id: SiteCategoryId;
  label: string;
  sites: SiteCatalogEntry[];
}

export const SITE_CATEGORIES: ReadonlyArray<{ id: SiteCategoryId; label: string }> = [
  { id: 'video-platforms', label: 'Video Platforms' },
  { id: 'movies-tv', label: 'Movies & TV' },
  { id: 'anime', label: 'Anime' },
  { id: 'manga', label: 'Manga & Manhwa' },
  { id: 'webtoons', label: 'Webtoons' },
  { id: 'books-novels', label: 'Books & Web Novels' },
];

/**
 * Curated preloaded site catalog organized by media category.
 * Kept as pure data so Options -> Sites can render per-category lists and request
 * permissions per site or per category without bundling any host permissions by default.
 */
export const SITE_CATALOG: readonly SiteCatalogEntry[] = [
  // Video Platforms
  {
    id: 'youtube',
    label: 'YouTube',
    category: 'video-platforms',
    patterns: ['*://*.youtube.com/*'],
    connectorType: 'site',
  },
  {
    id: 'vimeo',
    label: 'Vimeo',
    category: 'video-platforms',
    patterns: ['*://*.vimeo.com/*'],
    connectorType: 'generic',
  },
  {
    id: 'dailymotion',
    label: 'Dailymotion',
    category: 'video-platforms',
    patterns: ['*://*.dailymotion.com/*'],
    connectorType: 'generic',
  },
  {
    id: 'archive-org',
    label: 'Internet Archive',
    category: 'video-platforms',
    patterns: ['*://*.archive.org/*'],
    connectorType: 'generic',
  },

  // Movies & TV
  {
    id: 'netflix',
    label: 'Netflix',
    category: 'movies-tv',
    patterns: ['*://*.netflix.com/*'],
    connectorType: 'site',
  },
  {
    id: 'amazon-prime',
    label: 'Amazon Prime Video',
    category: 'movies-tv',
    patterns: ['*://*.primevideo.com/*', '*://*.amazon.com/*'],
    connectorType: 'site',
  },
  {
    id: 'disney-plus',
    label: 'Disney+',
    category: 'movies-tv',
    patterns: ['*://*.disneyplus.com/*'],
    connectorType: 'site',
  },
  {
    id: 'max',
    label: 'Max',
    category: 'movies-tv',
    patterns: ['*://*.max.com/*', '*://*.hbomax.com/*'],
    connectorType: 'site',
  },
  {
    id: 'hulu',
    label: 'Hulu',
    category: 'movies-tv',
    patterns: ['*://*.hulu.com/*'],
    connectorType: 'generic',
  },
  {
    id: 'apple-tv',
    label: 'Apple TV+',
    category: 'movies-tv',
    patterns: ['*://*.tv.apple.com/*'],
    connectorType: 'generic',
  },
  {
    id: 'paramount-plus',
    label: 'Paramount+',
    category: 'movies-tv',
    patterns: ['*://*.paramountplus.com/*'],
    connectorType: 'generic',
  },
  {
    id: 'peacock',
    label: 'Peacock',
    category: 'movies-tv',
    patterns: ['*://*.peacocktv.com/*'],
    connectorType: 'generic',
  },
  {
    id: 'tubi',
    label: 'Tubi',
    category: 'movies-tv',
    patterns: ['*://*.tubitv.com/*'],
    connectorType: 'site',
  },
  {
    id: 'pluto-tv',
    label: 'Pluto TV',
    category: 'movies-tv',
    patterns: ['*://*.pluto.tv/*'],
    connectorType: 'site',
  },
  {
    id: 'plex',
    label: 'Plex',
    category: 'movies-tv',
    patterns: ['*://*.plex.tv/*', '*://localhost/*'],
    connectorType: 'site',
  },
  {
    id: 'mubi',
    label: 'MUBI',
    category: 'movies-tv',
    patterns: ['*://*.mubi.com/*'],
    connectorType: 'generic',
  },
  {
    id: 'shudder',
    label: 'Shudder',
    category: 'movies-tv',
    patterns: ['*://*.shudder.com/*'],
    connectorType: 'generic',
  },
  {
    id: 'kanopy',
    label: 'Kanopy',
    category: 'movies-tv',
    patterns: ['*://*.kanopy.com/*'],
    connectorType: 'generic',
  },
  {
    id: 'viki',
    label: 'Rakuten Viki',
    category: 'movies-tv',
    patterns: ['*://*.viki.com/*'],
    connectorType: 'generic',
  },
  {
    id: 'yesmovies',
    label: 'YesMovies',
    category: 'movies-tv',
    patterns: ['*://*.yesmovies.ac/*', '*://*.yesmovies.to/*'],
    connectorType: 'generic',
  },
  {
    id: 'fmovies',
    label: 'FMovies',
    category: 'movies-tv',
    patterns: ['*://*.fmovies.to/*', '*://*.fmovies.site/*'],
    connectorType: 'generic',
  },
  {
    id: 'flixhq',
    label: 'FlixHQ',
    category: 'movies-tv',
    patterns: ['*://*.flixhq.to/*', '*://*.flixhq.com/*'],
    connectorType: 'generic',
  },

  // Anime
  {
    id: 'crunchyroll',
    label: 'Crunchyroll',
    category: 'anime',
    patterns: ['*://*.crunchyroll.com/*'],
    connectorType: 'site',
  },
  {
    id: 'hidive',
    label: 'HIDIVE',
    category: 'anime',
    patterns: ['*://*.hidive.com/*'],
    connectorType: 'generic',
  },
  {
    id: 'animepahe',
    label: 'AnimePahe',
    category: 'anime',
    patterns: ['*://*.animepahe.ru/*'],
    connectorType: 'generic',
  },
  {
    id: 'animeflv',
    label: 'AnimeFLV',
    category: 'anime',
    patterns: ['*://*.animeflv.net/*'],
    connectorType: 'generic',
  },

  // Manga & Manhwa
  {
    id: 'mangadex',
    label: 'MangaDex',
    category: 'manga',
    patterns: ['*://*.mangadex.org/*'],
    connectorType: 'site',
  },
  {
    id: 'batoto',
    label: 'Bato.to',
    category: 'manga',
    patterns: ['*://*.bato.to/*'],
    connectorType: 'site',
  },
  {
    id: 'asurascans',
    label: 'Asura Scans',
    category: 'manga',
    patterns: ['*://*.asurascans.com/*'],
    connectorType: 'site',
  },
  {
    id: 'toonily',
    label: 'Toonily',
    category: 'manga',
    patterns: ['*://*.toonily.com/*'],
    connectorType: 'site',
  },
  {
    id: 'mangaplus',
    label: 'MANGA Plus',
    category: 'manga',
    patterns: ['*://*.mangaplus.shonenjump.com/*'],
    connectorType: 'generic',
  },
  {
    id: 'viz',
    label: 'VIZ Media',
    category: 'manga',
    patterns: ['*://*.viz.com/*'],
    connectorType: 'generic',
  },
  {
    id: 'mangamo',
    label: 'Mangamo',
    category: 'manga',
    patterns: ['*://*.mangamo.com/*'],
    connectorType: 'generic',
  },
  {
    id: 'bookwalker',
    label: 'BOOK WALKER',
    category: 'manga',
    patterns: ['*://*.bookwalker.jp/*'],
    connectorType: 'generic',
  },

  // Webtoons
  {
    id: 'webtoons',
    label: 'Webtoons',
    category: 'webtoons',
    patterns: ['*://*.webtoons.com/*'],
    connectorType: 'site',
  },
  {
    id: 'tapas',
    label: 'Tapas',
    category: 'webtoons',
    patterns: ['*://*.tapas.io/*'],
    connectorType: 'generic',
  },
  {
    id: 'comic-naver',
    label: 'Naver Webtoon',
    category: 'webtoons',
    patterns: ['*://*.comic.naver.com/*'],
    connectorType: 'generic',
  },
  {
    id: 'comico',
    label: 'Comico',
    category: 'webtoons',
    patterns: ['*://*.comico.jp/*'],
    connectorType: 'generic',
  },

  // Books & Web Novels
  {
    id: 'ao3',
    label: 'Archive of Our Own',
    category: 'books-novels',
    patterns: ['*://*.archiveofourown.org/*'],
    connectorType: 'site',
  },
  {
    id: 'royal-road',
    label: 'Royal Road',
    category: 'books-novels',
    patterns: ['*://*.royalroad.com/*', '*://*.royalroadl.com/*'],
    connectorType: 'site',
  },
  {
    id: 'webnovel',
    label: 'WebNovel',
    category: 'books-novels',
    patterns: ['*://*.webnovel.com/*'],
    connectorType: 'generic',
  },
  {
    id: 'goodreads',
    label: 'Goodreads',
    category: 'books-novels',
    patterns: ['*://*.goodreads.com/*'],
    connectorType: 'book',
  },
  {
    id: 'thestorygraph',
    label: 'The StoryGraph',
    category: 'books-novels',
    patterns: ['*://*.thestorygraph.com/*'],
    connectorType: 'book',
  },
  {
    id: 'openlibrary',
    label: 'Open Library',
    category: 'books-novels',
    patterns: ['*://*.openlibrary.org/*'],
    connectorType: 'book',
  },
  {
    id: 'hardcover',
    label: 'Hardcover',
    category: 'books-novels',
    patterns: ['*://*.hardcover.app/*'],
    connectorType: 'book',
  },
  {
    id: 'librarything',
    label: 'LibraryThing',
    category: 'books-novels',
    patterns: ['*://*.librarything.com/*'],
    connectorType: 'book',
  },
  {
    id: 'bookbub',
    label: 'BookBub',
    category: 'books-novels',
    patterns: ['*://*.bookbub.com/*'],
    connectorType: 'book',
  },
];

export function groupSiteCatalog(
  entries: readonly SiteCatalogEntry[] = SITE_CATALOG,
): SiteCategoryGroup[] {
  return SITE_CATEGORIES.map((category) => ({
    id: category.id,
    label: category.label,
    sites: entries.filter((entry) => entry.category === category.id),
  })).filter((group) => group.sites.length > 0);
}

export function filterSiteCatalog(
  groups: readonly SiteCategoryGroup[],
  query: string,
  category: SiteCategoryId | 'all',
): SiteCategoryGroup[] {
  const needle = query.trim().toLowerCase();
  return groups
    .filter((group) => category === 'all' || group.id === category)
    .map((group) => ({
      ...group,
      sites: needle
        ? group.sites.filter(
            (site) =>
              site.label.toLowerCase().includes(needle) ||
              site.id.toLowerCase().includes(needle) ||
              site.patterns.some((p) => p.toLowerCase().includes(needle)),
          )
        : group.sites,
    }))
    .filter((group) => group.sites.length > 0);
}
