import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type {
  AuditResult,
  DisclosureInput,
  ReleaseEntry,
  ReleaseImplementation,
  SourceEntry,
  StoreTarget,
  VerificationInput,
} from './release-contract';

const implementations = import.meta.glob<ReleaseImplementation>('./engine.ts', { eager: true });

function implementation(): ReleaseImplementation {
  const module = implementations['./engine.ts'];
  if (!module) throw new Error('CS-103 red-first: missing release engine.ts');
  return module;
}

const COMMIT = 'c6fccbe3224656751ee1bc575944f2a3a8d7ed69';
const ROOT = join(import.meta.dirname, '..', '..', '..');
const targets: StoreTarget[] = ['chrome', 'firefox'];
const bytes = (value: string) => new TextEncoder().encode(value);
const sha = (value: Uint8Array) => createHash('sha256').update(value).digest('hex');

function entry(path: string, content = 'fixture'): ReleaseEntry {
  return { path, bytes: bytes(content), mode: 0o100644, modifiedAt: 1_800_000_000_000 };
}

function source(path: string, tracked = true): SourceEntry {
  return { ...entry(path), tracked };
}

function manifest(target: StoreTarget) {
  return {
    name: 'OmniScrobbler',
    version: '1.0.0',
    manifest_version: 3,
    incognito: 'not_allowed',
    permissions: ['storage', 'alarms', 'scripting', 'identity', 'activeTab'],
    optional_permissions: ['notifications'],
    optional_host_permissions: ['*://*/*'],
    content_security_policy: { extension_pages: "script-src 'self'; object-src 'self'" },
    ...(target === 'firefox'
      ? {
          browser_specific_settings: {
            gecko: {
              id: 'omniscrobbler@shivammahajan.com',
              strict_min_version: '153.0',
              data_collection_permissions: {
                required: ['none'],
                optional: [
                  'authenticationInfo',
                  'browsingActivity',
                  'websiteActivity',
                  'websiteContent',
                ],
              },
            },
            gecko_android: { strict_min_version: '142.0' },
          },
        }
      : {}),
  };
}

function files(target: StoreTarget): ReleaseEntry[] {
  return [
    entry('manifest.json', JSON.stringify(manifest(target))),
    entry('chunks/main.js', 'export const value = 1;'),
    entry('popup.html', '<script type="module" src="chunks/main.js"></script>'),
  ];
}

// Independent central-directory reader: asserts archive bytes, not a packer's metadata claim.
function zipEntries(data: Uint8Array) {
  const zip = Buffer.from(data);
  const end = zip.length - 22;
  expect(zip.readUInt32LE(end)).toBe(0x06054b50);
  const count = zip.readUInt16LE(end + 10);
  let offset = zip.readUInt32LE(end + 16);
  const entries = [];
  for (let i = 0; i < count; i++) {
    expect(zip.readUInt32LE(offset)).toBe(0x02014b50);
    const length = zip.readUInt16LE(offset + 28);
    const extra = zip.readUInt16LE(offset + 30);
    const comment = zip.readUInt16LE(offset + 32);
    entries.push({
      path: zip.toString('utf8', offset + 46, offset + 46 + length),
      time: zip.readUInt32LE(offset + 12),
      mode: zip.readUInt32LE(offset + 38) >>> 16,
    });
    offset += 46 + length + extra + comment;
  }
  return entries;
}

function clean(result: AuditResult) {
  expect(result.issues).toEqual([]);
}

describe('CS-103 deterministic extension archives', () => {
  it.each(targets)('%s is byte-identical across reordered clean inputs', (target) => {
    const api = implementation();
    const input = files(target);
    const changed = input
      .slice()
      .reverse()
      .map((file) => ({ ...file, mode: 0o100755, modifiedAt: 0 }));
    const first = api.packExtension(target, input);
    const second = api.packExtension(target, changed);
    expect(first).toEqual(second);
    expect(sha(first)).toBe(sha(second));
  });

  it('sorts paths and normalizes ZIP timestamps and file modes', () => {
    const result = zipEntries(implementation().packExtension('chrome', files('chrome')));
    expect(result.map((file) => file.path)).toEqual([
      'chunks/main.js',
      'manifest.json',
      'popup.html',
    ]);
    expect(result.every((file) => file.time === 0x00210000 && file.mode === 0o100644)).toBe(true);
  });

  it.each(['../escape.js', '/absolute.js', 'chunks\\escape.js', 'chunks/main.js'])(
    'rejects unsafe or duplicate archive path %s',
    (path) => {
      expect(() =>
        implementation().packExtension('chrome', [...files('chrome'), entry(path)]),
      ).toThrow(/path|duplicate/i);
    },
  );

  it.each(['src/main.ts', 'tests/fixture.js', 'chunks/main.js.map', '.env', 'node_modules/a.js'])(
    'rejects non-release file %s',
    (path) => {
      expect(() =>
        implementation().packExtension('firefox', [...files('firefox'), entry(path)]),
      ).toThrow(/file|path/i);
    },
  );
});

