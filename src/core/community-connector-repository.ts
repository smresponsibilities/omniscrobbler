import type { Connector, MediaState } from '../types';

/** The shape of a community connector definition (JSON). */
export interface CommunityConnectorDefinition {
  /** Unique identifier for the connector. */
  id: string;
  /** Kind of content this connector handles (e.g., "movie", "novel", "manga"). */
  kind: string;
  /** URL patterns that match this connector. */
  matches: string[];
  /** Selector for the page title (used to extract the title). */
  titleSelector: string;
  /** Selector for the main video/player element. */
  videoSelector: string;
  /** Optional: extra configuration (e.g., fallback strategies). */
  extra?: Record<string, unknown>;
}

/** The repository URL where community connector definitions are hosted. */
export interface CommunityConnectorRepository {
  /** The URL to fetch connector definitions from. */
  url: string;
  /** Whether the repository is enabled (user opted in). */
  enabled: boolean;
  /** List of cached connector definitions. */
  connectors: CommunityConnectorDefinition[];
}

/**
 * Creates a community connector repository instance.
 *
 * @param initialUrl - The URL of the community connector repository.
 * @param enabled - Whether the repository is enabled (user opted in).
 */
export function createCommunityConnectorRepository(
  initialUrl: string,
  enabled: boolean = true
): CommunityConnectorRepository {
  return {
    url: initialUrl,
    enabled,
    connectors: [],
  };
}

/**
 * Fetch a connector definition from the repository.
 * Throws if the repository is disabled or the fetch fails.
 */
export async function fetchConnectorDefinition(
  repository: CommunityConnectorRepository,
  connectorId: string
): Promise<CommunityConnectorDefinition> {
  if (!repository.enabled) {
    throw new Error(
      `Community connector repository is not enabled. Please enable the community connector repository in the settings.`
    );
  }

  const response = await fetch(repository.url);
  if (!response.ok) {
    throw new Error(`Failed to fetch connector definition from ${repository.url}: ${response.status}`);
  }

  const data = await response.json();
  if (!Array.isArray(data)) {
    throw new Error(`Expected an array of connector definitions from ${repository.url}, got ${typeof data}`);
  }

  // The repository may contain a mix of metadata and individual connector definitions.
  // We assume the first item is the metadata and subsequent items are connector definitions.
  // If the format differs, adjust accordingly.
  if (data.length <= 1) {
    throw new Error(
      `Could not find any connector definitions in the repository at ${repository.url}.`
    );
  }

  // Filter out metadata and keep only connector definitions
  const connectors = data.slice(1).filter((item) => typeof item === 'object' && item.id !== undefined);
  if (connectors.length === 0) {
    throw new Error(
      `No connector definitions found in the repository at ${repository.url}.`
    );
  }

  return connectors[0]; // Assume the first item is the first connector definition
}

/**
 * Get all cached connector definitions.
 */
export function getConnectors(repository: CommunityConnectorRepository): CommunityConnectorDefinition[] {
  return repository.connectors;
}

/**
 * Add a new connector definition to the repository.
 * The caller is responsible for providing a valid, signed definition.
 */
export function addConnectorDefinition(
  repository: CommunityConnectorRepository,
  definition: CommunityConnectorDefinition
): void {
  repository.connectors.push(definition);
}

/**
 * Remove a connector definition from the repository.
 */
export function removeConnectorDefinition(
  repository: CommunityConnectorRepository,
  connectorId: string
): boolean {
  const index = repository.connectors.findIndex((c) => c.id === connectorId);
  if (index === -1) {
    return false;
  }
  repository.connectors.splice(index, 1);
  return true;
}

/**
 * Clear all cached connector definitions.
 */
export function clearConnectors(repository: CommunityConnectorRepository): void {
  repository.connectors = [];
}

/**
 * Verify a connector definition's signature (placeholder – implement actual signature verification).
 * In production, this would verify a cryptographic signature against a public key.
 */
export function verifySignature(
  repository: CommunityConnectorRepository,
  connectorId: string,
  signature: string
): boolean {
  // Placeholder: in a real implementation, verify the signature against the public key
  // stored in the extension's secure store.
  return true;
}