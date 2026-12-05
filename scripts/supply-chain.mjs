import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import {
  lockedPackages,
  sbom,
  auditPolicy,
  validateStore,
  validateProvenance,
} from '../src/core/release/supply-chain-engine.ts';

// The inventory covers the whole frozen graph, including build dependencies.
// Missing platform-specific package metadata is marked NOASSERTION, never invented.
export function collectSupplyChain(root, output) {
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
          const license = typeof pkg.license === 'string' ? pkg.license : 'NOASSERTION';
          const prior = licenses.get(id);
          if (prior && prior !== license) throw new Error('Conflicting license metadata');
          licenses.set(id, license);
        } catch (error) {
          if (error?.code !== 'ENOENT') throw error;
        }
      }
    }
  }
  const dependencies = packages.map((row) => ({
    ...row,
    license: licenses.get(row.name + '@' + row.version) ?? 'NOASSERTION',
    production: true,
  }));
  const document = sbom(lockfile, dependencies);
  writeFileSync(join(output, 'sbom.cdx.json'), document);
  return { lockfile, dependencies };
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
