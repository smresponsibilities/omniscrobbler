const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const path = require('node:path');
const { exactTrackedSiteControl, regrantAfterRevoke } = require('./windows-native-consent.cjs');

const title = 'Local fallback fixture';
const item = '/reviewed-audio';
const scope = 'http://127.0.0.1/*';
const inactive = { granted: false, registered: false, intent: false };
const active = { granted: true, registered: true, intent: true };

// A synthetic 55-second PCM signal. No codecs, OS media or Internet downloads.
function fixtureTone() {
  const rate = 8000;
  const samples = 55 * rate;
  const bytes = Buffer.alloc(44 + samples * 2);
  bytes.write('RIFF', 0);
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(rate, 24);
  bytes.writeUInt32LE(rate * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) {
    bytes.writeInt16LE(Math.round(4096 * Math.sin((2 * Math.PI * 440 * i) / rate)), 44 + 2 * i);
  }
  return bytes;
}

async function startAudioFixture() {
  const tone = fixtureTone();
  const html = Buffer.from(`<!doctype html><html><head><title>${title}</title></head>
    <body><h1>${title}</h1><audio id="tone" controls preload="auto" src="/tone.wav"></audio>
    <button id="play">Play fixture audio</button><button id="pause">Pause fixture audio</button>
    <script>
      window.fixtureInstance = crypto.randomUUID();
      document.querySelector('#play').onclick = () => document.querySelector('#tone').play();
      document.querySelector('#pause').onclick = () => document.querySelector('#tone').pause();
    </script></body></html>`);
  const server = createServer((req, res) => {
    if (req.method !== 'GET') {
      res.writeHead(405).end();
      return;
    }
    const request = new URL(req.url, 'http://127.0.0.1');
    if (request.pathname === item) {
      res
        .writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Length': html.length,
          'Cache-Control': 'no-store',
        })
        .end(html);
      return;
    }
    if (request.pathname !== '/tone.wav') {
      res.writeHead(404).end();
      return;
    }
    const range = req.headers.range;
    let first = 0;
    let last = tone.length - 1;
    if (range) {
      const match = /^bytes=(\d+)-(\d*)$/.exec(range);
      first = match ? Number(match[1]) : -1;
      last = match?.[2] ? Math.min(Number(match[2]), last) : last;
      if (!Number.isSafeInteger(first) || first < 0 || first > last) {
        res.writeHead(416, { 'Content-Range': 'bytes */' + tone.length }).end();
        return;
      }
    }
    res
      .writeHead(range ? 206 : 200, {
        'Content-Type': 'audio/wav',
        'Content-Length': last - first + 1,
        'Accept-Ranges': 'bytes',
        ...(range ? { 'Content-Range': `bytes ${first}-${last}/${tone.length}` } : {}),
        'Cache-Control': 'no-store',
      })
      .end(tone.subarray(first, last + 1));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  return {
    origin,
    url: origin + item,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      }),
  };
}

function assertPackageProof(pack, stamp, expectedSha) {
  assert.match(expectedSha, /^[a-f0-9]{40}$/);
  assert.equal(stamp.schema, 1);
  assert.equal(stamp.target, 'chrome');
  assert.equal(stamp.sha, expectedSha);
  assert.match(stamp.digest, /^[a-f0-9]{64}$/);
  assert(Array.isArray(stamp.files) && stamp.files.length > 0);
  assert.deepEqual(pack, {
    sha: expectedSha,
    archiveSha256: pack.archiveSha256,
    memberDigest: stamp.digest,
    members: stamp.files.length,
    extensionVersion: stamp.version,
  });
  assert.match(pack.archiveSha256, /^[a-f0-9]{64}$/);
}

