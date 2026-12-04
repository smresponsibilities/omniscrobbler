import { validateEndpointUrl, fetchWithTimeout } from '../core/net';
import { consentFetch } from '../core/data-consent';
import { browser } from 'wxt/browser';
import { HttpError, parseRetryAfter } from '../core/queue';
import type { Backend, ScrobbleEvent } from '../types';

export function webhookHeaders(
  custom: Record<string, string> | undefined,
  id: string,
): Record<string, string> {
  const headers = new Headers(custom);
  headers.set('Content-Type', 'application/json');
  headers.set('Idempotency-Key', id);
  return Object.fromEntries(headers.entries());
}

function safeMediaUrl(raw: string): string {
  const url = new URL(raw);
  url.search = '';
  url.hash = '';
  url.username = '';
  url.password = '';
  return url.href;
}

const CONFIG_KEY = 'backends:webhook';

export interface WebhookConfig {
  url: string;
  headers?: Record<string, string>;
  allowLocalNetwork?: boolean;
}

export function createWebhook(
  deps: { fetchImpl?: (url: string | URL, init?: RequestInit) => Promise<Response> } = {},
): Backend {
  const doFetch = consentFetch('webhook', deps.fetchImpl);
  return {
    id: 'webhook',
    supports: ['movie', 'show', 'anime', 'manga', 'novel'],
    // Posts the event as JSON, ids or not, so it is a valid destination with no resolution step.
    needsResolution: false,

    async isConnected(): Promise<boolean> {
      const cfg = await getConfig();
      return !!cfg?.url;
    },

    async connect(): Promise<void> {
      throw new Error(
        'connect() is not supported for webhook; use the options page to set the URL and optional headers.',
      );
    },

    async disconnect(): Promise<void> {
      await browser.storage.local.remove(CONFIG_KEY);
    },

    async search(): Promise<[]> {
      return [];
    },

    async scrobble(event: ScrobbleEvent): Promise<void> {
      return doFetch.withDelivery(async () => {
        const cfg = await getConfig();
        if (!cfg?.url) {
          throw new HttpError(400, 'webhook URL not configured');
        }

        const endpoint = validateEndpointUrl(cfg.url, cfg);
        const response = await fetchWithTimeout(doFetch, endpoint, {
          method: 'POST',
          headers: webhookHeaders(cfg.headers, event.id),
          body: JSON.stringify({
            schemaVersion: 1,
            id: event.id,
            createdAt: event.createdAt,
            state: {
              connectorId: event.state.connectorId,
              kind: event.state.kind,
              url: safeMediaUrl(event.state.url),
              rawTitle: event.state.rawTitle,
              season: event.state.season,
              episode: event.state.episode,
              chapter: event.state.chapter,
              volume: event.state.volume,
              progress: event.state.progress,
              paused: event.state.paused,
              capturedAt: event.state.capturedAt,
            },
          }),
        });

        if (!response.ok) {
          throw new HttpError(
            response.status,
            `webhook returned ${response.status}`,
            parseRetryAfter(response.headers.get('Retry-After')),
          );
        }
      });
    },
  };
}

async function getConfig(): Promise<WebhookConfig | undefined> {
  return (await browser.storage.local.get(CONFIG_KEY))[CONFIG_KEY] as WebhookConfig | undefined;
}

export async function saveWebhookConfig(config: WebhookConfig): Promise<void> {
  const url = validateEndpointUrl(config.url, config).href;
  await browser.storage.local.set({
    [CONFIG_KEY]: { ...config, url, allowLocalNetwork: config.allowLocalNetwork === true },
  });
}
