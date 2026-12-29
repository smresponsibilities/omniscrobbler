import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MediaState, ScrobbleEvent } from '../../types';
import type { PageToastOptions } from '../../core/page-toast';

type Witness = (
  message: unknown,
  sender: { id?: string; tab?: unknown },
  reply: (nonce: string) => void,
) => void;

const {
  captured,
  sendMessage,
  show,
  hide,
  read,
  readSettings,
  settingsListeners,
  witnessListeners,
} = vi.hoisted(() => ({
  captured: { main: undefined as (() => Promise<void>) | undefined },
  witnessListeners: new Set<Witness>(),
  readSettings: vi.fn<() => Promise<{ settings?: unknown; trackedSiteIntent?: unknown }>>(),
  settingsListeners: new Set<
    (changes: Record<string, { newValue?: unknown }>, area: string) => void
  >(),
  sendMessage: vi.fn<(message: unknown) => Promise<unknown>>(),
  show: vi.fn<(options: PageToastOptions) => void>(),
  hide: vi.fn(),
  read: vi.fn<() => MediaState | null>(),
}));

vi.hoisted(() => {
  (globalThis as unknown as Record<string, unknown>).defineContentScript = (def: {
    main: () => Promise<void>;
  }) => {
    captured.main = def.main;
  };
});

vi.mock('wxt/browser', () => ({
  browser: {
    runtime: {
      id: 'fixture-extension',
      sendMessage,
      onMessage: {
        addListener: (listener: Witness) => witnessListeners.add(listener),
        removeListener: (listener: Witness) => witnessListeners.delete(listener),
      },
    },
    storage: {
      local: { get: readSettings },
      onChanged: {
        addListener: (listener: Parameters<typeof settingsListeners.add>[0]) =>
          settingsListeners.add(listener),
        removeListener: (listener: Parameters<typeof settingsListeners.delete>[0]) =>
          settingsListeners.delete(listener),
      },
    },
  },
}));
vi.mock('../../connectors', () => ({
  pickConnector: () => ({ id: 'fixture', kind: 'movie', matches: [], read }),
}));
vi.mock('../../connectors/cms-globals', () => ({ pageGlobals: () => ({}) }));
vi.mock('../../core/page-toast', () => ({ createPageToast: () => ({ show, hide }) }));

import '../scrobbler.content';

function sample(title: string): MediaState {
  return {
    connectorId: 'fixture',
    kind: 'movie',
    url: 'https://fixture.example/' + title,
    rawTitle: title,
    progress: 0.5,
    paused: false,
    capturedAt: Date.now(),
  };
}

function queued(state: MediaState): ScrobbleEvent {
  return {
    id: 'fixture-occurrence-id',
    state,
    status: 'queued',
    attempts: 0,
    createdAt: state.capturedAt,
    delivered: {},
    undoUntil: Date.now() + 15_000,
  };
}

const occurrenceId = 'fixture-occurrence-id';
const admission = (events: ScrobbleEvent[] = []) => ({ version: 1, occurrenceId, events });
const denial = () => ({ version: 1, occurrenceId: null, events: [] });

function host() {
  const location = { href: 'https://fixture.example/A' };
  const history = {
    pushState(_data: unknown, _unused: string, href: string) {
      location.href = new URL(href, location.href).href;
    },
  };
  const window = Object.assign(new EventTarget(), { history, location });
  const document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  vi.stubGlobal('location', location);
  vi.stubGlobal('history', history);
  vi.stubGlobal('window', window);
  vi.stubGlobal('document', document);
  const start = async () => {
    if (!captured.main) throw new Error('Content entrypoint not captured');
    await captured.main();
  };
  read.mockImplementation(() => sample(new URL(location.href).pathname.slice(1)));
  return { location, history, window, document, start };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  sendMessage.mockReset();
  sendMessage.mockResolvedValue(denial());
  readSettings.mockReset();
  readSettings.mockResolvedValue({ trackedSiteIntent: ['https://fixture.example/*'] });
  settingsListeners.clear();
  witnessListeners.clear();
  Reflect.deleteProperty(globalThis, '__omniscrobbler_started__');
});

afterEach(() => {
  settingsListeners.clear();
  witnessListeners.clear();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(globalThis, '__omniscrobbler_started__');
});

