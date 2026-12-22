import { browser } from 'wxt/browser';
import { consentFetch } from '../core/data-consent';
import { endpointBase } from '../core/net';
import { HttpError } from '../core/queue';
import { credentialLifecycle } from './token-lifecycle';
import type { Backend, MediaKind, ResolvedMedia, ScrobbleEvent } from '../types';

export const RYOT_CONFIG_KEY = 'backends:ryot';
const credentials = credentialLifecycle(RYOT_CONFIG_KEY);
export const RYOT_USER_QUERY = 'query { userDetails { ... on UserDetails { id } } }';
export const RYOT_SEARCH_QUERY =
  'query Search($input: MetadataSearchInput!) { metadataSearch(input: $input) { response { items } } }';
export const RYOT_DETAILS_QUERY =
  'query Details($id: String!) { metadataDetails(metadataId: $id) { response { id title lot source identifier publishYear showSpecifics { seasons { seasonNumber episodes { episodeNumber } } } } } }';
export const RYOT_HISTORY_QUERY =
  'query History($id: String!) { userMetadataDetails(metadataId: $id) { response { history { id userId metadataId progress finishedOn showExtraInformation { season episode } } } } }';
export const RYOT_PROGRESS_MUTATION =
  'mutation Progress($input: [MetadataProgressUpdateInput!]!) { deployBulkMetadataProgressUpdate(input: $input) }';

type Transport = (url: string | URL, init?: RequestInit) => Promise<Response>;
export interface RyotConfig {
  url: string;
  token: string;
  accountId: string;
  approvedEndpointFingerprint: string;
  userId: string;
  allowLocalNetwork?: boolean;
}

interface RyotMetadata {
  id: string;
  title: string;
  lot: string;
  source: string;
  identifier: string;
  publishYear?: number;
  showSpecifics?: {
    seasons: Array<{ seasonNumber: number; episodes: Array<{ episodeNumber: number }> }>;
  };
}

interface RyotSeen {
  id: string;
  userId: string;
  metadataId: string;
  progress: string | number;
  finishedOn?: string;
  showExtraInformation?: { season: number; episode: number } | null;
}

function graphqlEndpoint(url: string, allowLocalNetwork = false): string {
  return endpointBase(url, { allowLocalNetwork }) + '/backend/graphql';
}

export function ryotOrigin(url: string, allowLocalNetwork = false): string {
  const endpoint = new URL(graphqlEndpoint(url, allowLocalNetwork));
  return endpoint.protocol + '//' + endpoint.hostname + '/*';
}

async function configuration(): Promise<RyotConfig | undefined> {
  const config = await credentials.read<RyotConfig & Record<string, unknown>>();
  return config?.url && config.token && config.accountId && config.userId ? config : undefined;
}

async function call<T>(
  transport: ReturnType<typeof consentFetch>,
  config: Pick<RyotConfig, 'url' | 'token'>,
  query: string,
  variables: Record<string, unknown> = {},
  mutation = false,
): Promise<T> {
  const { response, body } = await transport.json(
    config.url,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables }),
    },
    !mutation,
  );
  if (!response.ok) {
    if (mutation) throw new Error('Ryot progress outcome unconfirmed');
    throw new HttpError(response.status, 'Ryot request failed');
  }
  const envelope = body as { data?: T; errors?: unknown[] } | undefined;
  if (!envelope?.data || envelope.errors?.length) throw new Error('Ryot response unconfirmed');
  return envelope.data;
}

async function verifyUser(
  transport: ReturnType<typeof consentFetch>,
  config: Pick<RyotConfig, 'url' | 'token'>,
): Promise<string> {
  const result = await call<{ userDetails?: { id?: string } }>(transport, config, RYOT_USER_QUERY);
  const id = result.userDetails?.id;
  if (typeof id !== 'string' || !id) throw new Error('Ryot account not authenticated');
  return id;
}

/** Called only by the explicit account form after data and host permissions are granted. */
export async function saveRyotConfig(
  base: string,
  token: string,
  allowLocalNetwork = false,
): Promise<void> {
  const url = graphqlEndpoint(base, allowLocalNetwork);
  if (!token.trim()) throw new Error('Enter a Ryot user authentication token');
  const origin = ryotOrigin(base, allowLocalNetwork);
  if (!(await browser.permissions.contains({ origins: [origin] })))
    throw new Error('Allow access to this Ryot instance first');
  const config = { url, token: token.trim() };
  const attempt = await credentials.beginConnection();
  try {
    const userId = await verifyUser(consentFetch('tracker'), config);
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url));
    const approvedEndpointFingerprint = Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
    await credentials.completeConnection(
      { ...config, userId, approvedEndpointFingerprint, allowLocalNetwork },
      attempt,
    );
  } catch (error) {
    await credentials.abandonConnection(attempt);
    throw error;
  }
}

