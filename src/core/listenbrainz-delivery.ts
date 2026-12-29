import { browser } from 'wxt/browser';
import { consentFetch, hasDataConsent } from './data-consent';
import { get, set, update, withStorageLock } from './storage';
import { currentMusic, listObservedListens, requireObservedListen } from './music-capture';
import type { MusicSample } from './music-observation';
import type { ObservedListen } from './music-observation';

export const LISTENBRAINZ_ORIGIN = 'https://api.listenbrainz.org/*';
export const MUSIC_RECEIPTS_KEY = 'music-receipts:listenbrainz:v1';
const ROOT = 'https://api.listenbrainz.org/1/';
const RATE_LIMIT_KEY = 'listenbrainz-rate-limit:v1';
export class ListenBrainzRateLimitError extends Error {
  constructor() {
    super('ListenBrainz is rate-limiting requests. Wait before trying again.');
    this.name = 'ListenBrainzRateLimitError';
  }
}

/** ListenBrainz reports a relative reset in seconds. Do not use the server's wall clock. */
export function rateLimitDelay(response: Pick<Response, 'status' | 'headers'>): number | undefined {
  if (response.status !== 429 && response.headers.get('X-RateLimit-Remaining') !== '0')
    return undefined;
  const seconds = ['X-RateLimit-Reset-In', 'Retry-After']
    .map((field) => response.headers.get(field)?.trim())
    .filter((raw): raw is string => raw !== undefined && /^\d{1,9}$/.test(raw))
    .map(Number);
  // A missing/malformed budget is not permission to immediately attempt another request.
  return 1000 * (seconds.length ? Math.min(86400, Math.max(1, ...seconds)) : 60);
}

async function listenBrainzRequest<T>(work: () => Promise<T>): Promise<T> {
  if (typeof navigator === 'undefined' || typeof navigator.locks?.request !== 'function')
    throw new Error('Cross-context submission lock unavailable.');
  return withStorageLock(RATE_LIMIT_KEY, async () => {
    const until = await get(RATE_LIMIT_KEY);
    if (
      until !== undefined &&
      (typeof until !== 'number' || !Number.isSafeInteger(until) || until < 0)
    )
      throw new Error('ListenBrainz rate-limit state is unavailable.');
    if (typeof until === 'number' && Date.now() < until) throw new ListenBrainzRateLimitError();
    return work();
  });
}

async function recordRateLimit(response: Pick<Response, 'status' | 'headers'>): Promise<void> {
  const delay = rateLimitDelay(response);
  if (delay !== undefined) await set(RATE_LIMIT_KEY, Date.now() + delay);
}
export interface ListenReceipt {
  id: string;
  account: string;
  outcome: 'uncertain' | 'accepted' | 'rejected';
  at: number;
}

