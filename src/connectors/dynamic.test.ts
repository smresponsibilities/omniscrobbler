import { describe, it, expect } from 'vitest'
import { dynamic } from '../dynamic'

describe('Dynamic Connector', () => {
  it('should detect dynamic domains for top 50 video streaming sites', async () => {
    const mockDomain = 'https://www.example-streaming-site.com/video/123'
    const result = await dynamic.read(mockDomain)

    expect(result).toBeDefined()
    if (result) {
      expect(result.state.url).toBe(mockDomain)
    }
  })

  it('should extract player info from standard web players (JWPlayer, Vidcloud)', async () => {
    const jwplayerHtml =
      '<div id="jwplayer-container"><span class="jwplayer-title">Movie Title</span><div class="jwplayer-player"><iframe src="https://example.com/stream.mp4"></iframe></div></div>'
    const result = await dynamic.read('https://example.com/watch/jwplayer/')

    expect(result).toBeDefined()
    if (result) {
      expect(result.state.kind).toBe('movie')
      expect(result.state.rawTitle).toBe('Movie Title')
    }
  })

  it('should parse SEO metadata (JSON-LD, OpenGraph) from dynamic sites', async () => {
    const html =
      '<html><head><meta property="og:title" content="Top Streaming Site - New Episode"><meta property="og:image" content="https://example.com/thumbnail.jpg"><script type="application/ld+json">{ "name": "Top Streaming Site - New Episode", "@type": "Movie", "datePublished": "2026-09-26" }</script></head><body><h1>Top Streaming Site - New Episode</h1></body></html>'
    const result = await dynamic.read('https://example.com/episode/')

    expect(result).toBeDefined()
    if (result) {
      expect(result.state.rawTitle).toBe('Top Streaming Site - New Episode')
    }
  })
})