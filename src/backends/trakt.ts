import { consentFetch, ConsentRequiredError } from '../core/data-consent';
import { browser } from 'wxt/browser';
import { appConfig } from '../../app.config';
import { get, set } from '../core/storage';
import { HttpError, parseRetryAfter } from '../core/queue';
import type { Backend, MediaKind, ResolvedMedia, ScrobbleEvent } from '../types';

const BASE = 'https://api.trakt.tv';
const TOKEN_KEY = 'backends:trakt';

// A type alias rather than an interface: `browser.storage.local` stores JSON objects, and
// only type aliases of object literals get the implicit index signature that accepts one.
type TraktTokens = {
  accessToken: string;
  refreshToken?: string;
  /** wall-clock ms when the access token expires */
  expiresAt?: number;
};

interface DeviceCodeResponse {
  device_code: string;
  user_code: string;
  verification_url: string;
  expires_in: number;
  interval: number;
}

interface TraktDeps {
  // Narrower than `typeof fetch`: this code only ever calls it with a URL and an init, and the
  // `Request` overload of the global signature makes every test double unassignable to it.
  fetchImpl: (url: string | URL, init?: RequestInit) => Promise<Response>;
  sleepImpl: (ms: number) => Promise<void>;
  nowImpl: () => number;
}

/** Flatten any HeadersInit into a plain record, so a request has exactly one header shape. */
function toHeaderRecord(init?: HeadersInit): Record<string, string> {
  const out: Record<string, string> = {};
  new Headers(init).forEach((value, key) => {
    out[key] = value;
  });
  return out;
}

function baseHeaders(): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    'trakt-api-version': '2',
    'trakt-api-key': appConfig.clients.trakt.clientId,
  };
}

async function tokens(): Promise<TraktTokens | undefined> {
  return (await get(`backends:trakt`)) as TraktTokens | undefined;
}

async function saveTokens(tokens: TraktTokens): Promise<void> {
  await set('backends:trakt', tokens);
}

async function clearTokens(): Promise<void> {
  await browser.storage.local.remove(TOKEN_KEY);
}

/**
 * Build the Trakt backend. The injectable transport exists for tests; production uses the
 * default createTrakt() export below. Flows and payloads follow ARCHITECTURE.md section 3a
 * exactly; do not re-derive them from Trakt's docs.
 */
