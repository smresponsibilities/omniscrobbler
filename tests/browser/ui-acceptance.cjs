const { gzipSync } = require('node:zlib');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const { assertPopupFixtureTab } = require('./popup-fixture-tab.cjs');
const { createUiCaseRunner, finishWithoutMasking } = require('./ui-run-lifecycle.cjs');
const longformDisclosure = /^Audio, podcasts, audiobook parts, articles and videos · local pilot$/;

const tabs = [
  ['sites', 'Sites', 'Tracked sites'],
  ['history', 'History', 'History'],
  ['library', 'Library', 'Library'],
  ['learning', 'Learning', 'Learning · local pilot'],
  ['journal', 'Journal', 'Private journal · manual pilot'],
  ['stats', 'Stats', 'Activity'],
  ['accounts', 'Accounts', 'Accounts'],
  ['preferences', 'Preferences', 'Appearance and page notifications'],
];

// A browser-native action popup is not a Playwright page, so the popup document is opened
// in a tab and only the active-tab lookup answers with the real fixture tab identity.
// Every other popup call is the installed extension's own code against real browser APIs.
async function openPopup(tab, context) {
  const popup = await context.ctx.newPage();
  await popup.addInitScript(({ id, url }) => {
    const active = { id, url };
    const query = chrome.tabs.query.bind(chrome.tabs);
    const replaced = (info) =>
      info?.active === true && info?.currentWindow === true
        ? Promise.resolve([active])
        : query(info);
    try {
      chrome.tabs.query = replaced;
    } catch {
      Object.defineProperty(chrome.tabs, 'query', { configurable: true, value: replaced });
    }
  }, tab);
  await popup.goto(context.url + '/popup.html');
  await popup.waitForLoadState('domcontentloaded', { timeout: 15000 });
  return popup;
}

function fixtureServer() {
  const server = http.createServer((request, response) => {
    response.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    response.end(
      '<!doctype html><html><head><title>Omni popup fixture</title></head>' +
        '<body><h1>Omni popup fixture</h1></body></html>',
    );
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () =>
      resolve({
        url: 'http://127.0.0.1:' + server.address().port + '/watch',
        close: () => {
          server.closeAllConnections?.();
          return new Promise((done) => server.close(done));
        },
      }),
    );
  });
}

async function runPopupSessionActions(sessionApp, consent, evidence, verifyServedBuild) {
  const fixture = await fixtureServer();
  const tab = await sessionApp.ctx.newPage();
  const setup = await sessionApp.ctx.newPage();
  const origin = 'http://127.0.0.1/*';
  let popup;
  try {
    const sessionOptions = sessionApp.url + '/options.html';
    await setup.goto(sessionOptions + '#sites');
    await verifyServedBuild(setup);
    const site = setup.getByRole('textbox', { name: 'Website address' });
    await site.waitFor();
    await setup.getByText('Loading site access…', { exact: true }).waitFor({ state: 'hidden' });
    const readSite = (pattern) =>
      setup.evaluate(
        async (p) => ({
          granted: await chrome.permissions.contains({ origins: [p] }),
          intent: (
            (await chrome.storage.local.get('trackedSiteIntent')).trackedSiteIntent ?? []
          ).includes(p),
          registered: (await chrome.scripting.getRegisteredContentScripts()).some(
            (script) => script.id === p,
          ),
        }),
        pattern,
      );
    const inactive = { granted: false, intent: false, registered: false };
    assert(['native', 'pregrant'].includes(consent.kind));
    assert.deepEqual(
      await readSite(origin),
      { ...inactive, granted: consent.kind === 'pregrant' },
      'a fresh profile or provisioned consent alone must not activate tracking',
    );

    // Bind the disposable tab ID and window while it still shows an
    // extension page. Once it navigates, Chromium deliberately hides the
    // foreign page's URL until host permission is granted.
    await tab.goto(sessionOptions + '#history');
    await tab.getByText('No scrobbles yet.').waitFor();
    const fixtureOwner = await tab.evaluate(async () => {
      const { id, windowId } = await chrome.tabs.getCurrent();
      return { id, windowId };
    });
    const fixtureTabId = fixtureOwner.id;
    const fixtureBinding = { ...fixtureOwner, url: fixture.url };
    const response = await tab.goto(fixture.url);
    assert.equal(response?.url(), fixture.url, 'Fixture must not redirect');
    assert.equal(response.status(), 200, 'Fixture did not serve its own page');
    let stable = true;
    tab.on('framenavigated', (frame) => {
      if (frame === tab.mainFrame()) stable = false;
    });
    const readBoundTab = async (granted) => {
      const browserTab = await setup.evaluate((id) => chrome.tabs.get(id), fixtureTabId);
      const actualUrl = await tab.evaluate(() => location.href);
      const title = await tab.title();
      return assertPopupFixtureTab(
        fixtureBinding,
        browserTab,
        { url: actualUrl, title, stable: stable && tab.url() === fixture.url },
        granted,
      );
    };
    const initialIdentity = await readBoundTab(consent.kind === 'pregrant');
    const seeded = await setup.evaluate(
      async ({ url, rawTitle, id, tabId, fixtureWindowId }) => {
        const owner = await chrome.tabs.get(tabId);
        if (
          owner.id !== tabId ||
          owner.windowId !== fixtureWindowId ||
          (owner.url && owner.url !== url)
        )
          throw new Error('Fixture tab identity changed before seeding');
        const now = Date.now();
        const state = {
          connectorId: 'fixture',
          kind: 'show',
          season: 1,
          episode: 4,
          url,
          rawTitle,
          capturedAt: now,
          paused: false,
          progress: 0.4,
        };
        const db = await new Promise((resolve, reject) => {
          const request = indexedDB.open('omniscrobbler-ledger');
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        try {
          await new Promise((resolve, reject) => {
            const tx = db.transaction(['events', 'sessions', 'meta'], 'readwrite');
            tx.objectStore('events').add({
              id,
              createdAt: now,
              state,
              status: 'pending',
              attempts: 0,
              delivered: {},
              // Mirror the production Started receipt paired with this unfinished session.
              // An ordinary pending completion must not authorize the start-only controls.
              startedOnly: true,
              resolutionPending: false,
            });
            tx.objectStore('sessions').add({
              key: tabId + ':' + new URL(url).origin + ':fixture',
              connectorId: 'fixture',
              kind: 'show',
              season: 1,
              episode: 4,
              url,
              rawTitle,
              bestProgress: 0.4,
              startedAt: now,
              lastSeenAt: now,
              scrobbled: false,
              occurrenceId: id,
              tabId,
              lastProgress: 0.4,
              lastPaused: false,
            });
            const meta = tx.objectStore('meta');
            const revision = meta.get('revision');
            revision.onsuccess = () =>
              meta.put({ key: 'revision', value: (revision.result?.value ?? 0) + 1 });
            tx.oncomplete = resolve;
            tx.onabort = () => reject(tx.error);
          });
        } finally {
          db.close();
        }
        return tabId;
      },
      {
        url: fixture.url,
        rawTitle: 'CI popup session',
        id: 'ci-popup-occurrence',
        tabId: fixtureTabId,
        fixtureWindowId: fixtureOwner.windowId,
      },
    );
    assert.equal(seeded, fixtureTabId);
    assert.equal(await readBoundTab(consent.kind === 'pregrant'), initialIdentity);
    const fixtureTab = { id: fixtureTabId, url: fixture.url };
    popup = await openPopup(fixtureTab, sessionApp);
    await popup.getByText('Tracking is off for this site.', { exact: true }).waitFor();
    assert.equal(
      await popup.getByRole('heading', { name: 'CI popup session', exact: true }).count(),
      0,
    );
    assert.equal(
      await popup.getByRole('button', { name: 'Cancel this capture', exact: true }).count(),
      0,
    );
    await popup.close();
    popup = undefined;
    const submit = setup.getByRole('button', { name: 'Add site', exact: true });
    await site.fill(origin);
    let denyReceipt;
    let allowReceipt;
    let deniedIdentity;
    if (consent.kind === 'native') {
      denyReceipt = await consent.choose(setup, () => submit.click(), 'deny');
      await setup.getByText('Permission denied for that site.', { exact: true }).waitFor();
      assert.deepEqual(await readSite(origin), inactive, 'native denial must not track');
      deniedIdentity = await readBoundTab(false);
      await site.fill(origin);
      allowReceipt = await consent.choose(setup, () => submit.click(), 'allow');
    } else {
      await submit.click();
    }
    // This control is published only after inspection sees the native grant,
    // durable intent, and exact browser registration. In Playwright 1.59,
    // waitForFunction with an async predicate can return on its first Promise.
    await setup.getByRole('button', { name: 'Manage tracked sites (1)', exact: true }).waitFor();
    assert.deepEqual(
      await readSite(origin),
      { granted: true, intent: true, registered: true },
      'explicit Sites opt-in must register the permitted scope',
    );
    const allowedIdentity = await readBoundTab(true);
    popup = await openPopup(fixtureTab, sessionApp);
    await popup.getByRole('heading', { name: 'CI popup session', exact: true }).waitFor();
    await popup.getByText('Tracking', { exact: true }).waitFor();
    await popup.getByRole('button', { name: 'Correct title…', exact: true }).click();
    const review = popup.getByLabel('Title to review');
    assert.equal(await review.inputValue(), 'CI popup session');
    await popup.locator('form').getByRole('button', { name: 'Cancel', exact: true }).click();
    assert.equal(await popup.getByLabel('Title to review').count(), 0);
    await popup.getByRole('button', { name: 'Block title…', exact: true }).click();
    await popup
      .getByText('Block future titles containing “CI popup session” on every site?', {
        exact: true,
      })
      .waitFor();
    await popup.getByRole('button', { name: 'Block future matches', exact: true }).click();
    await popup.getByRole('alert').filter({ hasText: 'Future title matches blocked.' }).waitFor();
    const blocked = await popup.evaluate(
      async () => (await chrome.storage.local.get('settings')).settings.blocklist.titles,
    );
    assert(blocked.includes('CI popup session'), JSON.stringify(blocked));
    await popup.getByRole('button', { name: 'Cancel this capture', exact: true }).click();
    await popup.getByRole('alert').filter({ hasText: 'Capture cancelled.' }).waitFor();
    await popup.getByText('Cancelled', { exact: true }).waitFor();
    const stored = await popup.evaluate(async (id) => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('omniscrobbler-ledger');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        return await new Promise((resolve, reject) => {
          const tx = db.transaction(['events', 'queue', 'receipts'], 'readonly');
          const read = tx.objectStore('events').get(id);
          const jobs = tx.objectStore('queue').count();
          const receipts = tx.objectStore('receipts').count();
          tx.oncomplete = () =>
            resolve({ row: read.result, jobs: jobs.result, receipts: receipts.result });
          read.onerror = () => reject(read.error);
        });
      } finally {
        db.close();
      }
    }, 'ci-popup-occurrence');
    assert.equal(stored?.row?.status, 'failed');
    assert.equal(stored?.row?.lastError, 'Cancelled by user');
    assert.equal(stored.jobs, 0);
    assert.equal(stored.receipts, 0);
    await popup.screenshot({
      path: path.join(evidence, 'popup-session-cancelled.png'),
      fullPage: true,
    });
    assert(await setup.evaluate((p) => chrome.permissions.remove({ origins: [p] }), origin));
    await popup.getByText('Tracking is off for this site.', { exact: true }).waitFor();
    await setup.reload();
    await setup.getByText('Loading site access…', { exact: true }).waitFor({ state: 'hidden' });
    await setup.getByRole('textbox', { name: 'Website address' }).waitFor();
    // The permission event clears durable authorization before unregistering the
    // script. Wait for both; the popup's hidden session alone does not certify cleanup.
    let revoked = await readSite(origin);
    for (
      let attempt = 0;
      (revoked.granted || revoked.intent || revoked.registered) && attempt < 80;
      attempt++
    ) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      revoked = await readSite(origin);
    }
    assert.deepEqual(revoked, inactive, 'revocation must clear registration and intent');
    const revokedIdentity = await readBoundTab(false);
    assert.equal(
      await popup.getByRole('heading', { name: 'CI popup session', exact: true }).count(),
      0,
    );
    if (consent.kind === 'native') {
      const build = JSON.parse(await fs.readFile(process.env.E2_BUILD_STAMP, 'utf8'));
      await fs.writeFile(
        path.join(evidence, 'windows-native-consent.json'),
        JSON.stringify(
          {
            sha: build.sha,
            digest: build.digest,
            scope: 'installed-disposable-loopback',
            installed: sessionApp.installed,
            deny: denyReceipt,
            allow: allowReceipt,
            fixtureTabUrlVisibility: {
              initial: initialIdentity,
              denied: deniedIdentity,
              allowed: allowedIdentity,
              revoked: revokedIdentity,
            },
            revoked: true,
            queued: 0,
            receipts: 0,
          },
          null,
          2,
        ) + '\n',
        { flag: 'wx' },
      );
    }
    console.log(
      'PASS Chromium installed popup: consent gate, review, cancel, live revocation, zero jobs/receipts',
    );
  } catch (error) {
    await popup
      ?.screenshot({ path: path.join(evidence, 'popup-session-failure.png') })
      .catch(() => {});
    throw error;
  } finally {
    await popup?.close().catch(() => {});
    await setup.close().catch(() => {});
    await tab.close().catch(() => {});
    await fixture.close();
  }
}

async function runMalojaLoopback(app, verifyServedBuild, koito = false) {
  const requestPath = koito ? '/apis/listenbrainz/1/submit-listens' : '/apis/mlj_1/newscrobble';
  const serverLabel = koito ? 'ListenBrainz-compatible server URL' : 'Maloja server origin';
  const keyLabel = koito ? 'ListenBrainz-compatible API token' : 'Maloja API key';
  const received = [];
  const server = http.createServer((request, response) => {
    let raw = '';
    request.setEncoding('utf8');
    request.on('data', (part) => {
      raw += part;
      if (raw.length > 4096) request.destroy();
    });
    request.on('end', () => {
      if (request.method !== 'POST' || request.url !== requestPath) {
        response.writeHead(400).end();
        return;
      }
      if (koito && request.headers.authorization !== 'Token loopback-fixture-key') {
        response.writeHead(401).end();
        return;
      }
      received.push(raw);
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ status: koito ? 'ok' : 'success' }));
    });
  });
  let page;
  return finishWithoutMasking(async () => {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const origin = 'http://127.0.0.1:' + server.address().port;
    page = await app.ctx.newPage();
    page.setDefaultTimeout(15000);
    await page.goto(app.url + '/options.html#journal');
    await verifyServedBuild(page);
    await page.getByRole('heading', { name: 'Private journal · manual pilot' }).waitFor();
    const listen = {
      id: koito ? 'ci-local-koito' : 'ci-local-maloja',
      videoId: 'abcdefghijk',
      title: 'Loopback Music',
      artist: 'Loopback Artist',
      listenedAt: 1704067200000,
      duration: 100,
      observedSeconds: 60,
    };
    assert.equal(
      await page.evaluate(async (row) => {
        const allowed = await chrome.permissions.contains({ origins: ['http://127.0.0.1/*'] });
        await chrome.storage.local.set({
          'music-capture:v1': { version: 1, sessions: {}, listens: [row] },
        });
        return allowed;
      }, listen),
      true,
      'fixture must have the browser-owned loopback host pregrant',
    );
    const panel = page.locator('details.maloja-disclosure');
    await panel.locator('summary').click();
    if (koito) await panel.getByLabel('Self-hosted destination').selectOption('koito');
    await panel.getByLabel(serverLabel).fill(origin);
    await panel.getByLabel('Locally observed music listen').selectOption(listen.id);
    await panel.getByRole('button', { name: 'Review this listen', exact: true }).click();
    await panel.getByLabel(keyLabel).fill('loopback-fixture-key');
    assert.equal(received.length, 0, 'review must not send');
    await panel.getByRole('button', { name: 'Send this listen once', exact: true }).click();
    await panel
      .getByRole('status')
      .filter({
        hasText: koito
          ? 'The ListenBrainz-compatible server accepted the listen.'
          : 'Maloja accepted the listen.',
      })
      .waitFor();
    assert.deepEqual(
      received.map((raw) => JSON.parse(raw)),
      [
        koito
          ? {
              listen_type: 'single',
              payload: [
                {
                  listened_at: 1704067200,
                  track_metadata: { artist_name: 'Loopback Artist', track_name: 'Loopback Music' },
                },
              ],
            }
          : {
              key: 'loopback-fixture-key',
              artists: ['Loopback Artist'],
              title: 'Loopback Music',
              duration: 60,
              length: 100,
              time: 1704067200,
            },
      ],
    );
    const storageKey = koito ? 'music-receipts:custom-listenbrainz:v1' : 'music-receipts:maloja:v1';
    const receipts = await page.evaluate(
      async (key) => (await chrome.storage.local.get(key))[key],
      storageKey,
    );
    assert.equal(receipts.length, 1);
    const { at, ...receipt } = receipts[0];
    assert(Number.isFinite(at));
    assert.deepEqual(receipt, { id: listen.id, outcome: 'accepted' });
    assert.equal(await panel.getByLabel(keyLabel).count(), 0);
    console.log(
      `PASS installed Chromium Options ${koito ? 'Koito' : 'Maloja'} send: one localhost request and an accepted receipt`,
    );
  }, [
    ['page', () => page?.close()],
    [
      'loopback server',
      async () => {
        server.closeAllConnections?.();
        if (server.listening) await new Promise((resolve) => server.close(resolve));
      },
    ],
  ]);
}

