import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { basename } from 'node:path';
import { test } from 'node:test';
import { verifyArtifacts } from './release-artifact-gate.mjs';

const sha = 'a'.repeat(40);
const hash = (value) => createHash('sha256').update(value).digest('hex');
function fixture() {
  const files = {
    'omniscrobbler-chrome.zip': Buffer.from('chrome'),
    'omniscrobbler-firefox.zip': Buffer.from('firefox'),
    'omniscrobbler-amo-source.zip': Buffer.from('source'),
    'sbom.cdx.json': Buffer.from('{}'),
  };
  const report = {
    commit: sha,
    passed: true,
    exitCode: 0,
    issues: [],
    sha256: { chrome: hash('chrome'), firefox: hash('firefox'), source: hash('source') },
    rebuildSha256: {
      chrome: hash('chrome'),
      firefox: hash('firefox'),
      reviewerFirefox: hash('firefox'),
    },
    sbomSha256: hash('{}'),
    rebuildSbomSha256: hash('{}'),
  };
  return {
    files,
    report,
    read: (path) => {
      const name = basename(path);
      if (name === 'release-verification.json') return JSON.stringify(report);
      if (!Object.hasOwn(files, name)) throw new Error('Missing fixture file');
      return files[name];
    },
  };
}

test('all four artifact digests and independent rebuilds match the exact revision', () => {
  const { read } = fixture();
  assert.equal(verifyArtifacts('fixture', sha, read).verified.length, 4);
});

test('tampering with each archive or SBOM blocks release', () => {
  for (const name of Object.keys(fixture().files)) {
    const { files, read } = fixture();
    files[name] = Buffer.from('tampered');
    assert.throws(() => verifyArtifacts('fixture', sha, read), /digest mismatch/);
  }
});

test('stale, missing, failed and conflicting rebuild evidence fail closed', () => {
  for (const changes of [
    { commit: 'b'.repeat(40) },
    { passed: false },
    { issues: ['failed'] },
    { rebuildSha256: {} },
    { rebuildSbomSha256: undefined },
  ]) {
    const { report, read } = fixture();
    Object.assign(report, changes);
    assert.throws(() => verifyArtifacts('fixture', sha, read));
  }
  const { files, read } = fixture();
  delete files['omniscrobbler-firefox.zip'];
  assert.throws(() => verifyArtifacts('fixture', sha, read), /Missing fixture/);
});
