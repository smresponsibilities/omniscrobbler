const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  startStructuredJournalFixture,
  assertStructuredJournalReceipt,
} = require('./structured-journal-fixture.cjs');

test('both native adapters share two distinct exact loopback paths and a read-only source', async () => {
  const fixture = await startStructuredJournalFixture(Buffer.from([1, 2, 3, 4]));
  try {
    assert.match(fixture.origin, /^http:\/\/127\.0\.0\.1:\d+$/);
    const video = await (await fetch(fixture.origin + fixture.videoPath)).text();
    const article = await (await fetch(fixture.origin + fixture.articlePath)).text();
    assert.match(video, /schema\.org\/VideoObject/);
    assert.match(article, /schema\.org\/TechArticle/);
    assert.match(video, /<video id="media" controls/);
    assert.match(article, /<article>/);
    assert.equal(
      (await fetch(fixture.origin + '/incoming-provider', { method: 'POST' })).status,
      405,
    );
    const media = await fetch(fixture.origin + '/fixture.webm', {
      headers: { Range: 'bytes=1-2' },
    });
    assert.equal(media.status, 206);
    assert.deepEqual(new Uint8Array(await media.arrayBuffer()), new Uint8Array([2, 3]));
  } finally {
    await fixture.close();
  }
});

test('a combined result rejects missing video, reading, route or provider isolation evidence', () => {
  const good = {
    nativeDeny: true,
    nativeAllow: true,
    absentBeforeRule: true,
    videoObserved: true,
    articleObserved: true,
    wrongPageIgnored: true,
    videoGapNotCredited: true,
    articleGapNotCredited: true,
    revokedRuleRemoved: true,
    regrantDidNotRestoreRule: true,
    journalRows: 2,
    ordinaryHistoryRows: 0,
    queueRows: 0,
    deliveryReceipts: 0,
  };
  assert.doesNotThrow(() => assertStructuredJournalReceipt(good));
  for (const key of Object.keys(good)) {
    const value = good[key];
    assert.throws(
      () =>
        assertStructuredJournalReceipt({
          ...good,
          [key]: typeof value === 'number' ? value + 1 : false,
        }),
      key,
    );
  }
});
