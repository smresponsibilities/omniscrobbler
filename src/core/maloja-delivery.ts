import {
  customListenBrainzEndpoint,
  makeApprovedListenRequest,
} from '../backends/listenbrainz-custom';
import { browser } from 'wxt/browser';
import { hasDataConsent, consentFetch } from './data-consent';
import { endpointBase } from './net';
import { requireObservedListen } from './music-capture';
import type { ObservedListen } from './music-observation';
import { get, update, withStorageLock } from './storage';

export const MALOJA_RECEIPTS = 'music-receipts:maloja:v1';
const LOCK = 'maloja-reviewed-submission';
export type ReviewedMusicProvider = 'maloja' | 'koito' | 'custom';
const receiptKey = (provider: ReviewedMusicProvider) =>
  provider === 'maloja' ? MALOJA_RECEIPTS : 'music-receipts:custom-listenbrainz:v1';
type Outcome = 'uncertain' | 'accepted' | 'rejected';
export interface MalojaReceipt {
  id: string;
  outcome: Outcome;
  at: number;
}

/** Only HTTPS instance roots or exact loopback. Browser grants are host-level; the send is not. */
export function malojaEndpoint(raw: string) {
  if (typeof raw !== 'string' || raw.length > 512 || raw.includes('%'))
    throw new Error('Use a Maloja server origin, without a path, credentials, query or fragment.');
  const clean = raw.trim();
  const loopback = /^http:\/\/127\.0\.0\.1(?::[0-9]{1,5})?\/?$/.test(clean);
  if (!loopback && !/^https:\/\/[A-Za-z0-9.-]+(?::[0-9]{1,5})?\/?$/.test(clean))
    throw new Error('Use the exact HTTPS server origin or HTTP 127.0.0.1.');
  const base = endpointBase(clean, { allowLocalNetwork: loopback });
  if (!/^(https:\/\/[\w.-]+(?::[0-9]{1,5})?|http:\/\/127\.0\.0\.1(?::[0-9]{1,5})?)$/.test(base))
    throw new Error('Use the exact HTTPS server origin or HTTP 127.0.0.1.');
  const url = new URL(base);
  return {
    base,
    permission: url.protocol + '//' + url.hostname + '/*',
    url: base + '/apis/mlj_1/newscrobble',
  };
}

function payload(row: ObservedListen, token: string, now = Date.now()) {
  if (!/^[!-~]{8,256}$/.test(token)) throw new Error('Enter the API key from your Maloja server.');
  if (
    !row ||
    typeof row.id !== 'string' ||
    !row.id ||
    row.id.length > 128 ||
    typeof row.title !== 'string' ||
    !row.title.trim() ||
    row.title.length > 500 ||
    typeof row.artist !== 'string' ||
    !row.artist.trim() ||
    row.artist.length > 500 ||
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
    throw new Error('Only a qualified observed music listen can be sent.');
  return {
    key: token,
    artists: [row.artist],
    title: row.title,
    duration: Math.floor(row.observedSeconds),
    length: Math.floor(row.duration),
    time: Math.floor(row.listenedAt / 1000),
  };
}

function receipts(raw: unknown): MalojaReceipt[] {
  if (raw === undefined) return [];
  if (
    !Array.isArray(raw) ||
    raw.length > 5000 ||
    raw.some(
      (r) =>
        !r ||
        typeof r.id !== 'string' ||
        !r.id ||
        r.id.length > 128 ||
        !['uncertain', 'accepted', 'rejected'].includes(r.outcome) ||
        !Number.isSafeInteger(r.at),
    )
  )
    throw new Error('Maloja delivery receipts are unavailable.');
  return raw;
}

export async function listMalojaReceipts(provider: ReviewedMusicProvider = 'maloja') {
  return receipts(await get(receiptKey(provider)));
}

function available(raw: unknown, id: string) {
  const rows = receipts(raw);
  if (rows.some((r) => r.id === id))
    throw new Error('This listen was already attempted. Check your Maloja server.');
  if (rows.length === 5000) throw new Error('The Maloja delivery receipt limit was reached.');
  return rows;
}

/** Options-only boundary: no background queue, podcast/Journal rows, provider routing or retries. */
export async function sendReviewedMalojaListen(
  review: { server: string; row: ObservedListen },
  token: string,
  signal: AbortSignal,
  stillReviewed: () => boolean,
  provider: ReviewedMusicProvider = 'maloja',
): Promise<Outcome> {
  const maloja = provider === 'maloja' ? malojaEndpoint(review.server) : undefined;
  const custom =
    provider !== 'maloja' ? customListenBrainzEndpoint(review.server, provider) : undefined;
  const permission = maloja?.permission ?? custom!.permission;
  const row = { ...review.row };
  const data = payload(row, token);
  const key = receiptKey(provider);
  const request = () =>
    custom &&
    makeApprovedListenRequest(
      custom,
      custom.origin,
      token,
      { kind: 'audio', artist: row.artist, title: row.title, listenedAtSec: data.time },
      stillReviewed,
    );
  if (typeof navigator === 'undefined' || typeof navigator.locks?.request !== 'function')
    throw new Error('Cross-tab submission lock unavailable.');
  const guard = async () => {
    signal.throwIfAborted();
    if (!stillReviewed()) throw new Error('Review the current server and listen again.');
    if (
      !(await browser.permissions.contains({ origins: [permission] })) ||
      !(await hasDataConsent('tracker'))
    )
      throw new Error('Grant browser server access and tracker data permission before sending.');
    await requireObservedListen(row);
    signal.throwIfAborted();
    if (!stillReviewed()) throw new Error('Review the current server and listen again.');
  };
  return withStorageLock(LOCK, async () => {
    await guard();
    request();
    available(await get(key), row.id);
    await update(key, (raw) => [
      ...available(raw, row.id),
      { id: row.id, at: Date.now(), outcome: 'uncertain' },
    ]);
    let outcome: Outcome = 'uncertain';
    try {
      await guard();
      const outbound = request();
      const bodyText = outbound ? await outbound.text() : JSON.stringify(data);
      signal.throwIfAborted();
      if (!stillReviewed()) throw new Error('Review the current server and listen again.');
      // Maloja reads its key from JSON; ListenBrainz-compatible servers use the Authorization header.
      const { response, body } = await consentFetch('tracker').json(
        outbound?.url ?? maloja!.url,
        {
          method: 'POST',
          headers: outbound?.headers ?? { 'Content-Type': 'application/json' },
          body: bodyText,
          credentials: 'omit',
          redirect: 'error',
          referrerPolicy: 'no-referrer',
          cache: 'no-store',
          signal,
        },
        false,
        [401, 403],
      );
      const status = (body as { status?: unknown } | null)?.status;
      if (response.ok && status === (maloja ? 'success' : 'ok')) outcome = 'accepted';
      if ([401, 403].includes(response.status)) outcome = 'rejected';
    } catch {
      // A lost acknowledgement or revoked permission never triggers an automatic resend.
    }
    await update(key, (raw) => receipts(raw).map((r) => (r.id === row.id ? { ...r, outcome } : r)));
    return outcome;
  });
}
