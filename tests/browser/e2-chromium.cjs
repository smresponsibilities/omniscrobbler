// Run against a built extension with only the Trakt HTTP endpoint redirected to loopback.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { startFixture, titles, ids } = require('./e2-fixture.cjs');
const {
  finishWithoutMasking,
  removeFixtureProfile,
  uiExecutionLane,
} = require('./ui-run-lifecycle.cjs');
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
async function start(dir, publicDemo = null, nativeConsent = null, extensionDir = extension) {
  const { allowPublicRequest } = require('./capture-history-public.cjs');
  const ctx = await chromium.launchPersistentContext(dir, {
    channel: nativeConsent ? 'chrome' : 'chromium',
    executablePath:
      nativeConsent?.browser ??
      process.env.E2_CHROMIUM_EXECUTABLE ??
      process.env.E2_CHROMIUM_BINARY,
    headless: !nativeConsent,
    ...(nativeConsent ? { chromiumSandbox: true } : {}),
    ignoreDefaultArgs: ['--mute-audio', ...(nativeConsent ? ['--disable-extensions'] : [])],
    args: [
      ...(nativeConsent
        ? ['--lang=en-US', '--force-renderer-accessibility']
        : ['--disable-extensions-except=' + extensionDir, '--load-extension=' + extensionDir]),
      '--no-proxy-server',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1' +
        (publicDemo ? publicDemo.hosts.map((host) => ', EXCLUDE ' + host).join('') : ''),
    ],
  });
  try {
    await ctx.route(/^https?:\/\//, (route) =>
      (
        publicDemo
          ? allowPublicRequest(publicDemo, route.request())
          : new URL(route.request().url()).hostname === '127.0.0.1'
      )
        ? route.continue()
        : route.abort(),
    );
    const installed = nativeConsent ? await nativeConsent.install(ctx, extensionDir) : null;
    const expected = (worker) => !installed || new URL(worker.url()).host === installed.id;
    const worker =
      ctx.serviceWorkers().find(expected) ||
      (await ctx.waitForEvent('serviceworker', { timeout, predicate: expected }));
    return {
      ctx,
      worker,
      id: new URL(worker.url()).host,
      url: 'chrome-extension://' + new URL(worker.url()).host,
      installed,
    };
  } catch (error) {
    await ctx.close().catch(() => {});
    throw error;
  }
}
// Browser profile grant provisioning is a setup seam, not permission-dialog coverage.
// Only a disposable profile is modified, while Chrome is closed.
async function provision(dir, id, origins = [pattern]) {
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
      perms.explicit_host = [...new Set([...(perms.explicit_host || []), ...origins])];
    }
    await fs.writeFile(file, JSON.stringify(data));
    console.log('SETUP provisioned fixture host grants in', name);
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
          lastActivity: (await chrome.storage.local.get('lastActivity:' + p))['lastActivity:' + p],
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

async function verifyServedBuild(page, stampPath = process.env.E2_BUILD_STAMP) {
  if (!stampPath) return;
  const stamp = JSON.parse(await fs.readFile(stampPath, 'utf8'));
  const proof = await page.evaluate(
    async (paths) => {
      const files = [];
      for (const name of paths) {
        const response = await fetch(chrome.runtime.getURL(name), { cache: 'no-store' });
        if (!response.ok) throw new Error('Cannot read installed extension asset: ' + name);
        const bytes = await crypto.subtle.digest('SHA-256', await response.arrayBuffer());
        files.push([
          name,
          Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join(''),
        ]);
      }
      return { version: chrome.runtime.getManifest().version, files };
    },
    stamp.files.map(([name]) => name),
  );
  assert.equal(proof.version, stamp.version);
  assert.deepEqual(proof.files, stamp.files);
  const digest = createHash('sha256').update(JSON.stringify(proof.files)).digest('hex');
  assert.equal(digest, stamp.digest);
  const evidence = {
    scope: 'runtime-served-byte-match',
    sha: stamp.sha,
    digest,
    version: proof.version,
    files: proof.files.length,
  };
  if (process.env.E2_EVIDENCE_DIR) {
    await fs.writeFile(
      path.join(process.env.E2_EVIDENCE_DIR, 'runtime.json'),
      JSON.stringify(evidence, null, 2) + '\n',
    );
  }
  console.log('PASS installed extension asset bytes', JSON.stringify(evidence));
  return evidence;
}

