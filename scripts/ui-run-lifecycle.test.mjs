import assert from 'node:assert/strict';
import test from 'node:test';
import lifecycle from '../tests/browser/ui-run-lifecycle.cjs';

const { createUiCaseRunner, finishWithoutMasking, removeFixtureProfile, uiExecutionLane } =
  lifecycle;

test('Windows general UI and signed desktop prompt cannot share a browser lane', () => {
  assert.deepEqual(uiExecutionLane('ui', 'win32'), {
    generalUi: true,
    nativeConsent: false,
    fixtureConsent: false,
  });
  assert.deepEqual(uiExecutionLane('windows-native-popup', 'win32'), {
    generalUi: false,
    nativeConsent: true,
    fixtureConsent: false,
  });
  for (const platform of ['linux', 'darwin']) {
    assert.deepEqual(uiExecutionLane('ui', platform), {
      generalUi: true,
      nativeConsent: false,
      fixtureConsent: true,
    });
    assert.throws(() => uiExecutionLane('windows-native-popup', platform), /requires Windows/);
  }
  assert.throws(() => uiExecutionLane('native-popup-typo', 'win32'), /Unknown acceptance lane/);
});

test('loss retains the first executing failure and marks downstream tests not run', async () => {
  const runner = createUiCaseRunner({
    log() {},
    now: () => 1,
    captureFailure: async () => assert.fail('do not take a screenshot with a dead browser'),
  });
  await runner.check('first', async () => {});
  await runner.check('podcast', async () => {
    runner.observeLoss('context-closed');
    runner.observeLoss('browser-disconnected');
    throw new Error('page closed in the middle of playback');
  });
  let ran = false;
  await runner.check('dependent import', async () => {
    ran = true;
  });
  assert.equal(ran, false);
  assert.deepEqual(
    runner.results.map((row) => row.status),
    ['PASS', 'FAIL', 'NOT RUN'],
  );
  assert.equal(runner.results[1].runtimeFailure, 'context-closed');
  assert.equal(runner.results[2].blockedBy, 'podcast');
  assert.throws(runner.assertComplete, /first UI failure: podcast.*page closed/i);
});

test('continue independent cases after an assertion, then record runtime death separately', async () => {
  const runner = createUiCaseRunner({ log() {} });
  await runner.check('layout', async () => {
    throw new Error('misplaced label');
  });
  await runner.check('other layout', async () => {});
  runner.observeLoss('page-crashed');
  await runner.check('capture', async () => assert.fail('should not execute'));
  await runner.check('History', async () => assert.fail('should not execute'));
  assert.deepEqual(
    runner.results.map((row) => row.status),
    ['FAIL', 'PASS', 'FAIL', 'NOT RUN'],
  );
  assert.equal(runner.results.at(-1).blockedBy, 'capture');
  assert.throws(runner.assertComplete, /first UI failure: layout.*misplaced label/i);
});

test('trace/profile errors do not mask the actual test failure, and never leak profile paths', async () => {
  const expected = new Error('first native closure');
  const logs = [];
  const brokenProfile = Object.assign(new Error('C:\\Users\\private\\locked'), { code: 'EBUSY' });
  await assert.rejects(
    finishWithoutMasking(
      async () => {
        throw expected;
      },
      [
        [
          'trace',
          async () => {
            throw new Error('trace closed');
          },
        ],
        [
          'profile',
          async () => {
            throw brokenProfile;
          },
        ],
      ],
      (line) => logs.push(line),
    ),
    (failure) => failure === expected,
  );
  assert.deepEqual(logs, ['Browser teardown trace: FAILED', 'Browser teardown profile: EBUSY']);
  await assert.rejects(
    finishWithoutMasking(
      async () => {},
      [
        [
          'profile',
          async () => {
            throw brokenProfile;
          },
        ],
      ],
      () => {},
    ),
    /^Error: Browser teardown profile: EBUSY$/,
  );
  assert.equal(
    await finishWithoutMasking(
      async () => 'kept',
      [],
      () => {},
    ),
    'kept',
  );
});

test('profile cleanup handles only its provided disposable directory', async () => {
  const { mkdtemp, stat, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = await mkdtemp(join(tmpdir(), 'omni-ui-lifecycle-test-'));
  await writeFile(join(dir, 'Cookies-journal'), 'no user data');
  await removeFixtureProfile(dir);
  await assert.rejects(stat(dir), { code: 'ENOENT' });
});
