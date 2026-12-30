import { execFileSync } from 'node:child_process';
import {
  readFileSync,
  writeFileSync,
  readdirSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { releaseEntryPath } from './release-entry-path.mjs';
import { tmpdir } from 'node:os';
import { SourceMap } from 'node:module';
import ts from 'typescript';
import {
  packExtension,
  packSource,
  auditManifest,
  auditBundle,
  auditPrivacy,
  verifyRelease,
} from '../src/core/release/engine.ts';
import { sha256 } from '../src/core/release/verify.ts';
import { bundledPackages, collectSupplyChain, enforceSupplyChain } from './supply-chain.mjs';

const root = process.cwd();
const env = { ...process.env, TZ: 'UTC', RELEASE_PROVENANCE: '0' };
function run(command, args, cwd = root, extra = {}) {
  return execFileSync(command, args, {
    cwd,
    env: { ...env, ...extra },
    maxBuffer: 128 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
}

function entries(directory, base = directory) {
  return readdirSync(directory).flatMap((name) => {
    const file = join(directory, name);
    const stat = lstatSync(file);
    if (stat.isDirectory()) return entries(file, base);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Non-regular file: ' + file);
    return [
      {
        path: releaseEntryPath(base, file),
        bytes: readFileSync(file),
        mode: stat.mode,
        modifiedAt: stat.mtimeMs,
      },
    ];
  });
}

function pack(target, directory) {
  return packExtension(target, entries(directory));
}

if (process.argv[2] === '--pack') {
  const [, , , target, directory, output] = process.argv;
  if (!['chrome', 'firefox'].includes(target) || !directory || !output)
    throw new Error('Usage: --pack chrome|firefox directory output.zip');
  const archive = pack(target, directory);
  writeFileSync(output, archive);
  console.log(target + ' SHA-256 ' + sha256(archive));
  process.exit(0);
}

function cleanCheckout(commit, directory) {
  mkdirSync(directory);
  const tar = run('git', ['archive', '--format=tar', commit]);
  execFileSync('tar', ['-xf', '-', '-C', directory], { input: tar });
  run('pnpm', ['install', '--frozen-lockfile'], directory);
}

function build(directory, target, provenance = false) {
  run('pnpm', [target === 'chrome' ? 'build' : 'build:firefox'], directory, {
    RELEASE_PROVENANCE: provenance ? '1' : '0',
  });
  return join(directory, '.output', target + '-mv3');
}

function merge(results) {
  return {
    issues: results.flatMap((result) => result.issues),
    reviewerNotes: results.flatMap((result) => result.reviewerNotes),
  };
}

// Verify exact emitted bytes against a separately rebuilt hidden-source-map version.
// Only the installed, lockfile-pinned Svelte template assignment may be excepted.
function compilerExceptions(production, mappedDir, checkout) {
  const mapped = entries(mappedDir);
  const exceptions = [];
  for (const file of production.filter((entry) => /\.(?:m?js|cjs)$/.test(entry.path))) {
    const same = mapped.find((entry) => entry.path === file.path);
    if (!same || !Buffer.from(file.bytes).equals(same.bytes))
      throw new Error('Provenance rebuild changed executable bytes: ' + file.path);
    const text = Buffer.from(file.bytes).toString('utf8');
    const tree = ts.createSourceFile(
      file.path,
      text,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.JS,
    );
    const hits = [];
    function walk(node) {
      if (
        ts.isPropertyAccessExpression(node) &&
        node.name.text === 'innerHTML' &&
        ts.isBinaryExpression(node.parent) &&
        node.parent.left === node &&
        node.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken
      ) {
        const expression = ts.isExpressionStatement(node.parent.parent)
          ? node.parent.parent.getText(tree)
          : node.parent.getText(tree);
        hits.push({
          expression,
          position: tree.getLineAndCharacterOfPosition(node.name.getStart(tree)),
        });
      }
      ts.forEachChild(node, walk);
    }
    walk(tree);
    if (!hits.length) continue;
    const mapFile = mapped.find((entry) => entry.path === file.path + '.map');
    if (!mapFile) throw new Error('Missing compiler provenance map: ' + file.path);
    const raw = JSON.parse(Buffer.from(mapFile.bytes).toString('utf8'));
    const map = new SourceMap(raw);
    for (const hit of hits) {
      const origin = map.findEntry(hit.position.line, hit.position.character);
      const source = origin.originalSource ?? '';
      const match = source.match(/(?:^|\/)svelte\/src\/internal\/client\/dom\/(.+\.js)$/);
      if (!match || !/^(?:template|reconciler)\.js$/.test(match[1]))
        throw new Error('Unreviewed HTML assignment: ' + file.path + ' ' + source);
      const index = raw.sources.findIndex((item) => item === source || source.endsWith(item));
      const installed = readFileSync(
        join(checkout, 'node_modules/svelte/src/internal/client/dom', match[1]),
        'utf8',
      );
      if (index < 0 || raw.sourcesContent?.[index] !== installed)
        throw new Error('Source-map content does not match installed Svelte source');
      const line = installed.split('\n')[origin.originalLine ?? -1] ?? '';
      if (!line.includes('innerHTML') || !line.includes('='))
        throw new Error('Source map does not identify the reviewed template assignment');
      if (!/\.innerHTML\s*=/.test(hit.expression))
        throw new Error('Unrecognized compiler assignment expression');
    }
    if (hits.length !== 1) throw new Error('Unexpected compiler assignment count: ' + file.path);
    exceptions.push({
      path: file.path,
      sha256: sha256(file.bytes),
      expression: hits[0].expression,
      occurrences: 1,
    });
  }
  if (exceptions.length !== 1)
    throw new Error(
      'Expected exactly one reviewed Svelte compiler assignment per target; found ' +
        exceptions.length,
    );
  return exceptions;
}

// Registry facts are derived from the real registration AST and adapter URL literals.
// Unknown registrations or capabilities fail rather than falling back to a fixed list.
function destinations(directory) {
  const path = join(directory, 'src/backends/index.ts');
  const tree = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
  const result = [];
  function walk(node) {
    if (ts.isCallExpression(node) && node.expression.getText(tree) === 'registerDestination') {
      const adapter = node.arguments[0]?.getText(tree);
      const id = adapter
        ?.replace(/^create/, '')
        .replace(/\(\)$/, '')
        .toLowerCase();
      const config = node.arguments[2];
      if (!id || !config || !ts.isObjectLiteralExpression(config))
        throw new Error('Unrecognized destination registration');
      const props = new Map(
        config.properties.map((p) => [
          p.name?.getText(tree),
          p.initializer?.getText(tree).replace(/['"]/g, ''),
        ]),
      );
      const endpointKind = props.get('endpointKind');
      if (!['fixed', 'configured'].includes(endpointKind))
        throw new Error('Unknown endpoint kind: ' + id);
      const availability = props.get('availability') ?? 'active';
      const connectionAvailability = props.get('connectionAvailability') ?? availability;
      if (![availability, connectionAvailability].every((v) => ['active', 'disabled'].includes(v)))
        throw new Error('Unknown destination availability: ' + id);
      const adapterText = readFileSync(join(directory, 'src/backends', id + '.ts'), 'utf8');
      if (!adapterText.includes("id: '" + id + "'"))
        throw new Error('Adapter identity mismatch: ' + id);
      const origins = [
        ...new Set(
          [...adapterText.matchAll(/https:\/\/[a-z0-9.-]+/gi)].map(
            (match) => new URL(match[0]).origin,
          ),
        ),
      ];
      result.push({ id, availability, connectionAvailability, endpointKind, origins });
    }
    ts.forEachChild(node, walk);
  }
  walk(tree);
  if (!result.length || new Set(result.map((item) => item.id)).size !== result.length)
    throw new Error('Missing or duplicate destination inventory');
  return result;
}

const commit = run('git', ['rev-parse', 'HEAD']).toString().trim();
run('git', ['diff', '--quiet', 'HEAD']);
const temp = mkdtempSync(join(tmpdir(), 'omni-release-'));
const output = resolve(process.argv[2] ?? '.output/release-verified');
mkdirSync(output, { recursive: true });
try {
  const first = join(temp, 'first');
  const second = join(temp, 'second');
  cleanCheckout(commit, first);
  cleanCheckout(commit, second);
  const builds = {};
  const manifests = {};
  const manifestAudits = [];
  const bundleAudits = [];
  const firstRuntime = new Set();
  const secondRuntime = new Set();
  for (const target of ['chrome', 'firefox']) {
    const aDir = build(first, target);
    const bDir = build(second, target);
    const aEntries = entries(aDir);
    const a = packExtension(target, aEntries);
    const b = pack(target, bDir);
    builds[target] = [a, b];
    console.log(target + ' clean rebuild SHA-256 ' + sha256(a) + ' / ' + sha256(b));
    manifests[target] = JSON.parse(readFileSync(join(aDir, 'manifest.json'), 'utf8'));
    manifestAudits.push(auditManifest(target, manifests[target]));
    rmSync(bDir, { recursive: true, force: true });
    const mapped = build(second, target, true);
    const exceptions = compilerExceptions(aEntries, mapped, second);
    for (const id of bundledPackages(second, mapped, aEntries, entries(mapped)))
      secondRuntime.add(id);
    rmSync(aDir, { recursive: true, force: true });
    const firstMapped = build(first, target, true);
    compilerExceptions(aEntries, firstMapped, first);
    for (const id of bundledPackages(first, firstMapped, aEntries, entries(firstMapped)))
      firstRuntime.add(id);
    const archivePath = join(output, 'omniscrobbler-' + target + '.zip');
    writeFileSync(archivePath, a);
    const extracted = join(temp, target + '-packaged');
    mkdirSync(extracted);
    run('unzip', ['-q', archivePath, '-d', extracted]);
    const packaged = entries(extracted);
    if (!Buffer.from(packExtension(target, packaged)).equals(a))
      throw new Error('Packaged archive round-trip mismatch: ' + target);
    const audit = auditBundle(packaged, exceptions);
    bundleAudits.push(audit);
    console.log(target + ' bundle audit ' + JSON.stringify(audit));
  }
  // Git archive contains only the pinned commit. Select build inputs before scanning source.
  const sourceDir = join(temp, 'source');
  mkdirSync(sourceDir);
  execFileSync('tar', ['-xf', '-', '-C', sourceDir], {
    input: run('git', ['archive', '--format=tar', commit]),
  });
  const required =
    /^(?:src\/|public\/|scripts\/|store\/|package\.json$|pnpm-lock\.yaml$|wxt\.config\.ts$|app\.config\.ts$|wxt-env\.d\.ts$|tsconfig\.json$|vitest\.config\.ts$|LICENSE$|PRIVACY\.md$|\.npmrc$)/;
  const sourceEntries = entries(sourceDir)
    .filter((entry) => required.test(entry.path))
    .map((entry) => ({ ...entry, tracked: true }));
  const source = packSource(sourceEntries, commit, sha256(builds.firefox[0]));
  const sourceZip = join(output, 'omniscrobbler-amo-source.zip');
  writeFileSync(sourceZip, source.archive);
  writeFileSync(join(output, 'AMO_REVIEWER_BUILD.md'), source.reviewerInstructions);
  const reviewer = join(temp, 'reviewer');
  mkdirSync(reviewer);
  run('unzip', ['-q', sourceZip, '-d', reviewer]);
  run('pnpm', ['install', '--frozen-lockfile'], reviewer);
  const reviewerFirefox = pack('firefox', build(reviewer, 'firefox'));
  console.log('AMO reviewer Firefox SHA-256 ' + sha256(reviewerFirefox));
  const privacy = auditPrivacy({
    privacy: readFileSync(join(sourceDir, 'PRIVACY.md'), 'utf8'),
    chrome: readFileSync(join(sourceDir, 'store/chrome/full-description.txt'), 'utf8'),
    firefox: readFileSync(join(sourceDir, 'store/firefox/full-description.txt'), 'utf8'),
    manifests,
    destinations: destinations(sourceDir),
  });
  const report = verifyRelease({
    commit,
    builds,
    source: source.archive,
    reviewerFirefox,
    checks: {
      manifest: merge(manifestAudits),
      bundle: merge(bundleAudits),
      privacy,
      source: { issues: [], reviewerNotes: ['Source extracted and independently rebuilt.'] },
    },
  });
  const inventory = collectSupplyChain(first, output, [...firstRuntime]);
  const rebuildOutput = join(temp, 'sbom-rebuild');
  mkdirSync(rebuildOutput);
  collectSupplyChain(second, rebuildOutput, [...secondRuntime]);
  const sbom = readFileSync(join(output, 'sbom.cdx.json'));
  const rebuiltSbom = readFileSync(join(rebuildOutput, 'sbom.cdx.json'));
  if (!sbom.equals(rebuiltSbom)) throw new Error('SBOM clean rebuild mismatch');
  console.log('SBOM clean rebuild SHA-256 ' + sha256(sbom) + ' / ' + sha256(rebuiltSbom));
  const evidence = {
    ...report,
    sbomSha256: sha256(sbom),
    rebuildSbomSha256: sha256(rebuiltSbom),
    lockfileSha256: sha256(Buffer.from(inventory.lockfile, 'utf8')),
    node: process.version,
    pnpm: run('pnpm', ['--version']).toString().trim(),
    platform: process.platform + '/' + process.arch,
    rebuildSha256: {
      chrome: sha256(builds.chrome[1]),
      firefox: sha256(builds.firefox[1]),
      reviewerFirefox: sha256(reviewerFirefox),
    },
  };
  writeFileSync(
    join(output, 'release-verification.json'),
    JSON.stringify(evidence, null, 2) + '\n',
  );
  if (process.env.RELEASE_POLICY_EVIDENCE) {
    enforceSupplyChain(root, process.env.RELEASE_POLICY_EVIDENCE, report, output, inventory);
  }
  console.log(JSON.stringify(evidence, null, 2));
  process.exitCode = report.exitCode;
} catch (error) {
  writeFileSync(
    join(output, 'release-verification.json'),
    JSON.stringify({ commit, passed: false, exitCode: 1, error: String(error) }, null, 2) + '\n',
  );
  throw error;
} finally {
  rmSync(temp, { recursive: true, force: true });
}
