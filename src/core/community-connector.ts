import type { Connector, MediaState } from '../types';
import type { CommunityConnectorDefinition } from './community-connector-repository';
import { readVideoState, type DocumentLike } from '../connectors/generic-video';
import { scrollDepth, parseChapter } from '../connectors/generic-reading';
import { inheritPlayback } from './playback-route';

/**
 * Converts a community connector definition to a Connector instance.
 * The connector uses the definition's selectors to read state from the page.
 */
export function createCommunityConnector(definition: CommunityConnectorDefinition): Connector {
  return {
    id: definition.id,
    kind: definition.kind as Connector['kind'],
    matches: definition.matches,
    read(): MediaState | null {
      if (typeof window === 'undefined' || typeof document === 'undefined') {
        return null;
      }

      const titleEl = definition.titleSelector
        ? document.querySelector(definition.titleSelector)
        : null;
      const customTitle = titleEl?.textContent?.trim() || null;

      const isVideo = ['movie', 'show', 'anime'].includes(definition.kind);
      if (isVideo) {
        const videoState = readVideoState(
          document as unknown as DocumentLike,
          window.location.href,
          Date.now(),
        );
        if (videoState) {
          return inheritPlayback(videoState, {
            ...videoState,
            connectorId: definition.id,
            kind: definition.kind as Connector['kind'],
            rawTitle: customTitle || videoState.rawTitle,
          });
        }
      } else {
        const depth = scrollDepth(document as unknown as Parameters<typeof scrollDepth>[0]);
        const parsed = parseChapter(window.location.href);
        const rawTitle = customTitle || document.title || definition.id;
        return {
          connectorId: definition.id,
          kind: definition.kind as Connector['kind'],
          url: window.location.href,
          rawTitle,
          progress: depth,
          ...(parsed?.chapter !== undefined ? { chapter: parsed.chapter } : {}),
          paused: false,
          capturedAt: Date.now(),
        };
      }

      return null;
    },
  };
}

/**
 * Converts a list of community connector definitions to Connector instances.
 */
export function createCommunityConnectors(
  definitions: CommunityConnectorDefinition[],
): Connector[] {
  return definitions.map(createCommunityConnector);
}
