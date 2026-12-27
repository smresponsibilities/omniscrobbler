import { consentFetch, requireDataConsent } from '../core/data-consent';
import { browser } from 'wxt/browser';
import { appConfig, requireOAuthClient } from '../../app.config';
import { get, set, withStorageLock } from '../core/storage';
import { HttpError, parseRetryAfter } from '../core/queue';
import { codeChallengeS256, generateCodeVerifier, randomState } from '../core/pkce';
import { connected, tokenLifecycle, tokenResponse } from './token-lifecycle';
import { nowPlayingRequestFence } from '../core/account-identity';
import { verifyHistoryReceipt } from './history-receipt';
import type {
  Backend,
  MediaKind,
  NowPlayingPhase,
  NowPlayingAuthorization,
  ResolvedMedia,
  ScrobbleEvent,
} from '../types';

const BASE = 'https://api.simkl.com';
const ISSUER = 'https://simkl.com';
const SCOPE = 'media:read media:write';
const TOKEN_KEY = 'backends:simkl';
const ATTEMPT_KEY = 'simkl:authorization-attempt';

interface SimklDeps {
  launchWebAuthFlowImpl: (options: { url: string; interactive: boolean }) => Promise<string>;
  fetchImpl: (url: string | URL, init?: RequestInit) => Promise<Response>;
  nowImpl: () => number;
  generateState?: () => string;
}

function urlFor(path: string): URL {
  const url = new URL(path, BASE);
  url.searchParams.set('client_id', appConfig.clients.simkl.clientId);
  url.searchParams.set('app-name', 'omniscrobbler');
  url.searchParams.set('app-version', '1.0');
  return url;
}

function check(response: Response): void {
  if (!response.ok)
    throw new HttpError(
      response.status,
      'Simkl request failed',
      parseRetryAfter(response.headers.get('Retry-After')),
    );
}

