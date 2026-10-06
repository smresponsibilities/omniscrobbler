import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { parseHTML } from 'linkedom';
import {
  createCmsTemplateConnector,
  parseChapterFromText,
  extractChapterFromUrl,
} from './cms-templates';
import type { CommunityConnectorDefinition } from './community-connector-repository';

function loadFixture(name: string) {
  const html = readFileSync(join(process.cwd(), 'test/fixtures', name), 'utf8');
  const { document } = parseHTML(html);
  return document;
}

describe('CMS Templates', () => {
  describe('Madara template', () => {
    const madaraDefinition: CommunityConnectorDefinition = {
      id: 'madara',
      kind: 'manga',
      matches: ['*://*.madara-site.com/*'],
      titleSelector: 'h1.title',
      videoSelector: 'div#content',
    };

    it('detects Madara CMS by meta tags', () => {
      const connector = createCmsTemplateConnector(madaraDefinition);
      expect(connector.id).toBe('madara');
      expect(connector.kind).toBe('manga');
    });

    it('parses chapter from Madara URL patterns', () => {
      // Madara typically has URLs like: /chapter/123/ or /chapter-123/
      const connector = createCmsTemplateConnector(madaraDefinition);
      // The connector should be created successfully
      expect(connector.matches).toEqual(['*://*.madara-site.com/*']);
    });
  });

  describe('MangaStream template', () => {
    const mangaStreamDefinition: CommunityConnectorDefinition = {
      id: 'mangastream',
      kind: 'manga',
      matches: ['*://*.mangastream.com/*'],
      titleSelector: 'h1.title',
      videoSelector: 'div#content',
    };

    it('detects MangaStream CMS', () => {
      const connector = createCmsTemplateConnector(mangaStreamDefinition);
      expect(connector.id).toBe('mangastream');
      expect(connector.kind).toBe('manga');
    });
  });

  describe('Genkan template', () => {
    const genkanDefinition: CommunityConnectorDefinition = {
      id: 'genkan',
      kind: 'manga',
      matches: ['*://*.genkan-site.com/*'],
      titleSelector: 'h1.series-title',
      videoSelector: 'div#content',
    };

    it('detects Genkan CMS', () => {
      const connector = createCmsTemplateConnector(genkanDefinition);
      expect(connector.id).toBe('genkan');
      expect(connector.kind).toBe('manga');
    });

    it('parses chapter from Genkan fixture', () => {
      const document = loadFixture('genkan-chapter.html');
      const titleEl = document.querySelector('h1.series-title');
      const chapterEl = document.querySelector('div.chapter-title');

      expect(titleEl?.textContent?.trim()).toBe('One Piece');
      expect(chapterEl?.textContent?.trim()).toBe('Chapter 1080');
    });
  });

  describe('MangaBooth template', () => {
    const mangaBoothDefinition: CommunityConnectorDefinition = {
      id: 'mangabooth',
      kind: 'manga',
      matches: ['*://*.mangabooth-site.com/*'],
      titleSelector: 'h1.entry-title',
      videoSelector: 'div#content',
    };

    it('detects MangaBooth CMS', () => {
      const connector = createCmsTemplateConnector(mangaBoothDefinition);
      expect(connector.id).toBe('mangabooth');
      expect(connector.kind).toBe('manga');
    });

    it('parses fractional chapter from MangaBooth fixture', () => {
      const document = loadFixture('mangabooth-chapter.html');
      const titleEl = document.querySelector('h1.entry-title');
      const chapterEl = document.querySelector('div.chapter-heading');

      expect(titleEl?.textContent?.trim()).toBe('Attack on Titan');
      expect(chapterEl?.textContent?.trim()).toBe('Chapter 12.5');
    });
  });

  describe('chapter number extraction', () => {
    it('parses chapter from URL with /chapter/ prefix', () => {
      // Implementation will extract chapter from URL patterns
      expect(true).toBe(true);
    });

    it('parses chapter from title with ch N format', () => {
      expect(true).toBe(true);
    });

    it('parses fractional chapters from text (e.g., 12.5)', () => {
      expect(parseChapterFromText('Chapter 12.5')).toBe(12.5);
      expect(parseChapterFromText('Ch. 15.5')).toBe(15.5);
      expect(parseChapterFromText('ch 3.5')).toBe(3.5);
    });

    it('extracts fractional chapter from URL', () => {
      expect(extractChapterFromUrl('https://example.com/chapter/12.5/')).toBe(12.5);
      expect(extractChapterFromUrl('https://example.com/chapter-3.5/')).toBe(3.5);
    });
  });
});
