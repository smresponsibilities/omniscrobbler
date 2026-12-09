import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { compareInventory, inventory, verifyRuntime } from './omni-test.mjs';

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
