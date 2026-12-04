import { consentFetch } from '../core/data-consent';
import { browser } from 'wxt/browser';
import { get } from '../core/storage';
import { HttpError } from '../core/queue';
import type { Backend, MediaKind, ResolvedMedia, ScrobbleEvent } from '../types';

const BASE = 'https://kitsu.io/api';
const TOKEN_KEY = 'backends:kitsu';

export interface KitsuTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

export function createKitsu(
  deps: {
    // Narrower than `typeof fetch`: the global signature has a `Request` overload that makes
    // every test double unassignable.
    fetchImpl?: (url: string | URL, init?: RequestInit) => Promise<Response>;
    nowImpl?: () => number;
  } = {},
) {
  const doFetch = consentFetch('tracker', deps.fetchImpl);
  const now = deps.nowImpl ?? Date.now;

  async function tokens(): Promise<KitsuTokens | undefined> {
    return (await get(TOKEN_KEY)) as KitsuTokens | undefined;
  }

  return {
    id: 'kitsu',
    supports: ['anime', 'manga'] as MediaKind[],

    async isConnected(): Promise<boolean> {
      const t = await tokens();
      return t !== undefined && t.expiresAt > now();
    },

    async connect(): Promise<void> {
      throw new Error(
        'Kitsu uses a password grant from the options page, not a direct connect() call.',
      );
    },

    async disconnect(): Promise<void> {
      await browser.storage.local.remove(TOKEN_KEY);
    },

    async search(query: string, kind: MediaKind): Promise<ResolvedMedia[]> {
      if (kind !== 'anime' && kind !== 'manga') return [];
      const url = new URL(`/edge/${kind}`, BASE);
      url.searchParams.set('filter[text]', query);
      const response = await doFetch(url.toString(), {
        headers: { Accept: 'application/vnd.api+json' },
      });
      if (!response.ok) return [];
      const body = (await response.json()) as {
        data?: Array<{
          id: string;
          attributes: { canonicalTitle: string };
        }>;
      };
      return (body.data ?? []).map((item) => ({
        kind,
        title: item.attributes.canonicalTitle,
        year: undefined,
        ids: { kitsu: item.id },
        confidence: 0.8,
        source: 'search' as const,
      }));
    },

    async scrobble(event: ScrobbleEvent): Promise<void> {
      return doFetch.withDelivery(async () => {
        const t = await this.authed();
        const mediaId = event.resolved?.ids.kitsu;
        if (!mediaId) throw new HttpError(400, 'event has no Kitsu id');

        const progress =
          event.state.kind === 'anime'
            ? (event.state.episode ?? Math.round(event.state.progress * 100))
            : (event.state.chapter ?? Math.round(event.state.progress * 100));

        const response = await doFetch(`${BASE}/edge/library-entries/${mediaId}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/vnd.api+json',
            Authorization: `Bearer ${t.accessToken}`,
          },
          body: JSON.stringify({
            data: {
              type: 'libraryEntries',
              id: String(mediaId),
              attributes: { progress },
            },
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

    async authed(): Promise<KitsuTokens> {
      const t = await tokens();
      if (!t) throw new HttpError(401, 'not connected');
      if (t.expiresAt <= now()) {
        throw new HttpError(401, 'token expired');
      }
      return t;
    },
  };
}

export const kitsu: Backend = createKitsu();
