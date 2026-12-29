const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { exactTrackedSiteControl, regrantAfterRevoke } = require('./windows-native-consent.cjs');
const {
  startStructuredJournalFixture,
  assertStructuredJournalReceipt,
} = require('./structured-journal-fixture.cjs');

const { installResumeWitness } = require('./chromium-structured-resume-witness.cjs');

const scope = 'http://127.0.0.1/*';

async function runStructuredJournal({
  app,
  consent,
  verify,
  snapshot,
  until,
  pack,
  evidence,
  media,
}) {
  assert.equal(app.installed?.engine, 'windows-powershell-sta');
  const fixture = await startStructuredJournalFixture(await fs.readFile(media));
  const settings = await app.ctx.newPage();
  const player = await app.ctx.newPage();
  const external = new Set();
  const recordRequest = (request) => {
    const url = new URL(request.url());
    if (['https:', 'http:'].includes(url.protocol) && url.origin !== fixture.origin)
      external.add(request.resourceType());
  };
  app.ctx.on('request', recordRequest);
  try {
    const options = app.url + '/options.html';
    await settings.goto(options + '#sites');
    const runtime = await verify(settings);
    assert.equal(pack.sha, process.env.GITHUB_SHA);
    assert.deepEqual(
      [runtime.sha, runtime.digest, runtime.files, runtime.version],
      [pack.sha, pack.memberDigest, pack.members, pack.extensionVersion],
    );
    assert.match(pack.archiveSha256, /^[a-f0-9]{64}$/);
    await settings.getByText('Loading site access…', { exact: true }).waitFor({ state: 'hidden' });
    const address = settings.getByRole('textbox', { name: 'Website address' });
    const add = settings.getByRole('button', { name: 'Add site', exact: true });
    const manage = settings.getByRole('button', { name: 'Manage tracked sites (1)', exact: true });
    const read = async () => {
      const ledger = await snapshot(settings);
      assert.equal(ledger.events.length, 0, 'Unexpected ordinary History event');
      assert.equal(ledger.queue.length, 0, 'Unexpected queue row');
      assert.equal(ledger.receipts.length, 0, 'Unexpected provider receipt');
      return settings.evaluate(async () => {
        const s = await chrome.storage.local.get([
          'longform:v1',
          'custom-video:v1',
          'history',
          'queue',
          'music-capture:v1',
        ]);
        if (s.history?.length || s.queue?.length || s['music-capture:v1'])
          throw new Error('Structured fallback escaped the local Journal');
        return { rows: s['longform:v1'] ?? [], rules: s['custom-video:v1'] ?? [] };
      });
    };
    const readRow = async (kind) => (await read()).rows.find((row) => row.category === kind);
    const authorized = () =>
      settings.evaluate(
        async (p) => ({
          grant: await chrome.permissions.contains({ origins: [p] }),
          registered: (await chrome.scripting.getRegisteredContentScripts()).some(
            (s) => s.id === p,
          ),
          intent: (
            (await chrome.storage.local.get('trackedSiteIntent')).trackedSiteIntent ?? []
          ).includes(p),
        }),
        scope,
      );
    const assertAuth = (level) =>
      until('native exact site grant, dynamic script and intent match', async () =>
        Object.values(await authorized()).every((v) => v === level),
      );
    const grant = async (decision) => {
      await settings.bringToFront();
      await address.fill(scope);
      const receipt = await consent.choose(settings, () => add.click(), decision);
      assert.equal(receipt.decision, decision);
      if (decision === 'deny')
        await settings.getByText('Permission denied for that site.', { exact: true }).waitFor();
      else await manage.waitFor();
      await assertAuth(decision === 'allow');
    };
    await player.goto(options + '#history');
    const tabId = await player.evaluate(async () => (await chrome.tabs.getCurrent()).id);
    assert(Number.isInteger(tabId));
    const play = async () => {
      await player.bringToFront();
      await player.getByRole('button', { name: 'Play fixture', exact: true }).click();
      await until(
        'foreground structured video plays and tab reports audible',
        async () =>
          (await player.evaluate(() => {
            const media = document.querySelector('#media');
            return document.hasFocus() && !media.paused && media.currentTime > 0;
          })) &&
          (await settings.evaluate(async (id) => {
            const tab = await chrome.tabs.get(id);
            return tab.active && tab.audible && !tab.incognito;
          }, tabId)),
      );
    };
    const advance = async (sec) => {
      const at = await player.evaluate(() => document.querySelector('#media').currentTime);
      await until('video advances on native media timeline', () =>
        player.evaluate((end) => {
          const media = document.querySelector('#media');
          return !media.paused && media.currentTime > end;
        }, at + sec),
      );
      await player.evaluate(() => window.dispatchEvent(new Event('scroll')));
    };
    const pause = () => player.getByRole('button', { name: 'Pause fixture', exact: true }).click();
    const choose = async (kind, itemPath, title, replace = false) => {
      await settings.bringToFront();
      const summary = settings.getByText('Custom video / reader connector wizard', { exact: true });
      const wizard = settings.locator('details').filter({ has: summary });
      if (!(await wizard.evaluate((el) => el.open))) await summary.click();
      if (replace)
        await wizard.getByRole('button', { name: 'Edit connector', exact: true }).click();
      await wizard.getByLabel('Site origin', { exact: true }).fill(fixture.origin);
      await wizard.getByLabel('Page path pattern', { exact: true }).fill(itemPath);
      // Select the named combobox, not the wrapping label's option text.
      const mediaType = wizard.getByRole('combobox', { name: 'Media type', exact: true });
      await mediaType.selectOption(kind);
      assert.equal(await mediaType.inputValue(), kind);
      const save = wizard.getByRole('button', { name: 'Save custom connector', exact: true });
      assert(await save.isDisabled());
      await wizard.getByRole('button', { name: 'Preview on open tab', exact: true }).click();
      await wizard.getByText(title, { exact: true }).waitFor();
      await save.click();
      await wizard.getByText(/Local-only connector saved/).waitFor();
      await until('exact structured rule was saved', async () =>
        (await read()).rules.some((r) => r.kind === kind),
      );
    };
    const scroll = (pos) =>
      player.evaluate((y) => {
        window.scrollTo(0, y);
        window.dispatchEvent(new Event('scroll'));
      }, pos);
    const getHref = () => player.evaluate(() => location.href);

    await player.goto(fixture.origin + fixture.videoPath);
    const witness = await player.evaluate(() => window.fixtureWitness);
    await grant('deny');
    await play();
    await advance(2);
    assert.equal((await read()).rows.length, 0);
    await pause();
    await grant('allow');
    await play();
    await advance(2);
    const before = await read();
    assert.deepEqual(before.rows, []);
    assert.deepEqual(before.rules, []);
    await pause();

    await choose('structured-video-fallback', fixture.videoPath, fixture.videoTitle);
    const approvedVideo = fixture.origin + fixture.videoPath;
    const resumeWitness = await settings.evaluateHandle(installResumeWitness, {
      tabId,
      approved: approvedVideo,
    });
    let first;
    try {
      await play();
      await advance(1);
      first = await until('reviewed native video reaches Journal', () => readRow('video'));
      assert.equal(first.title, fixture.videoTitle);
      assert.equal(first.url, approvedVideo);
      assert.equal(await player.evaluate(() => window.fixtureWitness), witness);
      await resumeWitness.evaluate((value) => value.mark('excluded'));
      const position = await player.evaluate(() => {
        history.pushState(null, '', '?fixture=excluded');
        return document.querySelector('#media').currentTime;
      });
      const excluded = await readRow('video');
      await advance(3);
      assert.deepEqual(await readRow('video'), excluded);
      const middle =
        (position + (await player.evaluate(() => document.querySelector('#media').currentTime))) /
        2;
      await resumeWitness.evaluate((value) => value.mark('returning'));
      await player.evaluate(() => history.back());
      await until(
        'the same video document returns to the approved URL',
        async () => (await getHref()) === approvedVideo,
      );
      assert.equal(await player.evaluate(() => window.fixtureWitness), witness);
      await advance(1);
      const recovered = await until('one same video Journal row resumed', async () => {
        const row = await readRow('video');
        return row?.position > excluded.position && row;
      });
      assert.equal(recovered.id, first.id);
      assert(!recovered.intervals.some(([start, end]) => start <= middle && middle <= end));
    } catch (error) {
      const [browser, document, stored] = await Promise.all([
        resumeWitness.evaluate((value) => value.read()).catch(() => null),
        player
          .evaluate((expected) => {
            const media = document.querySelector('#media');
            return {
              sameFixtureInstance: window.fixtureWitness === expected,
              paused: media?.paused === true,
              ended: media?.ended === true,
              visible: document.visibilityState === 'visible',
              focused: document.hasFocus(),
              ready: media?.readyState >= 3,
            };
          }, witness)
          .catch(() => null),
        readRow('video').catch(() => null),
      ]);
      const row = stored && {
        sameOccurrence: stored.id === first?.id,
        sameWriter: stored.owner === first?.owner,
        positionAdvanced: typeof first?.position === 'number' && stored.position > first.position,
      };
      await fs
        .writeFile(
          path.join(evidence, 'windows-structured-resume-boundary.json'),
          JSON.stringify({ schema: 1, sha: pack.sha, browser, document, row }, null, 2) + '\n',
          { flag: 'wx' },
        )
        .catch(() => {});
      throw error;
    } finally {
      await resumeWitness.evaluate((value) => value.dispose()).catch(() => {});
      await resumeWitness.dispose().catch(() => {});
    }

    await player.goto(fixture.origin + fixture.articlePath);
    await choose('structured-reading-fallback', fixture.articlePath, fixture.articleTitle, true);
    await player.bringToFront();
    await scroll(500);
    const article = await until('reviewed visible article reaches Journal', async () => {
      const row = await readRow('article');
      return row?.progress > 0 && row;
    });
    assert.equal(article.title, fixture.articleTitle);
    assert.equal(article.url, fixture.origin + fixture.articlePath);
    await player.evaluate(() => history.pushState(null, '', '?fixture=excluded'));
    const skipped = await readRow('article');
    await scroll(1000);
    await player.evaluate(() => new Promise((resolve) => setTimeout(resolve, 1200)));
    assert.deepEqual(await readRow('article'), skipped);
    await player.evaluate(() => history.back());
    await until(
      'article returns to the approved URL',
      async () => (await getHref()) === fixture.origin + fixture.articlePath,
    );
    await scroll(300);
    const resumed = await until('one same article Journal row resumed', async () => {
      const row = await readRow('article');
      return row?.progress !== skipped.progress && row;
    });
    assert.equal(resumed.id, article.id);
    assert.equal(resumed.dwellMs, skipped.dwellMs);

    await settings.bringToFront();
    await (await exactTrackedSiteControl(settings, scope)).click();
    await assertAuth(false);
    const retained = await read();
    assert.equal(retained.rows.length, 2);
    assert.deepEqual(retained.rules, []);
    await settings.bringToFront();
    await address.fill(scope);
    const regranted = await regrantAfterRevoke({
      page: settings,
      button: add,
      scope,
      consent,
      verifyActive: async () => {
        await assertAuth(true);
        await exactTrackedSiteControl(settings, scope);
      },
    });
    await player.bringToFront();
    await scroll(1000);
    await player.evaluate(() => new Promise((resolve) => setTimeout(resolve, 1200)));
    assert.deepEqual(await read(), retained);
    await settings.goto(options + '#journal');
    await settings
      .getByText(/^Audio, podcasts/)
      .first()
      .click();
    await settings.getByText(fixture.videoTitle + ' · video', { exact: true }).waitFor();
    await settings.getByText(fixture.articleTitle + ' · article', { exact: true }).waitFor();
    assert.deepEqual(await verify(settings), runtime);
    assert.equal(external.size, 0);
    assert(fixture.requests.every((r) => ['GET', 'HEAD'].includes(r.method)));
    const result = {
      schema: 1,
      status: 'PASS',
      scope: 'exact-windows-chrome-zip-local-structured-fallback',
      ...pack,
      browserVersion: app.installed.browserVersion,
      browserBinarySha256: app.installed.binarySha256,
      nativeDeny: true,
      nativeAllow: true,
      absentBeforeRule: true,
      videoObserved: true,
      articleObserved: true,
      wrongPageIgnored: true,
      videoGapNotCredited: true,
      articleGapNotCredited: true,
      revokedRuleRemoved: true,
      siteRegrant: regranted.decision,
      siteRegrantRoute: regranted.route,
      regrantDidNotRestoreRule: true,
      journalRows: 2,
      ordinaryHistoryRows: 0,
      queueRows: 0,
      deliveryReceipts: 0,
    };
    assertStructuredJournalReceipt(result);
    await fs.writeFile(
      path.join(evidence, 'windows-structured-journal.json'),
      JSON.stringify(result, null, 2) + '\n',
      { flag: 'wx' },
    );
  } finally {
    app.ctx.off('request', recordRequest);
    await settings.close().catch(() => {});
    await player.close().catch(() => {});
    await fixture.close();
  }
}

module.exports = { runStructuredJournal };
