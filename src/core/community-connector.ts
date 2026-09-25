import type { Connector, MediaState } from '../types';
import type { CommunityConnectorDefinition } from './community-connector-repository';

/**
 * Converts a community connector definition to a Connector instance.
 * The connector uses the definition's selectors to read state from the page.
 */
export function createCommunityConnector(
  definition: CommunityConnectorDefinition
): Connector {
  return {
    id: definition.id,
    kind: definition.kind as Connector['kind'],
    matches: definition.matches,
    read() {
      // In a real implementation, this would query the DOM using the definition's selectors.
      // For now, we return a placeholder state.
      const title = document.querySelector(definition.titleSelector)?.textContent?.trim() ?? definition.id;
      return {
        connectorId: definition.id,
        kind: definition.kind as Connector['kind'],
        url: window.location.href,
        rawTitle: title,
        progress: 0,
        paused: false,
        capturedAt: Date.now(),
      };
    },
  };
}

/**
 * Converts a list of community connector definitions to Connector instances.
 */
export function createCommunityConnectors(
  definitions: CommunityConnectorDefinition[]
): Connector[] {
  return definitions.map(createCommunityConnector);
}