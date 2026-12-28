import { describe, expect, it } from 'vitest';
import type { SiteCatalogEntry, SiteCategoryGroup } from '../core/site-catalog';
import {
  bareDomain,
  categoryProgress,
  describeTrackedSite,
  siteHealth,
  supportLabel,
} from './site-shelf';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 28, 12);

const CATALOG: SiteCatalogEntry[] = [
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
    id: 'royalroad',
    label: 'Royal Road',
    category: 'books-novels',
    patterns: ['*://*.royalroad.com/*'],
    connectorType: 'book',
  },
];

describe('bareDomain', () => {
  it('strips the scheme, wildcard subdomain and path wildcard from a match pattern', () => {
    expect(bareDomain('*://*.youtube.com/*')).toBe('youtube.com');
    expect(bareDomain('https://www.example.org/*')).toBe('www.example.org');
    expect(bareDomain('http://127.0.0.1/*')).toBe('127.0.0.1');
  });

  it('keeps a port, because routing is per exact origin', () => {
    expect(bareDomain('http://localhost:8080/*')).toBe('localhost:8080');
  });
});

describe('supportLabel', () => {
  it('names each connector type in plain words instead of internal ids', () => {
    expect(supportLabel('site')).toBe('Dedicated adapter');
    expect(supportLabel('book')).toBe('Book metadata + reader evidence');
    expect(supportLabel('generic')).toBe('Best-effort detection');
  });
});

describe('siteHealth', () => {
  it('reports a site with recent activity as active', () => {
    expect(siteHealth(NOW - 2 * DAY, NOW)).toBe('active');
  });

  it('reports a site whose last activity is older than two weeks as stale', () => {
    expect(siteHealth(NOW - 15 * DAY, NOW)).toBe('stale');
  });

  it('reports a site with no recorded activity as quiet', () => {
    expect(siteHealth(undefined, NOW)).toBe('quiet');
  });
});

describe('describeTrackedSite', () => {
  it('uses the catalog label, category and support level for a catalog site', () => {
    expect(describeTrackedSite('*://*.youtube.com/*', CATALOG)).toEqual({
      label: 'YouTube',
      domain: 'youtube.com',
      support: 'Dedicated adapter',
      category: 'Video Platforms',
      glyph: 'video',
    });
  });

  it('falls back to the bare domain and best-effort detection for a custom site', () => {
    expect(describeTrackedSite('https://reader.example.org/*', CATALOG)).toEqual({
      label: 'reader.example.org',
      domain: 'reader.example.org',
      support: 'Best-effort detection',
      category: 'Custom site',
      glyph: 'globe',
    });
  });
});

describe('categoryProgress', () => {
  it('counts enabled and total sites per catalog category', () => {
    const groups: SiteCategoryGroup[] = [
      { id: 'video-platforms', label: 'Video Platforms', sites: CATALOG.slice(0, 2) },
      { id: 'books-novels', label: 'Books & Web Novels', sites: CATALOG.slice(2) },
    ];
    const enabled = (patterns: readonly string[]) => patterns.includes('*://*.youtube.com/*');
    expect(categoryProgress(groups, enabled)).toEqual([
      { id: 'video-platforms', label: 'Video Platforms', enabled: 1, total: 2 },
      { id: 'books-novels', label: 'Books & Web Novels', enabled: 0, total: 1 },
    ]);
  });
});
