import { BeforeMediaMutationError, consentFetch, requireDataConsent } from '../core/data-consent';
import { HttpError, parseRetryAfter } from '../core/queue';
import { credentialLifecycle } from './token-lifecycle';
import type { Backend, MediaKind, ResolvedMedia, ScrobbleEvent } from '../types';

export const HARDCOVER_TOKEN_KEY = 'backends:hardcover';
const credentials = credentialLifecycle(HARDCOVER_TOKEN_KEY);
export const HARDCOVER_GRAPHQL_ENDPOINT = 'https://api.hardcover.app/v1/graphql';

export interface HardcoverTokens {
  token: string;
}

export function createHardcover(
  deps: {
    fetchImpl?: (url: string | URL, init?: RequestInit) => Promise<Response>;
  } = {},
): Backend {
  const doFetch = consentFetch('tracker', deps.fetchImpl);

  async function getTokens(): Promise<HardcoverTokens | undefined> {
    return credentials.read<HardcoverTokens & Record<string, unknown>>();
  }

  async function clearIfCurrent(rejected: HardcoverTokens | undefined): Promise<void> {
    await credentials.clearIfCurrent(rejected);
  }

  async function executeGraphQL<T>(
    query: string,
    variables: Record<string, unknown>,
    snapshot: HardcoverTokens,
    preflight = true,
  ): Promise<T> {
    const init = {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        authorization: `Bearer ${snapshot.token}`,
      },
      body: JSON.stringify({ query, variables }),
    };
    const { response, body } = await doFetch.json(
      HARDCOVER_GRAPHQL_ENDPOINT,
      init,
      preflight,
      [403],
    );
    if (response.status === 401) {
      await clearIfCurrent(snapshot);
      throw new HttpError(401, 'hardcover error: 401');
    }
    if (response.status === 429)
      throw new HttpError(
        429,
        'hardcover rate limited',
        parseRetryAfter(response.headers.get('Retry-After')),
      );
    if (preflight && response.status >= 500)
      throw new BeforeMediaMutationError(
        new HttpError(response.status, 'Hardcover preflight failed'),
      );
    if (response.status === 403) {
      if (JSON.stringify(body)?.includes('request_exceeds_capacity'))
        throw new HttpError(403, 'Hardcover request exceeds capacity', undefined, {
          retryable: false,
        });
    }
    if (!response.ok) throw new HttpError(response.status, `hardcover error: ${response.status}`);
    const payload = body as { data?: T; errors?: unknown[] } | null;
    if (!payload || typeof payload !== 'object') {
      if (preflight) throw new BeforeMediaMutationError(new Error('Invalid Hardcover response'));
      throw new Error('Invalid Hardcover action receipt');
    }
    if (payload.errors?.length) {
      if (JSON.stringify(payload.errors).includes('request_exceeds_capacity'))
        throw new HttpError(403, 'Hardcover request exceeds capacity', undefined, {
          retryable: false,
        });
      throw new HttpError(400, 'Hardcover GraphQL error');
    }
    if (!payload.data) {
      if (preflight) throw new BeforeMediaMutationError(new Error('Missing Hardcover data'));
      throw new Error('Missing Hardcover action receipt');
    }
    return payload.data;
  }

  return {
    id: 'hardcover',
    supports: ['novel'] as MediaKind[],

    async isConnected(): Promise<boolean> {
      const tokens = await getTokens();
      return !!tokens?.token;
    },

    async connect(): Promise<void> {
      throw new Error('Hardcover uses API token from options page, not connect()');
    },

    async disconnect(): Promise<void> {
      await credentials.clear();
    },

    async search(query: string, kind: MediaKind): Promise<ResolvedMedia[]> {
      if (kind !== 'novel') return [];
      const tokens = await getTokens();
      if (!tokens?.token) return [];

      const data = await executeGraphQL<{
        search?: {
          error?: string;
          results?: {
            hits?: Array<{ document?: { id: string; title: string; release_year?: number } }>;
          };
        };
      }>(
        'query Search($query: String!) { search(query: $query, query_type: "book", page: 1, per_page: 5) { results error } }',
        { query },
        tokens,
      );
      if (data.search?.error) throw new HttpError(400, 'Hardcover search error');
      return (data.search?.results?.hits ?? []).flatMap(({ document: book }) =>
        book && Number.isSafeInteger(Number(book.id)) && Number(book.id) > 0 && book.title
          ? [
              {
                kind: 'novel' as const,
                title: book.title,
                year: book.release_year,
                ids: { hardcover: Number(book.id) },
                confidence: 1,
                source: 'search' as const,
              },
            ]
          : [],
      );
    },

    async scrobble(event: ScrobbleEvent): Promise<void> {
      return doFetch.withDelivery(async () => {
        const tokens = await getTokens();
        if (!tokens?.token) {
          throw new HttpError(401, 'hardcover error: 401 unauthenticated');
        }

        const bookId = event.resolved?.ids.hardcover;
        if (!bookId) {
          throw new HttpError(400, 'hardcover scrobble requires resolved hardcover book id');
        }

        const me = await executeGraphQL<{ me: Array<{ id: number }> | null }>(
          'query Me { me { id } }',
          {},
          tokens,
        );
        const userId = me.me?.[0]?.id;
        if (!Number.isSafeInteger(userId)) {
          await clearIfCurrent(tokens);
          throw new HttpError(401, 'Hardcover account unavailable');
        }
        const library = await executeGraphQL<{
          user_books: Array<{ id: number; status_id: number }>;
        }>(
          'query Library($userId: Int!, $bookId: Int!) { user_books(where: { user_id: { _eq: $userId }, book_id: { _eq: $bookId } }, limit: 1) { id status_id } }',
          { userId, bookId: Number(bookId) },
          tokens,
        );
        if (!Array.isArray(library.user_books))
          throw new BeforeMediaMutationError(new Error('Missing Hardcover library'));
        const existing = library.user_books[0];
        // No current reader adapter establishes whole-book completion. A chapter at 100%
        // is not a finished book; preserve an existing Read status but never infer one.
        const statusId = 2;
        if (existing && (existing.status_id === 3 || existing.status_id === statusId)) return;
        const action = existing ? 'update_user_book' : 'insert_user_book';
        const mutation = existing
          ? 'mutation Update($id: Int!, $object: UserBookUpdateInput!) { update_user_book(id: $id, object: $object) { id error } }'
          : 'mutation Insert($object: UserBookCreateInput!) { insert_user_book(object: $object) { id error } }';
        const data = await executeGraphQL<
          Record<string, { id: number | null; error: string | null }>
        >(
          mutation,
          existing
            ? { id: existing.id, object: { status_id: statusId } }
            : { object: { book_id: Number(bookId), status_id: statusId } },
          tokens,
          false,
        );
        const receipt = data[action];
        if (receipt?.error) throw new HttpError(400, 'Hardcover action rejected');
        if (!receipt?.id) throw new Error('Hardcover action receipt missing');
      });
    },
  };
}

