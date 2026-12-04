import { endpointBase, fetchJsonWithTimeout, fetchWithTimeout } from '../core/net';
import { consentFetch } from '../core/data-consent';
import { browser } from 'wxt/browser';
import { get, set } from '../core/storage';
import { HttpError } from '../core/queue';
import type { Backend, MediaKind, ResolvedMedia, ScrobbleEvent } from '../types';

const TOKEN_KEY = 'backends:neodb';

export interface NeoDBTokens {
  instanceUrl: string;
  accessToken: string;
}

export interface NeoDBApp {
  clientId: string;
  clientSecret: string;
}

export function createNeoDB(
  deps: {
    fetchImpl?: (url: string | URL, init?: RequestInit) => Promise<Response>;
    openTab?: (url: string) => Promise<void>;
  } = {},
) {
  const doFetch = consentFetch('tracker', deps.fetchImpl);

  async function getApp(instanceUrl: string): Promise<NeoDBApp> {
    instanceUrl = endpointBase(instanceUrl);
    // The key contains the instance URL, so no narrowing key pattern can type it: the caller
    // asserts the shape of what it wrote there.
    const key = `backends:neodb:app:${instanceUrl}`;
    const cached = (await get(key)) as NeoDBApp | undefined;
    if (cached) return cached;

    const { response, body: payload } = await fetchJsonWithTimeout(
      doFetch,
      `${instanceUrl}/api/v1/apps`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_name: 'OmniScrobbler',
          redirect_uris: 'urn:ietf:wg:oauth:2.0:oob',
          scopes: 'read write',
        }),
      },
    );
    if (!response.ok)
      throw new HttpError(response.status, 'failed to register app with NeoDB instance');

    const body = payload as { client_id: string; client_secret: string };
    const app = { clientId: body.client_id, clientSecret: body.client_secret };
    await set(key, app);
    return app;
  }

  async function tokens(): Promise<NeoDBTokens | undefined> {
    return (await get(TOKEN_KEY)) as NeoDBTokens | undefined;
  }

  return {
    id: 'neodb',
    supports: ['movie', 'show', 'anime', 'manga', 'novel'] as MediaKind[],

    async isConnected(): Promise<boolean> {
      return (await tokens()) !== undefined;
    },

    async connect(): Promise<void> {
      throw new Error('NeoDB uses OOB code from the options page, not a direct connect() call.');
    },

    async exchangeCode(instanceUrl: string, code: string): Promise<void> {
      instanceUrl = endpointBase(instanceUrl);
      const app = await getApp(instanceUrl);
      const { response, body: payload } = await fetchJsonWithTimeout(
        doFetch,
        `${instanceUrl}/oauth/token`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            grant_type: 'authorization_code',
            client_id: app.clientId,
            client_secret: app.clientSecret,
            redirect_uri: 'urn:ietf:wg:oauth:2.0:oob',
            code,
          }),
        },
      );

      if (!response.ok) throw new HttpError(response.status, 'token exchange failed');
      const body = payload as { access_token: string };

      await set(TOKEN_KEY, {
        instanceUrl,
        accessToken: body.access_token,
      });
    },

    async disconnect(): Promise<void> {
      await browser.storage.local.remove(TOKEN_KEY);
    },

    async search(query: string, kind: MediaKind): Promise<ResolvedMedia[]> {
      const t = await tokens();
      if (!t) return [];

      const base = endpointBase(t.instanceUrl);
      const url = new URL(`${base}/api/catalog/search`);
      url.searchParams.set('query', query);
      const { response, body: payload } = await fetchJsonWithTimeout(doFetch, url.toString(), {
        headers: { Authorization: `Bearer ${t.accessToken}` },
      });

      if (!response.ok) return [];
      const body = payload as { data: Array<{ id: string; title: string }> };

      return (body.data ?? []).map((item) => ({
        kind,
        title: item.title,
        year: undefined,
        ids: { neodb: `${base}|${item.id}` }, // store instanceUrl with id to prevent sending to wrong instance
        confidence: 0.8,
        source: 'search' as const,
      }));
    },

    async scrobble(event: ScrobbleEvent): Promise<void> {
      return doFetch.withDelivery(async () => {
        const t = await tokens();
        if (!t) throw new HttpError(401, 'not connected');

        const combinedId = event.resolved?.ids.neodb;
        if (!combinedId) throw new HttpError(400, 'event has no NeoDB id');

        const [idInstanceUrl, itemId] = String(combinedId).split('|');
        const base = endpointBase(t.instanceUrl);
        if (!idInstanceUrl || endpointBase(idInstanceUrl) !== base) {
          throw new HttpError(400, 'item id belongs to a different NeoDB instance');
        }

        const response = await fetchWithTimeout(doFetch, `${base}/api/me/shelf/mark`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${t.accessToken}`,
          },
          body: JSON.stringify({
            item_id: itemId,
            shelf_type: 'complete',
          }),
        });

        if (response.status === 401) {
          await browser.storage.local.remove(TOKEN_KEY);
          throw new HttpError(401, 'token expired or revoked');
        }
        if (!response.ok)
          throw new HttpError(response.status, `history add failed: ${response.status}`);
      });
    },
  };
}

export const neodb: Backend = createNeoDB();
