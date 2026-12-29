const { once } = require('node:events');
const { createServer } = require('node:http');
const { readFileSync } = require('node:fs');
const assert = require('node:assert/strict');

const videoTitle = 'Exact local video fixture';
const articleTitle = 'Exact local article fixture';
const videoPath = '/reviewed-video';
const articlePath = '/reviewed-article';

function fixtureHtml(kind) {
  const video = kind === 'video';
  const title = video ? videoTitle : articleTitle;
  const type = video ? 'VideoObject' : 'TechArticle';
  const content = video
    ? '<video id="media" controls preload="auto" src="/fixture.webm" width="420" height="230"></video><button id="play">Play fixture</button><button id="pause">Pause fixture</button>'
    : '<article>' +
      [1, 2, 3, 4, 5]
        .map(
          (i) =>
            '<section style="min-height:280px">' +
            i +
            '. Synthetic structured reading content for foreground scroll observation. '.repeat(
              24,
            ) +
            '</section>',
        )
        .join('') +
      '</article>';
  return Buffer.from(`<!doctype html><html lang="en"><head><meta charset="utf-8"></head>
  <body>${content}<script>
    window.fixtureWitness = crypto.randomUUID();
    const item = {
      '@type': 'https://schema.org/${type}', name: ${JSON.stringify(title)},
      url: location.origin + location.pathname,
      ${video ? "contentUrl: location.origin + '/fixture.webm'," : ''}
    };
    const ld = document.createElement('script');
    ld.type = 'application/ld+json';
    ld.textContent = JSON.stringify({ '@type': 'WebPage', mainEntity: item });
    document.head.append(ld);
    if (document.querySelector('#media')) {
      const media = document.querySelector('#media');
      document.querySelector('#play').onclick = () => media.play();
      document.querySelector('#pause').onclick = () => media.pause();
    }
  </script></body></html>`);
}

async function startStructuredJournalFixture(bytes) {
  assert(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= 6 * 1024 * 1024);
  const requests = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const kind =
      url.pathname === videoPath ? 'video' : url.pathname === articlePath ? 'article' : '';
    requests.push({
      method: req.method,
      route: kind || (url.pathname === '/fixture.webm' ? 'media' : 'other'),
    });
    if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end();
    const data = kind ? fixtureHtml(kind) : url.pathname === '/fixture.webm' ? bytes : null;
    if (!data) return res.writeHead(404).end();
    const range = req.headers.range;
    const match = range ? /^bytes=(\d+)-(\d*)$/.exec(range) : null;
    const start = match ? Number(match[1]) : 0;
    const end = match?.[2] ? Math.min(Number(match[2]), data.length - 1) : data.length - 1;
    if ((range && !match) || !Number.isSafeInteger(start) || start > end) {
      return res.writeHead(416, { 'Content-Range': 'bytes */' + data.length }).end();
    }
    const selected = data.subarray(start, end + 1);
    res
      .writeHead(range ? 206 : 200, {
        'Content-Type': kind ? 'text/html; charset=utf-8' : 'video/webm',
        'Content-Length': selected.length,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-store',
        ...(range ? { 'Content-Range': `bytes ${start}-${end}/${data.length}` } : {}),
      })
      .end(req.method === 'HEAD' ? undefined : selected);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  return {
    origin,
    videoPath,
    articlePath,
    videoTitle,
    articleTitle,
    requests,
    close: () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  };
}

function assertStructuredJournalReceipt(value) {
  for (const field of [
    'nativeDeny',
    'nativeAllow',
    'absentBeforeRule',
    'videoObserved',
    'articleObserved',
    'wrongPageIgnored',
    'videoGapNotCredited',
    'articleGapNotCredited',
    'revokedRuleRemoved',
    'regrantDidNotRestoreRule',
  ])
    assert.equal(value[field], true, field);
  assert.equal(value.journalRows, 2);
  assert.equal(value.ordinaryHistoryRows, 0);
  assert.equal(value.queueRows, 0);
  assert.equal(value.deliveryReceipts, 0);
}

if (require.main === module) {
  startStructuredJournalFixture(readFileSync(process.argv[2]))
    .then(({ close, requests: _requests, ...config }) => {
      console.log(JSON.stringify(config));
      process.on('SIGTERM', () => void close());
    })
    .catch((error) => {
      console.error('Failed to start structured Journal fixture:', error.message);
      process.exitCode = 1;
    });
}

module.exports = { startStructuredJournalFixture, assertStructuredJournalReceipt };
