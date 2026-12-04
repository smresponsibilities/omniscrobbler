import { consentFetch } from '../core/data-consent';
import { browser } from 'wxt/browser';
import { get, set } from '../core/storage';
import { HttpError } from '../core/queue';
import type { Backend, MediaKind, ResolvedMedia, ScrobbleEvent } from '../types';

export const HARDCOVER_TOKEN_KEY = 'backends:hardcover';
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
    return (await get(HARDCOVER_TOKEN_KEY)) as HardcoverTokens | undefined;
  }

  async function executeGraphQL<T>(
    query: string,
    variables: Record<string, unknown>,
    token: string,
  ): Promise<T> {
    const response = await doFetch(HARDCOVER_GRAPHQL_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ query, variables }),
    });

    if (!response.ok) {
      throw new HttpError(response.status, `hardcover error: ${response.status}`);
    }

    const payload = (await response.json()) as { data?: T; errors?: Array<{ message: string }> };
    const firstError = payload.errors?.[0];
    if (firstError) {
      throw new HttpError(400, `hardcover error: ${firstError.message}`);
    }

    return payload.data as T;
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
      await browser.storage.local.remove(HARDCOVER_TOKEN_KEY);
    },

    async search(query: string, kind: MediaKind): Promise<ResolvedMedia[]> {
      if (kind !== 'novel') return [];
      const tokens = await getTokens();
      if (!tokens?.token) return [];

      const queryString = `
        query SearchBooks($query: String!) {
          books(where: { title: { _ilike: $query } }, limit: 5) {
            id
            title
            release_year
            slug
          }
        }
      `;

      interface SearchData {
        books: Array<{
          id: number;
          title: string;
          release_year?: number;
          slug?: string;
        }>;
      }

      const data = await executeGraphQL<SearchData>(
        queryString,
        { query: `%${query}%` },
        tokens.token,
      );
      return (data.books ?? []).map((book) => ({
        kind: 'novel',
        title: book.title,
        year: book.release_year,
        ids: { hardcover: book.id },
        confidence: 1,
        source: 'search',
      }));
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

        // Hardcover status: 2 = Currently Reading, 3 = Read
        const isCompleted = (event.state.progress ?? 0) >= 0.95;
        const statusId = isCompleted ? 3 : 2;

        const mutationString = `
        mutation UpdateUserBook($bookId: Int!, $statusId: Int!) {
          insert_user_book(
            objects: { book_id: $bookId, status_id: $statusId }
            on_conflict: { constraint: user_books_user_id_book_id_key, update_columns: [status_id] }
          ) {
            affected_rows
          }
        }
      `;

        await executeGraphQL(mutationString, { bookId: Number(bookId), statusId }, tokens.token);
      });
    },
  };
}

export async function saveHardcoverToken(token: string): Promise<void> {
  await set(HARDCOVER_TOKEN_KEY, { token: token.trim() });
}
