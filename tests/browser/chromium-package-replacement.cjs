const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const { finishWithoutMasking, removeFixtureProfile } = require('./ui-run-lifecycle.cjs');

const scope = 'http://127.0.0.1/*';
const title = 'Exact Chromium replacement fixture';

async function playbackFixture(mediaFile) {
  const media = await fs.readFile(mediaFile);
  const html = Buffer.from(
    '<!doctype html><title>' +
      title +
      '</title><video muted controls preload="auto" width="480" height="270" src="/media.webm"></video>' +
      '<button onclick="document.querySelector(\'video\').play()">Start fixture video</button>' +
      '<script>window.fixtureDocument = crypto.randomUUID()</script>',
  );
  let unexpected = 0;
  const server = http.createServer((req, res) => {
    const mediaRequest = req.url === '/media.webm';
    if (req.method !== 'GET' || (!mediaRequest && req.url !== '/watch')) {
      if (req.url !== '/favicon.ico') unexpected++;
      res.writeHead(404).end();
      return;
    }
    const bytes = mediaRequest ? media : html;
    res
      .writeHead(200, {
        'content-type': mediaRequest ? 'video/webm' : 'text/html; charset=utf-8',
        'content-length': bytes.length,
        'cache-control': 'no-store',
      })
      .end(bytes);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    url: 'http://127.0.0.1:' + server.address().port + '/watch',
    unexpected: () => unexpected,
    close: async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

async function stage(archive, stamp, sha, directory) {
  assert(archive && stamp && /^[0-9a-f]{40}$/.test(sha ?? ''), 'Exact package inputs are required');
  const { stdout } = await promisify(execFile)(
    'python3',
    [path.join(__dirname, 'chromium-zip-stage.py'), archive, stamp, sha, directory],
    { timeout: 15_000, maxBuffer: 4096 },
  );
  return JSON.parse(stdout);
}

// Once Chrome has loaded the initial unpacked path, don't use a different install path
// or remove the extension: either could change its ID or clear its persisted data.
async function readScope(page) {
  return page.evaluate(async (pattern) => {
    const [permissions, regs, storage] = await Promise.all([
      chrome.permissions.getAll(),
      chrome.scripting.getRegisteredContentScripts(),
      chrome.storage.local.get(['trackedSiteIntent', 'siteAccessRecovery']),
    ]);
    const origins = permissions.origins ?? [];
    return {
      allowed: origins.includes(pattern),
      origins: [...origins].sort(),
      scripts: regs.map((row) => row.id).sort(),
      intent: storage.trackedSiteIntent ?? [],
      recovery: storage.siteAccessRecovery ?? [],
    };
  }, scope);
}

function noDelivery(state) {
  assert.equal(state.queue.length, 0);
  assert.equal(state.receipts.length, 0);
  return state;
}

function requireOne(state, id) {
  const { events } = noDelivery(state);
  assert.equal(events.length, 1);
  const row = events[0];
  assert.equal(row.state.rawTitle, title);
  assert.equal(row.startedOnly, true);
  if (id) assert.equal(row.id, id);
  return row;
}

// A Playwright Worker object (and sometimes the browser's CDP target) can survive
// an MV3 execution-context replacement. Compare the native runtime identity and a
// marker stored only in the old worker's global realm, not the handle identity.
function createReloadProbe(workerUrl, extensionId) {
  const marker = randomUUID();
  const key = '__omniscrobblerE2ArchiveReloadGeneration';
  const proof = { key, marker, extensionId };
  let phase = 'initial';

  return {
    async arm(worker) {
      assert.equal(phase, 'initial');
      assert.equal(worker.url(), workerUrl);
      assert.equal(
        await worker.evaluate(({ key, marker, extensionId }) => {
          if (chrome.runtime.id !== extensionId || Object.hasOwn(globalThis, key)) return false;
          globalThis[key] = marker;
          return globalThis[key] === marker;
        }, proof),
        true,
        'The preceding package must own a fresh old-worker marker',
      );
      phase = 'armed';
    },

    async invoke(worker) {
      assert.equal(phase, 'armed');
      assert.equal(worker.url(), workerUrl);
      assert.equal(
        await worker.evaluate(({ key, marker, extensionId }) => {
          if (chrome.runtime.id !== extensionId || globalThis[key] !== marker) return false;
          // Send the evaluation acknowledgement before the browser destroys this realm.
          setTimeout(() => chrome.runtime.reload(), 100);
          return true;
        }, proof),
        true,
        'Native reload must be invoked from the same marked old runtime',
      );
      phase = 'invoked';
    },

    async observe(workers) {
      assert.equal(phase, 'invoked');
      const exact = workers.filter((worker) => worker.url() === workerUrl);
      assert(exact.length <= 1, 'Ambiguous extension worker after reload');
      if (!exact.length) return false;
      let realm;
      try {
        realm = await exact[0].evaluate(
          (key) => ({
            extensionId: chrome.runtime.id,
            hasMarker: Object.hasOwn(globalThis, key),
            marker: globalThis[key] ?? null,
          }),
          key,
        );
      } catch (error) {
        if (/(?:Service worker restarted|Execution context was destroyed)/i.test(error.message)) {
          return false;
        }
        throw error;
      }
      assert.equal(realm.extensionId, extensionId, 'Reload returned a different runtime identity');
      if (realm.hasMarker && realm.marker === marker) return false;
      assert.deepEqual(
        { hasMarker: realm.hasMarker, marker: realm.marker },
        { hasMarker: false, marker: null },
        'Replacement runtime must not carry a copied or overwritten worker marker',
      );
      return true;
    },
  };
}

// A reload can leave no worker at all until a runtime event. Wake once, and only
// in that observed state; neither an extension page nor a wake response proves replacement.
function replacementObservation(probe, workerUrl, wake) {
  let woke = false;
  return async (workers) => {
    if (await probe.observe(workers)) return true;
    if (!woke && !workers.some((worker) => worker.url() === workerUrl)) {
      woke = true;
      await wake();
    }
    return false;
  };
}

// Navigation on the original Options page can destroy its CDP session during reload.
// Observe from a blank page, without attaching a debugger to the worker or starting it.
function collectWorkerTransitions(cdp, workerUrl) {
  const versions = [];
  const targets = new Set();
  let old = null;
  let reloadInvoked = false;
  let wakeRequested = false;
  const remember = (array, item) => {
    if (array.length === 64) array.shift();
    array.push(item);
  };
  const targetSeen = ({ targetInfo }) => {
    if (targetInfo.type === 'service_worker' && targetInfo.url === workerUrl)
      targets.add(targetInfo.targetId);
  };
  const targetGone = ({ targetId }) => targets.delete(targetId);
  const workerVersions = ({ versions: rows }) => {
    for (const row of rows) {
      if (row.scriptURL !== workerUrl) continue;
      remember(versions, {
        version: row.versionId,
        state: row.status,
        running: row.runningStatus,
        afterInvocation: reloadInvoked,
      });
    }
  };
  cdp.on('Target.targetCreated', targetSeen);
  cdp.on('Target.targetInfoChanged', targetSeen);
  cdp.on('Target.targetDestroyed', targetGone);
  cdp.on('ServiceWorker.workerVersionUpdated', workerVersions);
  return {
    async start() {
      await cdp.send('Target.setDiscoverTargets', { discover: true });
      await cdp.send('ServiceWorker.enable');
      const { targetInfos } = await cdp.send('Target.getTargets');
      for (const targetInfo of targetInfos) targetSeen({ targetInfo });
    },
    markInvocation() {
      old = { versions: [...new Set(versions.map((row) => row.version))], targets: [...targets] };
      reloadInvoked = true;
    },
    markWake() {
      wakeRequested = true;
    },
    snapshot() {
      return { old, currentTargets: [...targets], versions: [...versions], wakeRequested };
    },
  };
}

async function runChromiumPackageReplacement({
  start,
  provision,
  verifyServedBuild,
  snapshot,
  until,
}) {
  assert.equal(
    process.platform,
    'linux',
    'The unpacked replacement test uses Linux rename semantics',
  );
  const e = process.env;
  assert(e.E2_EVIDENCE_DIR && e.E2_REPLACEMENT_MEDIA);
  await fs.mkdir(e.E2_EVIDENCE_DIR, { recursive: true });
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'omni-chrome-reload-'));
  const profile = path.join(root, 'profile');
  const extension = path.join(root, 'extension');
  const next = path.join(root, 'next');
  let app;
  let fixture;
  let evidenceSession;
  return finishWithoutMasking(async () => {
    const previous = await stage(
      e.E2_PRIOR_CHROME_ARCHIVE,
      e.E2_PRIOR_CHROME_STAMP,
      e.E2_PRIOR_CHROME_SHA,
      extension,
    );
    const candidate = await stage(
      e.E2_CANDIDATE_CHROME_ARCHIVE,
      e.E2_BUILD_STAMP,
      e.E2_CANDIDATE_CHROME_SHA,
      next,
    );
    assert.notEqual(previous.sha, candidate.sha);
    assert.notEqual(previous.memberDigest, candidate.memberDigest);
    fixture = await playbackFixture(e.E2_REPLACEMENT_MEDIA);
    app = await start(profile, null, null, extension);
    const cold = await app.ctx.newPage();
    await cold.goto(app.url + '/options.html#history');
    await verifyServedBuild(cold, e.E2_PRIOR_CHROME_STAMP);
    await cold.getByText('No scrobbles yet.').waitFor();
    assert.deepEqual(await readScope(cold), {
      allowed: false,
      origins: [],
      scripts: [],
      intent: [],
      recovery: [],
    });
    assert.equal(noDelivery(await snapshot(cold)).events.length, 0);
    const id = app.id;
    await app.ctx.close();
    app = undefined;
    // This is the existing fixture-profile consent setup, not a native prompt proof.
    await provision(profile, id);
    app = await start(profile, null, null, extension);
    assert.equal(app.id, id);
    const original = await app.ctx.newPage();
    await original.goto(app.url + '/options.html#sites');
    await verifyServedBuild(original, e.E2_PRIOR_CHROME_STAMP);
    const scopeGranted = await readScope(original);
    assert.deepEqual(scopeGranted, {
      allowed: true,
      origins: [scope],
      scripts: [],
      intent: [],
      recovery: [],
    });
    await original.getByRole('textbox', { name: 'Website address' }).fill(scope);
    await original.getByRole('button', { name: 'Add site', exact: true }).click();
    await original.getByRole('button', { name: 'Manage tracked sites (1)', exact: true }).waitFor();
    const activeScope = {
      allowed: true,
      origins: [scope],
      scripts: [scope],
      intent: [scope],
      recovery: [],
    };
    assert.deepEqual(await readScope(original), activeScope);
    const player = await app.ctx.newPage();
    assert.equal((await player.goto(fixture.url))?.status(), 200);
    const marker = await player.evaluate(() => window.fixtureDocument);
    assert.match(marker, /^[a-f0-9-]{36}$/);
    const play = player.getByRole('button', { name: 'Start fixture video', exact: true });
    await play.click();
    const firstState = await until('one prior durable playback', async () => {
      const state = noDelivery(await snapshot(original));
      return state.events.length ? state : false;
    });
    const first = requireOne(firstState);
    const oldWorker = app.worker;
    const reload = createReloadProbe(oldWorker.url(), id);
    await reload.arm(oldWorker);
    const witnessPage = await app.ctx.newPage();
    evidenceSession = await app.ctx.newCDPSession(witnessPage);
    const transitions = collectWorkerTransitions(evidenceSession, oldWorker.url());
    await transitions.start();
    const browserProduct = (await evidenceSession.send('Browser.getVersion')).product;
    assert.match(browserProduct, /^(?:Chrome|Chromium|HeadlessChrome)\/[0-9]+(?:\.[0-9]+){3}$/);
    // Keep the registered unpacked path stable. Never uninstall, regrant, or
    // open a new profile as a substitute for the existing installation.
    await fs.rename(extension, path.join(root, 'previous'));
    await fs.rename(next, extension);
    transitions.markInvocation();
    await reload.invoke(oldWorker);
    let wakePage;
    const observe = replacementObservation(reload, oldWorker.url(), async () => {
      transitions.markWake();
      wakePage = await app.ctx.newPage();
      await wakePage.goto(app.url + '/options.html#history', {
        waitUntil: 'domcontentloaded',
        timeout: 5000,
      });
      await wakePage.evaluate(async (expectedId) => {
        if (chrome.runtime.id !== expectedId) throw new Error('Wrong extension identity at wake');
        await chrome.runtime.sendMessage({ type: 'triage-list' });
      }, id);
    });
    try {
      await until(
        'native reload replaced the marked worker execution context',
        () => observe(app.ctx.serviceWorkers()),
        20_000,
      );
    } catch (error) {
      // Exact package/browser proof for failure triage, not an alternate acceptance path.
      await fs.writeFile(
        path.join(e.E2_EVIDENCE_DIR, 'package-replacement-transition.json'),
        JSON.stringify(
          { status: 'FAIL', previous, candidate, browserProduct, ...transitions.snapshot() },
          null,
          2,
        ) + '\n',
        { flag: 'wx' },
      );
      throw error;
    }
    const reviewed = wakePage ?? (await app.ctx.newPage());
    await reviewed.goto(app.url + '/options.html#history');
    const runtime = await verifyServedBuild(reviewed, e.E2_BUILD_STAMP);
    assert.equal(runtime.digest, candidate.memberDigest);
    await reviewed.getByText(title, { exact: true }).first().waitFor();
    const postReload = requireOne(await snapshot(reviewed), first.id);
    await until(
      'reconciled exact existing consent',
      async () => JSON.stringify(await readScope(reviewed)) === JSON.stringify(activeScope),
    );
    await player.bringToFront();
    assert.equal(await player.evaluate(() => window.fixtureDocument), marker);
    await player.locator('video').evaluate((video) => video.pause());
    await play.click();
    const resumed = await until(
      'same durable playback advanced after Chromium reload',
      async () => {
        const state = await snapshot(reviewed);
        return requireOne(state, first.id).state.position > postReload.state.position + 0.25
          ? state
          : false;
      },
    );
    requireOne(resumed, first.id);
    assert.equal(await player.evaluate(() => window.fixtureDocument), marker);
    await reviewed.goto(app.url + '/options.html#sites');
    await reviewed.getByRole('button', { name: 'Manage tracked sites (1)', exact: true }).click();
    await reviewed.getByRole('button', { name: `Revoke ${scope}`, exact: true }).click();
    const revoked = await until('durable native revoke', async () => {
      const [state, permissions] = await Promise.all([snapshot(reviewed), readScope(reviewed)]);
      return !permissions.allowed &&
        !permissions.origins.length &&
        !permissions.scripts.length &&
        !permissions.intent.length &&
        !permissions.recovery.length &&
        !state.sessions.length
        ? noDelivery(state)
        : false;
    });
    requireOne(revoked, first.id);
    await player.bringToFront();
    const time = await player.locator('video').evaluate((video) => video.currentTime);
    await player.evaluate(() => window.dispatchEvent(new Event('scroll')));
    await until(
      'fixture kept playing after revoke',
      async () =>
        (await player.locator('video').evaluate((video) => video.currentTime)) > time + 0.8,
    );
    assert.deepEqual(noDelivery(await snapshot(reviewed)).events, revoked.events);
    assert.equal(await player.evaluate(() => window.fixtureDocument), marker);
    assert.equal(fixture.unexpected(), 0);
    const receipt = {
      schema: 1,
      status: 'PASS',
      previous,
      candidate,
      browserProduct,
      scope: 'linux-chromium-exact-zip-unpacked-reload-loopback',
      consentSetup: 'disposable-profile-pregrant',
      sameInstallation: true,
      samePlayerDocument: true,
      sameDurableOccurrence: true,
      workerReplaced: true,
      workerReplacementMethod: 'same-extension-id-and-fresh-worker-realm',
      workerTransitions: transitions.snapshot(),
      freshProgress: true,
      revoked: true,
      jobs: 0,
      receipts: 0,
      storeSigned: false,
    };
    await fs.writeFile(
      path.join(e.E2_EVIDENCE_DIR, 'package-replacement.json'),
      JSON.stringify(receipt, null, 2) + '\n',
      { flag: 'wx' },
    );
    console.log('PASS Chromium exact archive developer reload', JSON.stringify(receipt));
  }, [
    ['CDP witness', () => evidenceSession?.detach()],
    ['context', () => app?.ctx.close()],
    ['fixture', () => fixture?.close()],
    ['profile', () => removeFixtureProfile(root)],
  ]);
}

module.exports = {
  collectWorkerTransitions,
  createReloadProbe,
  replacementObservation,
  runChromiumPackageReplacement,
};
