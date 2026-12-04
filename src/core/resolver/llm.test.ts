import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResolvedMedia } from '../../types';

const { store } = vi.hoisted(() => ({ store: new Map<string, unknown>() }));

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../../test/fake-storage')).fakeStorage(store),
  },
}));

import { LLM_CONFIDENCE_CAP, rankCandidate, loadLlmSettings, saveLlmSettings } from './llm';

const ON = {
  enabled: true,
  baseUrl: 'https://openrouter.ai/api/v1',
  apiKey: 'sk-user-key',
  model: 'stealth/ox-alpha',
};

const CANDIDATES: ResolvedMedia[] = [
  { kind: 'anime', title: 'One Piece', ids: { anilist: 21 }, confidence: 0.3, source: 'search' },
  { kind: 'anime', title: 'Two Piece', ids: { anilist: 22 }, confidence: 0.2, source: 'search' },
];

/** A fetch double that records the calls it received. */
function fakeFetch(reply: { status?: number; content?: string } | Error = {}): {
  fetch: typeof fetch;
  bodies: string[];
} {
  const bodies: string[] = [];
  const fetchImpl = (async (_url: string, init?: RequestInit) => {
    if (reply instanceof Error) throw reply;
    bodies.push(String(init?.body ?? ''));
    return {
      ok: (reply.status ?? 200) < 400,
      status: reply.status ?? 200,
      async json() {
        return { choices: [{ message: { content: reply.content ?? '' } }] };
      },
    } as unknown as Response;
  }) as unknown as typeof fetch;
  return { fetch: fetchImpl, bodies };
}

beforeEach(() => store.clear());

describe('rankCandidate', () => {
  it('makes no request at all when the feature is off', async () => {
    const { fetch, bodies } = fakeFetch({ content: '{"index":0}' });
    expect(await rankCandidate('One Piece', CANDIDATES, { fetch })).toBeUndefined();
    expect(bodies).toEqual([]);

    store.set('settings', { llm: { ...ON, enabled: false } });
    expect(await rankCandidate('One Piece', CANDIDATES, { fetch })).toBeUndefined();
    expect(bodies).toEqual([]);
  });

  it('sends only the cleaned title and the candidate titles, never a URL', async () => {
    const { fetch, bodies } = fakeFetch({ content: '{"index":0}' });
    await rankCandidate('One Piece EP 12', CANDIDATES, { config: ON, fetch });
    const body = bodies[0] ?? '';
    expect(body).toContain('One Piece EP 12');
    expect(body).toContain('Two Piece');
    expect(body).not.toContain('http');
    expect(body).not.toContain('onnectorId');
  });

  it('returns the picked candidate capped below the auto-resolve bar', async () => {
    const { fetch } = fakeFetch({ content: 'The best match is: {"index":1}' });
    const picked = await rankCandidate('Two Piece', CANDIDATES, { config: ON, fetch });
    expect(picked?.title).toBe('Two Piece');
    expect(picked?.ids.anilist).toBe(22);
    expect(picked?.confidence).toBe(LLM_CONFIDENCE_CAP);
    expect(picked?.source).toBe('llm');
    expect(LLM_CONFIDENCE_CAP).toBeLessThan(0.85);
  });

  it('always returns one of the candidates already found, never an invented one', async () => {
    const { fetch } = fakeFetch({ content: '{"index":0, "title": "A Show That Does Not Exist"}' });
    const picked = await rankCandidate('One Piece', CANDIDATES, { config: ON, fetch });
    expect(CANDIDATES.map((c) => c.title)).toContain(picked?.title);
  });

  it.each(['The answer is 1', '{"index":1.5}', '{"index":"1"}', '[1]', '1'])(
    'rejects non-contract model output %s',
    async (content) => {
      const { fetch } = fakeFetch({ content });
      expect(await rankCandidate('One Piece', CANDIDATES, { config: ON, fetch })).toBeUndefined();
    },
  );

  it('falls back to nothing when the answer is unusable', async () => {
    const cases: Array<{ status?: number; content?: string } | Error> = [
      { content: 'I do not know.' },
      { content: '{"index": 7}' },
      { content: '{"index": -3}' },
      { content: '' },
      { status: 500, content: '{"index":0}' },
      { status: 429 },
      new Error('network down'),
    ];
    for (const reply of cases) {
      const { fetch } = fakeFetch(reply);
      expect(await rankCandidate('One Piece', CANDIDATES, { config: ON, fetch })).toBeUndefined();
    }
  });

  it('does not call out when there are no candidates to rank', async () => {
    const { fetch, bodies } = fakeFetch({ content: '{"index":0}' });
    expect(await rankCandidate('One Piece', [], { config: ON, fetch })).toBeUndefined();
    expect(bodies).toEqual([]);
  });
});

describe('endpoint and key isolation', () => {
  it('migrates the legacy key before stripping it from settings', async () => {
    store.set('settings', { llm: ON, unrelated: true });
    expect(await loadLlmSettings()).toMatchObject(ON);
    expect(store.get('credentials:llm')).toMatchObject({ apiKey: ON.apiKey });
    expect(store.get('settings')).toMatchObject({ unrelated: true, llm: { model: ON.model } });
    expect((store.get('settings') as { llm: Record<string, unknown> }).llm).not.toHaveProperty(
      'apiKey',
    );
  });

  it('clears an empty key without storing it inside preferences', async () => {
    await saveLlmSettings(ON);
    await saveLlmSettings({ ...ON, apiKey: '' });
    expect(store.has('credentials:llm')).toBe(false);
    expect((await loadLlmSettings())?.apiKey).toBe('');
  });

  it.each(['http://169.254.169.254', 'http://127.0.0.1', 'http://example.com'])(
    'does not send to %s from an existing config',
    async (baseUrl) => {
      const transport = vi.fn<typeof fetch>().mockResolvedValue(new Response('{}'));
      expect(
        await rankCandidate('One Piece', CANDIDATES, {
          config: { ...ON, baseUrl },
          fetch: transport,
        }),
      ).toBeUndefined();
      expect(transport).not.toHaveBeenCalled();
    },
  );
});

describe('interrupted credential migration', () => {
  it('preserves the already-copied credential if a restart finds stale legacy settings', async () => {
    store.set('settings', { llm: ON });
    store.set('credentials:llm', { apiKey: 'newer-fixture-key', baseUrl: ON.baseUrl });
    expect((await loadLlmSettings())?.apiKey).toBe('newer-fixture-key');
    expect(store.get('credentials:llm')).toEqual({
      apiKey: 'newer-fixture-key',
      baseUrl: ON.baseUrl,
    });
    expect((store.get('settings') as { llm: Record<string, unknown> }).llm).not.toHaveProperty(
      'apiKey',
    );
  });

  it('does not return a credential bound to a different endpoint', async () => {
    store.set('settings', { llm: ON });
    store.set('credentials:llm', {
      apiKey: 'newer-fixture-key',
      baseUrl: 'https://other.example/v1',
    });
    expect((await loadLlmSettings())?.apiKey).toBe('');
  });

  it('rejects an invalid save without overwriting a working credential', async () => {
    await saveLlmSettings(ON);
    const before = structuredClone(Object.fromEntries(store));
    await expect(saveLlmSettings({ ...ON, baseUrl: 'http://example.com' })).rejects.toThrow();
    expect(Object.fromEntries(store)).toEqual(before);
  });
});
