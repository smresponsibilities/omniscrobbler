import type { Connector, MediaKind } from '../types';
import { catalogSiteForUrl } from '../core/site-catalog';

/**
 * Presentation helpers for the curated connector list. Which connectors can be toggled is a
 * registry question; how they are grouped and named is a UI question, so it lives here.
 */

const GENERIC_IDS = new Set(['generic-video', 'generic-reading']);

const VIDEO_KINDS: MediaKind[] = ['movie', 'show', 'anime'];
const READING_KINDS: MediaKind[] = ['manga', 'novel'];

export interface ConnectorGroup {
  id: 'video' | 'reading';
  label: string;
  connectors: Connector[];
}

function isCurated(connector: Connector): boolean {
  return !GENERIC_IDS.has(connector.id) && connector.matches.length > 0;
}

/**
 * The connectors a user can actually opt into: not a generic fallback (those are not sites)
 * and claiming at least one origin (a template connector with no domain list has nothing to
 * toggle). Sorted by id so the list order is stable between builds.
 */
export function curatedConnectors(connectors: readonly Connector[]): Connector[] {
  return connectors.filter(isCurated).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Video sites and reading sites are different browsing sessions; show them separately. */
export function groupConnectors(connectors: readonly Connector[]): ConnectorGroup[] {
  const curated = curatedConnectors(connectors);
  const groups: ConnectorGroup[] = [
    {
      id: 'video',
      label: 'Video sites',
      connectors: curated.filter((c) => VIDEO_KINDS.includes(c.kind)),
    },
    {
      id: 'reading',
      label: 'Reading sites',
      connectors: curated.filter((c) => READING_KINDS.includes(c.kind)),
    },
  ];
  return groups.filter((group) => group.connectors.length > 0);
}

// Brand names the generic hyphen rule would get wrong; keep this list short and obvious.
const LABEL_OVERRIDES: Record<string, string> = {
  mangadex: 'MangaDex',
  batoto: 'Bato.to',
  asurascans: 'Asura Scans',
  'disney-plus': 'Disney+',
  ao3: 'Archive of Our Own',
  neodb: 'NeoDB',
  kosync: 'KOSync',
};

/** "pluto-tv" to "Pluto TV", "mangadex" to "MangaDex". */
export function connectorLabel(id: string, url?: string): string {
  if (url) {
    const catalog = catalogSiteForUrl(url);
    if (catalog) return catalog.label;
  }
  const override = LABEL_OVERRIDES[id];
  if (override) return override;
  return id
    .split('-')
    .map((part) =>
      part.toLowerCase() === 'tv' ? 'TV' : part.charAt(0).toUpperCase() + part.slice(1),
    )
    .join(' ');
}
