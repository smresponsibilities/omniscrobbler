import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MediaState } from '../types';

type Listener = (message: unknown, sender: unknown, respond: (value: unknown) => void) => unknown;

const { heartbeat, drain, reconcile, removed, listener } = vi.hoisted(() => ({
  heartbeat: vi.fn(async (_state: unknown, _deps: unknown) => []),
  drain: vi.fn(async () => {}),
  reconcile: vi.fn(async () => {}),
  removed: vi.fn((_callback: (permissions: { origins?: string[] }) => unknown) => {}),
  listener: vi.fn((_callback: Listener) => {}),
}));

vi.mock('./messages', () => ({
  handleHeartbeat: heartbeat,
  resumePendingCaptures: async () => {},
}));
vi.mock('./tracker', () => ({ migrateSessions: async () => {} }));
vi.mock('./site-registration', () => ({
  reconcileSiteRegistrations: reconcile,
  isTrackingAllowed: async () => true,
  logRegisteredSites: async () => {},
}));
vi.mock('./community-connector-repository', () => ({ purgeCommunityRepository: async () => {} }));
vi.mock('../backends', () => ({ connectedBackends: async () => [] }));
vi.mock('./queue', () => ({
  cancelEvent: async () => true,
  queuedEvents: async () => [],
  drain: async () => {},
}));
vi.mock('./drain-scheduler', () => ({ drainWhenOnlineOrAlarm: drain }));
vi.mock('./storage', () => ({
  withStorageLock: async (_key: string, callback: () => Promise<void>) => callback(),
  get: async () => undefined,
}));

const state: MediaState = {
  connectorId: 'fixture',
  kind: 'movie',
  rawTitle: 'Fixture Film',
  url: 'https://example.com/watch',
  progress: 0.5,
  duration: 100,
  position: 50,
  paused: false,
  capturedAt: 1000,
};

const sender = { id: 'fixture-extension', tab: { id: 11, url: state.url } };

let rawReceive: Listener;
let receive: (message: unknown, sender: unknown) => Promise<unknown>;

beforeEach(async () => {
  vi.resetModules();
  heartbeat.mockClear();
  drain.mockClear();
  reconcile.mockClear();
  removed.mockClear();
  listener.mockClear();
  vi.stubGlobal('defineBackground', (start: () => void) => {
    start();
    return {};
  });
  vi.stubGlobal('self', { addEventListener: vi.fn() });
  vi.stubGlobal('browser', {
    runtime: {
      id: 'fixture-extension',
      getURL: (path: string) => new URL(path, 'chrome-extension://fixture-extension/').href,
      onMessage: { addListener: listener },
    },
    permissions: {
      onRemoved: { addListener: removed },
      contains: async () => true,
    },
    alarms: {
      create: async () => {},
      onAlarm: { addListener: vi.fn() },
    },
  });
  await import('../entrypoints/background');
  await vi.waitFor(() => expect(drain).toHaveBeenCalledTimes(1));
  rawReceive = listener.mock.calls[0]![0];
  receive = (message, sender) =>
    new Promise((resolve) => {
      if (rawReceive(message, sender, resolve) !== true) resolve(undefined);
    });
  drain.mockClear();
});

afterEach(() => vi.unstubAllGlobals());

describe('DEF-016 background message and permission boundary', () => {
  it('keeps the native message channel open and responds once with the committed event', async () => {
    const result = [{ id: 'persisted-event', status: 'queued' }];
    heartbeat.mockResolvedValueOnce(result as never[]);
    const respond = vi.fn();
    expect(rawReceive({ type: 'heartbeat', state }, sender, respond)).toBe(true);
    expect(respond).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(respond).toHaveBeenCalledExactlyOnceWith(result));
  });

  it('does not claim messages from an untrusted sender', () => {
    const respond = vi.fn();
    expect(rawReceive({ type: 'heartbeat', state }, { id: 'other' }, respond)).toBeUndefined();
    expect(respond).not.toHaveBeenCalled();
  });

  it('settles the native response once when the handler rejects', async () => {
    heartbeat.mockRejectedValueOnce(new Error('fixture failure'));
    const respond = vi.fn();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(rawReceive({ type: 'heartbeat', state }, sender, respond)).toBe(true);
      await vi.waitFor(() => expect(respond).toHaveBeenCalledExactlyOnceWith(undefined));
    } finally {
      warn.mockRestore();
    }
  });

  it('passes a same-origin content heartbeat to its tab session', async () => {
    await receive({ type: 'heartbeat', state }, sender);
    expect(heartbeat).toHaveBeenCalledWith(state, expect.objectContaining({ tabId: 11 }));
  });

  it.each([
    { id: 'fixture-extension', tab: { id: 11 } },
    { id: 'fixture-extension', tab: { id: 11, url: 'https://other.example/watch' } },
    { id: 'other-extension', tab: { id: 11, url: state.url } },
  ])('rejects an untrusted sender %j', async (invalid) => {
    await receive({ type: 'heartbeat', state }, invalid);
    expect(heartbeat).not.toHaveBeenCalled();
  });

  it.each([
    { progress: NaN },
    { progress: 2 },
    { duration: Infinity },
    { position: -1 },
    { rawTitle: 'x'.repeat(5000) },
    { kind: 'invalid' },
    { url: 'not a URL' },
  ])('rejects malformed state %j before tracker mutation', async (invalid) => {
    await receive({ type: 'heartbeat', state: { ...state, ...invalid } }, sender);
    expect(heartbeat).not.toHaveBeenCalled();
  });

  it('rejects sync-now from a tab but permits trusted extension UI', async () => {
    await receive({ type: 'sync-now' }, sender);
    expect(drain).not.toHaveBeenCalled();
    await receive(
      { type: 'sync-now' },
      { id: 'fixture-extension', url: 'chrome-extension://fixture-extension/popup.html' },
    );
    expect(drain).toHaveBeenCalledTimes(1);
  });

  it('accepts sync-now from a top-level extension Options tab', async () => {
    const respond = vi.fn();
    const url = 'chrome-extension://fixture-extension/options.html#history';
    expect(
      rawReceive(
        { type: 'sync-now' },
        { id: 'fixture-extension', url, frameId: 0, tab: { id: 12, url } },
        respond,
      ),
    ).toBe(true);
    await vi.waitFor(() => expect(respond).toHaveBeenCalledExactlyOnceWith(undefined));
    expect(drain).toHaveBeenCalledTimes(1);
  });

  it.each([
    {
      url: 'chrome-extension://fixture-extension/options.html',
      frameId: 0,
      tab: { id: 12, url: 'https://example.com/watch' },
    },
    {
      url: 'chrome-extension://fixture-extension/options.html',
      frameId: 1,
    },
    { url: 'chrome-extension://other-extension/options.html' },
    { url: 'chrome-extension://fixture-extension/other.html' },
    { url: 'https://example.com/options.html' },
  ])('rejects an untrusted UI sender %j', (source) => {
    const respond = vi.fn();
    expect(
      rawReceive({ type: 'sync-now' }, { id: 'fixture-extension', ...source }, respond),
    ).toBeUndefined();
    expect(respond).not.toHaveBeenCalled();
    expect(drain).not.toHaveBeenCalled();
  });

  it('subscribes to permission removal and reconciles registrations', async () => {
    expect(removed).toHaveBeenCalledTimes(1);
    reconcile.mockClear();
    await removed.mock.calls[0]![0]({ origins: ['https://example.com/*'] });
    expect(reconcile).toHaveBeenCalledTimes(1);
  });
});