export function listenPayload(row: ObservedListen, now = Date.now()) {
  if (
    !row ||
    typeof row.id !== 'string' ||
    !row.id ||
    row.id.length > 128 ||
    typeof row.artist !== 'string' ||
    !row.artist.trim() ||
    row.artist.length > 500 ||
    typeof row.title !== 'string' ||
    !row.title.trim() ||
    row.title.length > 500 ||
    !Number.isSafeInteger(row.listenedAt) ||
    row.listenedAt <= 0 ||
    row.listenedAt > now ||
    !Number.isFinite(row.duration) ||
    row.duration <= 30 ||
    row.duration > 86400 ||
    !Number.isFinite(row.observedSeconds) ||
    row.observedSeconds < Math.min(row.duration / 2, 240) ||
    row.observedSeconds > row.duration
  )
    throw new Error('Listen is not eligible for submission.');
  return {
    listen_type: 'single',
    payload: [
      {
        listened_at: Math.floor(row.listenedAt / 1000),
        track_metadata: { artist_name: row.artist, track_name: row.title },
      },
    ],
  };
}
export function tokenAccount(body: unknown): string {
  const value = body as { valid?: unknown; user_name?: unknown } | null;
  if (
    value?.valid !== true ||
    typeof value.user_name !== 'string' ||
    !value.user_name.trim() ||
    value.user_name.length > 200
  )
    throw new Error('ListenBrainz token could not be validated.');
  return value.user_name;
}
export function submitOutcome(status: number, body: unknown): ListenReceipt['outcome'] {
  if (status === 200 && (body as { status?: unknown } | null)?.status === 'ok') return 'accepted';
  if ([400, 401, 403, 429].includes(status)) return 'rejected';
  return 'uncertain';
}
function receiptRows(raw: unknown): ListenReceipt[] {
  if (raw === undefined || raw === null) return [];
  if (
    !Array.isArray(raw) ||
    raw.length > 5000 ||
    raw.some(
      (row) =>
        !row ||
        typeof row.id !== 'string' ||
        typeof row.account !== 'string' ||
        !['uncertain', 'accepted', 'rejected'].includes(row.outcome) ||
        !Number.isSafeInteger(row.at),
    )
  )
    throw new Error('Invalid music delivery receipts.');
  return raw as ListenReceipt[];
}
export async function listMusicReceipts(): Promise<ListenReceipt[]> {
  return receiptRows(await get(MUSIC_RECEIPTS_KEY));
}
async function access(): Promise<void> {
  if (
    !(await browser.permissions.contains({ origins: [LISTENBRAINZ_ORIGIN] })) ||
    !(await hasDataConsent('tracker'))
  )
    throw new Error('Allow ListenBrainz host and tracker data permissions first.');
}
function headers(token: string): Headers {
  if (!/^[A-Za-z0-9_-]{16,256}$/.test(token)) throw new Error('Invalid token format.');
  return new Headers({ Authorization: 'Token ' + token, 'Content-Type': 'application/json' });
}
async function validateForRequest(
  token: string,
  guard?: () => Promise<unknown>,
  signal?: AbortSignal,
): Promise<string> {
  return listenBrainzRequest(async () => {
    await access();
    await guard?.();
    const result = await consentFetch('tracker', (url, init) => {
      signal?.throwIfAborted();
      return fetch(url, init);
    }).json(
      ROOT + 'validate-token',
      { headers: headers(token), credentials: 'omit', redirect: 'error', signal },
      true,
    );
    await recordRateLimit(result.response);
    if (result.response.status === 429) throw new ListenBrainzRateLimitError();
    if (!result.response.ok) throw new Error('Token validation failed.');
    return tokenAccount(result.body);
  });
}
export function validateListenBrainz(token: string): Promise<string> {
  return validateForRequest(token);
}
function unclaimedReceipts(id: string, raw: unknown) {
  const receipts = receiptRows(raw);
  if (receipts.some((item) => item.id === id))
    throw new Error(
      'This listen already has a delivery attempt. No automatic or repeated submission.',
    );
  if (receipts.length >= 5000) throw new Error('Music receipt limit reached.');
  return receipts;
}

