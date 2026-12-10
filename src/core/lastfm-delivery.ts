import { browser } from 'wxt/browser';
import { consentFetch, hasDataConsent } from './data-consent';
import { get, update, withStorageLock } from './storage';
import { listObservedListens, requireObservedListen } from './music-capture';
import { listenPayload, type ListenReceipt } from './listenbrainz-delivery';
import type { ObservedListen } from './music-observation';

export const LASTFM_ORIGIN = 'https://ws.audioscrobbler.com/*';
export const LASTFM_RECEIPTS_KEY = 'music-receipts:lastfm:v1';
const ROOT = 'https://ws.audioscrobbler.com/2.0/';
const SHIFTS = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
const CONSTANTS = Array.from(
  { length: 64 },
  (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0,
);

/** MD5 is required by Last.fm's legacy signature protocol, not used for credential storage. */
export function lastfmMd5(text: string): string {
  const input = new TextEncoder().encode(text);
  const bytes = new Uint8Array(Math.ceil((input.length + 9) / 64) * 64);
  bytes.set(input);
  bytes[input.length] = 128;
  const view = new DataView(bytes.buffer);
  view.setUint32(bytes.length - 8, (input.length * 8) >>> 0, true);
  view.setUint32(bytes.length - 4, Math.floor((input.length * 8) / 2 ** 32), true);
  const h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476];
  for (let offset = 0; offset < bytes.length; offset += 64) {
    let [a, b, c, d] = h as [number, number, number, number];
    for (let i = 0; i < 64; i++) {
      const round = i >>> 4;
      const fn =
        round === 0
          ? (b & c) | (~b & d)
          : round === 1
            ? (d & b) | (~d & c)
            : round === 2
              ? b ^ c ^ d
              : c ^ (b | ~d);
      const g =
        round === 0
          ? i
          : round === 1
            ? (5 * i + 1) % 16
            : round === 2
              ? (3 * i + 5) % 16
              : (7 * i) % 16;
      const sum = (a + fn + CONSTANTS[i]! + view.getUint32(offset + g * 4, true)) >>> 0;
      const shift = SHIFTS[round * 4 + (i % 4)]!;
      const next = (b + ((sum << shift) | (sum >>> (32 - shift)))) >>> 0;
      a = d;
      d = c;
      c = b;
      b = next;
    }
    h[0] = (h[0]! + a) >>> 0;
    h[1] = (h[1]! + b) >>> 0;
    h[2] = (h[2]! + c) >>> 0;
    h[3] = (h[3]! + d) >>> 0;
  }
  const digest = new DataView(new ArrayBuffer(16));
  h.forEach((word, i) => digest.setUint32(i * 4, word, true));
  return Array.from(new Uint8Array(digest.buffer), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}
export function signedForm(params: Record<string, string>, secret: string): URLSearchParams {
  if (!/^[a-f0-9]{32}$/i.test(secret)) throw new Error('Invalid Last.fm app secret.');
  const entries = Object.entries(params)
    .filter(([key]) => key !== 'format' && key !== 'callback' && key !== 'api_sig')
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const form = new URLSearchParams(entries);
  form.set('api_sig', lastfmMd5(entries.map(([key, value]) => key + value).join('') + secret));
  form.set('format', 'json');
  return form;
}
function keyValid(key: string): void {
  if (!/^[a-f0-9]{32}$/i.test(key)) throw new Error('Invalid Last.fm API key.');
}
async function access(): Promise<void> {
  if (
    !(await browser.permissions.contains({ origins: [LASTFM_ORIGIN] })) ||
    !(await hasDataConsent('tracker'))
  )
    throw new Error('Allow Last.fm host and tracker data access.');
}
async function authCall(
  method: 'auth.getToken' | 'auth.getSession',
  apiKey: string,
  secret: string,
  token?: string,
): Promise<unknown> {
  keyValid(apiKey);
  await access();
  const url = new URL(ROOT);
  url.search = signedForm(
    { method, api_key: apiKey, ...(token ? { token } : {}) },
    secret,
  ).toString();
  const { response, body } = await consentFetch('tracker').json(
    url,
    { credentials: 'omit', redirect: 'error' },
    true,
  );
  if (!response.ok || (body as { error?: unknown } | null)?.error !== undefined)
    throw new Error('Last.fm authorization failed.');
  return body;
}
function tokenValue(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{16,128}$/.test(value);
}
export async function beginLastfm(
  apiKey: string,
  secret: string,
): Promise<{ token: string; url: string }> {
  const value = (await authCall('auth.getToken', apiKey, secret)) as { token?: unknown };
  if (!tokenValue(value.token)) throw new Error('Invalid authorization token.');
  const url = new URL('https://www.last.fm/api/auth/');
  url.searchParams.set('api_key', apiKey);
  url.searchParams.set('token', value.token);
  return { token: value.token, url: url.href };
}
export interface LastfmSession {
  name: string;
  key: string;
}
export function parseLastfmSession(body: unknown): LastfmSession {
  const session = (body as { session?: { name?: unknown; key?: unknown } } | null)?.session;
  if (
    typeof session?.name !== 'string' ||
    !session.name.trim() ||
    session.name.length > 200 ||
    !tokenValue(session.key)
  )
    throw new Error('Invalid Last.fm session.');
  return { name: session.name, key: session.key };
}
export async function finishLastfm(
  apiKey: string,
  secret: string,
  token: string,
): Promise<LastfmSession> {
  if (!tokenValue(token)) throw new Error('Invalid authorization token.');
  return parseLastfmSession(await authCall('auth.getSession', apiKey, secret, token));
}
export function scrobbleForm(
  row: ObservedListen,
  apiKey: string,
  secret: string,
  session: LastfmSession,
): URLSearchParams {
  keyValid(apiKey);
  if (!tokenValue(session.key)) throw new Error('Invalid session.');
  const listen = listenPayload(row).payload[0]!;
  return signedForm(
    {
      method: 'track.scrobble',
      api_key: apiKey,
      sk: session.key,
      artist: listen.track_metadata.artist_name,
      track: listen.track_metadata.track_name,
      timestamp: String(listen.listened_at),
      duration: String(Math.floor(row.duration)),
      chosenByUser: '0',
    },
    secret,
  );
}
export function lastfmOutcome(status: number, body: unknown): ListenReceipt['outcome'] {
  const result = body as {
    error?: unknown;
    scrobbles?: {
      '@attr'?: { accepted?: unknown; ignored?: unknown };
      scrobble?: { ignoredMessage?: { code?: unknown } };
    };
  } | null;
  const attr = result?.scrobbles?.['@attr'];
  const code = result?.scrobbles?.scrobble?.ignoredMessage?.code;
  if (
    status === 200 &&
    String(attr?.accepted) === '1' &&
    String(attr?.ignored) === '0' &&
    String(code) === '0'
  )
    return 'accepted';
  if (
    status === 200 &&
    String(attr?.accepted) === '0' &&
    String(attr?.ignored) === '1' &&
    typeof code !== 'undefined' &&
    String(code) !== '0'
  )
    return 'rejected';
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
        !['accepted', 'rejected', 'uncertain'].includes(row.outcome) ||
        !Number.isSafeInteger(row.at),
    )
  )
    throw new Error('Invalid Last.fm receipts.');
  return raw as ListenReceipt[];
}
export async function listLastfmReceipts(): Promise<ListenReceipt[]> {
  return receiptRows(await get(LASTFM_RECEIPTS_KEY));
}
export async function sendLastfm(
  id: string,
  apiKey: string,
  secret: string,
  session: LastfmSession,
  signal?: AbortSignal,
  beforeDispatch?: () => Promise<void>,
): Promise<ListenReceipt['outcome']> {
  if (typeof navigator === 'undefined' || !navigator.locks?.request)
    throw new Error('Cross-context submission lock unavailable.');
  let settled: ListenReceipt['outcome'] = 'uncertain';
  await withStorageLock('lastfm-submit', async () => {
    signal?.throwIfAborted();
    const row = (await listObservedListens()).find((item) => item.id === id);
    if (!row) throw new Error('Observed listen no longer exists.');
    const form = scrobbleForm(row, apiKey, secret, session);
    await access();
    signal?.throwIfAborted();
    await beforeDispatch?.();
    await requireObservedListen(row);
    await update(LASTFM_RECEIPTS_KEY, (raw) => {
      const receipts = receiptRows(raw);
      if (receipts.some((item) => item.id === id) || receipts.length >= 5000)
        throw new Error('Duplicate attempt or receipt capacity reached.');
      return [...receipts, { id, account: session.name, outcome: 'uncertain', at: Date.now() }];
    });
    let outcome: ListenReceipt['outcome'] = 'uncertain';
    try {
      await access();
      signal?.throwIfAborted();
      await beforeDispatch?.();
      await requireObservedListen(row);
      signal?.throwIfAborted();
      const { response, body } = await consentFetch('tracker').json(ROOT, {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
        credentials: 'omit',
        redirect: 'error',
      });
      outcome = lastfmOutcome(response.status, body);
    } catch {
      /* no automatic replay */
    }
    await update(LASTFM_RECEIPTS_KEY, (raw) =>
      receiptRows(raw).map((item) => (item.id === id ? { ...item, outcome } : item)),
    );
    settled = outcome;
  });
  return settled;
}
