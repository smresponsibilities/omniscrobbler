const assert = require('node:assert/strict');
const test = require('node:test');
const { probeListenBrainzIdentification } = require('./listenbrainz-identification.cjs');
const build = { sha: 'exact-candidate', digest: 'asset-inventory', version: '1.2.3' };

function fixture(background) {
  const page = {
    goto: async () => {},
    close: async () => {},
    evaluate: (operation, args) => (args ? operation(args) : Promise.resolve('159.0.8154.112')),
  };
  return {
    url: 'chrome-extension://fixture',
    ctx: { newPage: async () => page },
    worker: { evaluate: background ?? page.evaluate },
  };
}

test('receives the exact identifying header in both contexts, only on loopback', async () => {
  const result = await probeListenBrainzIdentification(fixture(), async () => build);
  assert.equal(result.status, 'PASS');
  assert.equal(result.realProviderRequests, 0);
  assert.equal(result.browserVersion, '159.0.8154.112');
  assert.deepEqual(result.contexts.options, {
    requestCount: 1,
    completed: true,
    exactHeader: true,
  });
  assert.deepEqual(result.contexts.background, result.contexts.options);
});

test('fails when a browser delivers the request but strips the identifying header', async () => {
  const app = fixture(
    async (_operation, { endpoint }) =>
      (await fetch(endpoint, { headers: { 'User-Agent': 'Generic browser' } })).status === 204,
  );
  const result = await probeListenBrainzIdentification(app, async () => build);
  assert.equal(result.status, 'FAIL');
  assert.equal(result.contexts.background.requestCount, 1);
  assert.equal(result.contexts.background.exactHeader, false);
});

test('blocked transport is not a pass and no raw error or token is recorded', async () => {
  const app = fixture(() => {
    throw new Error('Fixture-only potential secret');
  });
  const result = await probeListenBrainzIdentification(app, async () => build);
  assert.equal(result.status, 'NOT_RUN');
  assert.equal(result.contexts.background.requestCount, 0);
  assert(!JSON.stringify(result).includes('potential secret'));
});
