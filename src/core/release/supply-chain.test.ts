import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { packageLicense, runtimePackages } from './supply-chain-engine';
import type {
  Dependency,
  PolicyInput,
  StoreInput,
  SupplyChainImplementation,
} from './supply-chain-contract';

const modules = import.meta.glob<SupplyChainImplementation>('./supply-chain-engine.ts', {
  eager: true,
});

function api() {
  const module = modules['./supply-chain-engine.ts'];
  if (!module) throw new Error('CS-110 red-first: missing supply-chain-engine.ts');
  return module;
}

const integrity = 'sha512-' + Buffer.alloc(64, 1).toString('base64');
const dependencies: Dependency[] = [
  { name: 'alpha', version: '1.0.0', integrity, license: 'MIT', production: true },
  { name: 'beta', version: '2.0.0', integrity, license: 'Apache-2.0', production: true },
];
const lockfile = `lockfileVersion: '9.0'
packages:
  alpha@1.0.0:
    resolution: {integrity: ${integrity}}
  beta@2.0.0:
    resolution: {integrity: ${integrity}}
snapshots:
  alpha@1.0.0:
    dependencies:
      beta: 2.0.0
  beta@2.0.0: {}
`;
const sha = (value: string) => createHash('sha256').update(value).digest('hex');

function policy(overrides: Partial<PolicyInput> = {}): PolicyInput {
  return {
    lockfile,
    dependencies,
    allowedLicenses: ['MIT', 'Apache-2.0'],
    vulnerabilities: [],
    waivers: [],
    now: '2026-12-05T00:00:00Z',
    ...overrides,
  };
}

function store(overrides: Partial<StoreInput> = {}): StoreInput {
  return {
    target: 'firefox',
    version: '1.1.0',
    previousVersion: '1.0.0',
    icons: [16, 32, 48, 128].map((size) => ({ size, width: size, height: size })),
    description: 'Tracks watched and read media.',
    privacyUrl: 'https://fixture.invalid/privacy',
    reviewerNotes: 'Build steps, permission purpose and test account instructions.',
    reviewerParity: true,
    ...overrides,
  };
}

describe('CS-110 deterministic CycloneDX SBOM', () => {
  it('produces identical bytes and digest regardless of dependency order', () => {
    const a = api();
    const first = a.sbom(lockfile, dependencies);
    const second = a.sbom(lockfile, dependencies.slice().reverse());
    expect(first).toBe(second);
    expect(sha(first)).toBe(sha(second));
  });

  it('contains the expected CycloneDX format and versioned components', () => {
    const result = JSON.parse(api().sbom(lockfile, dependencies));
    expect(result.bomFormat).toBe('CycloneDX');
    expect(['1.5', '1.6']).toContain(result.specVersion);
    expect(result.dependencies).toEqual([
      { ref: 'pkg:npm/alpha@1.0.0', dependsOn: ['pkg:npm/beta@2.0.0'] },
      { ref: 'pkg:npm/beta@2.0.0', dependsOn: [] },
    ]);
    expect(result.components).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'alpha', version: '1.0.0' }),
        expect.objectContaining({ name: 'beta', version: '2.0.0' }),
      ]),
    );
  });

  it('rejects a missing lockfile dependency', () => {
    const a = api();
    expect(() => a.sbom(lockfile, dependencies.slice(0, 1))).toThrow();
    expect(() => a.sbom(lockfile.replace('beta: 2.0.0', 'beta: 3.0.0'), dependencies)).toThrow();
  });
});

describe('CS-110 dependency policy', () => {
  it('accepts the intact approved fixture', () => {
    expect(api().auditPolicy(policy())).toEqual([]);
  });

  it('rejects lockfile integrity mismatch', () => {
    const changed = dependencies.map((row) => ({ ...row, integrity: 'sha512-invalid' }));
    expect(api().auditPolicy(policy({ dependencies: changed }))).toContain('integrity');
  });

  it('rejects unknown production licenses', () => {
    const changed = dependencies.map((row) => ({ ...row, license: 'UNKNOWN' }));
    expect(api().auditPolicy(policy({ dependencies: changed }))).toContain('license');
    const unknown = dependencies.map((row) => ({ ...row, license: 'NOASSERTION' }));
    expect(
      api().auditPolicy(policy({ dependencies: unknown, allowedLicenses: ['NOASSERTION'] })),
    ).toContain('license');
  });

  it('fails on an unwaived high severity advisory', () => {
    const vulnerabilities = [{ id: 'ADV-1', package: 'alpha', severity: 'high' }] as const;
    expect(api().auditPolicy(policy({ vulnerabilities }))).toContain('vulnerability');
  });

  it('accepts only a matching unexpired documented waiver', () => {
    const a = api();
    const vulnerabilities = [{ id: 'ADV-1', package: 'alpha', severity: 'critical' }] as const;
    const waiver = {
      id: 'ADV-1',
      package: 'alpha',
      version: '1.0.0',
      expiresAt: '2027-01-01T00:00:00Z',
      reason: 'Reviewed fixture mitigation.',
    };
    expect(a.auditPolicy(policy({ vulnerabilities, waivers: [waiver] }))).toEqual([]);
    const wrongVersion = { ...waiver, version: '0.9.0' };
    expect(a.auditPolicy(policy({ vulnerabilities, waivers: [wrongVersion] }))).toContain(
      'vulnerability',
    );
    const malformed = { ...waiver, expiresAt: '2027-02-30T00:00:00Z' };
    expect(a.auditPolicy(policy({ vulnerabilities, waivers: [malformed] }))).toContain(
      'vulnerability',
    );
    expect(a.auditPolicy(policy({ vulnerabilities, waivers: [waiver, waiver] }))).toContain(
      'vulnerability',
    );
    const expired = { ...waiver, expiresAt: '2026-01-01T00:00:00Z' };
    expect(a.auditPolicy(policy({ vulnerabilities, waivers: [expired] }))).toContain(
      'vulnerability',
    );
  });
});

