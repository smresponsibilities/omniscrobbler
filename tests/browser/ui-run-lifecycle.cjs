const assert = require('node:assert/strict');
const fs = require('node:fs/promises');

const runtimeErrors = new Set(['browser-disconnected', 'context-closed', 'page-crashed']);

function createUiCaseRunner({ captureFailure, log = console.log, now = Date.now }) {
  const results = [];
  let loss;
  let failure;
  let terminal;
  function observeLoss(kind) {
    assert(runtimeErrors.has(kind), 'Unexpected browser runtime event');
    loss ??= kind;
  }
  async function check(name, action) {
    const started = now();
    if (terminal) {
      results.push({
        name,
        status: 'NOT RUN',
        reason: loss,
        blockedBy: terminal.name,
        durationMs: 0,
      });
    } else {
      try {
        if (loss) throw new Error('Required browser runtime was lost before this test');
        await action();
        if (loss) throw new Error('Required browser runtime was lost during this test');
        results.push({ name, status: 'PASS', durationMs: now() - started });
      } catch (error) {
        const row = {
          name,
          status: 'FAIL',
          error: String(error),
          ...(loss ? { runtimeFailure: loss } : {}),
          durationMs: now() - started,
        };
        failure ??= row;
        if (loss) terminal ??= row;
        results.push(row);
        if (!loss && captureFailure) await captureFailure(name).catch(() => {});
      }
    }
    log(results.at(-1));
  }
  function assertComplete() {
    assert.equal(
      results.filter(({ status }) => status !== 'PASS').length,
      0,
      failure ? 'First UI failure: ' + failure.name + ' — ' + failure.error : 'UI suite incomplete',
    );
  }
  return { results, observeLoss, check, assertComplete, runtimeLoss: () => loss };
}

async function finishWithoutMasking(work, cleanup, log = console.error) {
  let value;
  let rootFailure;
  let failed = false;
  try {
    value = await work();
  } catch (error) {
    failed = true;
    rootFailure = error;
  }
  for (const [stage, action] of cleanup) {
    try {
      await action();
    } catch (error) {
      // Filesystem errors can carry full user/profile paths; publish only the bounded stage/code.
      const code = /^[A-Z][A-Z0-9_]{1,32}$/.test(error?.code ?? '') ? error.code : 'FAILED';
      const detail = 'Browser teardown ' + stage + ': ' + code;
      log(detail);
      if (!failed) {
        failed = true;
        rootFailure = new Error(detail);
      }
    }
  }
  if (failed) throw rootFailure;
  return value;
}

function removeFixtureProfile(directory) {
  // Node only retries known filesystem contention (EBUSY/EPERM/etc.) with recursive removal.
  // Path is mkdtemp-owned; this never enumerates or kills unrelated processes.
  return fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
}

function uiExecutionLane(journey, platform) {
  if (journey === 'windows-native-popup') {
    assert.equal(platform, 'win32', 'The signed desktop prompt requires Windows');
    return { generalUi: false, nativeConsent: true, fixtureConsent: false };
  }
  assert.equal(journey, 'ui', 'Unknown acceptance lane');
  return { generalUi: true, nativeConsent: false, fixtureConsent: platform !== 'win32' };
}

module.exports = {
  createUiCaseRunner,
  finishWithoutMasking,
  removeFixtureProfile,
  uiExecutionLane,
};
