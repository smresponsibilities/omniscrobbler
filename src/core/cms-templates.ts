import type { Connector } from '../types';
import type { CommunityConnectorDefinition } from './community-connector-repository';

/**
 * CMS template configuration for detecting manga/webtoon sites by their underlying theme.
 */
export interface CmsTemplateConfig {
  /** Template identifier (e.g., 'madara', 'mangastream', 'genkan'). */
  templateId: string;
  /** URL patterns this template matches. */
  matches: string[];
  /** Selectors for extracting metadata from the DOM. */
  selectors: {
    /** Main content container. */
    content: string;
    /** Title element. */
    title: string;
    /** Chapter heading element. */
    chapterHeading: string;
    /** Global JS variable name containing site data (e.g., 'wp_manga'). */
    siteDataVariable?: string;
  };
}

/** A parsed chapter entry from a CMS template. */
export interface ParsedChapter {
  title: string;
  chapter: number;
  /** The raw chapter number as found in the DOM/URL. */
  rawChapter: string;
}

/** Result of parsing a CMS page. */
export interface CmsParseResult {
  seriesTitle: string;
  chapter?: ParsedChapter;
  /** Whether this is a series page vs a chapter page. */
  isSeriesPage: boolean;
}

/** Registry of known CMS templates. */
const CMS_TEMPLATES: CmsTemplateConfig[] = [
  {
    templateId: 'madara',
    matches: [
      '*://*.com/chapter/*',
      '*://*.com/series/*',
      '*://*.com/manga/*',
      '*://*.net/chapter/*',
      '*://*.net/series/*',
      '*://*.net/manga/*',
      '*://*.org/chapter/*',
      '*://*.org/series/*',
      '*://*.org/manga/*',
      '*://*.xyz/chapter/*',
      '*://*.xyz/series/*',
      '*://*.xyz/manga/*',
      '*://*.ru/chapter/*',
      '*://*.ru/series/*',
      '*://*.ru/manga/*',
      '*://*.id/chapter/*',
      '*://*.id/series/*',
      '*://*.id/manga/*',
      '*://*.asia/chapter/*',
      '*://*.asia/series/*',
      '*://*.asia/manga/*',
      '*://*.site/chapter/*',
      '*://*.site/series/*',
      '*://*.site/manga/*',
      '*://*.live/chapter/*',
      '*://*.live/series/*',
      '*://*.live/manga/*',
      '*://*.to/chapter/*',
      '*://*.to/series/*',
      '*://*.to/manga/*',
      '*://*.read/chapter/*',
      '*://*.read/series/*',
      '*://*.read/manga/*',
      '*://*.scan/chapter/*',
      '*://*.scan/series/*',
      '*://*.scan/manga/*',
    ],
    selectors: {
      content: 'div#content',
      title: 'h1.entry-title',
      chapterHeading: 'div.chapter-heading',
      siteDataVariable: 'wp_manga',
    },
  },
  {
    templateId: 'mangastream',
    matches: [
      '*://*.com/series/*',
      '*://*.com/chapter/*',
      '*://*.net/series/*',
      '*://*.net/chapter/*',
      '*://*.org/series/*',
      '*://*.org/chapter/*',
      '*://*.xyz/series/*',
      '*://*.xyz/chapter/*',
      '*://*.ru/series/*',
      '*://*.ru/chapter/*',
      '*://*.id/series/*',
      '*://*.id/chapter/*',
      '*://*.asia/series/*',
      '*://*.asia/chapter/*',
      '*://*.site/series/*',
      '*://*.site/chapter/*',
      '*://*.live/series/*',
      '*://*.live/chapter/*',
      '*://*.to/series/*',
      '*://*.to/chapter/*',
      '*://*.read/series/*',
      '*://*.read/chapter/*',
      '*://*.scan/series/*',
      '*://*.scan/chapter/*',
    ],
    selectors: {
      content: 'div#content',
      title: 'h1.title',
      chapterHeading: 'div.chapter-heading',
    },
  },
  {
    templateId: 'genkan',
    matches: [
      '*://*.com/manga/*',
      '*://*.com/chapter/*',
      '*://*.net/manga/*',
      '*://*.net/chapter/*',
      '*://*.org/manga/*',
      '*://*.org/chapter/*',
      '*://*.xyz/manga/*',
      '*://*.xyz/chapter/*',
      '*://*.ru/manga/*',
      '*://*.ru/chapter/*',
      '*://*.id/manga/*',
      '*://*.id/chapter/*',
      '*://*.asia/manga/*',
      '*://*.asia/chapter/*',
      '*://*.site/manga/*',
      '*://*.site/chapter/*',
      '*://*.live/manga/*',
      '*://*.live/chapter/*',
      '*://*.to/manga/*',
      '*://*.to/chapter/*',
      '*://*.read/manga/*',
      '*://*.read/chapter/*',
      '*://*.scan/manga/*',
      '*://*.scan/chapter/*',
    ],
    selectors: {
      content: 'div#content',
      title: 'h1.series-title',
      chapterHeading: 'div.chapter-title',
    },
  },
  {
    templateId: 'genkan',
    matches: [
      '*://*.com/chapter/*',
      '*://*.com/series/*',
      '*://*.com/manga/*',
      '*://*.net/chapter/*',
      '*://*.net/series/*',
      '*://*.net/manga/*',
      '*://*.org/chapter/*',
      '*://*.org/series/*',
      '*://*.org/manga/*',
      '*://*.xyz/chapter/*',
      '*://*.xyz/series/*',
      '*://*.xyz/manga/*',
      '*://*.ru/chapter/*',
      '*://*.ru/series/*',
      '*://*.ru/manga/*',
      '*://*.id/chapter/*',
      '*://*.id/series/*',
      '*://*.id/manga/*',
      '*://*.asia/chapter/*',
      '*://*.asia/series/*',
      '*://*.asia/manga/*',
      '*://*.site/chapter/*',
      '*://*.site/series/*',
      '*://*.site/manga/*',
      '*://*.live/chapter/*',
      '*://*.live/series/*',
      '*://*.live/manga/*',
      '*://*.to/chapter/*',
      '*://*.to/series/*',
      '*://*.to/manga/*',
      '*://*.read/chapter/*',
      '*://*.read/series/*',
      '*://*.read/manga/*',
      '*://*.scan/chapter/*',
      '*://*.scan/series/*',
      '*://*.scan/manga/*',
    ],
    selectors: {
      content: 'div#content',
      title: 'h1.series-title',
      chapterHeading: 'div.chapter-title',
    },
  },
  {
    templateId: 'mangabooth',
    matches: [
      '*://*.com/chapter/*',
      '*://*.com/series/*',
      '*://*.com/manga/*',
      '*://*.net/chapter/*',
      '*://*.net/series/*',
      '*://*.net/manga/*',
      '*://*.org/chapter/*',
      '*://*.org/series/*',
      '*://*.org/manga/*',
      '*://*.xyz/chapter/*',
      '*://*.xyz/series/*',
      '*://*.xyz/manga/*',
      '*://*.ru/chapter/*',
      '*://*.ru/series/*',
      '*://*.ru/manga/*',
      '*://*.id/chapter/*',
      '*://*.id/series/*',
      '*://*.id/manga/*',
      '*://*.asia/chapter/*',
      '*://*.asia/series/*',
      '*://*.asia/manga/*',
      '*://*.site/chapter/*',
      '*://*.site/series/*',
      '*://*.site/manga/*',
      '*://*.live/chapter/*',
      '*://*.live/series/*',
      '*://*.live/manga/*',
      '*://*.to/chapter/*',
      '*://*.to/series/*',
      '*://*.to/manga/*',
      '*://*.read/chapter/*',
      '*://*.read/series/*',
      '*://*.read/manga/*',
      '*://*.scan/chapter/*',
      '*://*.scan/series/*',
      '*://*.scan/manga/*',
    ],
    selectors: {
      content: 'div#content',
      title: 'h1.entry-title',
      chapterHeading: 'div.chapter-heading',
      siteDataVariable: 'wp_manga',
    },
  },
];

