const assert = require('node:assert/strict');

// The harness and extension observe the same browser tab from separate privilege levels.
// This never grants access: a read of the hidden URL can only come from the test driver.
function assertPopupFixtureTab(expected, browserTab, observation, granted) {
  const fixture = new URL(expected.url);
  assert(
    fixture.protocol === 'http:' &&
      fixture.hostname === '127.0.0.1' &&
      fixture.port &&
      fixture.pathname === '/watch' &&
      !fixture.username &&
      !fixture.password &&
      !fixture.search &&
      !fixture.hash,
    'Expected the exact isolated loopback fixture URL',
  );
  assert(Number.isSafeInteger(expected.id) && expected.id >= 0, 'Expected valid fixture tab ID');
  assert(
    Number.isSafeInteger(expected.windowId) && expected.windowId >= 0,
    'Expected valid fixture window ID',
  );
  assert.equal(browserTab?.id, expected.id, 'Fixture tab identity changed');
  assert.equal(browserTab.windowId, expected.windowId, 'Fixture window identity changed');
  assert(observation?.stable, 'Fixture top-level page changed after its committed navigation');
  assert.equal(observation.url, expected.url, 'Driver is not on the exact loopback fixture');
  assert.equal(
    observation.title,
    'Omni popup fixture',
    'Driver is not on the loopback fixture page',
  );
  assert.equal(typeof granted, 'boolean', 'Expected actual fixture grant state');
  assert(
    !browserTab.pendingUrl || browserTab.pendingUrl === expected.url,
    'Fixture tab has an unexpected pending navigation',
  );
  if (granted) {
    assert.equal(browserTab.url, expected.url, 'Granted tab did not expose the exact fixture URL');
  } else {
    assert(
      !browserTab.url && !browserTab.pendingUrl,
      'Without host access, Chromium must hide tab URLs',
    );
  }
  return granted ? 'visible' : 'hidden';
}

module.exports = { assertPopupFixtureTab };
