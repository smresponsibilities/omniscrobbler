import type { Connector, MediaState } from '../types'
import { readVideoState, type DocumentLike } from './generic-video'

/**
 * The Amazon Prime Video connector handles Prime Video's streaming platform.
 * Prime Video exposes metadata via JSON-LD in the page head.
 */
export const amazonPrime: Connector = {
  id: 'amazon-prime',
  kind: 'movie',
  matches: ['*://*.amazon.com/*', '*://*.primevideo.com/*'],

  async read(): Promise<MediaState | null> {
    const jsonLdScript = document.querySelector(
      'script[type="application/ld+json"]'
    )
    if (jsonLdScript) {
      try {
        const json = JSON.parse(jsonLdScript.textContent ?? '')
        const entity = Array.isArray(json) ? json[0] : json
        if (entity && entity['@type']) {
          const type = Array.isArray(entity['@type'])
            ? entity['@type'].join(',')
            : entity['@type']

          let kind: MediaKind = 'movie'
          if (type.includes('TVEpisode')) {
            kind = 'show'
          } else if (type.includes('Movie') || type.includes('VideoObject')) {
            kind = 'movie'
          }

          return {
            connectorId: 'amazon-prime',
            kind,
            url: window.location.href,
            rawTitle:
              typeof entity?.name === 'string'
                ? entity.name
                : entity.title || '',
            ...(entity.seasonNumber !== undefined
              ? { season: Number(entity.seasonNumber) }
              : {}),
            ...(entity.episodeNumber !== undefined
              ? { episode: Number(entity.episodeNumber) }
              : {}),
            progress: 0,
            paused: false,
            capturedAt: Date.now(),
          }
        }
      } catch {
        // fall through to generic video state
      }
    }

    const state = readVideoState(document as DocumentLike, window.location.href, Date.now())
    if (!state) return null

    state.connectorId = 'amazon-prime'
    return state
  },
}