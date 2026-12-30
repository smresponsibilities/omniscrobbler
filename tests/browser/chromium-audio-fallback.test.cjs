const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  assertPackageProof,
  fixtureTone,
  startAudioFixture,
} = require('./chromium-audio-fallback.cjs');

test('WAV fixture is real 55-second PCM with audible, unclipped samples', () => {
  const wav = fixtureTone();
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.readUInt32LE(4), wav.length - 8);
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE');
  assert.equal(wav.readUInt16LE(20), 1);
  assert.equal(wav.readUInt16LE(22), 1);
  assert.equal(wav.readUInt32LE(24), 8000);
  assert.equal(wav.readUInt16LE(34), 16);
  assert.equal(wav.readUInt32LE(40), 55 * 8000 * 2);
  assert.notEqual(wav.readInt16LE(46), 0);
});

test('closed loopback fixture returns WAV range bytes and rejects unrelated writes and paths', async () => {
  const fixture = await startAudioFixture();
  try {
    assert.match(fixture.origin, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.match(await (await fetch(fixture.url)).text(), /audio id="tone" controls/);
    const media = fixture.origin + '/tone.wav';
    const range = await fetch(media, { headers: { Range: 'bytes=0-43' } });
    assert.equal(range.status, 206);
    assert.equal(range.headers.get('content-range'), 'bytes 0-43/880044');
    assert.deepEqual(Buffer.from(await range.arrayBuffer()), fixtureTone().subarray(0, 44));
    assert.equal((await fetch(media, { headers: { Range: 'bytes=99999999-' } })).status, 416);
    assert.equal((await fetch(media, { method: 'POST' })).status, 405);
    assert.equal((await fetch(fixture.origin + '/provider')).status, 404);
  } finally {
    await fixture.close();
  }
});

test('installed proof must be bound to the exact Chromium source, bytes and archive', () => {
  const sha = 'a'.repeat(40);
  const stamp = {
    schema: 1,
    target: 'chrome',
    sha,
    digest: 'b'.repeat(64),
    version: '1.0.0',
    files: [['manifest.json', 'c'.repeat(64)]],
  };
  const proof = {
    sha,
    archiveSha256: 'd'.repeat(64),
    memberDigest: stamp.digest,
    members: 1,
    extensionVersion: '1.0.0',
  };
  assert.doesNotThrow(() => assertPackageProof(proof, stamp, sha));
  for (const patch of [
    { sha: 'f'.repeat(40) },
    { archiveSha256: 'unverified' },
    { memberDigest: 'f'.repeat(64) },
    { members: 0 },
    { extensionVersion: '1.0.1' },
  ])
    assert.throws(() => assertPackageProof({ ...proof, ...patch }, stamp, sha));
  assert.throws(() => assertPackageProof(proof, { ...stamp, target: 'firefox' }, sha));
});
