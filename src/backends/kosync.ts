import { endpointBase, fetchWithTimeout } from '../core/net';
import { BeforeMediaMutationError, consentFetch, requireDataConsent } from '../core/data-consent';
import { HttpError, parseRetryAfter } from '../core/queue';
import { credentialLifecycle } from './token-lifecycle';
import type { Backend, MediaKind, ResolvedMedia, ScrobbleEvent } from '../types';

export const KOSYNC_CONFIG_KEY = 'backends:kosync';
const credentials = credentialLifecycle(KOSYNC_CONFIG_KEY);
export const DEFAULT_KOSYNC_URL = 'https://sync.koreader.rocks';

export type DocumentMappings = Record<
  string,
  { digest: string; positions: Record<string, string>; percentages?: Record<string, number> }
>;

export function parseDocumentMappings(raw: string): DocumentMappings {
  const parsed: unknown = JSON.parse(raw || '{}');
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    throw new Error('Document mappings must be a JSON object.');
  const entries: Array<[string, DocumentMappings[string]]> = [];
  for (const [url, candidate] of Object.entries(parsed)) {
    const source = new URL(url);
    if (!['http:', 'https:'].includes(source.protocol) || source.username || source.password)
      throw new Error('Mapping requires an HTTP(S) source URL without credentials.');
    source.search = '';
    source.hash = '';
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate))
      throw new Error('Invalid document mapping.');
    const { digest, positions, percentages } = candidate as Partial<DocumentMappings[string]>;
    if (typeof digest !== 'string' || !/^[a-f0-9]{32}$/i.test(digest))
      throw new Error('Each document requires a real 32-character MD5 digest.');
    if (!positions || typeof positions !== 'object' || Array.isArray(positions))
      throw new Error('Each document requires native position mappings.');
    for (const [key, value] of Object.entries(positions)) {
      if (!/^(chapter|volume):\d+(\.\d+)?$/.test(key) || typeof value !== 'string' || !value.trim())
        throw new Error('Map a chapter or volume to a nonempty native reading position.');
    }
    if (percentages !== undefined) {
      if (!percentages || typeof percentages !== 'object' || Array.isArray(percentages)) {
        throw new Error('Document percentages must be a JSON object.');
      }
      for (const [key, value] of Object.entries(percentages)) {
        if (!Object.hasOwn(positions, key) || !Number.isFinite(value) || value < 0 || value > 1) {
          throw new Error('Each mapped document percentage must be between 0 and 1.');
        }
      }
    }
    entries.push([
      source.href,
      { digest: digest.toLowerCase(), positions, ...(percentages ? { percentages } : {}) },
    ]);
  }
  if (new Set(entries.map(([url]) => url)).size !== entries.length)
    throw new Error('Duplicate canonical document mapping.');
  return Object.fromEntries(entries);
}

export interface KOSyncConfig {
  url: string;
  username: string;
  userkey: string;
  allowLocalNetwork?: boolean;
  documentMappings?: DocumentMappings;
}

