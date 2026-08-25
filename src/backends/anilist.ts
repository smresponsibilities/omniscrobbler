import { browser } from 'wxt/browser';
import { appConfig } from '../../app.config';
import { get, set } from '../core/storage';
import { HttpError } from '../core/queue';
import type { Backend, MediaKind, ResolvedMedia, ScrobbleEvent } from '../types';

const GRAPHQL = 'https://graphql.anilist.co';
const TOKEN_KEY = 'backends:anilist';
/** Window in which a repeated equal-or-lower progress for the same title is suppressed. */
const DEDUPE_MS = 60_000;

interface AnilistTokens {
  accessToken: string;
  expiresAt?: number;
}

interface AnilistDeps {
  launchWebAuthFlowImpl: (options: { url: string; interactive: boolean }) => Promise<string>;
  fetchImpl: typeof fetch;
  nowImpl: () => number;
}

// mediaId → highest progress sent in the current drain window (section CS-020 step 4).
const recentSends = new Map<number, { progress: number; at: number }>();

export function resetDedupeWindowForTests(): void {
  recentSends.clear();
}

/**
 * Build the AniList backend. Per ARCHITECTURE.md section 3a there is deliberately no code
 * exchange and no refresh path — implicit-grant tokens arrive in the redirect fragment and
 * a dead token means reconnect, nothing else.
 */
export function createAnilist(deps: Partial<AnilistDeps> = {}) {
  const doFetch = deps.fetchImpl ?? fetch;
  const launchFlow =
    deps.launchWebAuthFlowImpl ?? ((options) => browser.identity.launchWebAuthFlow(options));
  const now = deps.nowImpl ?? Date.now;

  async function tokens(): Promise<AnilistTokens | undefined> {
    return (await get('backends:anilist')) as AnilistTokens | undefined;
  }

  async function graphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
    const t = await tokens();
    const response = await doFetch(GRAPHQL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(t?.accessToken ? { Authorization: `Bearer ${t.accessToken}` } : {}),
      },
      body: JSON.stringify({ query, variables }),
    });
    if (response.status === 401) {
      // Nothing to refresh: drop credentials so the UI prompts a reconnect.
      await browser.storage.local.remove(TOKEN_KEY);
      throw new HttpError(401, 'token expired or revoked');
    }
    if (response.status === 429) {
      const retryAfter = Number(response.headers.get('Retry-After') ?? NaN);
      throw new HttpError(
        429,
        'rate limited',
        Number.isFinite(retryAfter) ? retryAfter : undefined,
      );
    }
    if (!response.ok) throw new HttpError(response.status, `request failed: ${response.status}`);
    const body = (await response.json()) as { data: T; errors?: Array<{ message: string }> };
    if (body.errors?.length) throw new HttpError(400, body.errors[0].message);
    return body.data;
  }

  return {
    id: 'anilist',
    supports: ['anime', 'manga'] as MediaKind[],

    async isConnected(): Promise<boolean> {
      const t = await tokens();
      return t !== undefined && (t.expiresAt === undefined || t.expiresAt > now());
    },

    async connect(): Promise<void> {
      const redirectUri = browser.identity.getRedirectURL();
      const authorizeUrl =
        `https://anilist.co/api/v2/oauth/authorize` +
        `?client_id=${encodeURIComponent(appConfig.clients.anilist.clientId)}` +
        `&response_type=token&redirect_uri=${encodeURIComponent(redirectUri)}`;
      // The token arrives in the fragment of the final redirect URL; no endpoint to call.
      const finalUrl = await launchFlow({ url: authorizeUrl, interactive: true });
      const fragment = new URL(finalUrl).hash.replace(/^#/, '');
      const params = new URLSearchParams(fragment);
      const accessToken = params.get('access_token');
      if (!accessToken) throw new Error('authorization did not yield an access token');
      const expiresIn = Number(params.get('expires_in') ?? NaN);
      await set('backends:anilist', {
        accessToken,
        ...(Number.isFinite(expiresIn) ? { expiresAt: now() + expiresIn * 1000 } : {}),
      });
    },

    async disconnect(): Promise<void> {
      await browser.storage.local.remove(TOKEN_KEY);
    },

    async search(query: string, kind: MediaKind): Promise<ResolvedMedia[]> {
      if (kind !== 'anime' && kind !== 'manga') return [];
      const type = kind.toUpperCase();
      const data = await graphql<{
        Page: {
          media: Array<{
            id: number;
            title: { romaji: string | null; english: string | null };
            seasonYear: number | null;
            episodes: number | null;
            chapters: number | null;
          }>;
        };
      }>(
        `
          query ($search: String, $type: MediaType) {
            Page(perPage: 10) {
              media(search: $search, type: $type) {
                id
                title {
                  romaji
                  english
                  synonyms
                }
                seasonYear
                episodes
                chapters
              }
            }
          }
        `,
        { search: query, type },
      );
      return data.Page.media.map((media) => ({
        kind,
        title: media.title.english ?? media.title.romaji,
        year: media.seasonYear ?? undefined,
        ids: { anilist: media.id },
        confidence: 0.8,
        source: 'search' as const,
      }));
    },

    async scrobble(event: ScrobbleEvent): Promise<void> {
      const mediaId = event.resolved?.ids.anilist;
      if (typeof mediaId !== 'number') throw new HttpError(400, 'event has no anilist media id');
      // AniList wants an absolute position: the episode/chapter number itself, or a
      // percentage of 100 when the page only gave us a completion ratio.
      const progress = Math.round(
        event.state.episode ?? event.state.chapter ?? event.state.progress * 100,
      );

      const recent = recentSends.get(mediaId);
      if (recent && recent.at + DEDUPE_MS > now() && progress <= recent.progress) {
        return; // duplicate of a mutation already sent this drain cycle
      }
      recentSends.set(mediaId, { progress, at: now() });

      await graphql(
        `
          mutation ($mediaId: Int, $progress: Int) {
            SaveMediaListEntry(mediaId: $mediaId, progress: $progress) {
              id
              progress
            }
          }
        `,
        { mediaId, progress },
      );
    },
  };
}

export const anilist: Backend = createAnilist({});
