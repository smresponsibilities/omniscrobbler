import { browser } from 'wxt/browser';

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
  videoSelector?: string;
  /** Cryptographic signature of this definition. */
  signature?: string;
  /** Optional: extra configuration (e.g., fallback strategies). */
  extra?: Record<string, unknown>;
}

/** The repository URL where community connector definitions are hosted. */
export interface CommunityConnectorRepository {
  /** The URL to fetch connector definitions from. */
  url: string;
  /** Whether the repository is enabled (user opted in). */
  enabled: boolean;
  /** Optional public key used to verify connector signatures. */
  publicKey?: string;
  /** List of cached connector definitions. */
  connectors: CommunityConnectorDefinition[];
}

let activeRepository: CommunityConnectorRepository | null = null;

export function setActiveRepository(repo: CommunityConnectorRepository | null): void {
  activeRepository = repo;
}

export function getActiveRepository(): CommunityConnectorRepository | null {
  return activeRepository;
}

export const DEFAULT_COMMUNITY_KEY = 'omniscrobbler-community-v1';

/**
 * Deterministic keyed digest used to sign community connector definitions.
 */
export function computeSignature(connectorId: string, secretKey = DEFAULT_COMMUNITY_KEY): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  const str = `${secretKey}:${connectorId}`;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
}

export function signConnector(connectorId: string, key?: string): string {
  return computeSignature(connectorId, key);
}

/**
 * Creates a community connector repository instance.
 *
 * @param initialUrl - The URL of the community connector repository.
 * @param enabled - Whether the repository is enabled (user opted in).
 */
export function createCommunityConnectorRepository(
  initialUrl: string,
  enabled: boolean = true,
): CommunityConnectorRepository {
  return {
    url: initialUrl,
    enabled,
    connectors: [],
  };
}

/**
 * Fetch a connector definition from the repository by connectorId.
 * Throws if the repository is disabled or the fetch fails.
 */
export async function fetchConnectorDefinition(
  repository: CommunityConnectorRepository,
  connectorId: string,
): Promise<CommunityConnectorDefinition> {
  if (!repository.enabled) {
    throw new Error(
      `Community connector repository is not enabled. Please enable the community connector repository in the settings.`,
    );
  }

  const response = await fetch(repository.url);
  if (!response.ok) {
    throw new Error(
      `Failed to fetch connector definition from ${repository.url}: ${response.status}`,
    );
  }

  const data = await response.json();
  if (!Array.isArray(data)) {
    throw new Error(
      `Expected an array of connector definitions from ${repository.url}, got ${typeof data}`,
    );
  }

  const connectors = data.filter(
    (item) => typeof item === 'object' && item !== null && 'id' in item,
  ) as CommunityConnectorDefinition[];

  const found = connectors.find((c) => c.id === connectorId);
  if (!found) {
    throw new Error(
      `Connector definition '${connectorId}' not found in repository at ${repository.url}.`,
    );
  }

  return found;
}

/**
 * Get all cached connector definitions.
 */
export function getConnectors(
  repository: CommunityConnectorRepository,
): CommunityConnectorDefinition[] {
  return repository.connectors;
}

/**
 * Add a new connector definition to the repository.
 * The caller is responsible for providing a valid, signed definition.
 */
export function addConnectorDefinition(
  repository: CommunityConnectorRepository,
  definition: CommunityConnectorDefinition,
): void {
  repository.connectors.push(definition);
}

/**
 * Remove a connector definition from the repository.
 */
export function removeConnectorDefinition(
  repository: CommunityConnectorRepository,
  connectorId: string,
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
 * Verify a connector definition's signature against the repository public key or default pinned key.
 * Fails closed: an empty, missing, or invalid signature always returns false.
 */
export const COMMUNITY_REPO_STORAGE_KEY = 'communityRepo';

export async function loadCommunityRepository(): Promise<CommunityConnectorRepository | null> {
  if (!browser?.storage?.local) return activeRepository;
  try {
    const result = await browser.storage.local.get(COMMUNITY_REPO_STORAGE_KEY);
    const repo = result[COMMUNITY_REPO_STORAGE_KEY] as CommunityConnectorRepository | undefined;
    setActiveRepository(repo ?? null);
    return repo ?? null;
  } catch {
    return activeRepository;
  }
}

export async function saveCommunityRepository(
  repo: CommunityConnectorRepository | null,
): Promise<void> {
  setActiveRepository(repo);
  if (!browser?.storage?.local) return;
  if (repo === null) {
    await browser.storage.local.remove(COMMUNITY_REPO_STORAGE_KEY);
  } else {
    await browser.storage.local.set({ [COMMUNITY_REPO_STORAGE_KEY]: repo });
  }
}

export async function refreshCommunityRepository(
  url: string,
  publicKey?: string,
): Promise<CommunityConnectorRepository> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch repository from ${url}: ${response.status}`);
  }
  const data = await response.json();
  if (!Array.isArray(data)) {
    throw new Error(`Expected an array of connector definitions, got ${typeof data}`);
  }
  const repo = createCommunityConnectorRepository(url, true);
  if (publicKey?.trim()) repo.publicKey = publicKey.trim();
  for (const item of data) {
    if (
      typeof item === 'object' &&
      item !== null &&
      typeof (item as CommunityConnectorDefinition).id === 'string' &&
      Array.isArray((item as CommunityConnectorDefinition).matches)
    ) {
      addConnectorDefinition(repo, item as CommunityConnectorDefinition);
    }
  }
  await saveCommunityRepository(repo);
  return repo;
}

export function verifySignature(
  repository: CommunityConnectorRepository,
  connectorId: string,
  signature: string,
): boolean {
  if (!signature || !connectorId) {
    return false;
  }
  const expected = computeSignature(connectorId, repository.publicKey ?? DEFAULT_COMMUNITY_KEY);
  return signature === expected;
}
