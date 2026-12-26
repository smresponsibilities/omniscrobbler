import test from 'node:test';
import assert from 'node:assert/strict';
import consent from '../tests/browser/windows-native-consent.cjs';

const good = {
  kind: 'windows-native-extension-permission',
  decision: 'allow',
  scope: 'loopback-only',
  action: 'native-uia-invoke',
  engine: 'windows-powershell-sta',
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
    { engine: 'generic-shell' },
    { promptText: 'unreviewed text' },
  ]) {
    assert.throws(() => consent.assertNativeConsentReceipt({ ...good, ...change }, 'allow'));
  }
});

test('browser attestation cannot be inferred from an executable path or unsigned bytes', () => {
  const good = {
    kind: 'windows-native-consent-binary',
    signedGoogle: true,
    sha256: '7'.repeat(64),
  };
  assert.equal(consent.assertBinaryAttestation(good), good.sha256);
  assert.throws(() => consent.assertBinaryAttestation({ ...good, signedGoogle: false }));
  assert.throws(() => consent.assertBinaryAttestation({ ...good, sha256: 'chrome.exe' }));
  assert.throws(() => consent.assertBinaryAttestation({ ...good, path: 'private' }));
});

test('failure evidence exposes only known stages and strictly bounded counters', () => {
  const error = {
    kind: 'windows-native-consent-error',
    stage: 'prompt-discovery',
    details: { foregroundOwner: true, ambiguous: false, title: 1, scope: 0, allow: 1, deny: 1 },
  };
  assert.deepEqual(consent.consentDiagnostic(JSON.stringify(error)), {
    stage: error.stage,
    ...error.details,
  });
  assert.deepEqual(
    consent.consentDiagnostic(
      JSON.stringify({
        ...error,
        details: { ...error.details, title: 1500, titleText: 'private' },
      }),
    ),
    { stage: error.stage },
  );
  assert.deepEqual(
    consent.consentDiagnostic(JSON.stringify({ ...error, details: null, text: 'private' })),
    { stage: error.stage },
  );
  assert.equal(
    consent.consentDiagnostic(JSON.stringify({ ...error, stage: 'private unreviewed text' })),
    null,
  );
  assert.equal(consent.consentDiagnostic('raw text: these are user details'), null);
});
