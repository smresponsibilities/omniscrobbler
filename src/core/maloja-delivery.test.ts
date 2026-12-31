import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  listMalojaReceipts,
  malojaEndpoint,
  MALOJA_RECEIPTS,
  sendReviewedMalojaListen,
} from './maloja-delivery';
import type { ObservedListen } from './music-observation';

const fixtures = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
  allowedHost: vi.fn(),
  allowedData: vi.fn(),
  checkRow: vi.fn(),
  post: vi.fn(),
  chain: Promise.resolve() as Promise<unknown>,
}));
vi.mock('wxt/browser', () => ({ browser: { permissions: { contains: fixtures.allowedHost } } }));
vi.mock('./data-consent', () => ({
  hasDataConsent: fixtures.allowedData,
  consentFetch: () => ({ json: fixtures.post }),
}));
vi.mock('./music-capture', () => ({ requireObservedListen: fixtures.checkRow }));
vi.mock('./storage', () => ({
  get: async (key: string) => fixtures.store.get(key),
  update: async (key: string, apply: (previous: unknown) => unknown) => {
    fixtures.store.set(key, apply(fixtures.store.get(key)));
  },
  withStorageLock: (_: string, use: () => Promise<unknown>) => {
    const wait = fixtures.chain.then(use);
    fixtures.chain = wait.catch(() => {});
    return wait;
  },
}));
const listen: ObservedListen = {
  id: 'occurrence',
  videoId: 'NeverExport',
  title: '雨',
  artist: 'Jyoti',
  listenedAt: Date.UTC(2024, 0, 1) + 123,
  duration: 99.9,
  observedSeconds: 51,
};
const token = 'mock-token-only';
const send = (
  patch: Partial<ObservedListen> = {},
  keep = () => true,
  signal = new AbortController().signal,
) =>
  sendReviewedMalojaListen(
    { server: 'http://127.0.0.1:42010', row: { ...listen, ...patch } },
    token,
    signal,
    keep,
  );