export async function saveHardcoverToken(token: string): Promise<void> {
  const trimmed = token.trim();
  if (!trimmed) throw new Error('Enter a Hardcover API token.');
  await credentials.save({ token: trimmed });
}

/** Verify one token attempt against Hardcover before saving a connection generation. */
export async function connectHardcover(
  token: string,
  deps: { fetchImpl?: (url: string | URL, init?: RequestInit) => Promise<Response> } = {},
): Promise<void> {
  const trimmed = token.trim();
  if (!trimmed) throw new Error('Enter a Hardcover API token.');
  await requireDataConsent('tracker');
  const attempt = await credentials.beginConnection();
  try {
    const send = consentFetch('tracker', deps.fetchImpl);
    const { response, body } = await send.json(
      HARDCOVER_GRAPHQL_ENDPOINT,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          authorization: `Bearer ${trimmed}`,
        },
        body: JSON.stringify({ query: 'query Me { me { id username } }' }),
      },
      true,
    );
    if (!response.ok) throw new Error(`Hardcover error: ${response.status}`);
    const payload = body as {
      data?: { me?: Array<{ id?: number }> };
      errors?: Array<{ message?: string }>;
    } | null;
    if (payload?.errors?.length) {
      throw new Error(payload.errors[0]?.message ?? 'Hardcover error');
    }
    if (!Array.isArray(payload?.data?.me) || !Number.isSafeInteger(payload.data.me[0]?.id))
      throw new Error('Hardcover account could not be verified.');
    await credentials.completeConnection({ token: trimmed }, attempt);
  } catch (error) {
    await credentials.abandonConnection(attempt);
    throw error;
  }
}
