import test from 'node:test';
import assert from 'node:assert/strict';
import tabBinding from '../tests/browser/popup-fixture-tab.cjs';

const { assertPopupFixtureTab } = tabBinding;
const expected = { id: 12, windowId: 3, url: 'http://127.0.0.1:18765/watch' };
const stableDriver = { url: expected.url, title: 'Omni popup fixture', stable: true };
const ungrantedTab = { id: 12, windowId: 3 };
const grantedTab = { ...ungrantedTab, url: expected.url };

test('tab identity stays exact when Chromium redacts its ungranted URL', () => {
  assert.equal(assertPopupFixtureTab(expected, ungrantedTab, stableDriver, false), 'hidden');
  assert.equal(assertPopupFixtureTab(expected, grantedTab, stableDriver, true), 'visible');
});

test('tab identity refuses hidden URL after grant or a readable URL before grant', () => {
  assert.throws(() => assertPopupFixtureTab(expected, ungrantedTab, stableDriver, true), /Granted/);
  assert.throws(() => assertPopupFixtureTab(expected, grantedTab, stableDriver, false), /hide/);
});

test('the independent driver must still observe the exact committed loopback document', () => {
  for (const bad of [
    { stable: false },
    { title: 'another window' },
    { url: expected.url + '#changed' },
    { url: 'https://example.invalid/watch' },
  ])
    assert.throws(() =>
      assertPopupFixtureTab(expected, ungrantedTab, { ...stableDriver, ...bad }, false),
    );
  assert.throws(() =>
    assertPopupFixtureTab(
      { ...expected, url: 'https://example.invalid/watch' },
      ungrantedTab,
      stableDriver,
      false,
    ),
  );
});

test('replacement tabs, other windows and pending navigation fail closed', () => {
  for (const bad of [{ id: 99 }, { windowId: 2 }, { pendingUrl: 'https://example.invalid/' }])
    assert.throws(() =>
      assertPopupFixtureTab(expected, { ...ungrantedTab, ...bad }, stableDriver, false),
    );
});
