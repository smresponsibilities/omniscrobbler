import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BACKGROUND_MUSIC_KEY,
  backgroundMusicStatus,
  revokeBackgroundMusic,
  startBackgroundMusic,
  stopBackgroundMusic,
  tickBackgroundMusic,
  withForegroundMusic,
} from './music-background';
import type { ObservedListen } from './music-observation';

const f = vi.hoisted(() => ({
  values: new Map<string, unknown>(),
  locks: new Map<string, Promise<void>>(),
  modes: new Set<string>(),
  rows: [] as ObservedListen[],
  capture: true,
  host: true,
  consent: true,
  now: 100000,
  consentDelay: 0,
  validate: vi.fn(async () => 'Alice'),
  send: vi.fn(
    async (
      _id: string,
      _account: string,
      _token: string,
      _signal?: AbortSignal,
      guard?: () => Promise<void>,
    ) => {
      await guard?.();
      return 'accepted' as const;
    },
  ),
  restrict: vi.fn(async () => {}),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    permissions: { contains: async () => f.host },
    storage: {
      session: {
        get: async (key: string) => ({ [key]: f.values.get(key) }),
        set: async (values: Record<string, unknown>) => {
          for (const [key, value] of Object.entries(values))
            f.values.set(key, structuredClone(value));
        },
        remove: async (key: string) => {
          f.values.delete(key);
        },
        setAccessLevel: f.restrict,
      },
    },
  },
}));
vi.mock('./storage', () => ({
  get: async () => ({ musicCapture: f.capture }),
  withStorageLock: (key: string, work: () => Promise<void>) => {
    const next = (f.locks.get(key) ?? Promise.resolve()).then(work);
    f.locks.set(
      key,
      next.catch(() => {}),
    );
    return next;
  },
}));
vi.mock('./data-consent', () => ({
  hasDataConsent: async () => {
    f.now += f.consentDelay;
    f.consentDelay = 0;
    return f.consent;
  },
}));
vi.mock('./music-capture', () => ({ listObservedListens: async () => f.rows }));
vi.mock('./listenbrainz-delivery', () => ({
  LISTENBRAINZ_ORIGIN: 'https://api.listenbrainz.org/*',
  listMusicReceipts: async () => [],
  submitObservedListen: f.send,
  validateListenBrainz: f.validate,
}));
vi.mock('./lastfm-delivery', () => ({
  LASTFM_ORIGIN: 'https://ws.audioscrobbler.com/*',
  listLastfmReceipts: async () => [],
  sendLastfm: vi.fn(),
}));

