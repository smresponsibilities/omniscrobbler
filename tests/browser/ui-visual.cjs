// Compare candidate and PR base in the same hosted runner, using fresh profiles.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const { PNG } = require('pngjs');
const { applyReviewedPair, review } = require('./ui-visual-review.cjs');

const tabs = [
  ['sites', 'Tracked sites'],
  ['history', 'History'],
  ['library', 'Library'],
  ['learning', 'Learning · local pilot'],
  ['journal', 'Private journal · manual pilot'],
  ['stats', 'Activity'],
  ['accounts', 'Accounts'],
  ['preferences', 'Appearance and page notifications'],
];
const maxRatio = 0.005;
const captureMethod = 'chromium-full-tile-v1';

async function capture(extension, out) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'omni-visual-'));
  let context;
  try {
    context = await chromium.launchPersistentContext(dir, {
      channel: 'chromium',
      headless: true,
      deviceScaleFactor: 1,
      locale: 'en-US',
      timezoneId: 'UTC',
      args: [
        '--disable-extensions-except=' + extension,
        '--load-extension=' + extension,
        // Repaint complete compositor tiles rather than reusing a fractional
        // rounded edge from the previous navigation. Both installed builds use
        // the same pinned Chromium and the original exact RGBA references.
        '--disable-partial-raster',
        '--no-proxy-server',
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      ],
    });
    await context.route(/^https?:\/\//, (route) => route.abort());
    const worker = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'));
    const url = 'chrome-extension://' + new URL(worker.url()).host;
    const page = await context.newPage();
    await page.goto(url + '/options.html#history');
    await page.getByText('No scrobbles yet.').waitFor();
    async function screenshot(name) {
      await page.evaluate(() => document.fonts.ready.then(() => true));
      const options = { fullPage: true, animations: 'disabled', caret: 'hide', scale: 'css' };
      let previous = await page.screenshot(options);
      for (let attempt = 0; attempt < 5; attempt++) {
        await page.waitForTimeout(200);
        const current = await page.screenshot(options);
        if (current.equals(previous)) {
          await fs.writeFile(path.join(out, name + '.png'), current);
          return;
        }
        previous = current;
      }
      await fs.writeFile(path.join(out, name + '.unstable.png'), previous);
      throw new Error('Unstable screenshot: ' + name);
    }
    for (const theme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      for (const width of [360, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        for (const [tab, heading] of tabs) {
          await page.goto(url + '/options.html#' + tab);
          await page.getByRole('heading', { name: heading, exact: true }).waitFor();
          if (tab === 'sites') {
            await page.getByText('Loading site access…').waitFor({ state: 'hidden' });
          } else if (tab === 'accounts') {
            await page.getByText('Loading accounts…').waitFor({ state: 'hidden' });
          } else if (tab === 'library') {
            await page.getByText('Loading library…').waitFor({ state: 'hidden' });
          } else if (tab === 'history') {
            await page.getByText('No scrobbles yet.').waitFor();
          } else if (tab === 'stats') {
            await page.getByText(/Nothing scrobbled yet/).waitFor();
          } else if (tab === 'preferences') {
            await page.getByLabel('Extension theme').selectOption('system');
          }
          await screenshot(theme + '-' + width + '-' + tab);
        }
      }
      await page.setViewportSize({ width: 376, height: 600 });
      await page.goto(url + '/popup.html');
      await page.getByRole('heading', { name: 'Start tracking' }).waitFor();
      await screenshot(theme + '-popup');
    }
  } finally {
    if (context) await context.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function main() {
  const [base, candidate, evidence] = process.argv.slice(2).map((arg) => path.resolve(arg));
  assert(base && candidate && evidence && base !== candidate);
  const baselineDir = path.join(evidence, 'base');
  const candidateDir = path.join(evidence, 'candidate');
  const diffDir = path.join(evidence, 'diff');
  for (const directory of [baselineDir, candidateDir, diffDir]) {
    await fs.mkdir(directory, { recursive: true });
  }
  await capture(base, baselineDir);
  await capture(candidate, candidateDir);
  const { default: pixelmatch } = await import(pathToFileURL(require.resolve('pixelmatch')).href);
  const names = (await fs.readdir(baselineDir)).filter((name) => name.endsWith('.png')).sort();
  const candidates = (await fs.readdir(candidateDir))
    .filter((name) => name.endsWith('.png'))
    .sort();
  assert.equal(names.length, 34);
  assert.deepEqual(candidates, names);
  const results = [];
  assert(
    Object.keys(review.screens).every((name) => names.includes(name)),
    'Missing reviewed screen',
  );
  for (const name of names) {
    const left = PNG.sync.read(await fs.readFile(path.join(baselineDir, name)));
    const right = PNG.sync.read(await fs.readFile(path.join(candidateDir, name)));
    if (left.width !== right.width || left.height !== right.height) {
      results.push(
        applyReviewedPair(
          {
            name,
            status: 'FAIL',
            reason: 'dimensions-changed',
            base: [left.width, left.height],
            candidate: [right.width, right.height],
          },
          left,
          right,
          process.env.VISUAL_BASE_SHA,
          review,
          captureMethod,
        ),
      );
      continue;
    }
    const diff = new PNG({ width: left.width, height: left.height });
    const count = pixelmatch(left.data, right.data, diff.data, left.width, left.height, {
      threshold: 0.1,
      includeAA: false,
    });
    const ratio = count / (left.width * left.height);
    results.push(
      applyReviewedPair(
        {
          name,
          count,
          ratio,
          status: ratio <= maxRatio ? 'PASS' : 'FAIL',
        },
        left,
        right,
        process.env.VISUAL_BASE_SHA,
        review,
        captureMethod,
      ),
    );
    if (count) await fs.writeFile(path.join(diffDir, name), PNG.sync.write(diff));
  }
  const report = {
    scope: 'same-run PR-base visual comparison',
    captureMethod,
    baseSha: process.env.VISUAL_BASE_SHA,
    candidateSha: process.env.VISUAL_CANDIDATE_SHA,
    maxRatio,
    results,
  };
  await fs.writeFile(path.join(evidence, 'visual-results.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
  assert(
    results.every((result) => result.status === 'PASS'),
    'Visual changes exceed budget',
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
