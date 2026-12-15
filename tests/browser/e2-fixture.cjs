// Local deterministic media and destination fixture. No provider credentials or network.
const http = require('node:http');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const titles = {
  cancel: 'Fixture Cancel Film',
  deliver: 'Fixture Delivery Film',
  revoke: 'Fixture Revocation Film',
  block: 'Fixture Blocked Film',
  ungranted: 'Fixture Ungranted Film',
  uncertain: 'Fixture Uncertain Film',
  spaOld: 'Fixture Earlier Film',
  spaNew: 'Fixture Later Film',
  cs105Pin: 'Zircon Mountain',
  cs105Ambiguous: 'Quasar Voyage',
  cs109Primary: 'Saffron Lighthouse',
  cs109Secondary: 'Velvet Observatory',
};
const ids = {
  [titles.cancel]: 7001,
  [titles.deliver]: 7002,
  [titles.revoke]: 7003,
  [titles.ungranted]: 7004,
  [titles.uncertain]: 7005,
  [titles.spaOld]: 7006,
  [titles.spaNew]: 7007,
  [titles.cs105Pin]: 7105,
  [titles.cs109Primary]: 7109,
  [titles.cs109Secondary]: 7110,
};
async function startFixture(port, file) {
  const requests = [];
  const gates = new Map();
  let ryotReceipt;
  let reconciliationLimited = false;
  let syncObject;
  let syncVersion = 0;
  let syncTampered = false;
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
    if (url.pathname === '/ko/syncs/progress/' + 'b'.repeat(32) && req.method === 'GET')
      return json(404, {});
    if (
      ['/hardcover', '/anilist', '/backend/graphql', '/webhook', '/ko/syncs/progress'].includes(
        url.pathname,
      ) &&
      ['POST', 'PUT'].includes(req.method)
    ) {
      let body = '';
      for await (const chunk of req) body += chunk;
      const payload = JSON.parse(body);
      const query = payload.query || '';
      const variables = payload.variables || {};
      const record = (provider) => requests.push({ type: 'cs104', provider, payload });
      if (url.pathname === '/webhook') {
        if (payload.id !== 'cs104-webhook') return json(400, {});
        record('webhook');
        return json(200, {});
      }
      if (url.pathname === '/ko/syncs/progress') {
        if (payload.document !== 'b'.repeat(32) || payload.progress !== '1') {
          return json(400, {});
        }
        record('kosync');
        return json(200, {});
      }
      let data;
      if (url.pathname === '/hardcover') {
        if (query.startsWith('query Me')) data = { me: [{ id: 1 }] };
        else if (query.startsWith('query Library')) data = { user_books: [] };
        else if (query.startsWith('mutation Insert') && variables.object?.book_id === 701) {
          record('hardcover');
          data = { insert_user_book: { id: 1, error: null } };
        }
      } else if (url.pathname === '/anilist') {
        if (query.includes('mediaListEntry') && variables.id >= 801 && variables.id <= 806) {
          requests.push({ type: 'cs108-read', id: variables.id });
          if (!reconciliationLimited) {
            reconciliationLimited = true;
            res.writeHead(429, { 'Retry-After': '30', 'Content-Type': 'application/json' });
            res.end('{}');
            return;
          }
          data = { Media: { mediaListEntry: { progress: 1, status: 'CURRENT' } } };
        } else if (query.includes('mediaListEntry')) data = { Media: { mediaListEntry: null } };
        else if (query.includes('SaveMediaListEntry') && variables.mediaId === 702) {
          record('anilist');
          data = { SaveMediaListEntry: { id: 1, mediaId: 702, progress: 1 } };
        }
      } else if (query.includes('userDetails')) data = { userDetails: { id: 'fixture-user' } };
      else if (query.includes('metadataSearch')) {
        data = { metadataSearch: { response: { items: ['fixture-metadata'] } } };
      } else if (query.includes('metadataDetails')) {
        data = {
          metadataDetails: {
            response: {
              id: 'fixture-metadata',
              title: 'cs104-ryot',
              lot: 'MOVIE',
              source: 'TMDB',
              identifier: '703',
            },
          },
        };
      } else if (query.includes('userMetadataDetails')) {
        data = { userMetadataDetails: { response: { history: ryotReceipt ? [ryotReceipt] : [] } } };
      } else if (query.includes('deployBulkMetadataProgressUpdate')) {
        const update = variables.input?.[0];
        if (update?.metadataId !== 'fixture-metadata') return json(400, {});
        record('ryot');
        ryotReceipt = {
          id: 'fixture-receipt',
          userId: 'fixture-user',
          metadataId: 'fixture-metadata',
          progress: 100,
          finishedOn: update.change.createNewCompleted.finishedOnDate.timestamp,
        };
        data = { deployBulkMetadataProgressUpdate: true };
      }
      return data ? json(200, { data }) : json(400, {});
    }
    if (url.pathname === '/cs107/tamper' && req.method === 'POST') {
      syncTampered = true;
      return json(200, {});
    }
    if (url.pathname === '/cs107/object') {
      if (req.headers.authorization !== 'Bearer fixture-sync-token') return json(401, {});
      const etag = '"' + syncVersion + '"';
      if (req.method === 'GET') {
        if (!syncObject) return json(404, {});
        const value = syncTampered
          ? {
              ...syncObject,
              ciphertext:
                (syncObject.ciphertext[0] === 'A' ? 'B' : 'A') + syncObject.ciphertext.slice(1),
            }
          : syncObject;
        res.writeHead(200, { 'Content-Type': 'application/json', ETag: etag });
        res.end(JSON.stringify(value));
        return;
      }
      if (req.method === 'PUT') {
        if (syncObject ? req.headers['if-match'] !== etag : req.headers['if-none-match'] !== '*')
          return json(412, {});
        let body = '';
        for await (const chunk of req) body += chunk;
        const value = JSON.parse(body);
        if (
          Object.keys(value).sort().join(',') !==
            'ciphertext,iterations,keyVersion,nonce,salt,version' ||
          typeof value.ciphertext !== 'string'
        )
          return json(400, {});
        syncObject = value;
        syncVersion++;
        requests.push({ type: 'cs107-write', version: syncVersion });
        res.writeHead(200, { ETag: '"' + syncVersion + '"' });
        res.end();
        return;
      }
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
