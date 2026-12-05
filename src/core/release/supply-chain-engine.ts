import type { Dependency, PolicyInput, StoreInput } from './supply-chain-contract';

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const key = (name: string, version: string) => name + '@' + version;

export interface LockedPackage {
  name: string;
  version: string;
  integrity: string;
}

/** Parse only the canonical pnpm v9 packages section. Unknown resolution shapes fail closed. */
export function lockedPackages(lockfile: string): LockedPackage[] {
  if (!/^lockfileVersion: ['"]?9\.0['"]?\s*$/m.test(lockfile))
    throw new Error('Unsupported lockfile');
  const start = lockfile.indexOf('\npackages:');
  const end = lockfile.indexOf('\nsnapshots:', start);
  if (start < 0 || end < 0) throw new Error('Missing lockfile package section');
  const result: LockedPackage[] = [];
  let current: LockedPackage | undefined;
  for (const line of lockfile.slice(start, end).split('\n')) {
    const entry = /^ {2}(?:'([^']+)'|"([^"]+)"|([^\s:]+)):\s*$/.exec(line);
    if (entry) {
      const value = entry[1] ?? entry[2] ?? entry[3] ?? '';
      const split = value.lastIndexOf('@');
      if (split <= 0) throw new Error('Unsupported package identity');
      current = { name: value.slice(0, split), version: value.slice(split + 1), integrity: '' };
      if (
        !/^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/i.test(current.name) ||
        !/^\d+\.\d+\.\d+(?:[-+][\w.+-]+)?$/.test(current.version)
      )
        throw new Error('Unsupported package identity');
      result.push(current);
    } else if (/^ {4}resolution:/.test(line)) {
      if (!current) throw new Error('Orphan lockfile resolution');
      current.integrity =
        /\bintegrity:\s*(sha(?:512|384|256|1)-[A-Za-z0-9+/=]+)/.exec(line)?.[1] ?? '';
    }
  }
  if (
    !result.length ||
    result.some((row) => !row.integrity) ||
    new Set(result.map((row) => key(row.name, row.version))).size !== result.length
  )
    throw new Error('Incomplete or duplicate lockfile package integrity');
  return result.sort((a, b) => compare(key(a.name, a.version), key(b.name, b.version)));
}

function checked(lockfile: string, dependencies: readonly Dependency[]): Dependency[] {
  const expected = lockedPackages(lockfile);
  const actual = new Map(dependencies.map((row) => [key(row.name, row.version), row]));
  if (actual.size !== dependencies.length || actual.size !== expected.length)
    throw new Error('Incomplete dependency evidence');
  return expected.map((row) => {
    const entry = actual.get(key(row.name, row.version));
    if (!entry || entry.integrity !== row.integrity) throw new Error('Integrity mismatch');
    return entry;
  });
}

function packagePurl(name: string, version: string): string {
  return (
    'pkg:npm/' +
    name.split('/').map(encodeURIComponent).join('/') +
    '@' +
    encodeURIComponent(version)
  );
}

/** Collapse peer-context snapshots to their resolved package identity, retaining all edges. */
function dependencyGraph(lockfile: string, packages: readonly Dependency[]) {
  const nodes = new Map(packages.map((row) => [key(row.name, row.version), new Set<string>()]));
  const references = new Map(
    packages.map((row) => [key(row.name, row.version), packagePurl(row.name, row.version)]),
  );
  const start = lockfile.indexOf('\nsnapshots:');
  const snapshots = new Set<string>();
  let current: Set<string> | undefined;
  let edges = false;
  for (const line of lockfile
    .slice(start + 1)
    .split('\n')
    .slice(1)) {
    if (!line.trim()) continue;
    const entry = /^ {2}(?:'([^']+)'|"([^"]+)"|([^\s:]+)):\s*(?:\{\})?$/.exec(line);
    if (entry) {
      const identity = entry[1] ?? entry[2] ?? entry[3] ?? '';
      current = nodes.get(identity.split('(')[0] ?? '');
      if (!current || snapshots.has(identity)) throw new Error('Invalid dependency snapshot');
      snapshots.add(identity);
      edges = false;
      continue;
    }
    if (/^ {4}\S/.test(line)) {
      if (!current) throw new Error('Orphan dependency snapshot');
      edges = /^ {4}(?:dependencies|optionalDependencies):\s*$/.test(line);
      continue;
    }
    if (!edges) continue;
    const dependency = /^ {6}(?:'([^']+)'|"([^"]+)"|([^\s:]+)):\s*(\S+)\s*$/.exec(line);
    if (!current || !dependency) throw new Error('Unsupported snapshot dependency');
    const name = dependency[1] ?? dependency[2] ?? dependency[3] ?? '';
    const version = dependency[4];
    const target = key(name, version ?? '');
    current.add(target);
  }
  const covered = new Set(Array.from(snapshots, (identity) => identity.split('(')[0]));
  if (covered.size !== nodes.size || [...nodes.keys()].some((identity) => !covered.has(identity)))
    throw new Error('Incomplete dependency snapshots');
  return packages.map((row) => {
    const identity = key(row.name, row.version);
    const targets = [...(nodes.get(identity) ?? [])].map((target) => {
      if (!snapshots.has(target)) throw new Error('Unresolved dependency snapshot');
      const ref = references.get(target.split('(')[0] ?? '');
      if (!ref) throw new Error('Unresolved dependency package');
      return ref;
    });
    return {
      ref: packagePurl(row.name, row.version),
      dependsOn: [...new Set(targets)].sort(compare),
    };
  });
}

