const assert = require('node:assert/strict');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

function assertNativeConsentReceipt(value, decision) {
  assert(['allow', 'deny'].includes(decision), 'Expected a known native consent decision');
  assert.deepEqual(value, {
    kind: 'windows-native-extension-permission',
    decision,
    scope: 'loopback-only',
    action: 'native-uia-invoke',
    signedGoogle: true,
    exactProfileOwner: true,
    visibleAllowAndDeny: true,
  });
  return value;
}

async function chooseNativeConsent(page, action, decision, { browser, profile }) {
  assert.equal(process.platform, 'win32');
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert(['allow', 'deny'].includes(decision));
  await page.bringToFront();
  const controller = new AbortController();
  try {
    const [output] = await Promise.all([
      promisify(execFile)(
        'pwsh.exe',
        [
          '-NoLogo',
          '-NoProfile',
          '-Sta',
          '-File',
          path.join(__dirname, 'windows-native-consent.ps1'),
          '-Decision',
          decision === 'allow' ? 'Allow' : 'Deny',
          '-Browser',
          browser,
          '-Profile',
          profile,
        ],
        { windowsHide: true, timeout: 32000, maxBuffer: 16384, signal: controller.signal },
      ).catch((error) => {
        // Never copy process command lines, raw UI text, or profile paths into CI receipts.
        const diagnostic = (error.stderr ?? '')
          .split(/\r?\n/)
          .find((line) => /^\{"foregroundOwner":(?:true|false),/.test(line));
        throw new Error(
          'Windows native permission prompt did not produce a receipt' +
            (diagnostic ? ': ' + diagnostic : ''),
        );
      }),
      action(),
    ]);
    return assertNativeConsentReceipt(JSON.parse(output.stdout), decision);
  } finally {
    controller.abort();
  }
}

module.exports = { assertNativeConsentReceipt, chooseNativeConsent };
