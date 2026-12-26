import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const cli = fileURLToPath(new URL('./publish.mjs', import.meta.url));
// Exercise the real CLI through payload construction; every fetch is intercepted.
const intercept =
  'data:text/javascript,' +
  encodeURIComponent(`
  globalThis.fetch = async (url, init) => {
    console.log('fixture:fetch');
    if (String(url) === 'https://oauth2.googleapis.com/token')
      return Response.json({access_token: 'fixture-token'});
    const body = init.body instanceof FormData ? await init.body.get('upload').text() : String(init.body);
    console.log('fixture:upload=' + body);
    throw new Error('fixture stopped before network');
  };
`);

for (const target of ['chrome', 'firefox']) {
  for (const scenario of ['both', 'stale-only', 'empty']) {
    test(target + ' publisher selects only the named candidate: ' + scenario, (t) => {
      const cwd = mkdtempSync(join(tmpdir(), 'omni-publish-selection-'));
      t.after(() => rmSync(cwd, { recursive: true, force: true }));
      const output = join(cwd, '.output');
      mkdirSync(output);
      writeFileSync(join(cwd, 'package.json'), JSON.stringify({ version: '1.0.0' }));
      writeFileSync(join(output, 'aaa-old-' + target + '.zip'), 'stale');
      if (scenario !== 'stale-only')
        writeFileSync(
          join(output, 'omniscrobbler-' + target + '.zip'),
          scenario === 'empty' ? '' : 'expected',
        );
      const result = spawnSync(process.execPath, ['--import', intercept, cli, target], {
        cwd,
        encoding: 'utf8',
        env: {
          CHROME_PUBLISHER_ID: 'publisher',
          CHROME_EXTENSION_ID: 'a'.repeat(32),
          CHROME_CLIENT_ID: 'fixture',
          CHROME_CLIENT_SECRET: 'fixture',
          CHROME_REFRESH_TOKEN: 'fixture',
          AMO_EXTENSION_ID: 'addon@example.test',
          AMO_JWT_ISSUER: 'fixture',
          AMO_JWT_SECRET: 'fixture',
        },
      });
      assert.ifError(result.error);
      assert.equal(result.status, 1);
      if (scenario === 'both') {
        assert.match(result.stdout, /fixture:upload=expected/);
        assert.match(result.stderr, /fixture stopped before network/);
      } else {
        assert.doesNotMatch(result.stdout, /fixture:fetch/);
        assert.match(result.stderr, /omniscrobbler-(chrome|firefox)\.zip/);
      }
    });
  }
}