/** Resolve exact pnpm peer-context snapshots from the root's non-dev importer.
 * Bundled package identities are independent evidence, not a build-tool dependency closure.
 */
export function runtimePackages(
  lock: unknown,
  packages: readonly LockedPackage[],
  bundled: readonly string[],
  installed: ReadonlySet<string>,
): Set<string> {
  function record(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new Error('Invalid lockfile runtime graph');
    return value as Record<string, unknown>;
  }
  const graph = record(lock);
  const importer = record(record(graph.importers)['.']);
  const snapshots = record(graph.snapshots);
  const known = new Set(packages.map((row) => key(row.name, row.version)));
  const runtime = new Set<string>();
  const visited = new Set<string>();
  function add(identity: string) {
    if (!known.has(identity)) throw new Error('Unknown runtime package: ' + identity);
    runtime.add(identity);
  }
  for (const identity of bundled) add(identity);
  function visit(name: string, version: unknown, optional = false) {
    if (typeof version !== 'string') throw new Error('Invalid runtime snapshot version');
    const snapshot = key(name, version);
    const identity = snapshot.split('(')[0] ?? '';
    if (!known.has(identity) || !Object.hasOwn(snapshots, snapshot))
      throw new Error('Unresolved runtime snapshot: ' + snapshot);
    if (optional && !installed.has(identity) && !runtime.has(identity)) return;
    add(identity);
    if (visited.has(snapshot)) return;
    visited.add(snapshot);
    const row = record(snapshots[snapshot]);
    for (const [child, value] of Object.entries(record(row.dependencies ?? {})))
      visit(child, value);
    for (const [child, value] of Object.entries(record(row.optionalDependencies ?? {})))
      visit(child, value, true);
  }
  for (const [name, value] of Object.entries(record(importer.dependencies ?? {})))
    visit(name, record(value).version);
  for (const [name, value] of Object.entries(record(importer.optionalDependencies ?? {})))
    visit(name, record(value).version, true);
  return runtime;
}