export function createKOSync(
  deps: {
    fetchImpl?: (url: string | URL, init?: RequestInit) => Promise<Response>;
  } = {},
): Backend {
  const doFetch = consentFetch('tracker', deps.fetchImpl);

  async function getConfig(): Promise<KOSyncConfig | undefined> {
    return credentials.read<KOSyncConfig & Record<string, unknown>>();
  }

  return {
    id: 'kosync',
    supports: ['novel', 'manga'] as MediaKind[],
    needsResolution: false,

    async isConnected(): Promise<boolean> {
      const cfg = await getConfig();
      return !!(cfg?.url && cfg.username && cfg.userkey);
    },

    async connect(): Promise<void> {
      throw new Error('KOSync uses credentials configured in the options page');
    },

    async disconnect(): Promise<void> {
      await credentials.clear();
    },

    async search(): Promise<ResolvedMedia[]> {
      return [];
    },

    async scrobble(event: ScrobbleEvent): Promise<void> {
      return doFetch.withDelivery(async () => {
        const cfg = await getConfig();
        if (!cfg?.url || !cfg.username || !cfg.userkey) {
          throw new HttpError(400, 'kosync not configured');
        }

        const baseUrl = endpointBase(cfg.url, cfg);
        const source = new URL(event.state.url);
        source.search = '';
        source.hash = '';
        const mapping = cfg.documentMappings?.[source.href];
        const key =
          event.state.chapter !== undefined
            ? `chapter:${event.state.chapter}`
            : `volume:${event.state.volume}`;
        const position = mapping?.positions[key];
        const percentage = mapping?.percentages?.[key];
        if (!mapping || !/^[a-f0-9]{32}$/i.test(mapping.digest) || !position)
          throw new HttpError(400, 'KOSync requires a mapped document digest and native position');
        if (
          typeof percentage !== 'number' ||
          !Number.isFinite(percentage) ||
          percentage < 0 ||
          percentage > 1
        ) {
          throw new HttpError(
            400,
            'KOSync requires explicit whole-document progress for this unit',
          );
        }
        if (!/^[a-f0-9]{32}$/i.test(cfg.userkey))
          throw new HttpError(400, 'KOSync requires an MD5 authentication key');
        const headers = {
          Accept: 'application/vnd.koreader.v1+json',
          'Content-Type': 'application/json',
          'x-auth-user': cfg.username,
          'x-auth-key': cfg.userkey,
        };
        const { response: read, body: remote } = await doFetch.json(
          `${baseUrl}/syncs/progress/${mapping.digest}`,
          { method: 'GET', headers },
        );
        if (read.status === 429)
          throw new HttpError(
            429,
            'KOSync rate limited',
            parseRetryAfter(read.headers.get('Retry-After')),
          );
        if (read.status >= 500)
          throw new BeforeMediaMutationError(new HttpError(read.status, 'KOSync preflight failed'));
        if (read.status === 401) {
          await credentials.clearIfCurrent(cfg);
          throw new HttpError(401, `kosync returned ${read.status}`);
        }
        if (!read.ok && read.status !== 404)
          throw new HttpError(read.status, `kosync returned ${read.status}`);
        if (read.ok) {
          const entry = remote as { document?: string; percentage?: number } | null;
          if (!entry || typeof entry !== 'object')
            throw new BeforeMediaMutationError(new Error('Invalid KOSync response'));
          if (Object.keys(entry).length) {
            if (
              entry.document !== mapping.digest ||
              typeof entry.percentage !== 'number' ||
              !Number.isFinite(entry.percentage)
            )
              throw new BeforeMediaMutationError(new Error('Invalid KOSync progress'));
            if (entry.percentage >= percentage) return;
          }
        }
        const response = await doFetch(`${baseUrl}/syncs/progress`, {
          method: 'PUT',
          headers,
          body: JSON.stringify({
            document: mapping.digest,
            progress: position,
            percentage: Number(percentage.toFixed(4)),
            device: 'omniscrobbler',
            device_id: 'omniscrobbler-web',
          }),
        });
        if (response.status === 401) await credentials.clearIfCurrent(cfg);
        if (!response.ok)
          throw new HttpError(
            response.status,
            `kosync returned ${response.status}`,
            parseRetryAfter(response.headers.get('Retry-After')),
          );
      });
    },
  };
}

function normalizeKOSyncConfig(config: KOSyncConfig): KOSyncConfig {
  const username = config.username.trim();
  const userkey = config.userkey.trim();
  if (!username) throw new Error('Enter the KOSync username.');
  if (!/^[a-f0-9]{32}$/i.test(userkey)) throw new Error('Enter the MD5 authentication key.');
  return {
    url: endpointBase(config.url, config),
    allowLocalNetwork: config.allowLocalNetwork === true,
    username,
    userkey,
    ...(config.documentMappings
      ? { documentMappings: parseDocumentMappings(JSON.stringify(config.documentMappings)) }
      : {}),
  };
}

export async function saveKOSyncConfig(config: KOSyncConfig): Promise<void> {
  await credentials.save(normalizeKOSyncConfig(config));
}

/** Verify KOSync credentials before saving one connection generation. */
export async function connectKOSync(
  config: KOSyncConfig,
  deps: { fetchImpl?: (url: string | URL, init?: RequestInit) => Promise<Response> } = {},
): Promise<void> {
  const normalized = normalizeKOSyncConfig(config);
  await requireDataConsent('tracker');
  const attempt = await credentials.beginConnection();
  try {
    const response = await fetchWithTimeout(
      consentFetch('tracker', deps.fetchImpl),
      `${normalized.url}/users/auth`,
      {
        method: 'GET',
        headers: {
          Accept: 'application/vnd.koreader.v1+json',
          'x-auth-user': normalized.username,
          'x-auth-key': normalized.userkey,
        },
      },
    );
    if (!response.ok) throw new Error(`KOSync authentication failed: HTTP ${response.status}`);
    await credentials.completeConnection(normalized, attempt);
  } catch (error) {
    await credentials.abandonConnection(attempt);
    throw error;
  }
}
