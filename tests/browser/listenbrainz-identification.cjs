const assert = require('node:assert/strict');
const { once } = require('node:events');
const http = require('node:http');

const contact = 'https://github.com/smresponsibilities/omniscrobbler/issues';
const contexts = ['options', 'background'];

/** A wire-level capability probe, not a provider request or a consent-grant oracle. */
async function probeListenBrainzIdentification(app, verifyServedBuild) {
  const page = await app.ctx.newPage();
  let server;
  try {
    await page.goto(app.url + '/options.html');
    const build = await verifyServedBuild(page);
    assert(build?.sha && build?.digest, 'Identifying-header probe requires exact installed bytes');
    assert.match(build.version, /^[A-Za-z0-9._-]{1,40}$/);
    const browserVersion = await page.evaluate(
      () => /(?:Chrome|Chromium)\/([0-9.]+)/.exec(navigator.userAgent)?.[1] ?? 'unknown',
    );
    const expected = `OmniScrobbler/${build.version} (${contact})`;
    const observations = Object.fromEntries(contexts.map((name) => [name, []]));
    server = http.createServer((req, res) => {
      const name = req.url?.substring(1);
      if (!Object.hasOwn(observations, name) || !['GET', 'OPTIONS'].includes(req.method)) {
        res.writeHead(404).end();
        return;
      }
      res.setHeader('Access-Control-Allow-Origin', app.url);
      res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'User-Agent');
      res.setHeader('Access-Control-Allow-Private-Network', 'true');
      if (req.method === 'OPTIONS') {
        res.writeHead(204).end();
        return;
      }
      observations[name].push(req.headers['user-agent'] === expected);
      res.writeHead(204).end();
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address();
    const result = {};
    for (const [name, target] of [
      ['options', page],
      ['background', app.worker],
    ]) {
      let completed = false;
      try {
        completed = await target.evaluate(
          async ({ endpoint, userAgent }) => {
            const response = await fetch(endpoint, {
              headers: new Headers({ 'User-Agent': userAgent }),
              cache: 'no-store',
              credentials: 'omit',
              redirect: 'error',
              signal: AbortSignal.timeout(5000),
            });
            return response.status === 204;
          },
          { endpoint: `http://127.0.0.1:${port}/${name}`, userAgent: expected },
        );
      } catch {
        // Never log the request, browser profile data, or raw rejection.
      }
      const seen = observations[name];
      result[name] = {
        requestCount: seen.length,
        completed,
        exactHeader: seen.length === 1 && seen[0] === true,
      };
    }
    const observationsList = Object.values(result);
    const status = observationsList.some(
      ({ requestCount, exactHeader }) => requestCount && !exactHeader,
    )
      ? 'FAIL'
      : observationsList.every(({ completed, exactHeader }) => completed && exactHeader)
        ? 'PASS'
        : 'NOT_RUN';
    return {
      scope: 'installed-chromium-standard-fetch-header-loopback',
      sha: build.sha,
      memberDigest: build.digest,
      version: build.version,
      browserVersion,
      status,
      contexts: result,
      realProviderRequests: 0,
    };
  } finally {
    if (server?.listening) {
      const close = new Promise((resolve) => server.close(resolve));
      server.closeAllConnections();
      await close;
    }
    await page.close();
  }
}

module.exports = { probeListenBrainzIdentification };