export function packageLicense(metadata: {
  license?: unknown;
  licenses?: unknown;
}): string {
  function name(value: unknown): string {
    if (typeof value === 'string') return value.trim();
    if (value && typeof value === 'object' && 'type' in value && typeof value.type === 'string')
      return value.type.trim();
    return '';
  }
  const primary = name(metadata.license);
  if (primary) return primary;
  if (!Array.isArray(metadata.licenses)) return 'NOASSERTION';
  const values = metadata.licenses.map(name);
  if (!values.length || values.some((value) => !value)) return 'NOASSERTION';
  // Legacy arrays do not establish whether multiple distinct grants are AND or OR.
  // Require explicit evidence instead of inventing an SPDX expression.
  const unique = [...new Set(values)];
  return unique.length === 1 ? unique[0]! : 'NOASSERTION';
}

export function sbom(lockfile: string, dependencies: readonly Dependency[]): string {
  const packages = checked(lockfile, dependencies);
  const components = packages.map((row) => {
    if (typeof row.production !== 'boolean') throw new Error('Missing dependency scope evidence');
    const [algorithm, encoded] = row.integrity.split('-');
    const hash = Buffer.from(encoded ?? '', 'base64');
    const sizes: Record<string, number> = { sha1: 20, sha256: 32, sha384: 48, sha512: 64 };
    const label: Record<string, string> = {
      sha1: 'SHA-1',
      sha256: 'SHA-256',
      sha384: 'SHA-384',
      sha512: 'SHA-512',
    };
    if (!algorithm || hash.length !== sizes[algorithm] || hash.toString('base64') !== encoded)
      throw new Error('Invalid dependency integrity digest');
    const purl = packagePurl(row.name, row.version);
    return {
      type: 'library',
      scope: row.production ? 'required' : 'excluded',
      'bom-ref': purl,
      name: row.name,
      version: row.version,
      purl,
      hashes: [{ alg: label[algorithm], content: hash.toString('hex') }],
      ...(row.license && row.license !== 'NOASSERTION'
        ? { licenses: [{ expression: row.license }] }
        : {}),
      properties: [{ name: 'omniscrobbler:production', value: String(row.production) }],
    };
  });
  return (
    JSON.stringify(
      {
        bomFormat: 'CycloneDX',
        specVersion: '1.6',
        version: 1,
        components,
        dependencies: dependencyGraph(lockfile, packages),
      },
      null,
      2,
    ) + '\n'
  );
}

function utcTimestamp(value: unknown): number {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)
  )
    return NaN;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return NaN;
  const canonical = value.length === 20 ? value.slice(0, -1) + '.000Z' : value;
  return new Date(time).toISOString() === canonical ? time : NaN;
}

export function auditPolicy(input: PolicyInput): readonly string[] {
  const issues = new Set<string>();
  try {
    sbom(input.lockfile, input.dependencies);
  } catch {
    issues.add('integrity');
  }
  if (
    !Array.isArray(input.allowedLicenses) ||
    input.allowedLicenses.some((license) => typeof license !== 'string' || !license.trim()) ||
    input.dependencies.some(
      (row) =>
        row.production &&
        (!row.license ||
          row.license === 'NOASSERTION' ||
          !input.allowedLicenses.includes(row.license)),
    )
  )
    issues.add('license');
  const now = utcTimestamp(input.now);
  if (
    !Number.isFinite(now) ||
    !Array.isArray(input.vulnerabilities) ||
    !Array.isArray(input.waivers)
  ) {
    issues.add('vulnerability');
  } else {
    const waiverKeys = new Set<string>();
    for (const waiver of input.waivers) {
      if (
        !waiver ||
        typeof waiver.id !== 'string' ||
        !waiver.id.trim() ||
        typeof waiver.reason !== 'string' ||
        !waiver.reason.trim() ||
        !(utcTimestamp(waiver.expiresAt) > now) ||
        !input.dependencies.some(
          (row) => row.name === waiver.package && row.version === waiver.version,
        )
      ) {
        issues.add('vulnerability');
        continue;
      }
      const identity = JSON.stringify([waiver.id, waiver.package, waiver.version]);
      if (waiverKeys.has(identity)) issues.add('vulnerability');
      waiverKeys.add(identity);
    }
    for (const advisory of input.vulnerabilities) {
      if (!['low', 'moderate', 'high', 'critical'].includes(advisory.severity)) {
        issues.add('vulnerability');
        continue;
      }
      if (advisory.severity !== 'high' && advisory.severity !== 'critical') continue;
      // Registry audit evidence is package-level here. Conservatively require a
      // separate waiver for every locked version; never carry a waiver to an upgrade.
      const versions = input.dependencies.filter((row) => row.name === advisory.package);
      const waived =
        versions.length > 0 &&
        versions.every((row) =>
          input.waivers.some(
            (waiver) =>
              waiver.id === advisory.id &&
              waiver.package === advisory.package &&
              waiver.version === row.version &&
              typeof waiver.reason === 'string' &&
              waiver.reason.trim().length > 0 &&
              utcTimestamp(waiver.expiresAt) > now,
          ),
        );
      if (!waived) issues.add('vulnerability');
    }
  }
  return [...issues].sort(compare);
}

