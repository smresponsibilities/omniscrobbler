import { BeforeMediaMutationError, consentFetch, requireDataConsent } from '../core/data-consent';
import { browser } from 'wxt/browser';
import { appConfig, requireOAuthClient } from '../../app.config';
import { get, set, update, withStorageLock } from '../core/storage';
import { HttpError, parseRetryAfter } from '../core/queue';
import type { Backend, MediaKind, ResolvedMedia, ScrobbleEvent } from '../types';

const GRAPHQL = 'https://graphql.anilist.co';
const TOKEN_KEY = 'backends:anilist';
const PROGRESS_KEY = 'backends:anilist:progress';
const ATTEMPT_KEY = 'anilist:authorization-attempt';

interface AnilistTokens {
  accessToken: string;
  expiresAt?: number;
  accountId?: string;
}

interface AnilistDeps {
  launchWebAuthFlowImpl: (options: { url: string; interactive: boolean }) => Promise<string>;
  fetchImpl: (url: string | URL, init?: RequestInit) => Promise<Response>;
  nowImpl: () => number;
}

async function recordSent(mediaId: number, progress: number): Promise<void> {
  await update(PROGRESS_KEY, (current) => ({
    ...current,
    [mediaId]: Math.max(current?.[mediaId] ?? 0, progress),
  }));
}

