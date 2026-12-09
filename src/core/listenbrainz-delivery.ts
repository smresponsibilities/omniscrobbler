import { browser } from 'wxt/browser';
import { consentFetch, hasDataConsent } from './data-consent';
import { get, update, withStorageLock } from './storage';
import { currentMusic, listObservedListens, requireObservedListen } from './music-capture';
import type { MusicSample } from './music-observation';
import type { ObservedListen } from './music-observation';

export const LISTENBRAINZ_ORIGIN = 'https://api.listenbrainz.org/*';
export const MUSIC_RECEIPTS_KEY = 'music-receipts:listenbrainz:v1';
const ROOT = 'https://api.listenbrainz.org/1/';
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
export async function validateListenBrainz(token: string): Promise<string> {
  await access();
  const result = await consentFetch('tracker').json(
    ROOT + 'validate-token',
    { headers: headers(token), credentials: 'omit', redirect: 'error' },
    true,
  );
  if (!result.response.ok) throw new Error('Token validation failed.');
  return tokenAccount(result.body);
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
    const account = await validateListenBrainz(token);
    if (account !== expectedAccount) throw new Error('Account changed. Validate and review again.');
    await access();
    // Reserve before dispatch. If the worker/page dies, the durable uncertain marker survives.
    signal?.throwIfAborted();
    await beforeDispatch?.();
    await requireObservedListen(row);
    await update(MUSIC_RECEIPTS_KEY, (raw) => {
      const receipts = receiptRows(raw);
      if (receipts.some((item) => item.id === id))
        throw new Error(
          'This listen already has a delivery attempt. No automatic or repeated submission.',
        );
      if (receipts.length >= 5000) throw new Error('Music receipt limit reached.');
      return [...receipts, { id, account, outcome: 'uncertain', at: Date.now() }];
    });
    let outcome: ListenReceipt['outcome'] = 'uncertain';
    try {
      await access();
      signal?.throwIfAborted();
      await beforeDispatch?.();
      await requireObservedListen(row);
      signal?.throwIfAborted();
      const { response, body } = await consentFetch('tracker').json(ROOT + 'submit-listens', {
        method: 'POST',
        signal,
        headers: headers(token),
        credentials: 'omit',
        redirect: 'error',
        body: JSON.stringify(payload),
      });
      outcome = submitOutcome(response.status, body);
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
    if ((await validateListenBrainz(token)) !== account) throw new Error('Account changed.');
    const current = await currentMusic();
    if (
      !current ||
      current.videoId !== expected.videoId ||
      current.title !== expected.title ||
      current.artist !== expected.artist ||
      current.duration !== expected.duration
    )
      throw new Error('Playback changed or is no longer observable.');
    const now = Date.now();
    await update(PRESENCE_KEY, (raw) => {
      const prior = raw as { at?: unknown } | undefined;
      if (prior && (typeof prior.at !== 'number' || now < prior.at || now - prior.at < 60000))
        throw new Error('Wait before another presence attempt.');
      return { at: now };
    });
    try {
      await access();
      const fresh = await currentMusic();
      if (
        !fresh ||
        fresh.videoId !== current.videoId ||
        fresh.title !== current.title ||
        fresh.artist !== current.artist ||
        fresh.duration !== current.duration
      )
        return;
      const { response, body } = await consentFetch('tracker').json(ROOT + 'submit-listens', {
        method: 'POST',
        headers: headers(token),
        body: JSON.stringify(nowPlayingPayload(fresh)),
        credentials: 'omit',
        redirect: 'error',
      });
      if (response.status === 200 && (body as { status?: unknown } | null)?.status === 'ok')
        result = 'accepted';
    } catch {
      /* Never replay presence automatically. */
    }
  });
  return result;
}
