import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inventory } from './omni-test.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const option = (name) => 'src/entrypoints/options/' + name + '.svelte';
const confirmation = 'src/entrypoints/popup/Confirm.svelte';
const manga = 'tests/browser/manga-release-firefox.py';
const backup = 'tests/browser/multipart-restore-firefox.py';

function installed(name, components, receiptLabel = name + ':') {
  return { name, components, script: manga, env: { E2_JOURNEY: name }, receiptLabel };
}

export const firefoxControlJourneys = [
  installed('alternate-resume-cross-tab', [option('WorkResume')]),
  installed('article-fence', [option('CustomVideoWizard')]),
  installed('blocklist-cross-tab', [option('Rules')]),
  installed('cleanup-rule-review', [option('Rules')]),
  installed('cancel-review', [
    'src/entrypoints/popup/App.svelte',
    'src/entrypoints/popup/PopupView.svelte',
  ]),
  installed('confirmation-review', [confirmation]),
  installed('debug-log-privacy', [option('Backup')]),
  installed('episode-conflict', [confirmation], 'episode-conflict recovery:'),
  installed('episode-delivery-preview', [option('EpisodeReviewPreview'), confirmation]),
  installed('history-delete-claim', [option('History')]),
  installed('history-destination-retry', [option('HistoryRetryReview')]),
  installed('history-edit-review', [option('History')]),
  installed('history-query', [option('History')]),
  installed('history-retention', [option('LocalHistoryRetention'), option('Preferences')]),
  installed('journal-activity-undo', [option('Journal')]),
  installed('journal-bulk-review', [option('Journal')]),
  installed('journal-edition-review', [option('Journal')]),
  installed('journal-progress-intent', [option('WorkResume')]),
  installed('journal-progress-removal', [option('WorkResume')]),
  installed('journal-relationship-review', [option('Journal')]),
  installed('journal-session-review', [option('Journal')]),
  installed('journal-work-form', [option('Journal')]),
  installed('learning-delete-review', [option('Learning')]),
  installed('learning-draft-recovery', [option('Learning')]),
  installed('library-history-retire', [option('Library')]),
  installed('library-link-review', [option('LibraryWorkLink')]),
  installed('library-private-delete-review', [option('Library')]),
  installed('library-private-edit', [option('Library')]),
  installed('manga-release-review', [confirmation], 'release review:'),
  installed('manual-history', [option('ManualHistoryForm'), option('History')]),
  installed('manual-history-draft', [option('ManualHistoryForm'), option('History')]),
  installed('music-clear-review', [option('MusicCapture')]),
  installed('popup-lookup-policy', [confirmation]),
  {
    name: 'multipart-backup-download',
    components: [option('Backup')],
    script: backup,
    env: { CHECK_REPEATED_BACKUP_DOWNLOAD: '1' },
    receiptLabel: 'two native multipart downloads',
  },
  {
    name: 'multipart-backup-rollback',
    components: [option('Backup')],
    script: backup,
    env: {},
    receiptLabel: 'reversed picker order, verify-only, real process crash before commit',
  },
  installed('custom-audio', [option('CustomVideoWizard'), option('LongformActivity')]),
  installed('audio-fallback', [option('CustomVideoWizard'), option('LongformActivity')]),
  installed('custom-site-scope', [option('Sites')]),
  installed('saved-matches-cross-tab', [option('SavedMatches')]),
  installed('site-policy-cross-tab', [option('SitePolicies')]),
  installed('site-recovery-forget', [option('Sites')]),
  installed('sites-first-use-reflow', [
    option('Sites'),
    'src/entrypoints/popup/App.svelte',
    'src/entrypoints/popup/PopupView.svelte',
  ]),
  installed('stats-read-state', [option('Stats')]),
  installed('thresholds-cross-tab', [option('Rules')]),
  installed('video-registration-drift', [option('Sites')]),
];

export function firefoxJourneyReferences(path) {
  return firefoxControlJourneys
    .filter(({ components }) => components.includes(path))
    .map(({ name }) => 'firefox:' + name);
}

export function classifyReceipt(result, journey) {
  if (result.error || result.signal || result.status !== 0) return null;
  const lines = (result.stdout ?? '').trim().split(/\r?\n/);
  const passes = lines
    .map((line) => /^(?:PASS installed Firefox ([\d.]+) |PASS Firefox ([\d.]+): )(.+)$/.exec(line))
    .filter(Boolean);
  if (lines.some((line) => /^(RED|SKIP)\b/.test(line)) || passes.length !== 1) return null;
  const [, installedVersion, otherVersion, message] = passes[0];
  if (!message.startsWith(journey.receiptLabel)) return null;
  return { browserVersion: installedVersion ?? otherVersion, detail: message };
}

