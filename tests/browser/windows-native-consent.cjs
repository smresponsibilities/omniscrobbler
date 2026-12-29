const assert = require('node:assert/strict');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const stages = new Set([
  'arguments',
  'browser-discovery',
  'signature',
  'desktop-engine',
  'desktop-session',
  'automation-loader',
  'fixture-profile',
  'binary-parity',
  'interop-loader',
  'profile-process',
  'picker-directory',
  'picker-discovery',
  'picker-action',
  'picker-confirm',
  'picker-dismissal',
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
    promptIdentity: 'shared-native-dialog',
  });
  return value;
}

function assertBinaryAttestation(value) {
  const parts = String(value?.browser ?? '')
    .toLowerCase()
    .split(path.win32.sep);
  assert(
    value?.kind === 'windows-native-consent-binary' &&
      value.signedGoogle === true &&
      value.provenance === 'runner-installed-google-chrome' &&
      /^[0-9a-f]{64}$/.test(value.sha256) &&
      /^[0-9]+(?:[.][0-9]+){3}$/.test(value.version) &&
      /^[a-z]:$/.test(parts[0]) &&
      ['program files', 'program files (x86)'].includes(parts[1]) &&
      parts.slice(2).join('/') === 'google/chrome/application/chrome.exe' &&
      Object.keys(value).sort().join(',') === 'browser,kind,provenance,sha256,signedGoogle,version',
    'Missing valid machine-installed signed Chrome attestation',
  );
  return value;
}

function assertNativeInstallReceipt(value) {
  assert.deepEqual(value, {
    kind: 'windows-native-extension-install',
    route: 'extension-manager-folder-picker',
    engine: 'windows-powershell-sta',
    pickerTransport: 'owned-win32-controls',
    exactProfileOwner: true,
    directorySelected: true,
    pickerDismissed: true,
  });
  return value;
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
    if (row.stage === 'signature') {
      const statuses = [
        'Valid',
        'NotSigned',
        'HashMismatch',
        'NotTrusted',
        'UnknownError',
        'NotSupportedFileFormat',
        'Incompatible',
      ];
      if (statuses.includes(details.status) && typeof details.googlePublisher === 'boolean')
        return {
          stage: row.stage,
          status: details.status,
          googlePublisher: details.googlePublisher,
        };
      return { stage: row.stage };
    }
    const { foregroundOwner, ambiguous, title, scope, allow, deny } = details;
    const counts = [title, scope, allow, deny];
    if (
      typeof foregroundOwner !== 'boolean' ||
      typeof ambiguous !== 'boolean' ||
      !counts.every((count) => Number.isInteger(count) && count >= 0 && count <= 1400)
    ) {
      return { stage: row.stage };
    }
    const result = { stage: row.stage, foregroundOwner, ambiguous, title, scope, allow, deny };
    if (row.stage.startsWith('picker-')) {
      for (const key of ['win32Windows', 'win32Edits', 'win32Hosts', 'enabledConfirms']) {
        if (Number.isInteger(details[key]) && details[key] >= 0 && details[key] <= 800)
          result[key] = details[key];
      }
    }
    if (row.stage.startsWith('prompt-')) {
      for (const key of ['titleWindows', 'titleHeadings', 'foreignTitles', 'controlsBound']) {
        if (Number.isInteger(details[key]) && details[key] >= 0 && details[key] <= 1400)
          result[key] = details[key];
      }
    }
    return result;
  }
  return null;
}

class NativeConsentError extends Error {
  constructor(mode, diagnostic, fallback) {
    super(
      'Windows native consent ' +
        mode +
        ' failed: ' +
        (diagnostic ? JSON.stringify(diagnostic) : fallback),
    );
    this.mode = mode;
    this.diagnostic = diagnostic;
  }
}

function noPromptInOwnedWindow(error) {
  const row = error?.diagnostic;
  return (
    error instanceof NativeConsentError &&
    error.mode === 'allow' &&
    row?.stage === 'prompt-discovery' &&
    row.foregroundOwner === true &&
    row.ambiguous === false &&
    [
      'title',
      'scope',
      'allow',
      'deny',
      'titleWindows',
      'titleHeadings',
      'foreignTitles',
      'controlsBound',
    ].every((key) => row[key] === 0)
  );
}

async function proveRegrant(choose, verify) {
  let route = 'native-uia-invoke';
  try {
    const native = await choose();
    const { binarySha256, ...receipt } = native;
    assert.match(binarySha256, /^[a-f0-9]{64}$/);
    assertNativeConsentReceipt(receipt, 'allow');
  } catch (error) {
    // Chrome can reuse previous optional consent after remove(). A real,
    // ambiguous or foreign prompt failure is never a cached-consent result.
    if (!noPromptInOwnedWindow(error)) throw error;
    route = 'browser-reused-previous-choice';
  }
  assert.deepEqual(
    await verify(),
    {
      clicks: 1,
      additions: 1,
      exactScope: true,
      granted: true,
    },
    'Regrant requires the trusted Add site click and a new, exact browser permission',
  );
  return { decision: 'allow', route };
}

