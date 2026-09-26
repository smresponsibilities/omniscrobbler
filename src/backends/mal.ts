import { browser } from 'wxt/browser';
import { appConfig } from '../../app.config';
import { get, set, update } from '../core/storage';
import { HttpError } from '../core/queue';
import type { Backend, MediaKind, ResolvedMedia, ScrobbleEvent } from '../types';

const BASE = 'https://myanimelist.net';
const TOKEN_KEY = 'backends:mal';
const PROGRESS_KEY = 'backends:mal:progress';

interface MalTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
}

interface MalDeps {
  launchWebAuthFlowImpl: (options: { url: string; interactive: boolean }) => Promise<string>;
  fetchImpl: (url: string | URL, init?: RequestInit) => Promise<Response>;
  nowImpl: () => number;
  generateState?: () => string;
}

/** Minimal PKCE helpers that run in a service-worker context. */
function base64url(bytes: Uint8Array): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const b = bytes;
  const n = b.length;
  let out = '';
  for (let i = 0; i < n; i += 3) {
    if (i + 2 < n) {
      out += chars[b[i] >>> 2];
      out += chars[((b[i] & 0x03) << 4) | (b[i + 1] >>> 4)];
      out += chars[((b[i + 1] & 0x0f) << 2) | (b[i + 2] >>> 6)];
      out += chars[b[i + 2] & 0x3f];
    } else if (i + 1 < n) {
      out += chars[b[i] >>> 2];
      out += chars[((b[i] & 0x03) << 4) | (b[i + 1] >>> 4)];
      out += chars[(b[i + 1] & 0x0f) << 2];
    } else {
      out += chars[b[i] >>> 2];
      out += chars[(b[i] & 0x03) << 4];
    }
  }
  return out;
}

async function generateCodeVerifier(): Promise<string> {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return base64url(bytes);
}

/** Persisted progress per media ID — never sends a lower value than what MAL already has. */
async function highestSent(mediaId: number): Promise<number> {
  const store = await get<Record<number, number>>(PROGRESS_KEY);
  return store?.[mediaId] ?? 0;
}

async function recordSent(mediaId: number, progress: number): Promise<void> {
  await update(PROGRESS_KEY, (current) => ({
    ...current,
    [mediaId]: Math.max(current?.[mediaId] ?? 0, progress),
  }));
}

/**
 * Creates a MyAnimeList backend adapter.
 * MyAnimeList uses PKCE (Proof Key for Code Exchange) authentication.
 * The code_verifier equals the code_challenge (no SHA-256 step).
 */
