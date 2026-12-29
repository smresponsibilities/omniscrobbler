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
      chrome: { runtime: { id: extensionId } },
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
    clickReload: async () => {
      reloadCount++;
    },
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
      await proof.invoke(h.worker, h.clickReload);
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
  await assert.rejects(() => proof.invoke(h.worker, h.clickReload), /same marked old runtime/);
  assert.equal(h.reloadCount(), 0);
});

test('absent, unrelated, ambiguous or differently owned worker cannot satisfy replacement', async () => {
  const h = workerHarness();
  const proof = createReloadProbe(url, id);
  await proof.arm(h.worker);
  await proof.invoke(h.worker, h.clickReload);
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
  await proof.invoke(h.worker, h.clickReload);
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
  await proof.invoke(h.worker, h.clickReload);
  let wakes = 0;
  const observe = replacement.replacementObservation(proof, url, async () => {
    wakes++;
    return 'answered';
  });
  assert.equal(await observe([h.worker]), false);
  assert.equal(wakes, 0);
  assert.equal(await observe([]), false);
  assert.equal(await observe([]), false);
  assert.equal(await observe([h.worker]), false);
  assert.equal(wakes, 1);
  assert.equal(await observe([h.openRealm()]), true);
});

test('retries transient wakes at most three times, without marking replacement', async () => {
  const proof = { observe: async () => false };
  let time = 0;
  let wakes = 0;
  const observe = replacement.replacementObservation(
    proof,
    url,
    async () => {
      wakes++;
      return 'extension-loading';
    },
    () => time,
  );
  assert.equal(await observe([]), false);
  assert.equal(await observe([]), false);
  assert.equal(wakes, 1);
  time += 250;
  assert.equal(await observe([]), false);
  time += 250;
  assert.equal(await observe([]), false);
  time += 250;
  assert.equal(await observe([]), false);
  assert.equal(wakes, 3);
});

test('wake classification is fixed and unknown browser or identity errors stay fatal', () => {
  const category = replacement.classifyWakeFailure;
  assert.equal(
    category(new Error('page.goto: net::ERR_BLOCKED_BY_CLIENT at secret')),
    'extension-loading',
  );
  assert.equal(
    category(new Error('Could not establish connection. Receiving end does not exist')),
    'runtime-receiver-missing',
  );
  assert.equal(category(new Error('Execution context was destroyed')), 'context-replaced');
  assert.equal(category(new Error('Wrong extension identity at wake')), null);
  assert.equal(category(new Error('Page closed')), null);
});

test('never wakes or accepts ambiguous replacement workers', async () => {
  const h = workerHarness();
  const proof = createReloadProbe(url, id);
  await proof.arm(h.worker);
  await proof.invoke(h.worker, h.clickReload);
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
  witness.markWake('extension-loading');
  witness.markLoadError();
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
    wakeOutcomes: ['extension-loading'],
    loadError: true,
  });
});

test('developer reload verifies the exact visible extension before clicking once', async () => {
  let activeURL;
  let shownId = id;
  let switched = false;
  let reloads = 0;
  let loadError;
  let reportLoadError;
  const visible = { waitFor: async () => {} };
  const page = {
    goto: async (url) => {
      activeURL = url;
    },
    url: () => activeURL,
    evaluate: async () => loadError === true,
    locator: (selector) => {
      if (selector === 'extensions-toolbar #devMode') {
        return {
          ...visible,
          getAttribute: async () => null,
          click: async () => {
            switched = true;
          },
        };
      }
      assert.equal(selector, 'extensions-detail-view');
      assert.equal(switched, true);
      return {
        locator: (child) => {
          assert.equal(child, '#dev-reload-button');
          return {
            ...visible,
            click: async () => {
              reloads++;
            },
          };
        },
        evaluate: async (callback) => {
          return callback({
            data: { id: shownId },
            addEventListener: (event) => {
              assert.equal(event, 'load-error');
              reportLoadError = () => {
                loadError = true;
              };
            },
          });
        },
      };
    },
  };
  const { click, loadFailed } = await replacement.prepareDeveloperReload(
    { newPage: async () => page },
    id,
  );
  assert.equal(reloads, 0);
  shownId = 'pppppppppppppppppppppppppppppppp';
  await assert.rejects(click, /Wrong extension detail/);
  assert.equal(reloads, 0);
  shownId = id;
  await click();
  assert.equal(reloads, 1);
  assert.equal(await loadFailed(), false);
  reportLoadError();
  assert.equal(await loadFailed(), true);
});
