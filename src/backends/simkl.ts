import { browser } from 'wxt/browser';
import { appConfig } from '../../app.config';
import { get, set } from '../core/storage';
import { HttpError } from '../core/queue';
import type { Backend, MediaKind, ResolvedMedia, ScrobbleEvent } from '../types';

const BASE = 'https://api.simkl.com';
const TOKEN_KEY = 'backends:simkl';
const APP_NAME = 'content-scrobbler';

interface SimklTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
}

interface SimklDeps {
  launchWebAuthFlowImpl: (options: { url: string; interactive: boolean }) => Promise<string>;
  fetchImpl: typeof fetch;
  nowImpl: () => number;
  generateState?: () => string;
}

/** Minimal PKCE helpers that run in a service-worker context. */
function base64url(bytes: Uint8Array): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += chars[bytes[i] & 0x3f];
  }
  return out;
}

async function generateCodeVerifier(): Promise<string> {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return base64url(bytes);
}

async function sha256(plain: string): Promise<string> {
  const data = new TextEncoder().encode(plain);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return base64url(new Uint8Array(hash));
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
  const doFetch = deps.fetchImpl ?? fetch;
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
      const verifier = await generateCodeVerifier();
      const challenge = await sha256(verifier);
      const state = deps.generateState?.() ?? crypto.randomUUID();

      const authorizeUrl =
        `https://simkl.com/oauth/authorize` +
        `?client_id=${encodeURIComponent(appConfig.clients.simkl.clientId)}` +
        `&response_type=code` +
        `&redirect_uri=${encodeURIComponent(redirectUri)}` +
        `&code_challenge=${encodeURIComponent(challenge)}` +
        `&code_challenge_method=S256` +
        `&state=${encodeURIComponent(state)}`;

      const finalUrl = await launchFlow({ url: authorizeUrl, interactive: true });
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
    },
  };
}

export const simkl: Backend = createSimkl({});
