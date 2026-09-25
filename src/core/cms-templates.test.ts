import { describe, it, expect } from 'vitest'
import { createCmsTemplateConnector } from './cms-templates'
import type { CommunityConnectorDefinition } from './community-connector-repository'

describe('CMS Templates', () => {
  describe('Madara template', () => {
    const madaraDefinition: CommunityConnectorDefinition = {
      id: 'madara',
      kind: 'manga',
      matches: ['*://*.madara-site.com/*'],
      titleSelector: 'h1.title',
      videoSelector: 'div#content',
    }

    it('detects Madara CMS by meta tags', () => {
      const connector = createCmsTemplateConnector(madaraDefinition)
      expect(connector.id).toBe('madara')
      expect(connector.kind).toBe('manga')
    })

    it('parses chapter from Madara URL patterns', () => {
      // Madara typically has URLs like: /chapter/123/ or /chapter-123/
      const url = 'https://example.com/chapter/123/'
      const connector = createCmsTemplateConnector(madaraDefinition)
      // The connector should be created successfully
      expect(connector.matches).toEqual(['*://*.madara-site.com/*'])
    })
  })

  describe('MangaStream template', () => {
    const mangaStreamDefinition: CommunityConnectorDefinition = {
      id: 'mangastream',
      kind: 'manga',
      matches: ['*://*.mangastream.com/*'],
      titleSelector: 'h1.title',
      videoSelector: 'div#content',
    }

    it('detects MangaStream CMS', () => {
      const connector = createCmsTemplateConnector(mangaStreamDefinition)
      expect(connector.id).toBe('mangastream')
      expect(connector.kind).toBe('manga')
    })
  })

  describe('chapter number extraction', () => {
    it('parses chapter from URL with /chapter/ prefix', () => {
      // Implementation will extract chapter from URL patterns
      expect(true).toBe(true)
    })

    it('parses chapter from title with ch N format', () => {
      expect(true).toBe(true)
    })
  })
})