const auth = { provider: 'listenbrainz', account: 'Alice', token: 'a'.repeat(32) } as const;
const key = BACKGROUND_MUSIC_KEY + ':listenbrainz';
function qualify() {
  f.now += 1000;
  f.rows.push({
    id: 'listen',
    listenedAt: f.now,
    videoId: 'abcdefghijk',
    title: 'Track',
    artist: 'Artist',
    duration: 100,
    observedSeconds: 50,
  });
}
beforeEach(() => {
  vi.stubEnv('BROWSER', 'firefox');
  f.values.clear();
  f.locks.clear();
  f.modes.clear();
  f.rows.length = 0;
  f.capture = f.host = f.consent = true;
  f.now = 100000;
  f.consentDelay = 0;
  vi.clearAllMocks();
  f.validate.mockResolvedValue('Alice');
  vi.stubGlobal('navigator', {
    locks: {
      request: async (
        key: string,
        options: { ifAvailable: boolean },
        work: (lock: object | null) => Promise<unknown>,
      ) => {
        expect(options.ifAvailable).toBe(true);
        if (f.modes.has(key)) return work(null);
        f.modes.add(key);
        try {
          return await work({});
        } finally {
          f.modes.delete(key);
        }
      },
    },
  });
  vi.spyOn(Date, 'now').mockImplementation(() => f.now);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('background music authorization lifecycle (mocked browser)', () => {
  it('clears a legacy Chromium session and refuses new ListenBrainz authorization', async () => {
    vi.stubEnv('BROWSER', 'chrome');
    f.values.set(key, { ...auth, started: f.now, last: f.now, attempts: 0 });
    qualify();
    await tickBackgroundMusic();
    expect(f.send).not.toHaveBeenCalled();
    expect(f.values.has(key)).toBe(false);
    await expect(startBackgroundMusic(auth)).rejects.toThrow('Firefox');
    expect(f.validate).not.toHaveBeenCalled();
    expect(f.values.has(key)).toBe(false);
  });

  it('keeps credentials out of status and serializes competing authorizations', async () => {
    const result = await Promise.allSettled([
      startBackgroundMusic(auth),
      startBackgroundMusic(auth),
    ]);
    expect(result.map((item) => item.status)).toEqual(['fulfilled', 'rejected']);
    expect(f.restrict).toHaveBeenCalledWith({ accessLevel: 'TRUSTED_CONTEXTS' });
    expect(await backgroundMusicStatus('listenbrainz')).toEqual({
      account: 'Alice',
      started: f.now,
      attempts: 0,
      pending: false,
    });
    expect(f.values.get(key)).toMatchObject({ token: auth.token });
    await stopBackgroundMusic('listenbrainz');
    expect(f.values.size).toBe(0);
  });

  it('revokes idle authorization on missing host, consent or capture permission', async () => {
    for (const grant of ['host', 'consent', 'capture'] as const) {
      await startBackgroundMusic(auth);
      f[grant] = false;
      await tickBackgroundMusic();
      expect(f.values.has(key)).toBe(false);
      f[grant] = true;
    }
    expect(f.send).not.toHaveBeenCalled();
  });

  it('clears malformed, expired and interrupted sessions without dispatch', async () => {
    await startBackgroundMusic(auth);
    const original = f.values.get(key) as Record<string, unknown>;
    for (const patch of [{ token: null }, { pending: 'claimed' }, { started: 0, last: 0 }]) {
      f.values.set(key, { ...original, ...patch });
      if (patch.started === 0) f.now = 8 * 3600000;
      await tickBackgroundMusic();
      expect(f.values.has(key)).toBe(false);
    }
    expect(f.send).not.toHaveBeenCalled();
  });

  it('stops a pending step before the provider dispatch guard', async () => {
    await startBackgroundMusic(auth);
    qualify();
    let resume!: () => void;
    let dispatched = false;
    f.send.mockImplementationOnce(async (_id, _account, _token, _signal, guard) => {
      await new Promise<void>((resolve) => (resume = resolve));
      await guard?.();
      dispatched = true;
      return 'accepted';
    });
    const tick = tickBackgroundMusic();
    await vi.waitFor(() => expect(resume).toBeDefined());
    const stop = stopBackgroundMusic('listenbrainz');
    await vi.waitFor(() => expect(f.values.get(key + ':stop')).toBe(true));
    resume();
    await Promise.all([tick, stop]);
    expect(dispatched).toBe(false);
    expect(f.values.has(key)).toBe(false);
    await tickBackgroundMusic();
    expect(f.send).toHaveBeenCalledTimes(1);
  });

  it('rejects expiry reached while waiting for the final permission check', async () => {
    await startBackgroundMusic(auth);
    qualify();
    let dispatched = false;
    f.send.mockImplementationOnce(async (_id, _account, _token, _signal, guard) => {
      f.consentDelay = 8 * 3600000;
      await guard?.();
      dispatched = true;
      return 'accepted';
    });
    await tickBackgroundMusic();
    expect(dispatched).toBe(false);
    expect(await backgroundMusicStatus('listenbrainz')).toBeUndefined();
  });

  it('paces the next background attempt from the previous completion', async () => {
    await startBackgroundMusic(auth);
    qualify();
    f.send.mockImplementationOnce(async (_id, _account, _token, _signal, guard) => {
      await guard?.();
      f.now += 20000;
      return 'accepted';
    });
    await tickBackgroundMusic();
    f.rows[0] = { ...f.rows[0]!, id: 'second', listenedAt: f.now };
    await tickBackgroundMusic();
    expect(f.send).toHaveBeenCalledTimes(1);
    f.now += 15000;
    await tickBackgroundMusic();
    expect(f.send).toHaveBeenCalledTimes(2);
  });

  it('revokes both destinations when capture or permissions are removed', async () => {
    await startBackgroundMusic(auth);
    await startBackgroundMusic({
      provider: 'lastfm',
      account: 'Bob',
      apiKey: 'b'.repeat(32),
      secret: 'c'.repeat(32),
      session: { name: 'Bob', key: 'd'.repeat(32) },
    });
    await revokeBackgroundMusic();
    expect(f.values.size).toBe(0);
  });

  it('excludes manual and view work while background authorization exists', async () => {
    await startBackgroundMusic(auth);
    const work = vi.fn(async () => 'done');
    await expect(withForegroundMusic('listenbrainz', work)).rejects.toThrow('background');
    expect(work).not.toHaveBeenCalled();
    await stopBackgroundMusic('listenbrainz');
    await expect(withForegroundMusic('listenbrainz', work)).resolves.toBe('done');
  });

  it('rejects concurrent modes rather than deferring authorization until a view closes', async () => {
    let finish!: () => void;
    const view = withForegroundMusic(
      'listenbrainz',
      () => new Promise<void>((resolve) => (finish = resolve)),
    );
    await vi.waitFor(() => expect(finish).toBeDefined());
    await expect(startBackgroundMusic(auth)).rejects.toThrow('Another music delivery mode');
    await expect(withForegroundMusic('listenbrainz', async () => {})).rejects.toThrow(
      'Another music delivery mode',
    );
    await expect(withForegroundMusic('lastfm', async () => 'independent')).resolves.toBe(
      'independent',
    );
    finish();
    await view;
    await startBackgroundMusic(auth);
    expect(f.values.has(key)).toBe(true);
  });

  it('keeps an interrupted stop fail-closed and exposes a recovery action', async () => {
    await startBackgroundMusic(auth);
    f.values.set(key + ':stop', true);
    await tickBackgroundMusic();
    expect(f.values.has(key)).toBe(false);
    expect(f.values.get(key + ':stop')).toBe(true);
    expect(await backgroundMusicStatus('listenbrainz')).toMatchObject({ stopping: true });
    const work = vi.fn(async () => {});
    await expect(withForegroundMusic('listenbrainz', work)).rejects.toThrow('background');
    expect(work).not.toHaveBeenCalled();
    await stopBackgroundMusic('listenbrainz');
    expect(await backgroundMusicStatus('listenbrainz')).toBeUndefined();
    await startBackgroundMusic(auth);
    expect(f.values.has(key)).toBe(true);
  });

  it('refuses changed accounts without storing authorization', async () => {
    f.validate.mockResolvedValueOnce('Different');
    await expect(startBackgroundMusic(auth)).rejects.toThrow('Account changed.');
    expect(f.values.size).toBe(0);
  });
});
