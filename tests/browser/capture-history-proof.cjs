const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');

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
  if (receipt.status === 'PASS') verifyPlayback(receipt);
}

module.exports = { verifyPlayback };