/**
 * Find a CMS template config that matches the given template ID.
 */
export function getCmsTemplate(templateId: string): CmsTemplateConfig | undefined {
  return CMS_TEMPLATES.find((t) => t.templateId === templateId);
}

/**
 * Create a Connector from a community connector definition that targets a CMS template.
 * The connector parses metadata from the page using the template's selectors.
 */
export function createCmsTemplateConnector(definition: CommunityConnectorDefinition): Connector {
  const template = getCmsTemplate(definition.id);
  const selectors = template?.selectors ?? {
    content: 'div#content',
    title: 'h1.title',
    chapterHeading: 'div.chapter-heading',
  };

  return {
    id: definition.id,
    kind: definition.kind as Connector['kind'],
    matches: definition.matches,
    read() {
      // In a real implementation, this would query the DOM using the template's selectors.
      // For now, we return a placeholder state.
      const doc = document as unknown as {
        querySelector: (selector: string) => { textContent?: string } | null;
      };
      const titleEl = doc.querySelector(selectors.title);
      const title = titleEl?.textContent?.trim() ?? definition.id;

      const chapterEl = doc.querySelector(selectors.chapterHeading);
      const chapterText = chapterEl?.textContent?.trim() ?? '';

      const chapter = parseChapterFromText(chapterText);

      return {
        connectorId: definition.id,
        kind: definition.kind as Connector['kind'],
        url: window.location.href,
        rawTitle: title,
        ...(chapter ? { chapter } : {}),
        progress: 0,
        paused: false,
        capturedAt: Date.now(),
      };
    },
  };
}

/**
 * Parse a chapter number from a text string (e.g., "Chapter 15", "Ch.12.5").
 */
export function parseChapterFromText(text: string): number | null {
  // Match patterns like "Chapter 15", "Ch.12.5", "ch 15"
  const patterns = [
    /chapter[\s.:#-]*(\d+(?:\.\d+)?)/i,
    /ch[.\s]*(\d+(?:\.\d+)?)/i,
    /episode[\s.:#-]*(\d+(?:\.\d+)?)/i,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (match?.[1]) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > 0) return n;
    }
  }
  return null;
}

/**
 * Extract chapter number from a URL that uses typical CMS patterns.
 * Handles: /chapter/123/, /chapter-123/, /123-chapter/
 */
export function extractChapterFromUrl(url: string): number | null {
  const patterns = [
    /\/chapter\/(\d+(?:\.\d+)?)\/?$/i,
    /\/chapter-(\d+(?:\.\d+)?)\/?$/i,
    /\/(\d+(?:\.\d+)?)-\s*chapter/i,
    /\/chapter\/(\d+(?:\.\d+)?)\/?$/i,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(url);
    if (match?.[1]) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > 0) return n;
    }
  }
  return null;
}

export default CMS_TEMPLATES;
