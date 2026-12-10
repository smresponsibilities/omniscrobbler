import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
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
