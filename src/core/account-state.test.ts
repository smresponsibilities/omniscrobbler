import { beforeEach, describe, expect, it, vi } from 'vitest';

const { store } = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
}));

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../test/fake-storage')).fakeStorage(store),
  },
}));

import { accountRows } from './account-state';
import type { Backend, ScrobbleEvent } from '../types';

function backend(id: string, connected: boolean): Backend {
  return {
    id,
    supports: ['movie', 'show', 'anime', 'manga', 'novel'],
    isConnected: () => Promise.resolve(connected),
    connect: () => Promise.resolve(),
    disconnect: () => Promise.resolve(),
    search: () => Promise.resolve([]),
    scrobble: () => Promise.resolve(),
  };
}

function evt(
  id: number,
  delivered: Record<string, 'ok' | 'failed'>,
  error?: string,
): ScrobbleEvent {
  return {
    id: `e${id}`,
    state: {
      connectorId: 'x',
      kind: 'movie',
      url: '',
      rawTitle: 'T',
      progress: 1,
      paused: false,
      capturedAt: id,
    },
    status: 'queued',
    attempts: 1,
    delivered,
    lastError: error,
    createdAt: id * 1000,
  };
}

beforeEach(() => store.clear());

describe('accountRows', () => {
  it('marks unconnected backends and finds no delivery time', async () => {
    const rows = await accountRows([backend('trakt', false)], []);
    expect(rows).toEqual([
      {
        id: 'trakt',
        connected: false,
        hasLocalAccountData: false,
        accountName: undefined,
        lastDeliveryAt: undefined,
        lastError: undefined,
      },
    ]);
  });

  it('derives the last successful delivery per backend from history', async () => {
    const history = [
      evt(1, { trakt: 'ok' }),
      evt(2, { trakt: 'failed' }, '500 boom'),
      evt(3, { trakt: 'ok', anilist: 'failed' }, '401 dead'),
    ];
    const rows = await accountRows([backend('trakt', true), backend('anilist', true)], history);
    const trakt = rows.find((r) => r.id === 'trakt')!;
    expect(trakt.connected).toBe(true);
    expect(trakt.lastDeliveryAt).toBe(3000); // ok at evt-3 despite the later failed attempt
    // anilist only ever failed: no lastDelivery, but the error is surfaced.
    const anilist = rows.find((r) => r.id === 'anilist')!;
    expect(anilist.lastDeliveryAt).toBeUndefined();
    expect(anilist.lastError).toBe('401 dead');
  });

  it('reads the stored account name when the adapter saved one', async () => {
    store.set('backends:trakt', { accessToken: 'x', accountName: 'sarah' });
    const rows = await accountRows([backend('trakt', true)], []);
    expect(rows[0]?.accountName).toBe('sarah');
  });

  it('distinguishes local credentials from active connection status', async () => {
    store.set('backends:trakt', { accessToken: 'expired' });
    const [row] = await accountRows([backend('trakt', false)], []);
    expect(row).toMatchObject({ connected: false, hasLocalAccountData: true });
  });
});

describe('DEF-023 account outcome contract-shape verification', () => {
  it('surfaces a newer failure even while connected after a previous success', async () => {
    const rows = await accountRows(
      [backend('trakt', true)],
      [evt(1, { trakt: 'ok' }), evt(2, { trakt: 'failed' }, 'Remote refused')],
    );
    expect(rows[0]).toMatchObject({ lastDeliveryAt: 1000, lastError: 'Remote refused' });
  });

  it('orders by timestamps rather than array position', async () => {
    const rows = await accountRows(
      [backend('trakt', true)],
      [evt(3, { trakt: 'ok' }), evt(1, { trakt: 'ok' })],
    );
    expect(rows[0]?.lastDeliveryAt).toBe(3000);
  });

  it('does not show an older uncertain failure as the latest account outcome', async () => {
    const old = evt(1, {});
    old.delivered.trakt = 'uncertain';
    const rows = await accountRows([backend('trakt', true)], [old, evt(2, { trakt: 'ok' })]);
    expect(rows[0]?.lastError).toBeUndefined();
  });

  it('shows a newer uncertain failure', async () => {
    const recent = evt(2, {});
    recent.delivered.trakt = 'uncertain';
    const rows = await accountRows([backend('trakt', true)], [evt(1, { trakt: 'ok' }), recent]);
    expect(rows[0]?.lastError).toMatch(/uncertain/i);
  });
});

it('uses per-backend outcome times rather than occurrence times for newer retries', async () => {
  const earlier = evt(1, { trakt: 'failed' }, 'Late retry failed');
  earlier.backendRetry = { trakt: { attempts: 2, outcomeAt: 5000 } };
  const later = evt(2, { trakt: 'ok' });
  later.backendRetry = { trakt: { attempts: 0, outcomeAt: 4000 } };
  const rows = await accountRows([backend('trakt', true)], [earlier, later]);
  expect(rows[0]).toMatchObject({ lastDeliveryAt: 4000, lastError: 'Late retry failed' });
});
