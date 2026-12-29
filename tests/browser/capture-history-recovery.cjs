const assert = require('node:assert/strict');

const retained = 'https://127.0.0.1/*';
const endpoint = 'https://never-send-restart.invalid/hook';
const untrackedId = 'restart-no-longer-tracked';
const trackedId = 'restart-still-tracked';

function verifyRecoveryLedger(before, after) {
  assert.equal(before.events.length, 3, 'The two pending controls must exist before shutdown');
  assert.deepEqual(before.queue, []);
  assert.deepEqual(before.receipts, []);
  assert.equal(after.events.length, 3, 'A browser restart must not lose or duplicate History');
  const records = new Map(after.events.map((row) => [row.id, row]));
  const old = before.events.find(({ id }) => id !== untrackedId && id !== trackedId);
  const denied = before.events.find(({ id }) => id === untrackedId);
  const allowed = before.events.find(({ id }) => id === trackedId);
  assert(old?.startedOnly, 'The preceding entry must be a genuine Started observation');
  assert(
    denied?.resolutionPending && allowed?.resolutionPending,
    'Both pending controls are required',
  );
  assert.deepEqual(records.get(old.id), old, 'Approved History changed after browser restart');
  assert.deepEqual(
    records.get(untrackedId),
    {
      ...denied,
      destinationIds: [],
      resolutionPending: false,
    },
    'Revoked source became deliverable or lost its local observation',
  );
  const queued = records.get(trackedId);
  assert.equal(queued?.status, 'queued', 'Still-tracked control did not recover');
  assert.equal(queued.resolutionPending, false);
  assert.deepEqual(queued.destinationIds, ['webhook']);
  assert.equal(after.queue.length, 1, 'Exactly one independent control may be queued');
  assert.equal(after.queue[0].eventId, trackedId);
  assert.equal(after.queue[0].attempts, 0);
  assert.deepEqual(after.receipts, []);
}

async function readScopes(page, source) {
  return page.evaluate(
    async ([source, retained, endpoint]) => {
      const [grant, peer, destination, registrations, stored] = await Promise.all([
        chrome.permissions.contains({ origins: [source] }),
        chrome.permissions.contains({ origins: [retained] }),
        chrome.permissions.contains({ origins: [new URL(endpoint).origin + '/*'] }),
        chrome.scripting.getRegisteredContentScripts(),
        chrome.storage.local.get(['trackedSiteIntent', 'siteAccessRecovery']),
      ]);
      return {
        grant,
        peer,
        destination,
        registrations: registrations.map(({ id }) => id).sort(),
        intent: (stored.trackedSiteIntent ?? []).slice().sort(),
        recoverable: (stored.siteAccessRecovery ?? []).includes(source),
      };
    },
    [source, retained, endpoint],
  );
}

async function seedInterrupted(page, sourceUrl) {
  return page.evaluate(
    async ({ endpoint, retained, sourceUrl, untrackedId, trackedId }) => {
      const { settings, ['backends:webhook']: prior } = await chrome.storage.local.get([
        'settings',
        'backends:webhook',
      ]);
      if (
        prior ||
        (await chrome.permissions.contains({ origins: [new URL(endpoint).origin + '/*'] }))
      )
        throw new Error('Require a fresh profile without a real Webhook grant');
      await chrome.storage.local.set({
        'backends:webhook': { url: endpoint },
        settings: { ...settings, undoWindowSeconds: 300 },
      });
      await new Promise((resolve, reject) => {
        const open = indexedDB.open('omniscrobbler-ledger');
        open.onerror = () => reject(open.error);
        open.onupgradeneeded = () => open.transaction.abort();
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction('events', 'readwrite');
          const at = Date.now();
          for (const [id, url] of [
            [untrackedId, sourceUrl],
            [trackedId, new URL('/offline-fixture', retained.slice(0, -2)).href],
          ]) {
            tx.objectStore('events').add({
              id,
              createdAt: at,
              status: 'pending',
              attempts: 0,
              delivered: {},
              resolutionPending: true,
              destinationIds: ['webhook'],
              state: {
                connectorId: 'generic-video',
                kind: 'movie',
                rawTitle: id,
                progress: 0.91,
                paused: true,
                url,
                capturedAt: at,
              },
            });
          }
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onabort = () => {
            db.close();
            reject(tx.error);
          };
        };
      });
    },
    { endpoint, retained, sourceUrl, untrackedId, trackedId },
  );
}

