import { consentFetch } from './data-consent';
import { browser } from 'wxt/browser';

export interface AiringEpisode {
  episode: number;
  airingAt: number;
}

export function readAiringEpisode(body: unknown, expectedId: number): AiringEpisode | null {
  const payload = body as {
    errors?: unknown[];
    data?: { Media?: { id?: number; type?: string; nextAiringEpisode?: AiringEpisode | null } };
  } | null;
  const media = payload?.data?.Media;
  if (payload?.errors?.length || media?.id !== expectedId || media.type !== 'ANIME') {
    throw new Error('Unable to verify schedule identity.');
  }
  if (media.nextAiringEpisode === null) return null;
  const next = media.nextAiringEpisode;
  if (
    !next ||
    !Number.isSafeInteger(next.episode) ||
    next.episode < 1 ||
    !Number.isSafeInteger(next.airingAt) ||
    next.airingAt < 1 ||
    next.airingAt > 8_640_000_000_000
  ) {
    throw new Error('Invalid schedule response.');
  }
  return { episode: next.episode, airingAt: next.airingAt };
}

export class AiringRateLimit extends Error {
  constructor(public readonly retryAt: number) {
    super('AniList schedule rate limited.');
  }
}
export function airingRetryAt(headers: Headers, now: number): number {
  const raw = headers.get('Retry-After');
  const delta = raw && /^\d+$/.test(raw) ? now + Number(raw) * 1000 : raw ? Date.parse(raw) : 0;
  const reset = Number(headers.get('X-RateLimit-Reset')) * 1000;
  return Math.max(
    now + 900000,
    Number.isFinite(delta) ? delta : 0,
    Number.isFinite(reset) ? reset : 0,
  );
}

/** Explicit lookup or user-enabled watch; no credentials, titles, URLs or local history transmitted. */
export async function nextAiringEpisode(
  id: number,
  transport: typeof fetch = fetch,
): Promise<AiringEpisode | null> {
  if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647)
    throw new Error('Invalid AniList ID.');
  if (!(await browser.permissions.contains({ origins: ['https://graphql.anilist.co/*'] }))) {
    throw new Error('Allow AniList access in Accounts first.');
  }
  const request = consentFetch('tracker', transport);
  const { response, body } = await request.json(
    'https://graphql.anilist.co',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query:
          'query ($id: Int!) { Media(id: $id, type: ANIME) { id type nextAiringEpisode { episode airingAt } } }',
        variables: { id },
      }),
      credentials: 'omit',
      redirect: 'error',
    },
    true,
  );
  if (response.status === 429)
    throw new AiringRateLimit(airingRetryAt(response.headers, Date.now()));
  if (!response.ok) throw new Error('AniList schedule request failed. Try again later.');
  return readAiringEpisode(body, id);
}
