const assert = require('node:assert/strict');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const stages = new Set([
  'arguments',
  'signature',
  'desktop-engine',
  'desktop-session',
  'automation-loader',
  'fixture-profile',
  'binary-parity',
  'interop-loader',
  'profile-process',
  'prompt-discovery',
  'prompt-action',
]);

function assertNativeConsentReceipt(value, decision) {
  assert(['allow', 'deny'].includes(decision), 'Expected a known native consent decision');
  assert.deepEqual(value, {
    kind: 'windows-native-extension-permission',
    decision,
    scope: 'loopback-only',
    action: 'native-uia-invoke',
    engine: 'windows-powershell-sta',
    signedGoogle: true,
    exactProfileOwner: true,
    visibleAllowAndDeny: true,
  });
  return value;
}

function assertBinaryAttestation(value) {
  assert.match(value?.sha256 ?? '', /^[0-9a-f]{64}$/);
  assert.deepEqual(value, {
    kind: 'windows-native-consent-binary',
    signedGoogle: true,
    sha256: value.sha256,
  });
  return value.sha256;
}

function consentDiagnostic(stderr) {
  for (const line of String(stderr ?? '').split(/\r?\n/)) {
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    if (row?.kind !== 'windows-native-consent-error' || !stages.has(row.stage)) continue;
    const { details } = row;
    if (!details) return { stage: row.stage };
    const { foregroundOwner, ambiguous, title, scope, allow, deny } = details;
    const counts = [title, scope, allow, deny];
    if (
      typeof foregroundOwner !== 'boolean' ||
      typeof ambiguous !== 'boolean' ||
      !counts.every((count) => Number.isInteger(count) && count >= 0 && count <= 1400)
    ) {
      return { stage: row.stage };
    }
    return { stage: row.stage, foregroundOwner, ambiguous, title, scope, allow, deny };
  }
  return null;
}

async function runNativeScript(executable, mode, args, signal) {
  let output;
  try {
    output = await promisify(execFile)(
      executable,
      [
        '-NoLogo',
        '-NoProfile',
        ...(mode === 'attest' ? [] : ['-Sta']),
        '-File',
        path.join(__dirname, 'windows-native-consent.ps1'),
        ...args,
      ],
      { windowsHide: true, timeout: 36000, maxBuffer: 16384, signal },
    );
  } catch (error) {
    // Do not publish process command lines, raw UI text, or profile paths.
    const diagnostic = consentDiagnostic(error.stderr);
    const fallback = error.killed
      ? 'timeout'
      : error.code === 'ENOENT'
        ? 'runtime-not-found'
        : 'exit';
    throw new Error(
      'Windows native consent ' +
        mode +
        ' failed: ' +
        (diagnostic ? JSON.stringify(diagnostic) : fallback),
    );
  }
  try {
    return JSON.parse(output.stdout);
  } catch {
    throw new Error('Malformed Windows native consent ' + mode + ' receipt');
  }
}

async function prepareNativeConsent(browser, profile) {
  assert.equal(process.platform, 'win32');
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert(process.env.SystemRoot, 'Missing Windows desktop system root');
  const desktop = path.join(
    process.env.SystemRoot,
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  );
  const [binary, runtime] = await Promise.all([
    runNativeScript('pwsh.exe', 'attest', ['-Attest', '-Browser', browser]),
    runNativeScript(desktop, 'preflight', ['-DesktopPreflight']),
  ]);
  const binarySha = assertBinaryAttestation(binary);
  assert.deepEqual(runtime, {
    kind: 'windows-native-consent-desktop',
    engine: 'windows-powershell-sta',
  });
  console.log('PASS Windows native consent bootstrap: signed browser and STA desktop verified');

  return async (page, action, decision) => {
    assert(['allow', 'deny'].includes(decision));
    await page.bringToFront();
    const controller = new AbortController();
    try {
      const [receipt] = await Promise.all([
        runNativeScript(
          desktop,
          decision,
          [
            '-Decision',
            decision === 'allow' ? 'Allow' : 'Deny',
            '-Browser',
            browser,
            '-Profile',
            profile,
            '-ExpectedSha256',
            binarySha,
          ],
          controller.signal,
        ),
        action(),
      ]);
      return { ...assertNativeConsentReceipt(receipt, decision), binarySha256: binarySha };
    } finally {
      controller.abort();
    }
  };
}

module.exports = {
  assertNativeConsentReceipt,
  assertBinaryAttestation,
  consentDiagnostic,
  prepareNativeConsent,
};
