// Run against a built extension with only the Trakt HTTP endpoint redirected to loopback.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { startFixture, titles, ids } = require('./e2-fixture.cjs');
const pattern = 'http://127.0.0.1/*';
const extension = path.resolve('.output/chrome-mv3');
const profile = process.env.E2_PROFILE;
const timeout = 25000;

async function until(label, fn, ms = timeout) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const result = await fn();
    if (result) return result;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error('Timed out: ' + label);
}
async function start(dir) {
  const ctx = await chromium.launchPersistentContext(dir, {
    channel: 'chromium',
    headless: true,
    args: [
      '--disable-extensions-except=' + extension,
      '--load-extension=' + extension,
      '--no-proxy-server',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  });
  await ctx.route(/^https?:\/\//, (route) =>
    new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort(),
  );
  const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker', { timeout }));
  return {
    ctx,
    worker,
    id: new URL(worker.url()).host,
    url: 'chrome-extension://' + new URL(worker.url()).host,
  };
}
// Browser profile grant provisioning is a setup seam, not permission-dialog coverage.
// Only a disposable profile is modified, while Chrome is closed.
async function provision(dir, id) {
  for (const name of ['Preferences', 'Secure Preferences']) {
    const file = path.join(dir, 'Default', name);
    let data;
    try {
      data = JSON.parse(await fs.readFile(file, 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    const entry = data.extensions?.settings?.[id];
    if (!entry) continue;
    for (const key of [
      'active_permissions',
      'granted_permissions',
      'runtime_granted_permissions',
    ]) {
      const perms = (entry[key] ||= {});
      perms.explicit_host = [...new Set([...(perms.explicit_host || []), pattern])];
    }
    await fs.writeFile(file, JSON.stringify(data));
    console.log('SETUP provisioned exact loopback grant in', name);
  }
}
async function snapshot(page) {
  return page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('omniscrobbler-ledger');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(['events', 'queue', 'receipts', 'sessions', 'meta']);
        const reads = Object.fromEntries(
          ['events', 'queue', 'receipts', 'sessions', 'meta'].map((name) => [
            name,
            tx.objectStore(name).getAll(),
          ]),
        );
        tx.oncomplete = () =>
          resolve(
            Object.fromEntries(Object.entries(reads).map(([name, req]) => [name, req.result])),
          );
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  });
}
const entry = (state, title) => state.events.find((row) => row.state.rawTitle === title);
const mutations = (fixture, title) =>
  fixture.requests.filter(
    (req) => req.type === 'mutation' && req.payload.movies[0].ids.trakt === ids[title],
  );
const titleText = (page, title) => page.getByText(title, { exact: true }).first();
const toast = (page) => page.locator('#omniscrobbler-toast-root');

async function diagnose(app, fixture) {
  if (!app) return;
  const pages = app.ctx.pages();
  for (const page of pages) {
    if (page.url().startsWith(fixture.origin)) {
      try {
        const evidence = await page.evaluate(() => {
          const video = document.querySelector('video');
          const root = document.getElementById('omniscrobbler-toast-root')?.shadowRoot;
          return {
            href: location.href,
            visibility: document.visibilityState,
            video: video && {
              currentTime: video.currentTime,
              duration: video.duration,
              paused: video.paused,
              ended: video.ended,
              readyState: video.readyState,
              error: video.error?.code,
            },
            toast: root?.querySelector('.eyebrow')?.textContent,
            title: root?.querySelector('.title')?.textContent,
            buttonLabels: Array.from(root?.querySelectorAll('button') ?? []).map(
              (button) => button.textContent,
            ),
          };
        });
        console.log('E2 PAGE EVIDENCE', JSON.stringify(evidence));
      } catch (error) {
        console.log('E2 PAGE DIAGNOSTIC UNAVAILABLE', String(error));
      }
    }
  }
  const extensionPage = pages.find((page) => page.url().startsWith(app.url));
  if (extensionPage) {
    try {
      const state = await snapshot(extensionPage);
      console.log('E2 LEDGER EVIDENCE', JSON.stringify(state));
      const setup = await extensionPage.evaluate(
        async (p) => ({
          granted: await chrome.permissions.contains({ origins: [p] }),
          registered: await chrome.scripting.getRegisteredContentScripts(),
          settings: (await chrome.storage.local.get('settings')).settings,
          lastRead: (await chrome.storage.local.get('lastRead:' + p))['lastRead:' + p],
        }),
        pattern,
      );
      console.log('E2 SETUP EVIDENCE', JSON.stringify(setup));
    } catch (error) {
      console.log('E2 LEDGER DIAGNOSTIC UNAVAILABLE', String(error));
    }
  }
  console.log('E2 LOOPBACK REQUEST EVIDENCE', JSON.stringify(fixture.requests));
}

async function main() {
  const dir = profile || (await fs.mkdtemp(path.join(os.tmpdir(), 'e2-chromium-')));
  const fixture = await startFixture(18765, process.env.E2_MEDIA);
  let app;
  try {
    app = await start(dir);
    console.log(
      'BROWSER',
      await app.ctx.browser()?.version(),
      'EXTENSION',
      app.id,
      'ORIGIN',
      fixture.origin,
    );
    const initial = await app.ctx.newPage();
    await initial.goto(app.url + '/options.html#history');
    await initial.getByText('No scrobbles yet.').waitFor({ timeout });
    const native = await snapshot(initial);
    assert(native.meta.some((row) => row.key === 'migrationVersion' && row.value === 1));
    assert.equal(
      await initial.evaluate((p) => chrome.permissions.contains({ origins: [p] }), pattern),
      false,
    );
    const id = app.id;
    await app.ctx.close();
    await provision(dir, id);
    app = await start(dir);
    assert.equal(app.id, id);
    const { ctx, url } = app;
    ctx.on('weberror', (error) => console.log('E2 WEB ERROR', error.error().message));
    ctx.on('console', (message) => {
      if (message.type() === 'error') console.log('E2 CONSOLE ERROR', message.text());
    });
    const settings = await ctx.newPage();
    await settings.goto(url + '/options.html#sites');
    // Never replace permissions.contains or remove. Fail setup if the browser did not accept the profile grant.
    assert.equal(
      await settings.evaluate((p) => chrome.permissions.contains({ origins: [p] }), pattern),
      true,
      'fixture grant provisioning failed',
    );
    const media = await ctx.newPage();
    await media.goto(fixture.origin + '/cancel');
    await media
      .locator('video')
      .evaluate(
        (v) =>
          new Promise((resolve) =>
            v.readyState >= 1
              ? resolve()
              : v.addEventListener('loadedmetadata', resolve, { once: true }),
          ),
      );
    assert.equal(await toast(media).count(), 0);
    await settings.evaluate(() =>
      chrome.storage.local.set({
        settings: {
          thresholds: { minDurationSeconds: 5, videoThreshold: 0.5 },
          undoWindowSeconds: 40,
        },
        'backends:trakt': { accessToken: 'e2-fixture-token', accountName: 'E2 fixture' },
      }),
    );
    // Actual application enableSite path; no native permission modal is claimed because host is pre-granted.
    await settings.getByRole('textbox', { name: 'Custom site URL or pattern' }).fill(pattern);
    await settings.getByRole('button', { name: 'Add site', exact: true }).click();
    await until('application dynamic registration', () =>
      settings.evaluate(
        async (p) =>
          (await chrome.scripting.getRegisteredContentScripts()).some((script) => script.id === p),
        pattern,
      ),
    );
    const history = await ctx.newPage();
    const popup = await ctx.newPage();
    const accounts = await ctx.newPage();
    await history.goto(url + '/options.html#history');
    await popup.goto(url + '/popup.html');
    await accounts.goto(url + '/options.html#accounts');
    await history.getByText('No scrobbles yet.').waitFor({ timeout });
    await accounts.getByText('E2 fixture', { exact: true }).waitFor({ timeout });
    await media.bringToFront();
    await media.getByRole('button', { name: 'Play fixture' }).click();
    await until('actual playback begins', () =>
      media.locator('video').evaluate((video) => video.currentTime > 0.25 && !video.paused),
    );
    console.log('E2 PLAYBACK STARTED', titles.cancel);
    await toast(media).getByText('Scrobbling', { exact: true }).waitFor({ timeout: 40000 });
    const queued = await snapshot(history);
    const cancelled = entry(queued, titles.cancel);
    assert(
      cancelled &&
        cancelled.status === 'queued' &&
        cancelled.resolved?.ids?.trakt === ids[titles.cancel],
    );
    assert(
      queued.queue.some(
        (job) =>
          job.eventId === cancelled.id && job.backendId === 'trakt' && job.status === 'pending',
      ),
    );
    assert(
      queued.sessions.some(
        (session) => session.occurrenceId === cancelled.id && session.watchedSeconds > 0,
      ),
    );
    assert.equal(
      mutations(fixture, titles.cancel).length,
      0,
      'must cancel before dispatch, not after a delayed response',
    );
    await toast(media).getByRole('button', { name: 'Cancel', exact: true }).click();
    await until('cancelled occurrence', async () => {
      const state = await snapshot(history);
      return (
        entry(state, titles.cancel)?.lastError === 'Cancelled by user' &&
        !state.queue.some((job) => job.eventId === cancelled.id)
      );
    });
    await history.getByText('Void', { exact: true }).first().waitFor({ timeout });
    await popup.getByText('VOID', { exact: true }).first().waitFor({ timeout });
    await history.evaluate(() => chrome.runtime.sendMessage({ type: 'sync-now' }));
    assert.equal(mutations(fixture, titles.cancel).length, 0);
    console.log(
      'PASS E2-01 real content toast Cancel before committed claim; live History/Popup and zero mutations',
      cancelled.id,
    );
    // Same tab, new identity, natural real playback, actual resolver and queued ID.
    await media.goto(fixture.origin + '/deliver');
    await media.getByRole('button', { name: 'Play fixture' }).click();
    await toast(media).getByText('Scrobbling', { exact: true }).waitFor({ timeout: 40000 });
    const delivery = entry(await snapshot(history), titles.deliver);
    assert(delivery?.status === 'queued' && delivery.resolved?.ids?.trakt === ids[titles.deliver]);
    assert(
      fixture.requests.some(
        (req) => req.type === 'search' && req.query.toLowerCase() === titles.deliver.toLowerCase(),
      ),
    );
    await titleText(history, titles.deliver).waitFor({ timeout });
    await titleText(popup, titles.deliver).waitFor({ timeout });
    await history.evaluate(() => chrome.runtime.sendMessage({ type: 'sync-now' }));
    await until('successful ledger receipt', async () => {
      const state = await snapshot(history);
      return (
        entry(state, titles.deliver)?.status === 'sent' &&
        state.receipts.some(
          (row) => row.eventId === delivery.id && row.backendId === 'trakt' && row.outcome === 'ok',
        ) &&
        !state.queue.some((row) => row.eventId === delivery.id)
      );
    });
    assert.equal(mutations(fixture, titles.deliver).length, 1);
    await accounts
      .getByText(/last delivery/)
      .first()
      .waitFor({ timeout });
    await popup.getByText('SENT', { exact: true }).first().waitFor({ timeout });
    const worker = ctx.serviceWorkers()[0] || app.worker;
    const cdp = await ctx.newCDPSession(history);
    try {
      await worker.evaluate(() => {
        globalThis.__e2Generation = 'before-restart';
      });
      await cdp.send('ServiceWorker.enable');
      await cdp.send('ServiceWorker.stopAllWorkers');
      await history.evaluate(() => chrome.runtime.sendMessage({ type: 'sync-now' }));
      const fresh = ctx.serviceWorkers()[0] || worker;
      assert.equal(await fresh.evaluate(() => globalThis.__e2Generation), undefined);
    } finally {
      await cdp.detach();
    }
    await Promise.all([history.reload(), popup.reload(), accounts.reload()]);
    await titleText(history, titles.deliver).waitFor({ timeout });
    await popup.getByText('SENT', { exact: true }).first().waitFor({ timeout });
    await accounts
      .getByText(/last delivery/)
      .first()
      .waitFor({ timeout });
    await media.goto(fixture.origin + '/deliver');
    await media.getByRole('button', { name: 'Play fixture' }).click();
    await until(
      'reentry playback observed',
      () => media.locator('video').evaluate((v) => v.currentTime >= 14),
      30000,
    );
    await history.evaluate(() => chrome.runtime.sendMessage({ type: 'sync-now' }));
    const after = await snapshot(history);
    assert.equal(after.events.filter((row) => row.state.rawTitle === titles.deliver).length, 1);
    assert.equal(entry(after, titles.deliver).id, delivery.id);
    assert.equal(mutations(fixture, titles.deliver).length, 1);
    assert.equal(mutations(fixture, titles.cancel).length, 0);
    assert.deepEqual(
      await history.evaluate(() =>
        chrome.storage.local.get(['history', 'queue', 'receipts', 'sessions', 'session']),
      ),
      {},
    );
    console.log(
      'PASS E2-03 real capture/resolve/ledger/receipt/UI and restart/reentry',
      delivery.id,
    );
    // Exercise live revocation while an active session is below its completion threshold.
    await media.goto(fixture.origin + '/revoke');
    await media.getByRole('button', { name: 'Play fixture' }).click();
    await until('active revocation session', async () =>
      (await snapshot(history)).sessions.some(
        (row) => row.rawTitle === titles.revoke && !row.scrobbled,
      ),
    );
    // Close Sites view so background onRemoved, not its independent UI reconcile, is responsible.
    await settings.close();
    assert.equal(
      await history.evaluate((p) => chrome.permissions.remove({ origins: [p] }), pattern),
      true,
    );
    await until('background permission revocation and session prune', async () => {
      const grants = await history.evaluate(
        async (p) => ({
          granted: await chrome.permissions.contains({ origins: [p] }),
          registered: (await chrome.scripting.getRegisteredContentScripts()).some(
            (script) => script.id === p,
          ),
        }),
        pattern,
      );
      return (
        !grants.granted &&
        !grants.registered &&
        !(await snapshot(history)).sessions.some((row) => row.url.startsWith(fixture.origin))
      );
    });
    const newTab = await ctx.newPage();
    await newTab.goto(fixture.origin + '/ungranted');
    await newTab.getByRole('button', { name: 'Play fixture' }).click();
    await until(
      'ungranted playback',
      () => newTab.locator('video').evaluate((v) => v.currentTime >= 14),
      30000,
    );
    assert.equal(await toast(newTab).count(), 0);
    const revoked = await snapshot(history);
    assert(!entry(revoked, titles.revoke));
    assert(!entry(revoked, titles.ungranted));
    assert(!revoked.sessions.some((row) => row.url.startsWith(fixture.origin)));
    assert.equal(
      mutations(fixture, titles.revoke).length + mutations(fixture, titles.ungranted).length,
      0,
    );
    console.log(
      'PASS E2-02 real permissions.remove/onRemoved, unregister, session prune and denied subsequent capture',
    );
    console.log('E2 CHROMIUM SUMMARY 3/3; native grant dialog remains manual');
  } catch (error) {
    await diagnose(app, fixture).catch((failure) =>
      console.log('E2 DIAGNOSTIC FAILED', String(failure)),
    );
    throw error;
  } finally {
    if (app) await app.ctx.close().catch(() => {});
    await fixture.close();
    if (!profile) await fs.rm(dir, { recursive: true, force: true });
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