export function createSimkl(deps: Partial<SimklDeps> = {}) {
  const send = consentFetch('tracker', deps.fetchImpl);
  const now = deps.nowImpl ?? Date.now;
  const launch =
    deps.launchWebAuthFlowImpl ?? ((options) => browser.identity.launchWebAuthFlow(options));
  async function exchange(form: Record<string, string>) {
    const result = await send.json(
      urlFor('/oauth2/token').href,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ ...form, client_id: appConfig.clients.simkl.clientId }),
      },
      true,
    );
    check(result.response);
    return result.body;
  }
  const tokens = tokenLifecycle(TOKEN_KEY, now, async (current) =>
    tokenResponse(
      await exchange({ grant_type: 'refresh_token', refresh_token: current.refreshToken! }),
      now(),
      current,
    ),
  );

  async function clearIfCurrent(accessToken: string): Promise<void> {
    await withStorageLock(TOKEN_KEY, async () => {
      const current = (await get(TOKEN_KEY)) as { accessToken?: string } | undefined;
      if (current?.accessToken === accessToken) await browser.storage.local.remove(TOKEN_KEY);
    });
  }

  function headers(access?: string, write = false): Record<string, string> {
    return {
      'simkl-api-key': appConfig.clients.simkl.clientId,
      ...(access ? { Authorization: `Bearer ${access}` } : {}),
      ...(write ? { 'Content-Type': 'application/json' } : {}),
    };
  }

  return {
    id: 'simkl',
    supports: ['movie', 'show', 'anime'] as MediaKind[],
    async isConnected() {
      return connected(await tokens.read(), now());
    },
    async connect() {
      requireOAuthClient(appConfig.clients.simkl);
      const redirect = browser.identity.getRedirectURL();
      const verifier = generateCodeVerifier();
      const state = deps.generateState?.() ?? randomState();
      const url = new URL('/oauth2/authorize', ISSUER);
      url.search = new URLSearchParams({
        client_id: appConfig.clients.simkl.clientId,
        response_type: 'code',
        redirect_uri: redirect,
        code_challenge: await codeChallengeS256(verifier),
        code_challenge_method: 'S256',
        state,
        scope: SCOPE,
      }).toString();
      await requireDataConsent('tracker');
      const attempt = crypto.randomUUID();
      await withStorageLock(TOKEN_KEY, () => set(ATTEMPT_KEY, attempt));
      const final = await launch({ url: url.href, interactive: true });
      if (!final) throw new Error('Authorization cancelled');
      const callback = new URL(final);
      const expected = new URL(redirect);
      const issuer = callback.searchParams.get('iss');
      const code = callback.searchParams.get('code');
      if (
        callback.origin !== expected.origin ||
        callback.pathname !== expected.pathname ||
        callback.searchParams.has('error') ||
        callback.searchParams.getAll('code').length !== 1 ||
        callback.searchParams.getAll('state').length !== 1 ||
        !code ||
        callback.searchParams.get('state') !== state ||
        (issuer !== null && issuer !== ISSUER)
      ) {
        throw new Error('Invalid authorization callback');
      }
      if ((await get(ATTEMPT_KEY)) !== attempt) throw new Error('Simkl authorization superseded');
      const body = await exchange({
        code,
        redirect_uri: redirect,
        code_verifier: verifier,
        grant_type: 'authorization_code',
      });
      const result = tokenResponse(body, now());
      await withStorageLock(TOKEN_KEY, async () => {
        if ((await get(ATTEMPT_KEY)) !== attempt) throw new Error('Simkl authorization superseded');
        await browser.storage.local.remove(ATTEMPT_KEY);
        await set(TOKEN_KEY, { ...result, accountId: attempt });
      });
    },
    async disconnect(options?: { localOnly?: boolean }) {
      // Local disconnect must succeed even if consent was withdrawn or revocation fails.
      try {
        const current = options?.localOnly ? undefined : await tokens.read();
        if (current?.accessToken) {
          await send.preflight(urlFor('/oauth2/revoke').href, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
              token: current.refreshToken ?? current.accessToken,
              client_id: appConfig.clients.simkl.clientId,
            }),
          });
        }
      } finally {
        await withStorageLock(TOKEN_KEY, () =>
          browser.storage.local.remove([TOKEN_KEY, ATTEMPT_KEY]),
        );
      }
    },
    async nowPlaying(
      event: ScrobbleEvent,
      phase: NowPlayingPhase,
      authorization?: NowPlayingAuthorization,
    ) {
      if (!['start', 'pause', 'stop'].includes(phase))
        throw new HttpError(400, 'Unsupported Simkl now playing phase');
      const { kind, season, episode } = event.state;
      const ids = event.resolved?.ids ?? {};
      const measured = Math.min(100, Math.max(0, Math.round(event.state.progress * 100)));
      // Simkl treats a stop at min_progress (80% by default) as a history write.
      // Keep the ephemeral stop below that threshold so completion is the only write.
      const progress = phase === 'stop' ? Math.min(measured, 79) : measured;
      const pick = (keys: (keyof typeof ids)[]) => {
        const selected = Object.fromEntries(
          keys.flatMap((key) => {
            const value = ids[key];
            return (typeof value === 'number' && Number.isFinite(value) && value > 0) ||
              (typeof value === 'string' && value.trim().length > 0)
              ? [[key, value]]
              : [];
          }),
        );
        if (!Object.keys(selected).length) throw new HttpError(400, 'Missing provider identity');
        return selected;
      };
      let body: Record<string, unknown>;
      if (kind === 'movie') {
        body = { progress, movie: { ids: pick(['simkl', 'imdb', 'tmdb']) } };
      } else {
        if (!Number.isInteger(episode) || (episode ?? 0) < 1)
          throw new HttpError(400, 'Missing episode number');
        if (!Number.isInteger(season) || (season ?? -1) < 0)
          throw new HttpError(400, 'Missing season number');
        const episodeBody = { season, number: episode };
        if (kind === 'anime')
          body = {
            progress,
            anime: { ids: pick(['simkl', 'mal', 'anilist', 'tvdb', 'imdb', 'tmdb']) },
            episode: episodeBody,
          };
        else if (kind === 'show')
          body = {
            progress,
            show: { ids: pick(['simkl', 'tvdb', 'imdb', 'tmdb']) },
            episode: episodeBody,
          };
        else throw new HttpError(400, 'Unsupported Simkl media');
      }
      const fence = nowPlayingRequestFence(authorization);
      await fence.check();
      const current = await tokens.read();
      const accountId = await fence.accountFor(current);
      let auth = current
        ? await tokens.authorize(undefined, accountId, authorization && fence.check)
        : undefined;
      if (!auth) throw new HttpError(401, 'Not connected');
      const postNowPlaying = async (accessToken: string) => {
        if (authorization) {
          await fence.accountFor(await tokens.read());
          await fence.check();
          fence.beginStatusRequest();
        }
        return send.json(urlFor('/scrobble/' + phase).href, {
          method: 'POST',
          headers: headers(accessToken, true),
          body: JSON.stringify(body),
        });
      };
      let result = await postNowPlaying(auth.accessToken);
      if (result.response.status === 401 && auth.refreshToken) {
        auth = await tokens.authorize(auth.accessToken, accountId, authorization && fence.check);
        result = await postNowPlaying(auth.accessToken);
      }
      if (result.response.status === 401) await tokens.clearIfCurrent(auth.accessToken, accountId);
      check(result.response);
    },
    async search(
      query: string,
      kind: MediaKind,
      authorization?: NowPlayingAuthorization,
    ): Promise<ResolvedMedia[]> {
      if (!['movie', 'show', 'anime'].includes(kind)) return [];
      const url = urlFor('/search/' + (kind === 'show' ? 'tv' : kind));
      url.searchParams.set('q', query);
      const fence = nowPlayingRequestFence(authorization);
      await fence.check();
      const current = await tokens.read();
      const accountId = await fence.accountFor(current);
      const auth = current
        ? await tokens.authorize(undefined, accountId, authorization && fence.check)
        : undefined;
      if (authorization) {
        await fence.accountFor(await tokens.read());
        await fence.check();
      }
      const { response, body } = await send.json(url.href, { headers: headers(auth?.accessToken) });
      check(response);
      if (!Array.isArray(body)) throw new Error('Invalid Simkl search response');
      return body
        .filter(
          (entry) => typeof entry?.title === 'string' && entry.ids && typeof entry.ids === 'object',
        )
        .map((entry) => {
          const { simkl_id, ...ids } = entry.ids;
          return {
            kind,
            title: entry.title,
            year: entry.year,
            ids: { ...ids, ...(simkl_id !== undefined ? { simkl: simkl_id } : {}) },
            confidence: 0.8,
            source: 'search' as const,
          };
        });
    },
    async scrobble(event: ScrobbleEvent) {
      return send.withDelivery(async () => {
        const { kind, season, episode } = event.state;
        const ids = event.resolved?.ids ?? {};
        const watched_at = new Date(event.createdAt).toISOString();
        const pick = (keys: (keyof typeof ids)[]) => {
          const selected = Object.fromEntries(
            keys.flatMap((key) => {
              const value = ids[key];
              return (typeof value === 'number' && Number.isFinite(value) && value > 0) ||
                (typeof value === 'string' && value.trim().length > 0)
                ? [[key, value]]
                : [];
            }),
          );
          if (!Object.keys(selected).length) throw new HttpError(400, 'Missing provider identity');
          return selected;
        };
        let body: Record<string, unknown>;
        if (kind === 'movie') {
          body = { movies: [{ ids: pick(['simkl', 'imdb', 'tmdb']), watched_at }] };
        } else {
          if (!Number.isInteger(episode) || (episode ?? 0) < 1)
            throw new HttpError(400, 'Missing episode number');
          const ep = { number: episode, watched_at };
          if (kind === 'anime' && (ids.simkl || ids.mal || ids.anilist)) {
            body = { anime: [{ ids: pick(['simkl', 'mal', 'anilist']), episodes: [ep] }] };
          } else if (kind === 'show' || kind === 'anime') {
            if (!Number.isInteger(season) || (season ?? -1) < 0)
              throw new HttpError(400, 'Missing season number');
            body = {
              shows: [
                {
                  ids: pick(['simkl', 'tvdb', 'imdb', 'tmdb']),
                  ...(kind === 'anime' ? { use_tvdb_anime_seasons: true } : {}),
                  seasons: [{ number: season, episodes: [ep] }],
                },
              ],
            };
          } else throw new HttpError(400, 'Unsupported Simkl media');
        }
        let auth = await tokens.authorize();
        const postHistory = (accessToken: string) =>
          send.json(urlFor('/sync/history').href, {
            method: 'POST',
            headers: headers(accessToken, true),
            body: JSON.stringify(body),
          });
        let result = await postHistory(auth.accessToken);
        // A definite rejection is not an accepted mutation, so one refresh-and-retry is safe.
        if (result.response.status === 401 && auth.refreshToken) {
          auth = await tokens.authorize(auth.accessToken);
          result = await postHistory(auth.accessToken);
        }
        if (result.response.status === 401) await clearIfCurrent(auth.accessToken);
        check(result.response);
        verifyHistoryReceipt(result.body, kind === 'movie' ? 'movies' : 'episodes', true);
      });
    },
  };
}
export const simkl: Backend = createSimkl();
