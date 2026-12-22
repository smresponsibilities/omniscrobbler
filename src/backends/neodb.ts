import { endpointBase, fetchJsonWithTimeout, fetchWithTimeout } from '../core/net';
import { BeforeMediaMutationError, consentFetch } from '../core/data-consent';
import { HttpError, parseRetryAfter } from '../core/queue';
import { credentialLifecycle } from './token-lifecycle';
import type { Backend, MediaKind, ResolvedMedia, ScrobbleEvent } from '../types';

const TOKEN_KEY = 'backends:neodb';
const credentials = credentialLifecycle(TOKEN_KEY);

export interface NeoDBTokens {
  instanceUrl: string;
  accessToken: string;
}

export interface NeoDBApp {
  clientId: string;
  clientSecret: string;
}

export function createNeoDB(
  deps: {
    fetchImpl?: (url: string | URL, init?: RequestInit) => Promise<Response>;
    openTab?: (url: string) => Promise<void>;
  } = {},
) {
  const doFetch = consentFetch('tracker', deps.fetchImpl);

  async function tokens(): Promise<NeoDBTokens | undefined> {
    return credentials.read<NeoDBTokens & Record<string, unknown>>();
  }

  return {
    id: 'neodb',
    supports: ['movie', 'show', 'anime', 'manga', 'novel'] as MediaKind[],

    async isConnected(): Promise<boolean> {
      return (await tokens()) !== undefined;
    },

    async connect(): Promise<void> {
      throw new Error('NeoDB authorization disabled pending server-side PKCE.');
    },

    async exchangeCode(instanceUrl: string, _code: string): Promise<void> {
      endpointBase(instanceUrl);
      throw new Error('NeoDB authorization disabled pending server-side PKCE.');
    },

    async disconnect(): Promise<void> {
      await credentials.clear();
    },

    async search(query: string, kind: MediaKind): Promise<ResolvedMedia[]> {
      const t = await tokens();
      if (!t) return [];

      const base = endpointBase(t.instanceUrl);
      const url = new URL(`${base}/api/catalog/search`);
      url.searchParams.set('query', query);
      const { response, body: payload } = await fetchJsonWithTimeout(doFetch, url.toString(), {
        headers: { Authorization: `Bearer ${t.accessToken}` },
      });

      if (!response.ok) return [];
      const body = payload as { data: Array<{ uuid: string; title: string }> };

      return (body.data ?? [])
        .filter((item) => /^[A-Za-z0-9]{22}$/.test(item.uuid) && item.title)
        .map((item) => ({
          kind,
          title: item.title,
          year: undefined,
          ids: { neodb: `${base}|${item.uuid}` }, // store instanceUrl with id to prevent sending to wrong instance
          confidence: 0.8,
          source: 'search' as const,
        }));
    },

    async scrobble(event: ScrobbleEvent): Promise<void> {
      return doFetch.withDelivery(async () => {
        const t = await tokens();
        if (!t) throw new HttpError(401, 'not connected');

        const combinedId = event.resolved?.ids.neodb;
        if (!combinedId) throw new HttpError(400, 'event has no NeoDB id');

        const [idInstanceUrl, itemId, extra] = String(combinedId).split('|');
        const base = endpointBase(t.instanceUrl);
        if (!idInstanceUrl || endpointBase(idInstanceUrl) !== base) {
          throw new HttpError(400, 'item id belongs to a different NeoDB instance');
        }

        if (extra !== undefined || !itemId || !/^[A-Za-z0-9]{22}$/.test(itemId))
          throw new HttpError(400, 'Invalid NeoDB item UUID');
        const endpoint = `${base}/api/me/shelf/item/${itemId}`;
        const headers = {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${t.accessToken}`,
        };
        const { response: read, body } = await doFetch.json(endpoint, { headers });
        if (read.status >= 500)
          throw new BeforeMediaMutationError(new Error('NeoDB shelf read failed'));
        if (read.status === 401) {
          await credentials.clearIfCurrent(t);
          throw new HttpError(401, 'NeoDB shelf read failed');
        }
        if (!read.ok && read.status !== 404)
          throw new HttpError(
            read.status,
            'NeoDB shelf read failed',
            parseRetryAfter(read.headers.get('Retry-After')),
          );
        const existing = body as
          | {
              shelf_type?: string;
              visibility?: number;
              rating_grade?: number;
              comment_text?: string;
              tags?: string[];
            }
          | undefined;
        if (read.ok && (!existing || ![0, 1, 2].includes(existing.visibility ?? -1)))
          throw new BeforeMediaMutationError(new Error('Invalid NeoDB shelf metadata'));
        const reading = event.state.kind === 'novel' || event.state.kind === 'manga';
        // Reader progress is chapter-local, not evidence of finishing a work.
        const complete = !reading && event.state.progress >= 0.95;
        const shelfType = complete || existing?.shelf_type === 'complete' ? 'complete' : 'progress';
        const response = await fetchWithTimeout(doFetch, endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            shelf_type: shelfType,
            visibility: existing?.visibility ?? 2,
            rating_grade: existing?.rating_grade ?? 0,
            comment_text: existing?.comment_text ?? '',
            tags: existing?.tags ?? [],
          }),
        });
        if (response.status === 401) await credentials.clearIfCurrent(t);
        if (!response.ok)
          throw new HttpError(response.status, `history add failed: ${response.status}`);
        if (event.state.kind === 'novel' || event.state.kind === 'manga') {
          const chapter = event.state.chapter;
          if (chapter !== undefined && Number.isFinite(chapter) && chapter >= 0) {
            const progress = await fetchWithTimeout(doFetch, endpoint + '/progress', {
              method: 'POST',
              headers,
              body: JSON.stringify({ type: 'chapter', value: String(chapter) }),
            });
            if (progress.status === 401) await credentials.clearIfCurrent(t);
            if (!progress.ok)
              throw new Error(`NeoDB shelf saved, progress unconfirmed: ${progress.status}`);
          }
        }
      });
    },
  };
}

export const neodb: Backend = createNeoDB();
