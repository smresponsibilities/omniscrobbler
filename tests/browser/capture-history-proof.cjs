const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { publicDemos, verifyMozillaPlayback } = require('./capture-history-public.cjs');

function verifyPlayback(receipt) {
  const capture = receipt.playback;
  const url = new URL(receipt.source);
  const expectedPattern = url.protocol + '//' + url.hostname + '/*';
  assert.equal(capture.document, receipt.source, 'The player must remain on the tested page');
  assert.equal(capture.eventSource, receipt.source, 'Started must belong to the tested page');
  assert.deepEqual(capture.registration, {
    id: expectedPattern,
    matches: [expectedPattern],
    js: ['content-scripts/scrobbler.js'],
  });
  const { requestedAt, observedAt, createdAt, capturedAt } = capture;
  assert(
    [requestedAt, observedAt, createdAt, capturedAt].every(Number.isSafeInteger) &&
      requestedAt > 0 &&
      requestedAt <= createdAt &&
      createdAt <= capturedAt &&
      capturedAt <= observedAt,
    'Started timestamps must follow the keyboard playback request and precede observation',
  );
  assert.equal(capture.paused, false, 'Started must be sampled from active playback');
}

if (require.main === module) {
  const receipt = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  if (receipt.scope === publicDemos.mozilla.scope) {
    assert.equal(receipt.source, publicDemos.mozilla.source);
    if (receipt.status === 'PASS') assert(verifyMozillaPlayback(receipt.publicMedia));
    else if (receipt.status === 'UNAVAILABLE')
      assert(!Object.hasOwn(receipt, 'publicMedia'), 'Media evidence cannot be unavailable');
  }
  if (receipt.status === 'PASS') verifyPlayback(receipt);
}

module.exports = { verifyPlayback };
