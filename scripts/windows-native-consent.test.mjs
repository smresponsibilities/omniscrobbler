import test from 'node:test';
import assert from 'node:assert/strict';
import consent from '../tests/browser/windows-native-consent.cjs';

const good = {
  kind: 'windows-native-extension-permission',
  decision: 'allow',
  scope: 'loopback-only',
  action: 'native-uia-invoke',
  signedGoogle: true,
  exactProfileOwner: true,
  visibleAllowAndDeny: true,
};

test('native Windows consent receipt binds decision and fixture identity', () => {
  assert.equal(consent.assertNativeConsentReceipt(good, 'allow'), good);
  const deny = { ...good, decision: 'deny' };
  assert.equal(consent.assertNativeConsentReceipt(deny, 'deny'), deny);
  assert.throws(() => consent.assertNativeConsentReceipt(good, 'deny'));
});

test('native Windows consent never accepts simulated, broad, or ambiguous receipts', () => {
  for (const change of [
    { signedGoogle: false },
    { exactProfileOwner: false },
    { visibleAllowAndDeny: false },
    { scope: 'all-origins' },
    { action: 'pregrant' },
    { promptText: 'unreviewed text' },
  ]) {
    assert.throws(() => consent.assertNativeConsentReceipt({ ...good, ...change }, 'allow'));
  }
});
