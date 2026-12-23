import type { Backend, MediaKind } from '../types';
import { createTrakt, trakt, TRAKT_DELIVERY_ENDPOINT } from './trakt';
import { createSimkl, simkl } from './simkl';
import { createAnilist, anilist } from './anilist';
import { createMal, mal } from './mal';
import { createKitsu, kitsu } from './kitsu';
import { createNeoDB, neodb } from './neodb';
import { createHardcover, HARDCOVER_GRAPHQL_ENDPOINT } from './hardcover';
import { createKOSync } from './kosync';
import { createWebhook } from './webhook';
import {
  createRyot,
  RYOT_USER_QUERY,
  RYOT_SEARCH_QUERY,
  RYOT_DETAILS_QUERY,
  RYOT_HISTORY_QUERY,
  RYOT_PROGRESS_MUTATION,
} from './ryot';
import { graphQLPolicy, registerDestination } from './destination-registration';
import type { CapabilityDestination, DestinationRequestPolicy } from './destination-contract';

const traktPolicy: DestinationRequestPolicy = (base, url, init) => {
  if (init.method !== 'POST') return undefined;
  if (url.origin === base.origin && url.pathname === '/sync/history') return 'mutation';
  if (url.origin === base.origin && /^\/scrobble\/(start|pause|stop)$/.test(url.pathname))
    return 'mutation';
  if (url.href === 'https://auth.trakt.tv/oauth/token') return 'auth';
  return undefined;
};

const simklPolicy: DestinationRequestPolicy = (base, url, init) => {
  if (url.origin !== base.origin || init.method !== 'POST') return undefined;
  if (url.pathname === '/sync/history') return 'mutation';
  if (/^\/scrobble\/(start|pause|stop)$/.test(url.pathname)) return 'mutation';
  if (url.pathname === '/oauth2/token') return 'auth';
  return undefined;
};

const malPolicy: DestinationRequestPolicy = (base, url, init) => {
  if (url.href === 'https://myanimelist.net/v1/oauth2/token' && init.method === 'POST')
    return 'auth';
  if (url.origin !== base.origin) return undefined;
  if (/^\/v2\/(anime|manga)\/\d+$/.test(url.pathname) && (init.method ?? 'GET') === 'GET')
    return 'read';
  if (/^\/v2\/(anime|manga)\/\d+\/my_list_status$/.test(url.pathname) && init.method === 'PATCH')
    return 'mutation';
  return undefined;
};

function relativePath(base: URL, url: URL): string | undefined {
  if (url.origin !== base.origin || url.search || url.hash) return undefined;
  const prefix = base.pathname.replace(/\/+$/, '');
  return url.pathname.startsWith(prefix + '/') ? url.pathname.slice(prefix.length) : undefined;
}

const neodbPolicy: DestinationRequestPolicy = (base, url, init) => {
  const path = relativePath(base, url);
  if (!path) return undefined;
  if (/^\/api\/me\/shelf\/item\/[A-Za-z0-9]{22}$/.test(path))
    return (init.method ?? 'GET') === 'GET'
      ? 'read'
      : init.method === 'POST'
        ? 'mutation'
        : undefined;
  if (/^\/api\/me\/shelf\/item\/[A-Za-z0-9]{22}\/progress$/.test(path) && init.method === 'POST')
    return 'mutation';
  return undefined;
};

const kosyncPolicy: DestinationRequestPolicy = (base, url, init) => {
  const path = relativePath(base, url);
  if (!path) return undefined;
  if (/^\/syncs\/progress\/[a-f0-9]{32}$/i.test(path) && (init.method ?? 'GET') === 'GET')
    return 'read';
  if (path === '/syncs/progress' && init.method === 'PUT') return 'mutation';
  return undefined;
};