describe('CS-103 AMO reviewer source', () => {
  const tracked = [
    source('package.json'),
    source('pnpm-lock.yaml'),
    source('wxt.config.ts'),
    source('src/entrypoints/background.ts'),
    source('LICENSE'),
  ];

  it('includes tracked build inputs and excludes local files', () => {
    const api = implementation();
    const local = [
      '.git/config',
      'node_modules/a.js',
      '.output/firefox.zip',
      '.wxt/cache.json',
      '.env.local',
      '.cache/token',
    ].map((path) => source(path, false));
    const result = api.packSource([...tracked, ...local], COMMIT, sha(bytes('firefox')));
    const names = zipEntries(result.archive).map((file) => file.path);
    expect(names).toEqual(expect.arrayContaining(tracked.map((file) => file.path)));
    expect(names).not.toEqual(expect.arrayContaining(local.map((file) => file.path)));
    for (const file of local) expect(names).not.toContain(file.path);
  });

  it('reproduces source archive bytes across input order and metadata', () => {
    const api = implementation();
    const digest = sha(bytes('firefox'));
    const first = api.packSource(tracked, COMMIT, digest);
    const second = api.packSource(
      tracked
        .slice()
        .reverse()
        .map((file) => ({ ...file, modifiedAt: 0, mode: 0o100755 })),
      COMMIT,
      digest,
    );
    expect(first.archive).toEqual(second.archive);
    expect(first.reviewerInstructions).toBe(second.reviewerInstructions);
  });

  it('includes exact build commands, toolchain and Firefox digest in reviewer instructions', () => {
    const digest = sha(bytes('firefox'));
    const result = implementation().packSource(tracked, COMMIT, digest);
    const instructions = result.reviewerInstructions;
    for (const value of [
      COMMIT,
      digest,
      'pnpm@10.6.5',
      'Node',
      'pnpm install --frozen-lockfile',
      'pnpm build:firefox',
      'SHA-256',
    ]) {
      expect(instructions).toContain(value);
    }
  });

  it.each(['.env.production', 'private.pem', '.git/config', 'node_modules/a.js', '.output/a.zip'])(
    'fails closed on forbidden tracked source %s',
    (path) => {
      expect(() =>
        implementation().packSource([...tracked, source(path)], COMMIT, sha(bytes('firefox'))),
      ).toThrow(/source|file|secret|path/i);
    },
  );
});

describe('CS-103 manifest and permission audit', () => {
  it.each(targets)('accepts the minimal %s MV3 manifest', (target) => {
    clean(implementation().auditManifest(target, manifest(target)));
  });

  it.each(targets)('requires explicit private-window denial in %s', (target) => {
    for (const incognito of [undefined, 'spanning', 'split']) {
      expect(
        implementation().auditManifest(target, { ...manifest(target), incognito }).issues,
      ).toContainEqual({ code: 'permission', path: 'manifest.json' });
    }
  });

  it.each([
    { patch: { manifest_version: 2 }, code: 'manifest-version' },
    { patch: { permissions: ['storage', 'tabs'] }, code: 'permission' },
    { patch: { permissions: ['storage'] }, code: 'permission' },
    { patch: { optional_permissions: ['downloads'] }, code: 'permission' },
    { patch: { optional_permissions: [] }, code: 'permission' },
    { patch: { optional_permissions: ['notifications', 'tabs'] }, code: 'permission' },
    { patch: { host_permissions: ['<all_urls>'] }, code: 'host-permission' },
    { patch: { optional_host_permissions: ['<all_urls>'] }, code: 'host-permission' },
    {
      patch: { content_scripts: [{ matches: ['*://*/*'], js: ['main.js'] }] },
      code: 'host-permission',
    },
    {
      patch: { content_security_policy: { extension_pages: "script-src 'unsafe-eval'" } },
      code: 'csp',
    },
    {
      patch: { content_security_policy: { extension_pages: 'script-src https://cdn.invalid' } },
      code: 'csp',
    },
  ])('rejects manifest drift: $code', ({ patch, code }) => {
    const result = implementation().auditManifest('chrome', { ...manifest('chrome'), ...patch });
    expect(result.issues).toEqual(expect.arrayContaining([expect.objectContaining({ code })]));
  });

  it.each([
    {},
    { gecko: { id: 'wrong@invalid', strict_min_version: '153.0' } },
    {
      gecko: {
        id: 'omniscrobbler@shivammahajan.com',
        strict_min_version: '100.0',
        data_collection_permissions: { required: ['browsingActivity'] },
      },
    },
  ])('rejects invalid Gecko identity/version/consent: %j', (settings) => {
    const result = implementation().auditManifest('firefox', {
      ...manifest('firefox'),
      browser_specific_settings: settings,
    });
    expect(result.issues).toContainEqual(expect.objectContaining({ code: 'gecko' }));
  });
  it.each([
    ['140.0', '142.0'],
    ['152.0', '142.0'],
    ['153.0', '153.0'],
  ])('rejects desktop/Android support floor drift (%s / %s)', (desktop, android) => {
    const baseline = manifest('firefox');
    expect(baseline.browser_specific_settings).toBeDefined();
    const settings = baseline.browser_specific_settings!;
    const result = implementation().auditManifest('firefox', {
      ...baseline,
      browser_specific_settings: {
        gecko: { ...settings.gecko, strict_min_version: desktop },
        gecko_android: { ...settings.gecko_android, strict_min_version: android },
      },
    });
    expect(result.issues).toContainEqual(expect.objectContaining({ code: 'gecko' }));
  });
});

