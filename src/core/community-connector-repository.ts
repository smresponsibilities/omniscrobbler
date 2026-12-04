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

// Remote feeds are disabled until authenticated full-payload signing and validation exist.
// Retain the definition types for local template tests, not for accepting remote input.
const DISABLED = 'Remote community connector feeds are disabled pending authenticated signing.';
export const COMMUNITY_REPO_STORAGE_KEY = 'communityRepo';

export function setActiveRepository(_repo: CommunityConnectorRepository | null): void {
  // No in-memory definition can activate a remote connector.
}

export function getActiveRepository(): CommunityConnectorRepository | null {
  return null;
}

export function createCommunityConnectorRepository(
  initialUrl: string,
  _enabled = false,
): CommunityConnectorRepository {
  return { url: initialUrl, enabled: false, connectors: [] };
}

export async function fetchConnectorDefinition(
  _repository: CommunityConnectorRepository,
  _connectorId: string,
): Promise<CommunityConnectorDefinition> {
  throw new Error(DISABLED);
}

export function getConnectors(
  _repository: CommunityConnectorRepository,
): CommunityConnectorDefinition[] {
  return [];
}

export function addConnectorDefinition(
  _repository: CommunityConnectorRepository,
  _definition: CommunityConnectorDefinition,
): void {
  // Remote definitions cannot be activated.
}

export async function purgeCommunityRepository(): Promise<void> {
  await browser.storage.local.remove(COMMUNITY_REPO_STORAGE_KEY);
}

export async function loadCommunityRepository(): Promise<CommunityConnectorRepository | null> {
  await purgeCommunityRepository();
  return null;
}

export async function saveCommunityRepository(
  repo: CommunityConnectorRepository | null,
): Promise<void> {
  if (repo !== null) throw new Error(DISABLED);
  await purgeCommunityRepository();
}

export async function refreshCommunityRepository(
  _url: string,
  _publicKey?: string,
): Promise<CommunityConnectorRepository> {
  throw new Error(DISABLED);
}

export function verifySignature(
  _repository: CommunityConnectorRepository,
  _connectorId: string,
  _signature: string,
): boolean {
  return false;
}
