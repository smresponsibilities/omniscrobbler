import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  classifyReceipt,
  firefoxControlJourneys,
  firefoxJourneyReferences,
} from './ui-control-firefox.mjs';

test('a Firefox result must prove the requested journey, not another passing fixture', () => {
  const fixture = firefoxControlJourneys.find(({ name }) => name === 'history-retention');
  const match = 'PASS installed Firefox 162.0.2 history-retention: exact cutoff preserved receipts';
  const result = { status: 0, signal: null, stdout: match };
  assert.deepEqual(classifyReceipt(result, fixture), {
    browserVersion: '162.0.2',
    detail: 'history-retention: exact cutoff preserved receipts',
  });
  for (const unexpected of [
    { ...result, status: 1 },
    { ...result, signal: 'SIGKILL' },
    { ...result, error: new Error('timeout') },
    { ...result, stdout: '' },
    { ...result, stdout: 'PASS installed Firefox 162.0.2 release review: wrong route' },
    { ...result, stdout: match + '\n' + match },
    { ...result, stdout: 'RED lost rows\n' + match },
    { ...result, stdout: 'SKIP missing browser\n' + match },
  ]) {
    assert.equal(classifyReceipt(unexpected, fixture), null);
  }
  const backup = firefoxControlJourneys.find(({ name }) => name === 'multipart-backup-download');
  assert(
    classifyReceipt(
      { ...result, stdout: 'PASS Firefox 162.0.2: two native multipart downloads' },
      backup,
    ),
  );
  assert.equal(classifyReceipt(result, backup), null);
});

test('the installed Firefox map is unique, component-bound, and never substitutes unrelated UI coverage', () => {
  assert.equal(
    new Set(firefoxControlJourneys.map(({ name }) => name)).size,
    firefoxControlJourneys.length,
  );
  assert.equal(new Set(firefoxControlJourneys.flatMap(({ components }) => components)).size, 23);
  assert.deepEqual(firefoxJourneyReferences('src/entrypoints/options/WorkResume.svelte'), [
    'firefox:alternate-resume-cross-tab',
    'firefox:journal-progress-intent',
    'firefox:journal-progress-removal',
  ]);
  assert.deepEqual(firefoxJourneyReferences('src/entrypoints/options/Backup.svelte'), [
    'firefox:debug-log-privacy',
    'firefox:multipart-backup-download',
    'firefox:multipart-backup-rollback',
  ]);
  assert.deepEqual(firefoxJourneyReferences('src/entrypoints/options/SavedMatches.svelte'), [
    'firefox:saved-matches-cross-tab',
  ]);
  assert.deepEqual(firefoxJourneyReferences('src/entrypoints/options/CustomVideoWizard.svelte'), [
    'firefox:article-fence',
    'firefox:custom-audio',
    'firefox:audio-fallback',
  ]);
  assert.deepEqual(firefoxJourneyReferences('src/entrypoints/options/LongformActivity.svelte'), [
    'firefox:custom-audio',
    'firefox:audio-fallback',
  ]);
  assert.deepEqual(firefoxJourneyReferences('src/entrypoints/options/Sites.svelte'), [
    'firefox:custom-site-scope',
    'firefox:site-recovery-forget',
    'firefox:sites-first-use-reflow',
    'firefox:video-registration-drift',
  ]);
  assert.deepEqual(firefoxJourneyReferences('src/entrypoints/options/SitePolicies.svelte'), [
    'firefox:site-policy-cross-tab',
  ]);
  assert.deepEqual(firefoxJourneyReferences('src/entrypoints/options/Stats.svelte'), [
    'firefox:stats-read-state',
  ]);
  assert.deepEqual(firefoxJourneyReferences('src/entrypoints/options/Rules.svelte'), [
    'firefox:blocklist-cross-tab',
    'firefox:cleanup-rule-review',
    'firefox:thresholds-cross-tab',
  ]);
  assert.deepEqual(firefoxJourneyReferences('src/entrypoints/options/Journal.svelte'), [
    'firefox:journal-activity-undo',
    'firefox:journal-bulk-review',
    'firefox:journal-edition-review',
    'firefox:journal-relationship-review',
    'firefox:journal-session-review',
    'firefox:journal-work-form',
  ]);
  assert.deepEqual(firefoxJourneyReferences('src/entrypoints/options/Learning.svelte'), [
    'firefox:learning-delete-review',
    'firefox:learning-draft-recovery',
  ]);
  assert.deepEqual(firefoxJourneyReferences('src/entrypoints/options/Library.svelte'), [
    'firefox:library-history-retire',
    'firefox:library-private-delete-review',
    'firefox:library-private-edit',
  ]);
  assert.deepEqual(firefoxJourneyReferences('src/entrypoints/options/LibraryWorkLink.svelte'), [
    'firefox:library-link-review',
  ]);
  assert.deepEqual(firefoxJourneyReferences('src/entrypoints/options/MusicCapture.svelte'), [
    'firefox:music-clear-review',
  ]);
  assert.deepEqual(firefoxJourneyReferences('src/entrypoints/options/ManualHistoryForm.svelte'), [
    'firefox:manual-history',
    'firefox:manual-history-draft',
  ]);
  assert.deepEqual(firefoxJourneyReferences('src/entrypoints/options/History.svelte'), [
    'firefox:history-delete-claim',
    'firefox:history-edit-review',
    'firefox:history-query',
    'firefox:manual-history',
    'firefox:manual-history-draft',
  ]);
  assert.deepEqual(firefoxJourneyReferences('src/entrypoints/popup/App.svelte'), [
    'firefox:cancel-review',
    'firefox:sites-first-use-reflow',
  ]);
  assert.deepEqual(firefoxJourneyReferences('src/entrypoints/popup/PopupView.svelte'), [
    'firefox:cancel-review',
    'firefox:sites-first-use-reflow',
  ]);
});

test('the audio control accepts only its own completed Firefox executable receipt', () => {
  const fixture = firefoxControlJourneys.find(({ name }) => name === 'custom-audio');
  assert.equal(fixture.script, 'tests/browser/manga-release-firefox.py');
  assert.deepEqual(fixture.env, { E2_JOURNEY: 'custom-audio' });
  const output = 'PASS installed Firefox 162.0.2 custom-audio: native consent and Journal readback';
  assert.equal(classifyReceipt({ status: 0, stdout: output }, fixture)?.browserVersion, '162.0.2');
  for (const result of [
    { status: 1, stdout: output },
    { status: 0, stdout: output + '\nSKIP native audio sink unavailable' },
    { status: 0, stdout: output.replace('custom-audio:', 'article-fence:') },
    { status: 0, stdout: output.replace('162.0.2', 'unavailable') },
  ]) {
    assert.equal(classifyReceipt(result, fixture), null);
  }
});

test('the last-resort audio gate requires its distinct installed Firefox receipt', () => {
  const fixture = firefoxControlJourneys.find(({ name }) => name === 'audio-fallback');
  assert.deepEqual(fixture.env, { E2_JOURNEY: 'audio-fallback' });
  const output = 'PASS installed Firefox 162.0.2 audio-fallback: exact reviewed page only';
  assert.equal(classifyReceipt({ status: 0, stdout: output }, fixture)?.browserVersion, '162.0.2');
  assert.equal(
    classifyReceipt(
      { status: 0, stdout: output.replace('audio-fallback:', 'custom-audio:') },
      fixture,
    ),
    null,
  );
});
