import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { compareInventory, inventory, verifyRuntime } from './omni-test.mjs';
import { focusedSuites, reusableEvidence, renderEvidence } from './omni-test-evidence.mjs';
import { normalizeProbeOrigin, siteProbeScript } from './omni-test-site-probe.mjs';

test('inventory is deterministic and detects changed, missing and extra bytes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'omni-lab-'));
  try {
    mkdirSync(join(dir, 'chunks'));
    writeFileSync(join(dir, 'manifest.json'), '{}');
    writeFileSync(join(dir, 'chunks', 'a.js'), 'first');
    const initial = inventory(dir);
    assert.equal(initial.length, 2);
    assert.equal(compareInventory(initial, inventory(dir)), true);
    writeFileSync(join(dir, 'chunks', 'a.js'), 'second');
    assert.equal(compareInventory(initial, inventory(dir)), false);
    writeFileSync(join(dir, 'chunks', 'a.js'), 'first');
    writeFileSync(join(dir, 'extra.js'), 'extra');
    assert.equal(compareInventory(initial, inventory(dir)), false);
    rmSync(join(dir, 'extra.js'));
    rmSync(join(dir, 'manifest.json'));
    assert.equal(compareInventory(initial, inventory(dir)), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('runtime proof rejects old builds, stale reports and mismatched served bytes', () => {
  const now = 1000000;
  const stamp = { buildId: 'new', version: '1.0.0', files: [['a.js', 'hash']] };
  const proof = { ...stamp, runtimeId: 'extension', at: now };
  assert.equal(verifyRuntime(stamp, proof, now), true);
  assert.equal(verifyRuntime(stamp, { ...proof, buildId: 'old' }, now), false);
  assert.equal(verifyRuntime(stamp, { ...proof, at: now - 600001 }, now), false);
  assert.equal(verifyRuntime(stamp, { ...proof, files: [] }, now), false);
  assert.equal(verifyRuntime(stamp, { ...proof, runtimeId: '' }, now), false);
});

test('only exact complete synthetic passes are reusable', () => {
  const commands = focusedSuites.all;
  const sha = 'a'.repeat(40);
  const report = {
    schema: 1,
    scope: 'synthetic-regression',
    status: 'PASS',
    sha,
    target: 'chrome',
    suite: 'all',
    environment: { node: process.version, pnpm: '10.6.5', platform: process.platform },
    startedAt: '2026-12-10T00:00:00Z',
    results: commands.map((args) => ({ args, status: 'PASS', durationMs: 1 })),
  };
  const reuse = (value) => reusableEvidence(value, sha, 'chrome', 'all', commands);
  assert.equal(reuse(report), true);
  assert.equal(reuse({ ...report, sha: 'b'.repeat(40) }), false);
  assert.equal(reuse({ ...report, status: 'FAIL' }), false);
  assert.equal(reuse({ ...report, scope: 'live-acceptance' }), false);
  assert.equal(reuse({ ...report, results: report.results.slice(1) }), false);
  assert.equal(reuse({ ...report, environment: { ...report.environment, node: 'v0' } }), false);
  assert.match(renderEvidence(report), /synthetic regression only/);
  assert.match(renderEvidence(report), /pnpm test:lab/);
});

test('site probe accepts only an origin and optional integer tab', () => {
  assert.equal(normalizeProbeOrigin('https://mangadex.org/'), 'https://mangadex.org');
  for (const value of [
    'file:///tmp/private',
    'https://user:secret@example.org/',
    'https://example.org/private',
    'https://example.org/?secret=1',
    'https://example.org/#secret',
  ]) {
    assert.throws(() => normalizeProbeOrigin(value));
  }
  assert.throws(() => siteProbeScript('https://example.org', -1));
  assert.throws(() => siteProbeScript('https://example.org', 1.5));
  const script = siteProbeScript('https://mangadex.org', 42);
  assert.doesNotThrow(() => new Function(script));
  assert.match(script, /triage-inspect/);
  assert.doesNotMatch(script, /permissions\.request|storage\.local\.set|cancel-scrobble/);
});
