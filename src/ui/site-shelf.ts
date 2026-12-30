import {
  SITE_CATALOG,
  SITE_CATEGORIES,
  type SiteCatalogEntry,
  type SiteCategoryGroup,
  type SiteCategoryId,
} from '../core/site-catalog';
import { permissionPattern } from '../core/site-pattern';
import { glyphFor, type GlyphName } from './glyphs';

/** The host a user recognises, never the match pattern: `*://*.youtube.com/*` → `youtube.com`. */
export function bareDomain(pattern: string): string {
  return pattern.replace(/^(?:\*|https?):\/\/(?:\*\.)?/, '').replace(/\/\*$/, '');
}

export function supportLabel(type: SiteCatalogEntry['connectorType']): string {
  if (type === 'site') return 'Dedicated adapter';
  if (type === 'book') return 'Book metadata + reader evidence';
  return 'Best-effort detection';
}

export type SiteHealth = 'active' | 'stale' | 'quiet';

/** Activity older than this reads as "worth a look": the connector may have stopped matching. */
const STALE_AFTER_MS = 14 * 86_400_000;

export function siteHealth(lastRead: number | undefined, now = Date.now()): SiteHealth {
  if (lastRead === undefined) return 'quiet';
  return now - lastRead > STALE_AFTER_MS ? 'stale' : 'active';
}

export interface TrackedSiteSummary {
  label: string;
  domain: string;
  support: string;
  category: string;
  glyph: GlyphName;
}

export function describeTrackedSite(
  pattern: string,
  catalog: readonly SiteCatalogEntry[] = SITE_CATALOG,
): TrackedSiteSummary {
  const domain = bareDomain(pattern);
  const entry = catalog.find((site) =>
    site.patterns.some((candidate) => permissionPattern(candidate) === pattern),
  );
  if (!entry)
    return {
      label: domain,
      domain,
      support: supportLabel('generic'),
      category: 'Custom site',
      glyph: 'globe',
    };
  const category = SITE_CATEGORIES.find((item) => item.id === entry.category)?.label ?? '';
  return {
    label: entry.label,
    domain,
    support: supportLabel(entry.connectorType),
    category,
    glyph: glyphFor(entry.category),
  };
}

export interface CategoryProgress {
  id: SiteCategoryId;
  label: string;
  enabled: number;
  total: number;
}

export function categoryProgress(
  groups: readonly SiteCategoryGroup[],
  isEnabled: (patterns: readonly string[]) => boolean,
): CategoryProgress[] {
  return groups.map((group) => ({
    id: group.id,
    label: group.label,
    enabled: group.sites.filter((site) => isEnabled(site.patterns)).length,
    total: group.sites.length,
  }));
}