async function runRevokedRecovery({
  app,
  page,
  source,
  url,
  open,
  stop,
  snapshot,
  verify,
  until,
  packageProof,
}) {
  const afterRevoke = {
    grant: false,
    peer: true,
    destination: false,
    registrations: [retained],
    intent: [retained],
    // Explicit Settings revoke removes the recovery reminder; no incidental regrant is claimed.
    recoverable: false,
  };
  assert.deepEqual(await readScopes(page, source), afterRevoke);
  // Wake the background after the long accessibility/playback test and bind the native realm.
  assert(await page.evaluate(() => chrome.runtime.sendMessage({ type: 'triage-list' })));
  const workers = app.ctx.serviceWorkers().filter((worker) => worker.url() === app.worker.url());
  assert.equal(workers.length, 1, 'Require one owned background worker before restart');
  const marker = crypto.randomUUID();
  assert.equal(
    await workers[0].evaluate((marker) => {
      globalThis.__omniRecoveryFixtureGeneration = marker;
      return globalThis.__omniRecoveryFixtureGeneration;
    }, marker),
    marker,
  );
  await seedInterrupted(page, url);
  const before = await snapshot(page);
  assert(before.events.some((row) => row.id === untrackedId && row.resolutionPending));
  assert(before.events.some((row) => row.id === trackedId && row.resolutionPending));
  assert.equal(before.queue.length + before.receipts.length, 0);
  await stop();
  assert.equal(app.ctx.pages().length, 0, 'The preceding persistent context did not close');
  const restarted = await open();
  assert.equal(restarted.id, app.id, 'The installed runtime identity must survive restart');
  assert.equal(
    await restarted.worker.evaluate(() => globalThis.__omniRecoveryFixtureGeneration),
    undefined,
  );
  const restored = await restarted.ctx.newPage();
  await restored.goto(restarted.url + '/options.html#history');
  const runtime = await verify(restored);
  assert.deepEqual(
    [runtime.sha, runtime.digest, runtime.files, runtime.version],
    [
      packageProof.sha,
      packageProof.memberDigest,
      packageProof.members,
      packageProof.extensionVersion,
    ],
  );
  const after = await until(
    'Chromium startup settles both seeded interrupted captures',
    async () => {
      const state = await snapshot(restored);
      return (
        state.events.length === 3 && state.events.every((row) => !row.resolutionPending) && state
      );
    },
  );
  verifyRecoveryLedger(before, after);
  assert.deepEqual(await readScopes(restored, source), afterRevoke);
  const cdp = await restarted.ctx.newCDPSession(restored);
  let browserVersion;
  try {
    const { product } = await cdp.send('Browser.getVersion');
    browserVersion = /^(?:Chrome|Chromium|HeadlessChrome)\/(\d+\.\d+\.\d+\.\d+)$/.exec(
      product,
    )?.[1];
    assert(browserVersion, 'Browser version must come from the running Chromium context');
  } finally {
    await cdp.detach();
  }
  return {
    ...packageProof,
    browserVersion,
    runtimeRestarted: true,
    sameExtension: true,
    revokedRecordLocal: true,
    independentlyAuthorizedQueueRows: after.queue.length,
    priorHistoryUnchanged: true,
    deliveryAttempts: after.queue[0].attempts,
    receipts: after.receipts.length,
  };
}

module.exports = { retained, runRevokedRecovery, verifyRecoveryLedger };
