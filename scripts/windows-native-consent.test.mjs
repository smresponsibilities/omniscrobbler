import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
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
  promptIdentity: 'shared-native-dialog',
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
    { promptIdentity: 'same-caption-only' },
    { promptIdentity: undefined },
    { scope: 'all-origins' },
    { action: 'pregrant' },
    { engine: 'generic-shell' },
    { promptText: 'unreviewed text' },
  ]) {
    assert.throws(() => consent.assertNativeConsentReceipt({ ...good, ...change }, 'allow'));
  }
});

test('only machine-installed signed Chrome is eligible for the native lane', () => {
  const good = {
    kind: 'windows-native-consent-binary',
    signedGoogle: true,
    sha256: '7'.repeat(64),
    provenance: 'runner-installed-google-chrome',
    version: '159.0.8154.112',
    browser: ['C:', 'Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'].join(
      path.win32.sep,
    ),
  };
  assert.equal(consent.assertBinaryAttestation(good), good);
  assert.throws(() => consent.assertBinaryAttestation({ ...good, signedGoogle: false }));
  assert.throws(() => consent.assertBinaryAttestation({ ...good, sha256: 'chrome.exe' }));
  assert.throws(() => consent.assertBinaryAttestation({ ...good, path: 'private' }));
  assert.throws(() =>
    consent.assertBinaryAttestation({
      ...good,
      browser: ['C:', 'cache', 'chrome-win64', 'chrome.exe'].join(path.win32.sep),
    }),
  );
  assert.throws(() =>
    consent.assertBinaryAttestation({ ...good, provenance: 'chrome-for-testing' }),
  );
});

test('installation requires the actual native picker and the attested owning profile', () => {
  const good = {
    kind: 'windows-native-extension-install',
    route: 'extension-manager-folder-picker',
    engine: 'windows-powershell-sta',
    pickerTransport: 'owned-win32-controls',
    exactProfileOwner: true,
    directorySelected: true,
    pickerDismissed: true,
  };
  assert.equal(consent.assertNativeInstallReceipt(good), good);
  for (const change of [
    { route: 'cdp-load-extension' },
    { pickerTransport: 'global-keyboard' },
    { exactProfileOwner: false },
    { directorySelected: false },
    { pickerDismissed: false },
  ])
    assert.throws(() => consent.assertNativeInstallReceipt({ ...good, ...change }));
});

test('signature diagnostics retain status but never publish certificate or path details', () => {
  const row = {
    kind: 'windows-native-consent-error',
    stage: 'signature',
    details: {
      status: 'NotSigned',
      googlePublisher: false,
      path: 'private',
      certificate: 'private',
    },
  };
  assert.deepEqual(consent.consentDiagnostic(JSON.stringify(row)), {
    stage: 'signature',
    status: 'NotSigned',
    googlePublisher: false,
  });
  assert.deepEqual(
    consent.consentDiagnostic(
      JSON.stringify({ ...row, details: { status: 'private', googlePublisher: false } }),
    ),
    { stage: 'signature' },
  );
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

test('picker diagnostics distinguish real child windows, Shell host, disabled confirmation and dismissal', () => {
  const counts = { foregroundOwner: true, ambiguous: false, title: 1, scope: 1, allow: 1, deny: 0 };
  const details = {
    ...counts,
    win32Windows: 69,
    win32Edits: 2,
    win32Hosts: 1,
    enabledConfirms: 0,
    privateText: 'do not print',
    path: 'do not print',
  };
  assert.deepEqual(
    consent.consentDiagnostic(
      JSON.stringify({
        kind: 'windows-native-consent-error',
        stage: 'picker-dismissal',
        details: { ...details, win32Windows: 9999 },
      }),
    ),
    {
      stage: 'picker-dismissal',
      ...counts,
      win32Edits: 2,
      win32Hosts: 1,
      enabledConfirms: 0,
    },
  );
  assert.deepEqual(
    consent.consentDiagnostic(
      JSON.stringify({
        kind: 'windows-native-consent-error',
        stage: 'prompt-discovery',
        details,
      }),
    ),
    { stage: 'prompt-discovery', ...counts },
  );
});

test('duplicate title diagnostics report same-dialog structure without exporting title text', () => {
  const counts = { foregroundOwner: true, ambiguous: false, title: 2, scope: 1, allow: 1, deny: 1 };
  const detail = {
    ...counts,
    titleWindows: 1,
    titleHeadings: 1,
    foreignTitles: 0,
    controlsBound: 3,
  };
  const error = { kind: 'windows-native-consent-error', stage: 'prompt-action' };
  assert.deepEqual(
    consent.consentDiagnostic(
      JSON.stringify({
        ...error,
        details: { ...detail, privateTitle: 'sensitive', elementId: 'sensitive' },
      }),
    ),
    { stage: 'prompt-action', ...detail },
  );
  assert.deepEqual(
    consent.consentDiagnostic(
      JSON.stringify({
        ...error,
        stage: 'picker-discovery',
        details: detail,
      }),
    ),
    { stage: 'picker-discovery', ...counts },
  );
});
