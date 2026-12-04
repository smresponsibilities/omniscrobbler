// Local deterministic media and destination fixture. No provider credentials or network.
const http = require('node:http');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const titles = {
  cancel: 'Fixture Cancel Film',
  deliver: 'Fixture Delivery Film',
  revoke: 'Fixture Revocation Film',
  ungranted: 'Fixture Ungranted Film',
  uncertain: 'Fixture Uncertain Film',
  spaOld: 'Fixture Earlier Film',
  spaNew: 'Fixture Later Film',
};
const ids = {
  [titles.cancel]: 7001,
  [titles.deliver]: 7002,
  [titles.revoke]: 7003,
  [titles.ungranted]: 7004,
  [titles.uncertain]: 7005,
  [titles.spaOld]: 7006,
  [titles.spaNew]: 7007,
};
async function startFixture(port, file) {
  const requests = [];
  const gates = new Map();
  function hold(key) {
    assert(!gates.has(key), 'fixture gate already held');
    let release;
    const promise = new Promise((resolve) => {
      release = resolve;
    });
    gates.set(key, promise);
    return () => {
      gates.delete(key);
      release();
    };
  }
  async function waitGate(key) {
    await gates.get(key);
  }
  const media = fs.readFileSync(file);
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1:' + port);
    const json = (status, value) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(value));
    };
    if (url.pathname === '/fixture.webm') {
      const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
      if (range) {
        const start = Number(range[1]),
          end = Math.min(media.length - 1, range[2] ? Number(range[2]) : media.length - 1);
        if (start > end) {
          res.writeHead(416, { 'Content-Range': 'bytes */' + media.length });
          res.end();
          return;
        }
        res.writeHead(206, {
          'Content-Type': 'video/webm',
          'Accept-Ranges': 'bytes',
          'Content-Length': end - start + 1,
          'Content-Range': 'bytes ' + start + '-' + end + '/' + media.length,
        });
        res.end(media.subarray(start, end + 1));
      } else {
        res.writeHead(200, {
          'Content-Type': 'video/webm',
          'Content-Length': media.length,
          'Accept-Ranges': 'bytes',
        });
        res.end(media);
      }
      return;
    }
    const title = titles[url.pathname.slice(1)];
    if (title) {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(
        '<!doctype html><html><head><title>' +
          title +
          '</title><meta property="og:title" content="' +
          title +
          '"></head><body><h1>' +
          title +
          '</h1><video controls muted preload="auto" width="480" height="270" src="/fixture.webm"></video><button id="play" onclick="document.querySelector(\'video\').play()">Play fixture</button></body></html>',
      );
      return;
    }
    if (url.pathname === '/search/movie' && req.method === 'GET') {
      const query = url.searchParams.get('query');
      requests.push({ type: 'search', query });
      await waitGate('search:' + query);
      if (res.destroyed) return;
      const match = Object.keys(ids).find((title) => title.toLowerCase() === query?.toLowerCase());
      return json(
        200,
        match ? [{ movie: { title: match, year: 2024, ids: { trakt: ids[match] } } }] : [],
      );
    }
    if (url.pathname === '/sync/history' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      let payload;
      try {
        payload = JSON.parse(body);
      } catch {
        return json(400, { error: 'bad fixture body' });
      }
      requests.push({ type: 'mutation', payload });
      const id = payload.movies?.[0]?.ids?.trakt;
      if (payload.movies?.length !== 1 || !Object.values(ids).includes(id))
        return json(400, { error: 'unexpected fixture identity' });
      await waitGate('mutation:' + id);
      if (res.destroyed) return;
      return json(200, {
        added: { movies: 1 },
        updated: { movies: 0 },
        not_found: { movies: [], shows: [], episodes: [] },
      });
    }
    if (url.pathname === '/evidence') return json(200, requests);
    return json(404, { error: 'fixture route not found' });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  assert.equal(server.address().address, '127.0.0.1');
  return {
    origin: 'http://127.0.0.1:' + port,
    requests,
    hold,
    close: () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  };
}
module.exports = { startFixture, titles, ids };
if (require.main === module)
  startFixture(Number(process.argv[2]), process.argv[3])
    .then(({ origin }) => console.log('FIXTURE', origin))
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    });