export const registry: readonly CapabilityDestination[] = [
  registerDestination(
    trakt,
    (fetchImpl) => createTrakt({ fetchImpl }),
    {
      authMode: 'oauth-device',
      uiAuthKind: 'device-code',
      endpointKind: 'fixed',
      supportsNowPlaying: true,
    },
    traktPolicy,
    TRAKT_DELIVERY_ENDPOINT,
  ),
  registerDestination(
    simkl,
    (fetchImpl) => createSimkl({ fetchImpl }),
    {
      authMode: 'oauth-redirect',
      uiAuthKind: 'oauth-redirect',
      endpointKind: 'fixed',
      supportsNowPlaying: true,
    },
    simklPolicy,
    'https://api.simkl.com/',
  ),
  registerDestination(
    anilist,
    (fetchImpl) => createAnilist({ fetchImpl }),
    {
      authMode: 'oauth-redirect',
      uiAuthKind: 'oauth-redirect',
      endpointKind: 'fixed',
      supportsHighWater: true,
    },
    graphQLPolicy(
      ['query ($id: Int) { Media(id: $id) { mediaListEntry { progress status } } }'],
      [
        'mutation ($mediaId: Int, $progress: Int) { SaveMediaListEntry(mediaId: $mediaId, progress: $progress) { id mediaId progress } }',
      ],
    ),
    'https://graphql.anilist.co/',
  ),
  registerDestination(
    mal,
    (fetchImpl) => createMal({ fetchImpl }),
    {
      authMode: 'oauth-redirect',
      uiAuthKind: 'oauth-redirect',
      endpointKind: 'fixed',
      supportsHighWater: true,
    },
    malPolicy,
    'https://api.myanimelist.net/v2',
  ),
  registerDestination(
    kitsu,
    (fetchImpl) => createKitsu({ fetchImpl }),
    {
      authMode: 'none',
      uiAuthKind: 'disabled',
      endpointKind: 'fixed',
      availability: 'disabled',
      connectionAvailability: 'disabled',
    },
    () => undefined,
    'https://kitsu.io/api',
  ),
  registerDestination(
    neodb,
    (fetchImpl) => createNeoDB({ fetchImpl }),
    {
      authMode: 'oauth-redirect',
      uiAuthKind: 'instance-oauth',
      endpointKind: 'configured',
      connectionAvailability: 'disabled',
      supportsHighWater: true,
    },
    neodbPolicy,
  ),
  registerDestination(
    createHardcover(),
    (fetchImpl) => createHardcover({ fetchImpl }),
    {
      authMode: 'api-token',
      uiAuthKind: 'personal-access-token',
      endpointKind: 'fixed',
      supportsHighWater: true,
    },
    graphQLPolicy(
      [
        'query Me { me { id } }',
        'query Library($userId: Int!, $bookId: Int!) { user_books(where: { user_id: { _eq: $userId }, book_id: { _eq: $bookId } }, limit: 1) { id status_id } }',
      ],
      [
        'mutation Update($id: Int!, $object: UserBookUpdateInput!) { update_user_book(id: $id, object: $object) { id error } }',
        'mutation Insert($object: UserBookCreateInput!) { insert_user_book(object: $object) { id error } }',
      ],
    ),
    HARDCOVER_GRAPHQL_ENDPOINT,
  ),
  registerDestination(
    createKOSync(),
    (fetchImpl) => createKOSync({ fetchImpl }),
    {
      authMode: 'userkey-digest',
      uiAuthKind: 'kosync-userkey',
      endpointKind: 'configured',
      supportsHighWater: true,
    },
    kosyncPolicy,
  ),
  registerDestination(
    createWebhook(),
    (fetchImpl) => createWebhook({ fetchImpl }),
    {
      authMode: 'custom-headers',
      uiAuthKind: 'webhook-config',
      endpointKind: 'configured',
      consentFeature: 'webhook',
    },
    (base, url, init) =>
      base.href === url.href && init.method === 'POST' ? 'mutation' : undefined,
  ),
  registerDestination(
    createRyot(),
    (fetchImpl) => createRyot({ fetchImpl }),
    {
      authMode: 'api-token',
      uiAuthKind: 'instance-api-token',
      endpointKind: 'configured',
      selfHosted: true,
    },
    graphQLPolicy(
      [RYOT_USER_QUERY, RYOT_SEARCH_QUERY, RYOT_DETAILS_QUERY, RYOT_HISTORY_QUERY],
      [RYOT_PROGRESS_MUTATION],
    ),
  ),
];

/** Backends that can take this kind, in search-priority order. */
export function backendsFor(kind: MediaKind): readonly Backend[] {
  return registry.filter((backend) => backend.supports.includes(kind));
}

/**
 * Backends currently connected, in registry order. An adapter whose connection probe throws
 * (a stub or a genuinely broken one) counts as not connected rather than failing the scan.
 * The list parameter exists for tests; callers use the default registry.
 */
export async function connectedBackends(
  candidates: readonly Backend[] = registry,
): Promise<Backend[]> {
  const connected: Backend[] = [];
  for (const backend of candidates) {
    try {
      if (await backend.isConnected()) connected.push(backend);
    } catch {
      // Stubs throw by design; a broken adapter is simply not connected.
    }
  }
  return connected;
}
