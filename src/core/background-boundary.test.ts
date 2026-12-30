import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MediaState } from '../types';
import { longformStep, type LongformRecord } from './longform';

type Listener = (message: unknown, sender: unknown, respond: (value: unknown) => void) => unknown;

const ledgerFixture = vi.hoisted(() => ({
  enabled: false,
  tab: vi.fn(),
  window: vi.fn(),
  recordActivity: vi.fn(),
  observe: vi.fn(),
  event: vi.fn(),
  block: vi.fn(),
  focusChanged: vi.fn(),
  activated: vi.fn(),
  updated: vi.fn(),
  sendToFrame: vi.fn(),
}));

vi.mock('./ledger/runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./ledger/runtime')>()),
  usesLedger: () => ledgerFixture.enabled,
  applicationLedger: async () => ({ getEvent: ledgerFixture.event }),
  applicationLedgerDatabase: async () => ({}),
}));
vi.mock('./session/arbitration-engine', () => ({
  createArbitration: () => ({ observe: ledgerFixture.observe }),
}));
vi.mock('./site-activity', () => ({ recordSiteActivity: ledgerFixture.recordActivity }));
vi.mock('./blocklist', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./blocklist')>()),
  blockTitle: ledgerFixture.block,
}));

const { heartbeat, drain, reconcile, removed, listener, cancel, get, allowed } = vi.hoisted(() => ({
  heartbeat: vi.fn(async (_state: unknown, _deps: unknown) => []),
  drain: vi.fn(async () => {}),
  reconcile: vi.fn(async () => {}),
  removed: vi.fn((_callback: (permissions: { origins?: string[] }) => unknown) => {}),
  listener: vi.fn((_callback: Listener) => {}),
  cancel: vi.fn(async (_id: string) => true),
  get: vi.fn(async (_key: string): Promise<unknown> => undefined),
  allowed: vi.fn(async (_url: string) => true),
}));