export function createMal(deps: Partial<MalDeps> = {}) {
  const doFetch = deps.fetchImpl ?? fetch;
  const now = deps.nowImpl ?? Date.now;
  const launchFlow =
    deps.launchWebAuthFlowImpl ?? ((options) => browser.identity.launchWebAuthFlow(options));

  async function tokens(): Promise<MalTokens | undefined> {
    return (await get(TOKEN_KEY)) as MalTokens | undefined;
  }

  return {
    id: 'mal',
    supports: ['anime', 'manga'] as MediaKind[],

    async isConnected(): Promise<boolean> {
      const t = await tokens();
      return t !== undefined && (t.expiresAt === undefined || t.expiresAt > now());
    },

    async connect(): Promise<void> {
      const redirectUri = browser.identity.getRedirectURL();
      const verifier = await generateCodeVerifier();
      // MyAnimeList uses plain PKCE: code_challenge === code_verifier (no SHA-256)
      const state = deps.generateState?.() ?? crypto.randomUUID();

      const authorizeUrl =
        `https://myanimelist.net/oauth/authorize` +
        `?client_id=${encodeURIComponent(appConfig.clients.mal.clientId)}` +
        `&response_type=code` +
        `&redirect_uri=${encodeURIComponent(redirectUri)}` +
        `&code_challenge=${encodeURIComponent(verifier)}` +
        `&code_challenge_method=plain` +
        `&state=${encodeURIComponent(state)}`;

      const finalUrl = await launchFlow({ url: authorizeUrl, interactive: true });
      const url = new URL(finalUrl);
      const code = url.searchParams.get('code');
      const returnedState = url.searchParams.get('state');
      if (!code || returnedState !== state) throw new Error('authorization did not return a code');

      const response = await doFetch(`${BASE}/oauth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code,
          client_id: appConfig.clients.mal.clientId,
          grant_type: 'authorization_code',
          code_verifier: verifier,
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
      await browser.storage.local.remove(PROGRESS_KEY);
    },

    async search(query: string, kind: MediaKind): Promise<ResolvedMedia[]> {
      if (kind !== 'anime' && kind !== 'manga') return [];
      const type = kind;
      const url = new URL(`/v2/${type}`, BASE);
      url.searchParams.set('q', query);
      const t = await tokens();
      const response = await doFetch(url.toString(), {
        headers: {
          'Content-Type': 'application/json',
          ...(t?.accessToken ? { Authorization: `Bearer ${t.accessToken}` } : {}),
        },
      });
      if (!response.ok) return [];
      const body = (await response.json()) as {
        data?: Array<{
          id: number;
          title: { user_preferred: string };
          episodes?: number;
          chapters?: number;
        }>;
      };
      return (body.data ?? []).map((item) => ({
        kind,
        title: item.title.user_preferred,
        year: undefined,
        ids: { mal: item.id },
        confidence: 0.8,
        source: 'search' as const,
      }));
    },

    async scrobble(event: ScrobbleEvent): Promise<void> {
      const t = await this.authed();
      const kind = event.state.kind;
      const mediaId = event.resolved?.ids.mal;
      if (typeof mediaId !== 'number') throw new HttpError(400, 'event has no MAL id');

      const progress =
        kind === 'anime'
          ? (event.state.episode ?? Math.round(event.state.progress * 100))
          : (event.state.chapter ?? Math.round(event.state.progress * 100));

      const current = await highestSent(mediaId);
      if (current >= progress) return;

      const path =
        kind === 'anime'
          ? `/v2/anime/${mediaId}/my_list_status`
          : `/v2/manga/${mediaId}/my_list_status`;
      const body =
        kind === 'anime' ? { num_watched_episodes: progress } : { num_chapters_read: progress };

      const response = await doFetch(`${BASE}${path}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${t.accessToken}`,
        },
        body: JSON.stringify(body),
      });

      if (response.status === 401) {
        await browser.storage.local.remove(TOKEN_KEY);
        throw new HttpError(401, 'token expired or revoked');
      }
      if (!response.ok)
        throw new HttpError(response.status, `history add failed: ${response.status}`);

      await recordSent(mediaId, progress);
    },

    async authed(): Promise<MalTokens> {
      const t = await tokens();
      if (!t) throw new HttpError(401, 'not connected');
      if (t.expiresAt && t.expiresAt <= now()) {
        if (!t.refreshToken) throw new HttpError(401, 'token expired');
        return this.refreshToken(t.refreshToken);
      }
      return t;
    },

    async refreshToken(refreshToken: string): Promise<MalTokens> {
      const response = await doFetch(`${BASE}/oauth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: appConfig.clients.mal.clientId,
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
        }),
      });
      if (!response.ok) throw new HttpError(response.status, 'token refresh failed');
      const body = (await response.json()) as {
        access_token: string;
        refresh_token?: string;
        expires_in?: number;
      };
      const newTokens: MalTokens = {
        accessToken: body.access_token,
        refreshToken: body.refresh_token ?? refreshToken,
        expiresAt: body.expires_in ? now() + body.expires_in * 1000 : undefined,
      };
      await set(TOKEN_KEY, newTokens);
      return newTokens;
    },
  };
}

export const mal: Backend = createMal({});