function git(...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
}

function packageProof(directory, stampFile, expectedDigest, sha) {
  assert(stampFile || expectedDigest, 'Supply a build stamp or exact release member digest.');
  const files = inventory(directory);
  const digest = createHash('sha256').update(JSON.stringify(files)).digest('hex');
  if (stampFile) {
    const stamp = JSON.parse(readFileSync(stampFile, 'utf8'));
    assert.equal(stamp.target, 'firefox');
    assert.equal(stamp.sha, sha, 'Build stamp must name this source checkout.');
    assert.equal(stamp.digest, digest, 'Firefox build stamp digest mismatch.');
    assert.deepEqual(stamp.files, files, 'Firefox build stamp file inventory mismatch.');
  }
  if (expectedDigest)
    assert.equal(digest, expectedDigest, 'Firefox release member digest mismatch.');
  const manifest = JSON.parse(readFileSync(join(directory, 'manifest.json'), 'utf8'));
  assert.equal(manifest.browser_specific_settings?.gecko?.id, 'omniscrobbler@shivammahajan.com');
  return { digest, files: files.length, version: manifest.version };
}

function main() {
  const reportPath = process.env.E2_FIREFOX_CONTROLS_REPORT;
  assert(reportPath, 'Set E2_FIREFOX_CONTROLS_REPORT to a new report path.');
  const source = git('rev-parse', 'HEAD');
  const tree = git('rev-parse', 'HEAD^{tree}');
  assert.equal(git('status', '--porcelain'), '', 'Use a clean, isolated source checkout.');
  const cwd = resolve(process.env.E2_FIREFOX_PACKAGE_ROOT ?? root);
  const packageDir = join(cwd, '.output/firefox-mv3');
  const proofArgs = [
    packageDir,
    process.env.E2_BUILD_STAMP,
    process.env.E2_FIREFOX_PAYLOAD_SHA256,
    source,
  ];
  const payload = packageProof(...proofArgs);
  // Include only runtime settings the disposable browser fixtures need.
  const base = Object.fromEntries(
    ['PATH', 'HOME', 'TMPDIR', 'FIREFOX_BINARY', 'GECKODRIVER']
      .filter((key) => process.env[key])
      .map((key) => [key, process.env[key]]),
  );
  const results = firefoxControlJourneys.map((journey) => {
    const started = Date.now();
    const run = spawnSync(process.env.E2_PYTHON ?? 'python3', [join(root, journey.script)], {
      cwd,
      env: {
        ...base,
        PYTHONDONTWRITEBYTECODE: '1',
        PYTHONUNBUFFERED: '1',
        MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1',
        SE_AVOID_STATS: 'true',
        NO_PROXY: '127.0.0.1,localhost',
        no_proxy: '127.0.0.1,localhost',
        ...journey.env,
      },
      encoding: 'utf8',
      timeout: 100_000,
      maxBuffer: 1_048_576,
    });
    const receipt = classifyReceipt(run, journey);
    const status = receipt ? 'PASS' : 'FAIL';
    console.log(status, journey.name, receipt?.detail ?? (run.error?.message || run.stderr));
    return {
      name: journey.name,
      status,
      durationMs: Date.now() - started,
      ...(receipt ?? { exitCode: run.status, signal: run.signal }),
    };
  });
  assert.deepEqual(packageProof(...proofArgs), payload, 'Firefox package changed during the run.');
  assert.equal(git('rev-parse', 'HEAD'), source, 'Source commit changed during the run.');
  assert.equal(git('status', '--porcelain'), '', 'Source checkout changed during the run.');
  const passed = results.every((result) => result.status === 'PASS');
  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(
    reportPath,
    JSON.stringify(
      {
        schema: 1,
        scope: 'installed-firefox-synthetic-controls',
        source,
        tree,
        payload,
        passed,
        results,
      },
      null,
      2,
    ) + '\n',
    { flag: 'wx' },
  );
  console.log(
    'Firefox installed controls:',
    results.filter(({ status }) => status === 'PASS').length + '/' + results.length,
  );
  if (!passed) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
