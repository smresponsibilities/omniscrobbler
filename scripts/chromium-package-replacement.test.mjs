import assert from 'node:assert/strict';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import { createContext, runInContext } from 'node:vm';
import replacement from '../tests/browser/chromium-package-replacement.cjs';

const { createReloadProbe } = replacement;
const id = 'abcdefghijklmnopabcdefghijklmnop';
const url = 'chrome-extension://' + id + '/background.js';

function workerHarness({ reuseHandle = true } = {}) {
  let realm;
  let reloadCount = 0;
  const openRealm = (extensionId = id) => {
    realm = createContext({
      chrome: { runtime: { id: extensionId, reload: () => reloadCount++ } },
      setTimeout: (callback) => callback(),
    });
  };
  const newHandle = (workerUrl = url) => ({
    url: () => workerUrl,
    evaluate: async (fn, argument) => {
      realm.argument = argument;
      try {
        return JSON.parse(JSON.stringify(runInContext('(' + fn + ')(argument)', realm)));
      } finally {
        delete realm.argument;
      }
    },
  });
  openRealm();
  const worker = newHandle();
  return {
    worker,
    openRealm: (extensionId) => {
      openRealm(extensionId);
      return reuseHandle ? worker : newHandle();
    },
    reloadCount: () => reloadCount,
    newHandle,
  };
}

for (const reuseHandle of [true, false]) {
  test(
    'native reload requires a new execution context with ' +
      (reuseHandle ? 'the same' : 'a new') +
      ' worker handle',
    async () => {
      const h = workerHarness({ reuseHandle });
      const proof = createReloadProbe(url, id);
      await proof.arm(h.worker);
      await proof.invoke(h.worker);
      assert.equal(h.reloadCount(), 1);
      assert.equal(await proof.observe([h.worker]), false);
      const after = h.openRealm();
      assert.equal(after === h.worker, reuseHandle);
      assert.equal(await proof.observe([after]), true);
    },
  );
}

test('a context restart before the explicit reload cannot satisfy the old-worker control', async () => {
  const h = workerHarness();
  const proof = createReloadProbe(url, id);
  await proof.arm(h.worker);
  h.openRealm();
  await assert.rejects(() => proof.invoke(h.worker), /same marked old runtime/);
  assert.equal(h.reloadCount(), 0);
});

test('absent, unrelated, ambiguous or differently owned worker cannot satisfy replacement', async () => {
  const h = workerHarness();
  const proof = createReloadProbe(url, id);
  await proof.arm(h.worker);
  await proof.invoke(h.worker);
  assert.equal(await proof.observe([]), false);
  assert.equal(await proof.observe([h.newHandle('https://example.test/site-worker.js')]), false);
  await assert.rejects(() => proof.observe([h.worker, h.newHandle()]), /Ambiguous/);
  h.openRealm('cbcdefghijklmnopabcdefghijklmnop');
  await assert.rejects(() => proof.observe([h.worker]), /different runtime identity/);
});

test('only documented execution-context transitions can retry without a failed receipt', async () => {
  const h = workerHarness();
  const proof = createReloadProbe(url, id);
  await proof.arm(h.worker);
  await proof.invoke(h.worker);
  const error = (message) => ({
    url: () => url,
    evaluate: async () => {
      throw new Error(message);
    },
  });
  assert.equal(await proof.observe([error('worker.evaluate: Service worker restarted')]), false);
  assert.equal(await proof.observe([error('Execution context was destroyed')]), false);
  await assert.rejects(() => proof.observe([error('browser profile closed')]), /profile closed/);
});

test('one optional wake for a dormant worker is not execution-context proof', async () => {
  const h = workerHarness();
  const proof = createReloadProbe(url, id);
  await proof.arm(h.worker);
  await proof.invoke(h.worker);
  let wakes = 0;
  const observe = replacement.replacementObservation(proof, url, async () => {
    wakes++;
  });
  assert.equal(await observe([h.worker]), false);
  assert.equal(wakes, 0);
  assert.equal(await observe([]), false);
  assert.equal(await observe([]), false);
  assert.equal(await observe([h.worker]), false);
  assert.equal(wakes, 1);
  assert.equal(await observe([h.openRealm()]), true);
});

test('never wakes or accepts ambiguous replacement workers', async () => {
  const h = workerHarness();
  const proof = createReloadProbe(url, id);
  await proof.arm(h.worker);
  await proof.invoke(h.worker);
  const observe = replacement.replacementObservation(proof, url, async () =>
    assert.fail('unexpected wake'),
  );
  await assert.rejects(() => observe([h.worker, h.newHandle()]), /Ambiguous/);
});

test('passive Chrome DevTools witness is scoped to the exact extension worker across reload', async () => {
  const cdp = new EventEmitter();
  const sent = [];
  const other = 'https://example.test/sw.js';
  const version = (versionId, runningStatus, scriptURL = url) => ({
    versionId,
    scriptURL,
    status: 'activated',
    runningStatus,
  });
  cdp.send = async (method) => {
    sent.push(method);
    if (method === 'ServiceWorker.enable')
      cdp.emit('ServiceWorker.workerVersionUpdated', {
        versions: [version('old', 'running'), version('unrelated', 'running', other)],
      });
    return {
      targetInfos: [
        { type: 'service_worker', url, targetId: 'old-target' },
        { type: 'service_worker', url: other, targetId: 'unrelated-target' },
        { type: 'page', url, targetId: 'not-a-worker' },
      ],
    };
  };
  const witness = replacement.collectWorkerTransitions(cdp, url);
  await witness.start();
  witness.markInvocation();
  cdp.emit('Target.targetDestroyed', { targetId: 'old-target' });
  cdp.emit('ServiceWorker.workerVersionUpdated', {
    versions: [version('old', 'stopped'), version('new', 'starting')],
  });
  cdp.emit('Target.targetCreated', {
    targetInfo: { type: 'service_worker', url, targetId: 'new-target' },
  });
  witness.markWake();
  assert.deepEqual(sent, [
    'Target.setDiscoverTargets',
    'ServiceWorker.enable',
    'Target.getTargets',
  ]);
  assert.deepEqual(witness.snapshot(), {
    old: { versions: ['old'], targets: ['old-target'] },
    currentTargets: ['new-target'],
    versions: [
      { version: 'old', state: 'activated', running: 'running', afterInvocation: false },
      { version: 'old', state: 'activated', running: 'stopped', afterInvocation: true },
      { version: 'new', state: 'activated', running: 'starting', afterInvocation: true },
    ],
    wakeRequested: true,
  });
});
