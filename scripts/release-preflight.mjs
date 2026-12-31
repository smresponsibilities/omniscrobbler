/** Read-only check of built artifacts. The full release verifier is still mandatory. */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { appConfig, requireOAuthClient } from '../app.config.ts';

const args = process.argv.slice(2);
if (args.length !== 2 || args[0] !== '--sbom')
  throw new Error('Usage: node scripts/release-preflight.mjs --sbom PATH');
const failures = [];
function json(path, label) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    failures.push(label + ' missing or invalid JSON');
    return null;
  }
}

const version = json('package.json', 'Package metadata')?.version;
for (const [provider, config] of Object.entries(appConfig.clients)) {
  try {
    requireOAuthClient(config);
  } catch {
    failures.push(provider + ': public OAuth registration incomplete');
  }
}
for (const browser of ['chrome', 'firefox']) {
  const folder = resolve('.output', browser + '-mv3');
  const manifest = json(resolve(folder, 'manifest.json'), browser + ' manifest');
  if (!manifest) continue;
  if (manifest.manifest_version !== 3 || manifest.version !== version)
    failures.push(browser + ': expected MV3 and package version');
  const broad = new Set(['<all_urls>', '*://*/*', 'http://*/*', 'https://*/*']);
  if (
    [
      ...(manifest.host_permissions ?? []),
      ...(manifest.content_scripts ?? []).flatMap((script) => script.matches ?? []),
    ].some((pattern) => broad.has(pattern))
  )
    failures.push(browser + ': broad install-time host access');
  const icons = Object.values(manifest.icons ?? {});
  if (
    !icons.length ||
    icons.some(
      (file) =>
        typeof file !== 'string' ||
        !/^icon\/[\w.-]+\.png$/.test(file) ||
        !existsSync(resolve(folder, file)),
    )
  )
    failures.push(browser + ': emitted icons missing or invalid');
}
const sbom = json(args[1], 'CycloneDX SBOM');
if (sbom && (sbom.bomFormat !== 'CycloneDX' || sbom.specVersion !== '1.6'))
  failures.push('CycloneDX 1.6 metadata expected');

console.log(JSON.stringify({ version, ready: failures.length === 0, failures }, null, 2));
process.exitCode = failures.length ? 1 : 0;
