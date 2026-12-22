import { consentFetch, requireDataConsent } from '../core/data-consent';
import { browser } from 'wxt/browser';
import { codeChallengeS256, generateCodeVerifier, randomState } from '../core/pkce';
import { appConfig, requireOAuthClient } from '../../app.config';
import { get, set, withStorageLock } from '../core/storage';
import { HttpError, parseRetryAfter } from '../core/queue';
import { connected, tokenLifecycle, tokenResponse, type OAuthTokens } from './token-lifecycle';
import { verifyHistoryReceipt } from './history-receipt';
import type { Backend, MediaKind, ResolvedMedia, ScrobbleEvent, DeviceCodeInfo } from '../types';

const BASE = 'https://api.trakt.tv';
export const TRAKT_DELIVERY_ENDPOINT = BASE;
const AUTH = 'https://auth.trakt.tv';
const TOKEN_KEY = 'backends:trakt';
const ATTEMPT_KEY = 'trakt:authorization-attempt';

interface TraktDeps {
  fetchImpl: (url: string | URL, init?: RequestInit) => Promise<Response>;
  sleepImpl: (ms: number) => Promise<void>;
  nowImpl: () => number;
  launchWebAuthFlowImpl: (options: { url: string; interactive: boolean }) => Promise<string>;
}

function check(response: Response): void {
  if (!response.ok)
    throw new HttpError(
      response.status,
      'Trakt request failed',
      parseRetryAfter(response.headers.get('Retry-After')),
    );
}

function headers(access?: string, write = false): Record<string, string> {
  return {
    'trakt-api-version': '2',
    'trakt-api-key': appConfig.clients.trakt.clientId,
    ...(write ? { 'Content-Type': 'application/json' } : {}),
    ...(access ? { Authorization: `Bearer ${access}` } : {}),
  };
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const abort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', abort, { once: true });
  });
}

