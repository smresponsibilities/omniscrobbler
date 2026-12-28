import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { sourceId, verifyControls } from './ui-control-gate.mjs';

test('control inventory detects new components, same-count edits and missing journeys', () => {
  const root = mkdtempSync(join(tmpdir(), 'omni-controls-'));
  try {
    mkdirSync(join(root, 'src'));
    const path = 'src/Panel.svelte';
    const original = Buffer.from('<button>Save</button>');
    const file = join(root, path);
    writeFileSync(file, original);
    const manifest = {
      schema: 1,
      components: {
        [path]: {
          source: sourceId(original),
          status: 'partial',
          journeys: ['save'],
        },
      },
    };
    const harness = "await check('save', async () => {});";
    assert.equal(verifyControls(root, manifest, harness), 1);
    assert.throws(() => verifyControls(root, manifest, ''), /unknown journey/);
    writeFileSync(file, '<button>Delete</button>');
    assert.throws(() => verifyControls(root, manifest, harness), /review changed/);
    writeFileSync(file, original + '<input />');
    assert.throws(() => verifyControls(root, manifest, harness), /review changed/);
    writeFileSync(file, original);
    writeFileSync(join(root, 'src/Extra.svelte'), '<button>New</button>');
    assert.throws(() => verifyControls(root, manifest, harness), /inventory changed/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the checked-in inventory binds executable Firefox controls without weakening source or Chromium checks', () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const manifest = JSON.parse(
    readFileSync(join(root, 'tests/browser/ui-control-inventory.json'), 'utf8'),
  );
  const harness = readFileSync(join(root, 'tests/browser/ui-acceptance.cjs'), 'utf8');
  const manual = manifest.components['src/entrypoints/options/ManualHistoryForm.svelte'];
  assert(verifyControls(root, manifest, harness) > 0);
  manual.journeys = ['firefox:history-query'];
  assert.throws(
    () => verifyControls(root, manifest, harness),
    /missing required installed journey firefox:manual-history/,
  );
  manual.journeys = ['firefox:manual-history'];
  assert.throws(
    () => verifyControls(root, manifest, harness),
    /missing required installed journey firefox:manual-history-draft/,
  );
  manual.journeys = [
    'firefox:manual-history',
    'firefox:manual-history-draft',
    'firefox:history-query',
  ];
  assert.throws(
    () => verifyControls(root, manifest, harness),
    /unknown journey firefox:history-query/,
  );
  manual.journeys = ['firefox:manual-history', 'firefox:manual-history-draft'];
  assert.throws(() => verifyControls(root, manifest, ''), /unknown journey account-form-cancel/);
});
