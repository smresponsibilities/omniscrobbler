import { endpointBase, fetchWithTimeout } from '../core/net';
import { consentFetch } from '../core/data-consent';
import { browser } from 'wxt/browser';
import { get, set } from '../core/storage';
import { HttpError } from '../core/queue';
import type { Backend, MediaKind, ResolvedMedia, ScrobbleEvent } from '../types';

export const KOSYNC_CONFIG_KEY = 'backends:kosync';
export const DEFAULT_KOSYNC_URL = 'https://sync.koreader.rocks';

export interface KOSyncConfig {
  url: string;
  username: string;
  userkey: string;
  allowLocalNetwork?: boolean;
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
        const docTitle = event.resolved?.title ?? event.state.rawTitle;
        const progressLabel =
          event.state.chapter !== undefined
            ? `Chapter ${event.state.chapter}`
            : event.state.volume !== undefined
              ? `Volume ${event.state.volume}`
              : `${Math.round(event.state.progress * 100)}%`;

        const body = {
          document: docTitle,
          progress: progressLabel,
          percentage: Number(event.state.progress.toFixed(4)),
          device: 'omniscrobbler',
          device_id: 'omniscrobbler-web',
          timestamp: Math.floor((event.state.capturedAt || Date.now()) / 1000),
        };

        const response = await fetchWithTimeout(doFetch, `${baseUrl}/syncs/progress`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            'x-auth-user': cfg.username,
            'x-auth-key': cfg.userkey,
          },
          body: JSON.stringify(body),
        });

        if (!response.ok) {
          throw new HttpError(response.status, `kosync returned ${response.status}`);
        }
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
  });
}