describe('DEF-026 actual content entrypoint callbacks', () => {
  it('rolls back failed startup and permits one clean attachment to the same document', async () => {
    const h = host();
    readSettings.mockRejectedValueOnce(new Error('temporary storage failure'));
    await expect(h.start()).rejects.toThrow();
    expect(settingsListeners.size).toBe(0);
    expect(witnessListeners.size).toBe(0);
    expect(read).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
    await h.start();
    await h.start();
    expect(readSettings).toHaveBeenCalledTimes(2);
    expect(settingsListeners.size).toBe(1);
    expect(witnessListeners.size).toBe(1);
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  it('drops a partly installed listener set and never captures after a failed, then revoked start', async () => {
    const h = host();
    vi.stubGlobal('crypto', {
      getRandomValues: () => {
        throw new Error('nonce unavailable');
      },
    });
    await expect(h.start()).rejects.toThrow('nonce unavailable');
    expect(settingsListeners.size).toBe(0);
    expect(witnessListeners.size).toBe(0);
    vi.stubGlobal('crypto', { getRandomValues: (bytes: Uint8Array) => bytes.fill(42) });
    readSettings.mockResolvedValue({ trackedSiteIntent: [] });
    await h.start();
    h.document.dispatchEvent(new Event('playing'));
    expect(read).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('discards an old settings read after unload without removing the next attachment', async () => {
    const h = host();
    let reply!: (value: { trackedSiteIntent: string[] }) => void;
    readSettings.mockReturnValueOnce(
      new Promise((resolve) => {
        reply = resolve;
      }),
    );
    const old = h.start();
    h.window.dispatchEvent(new Event('pagehide'));
    await h.start();
    reply({ trackedSiteIntent: [] });
    await old;
    await h.start();
    expect(readSettings).toHaveBeenCalledTimes(2);
    expect(settingsListeners.size).toBe(1);
    expect(witnessListeners.size).toBe(1);
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  it('repicks the route after pushState, popstate and hashchange without double injection', async () => {
    const h = host();
    await h.start();
    await h.start();
    expect(read).toHaveBeenCalledTimes(1);
    h.history.pushState({}, '', '/B');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(read).toHaveBeenCalledTimes(2);
    expect(sendMessage).toHaveBeenLastCalledWith({
      type: 'heartbeat',
      receiptVersion: 1,
      captureDocumentNonce: expect.stringMatching(/^[0-9a-f]{32}$/),
      state: expect.objectContaining({ rawTitle: 'B' }),
    });
    h.location.href = 'https://fixture.example/C';
    h.window.dispatchEvent(new Event('popstate'));
    h.location.href = 'https://fixture.example/D#next';
    h.window.dispatchEvent(new Event('hashchange'));
    expect(read).toHaveBeenCalledTimes(4);
    expect(sendMessage).toHaveBeenLastCalledWith({
      type: 'heartbeat',
      receiptVersion: 1,
      captureDocumentNonce: expect.stringMatching(/^[0-9a-f]{32}$/),
      state: expect.objectContaining({ rawTitle: 'D' }),
    });
  });

  it('samples pause, end and seek events immediately, not on the next timer', async () => {
    const h = host();
    await h.start();
    for (const event of ['pause', 'ended', 'seeked']) {
      h.document.dispatchEvent(new Event(event));
    }
    expect(read).toHaveBeenCalledTimes(4);
    expect(sendMessage).toHaveBeenCalledTimes(4);
  });

  it('resumes a restored back-forward-cache page without double injection', async () => {
    const h = host();
    await h.start();
    h.window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: true }));
    h.window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    expect(read).toHaveBeenCalledTimes(2);
    await h.start();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('only answers an extension background witness while the document is active', async () => {
    const h = host();
    await h.start();
    const announce = sendMessage.mock.calls[0]![0] as { captureDocumentNonce: string };
    const witness = [...witnessListeners][0]!;
    const reply = vi.fn();
    const question = { type: 'capture-document-witness' };
    witness(question, { id: 'different-extension' }, reply);
    witness(question, { id: 'fixture-extension', tab: {} }, reply);
    expect(reply).not.toHaveBeenCalled();

    witness(question, { id: 'fixture-extension' }, reply);
    expect(reply).toHaveBeenCalledExactlyOnceWith(announce.captureDocumentNonce);
    reply.mockClear();
    h.window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: true }));
    witness(question, { id: 'fixture-extension' }, reply);
    expect(reply).not.toHaveBeenCalled();
    h.document.dispatchEvent(new Event('playing'));
    expect(sendMessage).toHaveBeenCalledTimes(1);
    h.window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    witness(question, { id: 'fixture-extension' }, reply);
    expect(reply).toHaveBeenCalledExactlyOnceWith(announce.captureDocumentNonce);
    h.window.dispatchEvent(new Event('pagehide'));
    expect(witnessListeners.size).toBe(0);
  });

  it('ignores a pre-suspension receipt after the same page is restored', async () => {
    const h = host();
    let deliver!: (result: unknown) => void;
    sendMessage.mockReturnValueOnce(
      new Promise((resolve) => {
        deliver = resolve;
      }),
    );
    await h.start();
    h.window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: true }));
    h.window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    deliver(admission([{ ...queued(sample('A')), status: 'pending', startedOnly: true }]));
    await vi.advanceTimersByTimeAsync(0);
    expect(show).not.toHaveBeenCalled();
    expect(sendMessage).toHaveBeenCalledTimes(2);
  });

  it('stops timers and navigation callbacks when the page is unloaded', async () => {
    const h = host();
    await h.start();
    const before = read.mock.calls.length;
    h.window.dispatchEvent(new Event('pagehide'));
    h.window.dispatchEvent(new Event('unload'));
    h.window.dispatchEvent(new Event('popstate'));
    h.window.dispatchEvent(new Event('scroll'));
    h.document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(read).toHaveBeenCalledTimes(before);
  });

  it('shows a durable Started toast before completion and retains the same occurrence ID', async () => {
    const h = host();
    const completed = queued(sample('A'));
    const started = { ...completed, status: 'pending' as const, startedOnly: true };
    sendMessage.mockResolvedValueOnce(admission([started]));
    await h.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(show.mock.calls.find(([value]) => value.mode === 'started')?.[0]).toMatchObject({
      eventId: completed.id,
      title: started.state.rawTitle,
    });
    sendMessage.mockResolvedValueOnce(admission([completed]));
    h.document.dispatchEvent(new Event('playing'));
    await vi.advanceTimersByTimeAsync(0);
    expect(show.mock.calls.find(([value]) => value.mode === 'scrobbling')?.[0]).toMatchObject({
      eventId: completed.id,
    });
  });

  it('keeps capture and completion notices active with tracking notices disabled', async () => {
    const h = host();
    readSettings.mockResolvedValue({
      trackedSiteIntent: ['https://fixture.example/*'],
      settings: { notificationMode: 'completion-only' },
    });
    const event = queued(sample('A'));
    sendMessage.mockResolvedValueOnce(
      admission([{ ...event, status: 'pending', startedOnly: true }]),
    );
    await h.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(show).not.toHaveBeenCalled();
    sendMessage.mockResolvedValueOnce(admission([event]));
    h.document.dispatchEvent(new Event('playing'));
    await vi.advanceTimersByTimeAsync(0);
    expect(show.mock.calls.at(-1)?.[0].mode).toBe('scrobbling');
    h.window.dispatchEvent(new Event('pagehide'));
    expect(settingsListeners.size).toBe(0);
  });

  it('delivers the exact heartbeat response ID to the scrobbling toast and Cancel', async () => {
    const h = host();
    const event = queued(sample('A'));
    sendMessage.mockResolvedValueOnce(admission([event]));
    await h.start();
    await vi.advanceTimersByTimeAsync(0);
    const options = show.mock.calls.find(([value]) => value.mode === 'scrobbling')?.[0];
    expect(options).toMatchObject({ eventId: event.id, undoUntil: event.undoUntil });
    sendMessage.mockResolvedValueOnce(true);
    expect(await options?.onCancel()).toBe(true);
    expect(sendMessage).toHaveBeenLastCalledWith({ type: 'cancel-scrobble', id: event.id });
  });

  it('waits for resolution and reports a local save without a sending deadline', async () => {
    const h = host();
    const event = queued(sample('A'));
    sendMessage.mockResolvedValueOnce(
      admission([{ ...event, status: 'pending', resolutionPending: true }]),
    );
    await h.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(show).not.toHaveBeenCalled();
    sendMessage.mockResolvedValueOnce(
      admission([{ ...event, status: 'pending', resolutionPending: false }]),
    );
    h.document.dispatchEvent(new Event('playing'));
    await vi.advanceTimersByTimeAsync(0);
    expect(show.mock.calls.at(-1)?.[0]).toMatchObject({ mode: 'saved-local', eventId: event.id });
    expect(show.mock.calls.at(-1)?.[0].undoUntil).toBeUndefined();
  });

  it('shows review for the observed title, not the unconfirmed suggestion', async () => {
    const h = host();
    const event = queued(sample('A'));
    sendMessage.mockResolvedValueOnce(
      admission([
        {
          ...event,
          status: 'needs-confirmation',
          resolutionPending: false,
          resolved: {
            kind: 'movie',
            title: 'Different Film',
            ids: {},
            confidence: 0.2,
            source: 'search',
          },
        },
      ]),
    );
    await h.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(show.mock.calls.at(-1)?.[0]).toMatchObject({ mode: 'needs-review', title: 'A' });
    expect(show.mock.calls.at(-1)?.[0].undoUntil).toBeUndefined();
  });

  it('does not sample or show a toast without explicit tracking intent', async () => {
    const h = host();
    readSettings.mockResolvedValue({});
    await h.start();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(read).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
    expect(show).not.toHaveBeenCalled();
  });

  it('shows nothing optimistically, admits an exact active sample, then hides on worker rejection', async () => {
    const h = host();
    let resolveFirst!: (value: unknown) => void;
    sendMessage.mockImplementationOnce(() => new Promise((resolve) => (resolveFirst = resolve)));
    await h.start();
    expect(show).not.toHaveBeenCalled();
    resolveFirst(admission());
    await vi.advanceTimersByTimeAsync(0);
    expect(show.mock.calls.at(-1)?.[0]).toMatchObject({ mode: 'tracking', eventId: occurrenceId });
    h.document.dispatchEvent(new Event('playing'));
    await vi.advanceTimersByTimeAsync(0);
    expect(hide).toHaveBeenCalled();
    expect(show).toHaveBeenCalledTimes(1);
  });

  it('ignores a late admission after a newer rejection and never treats an old event array as proof', async () => {
    const h = host();
    let resolveOld!: (value: unknown) => void;
    sendMessage.mockImplementationOnce(() => new Promise((resolve) => (resolveOld = resolve)));
    await h.start();
    h.document.dispatchEvent(new Event('playing'));
    await vi.advanceTimersByTimeAsync(0);
    resolveOld(admission());
    await vi.advanceTimersByTimeAsync(0);
    expect(show).not.toHaveBeenCalled();
    sendMessage.mockResolvedValueOnce([queued(sample('A'))]);
    h.document.dispatchEvent(new Event('playing'));
    await vi.advanceTimersByTimeAsync(0);
    expect(show).not.toHaveBeenCalled();
  });

  it('hides immediately on revocation and discards a stale response even after regrant', async () => {
    const h = host();
    sendMessage.mockResolvedValueOnce(admission());
    await h.start();
    await vi.advanceTimersByTimeAsync(0);
    const old = show.mock.calls.at(-1)?.[0];
    expect(old?.mode).toBe('tracking');
    let resolveOld!: (value: unknown) => void;
    sendMessage.mockImplementationOnce(() => new Promise((resolve) => (resolveOld = resolve)));
    h.document.dispatchEvent(new Event('playing'));
    for (const listener of settingsListeners) {
      listener({ trackedSiteIntent: { newValue: [] } }, 'local');
    }
    expect(hide).toHaveBeenCalled();
    expect(await old?.onCancel()).toBe(false);
    h.document.dispatchEvent(new Event('playing'));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(sendMessage).toHaveBeenCalledTimes(2);
    for (const listener of settingsListeners) {
      listener({ trackedSiteIntent: { newValue: ['https://fixture.example/*'] } }, 'local');
    }
    expect(sendMessage).toHaveBeenCalledTimes(3);
    resolveOld(admission([queued(sample('A'))]));
    await vi.advanceTimersByTimeAsync(0);
    expect(show.mock.calls.some(([value]) => value.mode === 'scrobbling')).toBe(false);
    expect(show).toHaveBeenCalledTimes(1);
  });

  it('does not show a delayed previous-route scrobbling response on the new route', async () => {
    const h = host();
    let resolveOld!: (value: unknown) => void;
    sendMessage.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOld = resolve;
        }),
    );
    await h.start();
    h.location.href = 'https://fixture.example/B';
    sendMessage.mockResolvedValueOnce(admission());
    h.window.dispatchEvent(new Event('popstate'));
    await vi.advanceTimersByTimeAsync(0);
    resolveOld(admission([queued(sample('A'))]));
    await vi.advanceTimersByTimeAsync(0);
    expect(show.mock.calls.map(([value]) => value.title).at(-1)).toBe('B');
    expect(
      show.mock.calls.some(([value]) => value.mode === 'scrobbling' && value.title === 'A'),
    ).toBe(false);
  });
});
