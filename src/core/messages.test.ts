import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MediaState, ScrobbleEvent } from '../types';

const { store } = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        async get(key: string) {
          return store.has(key) ? { [key]: store.get(key) } : {};
        },
        async set(entries: Record<string, unknown>) {
          for (const [key, value] of Object.entries(entries)) {
            store.set(key, value);
          }
        },
        async remove(key: string) {
          store.delete(key);
        },
      },
    },
  },
}));

import { handleHeartbeat } from './messages';

let clock = 0;

function beat(overrides: Partial<MediaState> = {}): MediaState {
  clock += 10_000;
  return {
    connectorId: 'generic-video',
    kind: 'movie',
    url: 'https://example.com/watch',
    rawTitle: 'Some Movie',
    progress: 0.1,
    paused: false,
    duration: 1200,
    capturedAt: clock,
    ...overrides,
  };
}

async function history(): Promise<ScrobbleEvent[]> {
  return (store.get('history') as ScrobbleEvent[] | undefined) ?? [];
}

beforeEach(() => {
  store.clear();
});

describe('handleHeartbeat', () => {
  it('opens a session and records nothing before the threshold', async () => {
    expect(await handleHeartbeat(beat())).toEqual([]);
    await handleHeartbeat(beat({ progress: 0.5 }));
    expect(await history()).toEqual([]);
  });

  it('appends exactly one event to history at the scrobble threshold', async () => {
    await handleHeartbeat(beat({ progress: 0.5 }));
    const events = await handleHeartbeat(beat({ progress: 0.85 }));
    expect(events).toHaveLength(1);
    expect(events[0].status).toBe('pending');
    expect((await history()).map((e) => e.id)).toEqual([events[0].id]);
    // further beats on the same session never duplicate it
    await handleHeartbeat(beat({ progress: 0.9 }));
    expect(await history()).toHaveLength(1);
  });

  it('resumes the persisted session after a worker restart', async () => {
    // First worker life: watch halfway.
    await handleHeartbeat(beat({ progress: 0.4 }));
    // Worker dies; module state is gone, but the session lives in storage.
    vi.resetModules();
    const resumed = await import('./messages');
    const events = await resumed.handleHeartbeat(beat({ progress: 0.9 }));
    expect(events).toHaveLength(1);
    expect(await history()).toHaveLength(1);
  });

  it('drops a paused heartbeat from a different tab instead of deleting its session', async () => {
    await handleHeartbeat(beat({ progress: 0.4 }));
    const pausedOtherTab = beat({
      url: 'https://other.com/watch',
      rawTitle: 'Other Thing',
      paused: true,
      progress: 0.7,
    });
    expect(await handleHeartbeat(pausedOtherTab)).toEqual([]);
    // The original session is untouched: finishing it still scrobbles once.
    const events = await handleHeartbeat(beat({ progress: 0.85 }));
    expect(events).toHaveLength(1);
    expect(events[0].state.rawTitle).toBe('Some Movie');
  });

  it('lets a playing heartbeat from another tab take over the session', async () => {
    await handleHeartbeat(beat({ progress: 0.4 }));
    const otherTab = beat({
      url: 'https://other.com/watch',
      rawTitle: 'Other Thing',
      progress: 0.3,
    });
    expect(await handleHeartbeat(otherTab)).toEqual([]);
    const events = await handleHeartbeat(
      beat({ url: 'https://other.com/watch', rawTitle: 'Other Thing', progress: 0.85 }),
    );
    expect(events).toHaveLength(1);
    expect(events[0].state.rawTitle).toBe('Other Thing');
  });
});
