const assert = require('node:assert/strict');
const { test } = require('node:test');
const { verifyPlayback } = require('./capture-history-proof.cjs');

const source = 'http://127.0.0.1:18765/deliver';
const id = 'http://127.0.0.1/*';
const valid = {
  source,
  playback: {
    document: source,
    eventSource: source,
    registration: { id, matches: [id], js: ['content-scripts/scrobbler.js'] },
    requestedAt: 100,
    observedAt: 300,
    createdAt: 120,
    capturedAt: 240,
    paused: false,
  },
};

test('a live Started checkpoint may advance after its original creation', () => {
  assert.doesNotThrow(() => verifyPlayback(valid));
});

for (const [name, bad] of [
  ['wrong document after navigation', { document: 'http://127.0.0.1:18765/checkout' }],
  ['same host but wrong media URL', { eventSource: 'http://127.0.0.1:18765/revoke' }],
  [
    'right ID for an overbroad script',
    { registration: { ...valid.playback.registration, matches: ['*://*/*'] } },
  ],
  [
    'right ID for a different executable',
    { registration: { ...valid.playback.registration, js: ['other-script.js'] } },
  ],
  ['stale occurrence with convincing later checkpoint', { createdAt: 99 }],
  ['sample from the future', { capturedAt: 301 }],
  ['paused sample masquerading as Started', { paused: true }],
  ['missing evidence', { requestedAt: undefined }],
]) {
  test('rejects ' + name, () => {
    assert.throws(() => verifyPlayback({ ...valid, playback: { ...valid.playback, ...bad } }));
  });
}
