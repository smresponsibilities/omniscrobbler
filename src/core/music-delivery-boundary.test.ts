import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { storage, permission, consent, fail } = vi.hoisted(() => ({
  storage: new Map<string, unknown>(),
  permission: { allowed: true },
  consent: { allowed: true },
  fail: { claim: false, slot: false },
}));
vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../test/fake-storage')).fakeStorage(storage, {
      beforeSet: (entries) => {
        if (fail.claim && Object.keys(entries).some((key) => key.startsWith('music-receipts:')))
          throw new Error('Claim write failed');
        if (fail.slot && Object.hasOwn(entries, 'listenbrainz-request-slot:v1'))
          throw new Error('Pacing slot write failed');
      },
    }),
    permissions: { contains: async () => permission.allowed },
    runtime: { getManifest: () => ({ version: '1.2.3' }) },
  },
}));
vi.mock('./data-consent', async (original) => {
  const real = await original<typeof import('./data-consent')>();
  return { ...real, hasDataConsent: async () => consent.allowed };
});
import { MUSIC_KEY } from './music-capture';
import {
  MUSIC_RECEIPTS_KEY,
  listMusicReceipts,
  publishNowPlaying,
  submitObservedListen,
  validateListenBrainz,
} from './listenbrainz-delivery';
import { LASTFM_RECEIPTS_KEY, listLastfmReceipts, sendLastfm } from './lastfm-delivery';

const observed = {
  id: 'fixture-listen',
  videoId: 'abcdefghijk',
  title: 'Track',
  artist: 'Artist',
  listenedAt: 1700000000000,
  observedSeconds: 50,
  duration: 100,
};
const key = 'a'.repeat(32);
const secret = 'b'.repeat(32);
const session = { name: 'alice', key: 'c'.repeat(32) };
const token = 'd'.repeat(32);
const expectedAgent =
  'OmniScrobbler/1.2.3 (https://github.com/smresponsibilities/omniscrobbler/issues)';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
