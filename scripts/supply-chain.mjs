import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { createRequire } from 'node:module';
import {
  lockedPackages,
  runtimePackages,
  packageLicense,
  sbom,
  auditPolicy,
  validateStore,
  validateProvenance,
} from '../src/core/release/supply-chain-engine.ts';

// The inventory covers the whole frozen graph, including build dependencies.
// Missing platform-specific package metadata is marked NOASSERTION, never invented.
export function collectSupplyChain(root, output, bundled) {
  if (!Array.isArray(bundled) || !bundled.length)
    throw new Error('Missing shipped bundle dependency evidence');
  const lockfile = readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8');
  const packages = lockedPackages(lockfile);
  const store = join(root, 'node_modules', '.pnpm');
  const licenses = new Map();
  for (const entry of readdirSync(store, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const modules = join(store, entry.name, 'node_modules');
    let children;
    try {
      children = readdirSync(modules, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const child of children) {
      if (!child.isDirectory()) continue;
      const names = child.name.startsWith('@')
        ? readdirSync(join(modules, child.name), { withFileTypes: true })
            .filter((item) => item.isDirectory())
            .map((item) => child.name + '/' + item.name)
        : [child.name];
      for (const name of names) {
        try {
          const pkg = JSON.parse(readFileSync(join(modules, name, 'package.json'), 'utf8'));
          const id = pkg.name + '@' + pkg.version;
          const license = packageLicense(pkg);
          const prior = licenses.get(id);
          if (prior && prior !== license) throw new Error('Conflicting license metadata');
          licenses.set(id, license);
        } catch (error) {
          if (error?.code !== 'ENOENT') throw error;
        }
      }
    }
  }
  // Use the already frozen parser; it is not a new dependency.
  const require = createRequire(import.meta.url);
  const yaml = require(join(store, 'js-yaml@4.3.2', 'node_modules/js-yaml'));
  const production = runtimePackages(
    yaml.load(lockfile),
    packages,
    bundled,
    new Set(licenses.keys()),
  );
  const dependencies = packages.map((row) => ({
    ...row,
    license: licenses.get(row.name + '@' + row.version) ?? 'NOASSERTION',
    production: production.has(row.name + '@' + row.version),
  }));
  const unknownRuntime = dependencies.filter(
    (row) => row.production && row.license === 'NOASSERTION',
  );
  const document = sbom(lockfile, dependencies);
  writeFileSync(join(output, 'sbom.cdx.json'), document);
  const summary = {
    components: dependencies.length,
    production: production.size,
    buildOnly: dependencies.length - production.size,
    unknownRuntime: unknownRuntime.map((row) => row.name + '@' + row.version),
    runtime: [...production].sort(),
  };
  writeFileSync(join(output, 'dependency-scopes.json'), JSON.stringify(summary, null, 2) + '\n');
  console.log('Dependency scopes ' + JSON.stringify(summary));
  if (unknownRuntime.length) throw new Error('Missing shipped runtime license evidence');
  return { lockfile, dependencies };
}

// Map generated sources to the exact installed package identity. Source-map paths
// are resolved relative to the map, not guessed from a list of runtime libraries.
export function bundledPackages(root, directory, production, mapped) {
  const identities = new Set();
  const packages = lockedPackages(readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8'));
  const known = new Set(packages.map((row) => row.name + '@' + row.version));
  function generatedHelper(name) {
    const matches = packages.filter((row) => row.name === name);
    if (matches.length !== 1) throw new Error('Ambiguous generated runtime helper: ' + name);
    return matches[0].name + '@' + matches[0].version;
  }
  for (const file of production.filter((entry) => /\.(?:m?js|cjs)$/.test(entry.path))) {
    const map = mapped.find((entry) => entry.path === file.path + '.map');
    if (!map) throw new Error('Missing shipped module provenance: ' + file.path);
    const raw = JSON.parse(Buffer.from(map.bytes).toString('utf8'));
    if (!Array.isArray(raw.sources) || !raw.sources.length || !raw.mappings)
      throw new Error('Empty shipped module provenance: ' + file.path);
    for (const source of raw.sources) {
      if (typeof source !== 'string') throw new Error('Invalid module source');
      // Known virtual runtime helpers must be attributed to their generator.
      if (/^(?:\0|%00)?rolldown\/runtime\.js$/.test(source)) {
        identities.add(generatedHelper('rolldown'));
        continue;
      }
      if (/^(?:\0|%00)?vite\/(?:preload-helper|modulepreload-polyfill)\.js$/.test(source)) {
        identities.add(generatedHelper('vite'));
        continue;
      }
      const clean = source.replace(/\?.*$/, '');
      const path = resolve(dirname(join(directory, map.path)), raw.sourceRoot ?? '', clean);
      const rel = relative(root, path);
      if (rel === '..' || rel.startsWith('..' + sep) || resolve(root, rel) !== path)
        throw new Error('Module source outside checkout: ' + source);
      const segments = rel.split(sep);
      const index = segments.lastIndexOf('node_modules');
      if (index < 0) continue;
      const name = segments[index + 1];
      const count = name?.startsWith('@') ? 2 : 1;
      const packageRoot = join(root, ...segments.slice(0, index + 1 + count));
      const pkg = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8'));
      const identity = pkg.name + '@' + pkg.version;
      if (!known.has(identity)) throw new Error('Unresolved bundled dependency: ' + identity);
      identities.add(identity);
    }
  }
  if (!identities.size) throw new Error('No bundled package evidence');
  return [...identities].sort();
}

// Tag certification requires owner-reviewed evidence, not a fabricated previous version
// or an empty vulnerability list on audit outage. PR release audit stays offline.
export function enforceSupplyChain(root, evidence, report, output, inventory) {
  const policy = JSON.parse(readFileSync(evidence, 'utf8'));
  if (
    !Array.isArray(policy.allowedLicenses) ||
    !Array.isArray(policy.waivers) ||
    !Array.isArray(policy.vulnerabilities) ||
    policy.auditComplete !== true
  )
    throw new Error('Incomplete release policy evidence');
  const lockfileSha256 = createHash('sha256').update(inventory.lockfile).digest('hex');
  if (policy.lockfileSha256 !== lockfileSha256)
    throw new Error('Owner policy must approve the exact frozen lockfile digest');
  const issues = auditPolicy({
    ...inventory,
    allowedLicenses: policy.allowedLicenses,
    waivers: policy.waivers,
    vulnerabilities: policy.vulnerabilities,
    now: new Date().toISOString(),
  });
  const provenance = validateProvenance(
    readFileSync(join(root, '.github/workflows/release.yml'), 'utf8'),
  );
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const storeIssues = {};
  for (const target of ['chrome', 'firefox']) {
    const icons = readdirSync(join(root, 'store', target, 'icons'))
      .filter((name) => /^\d+\.png$/.test(name))
      .map((name) => {
        const bytes = readFileSync(join(root, 'store', target, 'icons', name));
        if (bytes.length < 24 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a')
          throw new Error('Invalid store icon');
        return {
          size: Number(name.slice(0, -4)),
          width: bytes.readUInt32BE(16),
          height: bytes.readUInt32BE(20),
        };
      });
    storeIssues[target] = validateStore({
      target,
      version: pkg.version,
      previousVersion: policy.previousVersions?.[target] ?? '',
      icons,
      description: readFileSync(join(root, 'store', target, 'full-description.txt'), 'utf8'),
      privacyUrl: policy.privacyUrl ?? '',
      reviewerNotes: readFileSync(join(output, 'AMO_REVIEWER_BUILD.md'), 'utf8'),
      reviewerParity: report.passed === true,
    });
  }
  const result = { lockfileSha256, issues, provenance, storeIssues };
  writeFileSync(join(output, 'supply-chain-policy.json'), JSON.stringify(result, null, 2) + '\n');
  if (issues.length || provenance.length || Object.values(storeIssues).some((rows) => rows.length))
    throw new Error('Supply-chain policy gate failed');
}