async function runAudioFallback({ app, consent, verify, until, pack, evidence }) {
  assert.equal(consent.kind, 'native', 'Require real Windows Chrome permission interaction');
  assert.equal(app.installed?.engine, 'windows-powershell-sta');
  const fixture = await startAudioFixture();
  const settings = await app.ctx.newPage();
  const player = await app.ctx.newPage();
  let phase = 'startup';
  const unexpected = new Set();
  const recordRequest = (request) => {
    const url = new URL(request.url());
    if (['http:', 'https:'].includes(url.protocol) && url.origin !== fixture.origin)
      unexpected.add(request.resourceType());
  };
  app.ctx.on('request', recordRequest);
  try {
    const options = app.url + '/options.html';
    await settings.goto(options + '#sites');
    const runtime = await verify(settings);
    assert.equal(runtime.sha, pack.sha);
    assert.equal(runtime.digest, pack.memberDigest);
    assert.equal(runtime.files, pack.members);
    const website = settings.getByRole('textbox', { name: 'Website address' });
    await website.waitFor();
    await settings.getByText('Loading site access…', { exact: true }).waitFor({ state: 'hidden' });
    const add = settings.getByRole('button', { name: 'Add site', exact: true });
    const manage = settings.getByRole('button', { name: 'Manage tracked sites (1)', exact: true });
    const readSite = () =>
      settings.evaluate(
        async (p) => ({
          granted: await chrome.permissions.contains({ origins: [p] }),
          registered: (await chrome.scripting.getRegisteredContentScripts()).some(
            (s) => s.id === p,
          ),
          intent: (
            (await chrome.storage.local.get('trackedSiteIntent')).trackedSiteIntent ?? []
          ).includes(p),
        }),
        scope,
      );
    const checkSite = (want) =>
      until(
        'authoritative permission + registration + intent',
        async () => JSON.stringify(await readSite()) === JSON.stringify(want),
      );
    const snapshot = () =>
      settings.evaluate(async () => {
        const data = await chrome.storage.local.get([
          'longform:v1',
          'custom-video:v1',
          'queue',
          'history',
          'music-capture:v1',
        ]);
        const dbName = 'omniscrobbler-ledger';
        const counts = (await indexedDB.databases()).some((db) => db.name === dbName)
          ? await new Promise((resolve, reject) => {
              const request = indexedDB.open(dbName);
              request.onerror = () => reject(request.error);
              request.onsuccess = () => {
                const db = request.result;
                const names = ['events', 'queue', 'receipts'];
                const tx = db.transaction(names);
                const reads = names.map((name) => tx.objectStore(name).count());
                tx.oncomplete = () => {
                  db.close();
                  resolve(reads.map((read) => read.result));
                };
                tx.onabort = () => {
                  db.close();
                  reject(tx.error);
                };
              };
            })
          : [0, 0, 0];
        return {
          counts,
          rows: data['longform:v1'] ?? [],
          kinds: (data['custom-video:v1'] ?? []).map((rule) => rule.kind),
          history: (data.history ?? []).length,
          queue: (data.queue ?? []).length,
          music: Boolean(data['music-capture:v1']),
        };
      });
    const localOnly = async () => {
      const s = await snapshot();
      assert.deepEqual(s.counts, [0, 0, 0], 'Ordinary capture, queue or receipt leaked');
      assert.equal(s.history, 0);
      assert.equal(s.queue, 0);
      assert.equal(s.music, false);
      return s;
    };
    await checkSite(inactive);
    await player.goto(options + '#history');
    const tabId = await player.evaluate(async () => (await chrome.tabs.getCurrent()).id);
    assert(Number.isInteger(tabId));
    const page = await player.goto(fixture.url);
    assert.equal(page?.status(), 200);
    assert.equal(player.url(), fixture.url);
    const witness = await player.evaluate(() => window.fixtureInstance);
    assert.match(witness, /^[0-9a-f-]{36}$/);
    const play = async () => {
      await player.bringToFront();
      await player.getByRole('button', { name: 'Play fixture audio' }).click();
      await until(
        'signed Chrome reports a focused, audible fixture tab',
        async () =>
          (await player.evaluate(() => {
            const audio = document.querySelector('#tone');
            return (
              document.hasFocus() && !audio.paused && audio.currentTime > 0 && audio.readyState >= 3
            );
          })) &&
          (await settings.evaluate(async (id) => {
            const tab = await chrome.tabs.get(id);
            return tab.active && tab.audible && !tab.incognito && !tab.mutedInfo?.muted;
          }, tabId)),
      );
      await player.evaluate(() => window.dispatchEvent(new Event('scroll')));
    };
    const advance = async (seconds) => {
      const start = await player.evaluate(() => document.querySelector('#tone').currentTime);
      await until('native PCM timeline advances', () =>
        player.evaluate((end) => {
          const audio = document.querySelector('#tone');
          return !audio.paused && audio.currentTime > end;
        }, start + seconds),
      );
      await player.evaluate(() => window.dispatchEvent(new Event('scroll')));
    };
    const pause = () => player.getByRole('button', { name: 'Pause fixture audio' }).click();
    const grant = async (decision) => {
      await settings.bringToFront();
      await website.fill(scope);
      return consent.choose(settings, () => add.click(), decision);
    };

    phase = 'native-deny';
    const denied = await grant('deny');
    await settings.getByText('Permission denied for that site.', { exact: true }).waitFor();
    await checkSite(inactive);
    await play();
    await advance(2);
    assert.equal((await localOnly()).rows.length, 0, 'Denied site must not capture');
    await pause();

    phase = 'native-allow-without-fallback';
    const allowed = await grant('allow');
    await manage.waitFor();
    await checkSite(active);
    await play();
    await advance(2);
    const beforeRule = await localOnly();
    assert.deepEqual(beforeRule.rows, []);
    assert.deepEqual(beforeRule.kinds, []);
    await pause();

    phase = 'review-and-save';
    await settings.bringToFront();
    const summary = settings.getByText('Custom video / reader connector wizard', { exact: true });
    await summary.click();
    const wizard = settings.locator('details').filter({ has: summary });
    await wizard.getByLabel('Site origin', { exact: true }).fill(fixture.origin);
    await wizard.getByLabel('Page path pattern', { exact: true }).fill(item);
    // getByLabel includes descendant <option> text from this wrapping label.
    const media = wizard.getByRole('combobox', { name: 'Media type', exact: true });
    await media.selectOption({ value: 'audio-fallback', label: 'Audio fallback (Journal only)' });
    assert.equal(await media.inputValue(), 'audio-fallback');
    const preview = wizard.getByRole('button', { name: 'Preview on open tab', exact: true });
    const save = wizard.getByRole('button', { name: 'Save custom connector', exact: true });
    assert(await save.isDisabled());
    await player.evaluate(() => {
      const extra = document.createElement('audio');
      extra.id = 'extra';
      document.body.append(extra);
    });
    await preview.click();
    await wizard.getByText(/Audio fallback needs one heading and one loaded/).waitFor();
    assert(await save.isDisabled(), 'Ambiguous preview must not authorize a fallback');
    await player.evaluate(() => document.querySelector('#extra').remove());
    await preview.click();
    await wizard.getByText(title, { exact: true }).waitFor();
    await save.click();
    await wizard.getByText(/Local-only connector saved/).waitFor();
    assert.deepEqual((await localOnly()).kinds, ['audio-fallback']);

    phase = 'built-in-precedence-and-capture';
    await player.evaluate(() => {
      const reader = document.createElement('div');
      reader.id = 'reader-claim';
      for (let i = 0; i < 3; i++) reader.append(document.createElement('p'));
      document.body.append(reader);
    });
    await play();
    await advance(2);
    assert.equal((await localOnly()).rows.length, 0, 'Built-in reading precedence was ignored');
    await player.evaluate(() => {
      document.querySelector('#reader-claim').remove();
      window.dispatchEvent(new Event('scroll'));
    });
    const recorded = await until('one local Journal row from foreground audio', async () => {
      const { rows } = await localOnly();
      return rows.length === 1 && rows[0].position > 0 ? rows[0] : null;
    });
    assert.equal(recorded.title, title);
    assert.equal(recorded.category, 'audio');
    assert.equal(recorded.url, fixture.url);
    assert.equal(await player.evaluate(() => window.fixtureInstance), witness);

    phase = 'query-revoke-regrant';
    await player.evaluate(() => history.pushState(null, '', '?fixture=excluded'));
    const excluded = (await localOnly()).rows;
    await advance(3);
    assert.deepEqual((await localOnly()).rows, excluded);
    await settings.bringToFront();
    await (await exactTrackedSiteControl(settings, scope)).click();
    await checkSite(inactive);
    assert.deepEqual((await localOnly()).kinds, []);
    await player.goto(fixture.url);
    await play();
    await advance(2);
    assert.deepEqual((await localOnly()).rows, excluded);
    await settings.bringToFront();
    await website.fill(scope);
    const regranted = await regrantAfterRevoke({
      page: settings,
      button: add,
      scope,
      consent,
      verifyActive: async () => {
        await checkSite(active);
        await exactTrackedSiteControl(settings, scope);
      },
    });
    await play();
    await advance(2);
    const final = await localOnly();
    assert.deepEqual(final.rows, excluded);
    assert.deepEqual(final.kinds, []);
    await settings.goto(options + '#journal');
    const journal = settings.getByText(/^Audio, podcasts/).first();
    await journal.click();
    await settings.getByText(title + ' · audio', { exact: true }).waitFor();

    phase = 'exact-receipt';
    const after = await verify(settings);
    assert.deepEqual(after, runtime);
    assert.equal(unexpected.size, 0, 'Unexpected HTTP origin attempted');
    await fs.writeFile(
      path.join(evidence, 'windows-audio-fallback.json'),
      JSON.stringify(
        {
          schema: 1,
          status: 'PASS',
          scope: 'exact-zip-windows-native-audio-fallback',
          ...pack,
          browserVersion: app.installed.browserVersion,
          browserBinarySha256: app.installed.binarySha256,
          nativeDenial: denied.decision,
          nativeAllow: allowed.decision,
          siteRegrant: regranted.decision,
          siteRegrantRoute: regranted.route,
          absentBeforeFallbackOptIn: true,
          ambiguousPreviewDenied: true,
          builtInConnectorNotOverridden: true,
          sameOpenDocumentCaptured: true,
          unapprovedQueryExcluded: true,
          nativeRevokeErasedFallbackRule: true,
          regrantDidNotAuthorizeFallback: true,
          journalRows: 1,
          ordinaryHistoryRows: 0,
          queueRows: 0,
          deliveryReceipts: 0,
          externalHttpOrigins: 0,
        },
        null,
        2,
      ) + '\n',
      { flag: 'wx' },
    );
  } catch (error) {
    console.error('Windows audio fallback failed phase:', phase);
    throw error;
  } finally {
    app.ctx.off('request', recordRequest);
    await settings.close().catch(() => {});
    await player.close().catch(() => {});
    await fixture.close();
  }
}

module.exports = { assertPackageProof, fixtureTone, startAudioFixture, runAudioFallback };
