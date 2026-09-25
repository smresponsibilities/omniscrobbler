import type { MediaKind, MediaState, Connector } from '../types'

// Top 50 video streaming sites with dynamic domain patterns
// ponytail: domain list is a static config; swap in a CDN-hosted list later
const DYNAMIC_DOMAINS = [
  /.*\.streaming-site-1\.com/,
  /.*\.streaming-site-2\.com/,
  /.*\.example-streaming-site\.com/,
  /.*\.vidcloud\.com/,
  /.*\.mp4upload\.com/,
  /.*\.streamlare\.com/,
]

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
}

// SEO metadata patterns
const SEO_PATTERNS = {
  jsonLd: /<script[^>]*type=["']application\/ld\+json["'][^>]*>(.*?)<\/script>/is,
  ogTitle: /property=["']og:title["'][^>]*content=["']([^"']+)["']/i,
  title: /<title>(.*?)<\/title>/i,
}

/**
 * Detect if a URL is a dynamic domain that should be handled by this connector.
 */
export function matchesDynamicDomain(url: string): boolean {
  return DYNAMIC_DOMAINS.some((pattern) => pattern.test(url))
}

/**
 * Extract metadata from HTML using JSON-LD or OpenGraph tags.
 */
export function extractMetadata(html: string): { title: string; kind?: string; date?: string } | null {
  const jsonLdMatch = html.match(SEO_PATTERNS.jsonLd)
  if (jsonLdMatch) {
    try {
      const json = JSON.parse(jsonLdMatch[1])
      const item = Array.isArray(json) ? json[0] : json
      return {
        title: item.name || item.title || '',
        kind: item['@type'],
        date: item.datePublished,
      }
    } catch {
      // fall through to fallback
    }
  }

  const ogTitleMatch = html.match(SEO_PATTERNS.ogTitle)
  if (ogTitleMatch) {
    return { title: ogTitleMatch[1] }
  }

  const titleMatch = html.match(SEO_PATTERNS.title)
  if (titleMatch) {
    return { title: titleMatch[1] }
  }

  return null
}

/**
 * Extract player info from HTML using player templates.
 */
export function extractPlayerInfo(html: string, playerType: 'jwplayer' | 'vidcloud'): { title?: string } | null {
  const template = PLAYER_TEMPLATES[playerType]
  if (!template) return null

  const titleMatch = html.match(new RegExp(`class=["']${template.titleClass}["'][^>]*>(.*?)<`, 'i'))
  if (titleMatch) {
    return { title: titleMatch[1].trim() }
  }

  return null
}

/**
 * The dynamic connector — handles streaming sites with dynamic domains.
 */
export const dynamic: Connector = {
  id: 'dynamic',
  kind: 'movie',
  matches: DYNAMIC_DOMAINS.map((p) => p.source),

  async read(url: string): Promise<MediaState | null> {
    if (!matchesDynamicDomain(url)) return null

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
    }
  },
}

export default dynamic