export function createRyot(
  deps: { fetchImpl?: Transport; sleep?: (ms: number) => Promise<void> } = {},
): Backend {
  const transport = consentFetch('tracker', deps.fetchImpl);
  const sleep = deps.sleep ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  async function metadata(
    config: RyotConfig,
    query: string,
    kind: MediaKind,
  ): Promise<RyotMetadata[]> {
    if (kind !== 'movie' && kind !== 'show') return [];
    const lot = kind === 'movie' ? 'MOVIE' : 'SHOW';
    const result = await call<{ metadataSearch?: { response?: { items?: unknown[] } } }>(
      transport,
      config,
      RYOT_SEARCH_QUERY,
      { input: { lot, source: 'TMDB', search: { query, page: 1, take: 20 } } },
    );
    const items = result.metadataSearch?.response?.items;
    if (!Array.isArray(items)) throw new Error('Ryot search response missing');
    const rows: RyotMetadata[] = [];
    for (const id of items.slice(0, 20)) {
      if (typeof id !== 'string' || !id) continue;
      const detail = await call<{ metadataDetails?: { response?: RyotMetadata } }>(
        transport,
        config,
        RYOT_DETAILS_QUERY,
        { id },
      );
      const row = detail.metadataDetails?.response;
      if (
        row?.id === id &&
        row.lot === lot &&
        row.source === 'TMDB' &&
        typeof row.title === 'string' &&
        /^\d+$/.test(row.identifier)
      )
        rows.push(row);
    }
    return rows;
  }

  async function history(config: RyotConfig, id: string): Promise<RyotSeen[]> {
    const result = await call<{ userMetadataDetails?: { response?: { history?: RyotSeen[] } } }>(
      transport,
      config,
      RYOT_HISTORY_QUERY,
      { id },
    );
    const rows = result.userMetadataDetails?.response?.history;
    if (!Array.isArray(rows)) throw new Error('Ryot history response missing');
    if (rows.some((row) => !row?.id || row.userId !== config.userId || row.metadataId !== id))
      throw new Error('Ryot history identity mismatch');
    return rows;
  }

  async function deliverScrobble(event: ScrobbleEvent, config: RyotConfig): Promise<void> {
    const { kind, season, episode } = event.state;
    const tmdb = event.resolved?.ids.tmdb;
    const title = event.resolved?.title;
    if (
      (kind !== 'movie' && kind !== 'show') ||
      !title ||
      !/^\d+$/.test(String(tmdb)) ||
      !Number.isSafeInteger(Number(tmdb)) ||
      Number(tmdb) <= 0
    )
      throw new HttpError(400, 'Ryot requires a resolved TMDb movie or show');
    if (
      kind === 'show' &&
      (!Number.isInteger(season) ||
        (season ?? -1) < 0 ||
        !Number.isInteger(episode) ||
        (episode ?? 0) < 1)
    )
      throw new HttpError(400, 'Ryot requires a season and episode');
    if ((await verifyUser(transport, config)) !== config.userId)
      throw new HttpError(401, 'Ryot account changed');
    const matches = (await metadata(config, title, kind)).filter(
      (row) => Number(row.identifier) === Number(tmdb),
    );
    const match = matches[0];
    if (matches.length !== 1 || !match)
      throw new HttpError(400, 'Ryot TMDb identity not uniquely resolved');
    if (
      kind === 'show' &&
      !match.showSpecifics?.seasons.some(
        (item) =>
          item.seasonNumber === season &&
          item.episodes.some((entry) => entry.episodeNumber === episode),
      )
    )
      throw new HttpError(400, 'Ryot episode not found in resolved show');

    const finishedOn = new Date(event.createdAt).toISOString();
    const matchesOccurrence = (row: RyotSeen) =>
      Number(row.progress) === 100 &&
      Date.parse(row.finishedOn ?? '') === Date.parse(finishedOn) &&
      (kind === 'movie'
        ? !row.showExtraInformation
        : row.showExtraInformation?.season === season &&
          row.showExtraInformation?.episode === episode);
    const before = await history(config, match.id);
    if (before.some(matchesOccurrence)) return;
    const oldIds = new Set(before.map((row) => row.id));
    const completed = {
      timestamp: finishedOn,
      ...(kind === 'show' ? { showSeasonNumber: season, showEpisodeNumber: episode } : {}),
    };
    const accepted = await call<{ deployBulkMetadataProgressUpdate?: boolean }>(
      transport,
      config,
      RYOT_PROGRESS_MUTATION,
      {
        input: [
          {
            metadataId: match.id,
            change: { createNewCompleted: { finishedOnDate: completed } },
          },
        ],
      },
      true,
    );
    if (accepted.deployBulkMetadataProgressUpdate !== true)
      throw new Error('Ryot progress acceptance unconfirmed');
    // The native mutation queues a job; a true result is not a committed receipt.
    for (let attempt = 0; attempt < 5; attempt++) {
      const rows = await history(config, match.id);
      const fresh = rows.filter((row) => !oldIds.has(row.id) && matchesOccurrence(row));
      if (fresh.length === 1) return;
      if (fresh.length > 1) break;
      if (attempt < 4) await sleep(500);
    }
    throw new Error('Ryot queued progress but no unique committed history receipt was observed');
  }

  return {
    id: 'ryot',
    supports: ['movie', 'show'],
    async isConnected() {
      const config = await configuration();
      if (!config) return false;
      const url = new URL(config.url);
      return browser.permissions.contains({ origins: [url.protocol + '//' + url.hostname + '/*'] });
    },
    async connect() {
      throw new Error('Use the Ryot instance and token form');
    },
    async disconnect() {
      await credentials.clear();
    },
    async search(query, kind): Promise<ResolvedMedia[]> {
      const config = await configuration();
      if (!config || !(await this.isConnected())) return [];
      return (await metadata(config, query, kind)).map((row) => ({
        kind,
        title: row.title,
        year: row.publishYear ?? undefined,
        ids: { tmdb: Number(row.identifier) },
        confidence: 0,
        source: 'search',
      }));
    },
    async scrobble(event: ScrobbleEvent) {
      return transport.withDelivery(async () => {
        const config = await configuration();
        if (!config) throw new HttpError(401, 'Ryot not connected');
        try {
          return await deliverScrobble(event, config);
        } catch (error) {
          if (error instanceof HttpError && error.status === 401)
            await credentials.clearIfCurrent(config);
          throw error;
        }
      });
    },
  };
}
