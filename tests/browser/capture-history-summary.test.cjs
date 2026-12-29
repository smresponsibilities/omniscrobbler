const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { test } = require('node:test');

const workflow = readFileSync(
  resolve(__dirname, '../../.github/workflows/capture-history.yml'),
  'utf8',
);
const summaryStep = workflow.match(
  /      - name: Summarize statuses and scope\n[\s\S]*?        run: \|\n([\s\S]+?)\n      - uses:/,
);
assert(summaryStep, 'Cannot find the actual CI summary command');
const sha = 'a'.repeat(40);
const command =
  "git() { printf '%s\\n' '" +
  sha +
  "'; }\n" +
  summaryStep[1]
    .split('\n')
    .map((line) => line.slice(10))
    .join('\n');
const source = 'http://127.0.0.1:18765/deliver';
const pattern = 'http://127.0.0.1/*';
const stagedProof = {
  sha,
  archiveSha256: 'b'.repeat(64),
  memberDigest: 'c'.repeat(64),
  members: 16,
  extensionVersion: '1.0.0',
};
const recovery = {
  ...stagedProof,
  browserVersion: '149.0.7797.23',
  runtimeRestarted: true,
  sameExtension: true,
  revokedRecordLocal: true,
  independentlyAuthorizedQueueRows: 1,
  priorHistoryUnchanged: true,
  deliveryAttempts: 0,
  receipts: 0,
};
const fixture = {
  revokedRecovery: recovery,
  schema: 1,
  engine: 'chromium',
  buildSha: sha,
  status: 'PASS',
  scope: 'deterministic-loopback',
  phase: 'revocation',
  minimumDurationSeconds: 60,
  source,
  retainedLocalEntries: 1,
  queueRows: 0,
  deliveryReceipts: 0,
  visuals: ['light', 'dark'].map((colorScheme) => ({ colorScheme, fits: true, serious: [] })),
  playback: {
    document: source,
    eventSource: source,
    registration: { id: pattern, matches: [pattern], js: ['content-scripts/scrobbler.js'] },
    requestedAt: 100,
    observedAt: 300,
    createdAt: 120,
    capturedAt: 240,
    paused: false,
  },
};
const mdnSource = 'https://mdn.github.io/learning-area/javascript/apis/video-audio/finished/';
const mdnPattern = 'https://mdn.github.io/*';
const mdnUnavailable = {
  schema: 1,
  engine: 'chromium',
  buildSha: sha,
  status: 'UNAVAILABLE',
  scope: 'public-mdn-unmodified-demo',
  phase: 'source-playback',
  source: mdnSource,
  reason: 'navigation-unavailable',
  minimumDurationSeconds: 60,
};
const mdnPass = {
  ...fixture,
  scope: 'public-mdn-unmodified-demo',
  source: mdnSource,
  publicMedia: {
    url: mdnSource + 'video/sintel-short.webm',
    durationSeconds: 120,
    advancedSeconds: 11,
  },
  playback: {
    ...fixture.playback,
    document: mdnSource,
    eventSource: mdnSource,
    registration: { id: mdnPattern, matches: [mdnPattern], js: ['content-scripts/scrobbler.js'] },
  },
};
const publicUnavailable = {
  schema: 1,
  engine: 'chromium',
  buildSha: sha,
  status: 'UNAVAILABLE',
  scope: 'public-w3c-unmodified-demo',
  phase: 'source-playback',
  reason: 'navigation-unavailable',
  minimumDurationSeconds: 30,
};