describe('CS-110 store dry run', () => {
  it.each(['chrome', 'firefox'] as const)('accepts a valid %s fixture', (target) => {
    expect(api().validateStore(store({ target }))).toEqual([]);
  });

  it('rejects equal and decreasing versions', () => {
    const a = api();
    expect(a.validateStore(store({ version: '1.0.0' }))).toContain('version');
    expect(a.validateStore(store({ version: '0.9.0' }))).toContain('version');
  });

  it('rejects missing or mis-sized icons', () => {
    const a = api();
    expect(a.validateStore(store({ icons: [] }))).toContain('icons');
    expect(a.validateStore(store({ icons: [{ size: 128, width: 64, height: 128 }] }))).toContain(
      'icons',
    );
  });

  it('rejects oversized descriptions and unsafe privacy links', () => {
    const a = api();
    expect(a.validateStore(store({ description: 'x'.repeat(100_000) }))).toContain('description');
    expect(a.validateStore(store({ privacyUrl: 'http://fixture.invalid' }))).toContain('privacy');
  });

  it('rejects missing reviewer instructions and AMO rebuild mismatch', () => {
    const a = api();
    expect(a.validateStore(store({ reviewerNotes: '' }))).toContain('reviewer-notes');
    expect(a.validateStore(store({ reviewerParity: false }))).toContain('reviewer-parity');
  });
});

describe('CS-110 provenance boundary', () => {
  it('rejects broad permissions and PR-triggered attestation', () => {
    const workflow =
      'on: pull_request\npermissions: write-all\nsteps:\n  - uses: actions/attest@v4';
    const result = api().validateProvenance(workflow);
    expect(result).toContain('permissions');
    expect(result).toContain('trigger');
  });

  it('rejects missing subject artifacts', () => {
    const workflow =
      'on:\n  push:\n    tags: [v*]\npermissions:\n  contents: read\n  id-token: write\n  attestations: write';
    expect(api().validateProvenance(workflow)).toContain('subjects');
    expect(api().validateProvenance(workflow)).not.toContain('trigger');
    expect(
      api().validateProvenance(workflow.replace('  push:', '  workflow_dispatch:\n  push:')),
    ).toContain('trigger');
  });
});


describe('CS-110.1 runtime dependency evidence', () => {
  it('includes bundled dev dependencies and traverses only the runtime importer graph', () => {
    const packages = [
      ...dependencies,
      { name: 'tool', version: '3.0.0', integrity },
      { name: 'binding', version: '4.0.0', integrity },
    ];
    const lock = {
      importers: {
        '.': {
          dependencies: { alpha: { version: '1.0.0' } },
          devDependencies: { tool: { version: '3.0.0' } },
        },
      },
      snapshots: {
        'alpha@1.0.0': { dependencies: { beta: '2.0.0' } },
        'beta@2.0.0': {},
        'tool@3.0.0': { optionalDependencies: { binding: '4.0.0' } },
        'binding@4.0.0': {},
      },
    };
    const result = runtimePackages(lock, packages, ['tool@3.0.0'], new Set());
    expect([...result].sort()).toEqual(['alpha@1.0.0', 'beta@2.0.0', 'tool@3.0.0']);
    expect(() => runtimePackages(lock, packages, ['missing@1.0.0'], new Set())).toThrow();
  });

  it('preserves unknown build-only components but fails closed for shipped ones', () => {
    const rows = dependencies.map((row) =>
      row.name === 'beta' ? { ...row, production: false, license: 'NOASSERTION' } : row,
    );
    const document = api().sbom(lockfile, rows);
    expect(sha(document)).toBe(sha(api().sbom(lockfile, rows.slice().reverse())));
    expect(JSON.parse(document).components).toContainEqual(
      expect.objectContaining({ name: 'beta', scope: 'excluded' }),
    );
    expect(api().auditPolicy(policy({ dependencies: rows }))).toEqual([]);
    const shipped = rows.map((row) => ({ ...row, production: true }));
    expect(api().auditPolicy(policy({ dependencies: shipped }))).toContain('license');
    expect(api().auditPolicy(policy({ dependencies, allowedLicenses: ['MIT'] }))).toContain(
      'license',
    );
  });

  it('reads legacy license fields without inventing license grants', () => {
    expect(packageLicense({ license: { type: 'MIT' } })).toBe('MIT');
    expect(packageLicense({ licenses: [{ type: 'MIT' }] })).toBe('MIT');
    expect(packageLicense({ licenses: ['MIT', 'Apache-2.0'] })).toBe('NOASSERTION');
    expect(packageLicense({})).toBe('NOASSERTION');
  });
});