describe('CS-103 bundle hygiene and compiler exception', () => {
  it('accepts local packaged scripts and ordinary remote API data URLs', () => {
    clean(
      implementation().auditBundle(
        [...files('chrome'), entry('api.js', 'fetch("https://api.trakt.tv/sync/history");')],
        [],
      ),
    );
  });

  it.each([
    {
      path: 'remote.html',
      content: '<script src="https://cdn.invalid/a.js"></script>',
      code: 'remote-code',
    },
    { path: 'remote.js', content: 'import("https://cdn.invalid/a.js");', code: 'remote-code' },
    { path: 'bad.js', content: 'node.innerHTML = input;', code: 'html-sink' },
    { path: 'bad.svelte', content: '{@html input}', code: 'html-sink' },
    { path: 'bad.js', content: 'eval(input);', code: 'dynamic-code' },
    { path: 'bad.js', content: 'new Function(input);', code: 'dynamic-code' },
    { path: 'bad.js', content: String.fromCodePoint(0xffff), code: 'noncharacter' },
    { path: 'bad.js', content: String.fromCodePoint(0x1fffe), code: 'noncharacter' },
    { path: 'bad.js', content: String.fromCodePoint(0xfdd0), code: 'noncharacter' },
    { path: 'bad.js', content: String.raw`const end = "\uffff";`, code: 'noncharacter' },
    { path: 'main.js.map', content: '{}', code: 'forbidden-file' },
  ])('rejects $code in $path', ({ path, content, code }) => {
    const result = implementation().auditBundle([entry(path, content)], []);
    expect(result.issues).toContainEqual(expect.objectContaining({ code, path }));
  });

  it('rejects malformed UTF-8 in executable text', () => {
    const file = { ...entry('bad.js'), bytes: new Uint8Array([0xc0, 0xaf]) };
    const result = implementation().auditBundle([file], []);
    expect(result.issues).toContainEqual(expect.objectContaining({ code: 'invalid-utf8' }));
  });

  it('permits only the exact reviewed compiler expression and emits a reviewer note', () => {
    const file = entry('chunks/tracker.js', 'template.innerHTML = html;');
    const exception = {
      path: file.path,
      sha256: sha(file.bytes),
      expression: 'template.innerHTML = html;',
      occurrences: 1,
    };
    const api = implementation();
    const result = api.auditBundle([file], [exception]);
    clean(result);
    expect(result.reviewerNotes.join(' ')).toContain(file.path);
    const changed = entry(file.path, 'template.innerHTML = html; node.innerHTML = user;');
    expect(api.auditBundle([changed], [exception]).issues).not.toHaveLength(0);
    expect(api.auditBundle([file], []).issues).not.toHaveLength(0);
  });
});

const disclosure = [
  'No telemetry or analytics. Local IndexedDB history and browser.storage.local settings.',
  'No data leaves your browser except with explicit consent to connected services.',
  'storage: local data; alarms: scheduling; scripting: opt-in injection;',
  'identity: authentication; activeTab: user-initiated access.',
  'Notifications: optional, local aggregate counts.',
  'Optional host access per origin; no default granted sites.',
  'Trakt: https://api.trakt.tv; authentication and media progress.',
  'Kitsu: disabled. NeoDB: existing accounts only; user-configured endpoint.',
  'Webhook: user-configured endpoint, consent and optional local network access.',
].join(' ');

function disclosures(): DisclosureInput {
  return {
    privacy: disclosure,
    chrome: disclosure,
    firefox: disclosure,
    manifests: { chrome: manifest('chrome'), firefox: manifest('firefox') },
    destinations: [
      {
        id: 'trakt',
        availability: 'active',
        connectionAvailability: 'active',
        endpointKind: 'fixed',
        origins: ['https://api.trakt.tv'],
      },
      {
        id: 'kitsu',
        availability: 'disabled',
        connectionAvailability: 'disabled',
        endpointKind: 'fixed',
        origins: ['https://kitsu.io'],
      },
      {
        id: 'neodb',
        availability: 'active',
        connectionAvailability: 'disabled',
        endpointKind: 'configured',
        origins: [],
      },
      {
        id: 'webhook',
        availability: 'active',
        connectionAvailability: 'active',
        endpointKind: 'configured',
        origins: [],
      },
    ],
  };
}

