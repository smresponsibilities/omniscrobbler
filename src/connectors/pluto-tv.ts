import type { Connector, MediaState } from '../types'
import { readVideoState, type DocumentLike } from './generic-video'

/**
 * The Pluto TV connector handles Pluto TV's streaming platform.
 * Pluto TV is a free streaming service with live TV and on-demand content.
 */
export const plutoTV: Connector = {
  id: 'pluto-tv',
  kind: 'movie',
  matches: ['*://*.pluto.tv/*'],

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
            connectorId: 'pluto-tv',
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

    state.connectorId = 'pluto-tv'
    return state
  },
}