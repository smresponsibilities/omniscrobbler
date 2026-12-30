const { test } = require('node:test');
const assert = require('node:assert/strict');
const { installResumeWitness } = require('./chromium-structured-resume-witness.cjs');

test('resume witness is bounded and reports only categories for one public fixture tab', async () => {
  const makeEvent = () => {
    const handlers = new Set();
    return {
      handlers,
      addListener: (callback) => handlers.add(callback),
      removeListener: (callback) => handlers.delete(callback),
      emit: (...args) => [...handlers].map((callback) => callback(...args)),
    };
  };
  const updates = makeEvent();
  const messages = makeEvent();
  const approved = 'http://127.0.0.1:12345/reviewed-video';
  const tab = { id: 42, windowId: 81, url: approved, active: true, audible: true };
  const browser = {
    tabs: { onUpdated: updates, get: async (id) => id === tab.id && tab },
    runtime: { onMessage: messages },
    windows: { get: async (id) => ({ focused: id === 81 }) },
  };
  const original = globalThis.chrome;
  globalThis.chrome = browser;
  const observe = installResumeWitness({ tabId: tab.id, approved });
  try {
    const sample = (sender = {}, state = {}) =>
      messages.emit(
        {
          type: 'heartbeat',
          fallbackNavigationEpoch: 2,
          state: { connectorId: 'local-structured-video', url: approved, paused: false, ...state },
        },
        {
          tab,
          frameId: 0,
          documentId: 'private-document-id',
          documentLifecycle: 'active',
          ...sender,
        },
      );
    updates.emit(73, { status: 'loading' }, tab);
    updates.emit(tab.id, { status: 'loading' }, { ...tab, incognito: true });
    sample({ tab: { ...tab, id: 10 } });
    sample({ tab: { ...tab, incognito: true } });
    sample({ frameId: 2 });
    sample({}, { connectorId: 'different-provider' });
    assert.deepEqual((await observe.read()).events, []);
    assert.deepEqual(sample(), [undefined]);
    observe.mark('excluded');
    updates.emit(tab.id, { url: approved + '?fixture=excluded' }, tab);
    observe.mark('returning');
    updates.emit(tab.id, { status: 'loading' }, tab);
    sample({ documentId: 'other-private-document-id' }, { url: 'https://private.example/path' });
    const proof = await observe.read();
    assert.deepEqual(
      proof.events.map((event) => [event.phase, event.event, event.route]),
      [
        ['baseline', 'video-message', 'approved'],
        ['excluded', 'browser-tab', 'excluded'],
        ['returning', 'browser-tab', 'approved'],
        ['returning', 'video-message', 'other'],
      ],
    );
    assert.equal(proof.events[2].status, 'loading');
    assert.equal(proof.events[3].document, 'changed');
    assert.equal(proof.events[3].epoch, 2);
    assert(!JSON.stringify(proof).includes('private-'));
    assert(!JSON.stringify(proof).includes('private.example'));
    assert(!JSON.stringify(proof).includes(approved));
    for (let i = 0; i < 40; i++) sample();
    assert.equal((await observe.read()).events.length, 32);
    assert.equal((await observe.read()).overflow, 12);
  } finally {
    observe.dispose();
    globalThis.chrome = original;
  }
  assert.equal(updates.handlers.size + messages.handlers.size, 0);
});