describe('CS-103 privacy and store parity', () => {
  it('accepts a disclosure matching both manifests and destination capabilities', () => {
    clean(implementation().auditPrivacy(disclosures()));
  });

  it.each(['privacy', 'chrome', 'firefox'] as const)('rejects missing activeTab in %s', (key) => {
    const input = disclosures();
    const result = implementation().auditPrivacy({
      ...input,
      [key]: input[key].replace('activeTab: user-initiated access.', ''),
    });
    expect(result.issues).toContainEqual(expect.objectContaining({ code: 'disclosure' }));
  });

  it.each([
    ['Notifications: optional, local aggregate counts.', 'Notifications: mandatory.'],
    ['Kitsu: disabled.', 'Kitsu: supported.'],
    ['https://api.trakt.tv', 'https://wrong.invalid'],
    ['Local IndexedDB history', 'All history in browser.storage.local'],
    ['existing accounts only', 'new connections supported'],
    ['user-configured endpoint, consent', 'automatic sync'],
  ])('rejects misleading disclosure %s', (old, replacement) => {
    const input = disclosures();
    const result = implementation().auditPrivacy({
      ...input,
      privacy: input.privacy.replace(old, replacement),
    });
    expect(result.issues).toContainEqual(expect.objectContaining({ code: 'disclosure' }));
  });

  it('checks the actual tracked privacy and store texts, not only fixture prose', () => {
    const input = disclosures();
    clean(
      implementation().auditPrivacy({
        ...input,
        privacy: readFileSync(join(ROOT, 'PRIVACY.md'), 'utf8'),
        chrome: readFileSync(join(ROOT, 'store/chrome/full-description.txt'), 'utf8'),
        firefox: readFileSync(join(ROOT, 'store/firefox/full-description.txt'), 'utf8'),
      }),
    );
  });
});

function verification(): VerificationInput {
  const chrome = bytes('chrome archive');
  const firefox = bytes('firefox archive');
  const good: AuditResult = { issues: [], reviewerNotes: [] };
  return {
    commit: COMMIT,
    builds: { chrome: [chrome, chrome.slice()], firefox: [firefox, firefox.slice()] },
    source: bytes('source archive'),
    reviewerFirefox: firefox.slice(),
    checks: { manifest: good, bundle: good, privacy: good, source: good },
  };
}

describe('CS-103 fail-closed verification manifest', () => {
  it('returns actual SHA-256 values and a successful machine-readable gate', () => {
    const input = verification();
    const report = implementation().verifyRelease(input);
    expect(report).toMatchObject({
      commit: COMMIT,
      passed: true,
      exitCode: 0,
      issues: [],
      sha256: {
        chrome: sha(input.builds.chrome[0]),
        firefox: sha(input.builds.firefox[0]),
        source: sha(input.source),
      },
    });
    expect(JSON.parse(JSON.stringify(report))).toEqual(report);
  });

  it.each(targets)('rejects a different second %s rebuild', (target) => {
    const input = verification();
    const result = implementation().verifyRelease({
      ...input,
      builds: { ...input.builds, [target]: [input.builds[target][0], bytes('different')] },
    });
    expect(result).toMatchObject({ passed: false, exitCode: 1 });
    expect(result.issues).toContainEqual(expect.objectContaining({ code: 'reproducibility' }));
  });

  it('rejects reviewer rebuild mismatch', () => {
    const result = implementation().verifyRelease({
      ...verification(),
      reviewerFirefox: bytes('different'),
    });
    expect(result).toMatchObject({ passed: false, exitCode: 1 });
    expect(result.issues).toContainEqual(expect.objectContaining({ code: 'reviewer-parity' }));
  });

  it.each(['manifest', 'bundle', 'privacy', 'source'] as const)(
    'rejects failed or missing %s audit',
    (key) => {
      const api = implementation();
      const input = verification();
      const checks = { ...input.checks };
      delete checks[key];
      const missing = api.verifyRelease({ ...input, checks });
      expect(missing).toMatchObject({ passed: false, exitCode: 1 });
      expect(missing.issues).toContainEqual(expect.objectContaining({ code: 'missing-check' }));
      const failed = api.verifyRelease({
        ...input,
        checks: {
          ...input.checks,
          [key]: { issues: [{ code: 'disclosure', path: key }], reviewerNotes: [] },
        },
      });
      expect(failed).toMatchObject({ passed: false, exitCode: 1 });
    },
  );
});
