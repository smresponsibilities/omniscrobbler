import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

const { store } = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
}));

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../test/fake-storage')).fakeStorage(store),
  },
}));

import { createWebhook, saveWebhookConfig } from './webhook';
import type { ScrobbleEvent } from '../types';

function makeEvent(id: string): ScrobbleEvent {
  return {
    id,
    state: {
      connectorId: 'generic-video',
      kind: 'movie',
      url: 'https://example.com',
      rawTitle: 'Some Movie',
      progress: 1,
      paused: false,
      capturedAt: 1,
    },
    status: 'queued',
    attempts: 0,
    delivered: {},
    createdAt: 1,
    resolved: {
      kind: 'movie',
      title: 'Some Movie',
      ids: { tmdb: 123 },
      confidence: 1,
      source: 'cache',
    },
  };
}

let server: Awaited<ReturnType<typeof startServer>> | undefined;

/** The first request the test server recorded. Missing means the backend never sent one. */
function firstRequest(): { body: unknown; headers: Record<string, string> } {
  const req = server?.requests[0];
  if (!req) throw new Error('expected the webhook server to have received a request');
  return req;
}

beforeEach(async () => {
  store.clear();
  server = await startServer();
});

afterEach(() => {
  server?.stop();
});

function startServer() {
  const requests: Array<{ body: unknown; headers: Record<string, string> }> = [];
  let status = 200;
  const srv = new Server((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      requests.push({
        body: body ? JSON.parse(body) : null,
        headers: req.headers as Record<string, string>,
      });
    });
  });
  return new Promise<{
    url: string;
    requests: typeof requests;
    setStatus: (s: number) => void;
    stop: () => void;
  }>((resolve) => {
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as AddressInfo;
      resolve({
        url: `http://127.0.0.1:${port}`,
        requests,
        setStatus: (s) => (status = s),
        stop: () => srv.close(),
      });
    });
  });
}

describe('webhook backend', () => {
  it('is not connected until a URL is configured', async () => {
    const webhook = createWebhook();
    expect(await webhook.isConnected()).toBe(false);
  });

  it('POSTs the versioned event envelope including its idempotent id', async () => {
    store.set('backends:webhook', { url: server!.url, allowLocalNetwork: true });
    const webhook = createWebhook();
    await webhook.scrobble(makeEvent('evt-1'));
    expect(server!.requests).toHaveLength(1);
    const req = firstRequest();
    expect(req.headers['content-type']).toBe('application/json');
    expect(req.headers['idempotency-key']).toBe('evt-1');
    expect(req.body).toMatchObject({ schemaVersion: 1, id: 'evt-1', state: { kind: 'movie' } });
  });

  it('sends user-supplied custom headers', async () => {
    store.set('backends:webhook', {
      url: server!.url,
      allowLocalNetwork: true,
      headers: { 'X-Custom': 'abc', Authorization: 'Bearer tok' },
    });
    const webhook = createWebhook();
    await webhook.scrobble(makeEvent('evt-2'));
    const req = firstRequest();
    expect(req.headers['x-custom']).toBe('abc');
    expect(req.headers.authorization).toBe('Bearer tok');
  });

  it('rejects a 500 response for uncertain-delivery classification', async () => {
    store.set('backends:webhook', { url: server!.url, allowLocalNetwork: true });
    server!.setStatus(500);
    const webhook = createWebhook();
    await expect(webhook.scrobble(makeEvent('evt-3'))).rejects.toMatchObject({
      status: 500,
    });
  });
});

it('blocks a legacy localhost config without explicit opt-in', async () => {
  store.set('backends:webhook', { url: server!.url });
  await expect(createWebhook().scrobble(makeEvent('blocked'))).rejects.toThrow();
  expect(server!.requests).toHaveLength(0);
});

it('rejects unsafe saved webhook URLs before changing configuration', async () => {
  const original = { url: 'https://example.com/hook' };
  store.set('backends:webhook', original);
  await expect(saveWebhookConfig({ url: 'http://example.com/hook' })).rejects.toThrow();
  expect(store.get('backends:webhook')).toEqual(original);
});

describe('DEF-022 webhook contract-shape verification (mocked transport)', () => {
  it('uses a versioned allowlisted payload with a stable idempotency header', async () => {
    store.set('backends:webhook', { url: 'https://example.com/hook' });
    const e = makeEvent('evt-private');
    e.state.url = 'https://example.com/watch?token=private#secret';
    e.lastError = 'private internal error';
    const transport = vi.fn(
      async (_url: string | URL, _init?: RequestInit) => new Response('{}', { status: 200 }),
    );
    await createWebhook({ fetchImpl: transport }).scrobble(e);
    const init = transport.mock.calls[0]?.[1];
    expect(new Headers(init?.headers).get('idempotency-key')).toBe(e.id);
    expect(JSON.parse(String(init?.body))).toMatchObject({
      schemaVersion: 1,
      id: e.id,
      state: { url: 'https://example.com/watch' },
    });
    expect(String(init?.body)).not.toMatch(/token=|#secret|private internal error/);
  });

  it('prevents reserved header overrides regardless of case', async () => {
    store.set('backends:webhook', {
      url: 'https://example.com/hook',
      headers: { 'content-type': 'text/plain', 'IDEMPOTENCY-KEY': 'wrong', 'X-Custom': 'fixture' },
    });
    const transport = vi.fn(
      async (_url: string | URL, _init?: RequestInit) => new Response('{}', { status: 200 }),
    );
    await createWebhook({ fetchImpl: transport }).scrobble(makeEvent('evt-reserved'));
    const headers = new Headers(transport.mock.calls[0]?.[1]?.headers);
    expect(headers.get('content-type')).toBe('application/json');
    expect(headers.get('idempotency-key')).toBe('evt-reserved');
    expect(headers.get('x-custom')).toBe('fixture');
  });

  it('propagates Retry-After on 429', async () => {
    store.set('backends:webhook', { url: 'https://example.com/hook' });
    const transport = vi.fn(
      async () => new Response('{}', { status: 429, headers: { 'Retry-After': '120' } }),
    );
    await expect(
      createWebhook({ fetchImpl: transport }).scrobble(makeEvent('evt-throttle')),
    ).rejects.toMatchObject({
      status: 429,
      retryAfter: 120,
    });
  });
});

describe('DEF-022 webhook HTTP-date throttling (contract-shape verification)', () => {
  it('propagates an HTTP-date Retry-After as seconds', async () => {
    store.set('backends:webhook', { url: 'https://example.com/hook' });
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    try {
      const transport = vi.fn(
        async () =>
          new Response('{}', {
            status: 429,
            headers: { 'Retry-After': new Date(now + 120_000).toUTCString() },
          }),
      );
      await expect(
        createWebhook({ fetchImpl: transport }).scrobble(makeEvent('evt-date-throttle')),
      ).rejects.toMatchObject({ status: 429, retryAfter: 120 });
    } finally {
      clock.mockRestore();
    }
  });
});