export function createAnilist(deps: Partial<AnilistDeps> = {}) {
  const doFetch = consentFetch('tracker', deps.fetchImpl);
  const launchFlow =
    deps.launchWebAuthFlowImpl ?? ((options) => browser.identity.launchWebAuthFlow(options));
  const now = deps.nowImpl ?? Date.now;

  async function tokens(): Promise<AnilistTokens | undefined> {
    const auth = (await get(TOKEN_KEY)) as AnilistTokens | undefined;
    if (typeof auth?.accessToken !== 'string' || !auth.accessToken.trim()) return;
    const expiry = auth.expiresAt;
    if (expiry !== undefined && (!Number.isSafeInteger(expiry) || expiry <= now())) return;
    return auth;
  }

  function sameConnection(a?: AnilistTokens, b?: AnilistTokens): boolean {
    return Boolean(
      a &&
      b &&
      a.accessToken === b.accessToken &&
      a.accountId === b.accountId &&
      a.expiresAt === b.expiresAt,
    );
  }

  async function graphql<T>(
    query: string,
    variables: Record<string, unknown>,
    preflight = true,
    pinned?: AnilistTokens,
  ): Promise<T> {
    const t = pinned ?? (await tokens());
    if (pinned && !sameConnection(pinned, await tokens()))
      throw new BeforeMediaMutationError(new Error('AniList account changed'));
    const { response, body: payload } = await doFetch.json(
      GRAPHQL,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(t?.accessToken ? { Authorization: `Bearer ${t.accessToken}` } : {}),
        },
        body: JSON.stringify({ query, variables }),
      },
      preflight,
    );
    if (response.status === 401) {
      // Nothing to refresh: drop credentials so the UI prompts a reconnect.
      await withStorageLock(TOKEN_KEY, async () => {
        if (sameConnection(t, await tokens()))
          await browser.storage.local.remove([TOKEN_KEY, PROGRESS_KEY]);
      });
      throw new HttpError(401, 'token expired or revoked');
    }
    if (response.status === 429) {
      const retryAfter = parseRetryAfter(response.headers.get('Retry-After'));
      throw new HttpError(429, 'rate limited', retryAfter);
    }
    if (preflight && response.status >= 500)
      throw new BeforeMediaMutationError(
        new HttpError(response.status, 'AniList preflight failed'),
      );
    if (!response.ok) throw new HttpError(response.status, `request failed: ${response.status}`);
    const body = payload as { data?: T; errors?: Array<{ message: string }> } | null;
    if (!body || typeof body !== 'object') {
      if (preflight) throw new BeforeMediaMutationError(new Error('Invalid AniList response'));
      throw new Error('Invalid AniList mutation response');
    }
    if (body.errors?.length) throw new HttpError(400, 'AniList GraphQL error');
    if (!body.data) {
      if (preflight) throw new BeforeMediaMutationError(new Error('Missing AniList data'));
      throw new Error('Missing AniList mutation data');
    }
    return body.data;
  }

  return {
    id: 'anilist',
    supports: ['anime', 'manga'] as MediaKind[],

    async isConnected(): Promise<boolean> {
      return (await tokens()) !== undefined;
    },

    async connect(): Promise<void> {
      requireOAuthClient(appConfig.clients.anilist);
      const redirectUri = browser.identity.getRedirectURL();
      const authorizeUrl =
        `https://anilist.co/api/v2/oauth/authorize` +
        `?client_id=${encodeURIComponent(appConfig.clients.anilist.clientId)}` +
        `&response_type=token&redirect_uri=${encodeURIComponent(redirectUri)}`;
      // The token arrives in the fragment of the final redirect URL; no endpoint to call.
      await requireDataConsent('tracker');
      const attempt = crypto.randomUUID();
      await withStorageLock(TOKEN_KEY, () => set(ATTEMPT_KEY, attempt));
      const finalUrl = await launchFlow({ url: authorizeUrl, interactive: true });
      // launchWebAuthFlow resolves with undefined when the user closes the window.
      if (!finalUrl) throw new Error('Authorization was cancelled before it completed.');
      const callback = new URL(finalUrl);
      const expected = new URL(redirectUri);
      const params = new URLSearchParams(callback.hash.slice(1));
      callback.hash = '';
      const accessToken = params.get('access_token');
      const expiry = params.get('expires_in');
      const expiresIn = expiry === null ? undefined : Number(expiry);
      if (
        expected.protocol !== 'https:' ||
        callback.href !== expected.href ||
        params.has('error') ||
        params.getAll('access_token').length !== 1 ||
        params.getAll('expires_in').length > 1 ||
        !accessToken?.trim() ||
        (expiresIn !== undefined && (!Number.isSafeInteger(expiresIn) || expiresIn <= 0)) ||
        (expiresIn !== undefined && !Number.isSafeInteger(now() + expiresIn * 1000))
      )
        throw new Error('Invalid AniList authorization callback');
      await withStorageLock(TOKEN_KEY, async () => {
        if ((await get(ATTEMPT_KEY)) !== attempt)
          throw new Error('AniList authorization superseded');
        await browser.storage.local.remove([PROGRESS_KEY, ATTEMPT_KEY]);
        await set(TOKEN_KEY, {
          accessToken,
          accountId: attempt,
          ...(expiresIn !== undefined ? { expiresAt: now() + expiresIn * 1000 } : {}),
        });
      });
    },

    async disconnect(): Promise<void> {
      await withStorageLock(TOKEN_KEY, () =>
        browser.storage.local.remove([TOKEN_KEY, PROGRESS_KEY, ATTEMPT_KEY]),
      );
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
                }
                synonyms
                seasonYear
                episodes
                chapters
              }
            }
          }
        `,
        { search: query, type },
      );
      return data.Page.media.flatMap((media) => {
        const title = media.title.english ?? media.title.romaji;
        // A candidate with no title at all can never be matched, and offering it as an empty
        // string would let the scorer pick it; skipping is the honest answer.
        if (!title) return [];
        return [
          {
            kind,
            title,
            year: media.seasonYear ?? undefined,
            ids: { anilist: media.id },
            confidence: 0.8,
            source: 'search' as const,
          },
        ];
      });
    },

    async scrobble(event: ScrobbleEvent): Promise<void> {
      return doFetch.withDelivery(async () => {
        const mediaId = event.resolved?.ids.anilist;
        if (typeof mediaId !== 'number' || !Number.isSafeInteger(mediaId) || mediaId <= 0)
          throw new HttpError(400, 'event has no anilist media id');
        if (event.state.kind !== 'anime' && event.state.kind !== 'manga')
          throw new HttpError(400, 'Unsupported AniList media kind');
        const unit = event.state.kind === 'anime' ? event.state.episode : event.state.chapter;
        if (unit === undefined || !Number.isSafeInteger(unit) || unit < 1)
          throw new HttpError(400, 'AniList requires a real episode or chapter');
        const progress = unit;
        const auth = await tokens();
        if (!auth) throw new HttpError(401, 'Not connected');
        const current = await graphql<{
          Media?: { mediaListEntry: { progress: number; status: string } | null };
        }>(
          'query ($id: Int) { Media(id: $id) { mediaListEntry { progress status } } }',
          { id: mediaId },
          true,
          auth,
        );
        if (!current?.Media || current.Media.mediaListEntry === undefined)
          throw new BeforeMediaMutationError(new Error('Missing AniList list entry'));
        const entry = current.Media.mediaListEntry;
        if (entry && (!Number.isSafeInteger(entry.progress) || entry.progress < 0))
          throw new BeforeMediaMutationError(new Error('Invalid AniList progress'));
        if (entry && (entry.progress >= progress || entry.status === 'COMPLETED')) return;

        const receipt = await graphql<{
          SaveMediaListEntry?: { id?: number; mediaId?: number; progress?: number };
        }>(
          `
            mutation ($mediaId: Int, $progress: Int) {
              SaveMediaListEntry(mediaId: $mediaId, progress: $progress) {
                id
                mediaId
                progress
              }
            }
          `,
          { mediaId, progress },
          false,
          auth,
        );
        const saved = receipt?.SaveMediaListEntry;
        if (
          typeof saved?.id !== 'number' ||
          !Number.isSafeInteger(saved.id) ||
          saved.id <= 0 ||
          saved.mediaId !== mediaId ||
          typeof saved.progress !== 'number' ||
          !Number.isSafeInteger(saved.progress) ||
          saved.progress < progress
        )
          throw new Error('Unconfirmed AniList progress update');
        await withStorageLock(TOKEN_KEY, async () => {
          if (sameConnection(auth, await tokens())) await recordSent(mediaId, progress);
        });
      });
    },
  };
}

export const anilist: Backend = createAnilist({});