function version(value: string): number[] | undefined {
  if (!/^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){0,3}$/.test(value)) return undefined;
  const parts = value.split('.').map(Number);
  return parts.every((part) => Number.isSafeInteger(part) && part <= 65535)
    ? [...parts, 0, 0, 0, 0].slice(0, 4)
    : undefined;
}

export function validateStore(input: StoreInput): readonly string[] {
  const issues: string[] = [];
  const current = version(input.version);
  const prior = version(input.previousVersion);
  let greater = false;
  if (current && prior) {
    for (let i = 0; i < 4; i++) {
      if (current[i] === prior[i]) continue;
      greater = current[i]! > prior[i]!;
      break;
    }
  }
  if (!greater) issues.push('version');
  const required = input.target === 'chrome' ? [16, 48, 128] : [48, 128];
  if (
    !['chrome', 'firefox'].includes(input.target) ||
    !required.every((size) => input.icons.some((row) => row.size === size)) ||
    input.icons.some(
      (row) =>
        !Number.isSafeInteger(row.size) ||
        row.size <= 0 ||
        row.width !== row.size ||
        row.height !== row.size,
    )
  )
    issues.push('icons');
  if (
    !input.description.trim() ||
    input.description.length > (input.target === 'chrome' ? 16_000 : 10_000)
  )
    issues.push('description');
  try {
    const url = new URL(input.privacyUrl);
    if (url.protocol !== 'https:' || url.username || url.password)
      throw new Error('Invalid privacy URL');
  } catch {
    issues.push('privacy');
  }
  if (!input.reviewerNotes.trim()) issues.push('reviewer-notes');
  if (input.target === 'firefox' && !input.reviewerParity) issues.push('reviewer-parity');
  return issues;
}

export function validateProvenance(workflow: string): readonly string[] {
  const issues: string[] = [];
  if (
    /\bwrite-all\b/.test(workflow) ||
    !/contents:\s*read\b/.test(workflow) ||
    !/id-token:\s*write\b/.test(workflow) ||
    !/attestations:\s*write\b/.test(workflow)
  )
    issues.push('permissions');
  // Accept the narrow canonical trigger used by the release workflow; any extra
  // event, branch selector, or inline alternative is rejected.
  const trigger = /^on:\s*\n([\s\S]*?)(?=^\S|$(?![\s\S]))/m.exec(workflow)?.[1]?.trimEnd();
  if (!trigger || !/^  push:\n    tags: \[(?:'v\*'|"v\*"|v\*)\]$/.test(trigger))
    issues.push('trigger');
  if (
    !/uses:\s*actions\/attest@/.test(workflow) ||
    !/subject-path:/.test(workflow) ||
    ![
      'omniscrobbler-chrome.zip',
      'omniscrobbler-firefox.zip',
      'omniscrobbler-amo-source.zip',
      'sbom.cdx.json',
    ].every((name) => workflow.includes(name))
  )
    issues.push('subjects');
  return issues;
}
