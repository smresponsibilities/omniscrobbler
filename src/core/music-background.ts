import { browser } from 'wxt/browser';
import { get, withStorageLock } from './storage';
import { listObservedListens } from './music-capture';
import {
  listMusicReceipts,
  submitObservedListen,
  validateListenBrainz,
  type ListenReceipt,
} from './listenbrainz-delivery';
import { listLastfmReceipts, sendLastfm, type LastfmSession } from './lastfm-delivery';
import type { ObservedListen } from './music-observation';

export type MusicProvider = 'listenbrainz' | 'lastfm';
export type MusicAuthorization =
  | { provider: 'listenbrainz'; account: string; token: string }
  | { provider: 'lastfm'; account: string; apiKey: string; secret: string; session: LastfmSession };
type Session = MusicAuthorization & {
  started: number;
  attempts: number;
  pending?: string;
  last: number;
};
export const BACKGROUND_MUSIC_KEY = 'background-music-session:v1';
const MAX_AGE = 8 * 3600000;
interface SessionStorage {
  get(key: string): Promise<Record<string, unknown>>;
  set(values: Record<string, unknown>): Promise<void>;
  remove(key: string): Promise<void>;
  setAccessLevel?(options: { accessLevel: 'TRUSTED_CONTEXTS' }): Promise<void>;
}
function area(): SessionStorage {
  const storage = (browser.storage as unknown as { session?: SessionStorage }).session;
  if (
    !storage ||
    typeof navigator === 'undefined' ||
    typeof navigator.locks?.request !== 'function'
  )
    throw new Error('Trusted session storage or cross-context locks unavailable.');
  return storage;
}
function key(provider: MusicProvider) {
  return BACKGROUND_MUSIC_KEY + ':' + provider;
}
async function read(provider: MusicProvider): Promise<Session | undefined> {
  const raw = (await area().get(key(provider)))[key(provider)];
  if (raw === undefined) return undefined;
  const value = raw as Session;
  if (
    !value ||
    value.provider !== provider ||
    typeof value.account !== 'string' ||
    !value.account.trim() ||
    !Number.isSafeInteger(value.started) ||
    !Number.isSafeInteger(value.last) ||
    !Number.isSafeInteger(value.attempts) ||
    value.attempts < 0 ||
    value.attempts > 100 ||
    (value.pending !== undefined && typeof value.pending !== 'string')
  )
    throw new Error('Invalid music authorization.');
  return value;
}
export function nextBackgroundListen(
  session: Pick<Session, 'started' | 'last' | 'attempts' | 'pending' | 'account'>,
  rows: ObservedListen[],
  receipts: ListenReceipt[],
  now: number,
) {
  if (
    now < session.started ||
    now < session.last ||
    now - session.started >= MAX_AGE ||
    session.attempts >= 100
  )
    return { stop: true as const };
  if (session.pending) return { stop: true as const };
  if (
    receipts.some(
      (row) =>
        row.at >= session.started && row.account === session.account && row.outcome !== 'accepted',
    )
  )
    return { stop: true as const };
  const delivered = new Set(receipts.map((row) => row.id));
  const pending = rows
    .filter(
      (row) => row.listenedAt > session.started && row.listenedAt <= now && !delivered.has(row.id),
    )
    .sort((a, b) => a.listenedAt - b.listenedAt || a.id.localeCompare(b.id));
  if (pending.length > 10) return { stop: true as const };
  return { stop: false as const, row: pending[0] };
}
export async function startBackgroundMusic(auth: MusicAuthorization): Promise<void> {
  await withStorageLock('background-music:' + auth.provider, async () => {
    const storage = area();
    // Session storage defaults to trusted extension contexts. Never broaden it.
    await storage.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' });
    if ((await get('settings'))?.musicCapture !== true)
      throw new Error('Enable local music capture first.');
    if (await read(auth.provider)) throw new Error('Stop the existing authorization first.');
    if (
      auth.provider === 'listenbrainz' &&
      (await validateListenBrainz(auth.token)) !== auth.account
    )
      throw new Error('Account changed.');
    if (
      auth.provider === 'lastfm' &&
      (auth.session.name !== auth.account ||
        !/^[a-f0-9]{32}$/i.test(auth.apiKey) ||
        !/^[a-f0-9]{32}$/i.test(auth.secret) ||
        !/^[A-Za-z0-9_-]{16,128}$/.test(auth.session.key))
    )
      throw new Error('Invalid Last.fm authorization.');
    const now = Date.now();
    await storage.set({ [key(auth.provider)]: { ...auth, started: now, last: now, attempts: 0 } });
  });
}
export async function stopBackgroundMusic(provider: MusicProvider): Promise<void> {
  await withStorageLock('background-music:' + provider, async () => {
    await area().remove(key(provider));
  });
}
export async function backgroundMusicStatus(provider: MusicProvider) {
  const session = await read(provider);
  if (!session) return undefined;
  return {
    account: session.account,
    started: session.started,
    attempts: session.attempts,
    pending: !!session.pending,
  };
}
async function tick(provider: MusicProvider) {
  await withStorageLock('background-music:' + provider, async () => {
    const storage = area();
    const session = await read(provider);
    if (!session) return;
    const clear = () => storage.remove(key(provider));
    try {
      if ((await get('settings'))?.musicCapture !== true) {
        await clear();
        return;
      }
      const rows = await listObservedListens();
      const receipts =
        provider === 'listenbrainz' ? await listMusicReceipts() : await listLastfmReceipts();
      const now = Date.now();
      const plan = nextBackgroundListen(session, rows, receipts, now);
      if (plan.stop) {
        await clear();
        return;
      }
      if (!plan.row) return;
      // Claim the session step BEFORE the provider receipt. A suspended worker
      // never treats an interrupted step as safe to replay, even before dispatch.
      const pending = {
        ...session,
        last: now,
        attempts: session.attempts + 1,
        pending: plan.row.id,
      };
      await storage.set({ [key(provider)]: pending });
      if ((await get('settings'))?.musicCapture !== true) {
        await clear();
        return;
      }
      const outcome =
        session.provider === 'listenbrainz'
          ? await submitObservedListen(plan.row.id, session.account, session.token)
          : await sendLastfm(plan.row.id, session.apiKey, session.secret, session.session);
      if (outcome !== 'accepted') {
        await clear();
        return;
      }
      const { pending: _pending, ...next } = pending;
      await storage.set({ [key(provider)]: next });
    } catch {
      await clear();
    }
  });
}
export async function tickBackgroundMusic() {
  // Sequential, low-frequency, one attempt per destination per alarm.
  for (const provider of ['listenbrainz', 'lastfm'] as const) {
    try {
      await tick(provider);
    } catch {
      /* unsupported or invalid storage: fail closed */
    }
  }
}