async function runUi(app, verifyServedBuild, withPopupSiteGrant) {
  const evidence = process.env.E2_EVIDENCE_DIR;
  assert(evidence, 'UI evidence directory required');
  await fs.mkdir(evidence, { recursive: true });
  const errors = [];
  app.ctx.on('weberror', (event) => errors.push(event.error().message));
  const page = await app.ctx.newPage();
  page.setDefaultTimeout(10000);
  await app.ctx.tracing.start({ screenshots: true, snapshots: true, sources: false });
  const opts = app.url + '/options.html';
  const axe = await fs.readFile(require.resolve('axe-core/axe.min.js'), 'utf8');

  const { check, results, observeLoss, assertComplete, runtimeLoss } = createUiCaseRunner({
    captureFailure: (name) => page.screenshot({ path: path.join(evidence, name + '-failure.png') }),
  });
  app.ctx.on('close', () => observeLoss('context-closed'));
  app.ctx.browser()?.on('disconnected', () => observeLoss('browser-disconnected'));
  page.on('crash', () => observeLoss('page-crashed'));

  async function screen(name, audit = false) {
    const controls = await page.evaluate(() =>
      Array.from(document.querySelectorAll('button,input,select,textarea,a[href],summary'))
        .filter((el) => {
          if (!el.getClientRects().length || !el.checkVisibility({ visibilityProperty: true }))
            return false;
          for (let parent = el.parentElement; parent; parent = parent.parentElement) {
            if (
              parent.matches('details:not([open])') &&
              !parent.querySelector(':scope > summary')?.contains(el)
            )
              return false;
          }
          return true;
        })
        .map((el) => ({
          tag: el.tagName.toLowerCase(),
          type: el.getAttribute('type'),
          label: (
            el.getAttribute('aria-label') ||
            Array.from(el.labels || [])
              .map((label) => label.textContent)
              .join(' ') ||
            el.textContent ||
            el.getAttribute('title') ||
            ''
          )
            .trim()
            .slice(0, 200),
          disabled: el.matches(':disabled,[aria-disabled="true"]'),
        })),
    );
    await fs.writeFile(
      path.join(evidence, name + '-controls.json'),
      JSON.stringify(controls, null, 2),
    );
    await page.evaluate(() => document.fonts.ready.then(() => true));
    const geometry = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      content: document.documentElement.scrollWidth,
    }));
    await page.screenshot({ path: path.join(evidence, name + '.png'), fullPage: true });
    if (audit) {
      // Evaluation through the automation protocol; no production CSP changes.
      await page.evaluate(axe);
      const result = await page.evaluate(async () => {
        const report = await window.axe.run(document, {
          runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
        });
        return {
          violations: report.violations.map(({ id, impact, nodes }) => ({
            id,
            impact,
            nodes: nodes.map(({ target, failureSummary }) => ({ target, failureSummary })),
          })),
          incomplete: report.incomplete.map(({ id, nodes }) => ({ id, count: nodes.length })),
        };
      });
      await fs.writeFile(path.join(evidence, name + '-axe.json'), JSON.stringify(result, null, 2));
      assert.equal(result.violations.length, 0, JSON.stringify(result.violations));
    }
    assert(geometry.content <= geometry.viewport + 1, JSON.stringify(geometry));
  }

  async function go(id, label, heading) {
    await page.goto(opts + '#' + id);
    await page.getByRole('heading', { name: heading, exact: true }).waitFor();
    const active = page
      .getByRole('navigation', { name: 'Settings sections' })
      .locator('[aria-current="page"]');
    assert.equal(await active.count(), 1);
    assert.equal((await active.textContent()).trim(), label);
  }

  let primary;
  let payload;
  let browserVersion;
  try {
    await page.goto(opts + '#history');
    await page.getByText('No scrobbles yet.').waitFor();
    payload = await verifyServedBuild(page);
    // The HTTP user agent reduces the patch version; use the running browser's own DevTools product.
    const cdp = await app.ctx.newCDPSession(page);
    try {
      const { product } = await cdp.send('Browser.getVersion');
      browserVersion = /^(?:Chrome|Chromium|HeadlessChrome)\/([0-9]+(?:\.[0-9]+){3})$/.exec(
        product,
      )?.[1];
      assert(browserVersion, 'Could not attest the installed Chromium browser version');
    } finally {
      await cdp.detach().catch(() => {});
    }
    for (const [theme, width, height] of [
      ['light', 1280, 900],
      ['dark', 1280, 900],
      ['light', 360, 800],
      ['dark', 360, 800],
    ]) {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await page.setViewportSize({ width, height });
      for (const [id, label, heading] of tabs) {
        const name = theme + '-' + width + '-' + id;
        await check(name, async () => {
          await go(id, label, heading);
          if (id === 'sites')
            await page
              .getByText('Loading site access…', { exact: true })
              .waitFor({ state: 'hidden' });
          await screen(name, true);
        });
      }
    }
    // Reflow at the WCAG 400%-zoom-equivalent CSS viewport, not pinch zoom.
    await page.setViewportSize({ width: 320, height: 800 });
    for (const tab of tabs) {
      await check('reflow-320-' + tab[0], async () => {
        await go(...tab);
        await screen('reflow-320-' + tab[0], true);
      });
    }
    await check('narrow-site-onboarding-history-link', async () => {
      await page.setViewportSize({ width: 360, height: 760 });
      try {
        await go(...tabs[0]);
        await page.getByText('No sites tracked yet.', { exact: true }).waitFor();
        const firstFold = await page
          .getByRole('searchbox', { name: 'Filter preloaded sites' })
          .evaluate((finder) => {
            const box = finder.getBoundingClientRect();
            return { top: box.top, bottom: box.bottom, height: innerHeight, scroll: scrollY };
          });
        assert(
          firstFold.scroll === 0 && firstFold.top >= 0 && firstFold.bottom <= firstFold.height,
          'Supported-site finder must start fully visible in the 360x760 first-run viewport: ' +
            JSON.stringify(firstFold),
        );
        const link = page.locator('.empty ol').getByRole('link', { name: 'History', exact: true });
        await link.waitFor();
        const flow = await link.evaluate((a) => {
          const item = a.closest('li');
          const preceding = document.createRange();
          preceding.selectNodeContents(a.previousSibling);
          const lastLine = Array.from(preceding.getClientRects()).at(-1);
          return {
            itemDisplay: getComputedStyle(item).display,
            linkDisplay: getComputedStyle(a).display,
            copyUsesFullLine: (lastLine?.width ?? 0) > 0 && item.scrollWidth <= item.clientWidth,
          };
        });
        assert.deepEqual(flow, {
          itemDisplay: 'list-item',
          linkDisplay: 'inline',
          copyUsesFullLine: true,
        });
        await screen('site-onboarding-360', true);
        await link.click();
        await page.getByRole('heading', { name: 'History', exact: true }).waitFor();
        assert.equal(new URL(page.url()).hash, '#history');
      } finally {
        await page.setViewportSize({ width: 320, height: 900 });
      }
    });
    await check('forced-colors-native-site-checkbox', async () => {
      await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' });
      try {
        await go(...tabs[0]);
        const shortcut = page.getByRole('button', { name: 'Find a supported site', exact: true });
        async function assertNativeShortcutColors(hovered) {
          const colors = await shortcut.evaluate((button) => {
            // Sample the runner's own palette: high contrast colors need not be black and white.
            const sample = document.createElement('button');
            sample.style.cssText =
              'position:absolute;visibility:hidden;forced-color-adjust:none;color:ButtonText;background-color:ButtonFace';
            button.after(sample);
            const actual = getComputedStyle(button);
            const system = getComputedStyle(sample);
            const result = {
              text: actual.color,
              fill: actual.backgroundColor,
              paletteText: system.color,
              paletteFill: system.backgroundColor,
              filter: actual.filter,
              adjustment: actual.forcedColorAdjust,
              hovered: button.matches(':hover'),
            };
            sample.remove();
            return result;
          });
          assert.deepEqual(
            {
              text: colors.text,
              fill: colors.fill,
              filter: colors.filter,
              adjustment: colors.adjustment,
              hovered: colors.hovered,
            },
            {
              text: colors.paletteText,
              fill: colors.paletteFill,
              filter: 'none',
              adjustment: 'auto',
              hovered,
            },
          );
        }
        await page.mouse.move(0, 0);
        await assertNativeShortcutColors(false);
        await shortcut.hover();
        await assertNativeShortcutColors(true);
        await shortcut.press('Enter');
        const catalog = page.getByRole('searchbox', { name: 'Filter preloaded sites' });
        assert(await catalog.evaluate((input) => document.activeElement === input));
        await catalog.fill('MangaDex');
        const checkbox = page.getByRole('checkbox', { name: 'MangaDex', exact: true });
        await checkbox.waitFor();
        const state = await checkbox.evaluate((element) => ({
          forced: matchMedia('(forced-colors: active)').matches,
          opacity: getComputedStyle(element).opacity,
          width: element.getBoundingClientRect().width,
          customDisplay: getComputedStyle(element.nextElementSibling).display,
        }));
        assert(state.forced && state.opacity === '1' && state.width > 1);
        assert.equal(state.customDisplay, 'none');
        await screen('forced-colors-sites', true);
      } finally {
        await page.emulateMedia({ forcedColors: 'none', reducedMotion: 'reduce' });
      }
    });
    await check('rtl-narrow-sites-navigation', async () => {
      await go(...tabs[0]);
      await page.evaluate(() => (document.documentElement.dir = 'rtl'));
      try {
        await page.getByRole('searchbox', { name: 'Filter preloaded sites' }).fill('MangaDex');
        const checkbox = page.getByRole('checkbox', { name: 'MangaDex', exact: true });
        await checkbox.waitFor();
        await checkbox.focus();
        assert(await checkbox.evaluate((element) => document.activeElement === element));
        await screen('rtl-320-sites', true);
      } finally {
        await page.evaluate(() => document.documentElement.removeAttribute('dir'));
      }
    });
    await page.setViewportSize({ width: 1280, height: 900 });
    await check('primary-hover-contrast-both-themes', async () => {
      for (const theme of ['light', 'dark']) {
        await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
        await go(...tabs[3]);
        const button = page.getByRole('button', { name: 'Create course', exact: true });
        await button.hover();
        const contrast = await button.evaluate((element) => {
          const luminance = (color) => {
            const channels = color
              .match(/\d+(?:\.\d+)?/g)
              .slice(0, 3)
              .map((value) => {
                const c = Number(value) / 255;
                return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
              });
            return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
          };
          const style = getComputedStyle(element);
          const foreground = luminance(style.color);
          const background = luminance(style.backgroundColor);
          return (
            (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05)
          );
        });
        assert(contrast >= 4.5, theme + ' primary hover contrast: ' + contrast);
        await screen('primary-hover-' + theme, true);
      }
    });
    await check('navigation-keyboard-reload-back', async () => {
      await go(...tabs[0]);
      await page.reload();
      await page.getByRole('heading', { name: 'Tracked sites', exact: true }).waitFor();
      await page.keyboard.press('Tab');
      assert.equal(
        await page.evaluate(() => document.activeElement.textContent.trim()),
        'Skip to settings content',
      );
      await page.keyboard.press('Enter');
      assert.equal(await page.evaluate(() => document.activeElement.id), 'settings-content');
      const nav = page.getByRole('navigation', { name: 'Settings sections' });
      for (const [id, label, heading] of tabs) {
        await nav.getByRole('link', { name: label, exact: true }).click();
        await page.getByRole('heading', { name: heading, exact: true }).waitFor();
        assert.equal(new URL(page.url()).hash, '#' + id);
      }
      await page.reload();
      await page.getByRole('heading', { name: tabs.at(-1)[2], exact: true }).waitFor();
      await page.goBack();
      await page.getByRole('heading', { name: 'Accounts', exact: true }).waitFor();
      for (const hash of ['rules', 'ai', 'backup']) {
        await page.goto(opts + '#' + hash);
        await page.getByRole('heading', { name: tabs.at(-1)[2], exact: true }).waitFor();
      }
    });
    await check('sites-search', async () => {
      await go(...tabs[0]);
      await page.getByText('Loading site access…', { exact: true }).waitFor({ state: 'hidden' });
      await page.getByRole('searchbox', { name: 'Filter preloaded sites' }).fill('MangaDex');
      await page.getByRole('checkbox', { name: 'MangaDex', exact: true }).waitFor();
      assert.equal(await page.locator('.site-list li').count(), 1);
      await screen('sites-search');
    });
    await check('learning-create-reload', async () => {
      await go(...tabs[3]);
      await page.getByLabel('Course title').fill('CI fixture course');
      await page.getByRole('button', { name: 'Create course', exact: true }).click();
      await page.getByRole('heading', { name: 'CI fixture course', exact: true }).waitFor();
      await page.getByLabel('Lesson title').fill('CI fixture lesson');
      await page.getByRole('button', { name: 'Add lesson', exact: true }).click();
      await page.getByText('1. CI fixture lesson', { exact: true }).first().waitFor();
      await page.reload();
      await page.getByText('1. CI fixture lesson', { exact: true }).first().waitFor();
      await screen('learning-populated', true);
    });
    await check('learning-reorder-complete-cross-tab-delete', async () => {
      await go(...tabs[3]);
      await page.getByText('1. CI fixture lesson', { exact: true }).waitFor();
      const lesson = (title) =>
        page.locator('div.card').filter({ has: page.getByText(title, { exact: true }) });
      const first = lesson('1. CI fixture lesson');
      assert(await first.getByRole('button', { name: 'Move up' }).isDisabled());
      assert(await first.getByRole('button', { name: 'Move down' }).isDisabled());
      await page.getByLabel('Lesson title').fill('CI 日本語 • δεύτερο');
      await page.getByRole('button', { name: 'Add lesson', exact: true }).click();
      await page.getByText('2. CI 日本語 • δεύτερο', { exact: true }).waitFor();
      const other = await app.ctx.newPage();
      try {
        await other.goto(opts + '#learning');
        await other.getByText('2. CI 日本語 • δεύτερο', { exact: true }).waitFor();
        await lesson('2. CI 日本語 • δεύτερο').getByRole('button', { name: 'Move up' }).click();
        await page.getByText('1. CI 日本語 • δεύτερο', { exact: true }).waitFor();
        await other.getByText('1. CI 日本語 • δεύτερο', { exact: true }).waitFor();
        const top = lesson('1. CI 日本語 • δεύτερο');
        await top.getByRole('checkbox', { name: 'Self-reported complete' }).check();
        await page.getByText('1 / 2 lessons marked complete', { exact: true }).waitFor();
        await other.getByText('1 / 2 lessons marked complete', { exact: true }).waitFor();
        await page.reload();
        await page.getByText('1 / 2 lessons marked complete', { exact: true }).waitFor();
        assert(await top.getByRole('checkbox', { name: 'Self-reported complete' }).isChecked());
        page.once('dialog', (dialog) => void dialog.dismiss());
        await top.getByRole('button', { name: 'Remove lesson' }).click();
        await page.getByText('1. CI 日本語 • δεύτερο', { exact: true }).waitFor();
        page.once('dialog', (dialog) => void dialog.accept());
        await top.getByRole('button', { name: 'Remove lesson' }).click();
        await page.getByText('1. CI fixture lesson', { exact: true }).waitFor();
        await other.getByText('1. CI fixture lesson', { exact: true }).waitFor();
        await other
          .getByText('1. CI 日本語 • δεύτερο', { exact: true })
          .waitFor({ state: 'hidden' });
        await screen('learning-cross-tab', true);
      } finally {
        await other.close();
      }
    });
    await check('learning-invalid-batch-and-course-isolation', async () => {
      await go(...tabs[3]);
      const first = page.getByRole('heading', { name: 'CI fixture course', exact: true });
      await first.waitFor();
      const course = page.getByRole('combobox', { name: 'Course', exact: true });
      const original = await course.inputValue();
      await page.getByLabel('Course title').fill('CI second course');
      await page.getByRole('button', { name: 'Create course' }).click();
      await course.locator('option').filter({ hasText: 'CI second course' }).waitFor({
        state: 'attached',
      });
      await page.getByText('Add multiple lesson links', { exact: true }).click();
      const links = page.getByLabel('Lesson links', { exact: true });
      const add = page.getByRole('button', { name: 'Add links', exact: true });
      const url = 'https://www.youtube.com/watch?v=abcdefghijk';
      await links.fill(url + '\nhttps://invalid.example/video');
      await add.click();
      await page.getByRole('alert').filter({ hasText: 'No lessons added.' }).waitFor();
      await page.getByText('0 / 1 lessons marked complete', { exact: true }).waitFor();
      await links.fill(url + '\nhttps://youtu.be/abcdefghijk');
      await add.click();
      await page.getByText('0 / 2 lessons marked complete', { exact: true }).waitFor();
      await page.getByLabel('Lesson title').fill('Unsaved course-specific draft');
      await course.selectOption({ label: 'CI second course' });
      await page.getByRole('heading', { name: 'CI second course', exact: true }).waitFor();
      assert.equal(await page.getByLabel('Lesson title').inputValue(), '');
      await page.getByText('Add multiple lesson links', { exact: true }).click();
      assert.equal(await links.inputValue(), '');
      assert(await add.isDisabled());
      await page.getByText('0 / 0 lessons marked complete', { exact: true }).waitFor();
      await course.selectOption(original);
      await page.getByText('0 / 2 lessons marked complete', { exact: true }).waitFor();
      await screen('learning-course-isolation', true);
    });
    await check('journal-create-reload', async () => {
      await go(...tabs[4]);
      await page.getByLabel('Title', { exact: true }).fill('CI fixture book');
      await page.getByRole('combobox', { name: 'Category', exact: true }).selectOption('book');
      await page.getByRole('button', { name: 'Add work', exact: true }).click();
      await page.getByRole('heading', { name: 'Works', exact: true }).waitFor();
      await page.reload();
      await page.getByRole('heading', { name: 'Works', exact: true }).waitFor();
      const select = page.getByRole('combobox', { name: 'Select work' });
      const choices = await select.locator('option').allTextContents();
      assert(choices.some((value) => value.includes('CI fixture book')));
      await screen('journal-populated', true);
      await select.selectOption({ label: 'CI fixture book · book' });
      await disclosure(/^Explore cross-media relationships$/);
      const analytics = await disclosure(/^Self-reported session totals$/);
      await analytics.getByText('No sessions logged.', { exact: true }).waitFor();
    });
    await check('journal-cross-media-path', async () => {
      await go(...tabs[4]);
      const title = page.getByLabel('Title', { exact: true });
      const category = page.getByRole('combobox', { name: 'Category', exact: true });
      const target = page.getByRole('combobox', { name: 'Related work', exact: true });
      const add = page.getByRole('button', { name: 'Add work', exact: true });
      const works = page.getByRole('combobox', { name: 'Select work', exact: true });
      await title.fill('CI cross-media book');
      await category.selectOption('book');
      await add.press('Enter');
      await works
        .getByRole('option', { name: 'CI cross-media book · book', exact: true })
        .waitFor({ state: 'attached' });
      await title.fill('CI cross-media film');
      await category.selectOption('film');
      await add.press('Enter');
      await works
        .getByRole('option', { name: /CI cross-media film/ })
        .waitFor({ state: 'attached' });
      await works.selectOption(
        await works.getByRole('option', { name: /CI cross-media film/ }).getAttribute('value'),
      );
      await target
        .getByRole('option', { name: /CI cross-media book/ })
        .waitFor({ state: 'attached' });
      await target.selectOption({ label: 'CI cross-media book' });
      await page.getByRole('button', { name: 'Link works', exact: true }).press('Enter');
      const graph = await disclosure(/^Explore cross-media relationships$/);
      await graph.getByText(/CI cross-media book · book/).waitFor();
      await graph
        .getByText('1 direct · 0 two-link · 1 other categories', { exact: true })
        .waitFor();
      await graph
        .getByText('CI cross-media film → related-to → CI cross-media book', { exact: true })
        .waitFor();
      await page.reload();
      await works.selectOption({ label: 'CI cross-media film · film' });
      await disclosure(/^Explore cross-media relationships$/);
      await graph
        .getByText('CI cross-media film → related-to → CI cross-media book', { exact: true })
        .waitFor();
      await page.getByRole('button', { name: 'Unlink', exact: true }).press('Enter');
      await graph
        .getByText('No different-media works connected within two saved links.', { exact: true })
        .waitFor();
    });
    await check('mal-import-preview-rollback', async () => {
      await go(...tabs[4]);
      await disclosure(/^Import or restore journal data$/);
      const tracker = await disclosure(/^Import MyAnimeList XML export$/);
      const xml =
        '<?xml version="1.0"?><myanimelist><myinfo/><anime>' +
        '<series_animedb_id>9001</series_animedb_id><series_title>CI MAL import anime</series_title>' +
        '<series_episodes>12</series_episodes><my_watched_episodes>3</my_watched_episodes>' +
        '<my_status>Watching</my_status></anime></myanimelist>';
      const input = tracker.getByLabel('MyAnimeList export XML');
      await input.setInputFiles({
        name: 'mal.xml.gz',
        mimeType: 'application/gzip',
        buffer: gzipSync(xml),
      });
      await tracker.getByText('1 new work(s) · 0 skipped', { exact: true }).waitFor();
      page.once('dialog', (dialog) => void dialog.accept());
      await tracker.getByRole('button', { name: 'Import previewed works', exact: true }).click();
      await tracker
        .getByText('1 work(s) imported locally. No provider delivery.', { exact: true })
        .waitFor();
      const select = page.getByRole('combobox', { name: 'Select work' });
      await select
        .getByRole('option', { name: /CI MAL import anime/ })
        .waitFor({ state: 'attached' });
      page.once('dialog', (dialog) => void dialog.accept());
      await tracker.getByRole('button', { name: 'Roll back import', exact: true }).click();
      await tracker.getByText('Import rolled back.', { exact: true }).waitFor();
      assert.equal(await select.getByRole('option', { name: /CI MAL import anime/ }).count(), 0);
    });
    await check('goodreads-preview-dedup-undo', async () => {
      await go(...tabs[4]);
      await disclosure(/^Import or restore journal data$/);
      const panel = await disclosure(/^Import Goodreads book CSV$/);
      const input = panel.getByLabel('Goodreads book CSV');
      const file = {
        name: 'fixture-goodreads.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(
          'Title,Author,ISBN13,Exclusive Shelf\r\nCI Goodreads fixture,Fixture author,9780306406157,read\r\n',
        ),
      };
      await input.setInputFiles(file);
      await panel.getByText('1 new books · 0 skipped', { exact: true }).waitFor();
      await panel.getByRole('button', { name: 'Import reviewed books' }).press('Enter');
      await panel.getByRole('status').filter({ hasText: '1 books imported locally.' }).waitFor();
      await input.setInputFiles(file);
      await panel.getByText('0 new books · 1 skipped', { exact: true }).waitFor();
      page.once('dialog', (dialog) => void dialog.accept());
      await panel.getByRole('button', { name: 'Undo last Goodreads import' }).press('Enter');
      await panel.getByRole('status').filter({ hasText: 'Goodreads import undone.' }).waitFor();
      await input.setInputFiles(file);
      await panel.getByText('1 new books · 0 skipped', { exact: true }).waitFor();
      await panel.getByRole('button', { name: 'Discard Goodreads preview' }).press('Enter');
    });
    await check('letterboxd-preview-dedup-undo', async () => {
      await go(...tabs[4]);
      await disclosure(/^Import or restore journal data$/);
      const panel = await disclosure(/^Import Letterboxd film CSV$/);
      const input = panel.getByLabel('Letterboxd film CSV');
      const file = {
        name: 'fixture-letterboxd.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(
          'Name,Year,Watched Date\r\nCI Letterboxd fixture,2019,2026-12-16\r\nCI Letterboxd second film,2019,2026-12-17\r\n',
        ),
      };
      await input.setInputFiles(file);
      await panel.getByText('2 new films · 0 skipped', { exact: true }).waitFor();
      await disclosure(/^Review films and years$/);
      await panel.getByText('CI Letterboxd fixture · 2019', { exact: true }).waitFor();
      await panel.getByText('CI Letterboxd second film · 2019', { exact: true }).waitFor();
      await panel.getByRole('button', { name: 'Import reviewed films' }).press('Enter');
      await panel.getByRole('status').filter({ hasText: '2 films imported locally.' }).waitFor();
      await input.setInputFiles(file);
      await panel.getByText('0 new films · 2 skipped', { exact: true }).waitFor();
      page.once('dialog', (dialog) => void dialog.accept());
      await panel.getByRole('button', { name: 'Undo last Letterboxd import' }).press('Enter');
      await panel.getByRole('status').filter({ hasText: 'Letterboxd import undone.' }).waitFor();
      await input.setInputFiles(file);
      await panel.getByText('2 new films · 0 skipped', { exact: true }).waitFor();
      await panel.getByRole('button', { name: 'Discard Letterboxd preview' }).press('Enter');
    });
    await check('work-resume-bookmark-lifecycle', async () => {
      await go(...tabs[4]);
      await page.getByLabel('Title', { exact: true }).fill('CI resume edition work');
      await page
        .locator('label')
        .filter({ hasText: /^Category/ })
        .locator('select')
        .selectOption('book');
      await page.getByRole('button', { name: 'Add work', exact: true }).click();
      const select = page.getByRole('combobox', { name: 'Select work' });
      await select.getByRole('option', { name: /CI resume edition work/ }).waitFor({
        state: 'attached',
      });
      await select.selectOption({ label: 'CI resume edition work · book' });
      await page.getByLabel('Edition label').fill('CI paperback');
      await page.getByRole('button', { name: 'Add edition', exact: true }).click();
      await page.getByText('Edition saved locally.', { exact: true }).waitFor();
      const panel = await disclosure(/^Resume this work$/);
      assert(await panel.getByRole('button', { name: 'Find linked sources (0)' }).isDisabled());
      await panel.getByLabel('Position', { exact: true }).fill('3');
      await panel.getByLabel('Total (optional)').fill('10');
      await panel.getByRole('button', { name: 'Save reading bookmark' }).click();
      await panel.getByText('Manual bookmark saved.', { exact: true }).waitFor();
      await page.reload();
      await select.selectOption({ label: 'CI resume edition work · book' });
      await disclosure(/^Resume this work$/);
      await panel.getByRole('button', { name: 'Edit bookmark' }).click();
      assert.equal(await panel.getByLabel('Position', { exact: true }).inputValue(), '3');
      page.once('dialog', (dialog) => void dialog.dismiss());
      await panel.getByRole('button', { name: 'Remove bookmark' }).click();
      await panel.getByRole('button', { name: 'Edit bookmark' }).waitFor();
      page.once('dialog', (dialog) => void dialog.accept());
      await panel.getByRole('button', { name: 'Remove bookmark' }).click();
      await panel.getByText('Bookmark removed.', { exact: true }).waitFor();
      assert.equal(await panel.getByRole('button', { name: 'Edit bookmark' }).count(), 0);
      await screen('work-resume-bookmark-lifecycle', true);
    });
    await check('preferences-save-reload', async () => {
      await go(...tabs[7]);
      const theme = page.getByLabel('Extension theme');
      await theme.selectOption('dark');
      await page.getByRole('button', { name: 'Save preferences', exact: true }).click();
      await page.getByRole('status').filter({ hasText: /saved/i }).first().waitFor();
      await page.reload();
      await page.waitForFunction(() => document.querySelector('select')?.value === 'dark');
      await screen('preferences-saved');
      for (const label of ['AI tie-breaker', 'Encrypted history sync']) {
        await page.locator('summary').filter({ hasText: label }).click();
      }
      await screen('preferences-expanded', true);
    });
    await check('preferences-disclosure-keyboard', async () => {
      await go(...tabs[7]);
      for (const name of ['Cleanup rules', 'Blocked titles and sites', 'Scrobble thresholds']) {
        const summary = page.locator('summary').filter({ hasText: name });
        const details = summary.locator('..');
        const initial = await details.evaluate((element) => element.open);
        await summary.focus();
        await page.keyboard.press('Enter');
        assert.equal(await details.evaluate((element) => element.open), !initial);
        assert(await summary.evaluate((element) => document.activeElement === element));
        await page.keyboard.press('Space');
        assert.equal(await details.evaluate((element) => element.open), initial);
      }
      await screen('preferences-keyboard-disclosures', true);
    });
    for (const width of [320, 376]) {
      await check('popup-' + width, async () => {
        await page.setViewportSize({ width, height: 600 });
        await page.goto(app.url + '/popup.html');
        await page.getByRole('heading', { name: 'Start tracking', exact: true }).waitFor();
        await screen('popup-' + width, true);
        await page.getByText('Troubleshoot tracking', { exact: true }).click();
        await page.getByRole('button', { name: 'Refresh diagnostics' }).click();
        await screen('popup-diagnostics-' + width, true);
        const opened = app.ctx.waitForEvent('page');
        await page.getByRole('button', { name: 'Choose sites to track' }).click();
        const settings = await opened;
        await settings.getByRole('heading', { name: 'Tracked sites', exact: true }).waitFor();
        assert.equal(new URL(settings.url()).hash, '#sites');
        await settings.close();
      });
    }
    await check('popup-diagnostic-navigation', async () => {
      await page.goto(app.url + '/popup.html');
      await page.getByRole('heading', { name: 'Start tracking', exact: true }).waitFor();
      await page.getByText('Troubleshoot tracking', { exact: true }).click();
      const panel = page.getByRole('region', { name: "Why Didn't This Scrobble?" });
      await panel.getByRole('button', { name: 'Refresh diagnostics' }).click();
      await panel.getByText('No recent diagnostic decisions for this tab.').waitFor();
      assert.equal(await page.getByRole('heading', { name: 'Needs confirmation' }).count(), 0);
      const opened = app.ctx.waitForEvent('page');
      await page.getByRole('button', { name: 'Accounts', exact: true }).click();
      const accounts = await opened;
      await accounts.getByRole('heading', { name: 'Accounts', exact: true }).waitFor();
      assert.equal(new URL(accounts.url()).hash, '#accounts');
      await accounts.close();
      await screen('popup-diagnostic-navigation', true);
    });
    await check('seed-populated-history', async () => {
      await go(...tabs[1]);
      await page.getByText('No scrobbles yet.').waitFor();
      const seed = await fs.readFile(path.join(__dirname, 'ui-history-seed.js'), 'utf8');
      await page.evaluate(seed);
      await page.reload();
      await page.getByText('CI editable movie', { exact: true }).first().waitFor();
    });
    await check('history-pagination-filters', async () => {
      await go(...tabs[1]);
      await page.getByText('CI editable movie', { exact: true }).first().waitFor();
      await page.getByRole('button', { name: 'Next', exact: true }).click();
      await page.getByText('CI history 60', { exact: true }).first().waitFor();
      await page.getByRole('button', { name: 'Prev', exact: true }).click();
      const filter = page.getByLabel('Filter history by title');
      await filter.fill('CI fractional chapter');
      await page.getByText('CI fractional chapter', { exact: true }).first().waitFor();
      await page.getByLabel('Media type', { exact: true }).selectOption('movie');
      await page.getByText('Nothing matches that filter.').waitFor();
      await page.getByRole('button', { name: 'Clear filters', exact: true }).first().click();
      await page.getByText('CI editable movie', { exact: true }).first().waitFor();
      await screen('history-populated-desktop', true);
      await page.setViewportSize({ width: 360, height: 800 });
      await screen('history-populated-narrow', true);
      await page.setViewportSize({ width: 1280, height: 900 });
    });
    await check('history-edit-persist-cancel', async () => {
      await go(...tabs[1]);
      const filter = page.getByLabel('Filter history by title');
      await filter.fill('CI editable movie');
      await page
        .locator('li')
        .filter({ has: page.getByText('CI editable movie', { exact: true }) })
        .getByRole('button', { name: 'Edit title/type', exact: true })
        .click();
      await page.getByLabel('Corrected title').fill('CI renamed movie');
      await screen('history-edit-form', true);
      await page.getByRole('button', { name: 'Cancel', exact: true }).click();
      await page.getByText('CI editable movie', { exact: true }).first().waitFor();
      await page
        .locator('li')
        .filter({ has: page.getByText('CI editable movie', { exact: true }) })
        .getByRole('button', { name: 'Edit title/type', exact: true })
        .click();
      await page.getByLabel('Corrected title').fill('CI renamed movie');
      await page.getByRole('button', { name: 'Save locally', exact: true }).click();
      await filter.fill('');
      await page.getByText('CI renamed movie', { exact: true }).first().waitFor();
      await page.reload();
      await page.getByText('CI renamed movie', { exact: true }).first().waitFor();
    });
    await check('library-private-details', async () => {
      await go(...tabs[2]);
      await page.getByLabel('Find a library title').fill('CI fractional chapter');
      await page.getByRole('button', { name: /CI fractional chapter/ }).click();
      const link = page.locator('summary').filter({ hasText: 'Link to a canonical Journal work' });
      await link.click();
      const linkPanel = link.locator('..');
      const linkSave = linkPanel.getByRole('button', { name: 'Save Journal link' });
      if (await linkSave.count()) {
        assert(await linkSave.isDisabled());
      } else {
        await linkPanel
          .getByText('Create a compatible film, series or book work in Journal first.')
          .waitFor();
      }
      await page.getByLabel('Favourite', { exact: true }).check();
      await page.getByLabel('Rating (1–10, optional)', { exact: true }).fill('8');
      await page.getByLabel('Private note', { exact: true }).fill('CI private note');
      await page.getByRole('button', { name: 'Save personal details', exact: true }).click();
      await page.getByText('Saved on this device.', { exact: true }).waitFor();
      await screen('library-detail', true);
      await page.reload();
      await page.getByLabel('Find a library title').fill('CI fractional chapter');
      await page.getByRole('button', { name: /CI fractional chapter/ }).click();
      assert.equal(
        await page.getByLabel('Private note', { exact: true }).inputValue(),
        'CI private note',
      );
      assert.equal(await page.getByLabel('Favourite', { exact: true }).isChecked(), true);
      page.once('dialog', (dialog) => void dialog.dismiss());
      await page.getByRole('button', { name: 'Delete personal details', exact: true }).click();
      assert.equal(
        await page.getByLabel('Private note', { exact: true }).inputValue(),
        'CI private note',
      );
    });
    await check('anilist-disconnected-action-guard', async () => {
      await go(...tabs[2]);
      const back = page.getByRole('button', { name: 'Back to library' });
      if (await back.isVisible()) await back.click();
      await page.getByLabel('Find a library title').fill('CI fractional chapter');
      await page.getByRole('button', { name: /CI fractional chapter/ }).click();
      const panel = await disclosure(/^AniList account rating and favourite$/);
      await panel.getByRole('button', { name: 'Read current AniList values' }).click();
      await panel.getByText(/Unable to verify account and media/).waitFor();
      assert.equal(await panel.getByRole('button', { name: 'Apply AniList rating' }).count(), 0);
      assert.equal(await panel.getByRole('button', { name: 'Apply AniList favourite' }).count(), 0);
      await screen('anilist-disconnected-action-guard', true);
    });
    await check('stats-populated', async () => {
      await go(...tabs[5]);
      await page.getByRole('img', { name: 'Scrobbles per week' }).waitFor();
      await page.getByRole('img', { name: 'Daily scrobble heatmap' }).waitFor();
      await screen('stats-populated', true);
    });
    await check('invalid-site-and-empty-search', async () => {
      await go(...tabs[0]);
      await page.getByText('Loading site access…', { exact: true }).waitFor({ state: 'hidden' });
      const input = page.getByLabel('Website address');
      const before = await page.evaluate(async () => ({
        intent: await chrome.storage.local.get('trackedSiteIntent'),
        permission: await chrome.permissions.contains({ origins: ['https://example.test/*'] }),
      }));
      assert.equal(before.permission, false);
      assert.match((await input.getAttribute('aria-describedby')) ?? '', /\bcustom-site-scope\b/);
      assert.match(await page.locator('#custom-site-scope').textContent(), /every page and port/);
      await input.fill('https://');
      await page.getByRole('button', { name: 'Add site', exact: true }).click();
      await page.getByRole('alert').filter({ hasText: 'Enter a valid host' }).waitFor();
      assert.equal(await input.getAttribute('aria-invalid'), 'true');
      assert.match((await input.getAttribute('aria-describedby')) ?? '', /\bcustom-site-error\b/);
      await input.fill('https://example.test:8443/private/page?private=typed');
      await page.locator('#custom-site-preview code').waitFor();
      assert.equal(
        await page.locator('#custom-site-preview code').textContent(),
        'https://example.test/*',
      );
      assert.equal(await input.getAttribute('aria-invalid'), null);
      assert.equal(await page.locator('#custom-site-error').count(), 0);
      assert.match((await input.getAttribute('aria-describedby')) ?? '', /\bcustom-site-preview\b/);
      assert.deepEqual(
        await page.evaluate(async () => ({
          intent: await chrome.storage.local.get('trackedSiteIntent'),
          permission: await chrome.permissions.contains({ origins: ['https://example.test/*'] }),
        })),
        before,
      );
      await page.getByLabel('Filter preloaded sites').fill('zzzz-no-fixture-match');
      await page.getByText('No preloaded sites match that filter.').waitFor();
      await screen('sites-invalid', true);
    });
    await check('invalid-rule-and-reload', async () => {
      await go(...tabs[7]);
      await page.getByText('Cleanup rules', { exact: true }).click();
      const rule = page.getByPlaceholder('My rule');
      await rule.fill('CI invalid rule');
      await page.getByLabel('Pattern (regular expression)').fill('[');
      await page.getByRole('button', { name: 'Save rule', exact: true }).click();
      const section = page.locator('details').filter({
        has: page.getByRole('heading', { name: 'Cleanup rules', exact: true }),
      });
      await section.getByRole('alert').waitFor();
      assert.equal(await page.getByRole('button', { name: 'Delete CI invalid rule' }).count(), 0);
      await screen('preferences-invalid-rule', true);
      await page.reload();
      await page.getByText('Cleanup rules', { exact: true }).click();
      assert.equal(await page.getByRole('button', { name: 'Delete CI invalid rule' }).count(), 0);
    });
    await check('cleanup-rule-lifecycle', async () => {
      await go(...tabs[7]);
      await page.reload();
      const panel = page.locator('details').filter({
        has: page.getByRole('heading', { name: 'Cleanup rules', exact: true }),
      });
      await panel.locator('summary').first().click();
      const name = panel.getByPlaceholder('My rule');
      const pattern = panel.getByLabel('Pattern (regular expression)');
      const replacement = panel.getByLabel('Replace with');
      const save = panel.getByRole('button', { name: 'Save rule', exact: true });
      const status = panel.getByRole('status');
      async function submit(label, source, value) {
        await name.fill(label);
        await pattern.fill(source);
        await replacement.fill(value);
        await save.click();
        await status.waitFor();
      }
      const stored = () =>
        page.evaluate(
          async () => (await chrome.storage.local.get('settings')).settings.cleanupRules,
        );
      await submit('CI first', 'alpha', 'beta');
      await submit('CI second', 'beta', 'gamma');
      assert(await panel.getByRole('button', { name: 'Move CI first up' }).isDisabled());
      assert(await panel.getByRole('button', { name: 'Move CI second down' }).isDisabled());
      await panel.getByRole('button', { name: 'Move CI second up' }).click();
      await status.filter({ hasText: 'order' }).waitFor();
      assert.deepEqual(
        (await stored()).map((rule) => rule.name),
        ['CI second', 'CI first'],
      );
      await submit('CI first', 'alpha', 'delta');
      await panel.getByRole('checkbox', { name: 'Enable CI first' }).click();
      await status.filter({ hasText: 'Updated cleanup rule.' }).waitFor();
      assert.equal(
        await panel.getByRole('checkbox', { name: 'Enable CI first' }).isChecked(),
        false,
      );
      assert.equal((await stored())[1].replacement, 'delta');
      assert.equal((await stored())[1].enabled, false);
      await page.reload();
      await panel.locator('summary').first().click();
      await panel.getByRole('button', { name: 'Delete CI first' }).waitFor();
      assert.equal(
        await panel.getByRole('checkbox', { name: 'Enable CI first' }).isChecked(),
        false,
      );
      await screen('cleanup-rules-populated', true);
      await panel.getByRole('button', { name: 'Delete CI second' }).click();
      await panel.getByRole('button', { name: 'Delete CI second' }).waitFor({ state: 'detached' });
      await panel.getByRole('button', { name: 'Delete CI first' }).click();
      await panel.getByText('No custom rules yet.', { exact: false }).waitFor();
      assert.deepEqual(await stored(), []);
    });
    await check('blocklist-save-failure-recovery', async () => {
      await go(...tabs[7]);
      const panel = page.locator('details').filter({
        has: page.getByRole('heading', { name: 'Blocked titles and sites', exact: true }),
      });
      await panel.locator('summary').click();
      const titles = panel.getByLabel('Titles (one per line)');
      const sites = panel.getByLabel('Sites (one per line)');
      const save = panel.getByRole('button', { name: 'Save blocklist' });
      await titles.fill('CI blocked title');
      await sites.fill('blocked.example');
      await save.click();
      await panel.getByRole('status').waitFor();
      const stored = await page.evaluate(
        async () => (await chrome.storage.local.get('settings')).settings,
      );
      assert.deepEqual(stored.blocklist, {
        titles: ['CI blocked title'],
        sites: ['blocked.example'],
      });
      await titles.fill('CI rejected title');
      // Inject a rejected lock acquisition in this disposable extension page only.
      await page.evaluate(() => {
        const locks = navigator.locks;
        const request = locks.request.bind(locks);
        if (Object.hasOwn(locks, 'request')) throw new Error('Unexpected own request method');
        Object.defineProperty(locks, 'request', {
          configurable: true,
          value: (name, ...args) =>
            name === 'omni:storage:settings'
              ? Promise.reject(new Error('CI simulated storage lock failure'))
              : request(name, ...args),
        });
      });
      try {
        await save.click();
        await panel.getByRole('alert').waitFor();
        assert.equal(await panel.getByRole('status').count(), 0);
        assert.equal(await titles.inputValue(), 'CI rejected title');
        assert.deepEqual(
          await page.evaluate(async () => (await chrome.storage.local.get('settings')).settings),
          stored,
        );
        await screen('blocklist-write-rejected', true);
      } finally {
        await page.evaluate(() => delete navigator.locks.request);
      }
      await save.click();
      await panel.getByRole('status').waitFor();
      assert.equal(await panel.getByRole('alert').count(), 0);
      await page.reload();
      await panel.locator('summary').click();
      await page.waitForFunction(() => {
        const input = Array.from(document.querySelectorAll('textarea')).find((element) =>
          element.labels?.[0]?.textContent.includes('Titles (one per line)'),
        );
        return input?.value === 'CI rejected title';
      });
      assert.equal(await sites.inputValue(), 'blocked.example');
      await screen('blocklist-recovered', true);
    });
    await check('thresholds-save-reject-recover', async () => {
      await go(...tabs[7]);
      const panel = page.locator('details').filter({
        has: page.getByRole('heading', { name: 'Scrobble thresholds', exact: true }),
      });
      await panel.locator('summary').click();
      const min = panel.getByLabel('Minimum video duration (seconds)');
      const video = panel.getByLabel('Video progress (%)');
      const save = panel.getByRole('button', { name: 'Save thresholds' });
      await video.fill('75');
      await min.fill('65');
      await save.click();
      await panel.getByRole('status').waitFor();
      const stored = await page.evaluate(
        async () => (await chrome.storage.local.get('settings')).settings,
      );
      assert.equal(stored.thresholds.videoThreshold, 0.75);
      assert.equal(stored.thresholds.minDurationSeconds, 65);
      await min.fill('0');
      await save.click();
      await panel.getByRole('alert').waitFor();
      assert.equal(await panel.getByRole('status').count(), 0);
      assert.deepEqual(
        await page.evaluate(async () => (await chrome.storage.local.get('settings')).settings),
        stored,
      );
      await screen('thresholds-invalid-after-save', true);
      await page.reload();
      await panel.locator('summary').click();
      await page.waitForFunction(() => {
        const input = Array.from(document.querySelectorAll('input')).find((element) =>
          element.labels?.[0]?.textContent.includes('Minimum video duration'),
        );
        return input?.value === '65';
      });
      assert.equal(await video.inputValue(), '75');
      await min.fill('60');
      await save.click();
      await panel.getByRole('status').waitFor();
      assert.equal(await panel.getByRole('alert').count(), 0);
      await screen('thresholds-recovered', true);
    });
    await check('ai-endpoint-key-isolation', async () => {
      await go(...tabs[7]);
      const panel = page.locator('details').filter({
        has: page.locator('summary').filter({ hasText: /^AI tie-breaker$/ }),
      });
      await panel.locator('summary').click();
      const endpoint = panel.getByLabel('Endpoint (OpenAI-compatible)', { exact: true });
      const key = panel.getByLabel('API key', { exact: false });
      const save = panel.getByRole('button', { name: 'Save', exact: true });
      await endpoint.fill('https://first.invalid/v1');
      await key.fill('synthetic-fixture-key');
      await endpoint.fill('https://second.invalid/v1');
      assert.equal(await key.inputValue(), '');
      await endpoint.fill('http://public.invalid/v1');
      await save.click();
      await panel.getByRole('alert').waitFor();
      assert.equal(await panel.getByRole('status').count(), 0);
      await endpoint.fill('https://second.invalid/v1');
      await save.click();
      await panel.getByRole('status').filter({ hasText: 'Saved. Off.' }).waitFor();
      await page.reload();
      await panel.locator('summary').click();
      await endpoint.waitFor();
      await page.waitForFunction(() =>
        Array.from(document.querySelectorAll('input[type=url]')).some(
          (input) => input.value === 'https://second.invalid/v1',
        ),
      );
      assert.equal(await key.inputValue(), '');
      await screen('ai-endpoint-recovered', true);
    });
    await check('saved-match-forget-cancel-and-reset', async () => {
      await go(...tabs[7]);
      const keys = ['not-media:ci-fixture-one', 'not-media:ci-fixture-two'];
      await page.evaluate(
        (keys) => chrome.storage.local.set(Object.fromEntries(keys.map((key) => [key, true]))),
        keys,
      );
      const section = page.locator('section').filter({
        has: page.getByRole('heading', { name: 'Saved matching decisions', exact: true }),
      });
      await section.getByRole('button', { name: 'Review saved matches' }).click();
      const filter = section.getByRole('searchbox');
      await filter.fill('ci-fixture-one');
      const row = section.locator('li').filter({ hasText: 'ci-fixture-one' });
      await row.getByRole('button', { name: 'Forget Not media' }).click();
      await row.getByRole('button', { name: 'Cancel', exact: true }).click();
      await row.getByRole('button', { name: 'Forget Not media' }).click();
      await section.getByRole('button', { name: 'Hide saved matches' }).click();
      await section.getByRole('button', { name: 'Review saved matches' }).click();
      await row.getByRole('button', { name: 'Forget Not media' }).click();
      await row.getByRole('button', { name: 'Forget decision' }).click();
      await section.getByText('Decision forgotten.', { exact: false }).waitFor();
      assert.deepEqual(await page.evaluate((keys) => chrome.storage.local.get(keys), keys), {
        [keys[1]]: true,
      });
      await filter.fill('');
      await section.getByRole('button', { name: 'Reset matching decisions…' }).click();
      await section.getByRole('button', { name: 'Cancel', exact: true }).click();
      assert.deepEqual(await page.evaluate((keys) => chrome.storage.local.get(keys), keys), {
        [keys[1]]: true,
      });
      await section.getByRole('button', { name: 'Reset matching decisions…' }).click();
      await section.getByRole('button', { name: 'Clear all matching decisions' }).click();
      await section.getByText('No saved matching decisions.').waitFor();
      assert.deepEqual(await page.evaluate((keys) => chrome.storage.local.get(keys), keys), {});
      await screen('saved-matches-cleared', true);
    });
    await check('episode-rule-conflict-reload-and-remove', async () => {
      await go(...tabs[7]);
      const section = page.locator('details').filter({
        has: page.getByText('Episode numbering rules', { exact: true }),
      });
      await section.locator('summary').click();
      await section.getByLabel('Source hostname').fill('example.com');
      await section.getByLabel('Exact raw title').fill('CI Episode Fixture');
      await section.getByLabel('First source episode').fill('1');
      await section.getByLabel('Last source episode').fill('12');
      await section.getByLabel('First destination episode').fill('13');
      const save = section.getByRole('button', { name: 'Save episode rule' });
      await save.click();
      await section.getByRole('status').waitFor();
      await section.getByLabel('First source episode').fill('2');
      await save.click();
      await section.getByRole('alert').filter({ hasText: 'Overlapping episode rules' }).waitFor();
      await page.reload();
      await section.locator('summary').click();
      const remove = section.getByRole('button', { name: 'Remove rule' });
      await remove.waitFor();
      assert.equal(await remove.count(), 1);
      await remove.click();
      await section.getByRole('status').filter({ hasText: 'Rule removed' }).waitFor();
      assert.equal(await remove.count(), 0);
      await screen('episode-rule-removed', true);
    });
    await check('native-import-invalid-and-valid-recovery', async () => {
      await go(...tabs[4]);
      const panel = page.locator('details').filter({
        hasText: 'Native media observations · platform pilot',
      });
      await panel.locator('summary').click();
      const input = panel.getByLabel('Native media JSONL file');
      const invalid = {
        name: 'invalid.jsonl',
        mimeType: 'application/x-ndjson',
        buffer: Buffer.from('{not valid json'),
      };
      const valid = {
        name: 'valid.jsonl',
        mimeType: 'application/x-ndjson',
        buffer: Buffer.from(
          JSON.stringify({
            version: 1,
            source: 'mpris',
            app: 'fixture-player',
            artist: 'CI artist',
            title: 'CI native recovery track',
            position: 10,
            duration: 100,
            playing: true,
            at: 1700000000000,
          }),
        ),
      };
      await input.setInputFiles(invalid);
      await panel.getByText('Invalid file, identity conflict or storage limit.').waitFor();
      assert.equal(
        await panel.getByRole('button', { name: 'Import native observations' }).count(),
        0,
      );
      await screen('native-invalid-import', true);
      await input.setInputFiles(valid);
      await panel.getByText('1 new of 1 observations', { exact: true }).waitFor();
      await input.setInputFiles(invalid);
      await panel.getByText('Invalid file, identity conflict or storage limit.').waitFor();
      assert.equal(
        await panel.getByRole('button', { name: 'Import native observations' }).count(),
        0,
      );
      await input.setInputFiles(valid);
      await panel.getByText('1 new of 1 observations', { exact: true }).waitFor();
      await panel.getByRole('button', { name: 'Import native observations' }).click();
      await panel.getByText('1 observations imported.', { exact: true }).waitFor();
      await input.setInputFiles(valid);
      await panel.getByText('0 new of 1 observations', { exact: true }).waitFor();
      assert(await panel.getByRole('button', { name: 'Import native observations' }).isDisabled());
      await page.reload();
      await panel.locator('summary').click();
      await panel.getByText('1 native observations', { exact: true }).waitFor();
      page.once('dialog', (dialog) => void dialog.dismiss());
      await panel.getByRole('button', { name: 'Clear native observations…' }).click();
      await panel.getByText('1 native observations', { exact: true }).waitFor();
      page.once('dialog', (dialog) => void dialog.accept());
      await panel.getByRole('button', { name: 'Clear native observations…' }).click();
      await panel.getByText('0 native observations', { exact: true }).waitFor();
    });
    async function disclosure(title) {
      const summary = page.locator('summary').filter({ hasText: title });
      await summary.waitFor();
      const panel = summary.locator('..');
      if (!(await panel.evaluate((element) => element.open))) await summary.click();
      return panel;
    }
    await check('site-policy-lifecycle', async () => {
      await go(...tabs[0]);
      const panel = await disclosure(/^Site-specific tracking and routing$/);
      await panel.getByLabel('Site URL', { exact: true }).fill('https://policy.invalid');
      await panel.getByLabel('Automatic destinations').selectOption('selected');
      await panel.getByRole('button', { name: 'Save site policy' }).click();
      await panel.getByRole('alert').waitFor();
      await panel.getByLabel('Automatic destinations').selectOption('local');
      await panel.getByRole('button', { name: 'Save site policy' }).click();
      await panel.getByRole('status').waitFor();
      await page.reload();
      const reopened = await disclosure(/^Site-specific tracking and routing$/);
      await reopened.getByText('https://policy.invalid · Local only', { exact: true }).waitFor();
      await reopened.getByRole('button', { name: 'Edit policy' }).click();
      assert.equal(await reopened.getByLabel('Automatic destinations').inputValue(), 'local');
      await reopened.getByRole('button', { name: 'Remove policy' }).click();
      await reopened.getByText('Site now inherits global settings.').waitFor();
      await screen('site-policy-removed', true);
    });
    await check('custom-wizard-preview-guard', async () => {
      await go(...tabs[0]);
      const panel = await disclosure(/^Custom video \/ reader connector wizard$/);
      await panel.getByLabel('Site origin').fill('https://ungranted.invalid');
      await panel.getByLabel('Media type').selectOption('manga');
      await panel.getByLabel('Chapter number CSS selector').waitFor();
      await panel.getByLabel('Title CSS selector').fill('h1');
      await panel.getByLabel('Video, audio or reading-content CSS selector').fill('article');
      await panel.getByRole('button', { name: 'Preview on open tab' }).click();
      await panel.getByRole('alert').waitFor();
      assert(await panel.getByRole('button', { name: 'Save custom connector' }).isDisabled());
      await panel.getByLabel('Media type').selectOption('pdf');
      await panel.getByText(/PDF.js-style/).waitFor();
      assert(await panel.getByRole('button', { name: 'Save custom connector' }).isDisabled());
      await screen('custom-wizard-ungranted', true);
    });
    await check('chapter-watch-lifecycle', async () => {
      await go(...tabs[2]);
      const panel = await disclosure(/^MangaDex chapter watches$/);
      await panel.getByLabel('MangaDex title URL').fill('https://example.invalid/title/fake');
      await panel.getByLabel('Local title label').fill('CI watch');
      await panel.getByRole('button', { name: 'Watch chapters' }).click();
      await panel.getByText('Use a MangaDex title URL, language code and local label.').waitFor();
      await panel
        .getByLabel('MangaDex title URL')
        .fill('https://mangadex.org/title/12345678-1234-1234-1234-123456789abc');
      await panel.getByRole('button', { name: 'Watch chapters' }).click();
      await panel.getByText('CI watch · en', { exact: true }).waitFor();
      await page.reload();
      const reopened = await disclosure(/^MangaDex chapter watches$/);
      await reopened.getByText('CI watch · en', { exact: true }).waitFor();
      await reopened.getByRole('button', { name: 'Stop watching' }).click();
      await reopened.getByText('CI watch · en', { exact: true }).waitFor({ state: 'detached' });
      await screen('chapter-watch-removed', true);
    });
    await check('digest-off-persistence', async () => {
      await go(...tabs[7]);
      const section = page.locator('section').filter({
        has: page.getByRole('heading', { name: 'Activity digest', exact: true }),
      });
      await section.getByLabel('Frequency').selectOption('off');
      await section.getByRole('button', { name: 'Save notification schedule' }).click();
      await section.getByText('Digest preference saved.').waitFor();
      await page.reload();
      assert.equal(await section.getByLabel('Frequency').inputValue(), 'off');
      await screen('digest-off', true);
    });
    await check('pdf-bookmark-lifecycle', async () => {
      await go(...tabs[4]);
      const panel = await disclosure(/^PDF page bookmarks · manual$/);
      await panel.getByLabel('PDF title').fill('CI PDF bookmark');
      await panel.getByLabel('Current page').fill('9');
      await panel.getByLabel('Total pages').fill('8');
      await panel.getByRole('button', { name: 'Save page bookmark' }).click();
      await panel.getByText('Unable to save bookmark. Check the title and page range.').waitFor();
      await panel.getByLabel('Total pages').fill('12');
      await panel.getByRole('button', { name: 'Save page bookmark' }).click();
      await panel.getByText('Manual page bookmark saved.').waitFor();
      await page.reload();
      const reopened = await disclosure(/^PDF page bookmarks · manual$/);
      await reopened.getByText('Edition unspecified · Page 9 / 12').waitFor();
      await reopened.getByRole('button', { name: 'Edit page' }).click();
      await reopened.getByLabel('Current page').fill('10');
      await reopened.getByRole('button', { name: 'Save page bookmark' }).click();
      await reopened.getByText('Edition unspecified · Page 10 / 12').waitFor();
      page.once('dialog', (dialog) => void dialog.dismiss());
      await reopened.getByRole('button', { name: 'Remove bookmark' }).click();
      await reopened.getByText('CI PDF bookmark', { exact: true }).waitFor();
      page.once('dialog', (dialog) => void dialog.accept());
      await reopened.getByRole('button', { name: 'Remove bookmark' }).click();
      await reopened.getByText('Bookmark removed.').waitFor();
      await screen('pdf-bookmark-removed', true);
    });
    await check('playnite-replace-and-clear', async () => {
      await go(...tabs[4]);
      const section = page.locator('section').filter({
        has: page.getByRole('heading', { name: 'Playnite library snapshot', exact: true }),
      });
      const input = section.getByLabel('Playnite snapshot JSON');
      const file = (seconds) => ({
        name: 'games.json',
        mimeType: 'application/json',
        buffer: Buffer.from(
          JSON.stringify({
            version: 1,
            source: 'playnite',
            games: [
              {
                id: '12345678-1234-1234-1234-123456789abc',
                title: 'CI game',
                seconds,
              },
            ],
          }),
        ),
      });
      const replace = section.getByRole('button', { name: 'Replace game snapshot' });
      const saved = section.getByText('Game snapshot replaced.', { exact: true });
      const key = 'imports:playnite:v1';
      const stored = () =>
        page.evaluate(async (key) => (await chrome.storage.local.get(key))[key], key);
      async function persisted(seconds) {
        await saved.waitFor();
        await replace.waitFor({ state: 'detached' });
        assert.deepEqual(await stored(), [
          {
            id: '12345678-1234-1234-1234-123456789abc',
            title: 'CI game',
            seconds,
          },
        ]);
        await page.reload();
        await section
          .getByText('CI game · ' + Math.floor(seconds / 60) + ' min total', { exact: true })
          .waitFor();
      }
      await input.setInputFiles(file(120));
      page.once('dialog', (dialog) => void dialog.accept());
      await replace.click();
      await persisted(120);

      // Cancel a lower counter and verify that the preview is not persisted.
      await input.setInputFiles(file(60));
      await section.getByText(/1 lower counters/).waitFor();
      page.once('dialog', (dialog) => void dialog.dismiss());
      await replace.click();
      assert.equal((await stored())[0].seconds, 120);

      // A rejected storage lock must retain the preview and existing snapshot.
      await page.evaluate(() => {
        const locks = navigator.locks;
        const request = locks.request.bind(locks);
        if (Object.hasOwn(locks, 'request')) throw new Error('Unexpected own request method');
        Object.defineProperty(locks, 'request', {
          configurable: true,
          value: (name, ...args) =>
            name === 'omni:storage:imports:playnite:v1'
              ? Promise.reject(new Error('CI simulated snapshot write failure'))
              : request(name, ...args),
        });
      });
      try {
        page.once('dialog', (dialog) => void dialog.accept());
        await replace.click();
        await section.getByText('Unable to replace game snapshot.').waitFor();
        assert.equal((await stored())[0].seconds, 120);
        assert(await replace.isVisible());
      } finally {
        await page.evaluate(() => delete navigator.locks.request);
      }
      page.once('dialog', (dialog) => void dialog.accept());
      await replace.click();
      await persisted(60);

      // Repeat actual replacement and reload, not a retry of a failing assertion.
      for (const seconds of [120, 60, 180, 0, 240, 60, 120, 120, 0, 60]) {
        await input.setInputFiles(file(seconds));
        page.once('dialog', (dialog) => void dialog.accept());
        await replace.click();
        await persisted(seconds);
      }
      page.once('dialog', (dialog) => void dialog.accept());
      await section.getByRole('button', { name: 'Clear imported games…' }).click();
      await section.getByText('Game snapshot cleared.').waitFor();
      assert.equal(await stored(), undefined);
      await page.reload();
      await input.waitFor();
      assert.equal(await section.getByText('1 imported games', { exact: true }).count(), 0);
      await screen('playnite-cleared', true);
    });
    await check('music-import-dedup-clear', async () => {
      await go(...tabs[4]);
      const section = page.locator('section').filter({
        has: page.getByRole('heading', { name: 'Imported music history', exact: true }),
      });
      const file = {
        name: 'music.jsonl',
        mimeType: 'application/x-ndjson',
        buffer: Buffer.from(
          JSON.stringify({
            listened_at: 1700000000,
            track_metadata: { artist_name: 'CI Artist', track_name: 'CI Music' },
          }),
        ),
      };
      const input = section.getByLabel('ListenBrainz monthly JSONL');
      await input.setInputFiles(file);
      await section.getByRole('button', { name: 'Import listens locally' }).click();
      await section.getByText('1 imported listens', { exact: true }).waitFor();
      await page.reload();
      await section.getByText('1 imported listens', { exact: true }).waitFor();
      await input.setInputFiles(file);
      await section.getByText('1 valid unique · 0 new · 1 repeated · 0 skipped').waitFor();
      assert(await section.getByRole('button', { name: 'Import listens locally' }).isDisabled());
      page.once('dialog', (dialog) => void dialog.accept());
      await section.getByRole('button', { name: 'Clear imported music…' }).click();
      await section.getByText('1 imported listens', { exact: true }).waitFor({ state: 'detached' });
      await screen('music-import-cleared', true);
    });
    await check('retention-empty-preview', async () => {
      await go(...tabs[7]);
      const panel = await disclosure(/^Imported history storage and retention$/);
      await panel.getByLabel('Imported activity source').selectOption('imports:youtube');
      await panel.getByLabel('Delete rows before this UTC date').fill('1970-01-01');
      await panel.getByRole('button', { name: 'Preview deletion' }).click();
      await panel.getByText(/0 rows eligible for deletion/).waitFor();
      assert(await panel.getByRole('button', { name: 'Delete previewed rows' }).isDisabled());
      await panel.getByLabel('Delete rows before this UTC date').fill('1970-01-02');
      assert.equal(await panel.getByRole('button', { name: 'Delete previewed rows' }).count(), 0);
      await screen('retention-empty', true);
    });
    await check('account-form-cancel', async () => {
      await go(...tabs[6]);
      const row = page.locator('li').filter({
        has: page.getByText('Webhook', { exact: true }),
      });
      await row.getByRole('button', { name: 'Connect', exact: true }).click();
      await row.getByLabel('Webhook URL').fill('https://fixture.invalid/hook');
      await row.getByLabel('Optional headers (JSON)').fill('{invalid');
      await row.getByRole('button', { name: 'Save Webhook' }).click();
      await row.getByText('Invalid JSON in headers.').waitFor();
      assert.deepEqual(await page.evaluate(() => chrome.storage.local.get('backends:webhook')), {});
      await row.getByRole('button', { name: 'Cancel', exact: true }).click();
      await row.getByRole('button', { name: 'Connect', exact: true }).waitFor();
      await screen('webhook-form-cancelled', true);
    });
    await check('provider-forms-local-validation', async () => {
      await go(...tabs[6]);
      for (const [label, message] of [
        ['Kitsu', 'Kitsu sign-in is disabled'],
        ['NeoDB', 'New NeoDB sign-in is disabled'],
      ]) {
        const row = page.locator('li').filter({ has: page.getByText(label, { exact: true }) });
        await row.getByRole('button', { name: 'Connect', exact: true }).click();
        await row.getByText(message, { exact: false }).waitFor();
        assert.equal(await row.locator('input[type="password"]').count(), 0);
        await row.getByRole('button', { name: 'Cancel', exact: true }).click();
      }
      const hardcover = page.locator('li').filter({
        has: page.getByText('Hardcover', { exact: true }),
      });
      await hardcover.getByRole('button', { name: 'Connect', exact: true }).click();
      await hardcover.getByRole('button', { name: 'Save Token', exact: true }).click();
      await hardcover.getByText('Please enter your Hardcover API token.').waitFor();
      await hardcover.locator('input[type="password"]').fill('fixture-only');
      await hardcover.getByRole('button', { name: 'Cancel', exact: true }).click();
      await hardcover.getByRole('button', { name: 'Connect', exact: true }).click();
      assert.equal(await hardcover.locator('input[type="password"]').inputValue(), '');
      await hardcover.getByRole('button', { name: 'Cancel', exact: true }).click();
      const kosync = page.locator('li').filter({
        has: page.getByText('KOSync', { exact: true }),
      });
      await kosync.getByRole('button', { name: 'Connect', exact: true }).click();
      await kosync.getByRole('button', { name: 'Save Credentials', exact: true }).click();
      await kosync.getByText('Please enter Server URL, Username, and Userkey.').waitFor();
      await kosync.getByRole('button', { name: 'Cancel', exact: true }).click();
      const ryot = page.locator('li').filter({ has: page.getByText('Ryot', { exact: true }) });
      await ryot.getByRole('button', { name: 'Connect', exact: true }).click();
      const token = ryot.getByLabel('User authentication token');
      assert.equal(await token.evaluate((element) => element.validity.valueMissing), true);
      await token.fill('fixture-only');
      await ryot.getByRole('button', { name: 'Cancel', exact: true }).click();
      await ryot.getByRole('button', { name: 'Connect', exact: true }).click();
      assert.equal(await token.inputValue(), '');
      await ryot.getByRole('button', { name: 'Cancel', exact: true }).click();
      await screen('provider-forms-local-validation', true);
    });
    await check('airing-watch-remove-reload', async () => {
      await go(...tabs[2]);
      await page.evaluate(() =>
        chrome.storage.local.set({
          'airing-watches:v1': {
            version: 1,
            nextRequest: Date.now() + 86400000,
            watches: [
              {
                id: 987654,
                title: 'CI airing fixture',
                token: 'fixture',
                nextCheck: Date.now() + 86400000,
              },
            ],
          },
        }),
      );
      await page.getByText('CI airing fixture', { exact: true }).waitFor();
      await page.getByRole('button', { name: 'Stop watching', exact: true }).click();
      await page.getByText('Watch removed.', { exact: true }).waitFor();
      await page.reload();
      await page.getByText('No automatic watches enabled.', { exact: true }).waitFor();
      assert.equal(
        await page.getByRole('button', { name: 'Stop watching', exact: true }).count(),
        0,
      );
      await screen('airing-watch-remove-reload', true);
    });
    await check('observation-empty-keyboard', async () => {
      await go(...tabs[4]);
      for (const [title, message, withFeedControls] of [
        [longformDisclosure, '0 observed items', true],
        [/^Observed web PDF pages/, 'No local page observations.', false],
      ]) {
        const panel = await disclosure(title);
        await panel.getByText(message, { exact: true }).waitFor();
        const summary = panel.locator('summary');
        await summary.focus();
        await page.keyboard.press('Enter');
        assert.equal(await panel.evaluate((element) => element.open), false);
        await page.keyboard.press('Space');
        assert.equal(await panel.evaluate((element) => element.open), true);
        if (withFeedControls) {
          await panel.getByRole('button', { name: 'Add podcast feed', exact: true }).waitFor();
          assert.equal(
            await panel.getByRole('button', { name: 'Remove observation', exact: true }).count(),
            0,
          );
        } else {
          assert.equal(await panel.getByRole('button').count(), 0);
        }
      }
      await page.getByRole('button', { name: 'Enable music capture', exact: true }).waitFor();
      assert.equal(
        await page.getByRole('button', { name: 'Clear observed music…', exact: true }).count(),
        0,
      );
      await screen('observation-empty-keyboard', true);
    });
    await check('maloja-review-without-permission', async () => {
      await go(...tabs[4]);
      const packet = await page.evaluate(async () => {
        const key = 'music-capture:v1';
        const before = await chrome.storage.local.get([key, 'music-receipts:maloja:v1']);
        if (await chrome.permissions.contains({ origins: ['https://no-consent.invalid/*'] }))
          throw new Error('Unapproved fixture unexpectedly has host access');
        const listen = {
          id: 'ci-maloja',
          videoId: 'abcdefghijk',
          title: 'Fixture Music',
          artist: 'Fixture Artist',
          listenedAt: 1704067200000,
          duration: 100,
          observedSeconds: 60,
        };
        await chrome.storage.local.set({ [key]: { version: 1, sessions: {}, listens: [listen] } });
        return before;
      });
      const sent = [];
      const record = (request) => {
        if (new URL(request.url()).hostname === 'no-consent.invalid') sent.push(request.method());
      };
      page.on('request', record);
      try {
        const panel = await disclosure(/^Maloja · one-listen delivery$/);
        await panel.getByLabel('Maloja server origin').fill('https://no-consent.invalid');
        await panel.getByLabel('Locally observed music listen').selectOption('ci-maloja');
        await panel.getByRole('button', { name: 'Review this listen', exact: true }).press('Enter');
        await panel.getByText(/Destination: https:\/\/no-consent\.invalid\./).waitFor();
        const token = panel.getByLabel('Maloja API key');
        await token.fill('mock-key-only');
        await panel
          .getByRole('button', { name: 'Send this listen once', exact: true })
          .press('Enter');
        await panel
          .getByRole('status')
          .filter({ hasText: /Grant browser server access/ })
          .waitFor();
        assert.equal(await token.inputValue(), '');
        assert.deepEqual(sent, []);
        assert.deepEqual(
          await page.evaluate(() => chrome.storage.local.get('music-receipts:maloja:v1')),
          Object.fromEntries(
            Object.entries(packet).filter(([key]) => key === 'music-receipts:maloja:v1'),
          ),
        );
        await panel.getByRole('button', { name: 'Discard review', exact: true }).press('Enter');
        assert.equal(await token.count(), 0);
      } finally {
        page.removeListener('request', record);
        await page.evaluate(async (before) => {
          if (Object.hasOwn(before, 'music-capture:v1'))
            await chrome.storage.local.set({ 'music-capture:v1': before['music-capture:v1'] });
          else await chrome.storage.local.remove('music-capture:v1');
        }, packet);
      }
    });
    await check('triage-empty-refresh', async () => {
      await go(...tabs[6]);
      const panel = page.getByRole('region', { name: 'Uncertain delivery triage' });
      await panel.getByRole('button', { name: 'Refresh receipts' }).click();
      await panel.getByText('No uncertain receipts to review.', { exact: true }).waitFor();
      await panel.getByText('No reconciliation conflicts to review.', { exact: true }).waitFor();
      assert.equal(await panel.getByRole('button', { name: 'Retry Once' }).count(), 0);
      await screen('triage-empty-refresh', true);
    });
    await check('encrypted-credential-boundary', async () => {
      await go(...tabs[7]);
      const panel = await disclosure(/^Encrypted history sync$/);
      const endpoint = panel.getByLabel('HTTPS object URL');
      await endpoint.fill('https://first.invalid/object');
      const auth = panel.getByLabel('Authorization (Bearer required for Gist)');
      await auth.fill('Bearer fixture');
      await endpoint.fill('https://second.invalid/object');
      assert.equal(await auth.inputValue(), '');
      await panel.getByRole('combobox').selectOption('s3');
      await panel.getByLabel('Access key ID').fill('fixture-access');
      await panel.getByLabel('Secret access key').fill('fixture-secret');
      await panel.getByRole('combobox').selectOption('webdav');
      await panel.getByRole('combobox').selectOption('s3');
      assert.equal(await panel.getByLabel('Access key ID').inputValue(), '');
      assert.equal(await panel.getByLabel('Secret access key').inputValue(), '');
      assert(
        await panel.getByRole('button', { name: 'Synchronize encrypted history' }).isDisabled(),
      );
      await panel.getByRole('combobox').selectOption('gist');
      await panel.getByText('Existing private Gist (read-only)', { exact: true }).waitFor({
        state: 'attached',
      });
      await panel.getByText('Gist supports encrypted recovery only.', { exact: false }).waitFor();
      assert(await panel.getByRole('button', { name: 'Import encrypted history' }).isDisabled());
      assert.equal(
        await panel.getByRole('button', { name: 'Synchronize encrypted history' }).count(),
        0,
      );
      await panel.getByRole('combobox').selectOption('webdav');
      assert(
        await panel.getByRole('button', { name: 'Synchronize encrypted history' }).isDisabled(),
      );
      await screen('encrypted-credential-boundary', true);
    });
    await check('music-unauthorized-actions', async () => {
      await go(...tabs[4]);
      const listenbrainz = await disclosure(/^ListenBrainz delivery$/);
      await listenbrainz
        .getByText(
          'ListenBrainz delivery requires Firefox. Local audio capture and imports still work here.',
          { exact: true },
        )
        .waitFor();
      assert.equal(await listenbrainz.locator('button, input, textarea, select').count(), 0);
      const lastfm = await disclosure(/^Last.fm delivery$/);
      for (const name of [
        'Submit selected listen to Last.fm',
        'Start automatic delivery',
        'Authorize background delivery',
      ]) {
        assert(await lastfm.getByRole('button', { name, exact: true }).isDisabled());
      }
      await screen('music-unauthorized-actions', true);
    });
    await check('playlist-clear-secret', async () => {
      await go(...tabs[3]);
      const panel = await disclosure(/^Live YouTube playlist discovery$/);
      await panel
        .getByLabel('Public playlist URL')
        .fill('https://www.youtube.com/playlist?list=fixture');
      const key = panel.getByLabel('YouTube API key');
      await key.fill('synthetic-key');
      await panel.getByRole('button', { name: 'Clear preview' }).click();
      assert.equal(await key.inputValue(), '');
      assert(await panel.getByRole('button', { name: 'Discover playlist' }).isDisabled());
      await panel.getByRole('button', { name: 'Delete saved discovery' }).click();
      await panel.getByText('Saved discovery deleted.').waitFor();
      await screen('playlist-cleared', true);
    });
    await check('journal-and-game-invalid-imports', async () => {
      await go(...tabs[4]);
      const journal = await disclosure(/^Import or restore journal data$/);
      await journal.getByLabel('Journal JSON file').setInputFiles({
        name: 'invalid.json',
        mimeType: 'application/json',
        buffer: Buffer.from('{invalid'),
      });
      await journal.getByRole('status').waitFor();
      assert.equal(
        await journal.getByRole('button', { name: 'Restore previewed journal' }).count(),
        0,
      );
      const game = await disclosure(/^Native Playnite session import · Windows pilot$/);
      await game.getByLabel('Playnite session JSONL').setInputFiles({
        name: 'invalid.jsonl',
        mimeType: 'application/x-ndjson',
        buffer: Buffer.from('{invalid'),
      });
      await game.getByText('Invalid file, conflicting identity or local limit reached.').waitFor();
      assert.equal(await game.getByRole('button', { name: 'Import game sessions' }).count(), 0);
      await screen('journal-game-invalid', true);
    });
    await check('viewing-import-lifecycle', async () => {
      await go(...tabs[1]);
      const netflix = await disclosure(/^Import Netflix viewing activity$/);
      await netflix.getByLabel('Netflix CSV').setInputFiles({
        name: 'activity.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from('Title,Date\nCI Netflix fixture,12/03/2026\n'),
      });
      await netflix.getByText('1 valid rows · 1 new · 0 invalid (skipped)').waitFor();
      await netflix.getByRole('button', { name: 'Import locally' }).click();
      await netflix.getByText('1 imported activity rows', { exact: true }).waitFor();
      await netflix.getByRole('button', { name: 'Clear imported activity…' }).click();
      await netflix.getByRole('button', { name: 'Cancel', exact: true }).click();
      await netflix.getByText('1 imported activity rows', { exact: true }).waitFor();
      await netflix.getByRole('button', { name: 'Clear imported activity…' }).click();
      await netflix.getByRole('button', { name: 'Clear imported activity', exact: true }).click();
      await netflix.getByText('Imported viewing activity cleared.').waitFor();
      const youtube = await disclosure(/^Import YouTube viewing activity$/);
      await youtube.getByLabel('YouTube watch-history JSON').setInputFiles({
        name: 'invalid.json',
        mimeType: 'application/json',
        buffer: Buffer.from('{invalid'),
      });
      await youtube.getByRole('alert').waitFor();
      assert.equal(await youtube.getByRole('button', { name: 'Import locally' }).count(), 0);
      const prime = await disclosure(/^Import Prime Video$/);
      const primeHeader =
        '"Date Watched","Type","Title","Episode Title","Global Title Identifier","Episode Global Title Identifier","Path","Episode Path","Image URL"';
      const primeLine = (cells) =>
        cells.map((cell) => '"' + cell.replaceAll('"', '""') + '"').join(',');
      const primeCsv = (rows) => [primeHeader, ...rows.map(primeLine)].join('\n');
      const primeRows = [
        [
          '2026-12-03 10:00:00.000',
          'Series',
          'CI Prime Series',
          'Episode 1: "Start"',
          'gti-series',
          'gti-episode-one',
          '/region/na/detail/series',
          '/region/na/detail/episode',
          'https://images.invalid/one.jpg',
        ],
        [
          '2026-12-03 11:00:00.000',
          'Series',
          'CI Prime Series',
          'Episode 1: "Start"',
          'gti-series',
          'gti-episode-one',
          '/region/na/detail/series',
          '/region/na/detail/episode',
          'https://images.invalid/one.jpg',
        ],
      ];
      const primeInput = prime.getByLabel('Prime Video watch-history CSV');
      await primeInput.setInputFiles({
        name: 'watch-history.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(primeCsv(primeRows)),
      });
      await prime.getByText('2 valid rows · 2 new · 0 invalid (skipped)').waitFor();
      await prime.getByRole('button', { name: 'Import locally' }).click();
      await prime.getByText('2 imported Prime Video activity rows', { exact: true }).waitFor();
      await primeInput.setInputFiles({
        name: 'watch-history-again.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(primeCsv(primeRows)),
      });
      await prime.getByText('2 valid rows · 0 new · 0 invalid (skipped)').waitFor();
      assert(await prime.getByRole('button', { name: 'Import locally' }).isDisabled());
      await primeInput.setInputFiles({
        name: 'watch-history-malformed.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(
          primeCsv([['2026-02-30 10:00:00.000', 'Movie', 'Bad Date', '', '', '', '', '', '']]),
        ),
      });
      await prime.getByText('0 valid rows · 0 new · 1 invalid (skipped)').waitFor();
      assert(await prime.getByRole('button', { name: 'Import locally' }).isDisabled());
      await primeInput.setInputFiles({
        name: 'watch-history-columns.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(
          [
            primeHeader + ',"Profile"',
            primeLine([
              '2026-12-03 10:00:00.000',
              'Movie',
              'Unknown column',
              '',
              'gti',
              '',
              '',
              '',
              '',
              'Profile',
            ]),
          ].join('\n'),
        ),
      });
      await prime.getByRole('alert').waitFor();
      assert.equal(await prime.getByRole('button', { name: 'Import locally' }).count(), 0);
      await prime.getByText('2 imported Prime Video activity rows', { exact: true }).waitFor();
      await prime.getByRole('button', { name: 'Clear imported Prime Video activity…' }).click();
      await prime.getByRole('button', { name: 'Cancel', exact: true }).click();
      await prime.getByText('2 imported Prime Video activity rows', { exact: true }).waitFor();
      await prime.getByRole('button', { name: 'Clear imported Prime Video activity…' }).click();
      await prime
        .getByRole('button', { name: 'Clear imported Prime Video activity', exact: true })
        .click();
      await prime.getByText('Imported Prime Video activity cleared.').waitFor();
      await screen('viewing-import-cleared', true);
    });
    await check('corrupt-backup-preserves-history', async () => {
      await go(...tabs[7]);
      const backup = page.locator('section').filter({
        has: page.getByRole('heading', { name: 'Backup', exact: true }),
      });
      await backup.getByLabel('Import a backup file').setInputFiles({
        name: 'broken.json',
        mimeType: 'application/json',
        buffer: Buffer.from('{broken'),
      });
      await backup.getByRole('alert').waitFor();
      await screen('backup-corrupt', true);
      await go(...tabs[1]);
      await page.getByText('CI fractional chapter', { exact: true }).first().waitFor();
    });
    await check('single-file-backup-review', async () => {
      await go(...tabs[7]);
      const backup = page.locator('section').filter({
        has: page.getByRole('heading', { name: 'Backup', exact: true }),
      });
      const title = 'CI single-file backup occurrence';
      const file = {
        name: 'single-review-backup.json',
        mimeType: 'application/json',
        buffer: Buffer.from(
          JSON.stringify({
            version: 2,
            store: {
              history: [
                {
                  id: 'ci-single-file-backup',
                  createdAt: 1735689600000,
                  status: 'pending',
                  delivered: {},
                  attempts: 0,
                  state: {
                    connectorId: 'fixture',
                    kind: 'movie',
                    rawTitle: title,
                    url: 'https://example.test/watch',
                    progress: 1,
                    paused: false,
                    capturedAt: 1735689600000,
                  },
                },
              ],
            },
          }),
        ),
      };
      const input = backup.getByLabel('Import a backup file');
      await input.setInputFiles(file);
      await backup
        .getByRole('status')
        .filter({ hasText: /1 new; 0 already present/ })
        .waitFor();
      await backup.getByRole('button', { name: 'Discard file preview', exact: true }).click();
      await go(...tabs[1]);
      const titleFilter = page.getByRole('searchbox', { name: 'Filter history by title' });
      await titleFilter.fill(title);
      await page.getByText('Nothing matches that filter.', { exact: true }).waitFor();
      await go(...tabs[7]);
      await input.setInputFiles(file);
      await backup
        .getByRole('button', { name: 'Restore reviewed file', exact: true })
        .press('Enter');
      await backup.getByRole('status').filter({ hasText: 'Restored 1 entry locally.' }).waitFor();
      await go(...tabs[1]);
      // Restored occurrences keep their original timestamps. The test backup is older than
      // the already seeded pages; look it up through the actual title filter.
      await titleFilter.fill(title);
      await page.getByText(title, { exact: true }).first().waitFor();
      await titleFilter.fill('');
      await page.getByText('CI fractional chapter', { exact: true }).first().waitFor();
      await go(...tabs[7]);
      await input.setInputFiles(file);
      await backup
        .getByRole('status')
        .filter({ hasText: /0 new; 1 already present/ })
        .waitFor();
      assert.equal(await backup.getByRole('button', { name: 'Restore reviewed file' }).count(), 0);
    });
    await check('letterboxd-local-film-download', async () => {
      await go(...tabs[7]);
      await disclosure(/^Portable media exports$/);
      const panel = await disclosure(/^Letterboxd film export$/);
      await panel
        .getByRole('button', { name: 'Prepare Letterboxd CSV files', exact: true })
        .press('Enter');
      await panel
        .getByRole('status')
        .filter({ hasText: /Nothing uploaded\./ })
        .waitFor();
      const downloadEvent = page.waitForEvent('download');
      await panel
        .getByRole('button', { name: 'Download letterboxd-001.csv', exact: true })
        .press('Enter');
      const download = await downloadEvent;
      assert.equal(download.suggestedFilename(), 'letterboxd-001.csv');
      const file = await fs.readFile(await download.path());
      const text = file.toString('utf8');
      assert(file.length < 1_000_000);
      assert(text.startsWith('Title,Year,WatchedDate,Rating10,Rewatch,Tags,Review\r\n'));
      assert(text.includes('CI single-file backup occurrence'));
      assert(!text.includes('CI fractional chapter') && !text.includes('https://example.test/'));
    });
    await check('portable-books-local-download', async () => {
      await go(...tabs[7]);
      const before = await page.evaluate(async () => {
        const key = 'journal:v1';
        const stored = await chrome.storage.local.get(key);
        await chrome.storage.local.set({
          [key]: {
            version: 1,
            edges: [],
            occurrences: [],
            works: [
              {
                id: 'ci-book',
                category: 'book',
                title: 'CI book edition',
                creator: 'Fixture author',
                edition: 'private edition text',
                note: 'private Journal note',
                status: 'finished',
              },
            ],
            editions: [
              {
                id: 'ci-edition',
                workId: 'ci-book',
                label: 'Print',
                format: 'print',
                isbn: '9780306406157',
              },
            ],
          },
        });
        return stored;
      });
      try {
        await disclosure(/^Portable media exports$/);
        const panel = await disclosure(/^MyAnimeList and Goodreads local export previews$/);
        await panel.getByRole('button', { name: 'Prepare book CSV', exact: true }).press('Enter');
        await panel
          .getByRole('status')
          .filter({ hasText: /1 rows ready/ })
          .waitFor();
        const event = page.waitForEvent('download');
        await panel
          .getByRole('button', { name: 'Download goodreads-journal-books.csv', exact: true })
          .press('Enter');
        const download = await event;
        assert.equal(download.suggestedFilename(), 'goodreads-journal-books.csv');
        const content = await fs.readFile(await download.path(), 'utf8');
        assert.equal(
          content,
          'Title,Author,ISBN13,Exclusive Shelf,Date Read\r\nCI book edition,Fixture author,9780306406157,read,\r\n',
        );
      } finally {
        await page.evaluate(async (stored) => {
          const key = 'journal:v1';
          if (Object.hasOwn(stored, key)) await chrome.storage.local.set(stored);
          else await chrome.storage.local.remove(key);
        }, before);
      }
    });
    await check('portable-vault-local-review', async () => {
      await go(...tabs[7]);
      await disclosure(/^Portable media exports$/);
      const panel = await disclosure(/^Encrypted history vault · local file$/);
      const pass = 'synthetic-strong-vault-passphrase';
      const field = panel.getByLabel('Vault passphrase');
      await field.fill(pass);
      const result = page.waitForEvent('download');
      await panel
        .getByRole('button', { name: 'Download encrypted history vault', exact: true })
        .press('Enter');
      const download = await result;
      assert.equal(download.suggestedFilename(), 'omniscrobbler-history-vault.json');
      const content = await fs.readFile(await download.path());
      assert(!content.includes(pass) && !content.includes('CI single-file backup occurrence'));
      const doc = JSON.parse(content.toString('utf8'));
      assert.equal(doc.version, 1);
      assert.equal(doc.envelope.iterations, 600000);
      assert.equal(await field.inputValue(), '');
      await panel.getByLabel('Pick a local history vault').setInputFiles({
        name: 'fixture-local-vault.json',
        mimeType: 'application/json',
        buffer: content,
      });
      await field.fill('deliberately wrong fixture vault key');
      await panel
        .getByRole('button', { name: 'Unlock vault and preview', exact: true })
        .press('Enter');
      await panel.getByRole('alert').filter({ hasText: 'Could not open the vault.' }).waitFor();
      assert.equal(
        await panel.getByRole('button', { name: 'Restore reviewed vault entries' }).count(),
        0,
      );
      await field.fill(pass);
      await panel
        .getByRole('button', { name: 'Unlock vault and preview', exact: true })
        .press('Enter');
      await panel
        .getByRole('status')
        .filter({ hasText: /^0 new; [1-9]/ })
        .waitFor();
      assert(
        await panel.getByRole('button', { name: 'Restore reviewed vault entries' }).isDisabled(),
      );
      await panel.getByRole('button', { name: 'Discard vault preview' }).press('Enter');
      await panel.getByRole('status').filter({ hasText: 'Vault preview discarded.' }).waitFor();
    });
    await check('history-clear-confirmation', async () => {
      await go(...tabs[1]);
      await page.getByRole('button', { name: 'Delete all…', exact: true }).click();
      await screen('history-clear-confirmation', true);
      await page.getByRole('button', { name: 'Cancel', exact: true }).click();
      await page.getByText('CI fractional chapter', { exact: true }).first().waitFor();
      await page.getByRole('button', { name: 'Delete all…', exact: true }).click();
      await page.getByRole('button', { name: 'Yes, delete all', exact: true }).click();
      await page.getByText('No scrobbles yet.').waitFor();
      await page.reload();
      await page.getByText('No scrobbles yet.').waitFor();
    });
    await check('popup-manga-release-review', async () => {
      const reviewPage = await app.ctx.newPage();
      try {
        await require('./manga-release-review.cjs').reviewMangaReleases(reviewPage, app.url);
      } finally {
        await reviewPage.close();
      }
    });
    await check('popup-episode-conflict-review', async () => {
      const reviewPage = await app.ctx.newPage();
      try {
        await require('./manga-release-review.cjs').reviewEpisodeConflict(reviewPage, app.url);
      } finally {
        await reviewPage.close();
      }
    });
    await check('popup-active-tab-handoff', async () => {
      const fixture = await fixtureServer();
      const tab = await app.ctx.newPage();
      let popup;
      try {
        await tab.goto(opts + '#history');
        await tab.getByText('No scrobbles yet.').waitFor();
        const id = await tab.evaluate(async () => (await chrome.tabs.getCurrent())?.id);
        assert(Number.isSafeInteger(id));
        await tab.goto(fixture.url);
        popup = await openPopup({ id, url: fixture.url }, app);
        await popup.getByRole('heading', { name: 'Start tracking', exact: true }).waitFor();
        const track = popup.getByRole('button', { name: 'Track site', exact: true });
        await track.waitFor();
        await popup.screenshot({
          path: path.join(evidence, 'popup-active-tab.png'),
          fullPage: true,
        });
        const opened = app.ctx.waitForEvent('page', { timeout: 15000 });
        await track.click();
        const grant = await opened;
        await grant.waitForLoadState('domcontentloaded');
        const address = new URL(grant.url());
        assert.equal(address.pathname, '/options.html');
        assert.equal(address.hash, '#sites');
        assert.equal(address.searchParams.get('grant'), 'http://127.0.0.1/*');
        await grant.getByRole('heading', { name: 'Tracked sites', exact: true }).waitFor();
        const banner = grant.getByRole('region', { name: 'Grant site permission' });
        await banner.getByText('http://127.0.0.1/*', { exact: true }).waitFor();
        await banner
          .getByRole('button', { name: 'Allow http://127.0.0.1/*', exact: true })
          .waitFor();
        await grant.close();
        console.log('PASS Chromium popup active-tab tracking handoff');
      } finally {
        await popup?.close().catch(() => {});
        await tab.close().catch(() => {});
        await fixture.close();
      }
    });
    // Windows runs the signed desktop permission journey after the general browser
    // has closed, in its own process and evidence directory. Other hosts keep the
    // headless permission-setup case and never claim it was a native prompt.
    if (withPopupSiteGrant)
      await check('popup-session-actions', () =>
        withPopupSiteGrant((sessionApp, consent) =>
          runPopupSessionActions(sessionApp, consent, evidence, verifyServedBuild),
        ),
      );
    if (withPopupSiteGrant)
      await check('maloja-installed-loopback', () =>
        withPopupSiteGrant((sessionApp) => runMalojaLoopback(sessionApp, verifyServedBuild)),
      );
    if (withPopupSiteGrant)
      await check('koito-installed-loopback', () =>
        withPopupSiteGrant((sessionApp) => runMalojaLoopback(sessionApp, verifyServedBuild, true)),
      );
    await check('five-format-migration', async () => {
      await go(...tabs[4]);
      await disclosure(/^Import or restore journal data$/);
      const panel = await disclosure(/^Review a migration file$/);
      const fixtures = JSON.parse(
        await fs.readFile(path.join(__dirname, 'fixtures', 'five-format-migration.json'), 'utf8'),
      );
      const input = panel.getByLabel('Migration file');
      const review = (name, contents) =>
        input.setInputFiles({
          name,
          mimeType: 'application/octet-stream',
          buffer: Buffer.from(contents),
        });
      for (const [format, name, contents] of fixtures) {
        await panel.getByLabel('Migration source').selectOption(format);
        await review(name, contents);
        await panel.getByText('1 new · 0 skipped', { exact: true }).waitFor();
        await panel.getByRole('button', { name: 'Import reviewed records' }).press('Enter');
        await panel
          .getByRole('status')
          .filter({ hasText: '1 records imported locally.' })
          .waitFor();
        await review(name, contents);
        await panel.getByText('0 new · 1 skipped', { exact: true }).waitFor();
        page.once('dialog', (dialog) => void dialog.accept());
        await panel.getByRole('button', { name: 'Undo last migration import' }).press('Enter');
        await panel.getByRole('status').filter({ hasText: 'Migration import undone.' }).waitFor();
        await review(name, contents);
        await panel.getByText('1 new · 0 skipped', { exact: true }).waitFor();
      }
    });
    await check('audiobook-chapter-progress', async () => {
      await go(...tabs[4]);
      const graphql = 'https://api.hardcover.app/v1/graphql';
      await page.route(graphql, (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              search: {
                results: {
                  hits: [
                    {
                      document: {
                        id: 777,
                        title: 'CI catalog audiobook',
                        release_year: 2026,
                      },
                    },
                  ],
                },
              },
            },
          }),
        }),
      );
      try {
        await page.evaluate(async () => {
          await chrome.storage.local.set({ 'backends:hardcover': { token: 'fixture-token' } });
        });
        await page
          .locator('label')
          .filter({ hasText: /^Category/ })
          .locator('select')
          .selectOption('book');
        await page.getByLabel('Search connected book catalogs').fill('CI catalog');
        await page.getByRole('button', { name: 'Search books', exact: true }).click();
        await page.getByText('CI catalog audiobook · 2026', { exact: true }).waitFor();
        await page.getByRole('button', { name: 'Add as audiobook', exact: true }).click();
        await page.getByText('Audiobook added from catalog.', { exact: true }).waitFor();
        const select = page.getByRole('combobox', { name: 'Select work' });
        await select
          .getByRole('option', { name: /CI catalog audiobook/ })
          .waitFor({ state: 'attached' });
        await select.selectOption({ label: 'CI catalog audiobook · book' });
        const panel = await disclosure(/^Resume this work$/);
        const audioEdition = panel.getByLabel('Audiobook edition');
        await audioEdition
          .getByRole('option', { name: 'Audiobook', exact: true })
          .waitFor({ state: 'attached' });
        await audioEdition.selectOption({ label: 'Audiobook' });
        await panel.getByLabel('Chapter number', { exact: true }).fill('2');
        await panel.getByLabel('Resume position (seconds, optional)').fill('120');
        await panel.getByRole('button', { name: 'Save audiobook bookmark', exact: true }).click();
        await panel.getByText('Audiobook bookmark saved.', { exact: true }).waitFor();
        await panel.getByText('Audiobook · chapter 2', { exact: true }).waitFor();
        await panel.getByText('Audiobook · seconds 120', { exact: true }).waitFor();
        await panel.getByLabel('Chapter number', { exact: true }).fill('3');
        await panel.getByRole('button', { name: 'Mark chapter listened', exact: true }).click();
        await panel.getByText('Chapter marked listened.', { exact: true }).waitFor();
        await panel.getByText('Audiobook · chapter 3 · user-confirmed', { exact: true }).waitFor();
        await panel.getByLabel('Observed chapter', { exact: true }).fill('4');
        await panel.getByLabel('Observed listening seconds', { exact: true }).fill('30');
        await panel.getByLabel('Chapter length seconds', { exact: true }).fill('100');
        await panel.getByRole('button', { name: 'Record observed chapter', exact: true }).click();
        await panel
          .getByText('Observed listening did not cover the chapter.', { exact: true })
          .waitFor();
        assert.equal(
          await panel.getByText('Audiobook · chapter 4 · observed', { exact: true }).count(),
          0,
        );
        await panel.getByLabel('Observed listening seconds', { exact: true }).fill('100');
        await panel.getByRole('button', { name: 'Record observed chapter', exact: true }).click();
        await panel.getByText('Observed chapter recorded.', { exact: true }).waitFor();
        await panel.getByText('Audiobook · chapter 4 · observed', { exact: true }).waitFor();
        page.once('dialog', (dialog) => void dialog.accept());
        await panel
          .getByText('Audiobook · chapter 4 · observed', { exact: true })
          .locator('..')
          .getByRole('button', { name: 'Remove listened chapter', exact: true })
          .click();
        await panel.getByText('Listened chapter removed.', { exact: true }).waitFor();
        assert.equal(
          await panel.getByText('Audiobook · chapter 4 · observed', { exact: true }).count(),
          0,
        );
        await screen('audiobook-chapter-progress', true);
      } finally {
        await page.unroute(graphql).catch(() => {});
        await page
          .evaluate(async () => {
            await chrome.storage.local.remove('backends:hardcover');
          })
          .catch(() => {});
      }
    });
    await check('podcast-feed-tracking', async () => {
      await go(...tabs[4]);
      const feed = 'https://feeds.invalid/ci-podcast.xml';
      const xml =
        '<?xml version="1.0"?><rss version="2.0"><channel><title>CI Podcast Feed</title>' +
        '<item><guid>ci-episode-1</guid><title>CI Episode One</title></item>' +
        '<item><guid>ci-episode-2</guid><title>CI Episode Two</title></item>' +
        '</channel></rss>';
      await page.route(feed, (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/rss+xml',
          headers: { 'access-control-allow-origin': '*' },
          body: xml,
        }),
      );
      try {
        const panel = await disclosure(longformDisclosure);
        await panel.getByLabel('Podcast feed URL').fill(feed);
        await panel.getByRole('button', { name: 'Add podcast feed', exact: true }).click();
        await panel.getByText('Podcast feed saved.', { exact: true }).waitFor();
        await panel.getByText('CI Podcast Feed · 2 episodes', { exact: true }).waitFor();
        await panel.getByText('GUID ci-episode-1', { exact: true }).waitFor();
        const episodeSelect = panel.getByLabel('Podcast episode');
        await episodeSelect.selectOption({
          label: 'CI Podcast Feed · CI Episode Two · GUID ci-episode-2',
        });
        await panel.getByText('GUID ci-episode-2', { exact: true }).waitFor();
        await panel.getByLabel('Resume position (seconds)').fill('45');
        await panel.getByRole('button', { name: 'Save resume position', exact: true }).click();
        await panel.getByText('Resume position saved.', { exact: true }).waitFor();
        await panel.getByText('Resume 45s · Not finished', { exact: true }).waitFor();
        await panel.getByLabel('Segment start (seconds)').fill('0');
        await panel.getByLabel('Segment end (seconds)').fill('30');
        await panel.getByRole('button', { name: 'Add listened segment', exact: true }).click();
        await panel.getByText('Listened segment recorded.', { exact: true }).waitFor();
        await panel.getByText('0-30s', { exact: true }).waitFor();
        await panel.getByText('Resume 45s · Not finished', { exact: true }).waitFor();
        await panel.getByRole('button', { name: 'Mark episode finished', exact: true }).click();
        await panel.getByText('Episode marked finished.', { exact: true }).waitFor();
        await panel.getByText('Resume 45s · Finished (explicit)', { exact: true }).waitFor();
        await page.reload();
        const reopened = await disclosure(longformDisclosure);
        await reopened.getByText('CI Podcast Feed · 2 episodes', { exact: true }).waitFor();
        await reopened.getByText('GUID ci-episode-1', { exact: true }).waitFor();
        await reopened
          .getByLabel('Podcast episode')
          .selectOption({ label: 'CI Podcast Feed · CI Episode Two · GUID ci-episode-2' });
        await reopened.getByText('Resume 45s · Finished (explicit)', { exact: true }).waitFor();
        await reopened.getByText('0-30s', { exact: true }).waitFor();
        await screen('podcast-feed-tracking', true);
        page.once('dialog', (dialog) => void dialog.accept());
        await reopened.getByRole('button', { name: 'Remove podcast feed', exact: true }).click();
        await reopened.getByText('Podcast feed removed.', { exact: true }).waitFor();
        assert.equal(
          await reopened.getByText('CI Podcast Feed · 2 episodes', { exact: true }).count(),
          0,
        );
      } finally {
        await page.unroute(feed).catch(() => {});
      }
    });
    await check('opml-podcast-import', async () => {
      await go(...tabs[4]);
      const existing = 'https://feeds.invalid/opml-existing.xml';
      const imported = 'https://feeds.invalid/opml-new.xml';
      let existingRequests = 0;
      let importedRequests = 0;
      const rss = (title, guid) =>
        '<?xml version="1.0"?><rss version="2.0"><channel><title>' +
        title +
        '</title><item><guid>' +
        guid +
        '</guid><title>' +
        title +
        ' episode</title></item></channel></rss>';
      await page.route(existing, (route) => {
        existingRequests++;
        return route.fulfill({
          status: 200,
          contentType: 'application/rss+xml',
          headers: { 'access-control-allow-origin': '*' },
          body: rss('OPML Existing Feed', 'opml-existing-1'),
        });
      });
      await page.route(imported, (route) => {
        importedRequests++;
        return route.fulfill({
          status: 200,
          contentType: 'application/rss+xml',
          headers: { 'access-control-allow-origin': '*' },
          body: rss('OPML New Feed', 'opml-new-1'),
        });
      });
      try {
        const panel = await disclosure(longformDisclosure);
        await panel.getByLabel('Podcast feed URL').fill(existing);
        await panel.getByRole('button', { name: 'Add podcast feed', exact: true }).click();
        await panel.getByText('Podcast feed saved.', { exact: true }).waitFor();
        await panel.getByText('OPML Existing Feed · 1 episodes', { exact: true }).waitFor();
        await panel.getByLabel('Resume position (seconds)').fill('25');
        await panel.getByRole('button', { name: 'Save resume position', exact: true }).click();
        await panel.getByText('Resume position saved.', { exact: true }).waitFor();
        await panel.getByLabel('Segment start (seconds)').fill('0');
        await panel.getByLabel('Segment end (seconds)').fill('10');
        await panel.getByRole('button', { name: 'Add listened segment', exact: true }).click();
        await panel.getByText('Listened segment recorded.', { exact: true }).waitFor();
        const opml =
          '<?xml version="1.0"?><opml version="2.0"><head><title>Podcasts</title></head><body>' +
          '<outline text="Existing" xmlUrl="' +
          existing +
          '"/>' +
          '<outline text="New" xmlUrl="' +
          imported +
          '"/>' +
          '<outline text="Duplicate" xmlUrl="' +
          imported +
          '"/>' +
          '<outline text="Bad" xmlUrl="ftp://feeds.invalid/bad.xml"/>' +
          '<outline text="Folder"></outline>' +
          '</body></opml>';
        await panel.getByLabel('OPML subscription file').setInputFiles({
          name: 'podcasts.opml',
          mimeType: 'text/xml',
          buffer: Buffer.from(opml),
        });
        await panel.getByText('1 feed URL ready to import.', { exact: true }).waitFor();
        await panel
          .getByText('1 new · 2 duplicate(s) skipped · 1 malformed skipped', { exact: true })
          .waitFor();
        await panel.getByText(imported, { exact: true }).waitFor();
        assert.equal(importedRequests, 0);
        await panel.getByRole('button', { name: 'Import OPML feeds', exact: true }).click();
        await panel.getByText('1 podcast feed imported.', { exact: true }).waitFor();
        await panel.getByText('OPML New Feed · 1 episodes', { exact: true }).waitFor();
        assert.equal(importedRequests, 1);
        assert.equal(existingRequests, 1);
        await panel.getByLabel('Podcast episode').selectOption({
          label: 'OPML Existing Feed · OPML Existing Feed episode · GUID opml-existing-1',
        });
        await panel.getByText('Resume 25s · Not finished', { exact: true }).waitFor();
        await panel.getByText('0-10s', { exact: true }).waitFor();
        await screen('opml-podcast-import', true);
      } finally {
        await page.unroute(existing).catch(() => {});
        await page.unroute(imported).catch(() => {});
        await page
          .evaluate(async () => {
            await chrome.storage.local.remove('podcast-feeds:v1');
          })
          .catch(() => {});
      }
    });
    await check('podcast-feed-refresh', async () => {
      await go(...tabs[4]);
      const feed = 'https://feeds.invalid/ci-refresh.xml';
      let version = 1;
      let requests = 0;
      const rss = (items) =>
        '<?xml version="1.0"?><rss version="2.0"><channel><title>CI Refresh Feed</title>' +
        items
          .map(
            ([guid, title]) => '<item><guid>' + guid + '</guid><title>' + title + '</title></item>',
          )
          .join('') +
        '</channel></rss>';
      await page.route(feed, (route) => {
        requests++;
        return route.fulfill({
          status: 200,
          contentType: 'application/rss+xml',
          headers: { 'access-control-allow-origin': '*' },
          body:
            version === 1
              ? rss([['refresh-ep-1', 'First episode']])
              : version === 2
                ? rss([
                    ['refresh-ep-1', 'First episode renamed'],
                    ['refresh-ep-2', 'Second episode'],
                  ])
                : rss(Array.from({ length: 200 }, (_, i) => ['rotation-' + i, 'Rotation ' + i])),
        });
      });
      try {
        const panel = await disclosure(longformDisclosure);
        await panel.getByLabel('Podcast feed URL').fill(feed);
        await panel.getByRole('button', { name: 'Add podcast feed', exact: true }).click();
        await panel.getByText('Podcast feed saved.', { exact: true }).waitFor();
        await panel.getByText('CI Refresh Feed · 1 episodes', { exact: true }).waitFor();
        await panel.getByLabel('Resume position (seconds)').fill('40');
        await panel.getByRole('button', { name: 'Save resume position', exact: true }).click();
        await panel.getByText('Resume position saved.', { exact: true }).waitFor();
        await panel.getByLabel('Segment start (seconds)').fill('0');
        await panel.getByLabel('Segment end (seconds)').fill('20');
        await panel.getByRole('button', { name: 'Add listened segment', exact: true }).click();
        await panel.getByText('Listened segment recorded.', { exact: true }).waitFor();
        await panel.getByRole('button', { name: 'Mark episode finished', exact: true }).click();
        await panel.getByText('Episode marked finished.', { exact: true }).waitFor();
        assert.equal(requests, 1);
        version = 2;
        await panel.getByRole('button', { name: 'Refresh podcast feed', exact: true }).click();
        await panel.getByText('Podcast feed refreshed.', { exact: true }).waitFor();
        await panel.getByText('CI Refresh Feed · 2 episodes', { exact: true }).waitFor();
        assert.equal(requests, 2);
        await panel.getByLabel('Podcast episode').selectOption({
          label: 'CI Refresh Feed · First episode renamed · GUID refresh-ep-1',
        });
        await panel.getByText('Resume 40s · Finished (explicit)', { exact: true }).waitFor();
        await panel.getByText('0-20s', { exact: true }).waitFor();
        await panel.getByLabel('Podcast episode').selectOption({
          label: 'CI Refresh Feed · Second episode · GUID refresh-ep-2',
        });
        await panel.getByText('Resume 0s · Not finished', { exact: true }).waitFor();
        await panel.getByText('No listened segments', { exact: true }).waitFor();
        await screen('podcast-feed-refresh', true);
        version = 3;
        await panel.getByRole('button', { name: 'Refresh podcast feed', exact: true }).click();
        await panel
          .getByText(
            'Podcast feed refreshed. Saved progress kept; some new episodes did not fit.',
            { exact: true },
          )
          .waitFor();
        await panel.getByText('CI Refresh Feed · 200 episodes', { exact: true }).waitFor();
        assert.equal(requests, 3);
        await page.reload();
        const restored = await disclosure(longformDisclosure);
        await restored.getByText('CI Refresh Feed · 200 episodes', { exact: true }).waitFor();
        const choices = restored.getByLabel('Podcast episode');
        const guids = await choices
          .locator('option')
          .evaluateAll((rows) => rows.map((row) => JSON.parse(row.value)[1]));
        assert(guids.includes('rotation-0'), 'new episodes must still appear');
        assert(!guids.includes('refresh-ep-2'), 'untouched stale episodes should make room');
        assert.equal(requests, 3, 'reopening the view must not poll the feed');
        await choices.selectOption({
          label: 'CI Refresh Feed · First episode renamed · GUID refresh-ep-1',
        });
        await panel.getByText('Resume 40s · Finished (explicit)', { exact: true }).waitFor();
        await panel.getByText('0-20s', { exact: true }).waitFor();
        // Real extension controls, synthetic stalled transport: headers and one partial chunk
        // arrive, but its body only rejects when the extension aborts the pending request.
        const savedFetch = await page.evaluateHandle(() => window.fetch);
        const stalled = await page.evaluateHandle(() => ({ requests: 0, aborts: 0 }));
        try {
          await page.evaluate(
            ({ url, counts }) => {
              const original = window.fetch;
              window.fetch = function (input, init) {
                if (String(input) !== url) return original.call(this, input, init);
                counts.requests++;
                return Promise.resolve(
                  new Response(
                    new ReadableStream({
                      start(controller) {
                        controller.enqueue(new TextEncoder().encode('<rss>'));
                        init.signal.addEventListener(
                          'abort',
                          () => {
                            counts.aborts++;
                            controller.error(init.signal.reason);
                          },
                          { once: true },
                        );
                      },
                    }),
                  ),
                );
              };
            },
            { url: feed, counts: stalled },
          );
          await panel.getByRole('button', { name: 'Refresh podcast feed', exact: true }).click();
          try {
            await panel
              .getByText('Podcast feed timed out. Try again.', { exact: true })
              .waitFor({ timeout: 25_000 });
          } catch (error) {
            const counts = await stalled.jsonValue();
            const notes = await panel.getByRole('status').allTextContents();
            throw new Error('Stalled podcast refresh: ' + JSON.stringify({ counts, notes }), {
              cause: error,
            });
          }
          assert.deepEqual(await stalled.jsonValue(), { requests: 1, aborts: 1 });
          await panel.getByText('Resume 40s · Finished (explicit)', { exact: true }).waitFor();
        } finally {
          await page.evaluate((original) => {
            window.fetch = original;
          }, savedFetch);
          await stalled.dispose();
          await savedFetch.dispose();
        }
        await panel.getByRole('button', { name: 'Refresh podcast feed', exact: true }).click();
        await panel
          .getByText(
            'Podcast feed refreshed. Saved progress kept; some new episodes did not fit.',
            { exact: true },
          )
          .waitFor();
        assert.equal(
          requests,
          4,
          'the next manual click retries exactly once after a body timeout',
        );
      } finally {
        await page.unroute(feed).catch(() => {});
        await page
          .evaluate(async () => {
            await chrome.storage.local.remove('podcast-feeds:v1');
          })
          .catch(() => {});
      }
    });
    await check('podcast-progress-export', async () => {
      await go(...tabs[4]);
      const feed = 'https://feeds.invalid/ci-podcast-export.xml';
      let requests = 0;
      const xml =
        '<?xml version="1.0"?><rss version="2.0"><channel><title>CI Export Feed</title>' +
        '<item><guid>export-ep-1</guid><title>First export episode</title></item>' +
        '<item><guid>export-ep-2</guid><title>Second export episode</title></item>' +
        '</channel></rss>';
      await page.route(feed, (route) => {
        requests++;
        return route.fulfill({
          status: 200,
          contentType: 'application/rss+xml',
          headers: { 'access-control-allow-origin': '*' },
          body: xml,
        });
      });
      try {
        const panel = await disclosure(longformDisclosure);
        await panel.getByLabel('Podcast feed URL').fill(feed);
        await panel.getByRole('button', { name: 'Add podcast feed', exact: true }).click();
        await panel.getByText('Podcast feed saved.', { exact: true }).waitFor();
        await panel.getByText('CI Export Feed · 2 episodes', { exact: true }).waitFor();
        await panel.getByLabel('Resume position (seconds)').fill('40');
        await panel.getByRole('button', { name: 'Save resume position', exact: true }).click();
        await panel.getByText('Resume position saved.', { exact: true }).waitFor();
        await panel.getByLabel('Segment start (seconds)').fill('0');
        await panel.getByLabel('Segment end (seconds)').fill('20');
        await panel.getByRole('button', { name: 'Add listened segment', exact: true }).click();
        await panel.getByText('Listened segment recorded.', { exact: true }).waitFor();
        await panel.getByRole('button', { name: 'Mark episode finished', exact: true }).click();
        await panel.getByText('Episode marked finished.', { exact: true }).waitFor();
        const downloading = page.waitForEvent('download');
        await panel.getByRole('button', { name: 'Export podcast JSON', exact: true }).click();
        const download = await downloading;
        assert.equal(download.suggestedFilename(), 'omniscrobbler-podcast-progress.json');
        await panel.getByText('Podcast progress exported locally.', { exact: true }).waitFor();
        const text = await fs.readFile(await download.path(), 'utf8');
        const exported = JSON.parse(text);
        assert.deepEqual(exported, {
          version: 1,
          provenance: 'local-podcast-progress',
          feeds: [
            {
              url: feed,
              title: 'CI Export Feed',
              episodes: [
                {
                  guid: 'export-ep-1',
                  title: 'First export episode',
                  positionSeconds: 40,
                  segments: [{ start: 0, end: 20 }],
                  finished: true,
                },
                {
                  guid: 'export-ep-2',
                  title: 'Second export episode',
                  positionSeconds: 0,
                  segments: [],
                  finished: false,
                },
              ],
            },
          ],
        });
        assert(!text.includes('permission') && !text.includes('credential'));
        assert.equal(requests, 1);
        page.once('dialog', (dialog) => void dialog.accept());
        await panel.getByRole('button', { name: 'Remove podcast feed', exact: true }).click();
        await panel.getByText('Podcast feed removed.', { exact: true }).waitFor();
        const input = panel.getByLabel('Podcast progress JSON file');
        await input.setInputFiles({
          name: 'podcast-progress.json',
          mimeType: 'application/json',
          buffer: Buffer.from(text),
        });
        await panel.getByText('Podcast progress ready to restore.', { exact: true }).waitFor();
        await panel
          .getByText('1 feeds · 2 episodes · 1 finished · 1 listened segments', { exact: true })
          .waitFor();
        page.once('dialog', (dialog) => void dialog.accept());
        await panel
          .getByRole('button', { name: 'Restore previewed podcast progress', exact: true })
          .click();
        await panel
          .getByText('Podcast progress restored locally. No provider delivery.', { exact: true })
          .waitFor();
        await panel.getByText('CI Export Feed · 2 episodes', { exact: true }).waitFor();
        await panel
          .getByLabel('Podcast episode')
          .selectOption({ label: 'CI Export Feed · First export episode · GUID export-ep-1' });
        await panel.getByText('Resume 40s · Finished (explicit)', { exact: true }).waitFor();
        await panel.getByText('0-20s', { exact: true }).waitFor();
        await panel
          .getByLabel('Podcast episode')
          .selectOption({ label: 'CI Export Feed · Second export episode · GUID export-ep-2' });
        await panel.getByText('Resume 0s · Not finished', { exact: true }).waitFor();
        await panel.getByText('No listened segments', { exact: true }).waitFor();
        assert.equal(requests, 1);
        await screen('podcast-progress-export', true);
        await input.setInputFiles({
          name: 'podcast-progress.json',
          mimeType: 'application/json',
          buffer: Buffer.from(text),
        });
        await panel
          .getByText('Restore requires an empty podcast store.', { exact: true })
          .waitFor();
        assert.equal(
          await panel
            .getByRole('button', { name: 'Restore previewed podcast progress', exact: true })
            .count(),
          0,
        );
      } finally {
        await page.unroute(feed).catch(() => {});
        await page
          .evaluate(async () => {
            await chrome.storage.local.remove('podcast-feeds:v1');
          })
          .catch(() => {});
      }
    });
    await check('podcast-progress-edit', async () => {
      await go(...tabs[4]);
      const feed = 'https://feeds.invalid/ci-podcast-edit.xml';
      let requests = 0;
      const xml =
        '<?xml version="1.0"?><rss version="2.0"><channel><title>CI Edit Feed</title>' +
        '<item><guid>edit-ep-1</guid><title>Edit episode</title></item>' +
        '</channel></rss>';
      await page.route(feed, (route) => {
        requests++;
        return route.fulfill({
          status: 200,
          contentType: 'application/rss+xml',
          headers: { 'access-control-allow-origin': '*' },
          body: xml,
        });
      });
      try {
        const panel = await disclosure(longformDisclosure);
        await panel.getByLabel('Podcast feed URL').fill(feed);
        await panel.getByRole('button', { name: 'Add podcast feed', exact: true }).click();
        await panel.getByText('Podcast feed saved.', { exact: true }).waitFor();
        await panel.getByText('CI Edit Feed · 1 episodes', { exact: true }).waitFor();
        await panel.getByLabel('Resume position (seconds)').fill('40');
        await panel.getByRole('button', { name: 'Save resume position', exact: true }).click();
        await panel.getByText('Resume position saved.', { exact: true }).waitFor();
        await panel.getByRole('button', { name: 'Mark episode finished', exact: true }).click();
        await panel.getByText('Episode marked finished.', { exact: true }).waitFor();
        await panel.getByText('Resume 40s · Finished (explicit)', { exact: true }).waitFor();
        await panel.getByLabel('Segment start (seconds)').fill('0');
        await panel.getByLabel('Segment end (seconds)').fill('10');
        await panel.getByRole('button', { name: 'Add listened segment', exact: true }).click();
        await panel.getByText('Listened segment recorded.', { exact: true }).waitFor();
        await panel.getByText('0-10s', { exact: true }).waitFor();
        await panel.getByLabel('Segment start (seconds)').fill('20');
        await panel.getByLabel('Segment end (seconds)').fill('30');
        await panel.getByRole('button', { name: 'Add listened segment', exact: true }).click();
        await panel.getByText('20-30s', { exact: true }).waitFor();
        await panel.getByRole('button', { name: 'Edit segment 0-10s', exact: true }).click();
        await panel.getByLabel('Edit segment start (seconds)').fill('5');
        await panel.getByLabel('Edit segment end (seconds)').fill('25');
        await panel.getByRole('button', { name: 'Save segment edit', exact: true }).click();
        await panel.getByText('Listened segment updated.', { exact: true }).waitFor();
        await panel.getByText('5-30s', { exact: true }).waitFor();
        assert.equal(await panel.getByText('0-10s', { exact: true }).count(), 0);
        assert.equal(await panel.getByText('20-30s', { exact: true }).count(), 0);
        await panel.getByText('Resume 40s · Finished (explicit)', { exact: true }).waitFor();
        await panel.getByRole('button', { name: 'Delete segment 5-30s', exact: true }).click();
        await panel.getByText('Listened segment deleted.', { exact: true }).waitFor();
        await panel.getByText('No listened segments', { exact: true }).waitFor();
        await panel.getByText('Resume 40s · Finished (explicit)', { exact: true }).waitFor();
        await panel.getByRole('button', { name: 'Clear resume position', exact: true }).click();
        await panel.getByText('Resume position cleared.', { exact: true }).waitFor();
        await panel.getByText('Resume 0s · Finished (explicit)', { exact: true }).waitFor();
        assert.equal(requests, 1);
        await page.reload();
        const reopened = await disclosure(longformDisclosure);
        await reopened.getByText('CI Edit Feed · 1 episodes', { exact: true }).waitFor();
        await reopened.getByText('Resume 0s · Finished (explicit)', { exact: true }).waitFor();
        await reopened.getByText('No listened segments', { exact: true }).waitFor();
        await screen('podcast-progress-edit', true);
      } finally {
        await page.unroute(feed).catch(() => {});
        await page
          .evaluate(async () => {
            await chrome.storage.local.remove('podcast-feeds:v1');
          })
          .catch(() => {});
      }
    });
  } catch (error) {
    primary = { error };
  }
  await finishWithoutMasking(async () => {
    if (primary) throw primary.error;
    assertComplete();
    assert.equal(errors.length, 0, 'Uncaught page errors: see UI evidence');
  }, [
    [
      'report',
      async () => {
        if (primary)
          results.push({
            name: 'suite-setup-or-driver',
            status: 'FAIL',
            error: String(primary.error),
          });
        results.push({
          name: 'uncaught-page-errors',
          status: errors.length ? 'FAIL' : primary || runtimeLoss() ? 'NOT RUN' : 'PASS',
          errors,
        });
        await fs.writeFile(
          path.join(evidence, 'ui-results.json'),
          JSON.stringify(results, null, 2),
        );
        const report = {
          schema: 1,
          scope: 'installed-chromium-ui-disposable-fixtures',
          browserVersion: browserVersion ?? null,
          payload: payload ?? null,
          results,
        };
        await fs.writeFile(
          path.join(evidence, 'ui-execution.json'),
          JSON.stringify(report, null, 2) + '\n',
        );
      },
    ],
    ['trace', () => app.ctx.tracing.stop({ path: path.join(evidence, 'ui-trace.zip') })],
    ['page', () => page.close()],
  ]);
}

module.exports = { runUi, runPopupSessionActions };
