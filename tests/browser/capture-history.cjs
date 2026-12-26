const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { verifyPlayback } = require('./capture-history-proof.cjs');
const { retained, runRevokedRecovery } = require('./capture-history-recovery.cjs');

const {
  publicDemos,
  verifyMozillaPlayback,
  classifyMozillaMediaTimeout,
} = require('./capture-history-public.cjs');

async function runCaptureHistory({
  open,
  provision,
  stop,
  snapshot,
  verify,
  until,
  fixture,
  publicDemo,
  packageProof,
}) {
  assert(Boolean(fixture) !== Boolean(publicDemo), 'Choose one capture source');
  const mozilla = publicDemo === publicDemos.mozilla;
  const root = process.env.E2_EVIDENCE_DIR;
  assert(root, 'Provide an evidence directory');
  await fs.mkdir(root, { recursive: true });
  const source = fixture ? fixture.origin + '/deliver' : publicDemo.source;
  const origin = new URL(source);
  const pattern = origin.protocol + '//' + origin.hostname + '/*';
  const receipt = {
    schema: 1,
    engine: 'chromium',
    scope: publicDemo?.scope ?? 'deterministic-loopback',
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
    await provision(id, packageProof ? [pattern, retained] : [pattern]);
    app = await open();
    assert.equal(app.id, id);
    page = await app.ctx.newPage();
    page.setDefaultTimeout(10000);
    const siteUrl = app.url + '/options.html#sites';
    const historyUrl = app.url + '/options.html#history';
    if (publicDemo) {
      // Only the W3C trailer needs an override. Mozilla uses the actual fresh-profile default.
      await page.goto(app.url + '/options.html#preferences');
      await page.locator('summary').filter({ hasText: 'Scrobble thresholds' }).press('Enter');
      const minimum = page.getByRole('spinbutton', { name: 'Minimum video duration (seconds)' });
      if (mozilla) {
        assert.equal(
          await minimum.inputValue(),
          '60',
          'Mozilla must use the fresh default threshold',
        );
      } else {
        await minimum.fill(String(publicDemo.minimumDurationSeconds));
        await page.getByRole('button', { name: 'Save thresholds', exact: true }).press('Enter');
        await page
          .getByText('Saved. Thresholds apply to your next heartbeat without reload.')
          .waitFor();
      }
    }
    receipt.minimumDurationSeconds = publicDemo?.minimumDurationSeconds ?? 60;
    await page.goto(siteUrl);
    assert.equal(await permitted(page), true);
    const input = page.getByRole('textbox', { name: 'Website address' });
    await input.fill(pattern);
    await input.press('Enter');
    await until('site enabled by keyboard form', () =>
      page.evaluate(
        async (pattern) =>
          (await chrome.scripting.getRegisteredContentScripts()).some((s) => s.id === pattern),
        pattern,
      ),
    );
    if (packageProof) {
      await input.fill(retained);
      await input.press('Enter');
      await until('independent retained scope enabled', () =>
        page.evaluate(
          async (pattern) =>
            (await chrome.scripting.getRegisteredContentScripts()).some((s) => s.id === pattern),
          retained,
        ),
      );
    }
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
      if (publicDemo && (error.name === 'TimeoutError' || /net::ERR_/.test(error.message)))
        return unavailable('navigation-unavailable');
      throw error;
    }
    if (publicDemo) {
      receipt.publicNavigation = {
        httpStatus: response?.status() ?? null,
        redirected:
          video.url() !== source || (mozilla && Boolean(response?.request().redirectedFrom())),
      };
      if (!response?.ok() || receipt.publicNavigation.redirected)
        return unavailable('unexpected-document-status-or-redirect');
    }
    assert(response?.ok());
    const player = video.locator('video');
    const play = video.getByRole('button', {
      name: publicDemo?.playButton ?? 'Play fixture',
      exact: true,
    });
    if (
      publicDemo &&
      ((await player.count()) !== 1 ||
        (await play.count()) !== 1 ||
        (await video.title()) !== publicDemo.title)
    )
      return unavailable('public-demo-contract-changed');
    await video.bringToFront();
    if (mozilla)
      assert(
        await player.evaluate((v) => v.paused && v.currentTime === 0 && v.played.length === 0),
        'The Mozilla player must not autoplay before the keyboard action',
      );
    assert.equal((await snapshot(page)).events.length, 0, 'No playback means no capture');
    const requestedAt = await video.evaluate(() => Date.now());
    await play.press('Enter', mozilla ? { timeout: 4000 } : undefined);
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
        { timeout: mozilla ? 23000 : 30000 },
      );
    } catch (error) {
      if (publicDemo && error.name === 'TimeoutError') {
        const reason = mozilla
          ? classifyMozillaMediaTimeout(
              await video.evaluate(() => {
                const v = document.querySelector('video');
                return v ? { time: v.currentTime, played: v.played.length > 0 } : null;
              }),
            )
          : 'media-did-not-advance';
        if (reason) return unavailable(reason);
      }
      throw error;
    }
    receipt.phase = 'local-history';
    if (mozilla) {
      receipt.publicMedia = await player.evaluate((v) => ({
        url: v.currentSrc,
        durationSeconds: v.duration,
        advancedSeconds: v.currentTime,
      }));
      assert(verifyMozillaPlayback(receipt.publicMedia), 'Wrong or unqualified Mozilla media');
    }
    const started = await until(
      'one Started event from the real player',
      async () => {
        const { events } = await snapshot(page);
        return events.find((row) => row.state.url === source && row.startedOnly);
      },
      mozilla ? 5000 : 10000,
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
    assert.equal(started.state.rawTitle, publicDemo?.title ?? 'Fixture Delivery Film');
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
    await page.getByRole('button', { name: `Revoke ${pattern}`, exact: true }).press('Enter');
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
    if (packageProof) {
      receipt.phase = 'revoked-recovery';
      receipt.revokedRecovery = await runRevokedRecovery({
        app,
        page,
        source: pattern,
        url: source,
        open,
        stop,
        snapshot,
        verify,
        until,
        packageProof,
      });
      receipt.phase = 'revocation';
    }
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

module.exports = { runCaptureHistory };