async function regrantAfterRevoke({ page, button, scope, consent, verifyActive }) {
  assert.equal(scope, 'http://127.0.0.1/*');
  const witness = await button.evaluateHandle(async (element, pattern) => {
    const permissions = chrome.permissions;
    if (await permissions.contains({ origins: [pattern] }))
      throw new Error('The fixture site permission must start revoked');
    const evidence = { clicks: 0, additions: 0, exactScope: true };
    const onClick = (event) => {
      if (event.isTrusted) evidence.clicks += 1;
    };
    const onAdded = (change) => {
      evidence.additions += 1;
      evidence.exactScope &&=
        evidence.clicks === 1 &&
        change.origins?.length === 1 &&
        change.origins[0] === pattern &&
        !change.permissions?.length;
    };
    element.addEventListener('click', onClick, true);
    permissions.onAdded.addListener(onAdded);
    return {
      async read() {
        return { ...evidence, granted: await permissions.contains({ origins: [pattern] }) };
      },
      dispose() {
        element.removeEventListener('click', onClick, true);
        permissions.onAdded.removeListener(onAdded);
      },
    };
  }, scope);
  try {
    return await proveRegrant(
      () => consent.choose(page, () => button.click(), 'allow'),
      async () => {
        await verifyActive();
        return witness.evaluate((value) => value.read());
      },
    );
  } finally {
    await witness.evaluate((value) => value.dispose());
    await witness.dispose();
  }
}

// Revoke can leave the disclosure open when its last row temporarily disappears.
async function exactTrackedSiteControl(page, scope) {
  assert.equal(scope, 'http://127.0.0.1/*');
  const toggle = page.getByRole('button', { name: /^(Manage|Hide) tracked sites \(1\)$/ });
  await toggle.waitFor({ state: 'visible' });
  const open = await toggle.getAttribute('aria-expanded');
  assert(['true', 'false'].includes(open), 'Tracked-site disclosure lost its semantic state');
  if (open === 'false') await toggle.click();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  const revoke = page.getByRole('button', { name: 'Revoke ' + scope, exact: true });
  await revoke.waitFor({ state: 'visible' });
  return revoke;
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
    throw new NativeConsentError(mode, diagnostic, fallback);
  }
  try {
    return JSON.parse(output.stdout);
  } catch {
    throw new Error('Malformed Windows native consent ' + mode + ' receipt');
  }
}

async function prepareNativeConsent(profile) {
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
    runNativeScript('pwsh.exe', 'attest', ['-Attest']),
    runNativeScript(desktop, 'preflight', ['-DesktopPreflight']),
  ]);
  const { browser, sha256: binarySha, version } = assertBinaryAttestation(binary);
  assert.deepEqual(runtime, {
    kind: 'windows-native-consent-desktop',
    engine: 'windows-powershell-sta',
  });
  console.log(
    'PASS Windows native consent bootstrap: signed machine Chrome and STA desktop',
    version,
  );

  const bind = ['-Browser', browser, '-Profile', profile, '-ExpectedSha256', binarySha];
  const choose = async (page, action, decision) => {
    assert(['allow', 'deny'].includes(decision));
    await page.bringToFront();
    const controller = new AbortController();
    try {
      const [receipt] = await Promise.all([
        runNativeScript(
          desktop,
          decision,
          ['-Decision', decision === 'allow' ? 'Allow' : 'Deny', ...bind],
          controller.signal,
        ),
        action(),
      ]);
      return { ...assertNativeConsentReceipt(receipt, decision), binarySha256: binarySha };
    } finally {
      controller.abort();
    }
  };

  const install = async (context, extension) => {
    const manager = await context.newPage();
    const controller = new AbortController();
    try {
      await manager.goto('chrome://extensions/');
      await manager.bringToFront();
      const toolbar = manager.locator('extensions-manager').locator('extensions-toolbar');
      const mode = toolbar.locator('#devMode');
      const button = toolbar.getByRole('button', { name: 'Load unpacked', exact: true });
      await mode.waitFor();
      assert.equal(
        await mode.evaluate((element) => element.checked),
        false,
        'A fresh signed Chrome fixture must not start in Developer mode',
      );
      await mode.click();
      await button.waitFor();
      assert.equal(manager.url(), 'chrome://extensions/');
      const [receipt] = await Promise.all([
        runNativeScript(
          desktop,
          'install',
          ['-Install', '-ExtensionDirectory', extension, ...bind],
          controller.signal,
        ),
        button.click(),
      ]);
      assertNativeInstallReceipt(receipt);
      const entry = manager
        .locator('extensions-item')
        .filter({ has: manager.getByText('OmniScrobbler', { exact: true }) });
      await entry.waitFor();
      assert.equal(await entry.count(), 1, 'Expected one installed OmniScrobbler copy');
      const id = await entry.evaluate((element) => element.data?.id ?? element.id);
      assert.match(
        id,
        /^[a-p]{32}$/,
        'Extension manager did not expose its own installed extension ID',
      );
      return { id, ...receipt, binarySha256: binarySha, browserVersion: version };
    } finally {
      controller.abort();
      await manager.close().catch(() => {});
    }
  };
  return { browser, choose, install };
}

module.exports = {
  exactTrackedSiteControl,
  NativeConsentError,
  proveRegrant,
  regrantAfterRevoke,
  assertNativeConsentReceipt,
  assertNativeInstallReceipt,
  assertBinaryAttestation,
  consentDiagnostic,
  prepareNativeConsent,
};