export function createTrakt(deps: Partial<TraktDeps> & { maxPollsOverrideForTests?: number } = {}) {
  const send = consentFetch('tracker', deps.fetchImpl);
  const now = deps.nowImpl ?? Date.now;
  const legacySecret = () => {
    const secret = appConfig.clients.trakt.clientSecret?.trim();
    return secret && secret !== 'REPLACE_ME' ? secret : undefined;
  };
  async function beginAttempt(): Promise<string> {
    const attempt = crypto.randomUUID();
    await withStorageLock(TOKEN_KEY, () => set(ATTEMPT_KEY, attempt));
    return attempt;
  }
  async function requireAttempt(attempt: string): Promise<void> {
    if ((await get(ATTEMPT_KEY)) !== attempt) throw new Error('Trakt authorization superseded');
  }
  async function finishAttempt(attempt: string, result: OAuthTokens, signal?: AbortSignal) {
    signal?.throwIfAborted();
    await withStorageLock(TOKEN_KEY, async () => {
      signal?.throwIfAborted();
      await requireAttempt(attempt);
      await browser.storage.local.remove(ATTEMPT_KEY);
      await set(TOKEN_KEY, { ...result, accountId: attempt });
    });
  }
  async function connectPkce(attempt: string, signal?: AbortSignal) {
    const redirect = browser.identity.getRedirectURL();
    const expected = new URL(redirect);
    if (
      expected.protocol !== 'https:' ||
      expected.username ||
      expected.password ||
      expected.search ||
      expected.hash
    )
      throw new Error('Invalid Trakt callback registration');
    const verifier = generateCodeVerifier();
    const state = randomState();
    const url = new URL(AUTH + '/oauth/authorize');
    url.search = new URLSearchParams({
      client_id: appConfig.clients.trakt.clientId,
      redirect_uri: redirect,
      response_type: 'code',
      code_challenge: await codeChallengeS256(verifier),
      code_challenge_method: 'S256',
      state,
    }).toString();
    await requireDataConsent('tracker');
    signal?.throwIfAborted();
    const launch =
      deps.launchWebAuthFlowImpl ?? ((options) => browser.identity.launchWebAuthFlow(options));
    const final = await launch({ url: url.href, interactive: true });
    signal?.throwIfAborted();
    if (!final) throw new Error('Trakt authorization cancelled');
    const callback = new URL(final);
    const code = callback.searchParams.get('code');
    const base = new URL(callback.href);
    base.search = '';
    if (
      base.href !== expected.href ||
      callback.searchParams.has('error') ||
      callback.searchParams.getAll('code').length !== 1 ||
      callback.searchParams.getAll('state').length !== 1 ||
      callback.searchParams.get('state') !== state ||
      !code
    )
      throw new Error('Invalid Trakt authorization callback');
    await requireAttempt(attempt);
    const { response, body } = await authPost(
      '/oauth/token',
      {
        client_id: appConfig.clients.trakt.clientId,
        redirect_uri: redirect,
        grant_type: 'authorization_code',
        code,
        code_verifier: verifier,
      },
      signal,
    );
    check(response);
    signal?.throwIfAborted();
    const result = tokenResponse(body, now());
    if (!result.refreshToken || !result.expiresAt || result.expiresAt <= now())
      throw new Error('Invalid Trakt PKCE token response');
    await finishAttempt(attempt, result, signal);
  }
  async function authPost(path: string, body: Record<string, unknown>, signal?: AbortSignal) {
    return send.json(
      AUTH + path,
      { method: 'POST', headers: headers(undefined, true), body: JSON.stringify(body), signal },
      true,
    );
  }
  const tokens = tokenLifecycle(TOKEN_KEY, now, async (current) => {
    const { response, body } = await authPost('/oauth/token', {
      refresh_token: current.refreshToken,
      client_id: appConfig.clients.trakt.clientId,
      ...(legacySecret() ? { client_secret: legacySecret() } : {}),
      grant_type: 'refresh_token',
    });
    if (response.status === 400 || response.status === 401)
      throw new HttpError(401, 'Trakt reconnect required');
    check(response);
    return tokenResponse(body, now(), current);
  });
  async function authorized(path: string, method: 'GET' | 'POST', body?: unknown) {
    let auth = await tokens.read();
    if (auth) auth = await tokens.authorize();
    if (!auth && method === 'POST') throw new HttpError(401, 'Not connected');
    const request = (access?: string) =>
      send.json(BASE + path, {
        method,
        headers: headers(access, method === 'POST'),
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    let result = await request(auth?.accessToken);
    // A definite authentication refusal is not an accepted history mutation.
    if (result.response.status === 401 && auth?.refreshToken) {
      auth = await tokens.authorize(auth.accessToken);
      result = await request(auth.accessToken);
    }
    if (result.response.status === 401) await tokens.clear();
    check(result.response);
    return result.body;
  }

  return {
    id: 'trakt',
    supports: ['movie', 'show'] as MediaKind[],
    async isConnected() {
      return connected(await tokens.read(), now());
    },
    async connect(onUserCode?: (info: DeviceCodeInfo) => void, signal?: AbortSignal) {
      requireOAuthClient({ clientId: appConfig.clients.trakt.clientId });
      signal?.throwIfAborted();
      const attempt = await beginAttempt();
      if (!legacySecret()) return connectPkce(attempt, signal);
      const result = await authPost(
        '/oauth/device/code',
        { client_id: appConfig.clients.trakt.clientId },
        signal,
      );
      check(result.response);
      signal?.throwIfAborted();
      const code = result.body as DeviceCodeInfo & {
        device_code: string;
        expires_in: number;
        interval: number;
      };
      if (
        !code ||
        typeof code.device_code !== 'string' ||
        typeof code.user_code !== 'string' ||
        !Number.isFinite(code.expires_in) ||
        code.expires_in <= 0 ||
        !Number.isFinite(code.interval) ||
        code.interval <= 0
      ) {
        throw new Error('Invalid Trakt device code');
      }
      const verification = new URL(code.verification_url);
      if (
        verification.protocol !== 'https:' ||
        !['auth.trakt.tv', 'trakt.tv'].includes(verification.host) ||
        verification.username ||
        verification.password
      )
        throw new Error('Invalid Trakt verification URL');
      onUserCode?.({ user_code: code.user_code, verification_url: code.verification_url });
      const deadline = now() + code.expires_in * 1000;
      let interval = code.interval * 1000;
      let remaining = deps.maxPollsOverrideForTests ?? Math.ceil(code.expires_in / code.interval);
      while (now() < deadline && remaining-- > 0) {
        signal?.throwIfAborted();
        await requireAttempt(attempt);
        await (deps.sleepImpl ? deps.sleepImpl(interval) : abortableSleep(interval, signal));
        signal?.throwIfAborted();
        if (now() >= deadline) break;
        const poll = await authPost(
          '/oauth/device/token',
          {
            code: code.device_code,
            client_id: appConfig.clients.trakt.clientId,
            client_secret: appConfig.clients.trakt.clientSecret,
          },
          signal,
        );
        signal?.throwIfAborted();
        if (now() >= deadline) break;
        if (poll.response.ok) {
          await finishAttempt(attempt, tokenResponse(poll.body, now()), signal);
          return;
        }
        if (poll.response.status === 400) continue;
        if (poll.response.status === 429) {
          interval = Math.max(
            interval + 5000,
            (parseRetryAfter(poll.response.headers.get('Retry-After')) ?? 0) * 1000,
          );
          continue;
        }
        check(poll.response);
      }
      throw new HttpError(400, 'Device code expired or timed out');
    },
    async disconnect() {
      await withStorageLock(TOKEN_KEY, () =>
        browser.storage.local.remove([TOKEN_KEY, ATTEMPT_KEY]),
      );
    },
    async search(query: string, kind: MediaKind): Promise<ResolvedMedia[]> {
      if (kind !== 'movie' && kind !== 'show') return [];
      const body = await authorized(
        '/search/' + kind + '?query=' + encodeURIComponent(query),
        'GET',
      );
      if (!Array.isArray(body)) throw new Error('Invalid Trakt search response');
      return body.flatMap((entry) => {
        const item = entry[kind];
        return item && typeof item.title === 'string' && item.ids
          ? [
              {
                kind,
                title: item.title,
                year: item.year,
                ids: item.ids,
                confidence: 0.8,
                source: 'search' as const,
              },
            ]
          : [];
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
        let payload: unknown;
        if (kind === 'movie')
          payload = { movies: [{ ids: pick(['imdb', 'tmdb', 'trakt']), watched_at }] };
        else if (kind === 'show') {
          if (
            !Number.isInteger(season) ||
            (season ?? -1) < 0 ||
            !Number.isInteger(episode) ||
            (episode ?? 0) <= 0
          )
            throw new HttpError(400, 'Missing season or episode');
          payload = {
            shows: [
              {
                ids: pick(['tvdb', 'trakt', 'imdb', 'tmdb']),
                seasons: [{ number: season, episodes: [{ number: episode, watched_at }] }],
              },
            ],
          };
        } else throw new HttpError(400, 'Unsupported Trakt media');
        const receipt = await authorized('/sync/history', 'POST', payload);
        verifyHistoryReceipt(receipt, kind === 'movie' ? 'movies' : 'episodes');
      });
    },
  };
}
export const trakt: Backend = createTrakt();