/** Authorized caller only. Claim before dispatch; never resend a previously attempted occurrence. */
export async function submitObservedListen(
  id: string,
  expectedAccount: string,
  token: string,
  signal?: AbortSignal,
  beforeDispatch?: () => Promise<void>,
): Promise<ListenReceipt['outcome']> {
  if (typeof navigator === 'undefined' || !navigator.locks?.request)
    throw new Error('Cross-context submission lock unavailable.');
  let settled: ListenReceipt['outcome'] = 'uncertain';
  await withStorageLock('listenbrainz-submit', async () => {
    signal?.throwIfAborted();
    const row = (await listObservedListens()).find((item) => item.id === id);
    if (!row) throw new Error('Observed listen no longer exists.');
    const payload = listenPayload(row);
    // A duplicate, full receipt store or changed review cannot schedule even a token check.
    unclaimedReceipts(id, await get(MUSIC_RECEIPTS_KEY));
    const reviewStillValid = async () => {
      signal?.throwIfAborted();
      await beforeDispatch?.();
      await requireObservedListen(row);
      signal?.throwIfAborted();
    };
    const account = await validateForRequest(token, reviewStillValid, signal);
    if (account !== expectedAccount) throw new Error('Account changed. Validate and review again.');
    await access();
    await listenBrainzRequest(async () => {
      // Check the shared deadline before claiming: a different listen can be reviewed later.
      // Reserve before dispatch. If the worker/page dies, the durable uncertain marker survives.
      await reviewStillValid();
      await update(MUSIC_RECEIPTS_KEY, (raw) => [
        ...unclaimedReceipts(id, raw),
        { id, account, outcome: 'uncertain', at: Date.now() },
      ]);
      let outcome: ListenReceipt['outcome'] = 'uncertain';
      try {
        await access();
        await reviewStillValid();
        const { response, body } = await consentFetch('tracker').json(ROOT + 'submit-listens', {
          method: 'POST',
          signal,
          headers: headers(token),
          credentials: 'omit',
          redirect: 'error',
          body: JSON.stringify(payload),
        });
        outcome = submitOutcome(response.status, body);
        await recordRateLimit(response);
      } catch {
        /* The claim remains uncertain. No replay on timeout, abort or lost acknowledgement. */
      }
      await update(MUSIC_RECEIPTS_KEY, (raw) =>
        receiptRows(raw).map((item) =>
          item.id === id && item.account === account ? { ...item, outcome } : item,
        ),
      );
      settled = outcome;
    });
  });
  return settled;
}

export function nowPlayingPayload(sample: MusicSample) {
  if (
    sample.paused ||
    !sample.title.trim() ||
    !sample.artist.trim() ||
    sample.title.length > 500 ||
    sample.artist.length > 500
  )
    throw new Error('Invalid current music sample.');
  return {
    listen_type: 'playing_now',
    payload: [{ track_metadata: { artist_name: sample.artist, track_name: sample.title } }],
  };
}
const PRESENCE_KEY = 'listenbrainz-presence-attempt:v1';
/** Explicit transient presence only. No completion receipt or history mutation. */
export async function publishNowPlaying(
  expected: MusicSample,
  account: string,
  token: string,
): Promise<'accepted' | 'uncertain'> {
  if (typeof navigator === 'undefined' || typeof navigator.locks?.request !== 'function')
    throw new Error('Cross-context locking unavailable.');
  let result: 'accepted' | 'uncertain' = 'uncertain';
  await withStorageLock('listenbrainz-presence', async () => {
    const requireCurrentPresence = async () => {
      const sample = await currentMusic();
      if (
        !sample ||
        sample.videoId !== expected.videoId ||
        sample.title !== expected.title ||
        sample.artist !== expected.artist ||
        sample.duration !== expected.duration
      )
        throw new Error('Playback changed or is no longer observable.');
      return sample;
    };
    if ((await validateForRequest(token, requireCurrentPresence)) !== account)
      throw new Error('Account changed.');
    await listenBrainzRequest(async () => {
      await requireCurrentPresence();
      const now = Date.now();
      await update(PRESENCE_KEY, (raw) => {
        const prior = raw as { at?: unknown } | undefined;
        if (prior && (typeof prior.at !== 'number' || now < prior.at || now - prior.at < 60000))
          throw new Error('Wait before another presence attempt.');
        return { at: now };
      });
      try {
        await access();
        const fresh = await requireCurrentPresence();
        const { response, body } = await consentFetch('tracker').json(ROOT + 'submit-listens', {
          method: 'POST',
          headers: headers(token),
          body: JSON.stringify(nowPlayingPayload(fresh)),
          credentials: 'omit',
          redirect: 'error',
        });
        if (response.status === 200 && (body as { status?: unknown } | null)?.status === 'ok')
          result = 'accepted';
        await recordRateLimit(response);
      } catch {
        /* Never replay presence automatically. */
      }
    });
  });
  return result;
}
