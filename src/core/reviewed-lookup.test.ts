import { beforeEach, describe, expect, it, vi } from 'vitest';

const { store, hasConsent } = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
  hasConsent: vi.fn(async () => true),
}));
vi.mock('wxt/browser', async () => ({
  browser: { storage: (await import('../test/fake-storage')).fakeStorage(store) },
}));
vi.mock('./data-consent', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./data-consent')>()),
  hasDataConsent: hasConsent,
}));

import { searchReviewedCandidates } from './reviewed-lookup';
import { SITE_POLICY_KEY } from './site-policy';
import type { Backend, ResolvedMedia, ScrobbleEvent } from '../types';

const origin = 'https://fixture.invalid';
const event: ScrobbleEvent = {
  id: 'fixture',
  createdAt: 100,
  status: 'needs-confirmation',
  attempts: 0,
  delivered: {},
  state: {
    connectorId: 'generic-video',
    kind: 'movie',
    url: origin + '/movie',
    rawTitle: 'A synthetic fixture',
    progress: 1,
    paused: false,
    capturedAt: 100,
  },
};
const match: ResolvedMedia = {
  title: 'Synthetic match',
  kind: 'movie',
  ids: { imdb: 'tt00123' },
  confidence: 0.8,
  source: 'search',
};
function backend(id: string) {
  return {
    id,
    supports: ['movie'] as Backend['supports'],
    isConnected: vi.fn(async () => true),
    search: vi.fn<Backend['search']>(async () => []),
    connect: vi.fn(async () => {}),
    disconnect: vi.fn(async () => {}),
    scrobble: vi.fn(async () => {}),
  };
}
beforeEach(() => {
  store.clear();
  store.set('history', [event]);
  hasConsent.mockReset().mockResolvedValue(true);
});

describe('reviewed popup catalog search', () => {
  it('rechecks Local only after a failed provider but permits fresh reviewed searches', async () => {
    const a = backend('trakt');
    const b = backend('simkl');
    a.search.mockImplementationOnce(async () => {
      store.set(SITE_POLICY_KEY, [{ origin, destinations: [] }]);
      throw new Error('Synthetic transport failure');
    });
    await expect(searchReviewedCandidates(event, 'fixture', [a, b], () => true)).resolves.toEqual(
      [],
    );
    expect(a.search).toHaveBeenCalledOnce();
    expect(b.search).not.toHaveBeenCalled();
    store.delete(SITE_POLICY_KEY);
    b.search.mockResolvedValue([match]);
    await expect(searchReviewedCandidates(event, 'fixture', [a, b], () => true)).resolves.toEqual([
      match,
    ]);
    expect(b.search).toHaveBeenCalledOnce();
  });

  it('drops a returned choice when the pending occurrence or its reviewing context goes away', async () => {
    const a = backend('trakt');
    const b = backend('simkl');
    let ownsView = true;
    a.search.mockImplementation(async () => {
      ownsView = false;
      store.set('history', [{ ...event, state: { ...event.state, rawTitle: 'A newer title' } }]);
      return [match];
    });
    await expect(
      searchReviewedCandidates(event, 'fixture', [a, b], () => ownsView),
    ).resolves.toEqual([]);
    expect(b.search).not.toHaveBeenCalled();
  });

  it('does not use connection probes or metadata lookup for blocked titles or denied data consent', async () => {
    const a = backend('trakt');
    store.set('settings', { blocklist: { titles: ['synthetic fixture'] } });
    await expect(searchReviewedCandidates(event, 'fixture', [a], () => true)).resolves.toEqual([]);
    expect(a.isConnected).not.toHaveBeenCalled();
    store.delete('settings');
    hasConsent.mockResolvedValue(false);
    await expect(searchReviewedCandidates(event, 'fixture', [a], () => true)).resolves.toEqual([]);
    expect(a.search).not.toHaveBeenCalled();
  });
});
