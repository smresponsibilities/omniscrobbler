import { browser } from 'wxt/browser';
import { get, withStorageLock } from './storage';
import { hasDataConsent } from './data-consent';
import {
  requireListenBrainzDelivery,
  supportsListenBrainzDelivery,
} from './listenbrainz-capability';
import { listObservedListens } from './music-capture';
import {
  LISTENBRAINZ_ORIGIN,
  listMusicReceipts,
  submitObservedListen,
  validateListenBrainz,
  type ListenReceipt,
} from './listenbrainz-delivery';
import {
  LASTFM_ORIGIN,
  listLastfmReceipts,
  sendLastfm,
  type LastfmSession,
} from './lastfm-delivery';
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
const MIN_GAP = 15000;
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
function stopKey(provider: MusicProvider) {
  return key(provider) + ':stop';
}
async function stopping(provider: MusicProvider): Promise<boolean> {
  return (await area().get(stopKey(provider)))[stopKey(provider)] === true;
}
async function allowed(provider: MusicProvider): Promise<boolean> {
  if (provider === 'listenbrainz' && !supportsListenBrainzDelivery()) return false;
  const origin = provider === 'listenbrainz' ? LISTENBRAINZ_ORIGIN : LASTFM_ORIGIN;
  return (
    (await get('settings'))?.musicCapture === true &&
    (await browser.permissions.contains({ origins: ['https://music.youtube.com/*', origin] })) &&
    (await hasDataConsent('tracker'))
  );
}
export async function requireAutomaticMusicAccess(provider: MusicProvider): Promise<void> {
  if (!(await allowed(provider))) throw new Error('Music permissions required.');
}

/** Foreground work and background authorization share a non-queuing, provider-scoped lease. */
export async function withForegroundMusic<T>(
  provider: MusicProvider,
  work: () => Promise<T>,
): Promise<T> {
  if (provider === 'listenbrainz') requireListenBrainzDelivery();
  const storage = area();
  return navigator.locks.request(
    'omni:music-mode:' + provider,
    { ifAvailable: true },
    async (lock) => {
      if (!lock) throw new Error('Another music delivery mode is active.');
      if (
        (await storage.get(key(provider)))[key(provider)] !== undefined ||
        (await stopping(provider))
      )
        throw new Error('Stop the background authorization first.');
      return work();
    },
  );
}
function validAuthorization(auth: MusicAuthorization): boolean {
  if (typeof auth.account !== 'string' || !auth.account.trim() || auth.account.length > 200)
    return false;
  if (auth.provider === 'listenbrainz')
    return typeof auth.token === 'string' && /^[A-Za-z0-9_-]{16,256}$/.test(auth.token);
  return (
    auth.provider === 'lastfm' &&
    auth.session?.name === auth.account &&
    typeof auth.apiKey === 'string' &&
    /^[a-f0-9]{32}$/i.test(auth.apiKey) &&
    typeof auth.secret === 'string' &&
    /^[a-f0-9]{32}$/i.test(auth.secret) &&
    typeof auth.session.key === 'string' &&
    /^[A-Za-z0-9_-]{16,128}$/.test(auth.session.key)
  );
}
async function read(provider: MusicProvider): Promise<Session | undefined> {
  const raw = (await area().get(key(provider)))[key(provider)];
  if (raw === undefined) return undefined;
  const value = raw as Session;
  if (
    !value ||
    value.provider !== provider ||
    !validAuthorization(value) ||
    !Number.isSafeInteger(value.started) ||
    value.started < 0 ||
    !Number.isSafeInteger(value.last) ||
    value.last < value.started ||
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
      (row) =>
        Number.isSafeInteger(row.listenedAt) &&
        row.listenedAt > session.started &&
        row.listenedAt <= now &&
        !delivered.has(row.id),
    )
    .sort((a, b) => a.listenedAt - b.listenedAt || a.id.localeCompare(b.id));
  if (pending.length > 10) return { stop: true as const };
  if (session.attempts > 0 && now - session.last < MIN_GAP)
    return { stop: false as const, row: undefined };
  return { stop: false as const, row: pending[0] };
}
export async function startBackgroundMusic(auth: MusicAuthorization): Promise<void> {
  await withForegroundMusic(auth.provider, () =>
    withStorageLock('background-music:' + auth.provider, async () => {
      const storage = area();
      // Session storage defaults to trusted extension contexts. Never broaden it.
      await storage.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' });
      if (!validAuthorization(auth)) throw new Error('Invalid music authorization.');
      if (!(await allowed(auth.provider))) throw new Error('Music permissions required.');
      if ((await stopping(auth.provider)) || (await read(auth.provider)))
        throw new Error('Stop the existing authorization first.');
      if (
        auth.provider === 'listenbrainz' &&
        (await validateListenBrainz(auth.token)) !== auth.account
      )
        throw new Error('Account changed.');
      if ((await stopping(auth.provider)) || !(await allowed(auth.provider)))
        throw new Error('Music authorization revoked.');
      const now = Date.now();
      await storage.set({
        [key(auth.provider)]: { ...auth, started: now, last: now, attempts: 0 },
      });
    }),
  );
}
export async function stopBackgroundMusic(provider: MusicProvider): Promise<void> {
  const storage = area();
  // Serialize stop requests, but publish the marker before waiting for an active tick.
  await withStorageLock('background-music-stop:' + provider, async () => {
    await storage.set({ [stopKey(provider)]: true });
    await withStorageLock('background-music:' + provider, async () => {
      await storage.remove(key(provider));
      await storage.remove(stopKey(provider));
    });
  });
}
export async function revokeBackgroundMusic() {
  await Promise.all(
    (['listenbrainz', 'lastfm'] as const).map((provider) =>
      stopBackgroundMusic(provider).catch(() => {}),
    ),
  );
}
interface BackgroundMusicStatus {
  account: string;
  started: number;
  attempts: number;
  pending: boolean;
  stopping?: boolean;
}
export async function backgroundMusicStatus(
  provider: MusicProvider,
): Promise<BackgroundMusicStatus | undefined> {
  if (await stopping(provider))
    return { account: '', started: 0, attempts: 0, pending: false, stopping: true };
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
    const clear = () => storage.remove(key(provider));
    try {
      if (await stopping(provider)) {
        // Only the stop owner clears its marker. A suspended stop remains fail-closed
        // until the user explicitly finishes clearing it or the browser session ends.
        await clear();
        return;
      }
      const session = await read(provider);
      if (!session) return;
      if (!(await allowed(provider))) {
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
      let lastChecked = pending.last;
      const beforeDispatch = async () => {
        if (!(await allowed(provider)) || (await stopping(provider)))
          throw new Error('Background music authorization ended.');
        const at = Date.now();
        if (at < lastChecked || at - pending.started >= MAX_AGE)
          throw new Error('Background music authorization ended.');
        lastChecked = at;
      };
      await beforeDispatch();
      const outcome =
        session.provider === 'listenbrainz'
          ? await submitObservedListen(
              plan.row.id,
              session.account,
              session.token,
              undefined,
              beforeDispatch,
            )
          : await sendLastfm(
              plan.row.id,
              session.apiKey,
              session.secret,
              session.session,
              undefined,
              beforeDispatch,
            );
      const stopped = await stopping(provider);
      const finished = Date.now();
      if (
        outcome !== 'accepted' ||
        stopped ||
        finished < lastChecked ||
        finished - pending.started >= MAX_AGE
      ) {
        await clear();
        return;
      }
      const { pending: _pending, ...next } = pending;
      await storage.set({ [key(provider)]: { ...next, last: finished } });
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