vi.mock('./messages', () => ({
  handleHeartbeat: heartbeat,
  resumePendingCaptures: async () => {},
}));
vi.mock('./tracker', () => ({
  migrateSessions: async () => {},
  cancelTracking: vi.fn(async () => true),
}));
vi.mock('./site-registration', () => ({
  reconcileSiteRegistrations: reconcile,
  isTrackingAllowed: allowed,
  logRegisteredSites: async () => {},
  recoverMangaDexReader: async () => {},
}));
vi.mock('./community-connector-repository', () => ({ purgeCommunityRepository: async () => {} }));
vi.mock('../backends', () => ({ connectedBackends: async () => [] }));
vi.mock('./queue', () => ({
  cancelEvent: cancel,
  queuedEvents: async () => [],
  drain: async () => {},
}));
vi.mock('./drain-scheduler', () => ({ drainWhenOnlineOrAlarm: drain }));
vi.mock('./storage', () => ({
  withStorageLock: async (_key: string, callback: () => Promise<void>) => callback(),
  get,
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
  ledgerFixture.enabled = false;
  ledgerFixture.tab.mockReset().mockResolvedValue(sender.tab);
  ledgerFixture.focusChanged.mockReset();
  ledgerFixture.activated.mockReset();
  ledgerFixture.updated.mockReset();
  ledgerFixture.sendToFrame.mockReset();
  ledgerFixture.window.mockReset();
  ledgerFixture.recordActivity
    .mockReset()
    .mockImplementation(async (_origin, _at, guard: () => Promise<boolean>) => guard());
  ledgerFixture.observe.mockReset().mockResolvedValue({ occurrenceId: 'observed-event' });
  ledgerFixture.event.mockReset();
  ledgerFixture.block.mockReset();
  heartbeat.mockReset().mockResolvedValue([]);
  drain.mockClear();
  reconcile.mockClear();
  removed.mockClear();
  listener.mockClear();
  cancel.mockClear();
  get.mockReset().mockResolvedValue(undefined);
  allowed.mockReset().mockResolvedValue(true);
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
    tabs: {
      get: ledgerFixture.tab,
      query: async () => [],
      onActivated: { addListener: ledgerFixture.activated },
      onUpdated: { addListener: ledgerFixture.updated },
      sendMessage: ledgerFixture.sendToFrame,
    },
    windows: {
      get: ledgerFixture.window,
      onFocusChanged: { addListener: ledgerFixture.focusChanged },
    },

    storage: { onChanged: { addListener: vi.fn() } },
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

  it('rejects a browser-attested private sender before scope lookup, activity, or capture', async () => {
    const privateSender = { ...sender, tab: { ...sender.tab, incognito: true } };
    await expect(
      receive({ type: 'heartbeat', receiptVersion: 1, state }, privateSender),
    ).resolves.toBeUndefined();
    expect(allowed).not.toHaveBeenCalled();
    expect(heartbeat).not.toHaveBeenCalled();
    expect(ledgerFixture.recordActivity).not.toHaveBeenCalled();
    expect(ledgerFixture.observe).not.toHaveBeenCalled();
  });

  it('publishes no window activity when a heartbeat is not admitted', async () => {
    const reply = await receive({ type: 'heartbeat', receiptVersion: 1, state }, sender);
    expect(reply).toEqual({ version: 1, occurrenceId: null, events: [] });
    expect(ledgerFixture.recordActivity).not.toHaveBeenCalled();
  });

  it('uses the admitted record id and worker-owned stamp, never the page clock', async () => {
    heartbeat.mockImplementationOnce(async (_value, deps) => {
      (deps as { onAdmitted: (id: string) => void }).onAdmitted('persisted-event');
      return [];
    });
    const reply = await receive({ type: 'heartbeat', receiptVersion: 1, state }, sender);
    expect(reply).toEqual({ version: 1, occurrenceId: 'persisted-event', events: [] });
    expect(ledgerFixture.recordActivity).toHaveBeenCalledWith(
      'https://example.com/*',
      expect.any(Number),
      expect.any(Function),
    );
    expect(ledgerFixture.recordActivity.mock.calls[0]?.[1]).not.toBe(state.capturedAt);
  });

  it('does not emit a capture receipt or stamp activity if policy changes after ledger admission', async () => {
    heartbeat.mockImplementationOnce(async (_value, deps) => {
      (deps as { onAdmitted: (id: string) => void }).onAdmitted('persisted-event');
      get.mockImplementation(async (key) =>
        key === 'settings' ? { blocklist: { titles: [state.rawTitle], sites: [] } } : undefined,
      );
      return [{ id: 'persisted-event', status: 'pending' }] as never[];
    });
    expect(await receive({ type: 'heartbeat', receiptVersion: 1, state }, sender)).toEqual({
      version: 1,
      occurrenceId: null,
      events: [],
    });
    expect(ledgerFixture.recordActivity).toHaveBeenCalledOnce();
    expect(await ledgerFixture.recordActivity.mock.results[0]?.value).toBe(false);
  });

  it('does not publish an admitted sample after host permission is lost', async () => {
    heartbeat.mockImplementationOnce(async (_value, deps) => {
      (deps as { onAdmitted: (id: string) => void }).onAdmitted('persisted-event');
      allowed.mockResolvedValue(false);
      return [{ id: 'persisted-event', status: 'pending' }] as never[];
    });
    expect(await receive({ type: 'heartbeat', receiptVersion: 1, state }, sender)).toEqual({
      version: 1,
      occurrenceId: null,
      events: [],
    });
  });

  it('does not accept a malformed title review or a storage-only review', async () => {
    expect(
      await receive({ type: 'review-start-title', id: 'evt', title: ' ' }, sender),
    ).toBeUndefined();
    expect(
      await receive({ type: 'review-start-title', id: 'evt', title: 'Correct' }, sender),
    ).toBeUndefined();
  });

  it('rejects a quick block without a durable owned occurrence', async () => {
    expect(await receive({ type: 'block-start-title', id: 'evt' }, sender)).toBeUndefined();
    expect(await receive({ type: 'block-start-title', id: 42 }, sender)).toBeUndefined();
  });

  it('does not bypass arbitration when the live tab lookup fails', async () => {
    ledgerFixture.enabled = true;
    ledgerFixture.tab.mockRejectedValueOnce(new Error('Tab closed'));
    await expect(receive({ type: 'heartbeat', state }, sender)).resolves.toEqual([]);
    expect(heartbeat).not.toHaveBeenCalled();
  });

  it('does not grant native focus or explicit replay to a selected but unfocused silent tab', async () => {
    ledgerFixture.enabled = true;
    const tab = {
      ...sender.tab,
      windowId: 2,
      active: true,
      audible: true,
      mutedInfo: { muted: true },
    };
    ledgerFixture.tab.mockResolvedValue(tab);
    ledgerFixture.window.mockResolvedValue({ id: 2, focused: false, tabs: [tab] });
    ledgerFixture.observe.mockResolvedValue({ reason: 'background' });
    expect(
      await receive(
        { type: 'heartbeat', state: { ...state, progress: 0.05 }, explicitReplay: true },
        sender,
      ),
    ).toEqual([]);
    expect(ledgerFixture.window).toHaveBeenCalledWith(2, { populate: true });
    expect(ledgerFixture.observe).toHaveBeenCalledWith(
      expect.objectContaining({ focused: false, audible: false, explicitReplay: false }),
      [],
    );
    expect(heartbeat).not.toHaveBeenCalled();
  });

  it('rechecks live attention inside the tracker guard while preserving unmuted background audio', async () => {
    ledgerFixture.enabled = true;
    const tab = { ...sender.tab, windowId: 2, active: true, audible: false };
    ledgerFixture.tab.mockResolvedValue(tab);
    ledgerFixture.window.mockResolvedValue({ id: 2, focused: true, tabs: [tab] });
    heartbeat.mockImplementationOnce(async (_sent, deps) => {
      const { canCapture } = deps as { canCapture: () => Promise<boolean> };
      expect(await canCapture()).toBe(true);
      ledgerFixture.window.mockResolvedValue({ id: 2, focused: false, tabs: [tab] });
      expect(await canCapture()).toBe(false);
      ledgerFixture.tab.mockResolvedValue({ ...tab, audible: true });
      expect(await canCapture()).toBe(true);
      ledgerFixture.tab.mockResolvedValue({ ...tab, audible: true, mutedInfo: { muted: true } });
      expect(await canCapture()).toBe(false);
      return [];
    });
    expect(await receive({ type: 'heartbeat', state }, sender)).toEqual([]);
    expect(heartbeat).toHaveBeenCalledTimes(1);
  });

  it('does not credit an article in an unfocused window or commit it after its route changes', async () => {
    ledgerFixture.enabled = true;
    const article = {
      ...state,
      connectorId: 'custom-article',
      duration: undefined,
      position: undefined,
    };
    const tab = { ...sender.tab, windowId: 2, active: true, audible: false };
    const author = { ...sender, tab };
    ledgerFixture.tab.mockResolvedValue(tab);
    ledgerFixture.window.mockResolvedValue({ id: 2, focused: false, tabs: [tab] });
    get.mockImplementation(async (key) =>
      key === 'custom-video:v1'
        ? [
            {
              origin: 'https://example.com',
              path: '/watch',
              titleSelector: 'h1',
              playerSelector: 'article',
              kind: 'article',
            },
          ]
        : undefined,
    );
    heartbeat.mockImplementationOnce(async (sample, deps) => {
      expect((sample as MediaState).paused).toBe(true);
      expect(await (deps as { canCapture: () => Promise<boolean> }).canCapture()).toBe(true);
      return [];
    });
    expect(await receive({ type: 'heartbeat', state: { ...article } }, author)).toEqual([]);

    ledgerFixture.window.mockResolvedValue({ id: 2, focused: true, tabs: [tab] });
    heartbeat.mockImplementationOnce(async (sample, deps) => {
      expect((sample as MediaState).paused).toBe(false);
      const { canCapture } = deps as { canCapture: () => Promise<boolean> };
      expect(await canCapture()).toBe(true);
      ledgerFixture.window.mockResolvedValue({ id: 2, focused: false, tabs: [tab] });
      expect(await canCapture()).toBe(false);
      ledgerFixture.window.mockResolvedValue({ id: 2, focused: true, tabs: [tab] });
      ledgerFixture.tab.mockResolvedValue({ ...tab, url: state.url + '#other' });
      expect(await canCapture()).toBe(false);
      ledgerFixture.tab.mockResolvedValue(tab);
      ledgerFixture.activated.mock.calls[0]![0]({ windowId: 99, tabId: 22 });
      expect(await canCapture()).toBe(true);
      // The writer may wake after focus has already returned to the source.
      // Even within one timestamp tick, both real event notifications break the lease.
      ledgerFixture.focusChanged.mock.calls[0]![0](99);
      ledgerFixture.focusChanged.mock.calls[0]![0](2);
      expect(await canCapture()).toBe(false);
      return [];
    });
    expect(await receive({ type: 'heartbeat', state: { ...article } }, author)).toEqual([]);
    expect(heartbeat).toHaveBeenCalledTimes(2);
  });

  it('interrupts only the affected long-form tab on an in-place route change and return', async () => {
    ledgerFixture.enabled = true;
    const audio = { ...state, connectorId: 'custom-podcast' };
    const tab = { ...sender.tab, windowId: 2, active: true, audible: true };
    const author = { ...sender, tab, documentId: 'still-open-document', frameId: 0 };
    ledgerFixture.tab.mockResolvedValue(tab);
    ledgerFixture.window.mockResolvedValue({ id: 2, focused: true, tabs: [tab] });
    get.mockImplementation(async (key) =>
      key === 'custom-video:v1'
        ? [
            {
              origin: 'https://example.com',
              path: '/watch',
              titleSelector: 'h1',
              playerSelector: 'audio',
              kind: 'podcast',
            },
          ]
        : undefined,
    );
    type LocalDeps = {
      canCapture: () => Promise<boolean>;
      longformOwner: string;
      longformAttentionInterruptedAt: number;
    };
    const watch = () => receive({ type: 'heartbeat', state: audio }, author);
    const update = ledgerFixture.updated.mock.calls[0]![0];
    let before: string | undefined;
    const transition = Date.now() + 1000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(transition);
    try {
      heartbeat.mockImplementationOnce(async (_media, rawDeps) => {
        const deps = rawDeps as LocalDeps;
        before = deps.longformOwner;
        expect(await deps.canCapture()).toBe(true);
        update(99, { url: 'https://unrelated.example/' }, { ...tab, id: 99 });
        expect(await deps.canCapture()).toBe(true);
        update(tab.id, { url: audio.url + '?not-approved=1' }, tab);
        update(tab.id, { url: audio.url }, tab);
        expect(await deps.canCapture()).toBe(false);
        return [];
      });
      await watch();
      await watch();
      expect(heartbeat.mock.calls[1]?.[1]).toMatchObject({
        longformOwner: before,
        longformAttentionInterruptedAt: transition,
      });
    } finally {
      clock.mockRestore();
    }
  });

  it('resumes the same native structured document after Chromium loading updates without crediting the excluded gap', async () => {
    const revision = '12345678-1234-4123-8123-123456789abc';
    const newerRevision = '12345678-1234-4123-8123-123456789def';
    const at = Date.now() + 100;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(at);
    const nativeDocument = 'fixture-browser-document';
    const tab = { ...sender.tab, windowId: 2, active: true, audible: true, incognito: false };
    let ruleRevision = revision;
    const position = (value: number, elapsed: number) => ({
      ...state,
      connectorId: 'local-structured-video',
      position: value,
      progress: value / 100,
      capturedAt: at + elapsed,
    });
    const watch = (
      message: MediaState,
      epoch: number,
      source = tab,
      documentId = nativeDocument,
      sentRevision = ruleRevision,
    ) =>
      Promise.resolve(
        receive(
          {
            type: 'heartbeat',
            state: message,
            fallbackRevision: sentRevision,
            fallbackNavigationEpoch: epoch,
          },
          {
            ...sender,
            tab: source,
            frameId: 0,
            documentId,
            documentLifecycle: 'active',
          },
        ),
      );
    const update = ledgerFixture.updated.mock.calls[0]![0];
    const updateRoute = (source: typeof tab) => {
      ledgerFixture.tab.mockResolvedValue(source);
      ledgerFixture.window.mockResolvedValue({ id: 2, focused: true, tabs: [source] });
      update(source.id, { url: source.url, status: 'loading' }, source);
      update(source.id, { status: 'complete' }, source);
    };
    get.mockImplementation(async (key) =>
      key === 'custom-video:v1'
        ? [
            {
              origin: 'https://example.com',
              path: '/watch',
              titleSelector: 'script[type="application/ld+json"]',
              playerSelector: 'video[controls]',
              kind: 'structured-video-fallback',
              writeRevision: ruleRevision,
            },
          ]
        : undefined,
    );
    type Writer = {
      longformOwner: string;
      longformAttentionInterruptedAt: number;
      canCapture: () => Promise<boolean>;
    };
    const writers: Writer[] = [];
    let row: LongformRecord | undefined;
    heartbeat.mockImplementation(async (rawState, rawDeps) => {
      const sample = rawState as MediaState;
      const writer = rawDeps as Writer;
      expect(await writer.canCapture()).toBe(true);
      writers.push(writer);
      row = longformStep(row, sample, writer.longformOwner, writer.longformAttentionInterruptedAt);
      return [];
    });
    try {
      updateRoute(tab);
      await watch(position(5, 10), 0);
      const first = row!;
      expect(first.position).toBe(5);
      expect(first.owner).not.toContain(nativeDocument);

      clock.mockReturnValue(at + 500);
      const excluded = { ...tab, url: state.url + '?fixture=excluded' };
      updateRoute(excluded);
      await watch({ ...position(6, 750), url: excluded.url }, 1, excluded);
      expect(writers).toHaveLength(1);
      expect(await writers[0]!.canCapture()).toBe(false);
      expect(row).toEqual(first);

      clock.mockReturnValue(at + 4000);
      updateRoute(tab);
      await watch(position(9, 4200), 2);
      expect(writers).toHaveLength(2);
      expect(await writers[0]!.canCapture()).toBe(false);
      expect(row).toMatchObject({ id: first.id, owner: first.owner, position: 9, intervals: [] });

      clock.mockReturnValue(at + 5600);
      await watch(position(10, 5600), 2);
      expect(row?.intervals).toEqual([[9, 10]]);
      const previous = row;

      // Same URL in a different tab keeps the prior writer through the existing
      // ownership cooldown; its claimed generation cannot reuse the old owner.
      const otherTab = { ...tab, id: 88 };
      updateRoute(otherTab);
      await watch(position(11, 6000), 0, otherTab);
      expect(writers.at(-1)!.longformOwner).not.toBe(first.owner);
      expect(row).toEqual(previous);

      // A true replacement of this tab's document (same URL) is also a new owner.
      updateRoute(tab);
      await watch(position(12, 6100), 0, tab, 'replacement-document');
      expect(writers.at(-1)!.longformOwner).not.toBe(first.owner);
      expect(row).toEqual(previous);

      const length = writers.length;
      ruleRevision = newerRevision;
      await watch(position(13, 6300), 0, tab, 'replacement-document', revision);
      expect(writers).toHaveLength(length);
      await watch(position(13, 6400), 0, tab, 'replacement-document');
      expect(writers.at(-1)!.longformOwner).not.toBe(first.owner);
      expect(row).toEqual(previous);
    } finally {
      clock.mockRestore();
    }
  });

  it('binds chapter admission to the actual browser window, current reader route and focus events', async () => {
    ledgerFixture.enabled = true;
    const reading: MediaState = {
      ...state,
      kind: 'novel',
      connectorId: 'generic-reading',
      chapter: 1,
      progress: 1 / 3,
      url: 'https://example.com/read/chapter-1',
      duration: undefined,
      position: undefined,
    };
    const tab = { ...sender.tab, url: reading.url, active: true, windowId: 2, audible: true };
    const author = { ...sender, tab };
    ledgerFixture.tab.mockResolvedValue(tab);
    ledgerFixture.window.mockResolvedValue({ id: 2, focused: false, tabs: [tab] });
    ledgerFixture.observe.mockImplementation(async (sample) =>
      sample.focused
        ? { occurrenceId: 'other-layer-occurrence', readingReady: true }
        : { reason: 'background' },
    );
    await expect(
      receive({ type: 'heartbeat', state: reading, pip: true }, author),
    ).resolves.toEqual([]);
    expect(ledgerFixture.observe).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'reading',
        focused: false,
        pip: false,
        audible: false,
      }),
      undefined,
    );
    expect(heartbeat).not.toHaveBeenCalled();

    ledgerFixture.focusChanged.mock.calls[0]![0](2);
    ledgerFixture.activated.mock.calls[0]![0]({ windowId: 2, tabId: 11 });
    ledgerFixture.window.mockResolvedValue({ id: 2, focused: true, tabs: [tab] });
    heartbeat.mockImplementationOnce(async (_media, rawDeps) => {
      const deps = rawDeps as { canCapture: () => Promise<boolean>; arbitration?: unknown };
      expect(deps.arbitration).toEqual({ attentionInterruptedAt: expect.any(Number) });
      expect(await deps.canCapture()).toBe(true);
      ledgerFixture.tab.mockResolvedValue({ ...tab, url: reading.url + '?page=2' });
      expect(await deps.canCapture()).toBe(false);
      ledgerFixture.tab.mockResolvedValue(tab);
      ledgerFixture.window.mockResolvedValue({ id: 2, focused: false, tabs: [tab] });
      expect(await deps.canCapture()).toBe(false);
      return [];
    });
    await expect(receive({ type: 'heartbeat', state: reading }, author)).resolves.toEqual([]);
    expect(heartbeat).toHaveBeenCalledOnce();
  });

  it('gives a restored native document a new guarded playback generation', async () => {
    ledgerFixture.enabled = true;
    const watch = (id: string) =>
      receive({ type: 'heartbeat', state }, { ...sender, documentId: id });
    const change = ledgerFixture.updated.mock.calls[0]![0] as (
      tab: number,
      changes: { status: 'loading' },
      current: typeof sender.tab,
    ) => void;
    const navigate = () => change(sender.tab.id, { status: 'loading' }, sender.tab);
    await watch('page-a');
    navigate();
    await watch('page-b');
    navigate();
    await watch('page-a');
    const ids = ledgerFixture.observe.mock.calls.map(([observation]) => observation.documentId);
    expect(ids).toHaveLength(3);
    expect(new Set(ids).size).toBe(3);
    const otherDocument = ledgerFixture.observe.mock.calls.length;
    await watch('page-b');
    expect(ledgerFixture.observe).toHaveBeenCalledTimes(otherDocument);
  });

  it('authenticates the legacy nonce in the active top frame before parking or resuming playback', async () => {
    ledgerFixture.enabled = true;
    const a = 'a'.repeat(32);
    const b = 'b'.repeat(32);
    const focus = ledgerFixture.updated.mock.calls[0]![0];
    const navigate = () => focus(sender.tab.id, { status: 'loading' }, sender.tab);
    const watch = (id: string) =>
      receive({ type: 'heartbeat', state, captureDocumentNonce: id }, { ...sender, frameId: 0 });

    ledgerFixture.sendToFrame.mockResolvedValue(b);
    await watch(a);
    expect(ledgerFixture.sendToFrame).toHaveBeenCalledExactlyOnceWith(
      sender.tab.id,
      { type: 'capture-document-witness' },
      { frameId: 0 },
    );
    expect(ledgerFixture.observe).not.toHaveBeenCalled();

    await watch(b);
    const bGeneration = ledgerFixture.observe.mock.calls[0]?.[0].documentId;
    expect(heartbeat.mock.calls[0]?.[1]).toMatchObject({
      arbitration: { nativeVideoDocument: 'legacy:' + b },
    });
    navigate();
    ledgerFixture.sendToFrame.mockResolvedValue(a);
    await watch(a);
    navigate();
    ledgerFixture.sendToFrame.mockResolvedValue(b);
    await watch(b);
    expect(ledgerFixture.observe.mock.calls[2]?.[0].documentId).not.toBe(bGeneration);
    expect(heartbeat.mock.calls[2]?.[1]).toMatchObject({
      arbitration: { nativeVideoDocument: 'legacy:' + b },
    });
  });

  it('shares a pending legacy proof and cannot authorize it after navigation', async () => {
    ledgerFixture.enabled = true;
    let attest!: (id: string) => void;
    ledgerFixture.sendToFrame.mockReturnValueOnce(
      new Promise((resolve) => {
        attest = resolve;
      }),
    );
    const message = { type: 'heartbeat', state, captureDocumentNonce: 'a'.repeat(32) };
    const first = receive(message, { ...sender, frameId: 0 });
    const another = receive(message, { ...sender, frameId: 0 });
    await vi.waitFor(() => expect(ledgerFixture.sendToFrame).toHaveBeenCalledOnce());
    expect(ledgerFixture.observe).not.toHaveBeenCalled();
    const navigate = ledgerFixture.updated.mock.calls[0]![0];
    navigate(sender.tab.id, { status: 'loading' }, sender.tab);
    attest(message.captureDocumentNonce);
    await Promise.all([first, another]);
    expect(ledgerFixture.observe).not.toHaveBeenCalled();
    expect(heartbeat).not.toHaveBeenCalled();
  });

  it('prefers authoritative native identity and refuses a legacy subframe claim', async () => {
    ledgerFixture.enabled = true;
    const message = { type: 'heartbeat', state, captureDocumentNonce: 'a'.repeat(32) };
    await receive(message, { ...sender, frameId: 1 });
    expect(ledgerFixture.observe).not.toHaveBeenCalled();
    await receive(message, { ...sender, frameId: 0, documentId: 'official-native-id' });
    expect(ledgerFixture.sendToFrame).not.toHaveBeenCalled();
    expect(heartbeat.mock.calls[0]?.[1]).toMatchObject({
      arbitration: { nativeVideoDocument: 'official-native-id' },
    });
  });

  it('does not treat a music connector on a non-music origin as ordinary viewing', async () => {
    ledgerFixture.enabled = true;
    await receive(
      { type: 'heartbeat', state: { ...state, connectorId: 'youtube-music' } },
      {
        ...sender,
        documentId: 'ordinary-page',
      },
    );
    expect(ledgerFixture.observe).not.toHaveBeenCalled();
    expect(heartbeat).not.toHaveBeenCalled();
  });

  it('rejects a stale native document rather than capturing without arbitration', async () => {
    ledgerFixture.enabled = true;
    ledgerFixture.tab.mockResolvedValue(sender.tab);
    ledgerFixture.tab.mockRejectedValueOnce(new Error('Tab loading'));
    await receive({ type: 'heartbeat', state }, { ...sender, documentId: 'previous-doc' });
    await expect(
      receive({ type: 'heartbeat', state }, { ...sender, documentId: 'different-doc' }),
    ).resolves.toEqual([]);
    expect(heartbeat).not.toHaveBeenCalled();
  });

  it('blocks only the raw title of an owned started occurrence', async () => {
    ledgerFixture.enabled = true;
    ledgerFixture.event.mockResolvedValue({ id: 'evt', state, startedOnly: true });
    get.mockResolvedValue({ one: { tabId: 11, occurrenceId: 'evt' } });
    const message = { type: 'block-start-title', id: 'evt', title: 'Forged title' };
    await expect(receive(message, sender)).resolves.toBe(true);
    expect(ledgerFixture.block).toHaveBeenCalledExactlyOnceWith(state.rawTitle);
    ledgerFixture.block.mockClear();
    const otherTab = { ...sender, tab: { ...sender.tab, id: 99 } };
    await expect(receive(message, otherTab)).resolves.toBe(false);
    expect(ledgerFixture.block).not.toHaveBeenCalled();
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

  it('rejects a same-origin stale playback route before tracker work', async () => {
    const moved = { ...sender.tab, url: 'https://example.com/next-episode' };
    ledgerFixture.tab.mockResolvedValueOnce(moved);
    await expect(receive({ type: 'heartbeat', state }, sender)).resolves.toEqual([]);
    await expect(
      receive({ type: 'heartbeat', state }, { ...sender, tab: moved }),
    ).resolves.toBeUndefined();
    expect(heartbeat).not.toHaveBeenCalled();
  });

  it('rechecks the live playback route at the durable capture boundary', async () => {
    ledgerFixture.tab.mockResolvedValueOnce(sender.tab).mockResolvedValueOnce({
      ...sender.tab,
      url: 'https://example.com/next-episode',
    });
    const capture = vi.fn();
    heartbeat.mockImplementationOnce(async (_state, rawDeps) => {
      const deps = rawDeps as { canCapture(): Promise<boolean> };
      if (await deps.canCapture()) capture();
      return [];
    });
    await expect(receive({ type: 'heartbeat', state }, sender)).resolves.toEqual([]);
    expect(heartbeat).toHaveBeenCalledOnce();
    expect(capture).not.toHaveBeenCalled();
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

  it('allows tracking cancellation only for the active authorized media route', async () => {
    expect(await receive({ type: 'cancel-tracking', state }, sender)).toBe(true);
    expect(
      await receive(
        { type: 'cancel-tracking', state },
        { ...sender, tab: { ...sender.tab, url: 'https://example.com/other' } },
      ),
    ).toBeUndefined();
    allowed.mockResolvedValueOnce(false);
    expect(await receive({ type: 'cancel-tracking', state }, sender)).toBe(false);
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
    expect(reconcile).toHaveBeenCalledExactlyOnceWith(['https://example.com/*']);
  });
});

describe('CS-097b complete privileged message boundary matrix', () => {
  const root = 'chrome-extension://fixture-extension/';
  const uiPaths = ['popup.html', 'options.html', 'options.html#history', 'options.html#accounts'];
  it.each(uiPaths)('authorizes both privileged messages from %s', async (path) => {
    const url = root + path;
    const source = { id: 'fixture-extension', url, frameId: 0, tab: { id: 22, url } };
    await receive({ type: 'sync-now' }, source);
    expect(drain).toHaveBeenCalledTimes(1);
    await expect(receive({ type: 'cancel-scrobble', id: 'owned' }, source)).resolves.toBe(true);
    expect(cancel).toHaveBeenCalledExactlyOnceWith('owned');
  });

  it.each([
    { id: 'fixture-extension', url: root + 'options.html', frameId: 1 },
    { id: 'fixture-extension', url: root + 'options.html', tab: { id: 22, url: state.url } },
    { id: 'other-extension', url: root + 'popup.html' },
    { id: 'fixture-extension', url: 'chrome-extension://other-extension/popup.html' },
    { id: 'fixture-extension', url: root + 'background.html' },
    { id: 'fixture-extension', url: state.url },
    sender,
  ])('rejects both privileged paths from unauthorized sender %j', async (source) => {
    await receive({ type: 'sync-now' }, source);
    await receive({ type: 'cancel-scrobble', id: 'owned' }, source);
    expect(drain).not.toHaveBeenCalled();
    expect(cancel).not.toHaveBeenCalled();
  });

  it('permits content cancellation only for the same origin and owning tab with a live grant', async () => {
    get.mockImplementation(async (key) => {
      if (key === 'history') return [{ id: 'owned', state }];
      if (key === 'sessions') return { one: { tabId: 11, occurrenceId: 'owned' } };
      return undefined;
    });
    await expect(receive({ type: 'cancel-scrobble', id: 'owned' }, sender)).resolves.toBe(true);
    expect(cancel).toHaveBeenCalledExactlyOnceWith('owned');
    cancel.mockClear();
    await expect(
      receive(
        { type: 'cancel-scrobble', id: 'owned' },
        { ...sender, tab: { id: 99, url: state.url } },
      ),
    ).resolves.toBe(false);
    await expect(
      receive({ type: 'cancel-scrobble', id: 'owned' }, { ...sender, frameId: 1 }),
    ).resolves.toBe(false);
    allowed.mockResolvedValue(false);
    await expect(receive({ type: 'cancel-scrobble', id: 'owned' }, sender)).resolves.toBe(false);
    expect(cancel).not.toHaveBeenCalled();
  });
});