describe('single explicit self-hosted music delivery, mock transport only', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal('navigator', { locks: { request: vi.fn() } });
    fixtures.store.clear();
    fixtures.chain = Promise.resolve();
    fixtures.allowedHost.mockResolvedValue(true);
    fixtures.allowedData.mockResolvedValue(true);
    fixtures.checkRow.mockResolvedValue(undefined);
    fixtures.post.mockResolvedValue({
      response: { ok: true, status: 200 },
      body: { status: 'success' },
    });
  });
  it('binds exact URL and router, sends only selected fields, and stores a sanitized receipt', async () => {
    await expect(send()).resolves.toBe('accepted');
    expect(fixtures.allowedHost).toHaveBeenCalledWith({ origins: ['http://127.0.0.1/*'] });
    expect(fixtures.allowedData).toHaveBeenCalledWith('tracker');
    expect(fixtures.checkRow).toHaveBeenCalledWith(listen);
    const [url, init] = fixtures.post.mock.calls[0]!;
    expect(url).toBe('http://127.0.0.1:42010/apis/mlj_1/newscrobble');
    expect(init).toMatchObject({
      method: 'POST',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    });
    expect(JSON.parse(init.body)).toEqual({
      key: token,
      artists: ['Jyoti'],
      title: '雨',
      duration: 51,
      length: 99,
      time: 1704067200,
    });
    expect([...fixtures.store.keys()]).toEqual([MALOJA_RECEIPTS]);
    expect(await listMalojaReceipts()).toEqual([
      { id: listen.id, outcome: 'accepted', at: expect.any(Number) },
    ]);
    expect(JSON.stringify([...fixtures.store])).not.toMatch(
      /mock-token|Jyoti|127\.0\.0\.1|NeverExport/,
    );
  });
  it('uses exact Koito endpoint and header, without persisting credentials or resending', async () => {
    fixtures.post.mockResolvedValueOnce({
      response: { ok: true, status: 200 },
      body: { status: 'ok' },
    });
    const dispatch = () =>
      sendReviewedMalojaListen(
        { server: 'http://127.0.0.1:42010', row: listen },
        token,
        new AbortController().signal,
        () => true,
        'koito',
      );
    await expect(dispatch()).resolves.toBe('accepted');
    const [url, init] = fixtures.post.mock.calls[0]!;
    expect(url).toBe('http://127.0.0.1:42010/apis/listenbrainz/1/submit-listens');
    expect(init.headers.get('Authorization')).toBe('Token ' + token);
    expect(init.body).not.toContain(token);
    expect(await listMalojaReceipts()).toEqual([]);
    expect(await listMalojaReceipts('koito')).toEqual([
      { id: listen.id, outcome: 'accepted', at: expect.any(Number) },
    ]);
    await expect(dispatch()).rejects.toThrow(/already attempted/);
    expect(fixtures.post).toHaveBeenCalledTimes(1);
  });
  it.each([
    ['host', () => fixtures.allowedHost.mockResolvedValue(false)],
    ['data', () => fixtures.allowedData.mockResolvedValue(false)],
    ['storage occurrence', () => fixtures.checkRow.mockRejectedValue(new Error('Changed'))],
  ])('refuses absent %s before sending or creating a receipt', async (_, deny) => {
    deny();
    await expect(send()).rejects.toThrow();
    expect(fixtures.post).not.toHaveBeenCalled();
    expect(await listMalojaReceipts()).toEqual([]);
  });
  it('refuses changed review, cancellation and non-music/insufficient evidence', async () => {
    const abort = new AbortController();
    abort.abort();
    await expect(send({}, () => false)).rejects.toThrow(/Review/);
    await expect(send({}, () => true, abort.signal)).rejects.toThrow();
    await expect(send({ observedSeconds: 49 })).rejects.toThrow(/qualified/);
    await expect(
      sendReviewedMalojaListen(
        {
          server: 'https://example.org',
          row: { category: 'podcast' } as unknown as ObservedListen,
        },
        token,
        new AbortController().signal,
        () => true,
      ),
    ).rejects.toThrow(/qualified/);
    expect(fixtures.post).not.toHaveBeenCalled();
  });
  it('does not dispatch after a permission is revoked while the attempt is reserved', async () => {
    fixtures.allowedHost.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await expect(send()).resolves.toBe('uncertain');
    expect(fixtures.post).not.toHaveBeenCalled();
    await expect(send()).rejects.toThrow(/already attempted/);
  });
  it('serializes competing tabs and never retries a lost acknowledgement', async () => {
    fixtures.post.mockRejectedValue(new Error('Do not disclose raw text: ' + token));
    const result = await Promise.allSettled([send(), send()]);
    expect(result[0]).toEqual({ status: 'fulfilled', value: 'uncertain' });
    expect(result[1]).toMatchObject({ status: 'rejected' });
    expect(fixtures.post).toHaveBeenCalledTimes(1);
    expect((await listMalojaReceipts())[0]?.outcome).toBe('uncertain');
  });
  it('distinguishes rejected credentials from an unconfirmed status, without exposing a response body', async () => {
    fixtures.post.mockResolvedValueOnce({
      response: { ok: false, status: 403 },
      body: { desc: token },
    });
    await expect(send()).resolves.toBe('rejected');
    fixtures.post.mockResolvedValueOnce({
      response: { ok: true, status: 200 },
      body: { status: 'ok', desc: token },
    });
    await expect(send({ id: 'second' })).resolves.toBe('uncertain');
    expect(JSON.stringify(await listMalojaReceipts())).not.toContain(token);
  });
  it('refuses unavailable cross-tab serialization', async () => {
    vi.stubGlobal('navigator', {});
    await expect(send()).rejects.toThrow(/lock/);
    expect(fixtures.post).not.toHaveBeenCalled();
  });
  it.each([
    'http://remote.invalid',
    'http://127.1:5',
    'http://2130706433',
    'http://192.168.1.10',
    'http://127.0.0.1:1@outside.invalid',
    'https://example.org/path',
    'https://example.org/?token=x',
    'https://example.org/#secret',
    'https://169.254.169.254',
    'file:///tmp/x',
    'https://host.invalid/a/..',
    'http://127.0.0.1\\@outside.invalid',
  ])('rejects unreviewable server %j', (server) => {
    expect(() => malojaEndpoint(server)).toThrow();
  });
  it('sets exact HTTPS domain/port and fixed native API path', () => {
    expect(malojaEndpoint(' https://music.example.org:4430/ ')).toEqual({
      base: 'https://music.example.org:4430',
      permission: 'https://music.example.org/*',
      url: 'https://music.example.org:4430/apis/mlj_1/newscrobble',
    });
  });
});