export function createTrakt(deps: Partial<TraktDeps> & { maxPollsOverrideForTests?: number }) {
  const doFetch = consentFetch('tracker', deps.fetchImpl);
  const sleep = deps.sleepImpl ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = deps.nowImpl ?? Date.now;

  async function request(
    path: string,
    init: RequestInit,
    tokensValue?: TraktTokens,
  ): Promise<Response> {
    const headers: Record<string, string> = { ...baseHeaders(), ...toHeaderRecord(init.headers) };
    const auth = tokensValue?.accessToken;
    if (auth) headers.Authorization = `Bearer ${auth}`;
    return doFetch(`${BASE}${path}`, { ...init, headers });
  }

  async function refresh(tokens: TraktTokens): Promise<TraktTokens> {
    const response = await request('/oauth/token', {
      method: 'POST',
      body: JSON.stringify({
        refresh_token: tokens.refreshToken,
        client_id: appConfig.clients.trakt.clientId,
        client_secret: appConfig.clients.trakt.clientSecret,
        grant_type: 'refresh_token',
      }),
    });
    if (!response.ok) throw new HttpError(response.status, 'refresh rejected');
    const body = (await response.json()) as { access_token: string; refresh_token: string };
    const fresh = { ...tokens, accessToken: body.access_token, refreshToken: body.refresh_token };
    await saveTokens(fresh);
    return fresh;
  }

  /**
   * One authorized call with the single-refresh rule: on 401 refresh once and retry; on a
   * second 401 drop the stored credentials and raise HttpError(401) so the queue marks the
   * backend disconnected instead of retrying (ARCHITECTURE.md section 8).
   */
  async function authorized(path: string, init: RequestInit): Promise<Response> {
    let current = await tokens();
    let response = await request(path, init, current);
    if (response.status === 401 && current?.refreshToken) {
      try {
        current = await refresh(current);
      } catch (error) {
        if (error instanceof ConsentRequiredError) throw error;
        // A dead refresh token means dead credentials: disconnect rather than retry.
        await clearTokens();
        throw new HttpError(401, 'unauthorized after refresh');
      }
      response = await request(path, init, current);
    }
    if (response.status === 401) {
      await clearTokens();
      throw new HttpError(401, 'unauthorized after refresh');
    }
    if (response.status === 429) {
      const retryAfter = parseRetryAfter(response.headers.get('Retry-After'));
      throw new HttpError(429, 'rate limited', retryAfter);
    }
    return response;
  }

  return {
    id: 'trakt',
    supports: ['movie', 'show'] as MediaKind[],

    async isConnected(): Promise<boolean> {
      const t = await tokens();
      return t !== undefined && (t.expiresAt === undefined || t.expiresAt > now());
    },

    async connect(onUserCode?: (info: { user_code: string; verification_url: string }) => void) {
      const codeResponse = await request('/oauth/device/code', {
        method: 'POST',
        body: JSON.stringify({ client_id: appConfig.clients.trakt.clientId }),
      });
      if (!codeResponse.ok) throw new Error(`device code request failed: ${codeResponse.status}`);
      const code = (await codeResponse.json()) as DeviceCodeResponse;
      onUserCode?.({ user_code: code.user_code, verification_url: code.verification_url });

      const deadline = now() + code.expires_in * 1000;
      // The poll-count override exists only so tests can force expiry without real waiting.
      let pollsLeft = deps.maxPollsOverrideForTests ?? Math.ceil(code.expires_in / code.interval);
      while (now() < deadline && pollsLeft-- > 0) {
        await sleep(code.interval * 1000);
        const poll = await request('/oauth/device/token', {
          method: 'POST',
          body: JSON.stringify({
            code: code.device_code,
            client_id: appConfig.clients.trakt.clientId,
            client_secret: appConfig.clients.trakt.clientSecret,
          }),
        });
        if (poll.ok) {
          const body = (await poll.json()) as {
            access_token: string;
            refresh_token: string;
            expires_in: number;
          };
          await saveTokens({
            accessToken: body.access_token,
            refreshToken: body.refresh_token,
            expiresAt: now() + body.expires_in * 1000,
          });
          return;
        }
        // 400 pending / slow_down are expected mid-flow; anything else aborts.
        if (poll.status !== 400) throw new Error(`device token poll failed: ${poll.status}`);
      }
      // Retryable by design: the user may simply not have finished typing the code in time.
      throw new HttpError(400, 'device code expired or timed out');
    },

    async disconnect(): Promise<void> {
      await clearTokens();
    },

    async search(query: string, kind: MediaKind): Promise<ResolvedMedia[]> {
      if (kind !== 'movie' && kind !== 'show') return [];
      const response = await authorized(`/search/${kind}?query=${encodeURIComponent(query)}`, {});
      if (!response.ok) return [];
      type Entry = {
        movie?: { title: string; year?: number; ids: Record<string, number | string> };
        show?: { title: string; year?: number; ids: Record<string, number | string> };
      };
      const entries = (await response.json()) as Entry[];
      return entries.map((entry) => {
        const item = entry.movie ?? entry.show!;
        return {
          kind,
          title: item.title,
          year: item.year,
          ids: item.ids as ResolvedMedia['ids'],
          confidence: 0.8,
          source: 'search' as const,
        };
      });
    },

    async scrobble(event: ScrobbleEvent): Promise<void> {
      return doFetch.withDelivery(async () => {
        const ids = event.resolved?.ids ?? {};
        // Id priority per ARCHITECTURE.md section 3a; Trakt matches on whichever it has.
        const body =
          event.state.kind === 'show'
            ? {
                progress: 100,
                episode: { ids: pickIds(ids, ['tvdb', 'trakt']) },
                season: event.state.season,
                episode_number: event.state.episode,
              }
            : { progress: 100, movie: { ids: pickIds(ids, ['imdb', 'tmdb', 'trakt']) } };
        const response = await authorized('/scrobble/stop', {
          method: 'POST',
          body: JSON.stringify(body),
        });
        if (!response.ok)
          throw new HttpError(response.status, `scrobble failed: ${response.status}`);
      });
    },
  };
}

function pickIds(ids: ResolvedMedia['ids'], order: string[]): Record<string, string | number> {
  const picked: Record<string, string | number> = {};
  for (const key of order) {
    const value = (ids as Record<string, string | number | undefined>)[key];
    if (value !== undefined) picked[key] = value;
  }
  return picked;
}

export const trakt: Backend = createTrakt({});
