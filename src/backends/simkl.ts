import { consentFetch, requireDataConsent } from '../core/data-consent';
import { browser } from 'wxt/browser';
import { appConfig } from '../../app.config';
import { get, set } from '../core/storage';
import { HttpError } from '../core/queue';
import { codeChallengeS256, generateCodeVerifier, randomState } from '../core/pkce';
import type { Backend, MediaKind, ResolvedMedia, ScrobbleEvent } from '../types';

const BASE = 'https://api.simkl.com';
const TOKEN_KEY = 'backends:simkl';
const APP_NAME = 'omniscrobbler';

interface SimklTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
}

interface SimklDeps {
  launchWebAuthFlowImpl: (options: { url: string; interactive: boolean }) => Promise<string>;
  fetchImpl: (url: string | URL, init?: RequestInit) => Promise<Response>;
  nowImpl: () => number;
  generateState?: () => string;
}

function simklParams(): URLSearchParams {
  return new URLSearchParams({
    client_id: appConfig.clients.simkl.clientId,
    'app-name': APP_NAME,
    'app-version': '1.0',
  });
}

function simklHeaders(accessToken?: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    'User-Agent': `${APP_NAME}/1.0`,
  };
}

async function tokens(): Promise<SimklTokens | undefined> {
  return (await get(TOKEN_KEY)) as SimklTokens | undefined;
}

export function createSimkl(deps: Partial<SimklDeps> = {}) {
  const doFetch = consentFetch('tracker', deps.fetchImpl);
  const launchFlow =
    deps.launchWebAuthFlowImpl ?? ((options) => browser.identity.launchWebAuthFlow(options));
  const now = deps.nowImpl ?? Date.now;

  async function request(path: string, init: RequestInit): Promise<Response> {
    const url = new URL(path, BASE);
    url.search = simklParams().toString();
    const headers: Record<string, string> = {
      ...simklHeaders(),
      ...(init.headers as Record<string, string>),
    };
    return doFetch(url.toString(), { ...init, headers });
  }

  return {
    id: 'simkl',
    supports: ['movie', 'show', 'anime'] as MediaKind[],

    async isConnected(): Promise<boolean> {
      const t = await tokens();
      return t !== undefined && (t.expiresAt === undefined || t.expiresAt > now());
    },

    async connect(): Promise<void> {
      const redirectUri = browser.identity.getRedirectURL();
      const verifier = generateCodeVerifier();
      const challenge = await codeChallengeS256(verifier);
      const state = deps.generateState?.() ?? randomState();

      const authorizeUrl =
        `https://simkl.com/oauth/authorize` +
        `?client_id=${encodeURIComponent(appConfig.clients.simkl.clientId)}` +
        `&response_type=code` +
        `&redirect_uri=${encodeURIComponent(redirectUri)}` +
        `&code_challenge=${encodeURIComponent(challenge)}` +
        `&code_challenge_method=S256` +
        `&state=${encodeURIComponent(state)}`;

      await requireDataConsent('tracker');
      const finalUrl = await launchFlow({ url: authorizeUrl, interactive: true });
      // launchWebAuthFlow resolves with undefined when the user closes the window.
      if (!finalUrl) throw new Error('Authorization was cancelled before it completed.');
      const url = new URL(finalUrl);
      const code = url.searchParams.get('code');
      const returnedState = url.searchParams.get('state');
      if (!code || returnedState !== state) throw new Error('authorization did not return a code');

      const response = await doFetch(`${BASE}/oauth/token?${simklParams()}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code,
          client_id: appConfig.clients.simkl.clientId,
          redirect_uri: redirectUri,
          code_verifier: verifier,
          grant_type: 'authorization_code',
        }),
      });
      if (!response.ok) throw new HttpError(response.status, 'token exchange failed');
      const body = (await response.json()) as {
        access_token: string;
        refresh_token?: string;
        expires_in?: number;
      };
      await set(TOKEN_KEY, {
        accessToken: body.access_token,
        refreshToken: body.refresh_token,
        expiresAt: body.expires_in ? now() + body.expires_in * 1000 : undefined,
      });
    },

    async disconnect(): Promise<void> {
      await browser.storage.local.remove(TOKEN_KEY);
    },

    async search(query: string, kind: MediaKind): Promise<ResolvedMedia[]> {
      const type = kind === 'show' ? 'tv' : kind;
      const url = new URL(`/search/${type}`, BASE);
      url.searchParams.set('client_id', appConfig.clients.simkl.clientId);
      url.searchParams.set('app-name', APP_NAME);
      url.searchParams.set('app-version', '1.0');
      url.searchParams.set('query', query);
      const response = await doFetch(url.toString(), {
        headers: simklHeaders(),
      });
      if (!response.ok) return [];
      type Entry = { ids: Record<string, string | number>; title: string; year?: number };
      const entries = (await response.json()) as Entry[];
      return entries.map((e) => ({
        kind,
        title: e.title,
        year: e.year,
        ids: e.ids as ResolvedMedia['ids'],
        confidence: 0.8,
        source: 'search' as const,
      }));
    },

    async scrobble(event: ScrobbleEvent): Promise<void> {
      return doFetch.withDelivery(async () => {
        const kind = event.state.kind;
        const watchedAt = new Date(event.state.capturedAt).toISOString();
        const ids = event.resolved?.ids ?? {};

        let body: Record<string, unknown>;
        if (kind === 'show') {
          const episode = { number: event.state.episode };
          const season = { number: event.state.season, episodes: [episode] };
          body = { shows: [{ ids, watched_at: watchedAt, seasons: [season] }] };
        } else {
          body = { movies: [{ ids, watched_at: watchedAt }] };
        }

        const response = await request('/sync/history', {
          method: 'POST',
          body: JSON.stringify(body),
        });
        if (!response.ok)
          throw new HttpError(response.status, `history add failed: ${response.status}`);
      });
    },
  };
}

export const simkl: Backend = createSimkl({});
