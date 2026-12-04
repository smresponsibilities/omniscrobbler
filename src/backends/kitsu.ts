import { consentFetch } from '../core/data-consent';
import { browser } from 'wxt/browser';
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
  return {
    id: 'kitsu',
    supports: ['anime', 'manga'] as MediaKind[],

    async isConnected(): Promise<boolean> {
      return false;
    },

    async connect(): Promise<void> {
      throw new Error(
        'Kitsu authorization is disabled until a secure grant is supported.',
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

    async scrobble(_event: ScrobbleEvent): Promise<void> {
      await browser.storage.local.remove(TOKEN_KEY);
      throw new HttpError(401, 'Kitsu authorization disabled');
    },
  };
}

export const kitsu: Backend = createKitsu();
