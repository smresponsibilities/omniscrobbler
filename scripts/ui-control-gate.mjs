import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { firefoxJourneyReferences } from './ui-control-firefox.mjs';

export function sourceId(source) {
  return createHash('sha1')
    .update('blob ' + source.length + '\0')
    .update(source)
    .digest('hex');
}

function components(root, relative = 'src') {
  return readdirSync(join(root, relative), { withFileTypes: true }).flatMap((entry) => {
    const path = relative + '/' + entry.name;
    if (entry.isDirectory()) return components(root, path);
    return entry.isFile() && path.endsWith('.svelte') ? [path] : [];
  });
}

export function verifyControls(root, manifest, harness) {
  assert.equal(manifest.schema, 1);
  const actual = components(root).sort();
  assert.deepEqual(
    Object.keys(manifest.components).sort(),
    actual,
    'UI component inventory changed',
  );
  for (const path of actual) {
    const entry = manifest.components[path];
    const source = readFileSync(join(root, path));
    assert.equal(entry.source, sourceId(source), path + ': review changed component source');
    assert.equal(entry.status, 'partial', path + ': no automatic full-coverage claims');
    assert(Array.isArray(entry.journeys), path + ': missing journey inventory');
    const required = firefoxJourneyReferences(path);
    for (const journey of required)
      assert(
        entry.journeys.includes(journey),
        path + ': missing required installed journey ' + journey,
      );
    for (const journey of entry.journeys) {
      const external =
        journey === 'trakt-device-transport-fixture' &&
        path === 'src/entrypoints/options/TraktDeviceCode.svelte' &&
        [
          'PASS code rendered, safe link opened, cancel aborted in-flight poll and cleared UI',
          'PASS device error cleared UI and stopped polling',
          'PASS success stored mocked credentials and closed the device UI',
        ].every((marker) =>
          readFileSync(join(root, '.github/workflows/trakt-device-probe.yml'), 'utf8').includes(
            marker,
          ),
        );
      assert(
        external ||
          required.includes(journey) ||
          (!journey.startsWith('firefox:') && harness.includes("await check('" + journey + "',")),
        path + ': unknown journey ' + journey,
      );
    }
  }
  return actual.length;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const manifest = JSON.parse(readFileSync('tests/browser/ui-control-inventory.json', 'utf8'));
  const harness = readFileSync('tests/browser/ui-acceptance.cjs', 'utf8');
  console.log('Reviewed UI components:', verifyControls('.', manifest, harness));
  console.log(
    'Partial coverage only; native and dynamic controls still require interaction evidence.',
  );
}
