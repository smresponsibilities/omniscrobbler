import { BeforeMediaMutationError, consentFetch, requireDataConsent } from '../core/data-consent';
import { browser } from 'wxt/browser';
import { appConfig, requireOAuthClient } from '../../app.config';
import { withStorageLock } from '../core/storage';
import { HttpError, parseRetryAfter } from '../core/queue';
import { generateCodeVerifier, randomState } from '../core/pkce';
import { connected, tokenLifecycle, tokenResponse } from './token-lifecycle';
import type { Backend, MediaKind, ResolvedMedia, ScrobbleEvent } from '../types';

const AUTH = 'https://myanimelist.net/v1/oauth2';
const BASE = 'https://api.myanimelist.net/v2';

interface MalDeps {
  launchWebAuthFlowImpl: (options: { url: string; interactive: boolean }) => Promise<string>;
  fetchImpl: (url: string | URL, init?: RequestInit) => Promise<Response>;
  nowImpl: () => number;
  generateState?: () => string;
}

function check(response: Response): void {
  if (!response.ok)
    throw new HttpError(
      response.status,
      'MAL request failed',
      parseRetryAfter(response.headers.get('Retry-After')),
    );
}

/** Provisional contract: corroborated MAL v2 schema, official retrieval outstanding. */
export function createMal(deps: Partial<MalDeps> = {}) {
  const send = consentFetch('tracker', deps.fetchImpl);
  const now = deps.nowImpl ?? Date.now;
  const launch =
    deps.launchWebAuthFlowImpl ?? ((options) => browser.identity.launchWebAuthFlow(options));
  async function exchange(form: Record<string, string>) {
    const { response, body } = await send.json(
      AUTH + '/token',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ ...form, client_id: appConfig.clients.mal.clientId }),
      },
      true,
    );
    check(response);
    return body;
  }
  const tokens = tokenLifecycle('backends:mal', now, async (current) =>
    tokenResponse(
      await exchange({ grant_type: 'refresh_token', refresh_token: current.refreshToken! }),
      now(),
      current,
    ),
  );
  return {
    id: 'mal',
    supports: ['anime', 'manga'] as MediaKind[],
    async isConnected() {
      return connected(await tokens.read(), now());
    },
    async connect() {
      requireOAuthClient(appConfig.clients.mal);
      const redirect = browser.identity.getRedirectURL();
      const verifier = generateCodeVerifier();
      const state = deps.generateState?.() ?? randomState();
      const url = new URL(AUTH + '/authorize');
      url.search = new URLSearchParams({
        client_id: appConfig.clients.mal.clientId,
        response_type: 'code',
        redirect_uri: redirect,
        code_challenge: verifier,
        code_challenge_method: 'plain',
        state,
      }).toString();
      await requireDataConsent('tracker');
      const final = await launch({ url: url.href, interactive: true });
      if (!final) throw new Error('Authorization cancelled');
      const callback = new URL(final);
      const expected = new URL(redirect);
      const code = callback.searchParams.get('code');
      if (
        callback.origin !== expected.origin ||
        callback.pathname !== expected.pathname ||
        !code ||
        callback.searchParams.get('state') !== state
      ) {
        throw new Error('Invalid authorization callback');
      }
      await tokens.save(
        tokenResponse(
          await exchange({
            code,
            grant_type: 'authorization_code',
            code_verifier: verifier,
            redirect_uri: redirect,
          }),
          now(),
        ),
      );
    },
    async disconnect() {
      await tokens.clear();
      await browser.storage.local.remove('backends:mal:progress');
    },
    async search(query: string, kind: MediaKind): Promise<ResolvedMedia[]> {
      if (kind !== 'anime' && kind !== 'manga') return [];
      const url = new URL(BASE + '/' + kind);
      url.searchParams.set('q', query);
      url.searchParams.set('fields', 'alternative_titles,start_date,num_episodes,num_chapters');
      const auth = await tokens.authorize();
      const { response, body } = await send.json(url.href, {
        headers: { Authorization: `Bearer ${auth.accessToken}` },
      });
      check(response);
      const data = (body as { data?: unknown[] } | undefined)?.data;
      if (!Array.isArray(data)) throw new Error('Invalid MAL search response');
      const rows: ResolvedMedia[] = [];
      for (const entry of data) {
        const node = (
          entry as {
            node?: {
              id?: number;
              title?: string;
              start_date?: string;
              alternative_titles?: { en?: string; ja?: string; synonyms?: string[] };
            };
          }
        ).node;
        if (!node || typeof node.id !== 'number' || typeof node.title !== 'string') continue;
        const alt = node.alternative_titles;
        rows.push({
          kind,
          title: node.title,
          ids: { mal: node.id },
          year: /^\d{4}/.test(node.start_date ?? '')
            ? Number(node.start_date!.slice(0, 4))
            : undefined,
          synonyms: [alt?.en, alt?.ja, ...(alt?.synonyms ?? [])].filter(
            (value): value is string => typeof value === 'string' && !!value,
          ),
          confidence: 0.8,
          source: 'search',
        });
      }
      return rows;
    },
    async scrobble(event: ScrobbleEvent) {
      return send.withDelivery(async () => {
        const { kind, episode, chapter } = event.state;
        const id = event.resolved?.ids.mal;
        const progress = kind === 'anime' ? episode : chapter;
        if (
          (kind !== 'anime' && kind !== 'manga') ||
          typeof id !== 'number' ||
          !Number.isInteger(id) ||
          id <= 0 ||
          !Number.isInteger(progress) ||
          (progress ?? 0) <= 0
        )
          throw new HttpError(400, 'Missing valid MAL identity or unit');
        await withStorageLock('mal-progress:' + kind + ':' + id, async () => {
          const auth = await tokens.authorize();
          const headers = { Authorization: `Bearer ${auth.accessToken}` };
          const path = BASE + '/' + kind + '/' + id;
          const read = await send.json(path + '?fields=my_list_status', { headers });
          check(read.response);
          const record = read.body as
            { id?: number; my_list_status?: Record<string, unknown> | null } | undefined;
          if (
            !record ||
            typeof record !== 'object' ||
            Array.isArray(record) ||
            (record.id !== undefined && record.id !== id) ||
            (record.my_list_status == null && record.id !== id)
          ) {
            throw new BeforeMediaMutationError(new Error('Invalid MAL high-water response'));
          }
          const field = kind === 'anime' ? 'num_episodes_watched' : 'num_chapters_read';
          const remote = record.my_list_status == null ? 0 : record.my_list_status[field];
          if (typeof remote !== 'number' || !Number.isInteger(remote) || remote < 0)
            throw new BeforeMediaMutationError(new Error('Invalid MAL progress response'));
          if (remote >= progress!) return;
          const write = await send.json(path + '/my_list_status', {
            method: 'PATCH',
            headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
              [kind === 'anime' ? 'num_watched_episodes' : 'num_chapters_read']: String(progress),
            }),
          });
          check(write.response);
          const confirmed = (write.body as Record<string, unknown> | undefined)?.[field];
          if (
            typeof confirmed !== 'number' ||
            !Number.isInteger(confirmed) ||
            confirmed < progress!
          ) {
            throw new Error('Unconfirmed MAL progress update');
          }
        });
      });
    },
  };
}
export const mal: Backend = createMal();
