const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { verifyPlayback } = require('./capture-history-proof.cjs');

const demo = 'https://www.w3.org/2010/05/video/mediaevents.html';
const publicHosts = ['www.w3.org', 'media.w3.org'];

function allowPublicRequest(request) {
  const url = new URL(request.url());
  return (
    ['GET', 'HEAD'].includes(request.method()) &&
    url.protocol === 'https:' &&
    publicHosts.includes(url.hostname) &&
    /^\/2010\/05\/(?:video|sintel)\//.test(url.pathname)
  );
}

async function runCaptureHistory({ open, provision, stop, snapshot, verify, until, fixture }) {
  const live = !fixture;
  const root = process.env.E2_EVIDENCE_DIR;
  assert(root, 'Provide an evidence directory');
  await fs.mkdir(root, { recursive: true });
  const source = fixture ? fixture.origin + '/deliver' : demo;
  const origin = new URL(source);
  const pattern = origin.protocol + '//' + origin.hostname + '/*';
  const receipt = {
    schema: 1,
    engine: 'chromium',
    scope: live ? 'public-w3c-unmodified-demo' : 'deterministic-loopback',
    source,
    permissionDialog: 'not-tested-pregranted-disposable-profile',
    phase: 'installed',
    status: 'FAIL',
  };
  let page;
  function unavailable(reason) {
    receipt.status = 'UNAVAILABLE';
    receipt.reason = reason;
  }

  try {
    let app = await open();
    page = await app.ctx.newPage();
    await page.goto(app.url + '/options.html#history');
    await page.getByText('No scrobbles yet.', { exact: true }).waitFor();
    await verify(page);
    receipt.buildSha = JSON.parse(await fs.readFile(process.env.E2_BUILD_STAMP, 'utf8')).sha;
    const permitted = (page) =>
      page.evaluate((pattern) => chrome.permissions.contains({ origins: [pattern] }), pattern);
    assert.equal(await permitted(page), false);
    const id = app.id;
    await stop();
    await provision(id, [pattern]);
    app = await open();
    assert.equal(app.id, id);
    page = await app.ctx.newPage();
    page.setDefaultTimeout(10000);
    const siteUrl = app.url + '/options.html#sites';
    const historyUrl = app.url + '/options.html#history';
    if (live) {
      // The public source is a trailer, shorter than the normal 60-second minimum.
      await page.goto(app.url + '/options.html#preferences');
      await page.locator('summary').filter({ hasText: 'Scrobble thresholds' }).press('Enter');
      await page.getByRole('spinbutton', { name: 'Minimum video duration (seconds)' }).fill('30');
      await page.getByRole('button', { name: 'Save thresholds', exact: true }).press('Enter');
      await page
        .getByText('Saved. Thresholds apply to your next heartbeat without reload.')
        .waitFor();
    }
    receipt.minimumDurationSeconds = live ? 30 : 60;
    await page.goto(siteUrl);
    assert.equal(await permitted(page), true);
    const input = page.getByRole('textbox', { name: 'Custom site URL or pattern' });
    await input.fill(pattern);
    await input.press('Enter');
    await until('site enabled by keyboard form', () =>
      page.evaluate(
        async (pattern) =>
          (await chrome.scripting.getRegisteredContentScripts()).some((s) => s.id === pattern),
        pattern,
      ),
    );
    const registration = await page.evaluate(async (pattern) => {
      const { id, matches, js } = (await chrome.scripting.getRegisteredContentScripts()).find(
        (s) => s.id === pattern,
      );
      return { id, matches, js };
    }, pattern);
    receipt.phase = 'source-playback';
    const video = await app.ctx.newPage();
    let response;
    try {
      response = await video.goto(source, { waitUntil: 'domcontentloaded', timeout: 15000 });
    } catch (error) {
      if (live && (error.name === 'TimeoutError' || /net::ERR_/.test(error.message)))
        return unavailable('navigation-unavailable');
      throw error;
    }
    if (live) {
      receipt.publicNavigation = {
        httpStatus: response?.status() ?? null,
        redirected: video.url() !== demo,
      };
      if (!response?.ok() || receipt.publicNavigation.redirected)
        return unavailable('unexpected-document-status-or-redirect');
    }
    assert(response?.ok());
    const player = video.locator('video');
    const play = video.getByRole('button', { name: live ? 'play()' : 'Play fixture', exact: true });
    if (
      live &&
      ((await player.count()) !== 1 ||
        (await play.count()) !== 1 ||
        (await video.title()) !== 'HTML5 Video')
    )
      return unavailable('public-demo-contract-changed');
    await video.bringToFront();
    assert.equal((await snapshot(page)).events.length, 0, 'No playback means no capture');
    const requestedAt = await video.evaluate(() => Date.now());
    await play.press('Enter');
    // Qualify the player independently; an unavailable external decoder or stream is not a verdict on capture.
    try {
      await video.waitForFunction(
        (minimum) => {
          const v = document.querySelector('video');
          return (
            v &&
            v.duration >= minimum &&
            !v.paused &&
            !v.ended &&
            v.readyState >= 3 &&
            v.currentTime >= 11
          );
        },
        receipt.minimumDurationSeconds,
        { timeout: 30000 },
      );
    } catch (error) {
      if (live && error.name === 'TimeoutError') return unavailable('media-did-not-advance');
      throw error;
    }
    receipt.phase = 'local-history';
    const started = await until(
      'one Started event from the real player',
      async () => {
        const { events } = await snapshot(page);
        return events.find((row) => row.state.url === source && row.startedOnly);
      },
      10000,
    );
    receipt.playback = {
      document: video.url(),
      eventSource: started.state.url,
      registration,
      requestedAt,
      observedAt: await page.evaluate(() => Date.now()),
      createdAt: started.createdAt,
      capturedAt: started.state.capturedAt,
      paused: started.state.paused,
    };
    verifyPlayback(receipt);
    await video.close();
    await page.bringToFront();
    await page.goto(historyUrl);
    const { events, queue, receipts } = await snapshot(page);
    assert.equal(events.length, 1);
    assert.equal(queue.length + receipts.length, 0);
    assert.equal(started.state.connectorId, 'generic-video');
    assert.equal(started.state.rawTitle, live ? 'HTML5 Video' : 'Fixture Delivery Film');
    // A collapsed Continue section can contain the same text before the visible History row.
    const title = page
      .locator('.title[title]')
      .and(page.getByText(started.state.rawTitle, { exact: true }));
    await title.waitFor();
    const filter = page.getByRole('combobox', { name: 'Status', exact: true });
    await filter.selectOption('completed');
    await page.getByText('Nothing matches that filter.', { exact: true }).waitFor();
    await filter.selectOption('started');
    await title.waitFor();
    await page.reload();
    await title.waitFor();

    receipt.phase = 'installed-history-ui';
    const axe = await fs.readFile(require.resolve('axe-core/axe.min.js'), 'utf8');
    receipt.visuals = [];
    for (const [colorScheme, width] of [
      ['light', 1280],
      ['dark', 390],
    ]) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
      await page.setViewportSize({ width, height: 880 });
      await page.evaluate(axe);
      const result = await page.evaluate(async () => ({
        fits: document.documentElement.scrollWidth <= window.innerWidth,
        serious: (
          await axe.run(document, {
            runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
          })
        ).violations
          .filter((row) => ['serious', 'critical'].includes(row.impact))
          .map((row) => row.id),
      }));
      receipt.visuals.push({ colorScheme, width, ...result });
      await page.screenshot({
        path: path.join(root, 'history-' + colorScheme + '.png'),
        fullPage: true,
      });
      assert.equal(result.fits, true, 'History must not overflow');
      assert.deepEqual(result.serious, []);
    }

    receipt.phase = 'revocation';
    await page.goto(siteUrl);
    await page.getByRole('button', { name: /Manage tracked sites/ }).press('Enter');
    await page.getByRole('button', { name: 'Revoke', exact: true }).press('Enter');
    await until(
      'permission and registration removed',
      async () =>
        !(await permitted(page)) &&
        (await page.evaluate(
          async (pattern) =>
            !(await chrome.scripting.getRegisteredContentScripts()).some((s) => s.id === pattern),
          pattern,
        )),
    );
    await page.goto(historyUrl);
    await title.waitFor();
    const after = await snapshot(page);
    assert.equal(after.events.length, 1);
    assert.equal(after.events[0].id, started.id);
    assert.equal(after.queue.length + after.receipts.length, 0);
    assert.equal(fixture?.requests.length ?? 0, 0, 'No fixture destination calls');
    receipt.retainedLocalEntries = 1;
    receipt.queueRows = 0;
    receipt.deliveryReceipts = 0;
    receipt.status = 'PASS';
  } finally {
    if (receipt.status === 'FAIL' && page && !page.isClosed())
      await page.screenshot({ path: path.join(root, 'extension-failure.png') }).catch(() => {});
    console.log(JSON.stringify(receipt));
    await fs.writeFile(
      path.join(root, 'capture-history.json'),
      JSON.stringify(receipt, null, 2) + '\n',
    );
  }
}

module.exports = { publicHosts, allowPublicRequest, runCaptureHistory };
