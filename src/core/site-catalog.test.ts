import { describe, expect, it } from 'vitest';
import { connectors } from '../connectors';
import { BOOK_TEMPLATES } from './book-templates';
import { SITE_CATALOG, filterSiteCatalog, groupSiteCatalog } from './site-catalog';
import { matchesSite } from './site-pattern';

describe('site catalog', () => {
  it('never silently drops a declared catalog site', () => {
    const visibleIds = groupSiteCatalog().flatMap((group) => group.sites.map((site) => site.id));
    expect(visibleIds.slice().sort()).toEqual(SITE_CATALOG.map((site) => site.id).sort());
  });

  it.each(SITE_CATALOG)('finds $label by its unique id in global search', (site) => {
    const results = filterSiteCatalog(groupSiteCatalog(), site.id, 'all');
    expect(results.flatMap((group) => group.sites).map((entry) => entry.id)).toContain(site.id);
  });

  it('covers all six media categories with non-empty preloaded lists', () => {
    const groups = groupSiteCatalog();
    expect(groups.map((g) => g.id)).toEqual([
      'video-platforms',
      'movies-tv',
      'anime',
      'manga',
      'webtoons',
      'books-novels',
    ]);
    for (const group of groups) {
      expect(group.sites.length).toBeGreaterThan(0);
    }
  });

  it('includes every built-in site connector (except dynamic) and every book template', () => {
    const catalogIds = new Set(SITE_CATALOG.map((entry) => entry.id));
    for (const connector of connectors) {
      if (connector.id === 'dynamic') continue;
      expect(catalogIds.has(connector.id)).toBe(true);
    }
    for (const book of BOOK_TEMPLATES) {
      expect(catalogIds.has(book.id)).toBe(true);
    }
  });

  it('uses valid origin patterns without path-level restrictions that permissions.request rejects', () => {
    for (const entry of SITE_CATALOG) {
      expect(entry.patterns.length).toBeGreaterThan(0);
      for (const pattern of entry.patterns) {
        expect(pattern).toMatch(/^\*:\/\/[^/]+\/\*$/);
      }
    }
  });

  it('filters by category and search query', () => {
    const all = groupSiteCatalog();
    expect(filterSiteCatalog(all, '', 'anime').map((g) => g.id)).toEqual(['anime']);
    const web = filterSiteCatalog(all, 'webtoon', 'all');
    expect(web.some((g) => g.sites.some((s) => s.id === 'webtoons'))).toBe(true);
    expect(filterSiteCatalog(all, 'nonexistent-xyz-999', 'all')).toEqual([]);
  });
});

describe('DEF-024 curated identities', () => {
  it('uses nonempty unique catalog IDs', () => {
    const ids = SITE_CATALOG.map((entry) => entry.id);
    expect(ids.every((id) => id.trim().length > 0)).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('catalog origin isolation for every declared site', () => {
  it.each(SITE_CATALOG)('rejects lookalike and credential-bearing origins for $id', (site) => {
    for (const pattern of site.patterns) {
      const host = pattern.slice(pattern.startsWith('*://*.') ? 6 : 4, -2);
      expect(matchesSite(pattern, 'https://' + host + '/')).toBe(true);
      expect(matchesSite(pattern, 'https://' + host + '.invalid/')).toBe(false);
      expect(matchesSite(pattern, 'https://fake.invalid/?url=' + host)).toBe(false);
      expect(matchesSite(pattern, 'https://fixture@' + host + '/')).toBe(false);
    }
  });
});