// A separate disposable profile and synthetic reader DOM at the real origin, with
// all network traffic intercepted or denied. This is not a live MangaDex canary.
async function readerSpaJourney() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'e4-mangadex-'));
  const grant = '*://mangadex.org/*';
  const series = 'https://mangadex.org/title/2490ecf4-0eee-4349-8752-de63262d50e4/haru-no-umebi';
  const chapter = 'https://mangadex.org/chapter/88c830d7-2892-45a5-9e8c-b26ce590d605';
  let app;
  try {
    app = await start(dir);
    const initial = await app.ctx.newPage();
    await initial.goto(app.url + '/options.html#history');
    await initial.getByText('No scrobbles yet.').waitFor({ timeout });
    await verifyServedBuild(initial);
    const id = app.id;
    await app.ctx.close();
    await provision(dir, id, [grant]);
    app = await start(dir);
    let settings = await app.ctx.newPage();
    await settings.goto(app.url + '/options.html#sites');
    assert.equal(
      await settings.evaluate((p) => chrome.permissions.contains({ origins: [p] }), grant),
      true,
    );
    const customSite = settings.getByRole('textbox', { name: 'Website address' });
    await customSite.waitFor({ timeout });
    await settings.getByText('Loading site access…', { exact: true }).waitFor({
      state: 'hidden',
      timeout,
    });
    await customSite.fill(grant);
    await settings.getByRole('button', { name: 'Add site', exact: true }).click();
    await until('MangaDex application registration', () =>
      settings.evaluate(
        async (p) =>
          (await chrome.scripting.getRegisteredContentScripts()).some((script) => script.id === p),
        grant,
      ),
    );
    // An extension reload can leave durable intent and a browser grant but erase the
    // dynamic registration. Fail just the first reconciliation lock in the new UI.
    await settings.close();
    await app.worker.evaluate(
      (id) => chrome.scripting.unregisterContentScripts({ ids: [id] }),
      grant,
    );
    settings = await app.ctx.newPage();
    await settings.addInitScript(() => {
      const locks = navigator.locks;
      const request = locks.request.bind(locks);
      let failOnce = true;
      Object.defineProperty(locks, 'request', {
        configurable: true,
        value: (name, ...args) => {
          if (failOnce && name === 'omni:storage:site-registrations') {
            failOnce = false;
            return Promise.reject(new Error('CI transient registration lock failure'));
          }
          return request(name, ...args);
        },
      });
    });
    await settings.goto(app.url + '/options.html#sites');
    await settings
      .getByText('Unable to load site access. Retry before changing permissions.', { exact: true })
      .waitFor({ timeout });
    assert.equal(
      await settings
        .evaluate(
          async (origin) => ({
            allowed: await chrome.permissions.contains({ origins: [origin] }),
            registered: (await chrome.scripting.getRegisteredContentScripts()).some(
              (row) => row.id === origin,
            ),
          }),
          grant,
        )
        .then((snapshot) => snapshot.allowed && !snapshot.registered),
      true,
      'the existing host grant remains but tracking is not active before retry',
    );
    await settings.getByRole('button', { name: 'Retry loading site access', exact: true }).click();
    await settings
      .getByRole('button', { name: 'Manage tracked sites (1)', exact: true })
      .waitFor({ timeout });
    assert.equal(
      await settings.evaluate(
        async (origin) =>
          (await chrome.scripting.getRegisteredContentScripts()).some((row) => row.id === origin),
        grant,
      ),
      true,
      'Retry must restore the dynamic script without a new grant or reload',
    );
    console.log('PASS site access retry recovered the installed fixture registration');
    const reader = await app.ctx.newPage();
    await reader.route(series, (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><html><head><title>MangaDex</title></head><body>
          <button id="open">Open fixture oneshot</button>
          <script>document.getElementById('open').onclick=()=>{
            history.pushState({},'',${JSON.stringify(chapter)});
            document.title='Loading... - MangaDex';
            document.body.textContent='Loading';
            setTimeout(()=>{
              document.title='1 | Oneshot - Haru no Umebi - MangaDex';
              document.body.innerHTML='<div class="md--reader-header"><a class="reader--header-manga">Haru no Umebi</a><div class="reader--meta chapter">Oneshot</div><div class="reader--meta page">Pg. 1 / 79</div></div><div class="md--reader-pages"><div class="md--page"><img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"></div></div><button id="next">Next page</button>';
              document.getElementById('next').onclick=()=>{
                document.title='2 | Oneshot - Haru no Umebi - MangaDex';
                document.querySelector('.reader--meta.page').textContent='Pg. 2 / 79';
              };
            },2500);
          };</script></body></html>`,
      }),
    );
    await reader.goto(series);
    await reader.bringToFront();
    await until('MangaDex top-frame content document witness', () =>
      app.worker.evaluate(async (href) => {
        const tabs = await chrome.tabs.query({ url: href });
        if (tabs.length !== 1 || tabs[0].id === undefined || tabs[0].incognito) return false;
        try {
          const nonce = await chrome.tabs.sendMessage(
            tabs[0].id,
            { type: 'capture-document-witness' },
            { frameId: 0 },
          );
          return typeof nonce === 'string' && /^[a-f0-9]{32}$/.test(nonce);
        } catch (error) {
          if (/Receiving end does not exist/i.test(error.message)) return false;
          throw error;
        }
      }, series),
    );
    assert.equal((await snapshot(settings)).events.length, 0);
    await reader.getByRole('button', { name: 'Open fixture oneshot' }).click();
    await until('oneshot SPA durable start', async () =>
      entry(await snapshot(settings), 'Haru no Umebi - Oneshot'),
    );
    const started = entry(await snapshot(settings), 'Haru no Umebi - Oneshot');
    assert.equal(started.startedOnly, true);
    assert.equal(started.state.url, chapter);
    assert.equal(started.state.chapter, undefined);
    assert.equal(started.state.progress, 1 / 79);
    await reader.getByRole('button', { name: 'Next page' }).click();
    await until('oneshot next page checkpoint', async () => {
      const state = await snapshot(settings);
      return state.events.find((row) => row.id === started.id)?.state.progress === 2 / 79;
    });
    const result = await snapshot(settings);
    assert.equal(result.events.length, 1);
    assert.equal(result.events[0].id, started.id);
    assert.equal(result.queue.length, 0);
    if (process.env.E2_EVIDENCE_DIR) {
      await reader.screenshot({ path: path.join(process.env.E2_EVIDENCE_DIR, 'reader.png') });
      await settings.goto(app.url + '/options.html#history');
      const unfinished = settings.getByText(/Continue watching and reading/);
      await unfinished.click();
      await settings.getByText('Haru no Umebi - Oneshot', { exact: true }).first().waitFor();
      await settings.screenshot({ path: path.join(process.env.E2_EVIDENCE_DIR, 'history.png') });
    }
    console.log('PASS CHROMIUM MangaDex synthetic SPA oneshot start and stable checkpoint');
  } catch (error) {
    if (app && process.env.E2_EVIDENCE_DIR) {
      for (const [index, page] of app.ctx.pages().entries()) {
        await page
          .screenshot({ path: path.join(process.env.E2_EVIDENCE_DIR, 'failure-' + index + '.png') })
          .catch(() => {});
      }
    }
    throw error;
  } finally {
    if (app) await app.ctx.close().catch(() => {});
    await fs.rm(dir, { recursive: true, force: true });
  }
}

// Two independent browser profiles, the real Options UI and a conditional loopback object.
async function encryptedSyncJourney(fixture) {
  const seed = (await fs.readFile(path.join(__dirname, 'cs107-state.js'), 'utf8'))
    .trim()
    .replace(/;$/, '');
  const devices = [];
  const dirs = [];
  try {
    for (const name of ['a', 'b']) {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cs107-device-'));
      dirs.push(dir);
      let app = await start(dir);
      devices.push(app);
      const initial = await app.ctx.newPage();
      await initial.goto(app.url + '/options.html#history');
      await initial.getByText('No scrobbles yet.').waitFor({ timeout });
      await until('CS-107 migration', async () =>
        (await snapshot(initial)).meta.some((row) => row.key === 'migrationVersion'),
      );
      const id = app.id;
      await app.ctx.close();
      await provision(dir, id);
      app = await start(dir);
      devices[devices.length - 1] = app;
      const page = await app.ctx.newPage();
      await page.goto(app.url + '/options.html#preferences');
      assert.equal(
        await page.evaluate((p) => chrome.permissions.contains({ origins: [p] }), pattern),
        true,
      );
      app.page = page;
      app.state = (device) =>
        page.evaluate(
          '(' + seed + ')(' + JSON.stringify(device) + ', ' + JSON.stringify(fixture.origin) + ')',
        );
      await page.getByText('Encrypted history sync', { exact: true }).click();
      await app.state(name);
    }
    const [a, b] = devices;
    async function sync(device, passphrase, initialize, success) {
      const page = device.page;
      await page.getByLabel('HTTPS object URL').fill(fixture.origin + '/cs107/object');
      await page
        .getByLabel('Authorization (Bearer required for Gist)')
        .fill('Bearer fixture-sync-token');
      await page.getByLabel('Passphrase', { exact: true }).fill(passphrase);
      await page.getByLabel('Create object only if missing').setChecked(initialize);
      await page.getByRole('button', { name: 'Synchronize encrypted history' }).click();
      const status = page
        .locator('section')
        .filter({ hasText: 'Encrypted history sync (preview)' })
        .locator('[role="status"], [role="alert"]')
        .filter({ hasText: /Encrypted history synchronized|Sync did not complete/ });
      await status.waitFor({ timeout: 60000 });
      assert.match(
        await status.textContent(),
        success ? /Encrypted history synchronized/ : /Sync did not complete/,
      );
    }
    const pass = 'fixture passphrase 107';
    await sync(a, pass, true, true);
    await sync(b, pass, false, true);
    await sync(a, pass, false, true);
    for (const device of devices) {
      const state = await device.state(null);
      assert.deepEqual(state.records, ['cs107-device-a', 'cs107-device-b']);
      assert.deepEqual(state.pins, state.records);
      assert.equal(state.audits.length, 2);
      assert.equal(state.authority.length, 1);
      assert.equal(state.queue, 0);
      assert.equal(state.receipts, 0);
    }
    const before = await b.state(null);
    const writes = () => fixture.requests.filter((row) => row.type === 'cs107-write').length;
    assert.equal(writes(), 3);
    await sync(b, 'wrong fixture passphrase', false, false);
    assert.deepEqual(await b.state(null), before);
    assert.equal(writes(), 3);
    assert((await fetch(fixture.origin + '/cs107/tamper', { method: 'POST' })).ok);
    await sync(b, pass, false, false);
    assert.deepEqual(await b.state(null), before);
    assert.equal(writes(), 3);
    console.log('PASS CS-107 CHROMIUM encrypted two-profile convergence and tamper rejection');
  } finally {
    for (const app of devices) await app.ctx.close().catch(() => {});
    for (const dir of dirs) await fs.rm(dir, { recursive: true, force: true });
  }
}

// Playwright can click an element in a background page without activating it.
async function playForeground(page) {
  await page.bringToFront();
  await until(
    'fixture media has foreground visibility',
    () => page.evaluate(() => document.visibilityState === 'visible' && document.hasFocus()),
    5000,
  );
  await page.getByRole('button', { name: 'Play fixture' }).click();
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
    // The empty History view can render before asynchronous ledger migration completes.
    await until('initial ledger migration committed', async () =>
      (await snapshot(initial)).meta.some(
        (row) => row.key === 'migrationVersion' && row.value === 1,
      ),
    );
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
    await settings.getByRole('button', { name: 'All', exact: true }).waitFor({ timeout });
    assert.equal(await settings.locator('.site-list li').count(), 0);
    await settings.getByRole('button', { name: 'Manga & Manhwa', exact: true }).click();
    await until('category shows a bounded list', async () => {
      return (await settings.locator('.site-list li').count()) === 12;
    });
    await settings.getByRole('button', { name: 'All', exact: true }).click();
    assert.equal(await settings.locator('.site-list li').count(), 0);
    await settings.getByRole('button', { name: 'Books & Web Novels', exact: true }).click();
    const siteSearch = settings.getByRole('searchbox', { name: 'Filter preloaded sites' });
    await siteSearch.fill('MangaDex');
    await settings.getByRole('checkbox', { name: 'MangaDex', exact: true }).waitFor({ timeout });
    assert.equal(await settings.locator('.site-list li').count(), 1);
    await siteSearch.fill('');
    await settings.getByRole('button', { name: 'All', exact: true }).click();
    assert.equal(await settings.locator('.site-list li').count(), 0);
    const screenDir = path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'e4-screens-chromium');
    await fs.mkdir(screenDir, { recursive: true });
    const catalog = [
      ['Video Platforms', 28],
      ['Movies & TV', 61],
      ['Anime', 15],
      ['Manga & Manhwa', 21],
      ['Webtoons', 17],
      ['Books & Web Novels', 41],
    ];
    await settings.screenshot({ path: path.join(screenDir, 'sites-all.png') });
    const seen = new Set();
    for (const [category, count] of catalog) {
      await settings.getByRole('button', { name: category, exact: true }).click();
      const rows = settings.locator('.site-list li');
      await until('initial category page', async () => {
        return (await rows.count()) === Math.min(12, count);
      });
      await settings.screenshot({
        path: path.join(screenDir, category.replace(/[^a-z]/gi, '-') + '.png'),
      });
      while ((await rows.count()) < count) {
        const previous = await rows.count();
        await settings.getByRole('button', { name: /^Show more/ }).click();
        await until('expanded catalog', async () => (await rows.count()) > previous);
      }
      assert.equal(await rows.count(), count);
      for (const label of await rows.locator('.name').allTextContents()) {
        assert(label.trim());
        assert(!seen.has(label), 'duplicate catalog label: ' + label);
        seen.add(label);
      }
    }
    assert.equal(seen.size, 183);
    console.log('PASS CHROMIUM all 183 catalog rows render');
    await settings.getByRole('button', { name: 'All', exact: true }).click();
    for (const [tab, heading] of [
      ['history', 'History'],
      ['stats', 'Activity'],
      ['accounts', 'Accounts'],
      ['library', 'Library'],
      ['preferences', 'Cleanup rules'],
    ]) {
      await settings.goto(url + '/options.html#' + tab);
      await settings.getByRole('heading', { name: heading, exact: true }).waitFor({ timeout });
      await settings.screenshot({ path: path.join(screenDir, tab + '.png'), fullPage: true });
      if (tab === 'preferences') {
        await settings.getByText('AI tie-breaker', { exact: true }).first().click();
        await settings.getByRole('heading', { name: 'Backup', exact: true }).waitFor({ timeout });
        await settings.screenshot({
          path: path.join(screenDir, 'preferences-expanded.png'),
          fullPage: true,
        });
      }
    }
    await settings.goto(url + '/popup.html');
    await settings.getByText('Playing', { exact: true }).waitFor({ timeout });
    await settings.screenshot({ path: path.join(screenDir, 'popup.png'), fullPage: true });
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
    await settings.getByRole('textbox', { name: 'Website address' }).fill(pattern);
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
    await until('local start before completion', async () => {
      const state = await snapshot(history);
      return entry(state, titles.cancel)?.startedOnly === true && state.queue.length === 0;
    });
    const started = entry(await snapshot(history), titles.cancel);
    assert(started?.id);
    await toast(media).getByText('Queued to send', { exact: true }).waitFor({ timeout: 40000 });
    const queued = await snapshot(history);
    const cancelled = entry(queued, titles.cancel);
    assert.equal(cancelled?.id, started.id);
    assert.equal(cancelled?.startedOnly, false);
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
    await playForeground(media);
    await toast(media).getByText('Queued to send', { exact: true }).waitFor({ timeout: 40000 });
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
    // Probe the exact production lock namespace across independent extension pages.
    // No provider credentials or network requests are needed for this primitive test.
    const lockName = 'omni:music-mode:listenbrainz';
    const owner = await ctx.newPage();
    try {
      await owner.goto(url + '/options.html#history');
      const acquired = await owner.evaluate(
        (name) =>
          new Promise((resolve, reject) => {
            navigator.locks
              .request(name, { ifAvailable: true }, (lock) => {
                resolve(!!lock);
                return lock ? new Promise(() => {}) : undefined;
              })
              .catch(reject);
          }),
        lockName,
      );
      assert.equal(acquired, true);
      const compete = (name) =>
        accounts.evaluate(
          (key) => navigator.locks.request(key, { ifAvailable: true }, (lock) => !!lock),
          name,
        );
      assert.equal(await compete(lockName), false);
      assert.equal(await compete('omni:music-mode:lastfm'), true);
      await owner.close();
      await until('closed extension view releases music mode', () => compete(lockName));
      console.log('PASS CHROMIUM native music mode lock contention and owner close');
    } finally {
      if (!owner.isClosed()) await owner.close();
    }
    const worker = ctx.serviceWorkers()[0] || app.worker;
    const cdp = await ctx.newCDPSession(history);
    const sessionProbe = '__omni_e2_session_probe';
    const localProbe = '__omni_e2_local_control';
    try {
      await history.evaluate(
        async ({ sessionProbe, localProbe }) => {
          await chrome.storage.session.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
          await chrome.storage.session.set({ [sessionProbe]: 'fixture-only' });
          await chrome.storage.local.set({ [localProbe]: true });
        },
        { sessionProbe, localProbe },
      );
      const isolation = await history.evaluate(
        async ({ target, sessionProbe, localProbe }) => {
          const tab = (await chrome.tabs.query({})).find((row) => row.url === target);
          if (tab?.id === undefined) throw new Error('Fixture tab unavailable');
          const [result] = await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: async (sessionKey, localKey) => {
              const control = (await chrome.storage.local.get(localKey))[localKey] === true;
              let exposed = false;
              try {
                exposed = (await chrome.storage.session.get(sessionKey))[sessionKey] !== undefined;
              } catch {
                // Session storage is unavailable to this isolated content script.
              }
              return { control, exposed };
            },
            args: [sessionProbe, localProbe],
          });
          return result.result;
        },
        { target: media.url(), sessionProbe, localProbe },
      );
      assert.deepEqual(isolation, { control: true, exposed: false });
      assert.deepEqual(
        await history.evaluate((key) => chrome.storage.local.get(key), sessionProbe),
        {},
      );
      await worker.evaluate(() => {
        globalThis.__e2Generation = 'before-restart';
      });
      await cdp.send('ServiceWorker.enable');
      await cdp.send('ServiceWorker.stopAllWorkers');
      await history.evaluate(() => chrome.runtime.sendMessage({ type: 'sync-now' }));
      const fresh = ctx.serviceWorkers()[0] || worker;
      assert.equal(await fresh.evaluate(() => globalThis.__e2Generation), undefined);
      assert.equal(
        await fresh.evaluate(
          async (key) => (await chrome.storage.session.get(key))[key],
          sessionProbe,
        ),
        'fixture-only',
      );
      console.log('PASS CHROMIUM trusted session isolation and worker restart persistence');
    } finally {
      await history.evaluate(
        async ({ sessionProbe, localProbe }) => {
          await chrome.storage.session.remove(sessionProbe);
          await chrome.storage.local.remove(localProbe);
        },
        { sessionProbe, localProbe },
      );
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
    await playForeground(media);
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
    // Library edits use actual controls and never modify an accepted provider receipt.
    const library = await ctx.newPage();
    try {
      await library.goto(url + '/options.html#library');
      await library.getByRole('button', { name: new RegExp(titles.deliver) }).click();
      await library.getByRole('checkbox', { name: 'Favourite', exact: true }).check();
      await library.getByLabel('Rating (1–10, optional)').fill('8');
      await library.getByLabel('Private note').fill('Local fixture note');
      await library.getByLabel('Collection tags (comma separated)').fill('Fixture, Sci-fi');
      await library.getByRole('button', { name: 'Save personal details' }).click();
      await library.getByText('Saved on this device.', { exact: true }).waitFor({ timeout });
      await library.reload();
      await library.getByRole('checkbox', { name: 'Favourites only' }).check();
      await library.getByLabel('Collection', { exact: true }).selectOption('sci-fi');
      await library.getByRole('button', { name: new RegExp(titles.deliver) }).click();
      assert.equal(await library.getByLabel('Private note').inputValue(), 'Local fixture note');
      const tags = await library.getByLabel('Collection tags (comma separated)').inputValue();
      assert.equal(tags, 'Fixture, Sci-fi');
      assert.equal(await library.getByLabel('Rating (1–10, optional)').inputValue(), '8');
      await library.setViewportSize({ width: 360, height: 800 });
      await library.locator('.skip').focus();
      await library.keyboard.press('Enter');
      assert.equal(await library.evaluate(() => document.activeElement.id), 'settings-content');
      const fits = await library.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      );
      assert(fits);
      await library.screenshot({
        path: path.join(screenDir, 'library-detail-narrow.png'),
        fullPage: true,
      });
      library.once('dialog', (dialog) => dialog.accept());
      await library.getByRole('button', { name: 'Delete personal details' }).click();
      await library.getByText('No matching titles.', { exact: false }).waitFor({ timeout });
      assert.equal(mutations(fixture, titles.deliver).length, 1);
      console.log('PASS CHROMIUM library persistence, keyboard and local deletion');
    } finally {
      await library.close();
    }
    // New history filters and local imports must not create new delivery jobs.
    await history.getByLabel('Status', { exact: true }).selectOption('sent');
    await titleText(history, titles.deliver).waitFor({ timeout });
    await history.getByLabel('Filter history by source').fill('no-match.invalid');
    await history.getByText('Nothing matches that filter.').waitFor({ timeout });
    await history.getByRole('button', { name: 'Clear filters', exact: true }).click();
    await titleText(history, titles.deliver).waitFor({ timeout });
    const originalEvents = (await snapshot(history)).events.length;
    await history.getByText('Import YouTube viewing activity', { exact: true }).click();
    await history.getByLabel('YouTube watch-history JSON').setInputFiles({
      name: 'watch-history.json',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify([
          {
            header: 'YouTube',
            title: 'Watched Fixture import',
            titleUrl: 'https://www.youtube.com/watch?v=abcdefghijk',
            time: '2026-12-01T10:00:00Z',
          },
        ]),
      ),
    });
    await history.getByText('1 unique valid rows · 1 new · 0 skipped').waitFor({ timeout });
    await history.getByRole('button', { name: 'Import locally', exact: true }).click();
    await history.getByText('1 new activity rows imported locally.').waitFor({ timeout });
    assert.equal((await snapshot(history)).events.length, originalEvents);
    const retentionPage = await ctx.newPage();
    try {
      await retentionPage.goto(url + '/options.html#preferences');
      await retentionPage
        .getByText('Imported history storage and retention', { exact: true })
        .click();
      await retentionPage.getByLabel('Imported activity source').selectOption('imports:youtube');
      await retentionPage.getByLabel('Delete rows before this UTC date').fill('2026-12-02');
      await retentionPage.getByRole('button', { name: 'Preview deletion' }).click();
      await retentionPage.getByText('1 rows eligible for deletion;', { exact: false }).waitFor({
        timeout,
      });
      await history.getByLabel('YouTube watch-history JSON').setInputFiles({
        name: 'new-watch-history.json',
        mimeType: 'application/json',
        buffer: Buffer.from(
          JSON.stringify([
            {
              header: 'YouTube',
              title: 'Watched New fixture import',
              titleUrl: 'https://www.youtube.com/watch?v=12345678901',
              time: '2026-12-03T10:00:00Z',
            },
          ]),
        ),
      });
      await history.getByText('1 unique valid rows · 1 new · 0 skipped').waitFor({ timeout });
      await history.getByRole('button', { name: 'Import locally', exact: true }).click();
      await history.getByText('2 imported YouTube activity rows').waitFor({ timeout });
      retentionPage.once('dialog', (dialog) => dialog.accept());
      await retentionPage.getByRole('button', { name: 'Delete previewed rows' }).click();
      await retentionPage.getByText('Imported data changed. Review a new preview.').waitFor({
        timeout,
      });
      await retentionPage.getByRole('button', { name: 'Preview deletion' }).click();
      await retentionPage.getByText('1 rows eligible for deletion;', { exact: false }).waitFor({
        timeout,
      });
      retentionPage.once('dialog', (dialog) => dialog.accept());
      await retentionPage.getByRole('button', { name: 'Delete previewed rows' }).click();
      await retentionPage.getByText('1 imported rows deleted.', { exact: true }).waitFor({
        timeout,
      });
      await history.reload();
      await history.getByText('Import YouTube viewing activity', { exact: true }).click();
      await history.getByText('1 imported YouTube activity rows').waitFor({ timeout });
      await history.getByText('2026-12-03 — New fixture import', { exact: true }).waitFor({
        timeout,
      });
      assert.equal((await snapshot(history)).events.length, originalEvents);
      assert.equal(mutations(fixture, titles.deliver).length, 1);
      console.log('PASS CHROMIUM previewed import retention and stale preview refusal');
    } finally {
      await retentionPage.close();
    }
    await history.getByText('Clear YouTube activity…', { exact: true }).waitFor({ timeout });
    history.once('dialog', (dialog) => dialog.accept());
    await history.getByText('Clear YouTube activity…', { exact: true }).click();
    await history.getByText('Imported YouTube activity cleared.').waitFor({ timeout });
    console.log('PASS CHROMIUM history filters and isolated YouTube import');
    const learningPage = await ctx.newPage();
    try {
      await learningPage.goto(url + '/options.html#learning');
      await learningPage.getByLabel('Course title').fill('Fixture course');
      await learningPage.getByRole('button', { name: 'Create course' }).click();
      await learningPage.getByLabel('Lesson title').fill('Fixture lesson');
      await learningPage
        .getByLabel('YouTube video URL (optional)')
        .fill('https://youtu.be/abcdefghijk');
      await learningPage.getByRole('button', { name: 'Add lesson' }).click();
      await learningPage.getByRole('checkbox', { name: 'Self-reported complete' }).check();
      await learningPage.getByText('1 / 1 lessons marked complete').waitFor({ timeout });
      await learningPage.reload();
      await learningPage.getByText('1 / 1 lessons marked complete').waitFor({ timeout });
      assert.equal(
        await learningPage.getByRole('link', { name: 'Resume lesson' }).getAttribute('href'),
        'https://www.youtube.com/watch?v=abcdefghijk',
      );
      await learningPage.setViewportSize({ width: 360, height: 800 });
      await learningPage.screenshot({
        path: path.join(screenDir, 'learning-local.png'),
        fullPage: true,
      });
      await learningPage.goto(url + '/options.html#journal');
      await learningPage.getByLabel('Title', { exact: true }).fill('Fixture music work');
      await learningPage.getByRole('button', { name: 'Add work' }).click();
      await learningPage.getByText('Work saved locally.').waitFor({ timeout });
      await learningPage.getByLabel('Reported minutes').fill('5');
      await learningPage.getByRole('button', { name: 'Log session' }).click();
      await learningPage.getByText('Self-reported session added.').waitFor({ timeout });
      await learningPage.reload();
      await learningPage.getByText(/5 min · self-reported/).waitFor({ timeout });
      await learningPage.getByLabel('ListenBrainz monthly JSONL').setInputFiles({
        name: '12.jsonl',
        mimeType: 'application/json',
        buffer: Buffer.from(
          JSON.stringify({
            listened_at: 1700000000,
            track_metadata: { artist_name: 'Fixture artist', track_name: 'Fixture track' },
          }),
        ),
      });
      await learningPage
        .getByText('1 valid unique · 1 new · 0 repeated · 0 skipped')
        .waitFor({ timeout });
      await learningPage.getByRole('button', { name: 'Import listens locally' }).click();
      await learningPage.getByText('1 new listens imported locally.').waitFor({ timeout });
      await learningPage.getByText('Native media observations · platform pilot').click();
      const nativeFile = {
        name: 'native-fixture.jsonl',
        mimeType: 'application/x-ndjson',
        buffer: Buffer.from(
          JSON.stringify({
            version: 1,
            source: 'gsmtc',
            app: 'Fixture.Player',
            artist: 'Fixture artist',
            title: 'Fixture native track',
            position: 5,
            duration: 300,
            playing: true,
            at: 1700000000000,
          }),
        ),
      };
      const nativeInput = learningPage.getByLabel('Native media JSONL file');
      await nativeInput.setInputFiles(nativeFile);
      await learningPage.getByText('1 new of 1 observations', { exact: true }).waitFor({ timeout });
      await learningPage.getByRole('button', { name: 'Import native observations' }).click();
      await learningPage
        .getByText('1 observations imported.', { exact: true })
        .waitFor({ timeout });
      await nativeInput.setInputFiles(nativeFile);
      await learningPage.getByText('0 new of 1 observations', { exact: true }).waitFor({ timeout });
      assert.equal(
        await learningPage.getByRole('button', { name: 'Import native observations' }).isDisabled(),
        true,
      );
      console.log('PASS CHROMIUM native observation import and duplicate preview');
      await learningPage.screenshot({
        path: path.join(screenDir, 'journal-local.png'),
        fullPage: true,
      });
      assert.equal((await snapshot(history)).events.length, originalEvents);
      assert.equal(mutations(fixture, titles.deliver).length, 1);
      console.log('PASS CHROMIUM learning, manual journal and isolated music import');
    } finally {
      await learningPage.close();
    }
    // E2-04: the destination receives a POST, but never returns its acknowledgement
    // before the actual MV3 worker is terminated. No injected ledger rows.
    await media.goto(fixture.origin + '/uncertain');
    await playForeground(media);
    await toast(media).getByText('Queued to send', { exact: true }).waitFor({ timeout: 40000 });
    const uncertain = entry(await snapshot(history), titles.uncertain);
    assert(uncertain?.status === 'queued');
    const releaseMutation = fixture.hold('mutation:' + ids[titles.uncertain]);
    const interruptedWorker = ctx.serviceWorkers()[0] || app.worker;
    const stopSession = await ctx.newCDPSession(history);
    let interruptedSync;
    try {
      await interruptedWorker.evaluate(() => {
        globalThis.__e2MutationGeneration = 'before-interruption';
      });
      interruptedSync = history
        .evaluate(() => chrome.runtime.sendMessage({ type: 'sync-now' }))
        .then(
          () => 'resolved',
          () => 'disconnected',
        );
      await until(
        'destination received exactly one held mutation',
        () => mutations(fixture, titles.uncertain).length === 1,
        10000,
      );
      const active = await snapshot(history);
      const claim = active.queue.find((job) => job.eventId === uncertain.id);
      assert(claim?.status === 'inflight' && claim.claimToken && claim.attempts === 1);
      assert.equal(entry(active, titles.uncertain).delivered.trakt, 'inflight');
      assert(!active.receipts.some((row) => row.eventId === uncertain.id));
      await stopSession.send('ServiceWorker.enable');
      await stopSession.send('ServiceWorker.stopAllWorkers');
      await history.evaluate(() => chrome.runtime.sendMessage({ type: 'sync-now' }));
      const restarted = ctx.serviceWorkers()[0] || interruptedWorker;
      assert.equal(await restarted.evaluate(() => globalThis.__e2MutationGeneration), undefined);
      await until('abandoned claim recovered as uncertain', async () => {
        const state = await snapshot(history);
        return (
          entry(state, titles.uncertain)?.delivered.trakt === 'uncertain' &&
          state.receipts.some(
            (row) =>
              row.eventId === uncertain.id &&
              row.backendId === 'trakt' &&
              row.outcome === 'uncertain',
          ) &&
          !state.queue.some((row) => row.eventId === uncertain.id)
        );
      });
      await accounts
        .getByText('Delivery outcome uncertain; check the destination before retrying.', {
          exact: true,
        })
        .waitFor({ timeout });
      assert.equal(mutations(fixture, titles.uncertain).length, 1);
    } finally {
      releaseMutation();
      await stopSession.detach();
      if (interruptedSync) await interruptedSync;
    }
    // A late server response and multiple subsequent syncs cannot create an accepted
    // receipt, remove the uncertain evidence, or dispatch another mutation.
    await history.evaluate(() => chrome.runtime.sendMessage({ type: 'sync-now' }));
    await popup.evaluate(() => chrome.runtime.sendMessage({ type: 'sync-now' }));
    const recovered = await snapshot(history);
    assert.equal(entry(recovered, titles.uncertain).delivered.trakt, 'uncertain');
    assert.equal(recovered.receipts.filter((row) => row.eventId === uncertain.id).length, 1);
    assert.equal(mutations(fixture, titles.uncertain).length, 1);
    console.log(
      'PASS E2-04 actual MV3 interruption after POST, uncertain receipt, Accounts warning and no replay',
      uncertain.id,
    );

    // CS-102: retain the existing interruption evidence above, then explicitly triage it.
    await accounts.reload();
    const mediaTab = await accounts.evaluate(async (href) => {
      const tab = (await chrome.tabs.query({})).find((row) => row.url === href);
      return tab?.id;
    }, fixture.origin + '/uncertain');
    assert(Number.isInteger(mediaTab));
    const inspector = accounts.getByRole('region', { name: "Why Didn't This Scrobble?" });
    await inspector.getByLabel('Inspect tab').selectOption({
      label: fixture.origin + ' (tab ' + mediaTab + ')',
    });
    await inspector
      .getByText(/eligible|threshold not met|paused/)
      .first()
      .waitFor({ timeout });
    const triage = accounts.getByRole('region', { name: 'Uncertain delivery triage' });
    const nativeReceipt = triage.locator('[aria-label="Receipt ' + uncertain.id + ' trakt"]');
    await triage.getByRole('button', { name: 'Refresh receipts' }).click();
    await nativeReceipt.getByRole('button', { name: 'Retry Once' }).waitFor({ timeout });
    accounts.once('dialog', (dialog) => dialog.accept());
    await nativeReceipt.getByRole('button', { name: 'Retry Once' }).click();
    await triage.getByText('Manual retry: ok', { exact: true }).waitFor({ timeout });
    assert.equal(mutations(fixture, titles.uncertain).length, 2);
    assert.equal(entry(await snapshot(history), titles.uncertain).delivered.trakt, 'ok');
    await history.evaluate(() => chrome.runtime.sendMessage({ type: 'sync-now' }));
    assert.equal(mutations(fixture, titles.uncertain).length, 2);

    // A second real worker termination after committed acknowledgement must preserve
    // both the original delivered occurrence and the explicitly repaired receipt.
    const acceptedBeforeRestart = await snapshot(history);
    const acceptedIds = [delivery.id, uncertain.id];
    const acceptedReceipts = acceptedBeforeRestart.receipts.filter((row) =>
      acceptedIds.includes(row.eventId),
    );
    assert.equal(acceptedReceipts.length, 2);
    assert(acceptedReceipts.every((row) => row.outcome === 'ok'));
    const acceptedWorker = ctx.serviceWorkers()[0] || app.worker;
    const acceptedStop = await ctx.newCDPSession(history);
    try {
      await acceptedWorker.evaluate(() => {
        globalThis.__e2AcceptedGeneration = 'before-accepted-restart';
      });
      await acceptedStop.send('ServiceWorker.enable');
      await acceptedStop.send('ServiceWorker.stopAllWorkers');
      await history.evaluate(() => chrome.runtime.sendMessage({ type: 'sync-now' }));
      const fresh = ctx.serviceWorkers()[0] || acceptedWorker;
      assert.equal(await fresh.evaluate(() => globalThis.__e2AcceptedGeneration), undefined);
      const afterRestart = await snapshot(history);
      assert.deepEqual(
        afterRestart.receipts.filter((row) => acceptedIds.includes(row.eventId)),
        acceptedReceipts,
      );
      assert(!afterRestart.queue.some((job) => acceptedIds.includes(job.eventId)));
      assert.equal(mutations(fixture, titles.deliver).length, 1);
      assert.equal(mutations(fixture, titles.uncertain).length, 2);
      console.log('PASS E2-04b worker termination after accepted receipt, no replay');
    } finally {
      await acceptedStop.detach();
    }

    const triageSeed = (await fs.readFile(path.join(__dirname, 'cs102-receipts.js'), 'utf8'))
      .trim()
      .replace(/;$/, '');
    await accounts.evaluate('(' + triageSeed + ')("seed", ' + JSON.stringify(uncertain.id) + ')');
    await triage.getByRole('button', { name: 'Refresh receipts' }).click();
    const confirm = triage.locator('[aria-label="Receipt cs102-fixture-confirm webhook"]');
    await confirm.getByRole('button', { name: 'Confirm', exact: true }).click();
    await triage.getByText('Receipt confirmed.', { exact: true }).waitFor({ timeout });
    const dismiss = triage.locator('[aria-label="Receipt cs102-fixture-dismiss webhook"]');
    await dismiss.getByRole('button', { name: 'Dismiss', exact: true }).click();
    await triage
      .getByText('Receipt dismissed; original uncertainty retained.', { exact: true })
      .waitFor({ timeout });
    const evidence = await snapshot(history);
    assert.equal(
      evidence.receipts.find((row) => row.eventId === 'cs102-fixture-confirm')?.outcome,
      'ok',
    );
    assert.equal(
      evidence.receipts.find((row) => row.eventId === 'cs102-fixture-dismiss')?.outcome,
      'uncertain',
    );
    await accounts.evaluate('(' + triageSeed + ')("cleanup")');
    await triage.getByRole('button', { name: 'Refresh receipts' }).click();
    console.log('PASS CS-102 CHROMIUM live inspector, explicit single retry, confirm and dismiss');

    // E2-05: hold the earlier resolver response, then navigate within the same DOM
    // to a distinct media identity. Observe actual toast transitions after navigation.
    await media.goto(fixture.origin + '/spaOld');
    const releaseSearch = fixture.hold('search:' + titles.spaOld);
    let oldOccurrence;
    try {
      await playForeground(media);
      await until(
        'old route resolver request held',
        () => fixture.requests.some((req) => req.type === 'search' && req.query === titles.spaOld),
        40000,
      );
      oldOccurrence = entry(await snapshot(history), titles.spaOld);
      assert(oldOccurrence?.status === 'pending' && oldOccurrence.resolutionPending);
      const oldSource = await media.locator('video').evaluate((video) => video.currentSrc);
      assert.equal(oldSource, fixture.origin + '/fixture.webm');
      await media.evaluate(
        ({ title }) => {
          globalThis.__e2SpaDocument = 'same-document';
          globalThis.__e2SpaToasts = [];
          const root = document.getElementById('omniscrobbler-toast-root');
          const record = () => {
            const card = root?.shadowRoot?.querySelector('.card');
            if (root?.getAttribute('data-visible') === 'true' && card) {
              globalThis.__e2SpaToasts.push({
                state: card.getAttribute('data-state'),
                title: card.querySelector('.title')?.textContent,
              });
            }
          };
          const observer = new MutationObserver(record);
          observer.observe(root, { attributes: true });
          observer.observe(root.shadowRoot, {
            attributes: true,
            childList: true,
            subtree: true,
            characterData: true,
          });
          history.pushState({}, '', '/spaNew');
          document.title = title;
          document.querySelector('meta[property="og:title"]').content = title;
          document.querySelector('h1').textContent = title;
          const video = document.querySelector('video');
          video.pause();
          video.currentTime = 0;
          window.dispatchEvent(new PopStateEvent('popstate'));
        },
        { title: titles.spaNew },
      );
      const expectHeldHandoff = async (label, source) => {
        await until(
          label + ': fixture actually playing',
          () =>
            media
              .locator('video')
              .evaluate(
                (video, expected) =>
                  video.currentSrc === expected && video.currentTime > 0.5 && !video.paused,
                source,
              ),
          10000,
        );
        await media
          .locator('#omniscrobbler-toast-root[data-visible="true"]')
          .waitFor({ state: 'hidden', timeout: 5000 });
        const held = await snapshot(history);
        assert(!entry(held, titles.spaNew), label + ' cannot allocate a new occurrence');
        assert.equal(entry(held, titles.spaOld)?.id, oldOccurrence.id);
        assert.equal(entry(held, titles.spaOld)?.resolutionPending, true);
        assert(
          !fixture.requests.some((req) => req.type === 'search' && req.query === titles.spaNew),
          label + ' cannot reach the next resolver',
        );
      };
      await playForeground(media);
      await expectHeldHandoff('new metadata with the old media source', oldSource);

      const nextSource = fixture.origin + '/fixture.webm?occurrence=next';
      await media.evaluate(
        ({ title, source }) => {
          document.title = title;
          document.querySelector('meta[property="og:title"]').content = title;
          document.querySelector('h1').textContent = title;
          // Real same-document media reload. Both resources are synthetic loopback fixtures.
          document.querySelector('video').src = source;
        },
        { title: titles.spaOld, source: nextSource },
      );
      await playForeground(media);
      await expectHeldHandoff('new media source with the old metadata', nextSource);
      await media.evaluate((title) => {
        document.title = title;
        document.querySelector('meta[property="og:title"]').content = title;
        document.querySelector('h1').textContent = title;
        window.dispatchEvent(new PopStateEvent('popstate'));
      }, titles.spaNew);
      await toast(media).getByText(titles.spaNew, { exact: true }).waitFor({ timeout: 10000 });
      assert.equal(await media.evaluate(() => globalThis.__e2SpaDocument), 'same-document');
      releaseSearch();
      await until(
        'old response committed after route change',
        async () => entry(await snapshot(history), titles.spaOld)?.status === 'queued',
        10000,
      );
      // The previous response really completed; the next real occurrence must own Cancel.
      await toast(media).getByText('Queued to send', { exact: true }).waitFor({ timeout: 40000 });
      await toast(media).getByText(titles.spaNew, { exact: true }).waitFor({ timeout });
      const newOccurrence = entry(await snapshot(history), titles.spaNew);
      assert(newOccurrence?.status === 'queued' && newOccurrence.id !== oldOccurrence.id);
      const transitions = await media.evaluate(() => globalThis.__e2SpaToasts);
      assert(transitions.some((row) => row.state === 'scrobbling' && row.title === titles.spaNew));
      assert(
        !transitions.some((row) => row.state === 'scrobbling' && row.title === titles.spaOld),
        JSON.stringify(transitions),
      );
      await toast(media).getByRole('button', { name: 'Cancel', exact: true }).click();
      await until(
        'new-route Cancel applied only to new occurrence',
        async () =>
          entry(await snapshot(history), titles.spaNew)?.lastError === 'Cancelled by user',
      );
      const beforeCleanup = await snapshot(history);
      assert.equal(entry(beforeCleanup, titles.spaOld).status, 'queued');
      assert.equal(entry(beforeCleanup, titles.spaOld).id, oldOccurrence.id);
      assert(!beforeCleanup.queue.some((job) => job.eventId === newOccurrence.id));
      assert(beforeCleanup.queue.some((job) => job.eventId === oldOccurrence.id));
      assert.equal(
        await history.evaluate(
          (id) => chrome.runtime.sendMessage({ type: 'cancel-scrobble', id }),
          oldOccurrence.id,
        ),
        true,
      );
      await history.evaluate(() => chrome.runtime.sendMessage({ type: 'sync-now' }));
      assert.equal(
        mutations(fixture, titles.spaOld).length + mutations(fixture, titles.spaNew).length,
        0,
      );
      console.log(
        'PASS E2-05 stale title/source rejected separately; late response suppressed and Cancel bound to new occurrence',
        oldOccurrence.id,
        newOccurrence.id,
      );
    } finally {
      releaseSearch();
    }

    // CS-104: committed synthetic queue rows use the actual production delivery executor.
    const categorySeed = await fs.readFile(path.join(__dirname, 'cs104-destinations.js'), 'utf8');
    const categoryPage = await ctx.newPage();
    await categoryPage.goto(url + '/options.html#accounts');
    const categoryCall = (mode) =>
      categoryPage.evaluate(
        '(' +
          categorySeed.trim().replace(/;$/, '') +
          ')(' +
          JSON.stringify(mode) +
          ', ' +
          JSON.stringify(fixture.origin) +
          ')',
      );
    await categoryCall('seed');
    await categoryPage.evaluate(() => chrome.runtime.sendMessage({ type: 'sync-now' }));
    const expected = ['hardcover', 'anilist', 'kosync', 'ryot', 'webhook'];
    await until(
      'CS-104 category receipts',
      async () => {
        const result = await categoryCall('outcomes');
        return expected.every((id) => result[id] === 'ok');
      },
      60000,
    );
    for (const provider of expected) {
      assert.equal(
        fixture.requests.filter((row) => row.type === 'cs104' && row.provider === provider).length,
        1,
      );
    }
    await categoryCall('cleanup');
    await categoryPage.close();
    console.log('PASS CS-104 CHROMIUM real Hardcover, AniList, KOSync, Ryot CE, Webhook delivery');

    const reconcileSeed = (await fs.readFile(path.join(__dirname, 'cs108-reconcile.js'), 'utf8'))
      .trim()
      .replace(/;$/, '');
    const reconcileCall = (mode) =>
      history.evaluate('(' + reconcileSeed + ')(' + JSON.stringify(mode) + ')');
    const scanNow = () =>
      history.evaluate(() => chrome.runtime.sendMessage({ type: 'triage-reconcile-now' }));
    const reads = () =>
      fixture.requests.filter((row) => row.type === 'cs108-read').map((row) => row.id);
    const beforeMutations = fixture.requests.filter((row) => row.type === 'cs104').length;
    await reconcileCall('seed');
    try {
      assert.equal(await scanNow(), false);
      const cooldown = await reconcileCall('state');
      assert(cooldown.blockedUntil > Date.now());
      assert.deepEqual(reads(), [801]);
      await history.reload();
      assert.equal(await scanNow(), false);
      assert.equal((await reconcileCall('state')).blockedUntil, cooldown.blockedUntil);
      assert.deepEqual(reads(), [801]);
      await new Promise((resolve) =>
        setTimeout(resolve, Math.max(0, cooldown.blockedUntil - Date.now()) + 1000),
      );
      assert.equal(await scanNow(), true);
      const first = await reconcileCall('state');
      assert.equal(first.watermark, '805');
      assert.deepEqual(reads(), [801, 801, 802, 803, 804, 805]);
      await history.reload();
      await new Promise((resolve) =>
        setTimeout(resolve, Math.max(0, first.tokenUntil - Date.now()) + 1000),
      );
      assert.equal(await scanNow(), true);
      assert.equal((await reconcileCall('state')).watermark, '806');
      assert.deepEqual(reads(), [801, 801, 802, 803, 804, 805, 806]);
      assert.equal(fixture.requests.filter((row) => row.type === 'cs104').length, beforeMutations);
    } finally {
      await reconcileCall('cleanup');
    }
    console.log('PASS CS-108 CHROMIUM durable Retry-After, reload and read-only AniList cursor');

    // CS-105: native ledger seed, actual playback and production resolver under loopback-only DNS.
    const graphSeed = (await fs.readFile(path.join(__dirname, 'cs105-graph.js'), 'utf8'))
      .trim()
      .replace(/;$/, '');
    await history.evaluate('(' + graphSeed + ')(' + JSON.stringify(fixture.origin) + ')');
    await media.goto(fixture.origin + '/cs105Pin');
    await playForeground(media);
    await until(
      'CS-105 offline pin',
      async () => entry(await snapshot(history), titles.cs105Pin)?.resolved?.ids?.trakt === 7105,
    );
    const pinned = entry(await snapshot(history), titles.cs105Pin);
    assert.equal(pinned.status, 'queued');
    assert.equal(
      await history.evaluate(
        (id) => chrome.runtime.sendMessage({ type: 'cancel-scrobble', id }),
        pinned.id,
      ),
      true,
    );
    await media.goto(fixture.origin + '/cs105Ambiguous');
    await playForeground(media);
    await until(
      'CS-105 ambiguous confirmation',
      async () =>
        entry(await snapshot(history), titles.cs105Ambiguous)?.status === 'needs-confirmation',
    );
    const ambiguity = entry(await snapshot(history), titles.cs105Ambiguous);
    assert.equal(ambiguity.lastError, 'ambiguous-id');
    assert(!ambiguity.resolved);
    const ambiguityTab = await history.evaluate(
      async (href) => (await chrome.tabs.query({})).find((tab) => tab.url === href)?.id,
      fixture.origin + '/cs105Ambiguous',
    );
    await until('CS-105 inspector', async () =>
      (
        await history.evaluate(
          (tabId) => chrome.runtime.sendMessage({ type: 'triage-inspect', tabId }),
          ambiguityTab,
        )
      ).some((row) => row.reason === 'ambiguous-id'),
    );
    assert(
      !fixture.requests.some(
        (row) =>
          row.type === 'search' && [titles.cs105Pin, titles.cs105Ambiguous].includes(row.query),
      ),
    );
    assert(
      !fixture.requests.some(
        (row) =>
          row.type === 'mutation' &&
          [7105, 7106, 7107].includes(row.payload.movies?.[0]?.ids?.trakt),
      ),
    );
    console.log('PASS CS-105 CHROMIUM offline pin and fail-closed ambiguity');
    // CS-109: real audio track, authoritative browser audible state and concurrent playback.
    await media.goto(fixture.origin + '/cs109Primary');
    await media.bringToFront();
    await media.getByRole('button', { name: 'Play fixture' }).click();
    await media.locator('video').evaluate((video) => {
      video.muted = false;
      video.volume = 1;
    });
    const primaryTab = await history.evaluate(
      async (href) => (await chrome.tabs.query({})).find((tab) => tab.url === href)?.id,
      fixture.origin + '/cs109Primary',
    );
    await until('CS-109 native audible tab', async () =>
      history.evaluate(async (id) => (await chrome.tabs.get(id)).audible, primaryTab),
    );
    await until(
      'CS-109 active primary lease',
      async () =>
        (await snapshot(history)).meta.find((row) => row.key === 'cs-109:arbitration')
          ?.primaryTab === primaryTab,
    );
    const secondary = await ctx.newPage();
    await secondary.goto(fixture.origin + '/cs109Secondary');
    await secondary.getByRole('button', { name: 'Play fixture' }).click();
    await media.bringToFront();
    const secondaryTab = await history.evaluate(
      async (href) => (await chrome.tabs.query({})).find((tab) => tab.url === href)?.id,
      fixture.origin + '/cs109Secondary',
    );
    await until('CS-109 secondary suppression', async () =>
      (
        await history.evaluate(
          (tabId) => chrome.runtime.sendMessage({ type: 'triage-inspect', tabId }),
          secondaryTab,
        )
      ).some((row) => row.reason === 'background-session'),
    );
    await secondary.close();
    await until(
      'CS-109 primary completion',
      async () => entry(await snapshot(history), titles.cs109Primary)?.status === 'queued',
    );
    const primaryEvent = entry(await snapshot(history), titles.cs109Primary);
    await history.evaluate(() => chrome.runtime.sendMessage({ type: 'sync-now' }));
    await until(
      'CS-109 single delivery',
      async () => entry(await snapshot(history), titles.cs109Primary)?.delivered?.trakt === 'ok',
    );
    await media.reload();
    await media.getByRole('button', { name: 'Play fixture' }).click();
    await until(
      'CS-109 same-media reload playback',
      () => media.locator('video').evaluate((video) => video.currentTime >= 14),
      35000,
    );
    const arbitrationState = await snapshot(history);
    assert.equal(
      arbitrationState.events.filter((row) => row.state.rawTitle === titles.cs109Primary).length,
      1,
    );
    assert.equal(entry(arbitrationState, titles.cs109Primary).id, primaryEvent.id);
    assert(!entry(arbitrationState, titles.cs109Secondary));
    assert.equal(mutations(fixture, titles.cs109Primary).length, 1);
    assert.equal(mutations(fixture, titles.cs109Secondary).length, 0);
    console.log('PASS CS-109 CHROMIUM native audible arbitration and reload deduplication');
    // Actual user gesture, confirmation, and persistent block before a provider write.
    await media.goto(fixture.origin + '/block');
    await media.getByRole('button', { name: 'Play fixture' }).click();
    const block = toast(media).getByRole('button', { name: 'Block title', exact: true });
    await block.waitFor({ timeout });
    media.once('dialog', (dialog) => dialog.accept());
    await block.click();
    await toast(media).getByText('Title blocked', { exact: true }).waitFor({ timeout });
    assert(
      await history.evaluate(async (title) => {
        const { settings } = await chrome.storage.local.get('settings');
        return settings.blocklist.titles.includes(title);
      }, titles.block),
    );
    await media.reload();
    await media.getByRole('button', { name: 'Play fixture' }).click();
    await until(
      'blocked playback',
      () => media.locator('video').evaluate((v) => v.currentTime >= 14),
      30000,
    );
    const blockedRows = (await snapshot(history)).events;
    const blocked = blockedRows.filter((row) => row.state.rawTitle === titles.block);
    assert.equal(blocked.length, 1);
    assert.equal(blocked[0].startedOnly, true);
    assert(!fixture.requests.some((req) => req.type === 'search' && req.query === titles.block));
    console.log('PASS CHROMIUM title block confirmation, persistence and no resolver request');
    // Exercise live revocation while an active session is below its completion threshold.
    await media.goto(fixture.origin + '/revoke');
    await media.getByRole('button', { name: 'Play fixture' }).click();
    await until('active revocation session', async () =>
      (await snapshot(history)).sessions.some(
        (row) => row.rawTitle === titles.revoke && !row.scrobbled,
      ),
    );
    await until(
      'visible pre-revocation toast',
      async () => (await toast(media).getAttribute('data-visible')) === 'true',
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
    await until(
      'existing toast dismissed after revocation',
      async () => (await toast(media).getAttribute('data-visible')) === 'false',
    );
    const newTab = await ctx.newPage();
    await newTab.goto(fixture.origin + '/ungranted');
    await newTab.getByRole('button', { name: 'Play fixture' }).click();
    await until(
      'ungranted playback',
      () => newTab.locator('video').evaluate((v) => v.currentTime >= 14),
      30000,
    );
    assert.equal(await toast(newTab).count(), 0);
    assert.equal(await toast(media).getAttribute('data-visible'), 'false');
    const revoked = await snapshot(history);
    // An authorized start before revocation is legitimate local evidence, but it must
    // never become a completion or a provider write after access is removed.
    const revokedStart = entry(revoked, titles.revoke);
    assert(!revokedStart || revokedStart.startedOnly === true);
    assert(!revoked.queue.some((job) => job.eventId === revokedStart?.id));
    assert(!entry(revoked, titles.ungranted));
    assert(!revoked.sessions.some((row) => row.url.startsWith(fixture.origin)));
    assert.equal(
      mutations(fixture, titles.revoke).length + mutations(fixture, titles.ungranted).length,
      0,
    );
    console.log(
      'PASS E2-02 real permissions.remove/onRemoved, unregister, session prune and denied subsequent capture',
    );
    console.log('E2 CHROMIUM SUMMARY 5/5; native grant dialog remains manual');
    // CS-101: use actual options UI, native IDB, and a real browser download.
    const exportPage = await ctx.newPage();
    await exportPage.goto(url + '/options.html#preferences');
    // CS-104: actual multipart downloads and atomic restore via the real Options inputs.
    const archiveSeed = (await fs.readFile(path.join(__dirname, 'cs104-archive.js'), 'utf8'))
      .trim()
      .replace(/;$/, '');
    const archiveCall = (mode) =>
      exportPage.evaluate('(' + archiveSeed + ')(' + JSON.stringify(mode) + ')');
    const archiveCount = 1150;
    const beforeArchive = await snapshot(exportPage);
    const baseline = new Map(beforeArchive.events.map((row) => [row.id, row]));
    assert(baseline.size > 0, 'Restore verification must preserve pre-existing History');
    assert.equal(await archiveCall('count'), 0);
    await archiveCall('seed');
    assert.equal(await archiveCall('count'), archiveCount);
    const archiveDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cs104-archive-'));
    try {
      const save = async (button, filename) => {
        const pending = exportPage.waitForEvent('download', {
          timeout: 180000,
          predicate: (download) => download.suggestedFilename() === filename,
        });
        await button.click();
        const download = await pending;
        const file = path.join(archiveDir, download.suggestedFilename());
        await download.saveAs(file);
        return file;
      };
      await exportPage.getByRole('button', { name: 'Export restorable backup' }).click();
      const manifestButton = exportPage.getByRole('button', { name: 'Download manifest' });
      await manifestButton.waitFor();
      const manifestName = await manifestButton.getAttribute('title');
      assert.match(manifestName, /^omniscrobbler-backup-.*-manifest\.json$/);
      const manifestPath = await save(manifestButton, manifestName);
      const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
      assert.equal(manifest.format, 'portable-backup-v2-chain');
      assert(manifest.parts.length > 1);
      assert(manifest.parts.reduce((sum, part) => sum + part.bytes, 0) > 8 * 1024 * 1024);
      const partPaths = [];
      const exportedIds = [];
      for (const part of manifest.parts) {
        const file = await save(
          exportPage.getByRole('button', { name: part.filename, exact: true }),
          part.filename,
        );
        const bytes = await fs.readFile(file);
        assert.equal(bytes.length, part.bytes);
        assert.equal(createHash('sha256').update(bytes).digest('hex'), part.sha256);
        const rows = JSON.parse(bytes.toString('utf8')).store.history;
        assert.equal(rows.length, part.occurrenceCount);
        exportedIds.push(...rows.map((row) => row.id));
        partPaths.push(file);
      }
      assert.equal(exportedIds.length, manifest.occurrenceCount);
      assert.equal(new Set(exportedIds).size, manifest.occurrenceCount);
      const archiveIds = new Set(exportedIds.filter((id) => id.startsWith('cs104-archive:')));
      const existingIds = exportedIds.filter((id) => !archiveIds.has(id));
      assert.equal(archiveIds.size, archiveCount);
      assert(existingIds.length > 0 && existingIds.every((id) => baseline.has(id)));
      const existing = existingIds.length;
      const backup = exportPage.locator('section').filter({
        has: exportPage.getByRole('heading', { name: 'Backup', exact: true }),
      });
      const expectArchiveMessage = async (prefix, expected) => {
        const matching = backup.getByRole('status').filter({ hasText: new RegExp('^' + prefix) });
        const failure = backup.getByRole('alert');
        await matching.or(failure).first().waitFor({ timeout: 180000 });
        assert.equal(await failure.count(), 0, await failure.allTextContents());
        assert.equal((await matching.innerText()).replace(/\s+/g, ' ').trim(), expected);
      };
      await archiveCall('cleanup');
      assert.equal(await archiveCall('count'), 0);
      await exportPage.getByLabel('Multipart manifest').setInputFiles(manifestPath);
      const parts = exportPage.getByLabel('All numbered backup parts');
      const verify = exportPage.getByRole('button', { name: 'Verify backup and preview' });
      await parts.setInputFiles(partPaths[0]);
      await verify.click();
      await exportPage.getByText('Missing or extra archive parts').waitFor();
      assert.equal(await archiveCall('count'), 0);
      await parts.setInputFiles(partPaths.slice().reverse());
      await verify.click();
      await expectArchiveMessage(
        'Verified ',
        `Verified ${partPaths.length} backup parts. ${archiveCount} new entries; ${existing} already present. Nothing has been restored.`,
      );
      assert.equal(await archiveCall('count'), 0);
      assert.deepEqual(
        new Map((await snapshot(exportPage)).events.map((row) => [row.id, row])),
        baseline,
      );
      await exportPage.getByRole('button', { name: 'Restore verified backup' }).click();
      await expectArchiveMessage(
        'Restored ',
        `Restored ${archiveCount} entries; ${existing} already present. No delivery was queued.`,
      );
      assert.equal(await archiveCall('count'), archiveCount);
      await exportPage.reload();
      await verify.waitFor();
      const restored = await snapshot(exportPage);
      assert.deepEqual(
        new Set(restored.events.map((row) => row.id)),
        new Set([...baseline.keys(), ...archiveIds]),
      );
      assert.deepEqual(
        new Map(restored.events.filter((row) => baseline.has(row.id)).map((row) => [row.id, row])),
        baseline,
      );
      assert(!restored.queue.some((row) => archiveIds.has(row.eventId)));
      console.log('PASS CS-104 CHROMIUM preview and restore preserved existing History', {
        added: archiveCount,
        duplicates: existing,
        preserved: baseline.size,
      });
    } finally {
      await archiveCall('cleanup');
      await fs.rm(archiveDir, { recursive: true, force: true });
    }
    const seed = await fs.readFile(path.join(__dirname, 'cs101-seed.js'), 'utf8');
    const total = await exportPage.evaluate(seed);
    assert(total > 25000);
    const exportButton = exportPage.getByRole('button', { name: 'Export as JSON', exact: true });
    let cancelledDownloads = 0;
    const countDownload = () => cancelledDownloads++;
    exportPage.on('download', countDownload);
    await exportButton.click();
    await exportPage.getByRole('button', { name: 'Cancel export', exact: true }).click();
    await exportPage.getByText('Export cancelled. No completed export was published.').waitFor();
    assert.equal(await exportPage.getByRole('button', { name: 'Download manifest' }).count(), 0);
    exportPage.off('download', countDownload);
    assert.equal(cancelledDownloads, 0);
    const downloading = exportPage.waitForEvent('download', { timeout: 180000 });
    await exportButton.click();
    const downloaded = await downloading;
    const content = await fs.readFile(await downloaded.path(), 'utf8');
    const archive = JSON.parse(content);
    assert.equal(archive.manifest.occurrenceCount, total);
    assert.equal(archive.occurrences.length, total);
    assert.equal(archive.occurrences.filter((row) => row.id.startsWith('cs101-')).length, 25001);
    assert(!content.includes('PRIVATE_QUERY'));
    assert(!content.includes('PRIVATE_FRAGMENT'));
    await exportPage.goto(url + '/options.html#stats');
    await until(
      'CS-101 exact Stats total',
      async () =>
        (await exportPage.locator('.tiles .value').first().textContent()) === String(total),
      180000,
    );
    assert.equal(await exportPage.locator('.tiles .value').nth(2).textContent(), '25001');
    await exportPage.close();
    console.log(
      'PASS CS-101 CHROMIUM real export download, cancellation and exact Stats total',
      total,
    );
    await encryptedSyncJourney(fixture);
    await readerSpaJourney();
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
async function nativeImportJourney() {
  if (!process.env.E2_NATIVE_OBSERVATIONS || !process.env.E2_EVIDENCE_DIR)
    throw new Error('Native import requires a fixture observation file and evidence directory.');
  const file = path.resolve(process.env.E2_NATIVE_OBSERVATIONS);
  const rows = (await fs.readFile(file, 'utf8')).trim().split(/\r?\n/).map(JSON.parse);
  assert(rows.length > 0);
  const source = process.env.E2_NATIVE_SOURCE ?? 'mpris';
  assert(['mpris', 'gsmtc'].includes(source));
  assert(rows.every((row) => row.source === source && row.title === 'Omni fixture track'));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'e4-native-import-'));
  let app;
  try {
    app = await start(dir);
    const page = await app.ctx.newPage();
    await page.goto(app.url + '/options.html#journal');
    await verifyServedBuild(page);
    await page.getByText('Native media observations · platform pilot').click();
    const input = page.getByLabel('Native media JSONL file');
    await input.setInputFiles(file);
    await page
      .getByText(rows.length + ' new of ' + rows.length + ' observations', { exact: true })
      .waitFor({ timeout });
    await page.getByRole('button', { name: 'Import native observations' }).click();
    await page
      .getByText(rows.length + ' observations imported.', { exact: true })
      .waitFor({ timeout });
    await input.setInputFiles(file);
    await page.getByText('0 new of ' + rows.length + ' observations', { exact: true }).waitFor();
    assert(await page.getByRole('button', { name: 'Import native observations' }).isDisabled());
    const state = await snapshot(page);
    assert.equal(state.events.length, 0);
    assert.equal(state.queue.length, 0);
    assert.equal(state.receipts.length, 0);
    await page.screenshot({
      path: path.join(process.env.E2_EVIDENCE_DIR, 'native-import.png'),
      fullPage: true,
    });
    console.log('PASS real ' + source + ' observation file import, duplicate preview, no delivery');
  } finally {
    if (app) await app.ctx.close().catch(() => {});
    await fs.rm(dir, { recursive: true, force: true });
  }
}

// A profile pregrant is intentionally not a native consent-dialog result.
async function withPopupSiteGrant(callback, extensionDir = extension) {
  const native = process.platform === 'win32';
  const profileRoot = native ? process.env.RUNNER_TEMP : os.tmpdir();
  assert(profileRoot, 'Require the disposable runner profile root');
  const dir = await fs.mkdtemp(path.join(profileRoot, 'omni-popup-site-'));
  let app;
  return finishWithoutMasking(async () => {
    if (native) {
      assert(
        process.env.E2_BUILD_STAMP,
        'Require exact installed build evidence before native consent',
      );
      const { prepareNativeConsent } = require('./windows-native-consent.cjs');
      const nativeConsent = await prepareNativeConsent(dir);
      app = await start(dir, null, nativeConsent, extensionDir);
      return await callback(app, { kind: 'native', choose: nativeConsent.choose });
    }
    app = await start(dir);
    const id = app.id;
    await app.ctx.close();
    app = undefined;
    await provision(dir, id);
    app = await start(dir);
    return await callback(app, { kind: 'pregrant' });
  }, [
    ['context', () => app?.ctx.close()],
    ['profile', () => removeFixtureProfile(dir)],
  ]);
}

async function nativeAudioFallbackJourney() {
  assert.equal(process.platform, 'win32');
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  const {
    E2_EVIDENCE_DIR: evidence,
    E2_BUILD_STAMP: stampPath,
    E2_CAPTURE_PACKAGE_DIR: packageDir,
    E2_CAPTURE_PACKAGE_PROOF: packageProof,
    GITHUB_SHA: expectedSha,
  } = process.env;
  assert(evidence && stampPath && packageDir && packageProof && expectedSha);
  const pack = JSON.parse(await fs.readFile(packageProof, 'utf8'));
  const stamp = JSON.parse(await fs.readFile(stampPath, 'utf8'));
  const { assertPackageProof, runAudioFallback } = require('./chromium-audio-fallback.cjs');
  assertPackageProof(pack, stamp, expectedSha);
  await fs.mkdir(evidence, { recursive: true });
  await withPopupSiteGrant(
    (app, consent) =>
      runAudioFallback({ app, consent, verify: verifyServedBuild, until, pack, evidence }),
    path.resolve(packageDir),
  );
}

async function nativePopupJourney() {
  const evidence = process.env.E2_EVIDENCE_DIR;
  assert(evidence && process.env.E2_BUILD_STAMP, 'Native prompt requires exact isolated evidence');
  await fs.mkdir(evidence, { recursive: true });
  await withPopupSiteGrant((app, consent) => {
    assert.equal(consent.kind, 'native');
    return require('./ui-acceptance.cjs').runPopupSessionActions(
      app,
      consent,
      evidence,
      verifyServedBuild,
    );
  });
}

async function uiJourney(focused) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'omni-ui-'));
  let app;
  return finishWithoutMasking(async () => {
    app = await start(dir);
    if (focused) {
      const page = await app.ctx.newPage();
      await page.goto(app.url + '/popup.html');
      await verifyServedBuild(page);
      const review = require('./manga-release-review.cjs');
      await (focused === 'manga-release-review'
        ? review.reviewMangaReleases(page, app.url)
        : review.reviewEpisodeConflict(page, app.url));
    } else {
      const lane = uiExecutionLane('ui', process.platform);
      const evidence = process.env.E2_EVIDENCE_DIR;
      let identification;
      if (evidence && process.env.E2_BUILD_STAMP) {
        identification =
          await require('./listenbrainz-identification.cjs').probeListenBrainzIdentification(
            app,
            verifyServedBuild,
          );
        await fs.mkdir(evidence, { recursive: true });
        await fs.writeFile(
          path.join(evidence, 'listenbrainz-identification.json'),
          JSON.stringify(identification, null, 2) + '\n',
        );
        console.log(
          'ListenBrainz installed Chromium loopback header',
          JSON.stringify(identification),
        );
      }
      await require('./ui-acceptance.cjs').runUi(
        app,
        verifyServedBuild,
        lane.fixtureConsent ? withPopupSiteGrant : undefined,
      );
      if (identification) {
        // Keep the raw header verdict independent of the installed product gate
        // proved by music-unauthorized-actions above. No provider is contacted.
        const proof = {
          ...identification,
          listenBrainzDeliveryEnabled: false,
          installedAccountActionsAbsent: true,
        };
        await fs.writeFile(
          path.join(evidence, 'listenbrainz-identification.json'),
          JSON.stringify(proof, null, 2) + '\n',
        );
      }
    }
  }, [
    ['context', () => app?.ctx.close()],
    ['profile', () => removeFixtureProfile(dir)],
  ]);
}

async function nativeStructuredJournalJourney() {
  assert.equal(process.platform, 'win32');
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  const {
    E2_EVIDENCE_DIR: evidence,
    E2_BUILD_STAMP: stamp,
    E2_STRUCTURED_MEDIA: media,
    E2_CAPTURE_PACKAGE_DIR: packageDir,
    E2_CAPTURE_PACKAGE_PROOF: packageProof,
  } = process.env;
  assert(evidence && stamp && media && packageDir && packageProof && process.env.GITHUB_SHA);
  const runner = process.env.RUNNER_TEMP;
  assert(runner, 'Require the disposable signed native profile root');
  const dir = await fs.mkdtemp(path.join(runner, 'omni-structured-journal-'));
  let app;
  return finishWithoutMasking(async () => {
    const pack = JSON.parse(await fs.readFile(packageProof, 'utf8'));
    const built = JSON.parse(await fs.readFile(stamp, 'utf8'));
    assert.equal(built.target, 'chrome');
    assert.equal(pack.sha, process.env.GITHUB_SHA);
    assert.deepEqual(
      [pack.sha, pack.memberDigest, pack.members],
      [built.sha, built.digest, built.files.length],
    );
    const { prepareNativeConsent } = require('./windows-native-consent.cjs');
    const native = await prepareNativeConsent(dir);
    app = await start(dir, null, native, path.resolve(packageDir));
    await fs.mkdir(evidence, { recursive: true });
    return require('./chromium-structured-journal.cjs').runStructuredJournal({
      app,
      consent: native,
      verify: verifyServedBuild,
      snapshot,
      until,
      pack,
      evidence,
      media,
    });
  }, [
    ['context', () => app?.ctx.close()],
    ['profile', () => removeFixtureProfile(dir)],
  ]);
}

async function captureHistoryJourney(publicDemo) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'omni-capture-history-'));
  let app;
  let fixture;
  try {
    if (!publicDemo) fixture = await startFixture(18765, process.env.E2_MEDIA);
    assert(process.env.E2_BUILD_STAMP, 'Require exact production build evidence');
    const extensionDir = process.env.E2_CAPTURE_PACKAGE_DIR;
    const receiptPath = process.env.E2_CAPTURE_PACKAGE_PROOF;
    assert.equal(Boolean(extensionDir), Boolean(receiptPath));
    assert(
      !publicDemo || !receiptPath,
      'Public playback never runs the interrupted-capture fixture',
    );
    const packageProof = receiptPath
      ? JSON.parse(await fs.readFile(receiptPath, 'utf8'))
      : undefined;
    if (packageProof) {
      const stamp = JSON.parse(await fs.readFile(process.env.E2_BUILD_STAMP, 'utf8'));
      assert.deepEqual(
        [
          packageProof.sha,
          packageProof.memberDigest,
          packageProof.members,
          packageProof.extensionVersion,
        ],
        [stamp.sha, stamp.digest, stamp.files.length, stamp.version],
      );
      assert.match(packageProof.archiveSha256, /^[0-9a-f]{64}$/);
    }
    await require('./capture-history.cjs').runCaptureHistory({
      open: async () => (app = await start(dir, publicDemo, null, extensionDir)),
      stop: () => app.ctx.close(),
      provision: (id, grants) => provision(dir, id, grants),
      snapshot,
      verify: verifyServedBuild,
      until,
      fixture,
      publicDemo,
      packageProof,
    });
  } finally {
    await app?.ctx.close().catch(() => {});
    await fixture?.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function run() {
  const journey = process.env.E2_JOURNEY ?? 'all';
  if (journey === 'all') return main();
  if (profile) throw new Error('Focused journeys require a fresh disposable profile.');
  if (journey === 'windows-native-popup') {
    assert(uiExecutionLane(journey, process.platform).nativeConsent);
    await nativePopupJourney();
  } else if (journey === 'windows-native-audio-fallback') await nativeAudioFallbackJourney();
  else if (journey === 'manga-spa') await readerSpaJourney();
  else if (journey === 'native-import') await nativeImportJourney();
  else if (journey === 'manga-release-review' || journey === 'episode-conflict')
    await uiJourney(journey);
  else if (journey === 'ui') await uiJourney();
  else if (journey === 'chromium-package-replacement')
    await require('./chromium-package-replacement.cjs').runChromiumPackageReplacement({
      start,
      provision,
      verifyServedBuild,
      snapshot,
      until,
    });
  else if (journey === 'capture-history') return captureHistoryJourney(null);
  else if (journey === 'windows-structured-journal') await nativeStructuredJournalJourney();
  else if (journey === 'public-video' || journey === 'public-mdn-video') {
    const { publicDemos } = require('./capture-history-public.cjs');
    return captureHistoryJourney(publicDemos[journey === 'public-video' ? 'w3c' : 'mozilla']);
  } else throw new Error('Unknown Chromium journey: ' + journey);
  console.log('PASS focused Chromium journey: ' + journey);
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