function mockNetwork(options: { lost?: boolean; account?: string } = {}) {
  return vi.fn(async (url: string | URL, init?: RequestInit) => {
    const endpoint = new URL(url);
    if (endpoint.hostname === 'api.listenbrainz.org') {
      expect(new Headers(init?.headers).get('User-Agent')).toBe(expectedAgent);
      expect(init?.credentials).toBe('omit');
    }
    if (endpoint.pathname.endsWith('validate-token'))
      return json({ valid: true, user_name: options.account ?? 'alice' });
    if (endpoint.hostname === 'api.listenbrainz.org') {
      expect(storage.get(MUSIC_RECEIPTS_KEY)).toEqual([
        expect.objectContaining({ id: observed.id, outcome: 'uncertain' }),
      ]);
      expect(init?.method).toBe('POST');
      expect(JSON.parse(String(init?.body)).payload[0].track_metadata).toEqual({
        artist_name: 'Artist',
        track_name: 'Track',
      });
    } else {
      expect(endpoint.hostname).toBe('ws.audioscrobbler.com');
      expect(storage.get(LASTFM_RECEIPTS_KEY)).toEqual([
        expect.objectContaining({ id: observed.id, outcome: 'uncertain' }),
      ]);
      expect(new URLSearchParams(String(init?.body)).get('timestamp')).toBe('1700000000');
    }
    if (options.lost) throw new Error('ack lost after dispatch');
    return endpoint.hostname === 'api.listenbrainz.org'
      ? json({ status: 'ok' })
      : json({
          scrobbles: {
            '@attr': { accepted: 1, ignored: 0 },
            scrobble: { ignoredMessage: { code: '0' } },
          },
        });
  });
}
beforeEach(() => {
  vi.stubEnv('BROWSER', 'firefox');
  storage.clear();
  permission.allowed = true;
  consent.allowed = true;
  fail.claim = false;
  fail.slot = false;
  storage.set(MUSIC_KEY, { version: 1, sessions: {}, listens: [observed] });
  const chains = new Map<string, Promise<unknown>>();
  vi.stubGlobal('navigator', {
    locks: {
      request: (name: string, run: () => Promise<unknown>) => {
        const result = (chains.get(name) ?? Promise.resolve()).then(run);
        chains.set(
          name,
          result.catch(() => {}),
        );
        return result;
      },
    },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
describe('explicit music provider durable boundary', () => {
  it('serializes concurrent submissions and writes at most once for each provider', async () => {
    const network = mockNetwork();
    vi.stubGlobal('fetch', network);
    const result = await Promise.allSettled([
      submitObservedListen(observed.id, 'alice', token),
      submitObservedListen(observed.id, 'alice', token),
    ]);
    expect(result.filter((row) => row.status === 'fulfilled')).toHaveLength(1);
    expect(
      network.mock.calls.filter(([url]) => String(url).endsWith('/validate-token')),
    ).toHaveLength(1);
    expect(
      network.mock.calls.filter(([url]) => String(url).includes('submit-listens')),
    ).toHaveLength(1);
    expect(await listMusicReceipts()).toEqual([
      expect.objectContaining({ account: 'alice', outcome: 'accepted' }),
    ]);
    expect(await sendLastfm(observed.id, key, secret, session)).toBe('accepted');
    await expect(sendLastfm(observed.id, key, secret, session)).rejects.toThrow();
    expect(
      network.mock.calls.filter(([url]) => String(url).includes('audioscrobbler')),
    ).toHaveLength(1);
    expect(await listLastfmReceipts()).toEqual([
      expect.objectContaining({ account: 'alice', outcome: 'accepted' }),
    ]);
    expect(JSON.stringify([...storage])).not.toContain(secret);
    expect(JSON.stringify([...storage])).not.toContain(token);
  });
  it('does not claim or dispatch an already cancelled automatic attempt', async () => {
    const network = mockNetwork();
    vi.stubGlobal('fetch', network);
    const controller = new AbortController();
    controller.abort();
    await expect(
      submitObservedListen(observed.id, 'alice', token, controller.signal),
    ).rejects.toThrow();
    await expect(
      sendLastfm(observed.id, key, secret, session, controller.signal),
    ).rejects.toThrow();
    expect(network).not.toHaveBeenCalled();
    expect(await listMusicReceipts()).toEqual([]);
    expect(await listLastfmReceipts()).toEqual([]);
  });

  it('rejects removed or changed observations before reserving a receipt', async () => {
    const network = mockNetwork();
    vi.stubGlobal('fetch', network);
    const clear = async () => {
      storage.delete(MUSIC_KEY);
    };
    await expect(
      submitObservedListen(observed.id, 'alice', token, undefined, clear),
    ).rejects.toThrow('removed or changed');
    expect(network).not.toHaveBeenCalled();
    storage.set(MUSIC_KEY, { version: 1, sessions: {}, listens: [observed] });
    const change = async () => {
      storage.set(MUSIC_KEY, {
        version: 1,
        sessions: {},
        listens: [{ ...observed, title: 'Changed' }],
      });
    };
    await expect(sendLastfm(observed.id, key, secret, session, undefined, change)).rejects.toThrow(
      'removed or changed',
    );
    expect(network.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0);
    expect(await listMusicReceipts()).toEqual([]);
    expect(await listLastfmReceipts()).toEqual([]);
  });

  it('does not dispatch a cleared observation after reservation or permit blind replay', async () => {
    const network = mockNetwork();
    vi.stubGlobal('fetch', network);
    for (const provider of ['listenbrainz', 'lastfm'] as const) {
      storage.set(MUSIC_KEY, { version: 1, sessions: {}, listens: [observed] });
      const clearAfterClaim = async () => {
        const receipt = provider === 'listenbrainz' ? MUSIC_RECEIPTS_KEY : LASTFM_RECEIPTS_KEY;
        if (storage.has(receipt)) storage.delete(MUSIC_KEY);
      };
      const send = () =>
        provider === 'listenbrainz'
          ? submitObservedListen(observed.id, 'alice', token, undefined, clearAfterClaim)
          : sendLastfm(observed.id, key, secret, session, undefined, clearAfterClaim);
      expect(await send()).toBe('uncertain');
      storage.set(MUSIC_KEY, { version: 1, sessions: {}, listens: [observed] });
      await expect(send()).rejects.toThrow();
    }
    expect(network.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0);
    expect(await listMusicReceipts()).toEqual([expect.objectContaining({ outcome: 'uncertain' })]);
    expect(await listLastfmReceipts()).toEqual([expect.objectContaining({ outcome: 'uncertain' })]);
  });

  it('does not validate if the send is cancelled while the request lock is waiting', async () => {
    const controller = new AbortController();
    vi.stubGlobal('navigator', {
      locks: {
        request: (name: string, run: () => Promise<unknown>) => {
          if (name.endsWith('listenbrainz-rate-limit:v1')) controller.abort();
          return run();
        },
      },
    });
    const network = mockNetwork();
    vi.stubGlobal('fetch', network);
    await expect(
      submitObservedListen(observed.id, 'alice', token, controller.signal),
    ).rejects.toThrow();
    expect(network).not.toHaveBeenCalled();
    expect(await listMusicReceipts()).toEqual([]);
  });

  it('keeps the receipt empty if playback is cleared after token validation', async () => {
    const network = vi.fn(async (url: string | URL) => {
      expect(new URL(url).pathname).toBe('/1/validate-token');
      storage.delete(MUSIC_KEY);
      return json({ valid: true, user_name: 'alice' });
    });
    vi.stubGlobal('fetch', network);
    await expect(submitObservedListen(observed.id, 'alice', token)).rejects.toThrow(
      'removed or changed',
    );
    expect(network).toHaveBeenCalledOnce();
    expect(await listMusicReceipts()).toEqual([]);
  });

  it('does not contact ListenBrainz for stale presence and accepts newly observed active playback', async () => {
    storage.set('settings', { musicCapture: true });
    const now = Date.now();
    const sample = {
      videoId: observed.videoId,
      title: observed.title,
      artist: observed.artist,
      position: 42,
      duration: observed.duration,
      paused: false,
      at: now,
    };
    const network = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const path = new URL(url).pathname;
      expect(new Headers(init?.headers).get('User-Agent')).toBe(expectedAgent);
      if (path === '/1/validate-token') return json({ valid: true, user_name: 'alice' });
      expect(path).toBe('/1/submit-listens');
      expect(init?.method).toBe('POST');
      expect(JSON.parse(String(init?.body))).toEqual({
        listen_type: 'playing_now',
        payload: [{ track_metadata: { artist_name: 'Artist', track_name: 'Track' } }],
      });
      return json({ status: 'ok' });
    });
    vi.stubGlobal('fetch', network);
    await expect(publishNowPlaying(sample, 'alice', token)).rejects.toThrow(
      'Playback changed or is no longer observable',
    );
    expect(network).not.toHaveBeenCalled();
    const current = {
      version: 1,
      sessions: {
        'one-track': { firstAt: now, last: sample, intervals: [], completed: false },
      },
      listens: [],
    };
    storage.set(MUSIC_KEY, current);
    expect(await publishNowPlaying(sample, 'alice', token)).toBe('accepted');
    expect(network).toHaveBeenCalledTimes(2);
    expect(await listMusicReceipts()).toEqual([]);
    expect(storage.get(MUSIC_KEY)).toEqual(current);
  });

  it('paces the validation GET and explicit listen POST by at least one second', async () => {
    const dispatchTimes: number[] = [];
    const network = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const endpoint = new URL(url);
      expect(endpoint.host).toBe('api.listenbrainz.org');
      dispatchTimes.push(Date.now());
      if (endpoint.pathname === '/1/validate-token')
        return json({ valid: true, user_name: 'alice' });
      expect(endpoint.pathname).toBe('/1/submit-listens');
      expect(init?.method).toBe('POST');
      return json({ status: 'ok' });
    });
    vi.stubGlobal('fetch', network);
    expect(await submitObservedListen(observed.id, 'alice', token)).toBe('accepted');
    expect(dispatchTimes).toHaveLength(2);
    expect(dispatchTimes[1]! - dispatchTimes[0]!).toBeGreaterThanOrEqual(1000);
  });

  it('cancels during an inherited pacing slot without a request or receipt; fresh review can proceed', async () => {
    const network = mockNetwork();
    vi.stubGlobal('fetch', network);
    await expect(validateListenBrainz(token)).resolves.toBe('alice');
    const controller = new AbortController();
    const pending = submitObservedListen(observed.id, 'alice', token, controller.signal);
    const timer = setTimeout(() => controller.abort(), 25);
    try {
      await expect(pending).rejects.toThrow();
    } finally {
      clearTimeout(timer);
    }
    expect(network).toHaveBeenCalledOnce();
    expect(await listMusicReceipts()).toEqual([]);
    expect(await submitObservedListen(observed.id, 'alice', token)).toBe('accepted');
    expect(network).toHaveBeenCalledTimes(3);
  });

  it('fails without contact after the pacing reservation cannot be written', async () => {
    const network = mockNetwork();
    vi.stubGlobal('fetch', network);
    fail.slot = true;
    await expect(submitObservedListen(observed.id, 'alice', token)).rejects.toThrow(
      'Pacing slot write failed',
    );
    expect(network).not.toHaveBeenCalled();
    expect(await listMusicReceipts()).toEqual([]);
  });

  it('fails closed if the persisted slot appears to come from a future clock', async () => {
    const network = mockNetwork();
    vi.stubGlobal('fetch', network);
    storage.set('listenbrainz-request-slot:v1', Date.now() + 120_000);
    await expect(validateListenBrainz(token)).rejects.toThrow(
      'ListenBrainz request pacing state is unavailable',
    );
    expect(network).not.toHaveBeenCalled();
  });

  it('preserves the slot across module restarts and serializes concurrent contexts', async () => {
    const starts: number[] = [];
    const network = vi.fn(async (url: string | URL, init?: RequestInit) => {
      expect(new URL(url).pathname).toBe('/1/validate-token');
      expect(new Headers(init?.headers).get('User-Agent')).toBe(expectedAgent);
      starts.push(Date.now());
      return json({ valid: true, user_name: 'alice' });
    });
    vi.stubGlobal('fetch', network);
    await expect(validateListenBrainz(token)).resolves.toBe('alice');
    const persisted = storage.get('listenbrainz-request-slot:v1');
    expect(typeof persisted).toBe('number');
    vi.resetModules();
    const restarted = await import('./listenbrainz-delivery');
    await expect(
      Promise.all([validateListenBrainz(token), restarted.validateListenBrainz(token)]),
    ).resolves.toEqual(['alice', 'alice']);
    expect(starts).toHaveLength(3);
    for (let i = 1; i < starts.length; i++)
      expect(starts[i]! - starts[i - 1]!).toBeGreaterThanOrEqual(1000);
  });

  it('discards a cleared review during the shared slot without extra validation or receipt', async () => {
    const network = mockNetwork();
    vi.stubGlobal('fetch', network);
    await expect(validateListenBrainz(token)).resolves.toBe('alice');
    const pending = submitObservedListen(observed.id, 'alice', token);
    const timer = setTimeout(() => storage.delete(MUSIC_KEY), 25);
    try {
      await expect(pending).rejects.toThrow('removed or changed');
    } finally {
      clearTimeout(timer);
    }
    expect(network).toHaveBeenCalledOnce();
    expect(await listMusicReceipts()).toEqual([]);
  });

  it('honors persisted provider cooldown after a module restart', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(1800000000000);
      const network = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(null, {
            status: 429,
            headers: { 'X-RateLimit-Reset-In': '30' },
          }),
        )
        .mockResolvedValueOnce(json({ valid: true, user_name: 'alice' }));
      vi.stubGlobal('fetch', network);
      await expect(validateListenBrainz(token)).rejects.toThrow('rate-limiting');
      expect(storage.get('listenbrainz-rate-limit:v1')).toBe(1800000030000);
      vi.resetModules();
      const restarted = await import('./listenbrainz-delivery');
      await expect(restarted.validateListenBrainz(token)).rejects.toThrow('rate-limiting');
      expect(network).toHaveBeenCalledOnce();
      vi.setSystemTime(1800000030000);
      await expect(restarted.validateListenBrainz(token)).resolves.toBe('alice');
      expect(network).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not contact the provider when cross-context locking is unavailable', async () => {
    const network = mockNetwork();
    vi.stubGlobal('fetch', network);
    vi.stubGlobal('navigator', {});
    await expect(validateListenBrainz(token)).rejects.toThrow('Cross-context submission lock');
    expect(network).not.toHaveBeenCalled();
  });

  it('rechecks an early pacing timer wake instead of dispatching or discarding a valid review', async () => {
    const now = 1800000000000;
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const deadline = now + 1000;
    storage.set('listenbrainz-request-slot:v1', deadline);
    const normalClock = Date.now.bind(Date);
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => {
      const time = normalClock();
      return time === deadline ? time - 1 : time;
    });
    const network = mockNetwork();
    vi.stubGlobal('fetch', network);
    const pending = validateListenBrainz(token).then(
      (name) => ({ name }),
      (error: Error) => ({ rejected: error.message }),
    );
    try {
      await vi.advanceTimersByTimeAsync(1000);
      expect(network).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await expect(pending).resolves.toEqual({ name: 'alice' });
      expect(network).toHaveBeenCalledOnce();
    } finally {
      clock.mockRestore();
      vi.useRealTimers();
    }
  });

  it('still refuses a real backwards pacing clock before any connection', async () => {
    const now = 1800000000000;
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const deadline = now + 1000;
    storage.set('listenbrainz-request-slot:v1', deadline);
    const normalClock = Date.now.bind(Date);
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => {
      const time = normalClock();
      return time === deadline ? now - 1 : time;
    });
    const network = mockNetwork();
    vi.stubGlobal('fetch', network);
    const pending = validateListenBrainz(token).then(
      () => 'dispatched',
      (error: Error) => error.message,
    );
    try {
      await vi.advanceTimersByTimeAsync(1000);
      await expect(pending).resolves.toContain('clock moved backwards');
      expect(network).not.toHaveBeenCalled();
    } finally {
      clock.mockRestore();
      vi.useRealTimers();
    }
  });

  it('blocks Chromium ListenBrainz validation, completion and presence before any credential traffic', async () => {
    vi.stubEnv('BROWSER', 'chrome');
    const network = mockNetwork();
    vi.stubGlobal('fetch', network);
    const sample = {
      videoId: observed.videoId,
      artist: observed.artist,
      title: observed.title,
      duration: observed.duration,
      paused: false,
      position: 50,
      at: Date.now(),
    };
    await expect(validateListenBrainz(token)).rejects.toThrow('Firefox');
    await expect(submitObservedListen(observed.id, 'alice', token)).rejects.toThrow('Firefox');
    await expect(publishNowPlaying(sample, 'alice', token)).rejects.toThrow('Firefox');
    expect(network).not.toHaveBeenCalled();
    expect(await listMusicReceipts()).toEqual([]);
    expect(storage.get('listenbrainz-request-slot:v1')).toBeUndefined();
    expect(storage.get(MUSIC_KEY)).toEqual({ version: 1, sessions: {}, listens: [observed] });
  });

  it('holds a different listen before account validation or a receipt until the rate limit expires', async () => {
    const next = { ...observed, id: 'separate-listen' };
    storage.set(MUSIC_KEY, { version: 1, sessions: {}, listens: [observed, next] });
    let sent = 0;
    let now = 1800000000000;
    const started = performance.now();
    const clock = vi
      .spyOn(Date, 'now')
      .mockImplementation(() => now + Math.floor(performance.now() - started));
    try {
      const network = vi.fn(async (url: string | URL, init?: RequestInit) => {
        expect(new URL(url).host).toBe('api.listenbrainz.org');
        if (init?.method !== 'POST') return json({ valid: true, user_name: 'alice' });
        if (++sent === 1)
          return new Response(JSON.stringify({ status: 'error' }), {
            status: 429,
            headers: { 'Content-Type': 'application/json', 'X-RateLimit-Reset-In': '30' },
          });
        return json({ status: 'ok' });
      });
      vi.stubGlobal('fetch', network);
      expect(await submitObservedListen(observed.id, 'alice', token)).toBe('rejected');
      await expect(submitObservedListen(next.id, 'alice', token)).rejects.toThrow(
        'ListenBrainz is rate-limiting requests',
      );
      expect(sent).toBe(1);
      expect(network).toHaveBeenCalledTimes(2);
      expect(await listMusicReceipts()).toEqual([
        expect.objectContaining({ id: observed.id, outcome: 'rejected' }),
      ]);
      now += 30000;
      expect(await submitObservedListen(next.id, 'alice', token)).toBe('accepted');
      expect(sent).toBe(2);
      await expect(submitObservedListen(observed.id, 'alice', token)).rejects.toThrow(
        'already has a delivery attempt',
      );
      expect(sent).toBe(2);
    } finally {
      clock.mockRestore();
    }
  });

  it('does not claim or POST when token validation consumes the remaining quota', async () => {
    const network = vi.fn(
      async () =>
        new Response(JSON.stringify({ valid: true, user_name: 'alice' }), {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'X-RateLimit-Remaining': '0',
            'X-RateLimit-Reset-In': '20',
          },
        }),
    );
    vi.stubGlobal('fetch', network);
    await expect(submitObservedListen(observed.id, 'alice', token)).rejects.toThrow(
      'ListenBrainz is rate-limiting requests',
    );
    expect(network).toHaveBeenCalledOnce();
    expect(await listMusicReceipts()).toEqual([]);
  });

  it('retains uncertain outcomes after lost acknowledgements, with no replay', async () => {
    const network = mockNetwork({ lost: true });
    vi.stubGlobal('fetch', network);
    expect(await submitObservedListen(observed.id, 'alice', token)).toBe('uncertain');
    await expect(submitObservedListen(observed.id, 'alice', token)).rejects.toThrow();
    expect(await sendLastfm(observed.id, key, secret, session)).toBe('uncertain');
    await expect(sendLastfm(observed.id, key, secret, session)).rejects.toThrow();
    expect(await listMusicReceipts()).toEqual([expect.objectContaining({ outcome: 'uncertain' })]);
    expect(await listLastfmReceipts()).toEqual([expect.objectContaining({ outcome: 'uncertain' })]);
    expect(network.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(2);
  });
  it('never sends if the account differs, the claim fails or the cross-context lock is absent', async () => {
    const network = mockNetwork({ account: 'other' });
    vi.stubGlobal('fetch', network);
    await expect(submitObservedListen(observed.id, 'alice', token)).rejects.toThrow();
    fail.claim = true;
    await expect(sendLastfm(observed.id, key, secret, session)).rejects.toThrow();
    vi.stubGlobal('navigator', {});
    await expect(sendLastfm(observed.id, key, secret, session)).rejects.toThrow();
    expect(network.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0);
    expect(await listMusicReceipts()).toEqual([]);
    expect(await listLastfmReceipts()).toEqual([]);
  });
});