function summarize(t, receipts, engine = 'chromium', archive = stagedProof) {
  const cwd = mkdtempSync(join(tmpdir(), 'omni-receipt-summary-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const scripts = join(cwd, 'tests/browser');
  mkdirSync(scripts, { recursive: true });
  copyFileSync(
    join(__dirname, 'capture-history-proof.cjs'),
    join(scripts, 'capture-history-proof.cjs'),
  );
  const lanes = engine === 'chromium' ? { mdn: mdnUnavailable, ...receipts } : receipts;
  copyFileSync(
    join(__dirname, 'capture-history-public.cjs'),
    join(scripts, 'capture-history-public.cjs'),
  );
  for (const [lane, receipt] of Object.entries(lanes)) {
    const directory = join(cwd, '.output/omni-test/evidence', 'capture-' + lane);
    mkdirSync(directory, { recursive: true });
    writeFileSync(
      join(directory, 'capture-history.json'),
      typeof receipt === 'string' ? receipt : JSON.stringify(receipt),
    );
  }
  if (engine === 'chromium' && archive) {
    writeFileSync(
      join(cwd, '.output/omni-test/evidence/capture-fixture/chromium-package.json'),
      JSON.stringify(archive),
    );
  }
  const summary = join(cwd, 'summary.md');
  const shell = spawnSync('bash', ['-c', command], {
    cwd,
    env: { ...process.env, ENGINE: engine, GITHUB_STEP_SUMMARY: summary },
    encoding: 'utf8',
  });
  assert.ifError(shell.error);
  return { status: shell.status, text: readFileSync(summary, 'utf8') };
}

test('valid offline and pre-playback public outage retain distinct statuses', (t) => {
  const result = summarize(t, { fixture, public: publicUnavailable });
  assert.equal(result.status, 0);
  assert.match(result.text, /deterministic-loopback\*\*: PASS/);
  assert.match(result.text, /public-w3c-unmodified-demo\*\*: UNAVAILABLE/);
});

test('Firefox reports only its required fixture lane', (t) => {
  const result = summarize(t, { fixture: { ...fixture, engine: 'firefox' } }, 'firefox');
  assert.equal(result.status, 0);
  assert.match(result.text, /firefox \/ deterministic-loopback\*\*: PASS/);
  assert.doesNotMatch(result.text, /public-(?:w3c|mdn)/);
});

for (const [name, value] of [
  ['truncated', '{"schema":1,'],
  ['empty', ''],
  ['duplicate', JSON.stringify(fixture) + '\n' + JSON.stringify(fixture)],
]) {
  test(name + ' receipt stays red and does not hide the other lane', (t) => {
    const result = summarize(t, { fixture: value, public: publicUnavailable });
    assert.equal(result.status, 1);
    assert.equal((result.text.match(/fixture\*\*: FAIL/g) || []).length, 1);
    assert.match(result.text, /expected one JSON receipt/);
    assert.match(result.text, /public-w3c-unmodified-demo\*\*: UNAVAILABLE/);
  });
}

for (const bad of [
  { ...publicUnavailable, phase: 'installed-history-ui' },
  { ...publicUnavailable, playback: fixture.playback },
  { ...publicUnavailable, phase: 'installed-history-ui', status: 'FAIL' },
]) {
  test(
    'rejects inconsistent or failed public product evidence ' +
      JSON.stringify({
        phase: bad.phase,
        status: bad.status,
        hasPlayback: Boolean(bad.playback),
      }),
    (t) => {
      const result = summarize(t, { fixture, public: bad });
      assert.equal(result.status, 1);
      assert.match(result.text, /deterministic-loopback\*\*: PASS/);
      assert.match(result.text, /public\*\*: FAIL/);
      assert.doesNotMatch(result.text, /public-w3c-unmodified-demo\*\*: UNAVAILABLE/);
    },
  );
}

test('Mozilla pass is independent of the W3C pre-playback outage', (t) => {
  const result = summarize(t, { fixture, public: publicUnavailable, mdn: mdnPass });
  assert.equal(result.status, 0);
  assert.match(result.text, /public-w3c-unmodified-demo\*\*: UNAVAILABLE/);
  assert.match(result.text, /public-mdn-unmodified-demo\*\*: PASS/);
});

test('Mozilla never runs in place of W3C and reports its own pre-playback outage', (t) => {
  const result = summarize(t, { fixture, public: publicUnavailable });
  assert.equal(result.status, 0);
  assert.match(result.text, /public-w3c-unmodified-demo\*\*: UNAVAILABLE/);
  assert.match(result.text, /public-mdn-unmodified-demo\*\*: UNAVAILABLE/);
});

for (const [name, mdn] of [
  ['spoofed page', { ...mdnUnavailable, source: mdnSource + 'other' }],
  [
    'cross-origin media',
    {
      ...mdnPass,
      publicMedia: { ...mdnPass.publicMedia, url: 'https://example.org/sintel-short.webm' },
    },
  ],
  [
    'below default threshold',
    { ...mdnPass, publicMedia: { ...mdnPass.publicMedia, durationSeconds: 52 } },
  ],
  ['late unavailability', { ...mdnUnavailable, publicMedia: mdnPass.publicMedia }],
  ['product failure', { ...mdnUnavailable, status: 'FAIL', phase: 'local-history' }],
]) {
  test('Mozilla ' + name + ' stays red without hiding W3C', (t) => {
    const result = summarize(t, { fixture, public: publicUnavailable, mdn });
    assert.equal(result.status, 1);
    assert.match(result.text, /mdn\*\*: FAIL/);
    assert.match(result.text, /public-w3c-unmodified-demo\*\*: UNAVAILABLE/);
  });
}

test('the Chromium offline success needs separately staged ZIP proof', (t) => {
  const result = summarize(t, { fixture, public: publicUnavailable }, 'chromium', null);
  assert.equal(result.status, 1);
  assert.match(result.text, /missing Chromium ZIP proof/);
});
for (const [name, revokedRecovery] of [
  ['missing', undefined],
  ['different archive', { ...recovery, archiveSha256: 'd'.repeat(64) }],
  ['different members', { ...recovery, memberDigest: 'f'.repeat(64) }],
  ['no cold restart', { ...recovery, runtimeRestarted: false }],
  ['revoked row queued', { ...recovery, revokedRecordLocal: false }],
  ['no permitted control', { ...recovery, independentlyAuthorizedQueueRows: 0 }],
  ['delivery attempted', { ...recovery, deliveryAttempts: 1 }],
]) {
  test(name + ' cannot certify Chromium recovery', (t) => {
    const result = summarize(t, {
      fixture: { ...fixture, revokedRecovery },
      public: publicUnavailable,
    });
    assert.equal(result.status, 1);
    assert.match(result.text, /chromium \/ fixture\*\*: FAIL/);
    assert.match(result.text, /public-w3c-unmodified-demo\*\*: UNAVAILABLE/);
  });
}
