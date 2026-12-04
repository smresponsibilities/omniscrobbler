import { endpointBase } from '../core/net';
import { BeforeMediaMutationError, consentFetch } from '../core/data-consent';
import { browser } from 'wxt/browser';
import { get, set } from '../core/storage';
import { HttpError, parseRetryAfter } from '../core/queue';
import type { Backend, MediaKind, ResolvedMedia, ScrobbleEvent } from '../types';

export const KOSYNC_CONFIG_KEY = 'backends:kosync';
export const DEFAULT_KOSYNC_URL = 'https://sync.koreader.rocks';

export interface KOSyncConfig {
  url: string;
  username: string;
  userkey: string;
  allowLocalNetwork?: boolean;
  documentMappings?: Record<string, { digest: string; positions: Record<string, string> }>;
}

export function createKOSync(
  deps: {
    fetchImpl?: (url: string | URL, init?: RequestInit) => Promise<Response>;
  } = {},
): Backend {
  const doFetch = consentFetch('tracker', deps.fetchImpl);

  async function getConfig(): Promise<KOSyncConfig | undefined> {
    return (await get(KOSYNC_CONFIG_KEY)) as KOSyncConfig | undefined;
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
      await browser.storage.local.remove(KOSYNC_CONFIG_KEY);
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
        if (!mapping || !/^[a-f0-9]{32}$/i.test(mapping.digest) || !position)
          throw new HttpError(400, 'KOSync requires a mapped document digest and native position');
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
            if (entry.percentage >= event.state.progress) return;
          }
        }
        const response = await doFetch(`${baseUrl}/syncs/progress`, {
          method: 'PUT',
          headers,
          body: JSON.stringify({
            document: mapping.digest,
            progress: position,
            percentage: Number(event.state.progress.toFixed(4)),
            device: 'omniscrobbler',
            device_id: 'omniscrobbler-web',
          }),
        });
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

export async function saveKOSyncConfig(config: KOSyncConfig): Promise<void> {
  await set(KOSYNC_CONFIG_KEY, {
    url: endpointBase(config.url, config),
    allowLocalNetwork: config.allowLocalNetwork === true,
    username: config.username.trim(),
    userkey: config.userkey.trim(),
    ...(config.documentMappings ? { documentMappings: config.documentMappings } : {}),
  });
}
