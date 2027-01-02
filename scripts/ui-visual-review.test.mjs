import assert from 'node:assert/strict';
import test from 'node:test';
import comparator from '../tests/browser/ui-visual-review.cjs';

const { applyReviewedPair, imageSignature, review } = comparator;
const baseline = { width: 1, height: 1, data: Buffer.from([255, 255, 255, 255]) };
const candidate = { width: 1, height: 2, data: Buffer.from([252, 252, 252, 255, 0, 0, 0, 255]) };
const row = { name: 'light-popup.png', status: 'FAIL', reason: 'dimensions-changed' };
const checked = {
  schema: 1,
  baseSha: 'reviewed-base',
  screens: {
    [row.name]: {
      why: 'Scoped exact change',
      base: imageSignature(baseline),
      candidate: imageSignature(candidate),
    },
  },
};

test('the original approved image pair passes without changing the pixel budget', () => {
  const result = applyReviewedPair(row, baseline, candidate, checked.baseSha, checked);
  assert.equal(result.status, 'PASS');
  assert.equal(result.disposition, 'exact-reviewed-pair');
  assert.equal(result.reason, 'dimensions-changed');
});

test('changed base commit, dimensions or one pixel in either image fails closed', () => {
  const changedBase = { ...baseline, data: Buffer.from([254, 255, 255, 255]) };
  const changedCandidate = {
    ...candidate,
    data: Buffer.from([253, ...candidate.data.subarray(1)]),
  };
  for (const [base, current, sha] of [
    [baseline, candidate, 'different-base'],
    [changedBase, candidate, checked.baseSha],
    [baseline, changedCandidate, checked.baseSha],
    [baseline, { ...candidate, width: 2, height: 1 }, checked.baseSha],
  ]) {
    const smallChange = { name: row.name, status: 'PASS', ratio: 0.0001 };
    const observed = applyReviewedPair(smallChange, base, current, sha, checked);
    assert.equal(observed.status, 'FAIL');
    assert.equal(observed.disposition, 'reviewed-pair-changed');
  }
});

test('a landed reviewed candidate is its own exact new baseline', () => {
  const noDelta = { name: row.name, status: 'PASS', count: 0, ratio: 0 };
  const nextBase = 'd'.repeat(40);
  const current = applyReviewedPair(noDelta, candidate, candidate, nextBase, checked);
  assert.equal(current.status, 'PASS');
  assert.equal(current.disposition, 'exact-reviewed-candidate-on-both-sides');
  assert.equal(current.count, 0);
  assert.equal(current.ratio, 0);
});

test('the landed candidate rule rejects old or mutated equal images and nonzero deltas', () => {
  const noDelta = { name: row.name, status: 'PASS', count: 0, ratio: 0 };
  const nextBase = 'd'.repeat(40);
  const drift = { ...candidate, data: Buffer.from([253, ...candidate.data.subarray(1)]) };
  for (const [original, result, base, current, sha] of [
    ['old equals old', noDelta, baseline, baseline, nextBase],
    ['new equals new but not the reviewed bytes', noDelta, drift, drift, nextBase],
    [
      'one pixel changed under the normal budget',
      { ...noDelta, count: 1, ratio: 0.0001 },
      candidate,
      drift,
      nextBase,
    ],
    [
      'a tolerated ratio is not zero',
      { ...noDelta, count: 1, ratio: 0.0001 },
      candidate,
      candidate,
      nextBase,
    ],
    ['failed normal comparator', { ...noDelta, status: 'FAIL' }, candidate, candidate, nextBase],
    ['old SHA cannot masquerade as landed', noDelta, candidate, candidate, checked.baseSha],
    ['unknown base cannot masquerade as landed', noDelta, candidate, candidate, undefined],
  ]) {
    const observed = applyReviewedPair(result, base, current, sha, checked);
    assert.equal(observed.status, 'FAIL', original);
    assert.equal(observed.disposition, 'reviewed-pair-changed', original);
  }
});

test('unreviewed comparisons retain the original 0.5% pass and fail decisions', () => {
  for (const item of [
    { name: 'dark-360-library.png', status: 'FAIL', ratio: 0.0051 },
    { name: 'dark-360-library.png', status: 'PASS', ratio: 0.005 },
  ]) {
    assert.strictEqual(
      applyReviewedPair(item, baseline, candidate, checked.baseSha, checked),
      item,
    );
  }
});

test('actual reviewed manifest has only the fourteen specifically reviewed variants', () => {
  assert.equal(Object.keys(review.screens).length, 14);
  for (const [name, pair] of Object.entries(review.screens)) {
    assert.match(
      name,
      /^(?:dark|light)-(?:popup|(?:1280|360)-(?:history|sites|preferences))\.png$/,
    );
    for (const layer of ['base', 'candidate']) {
      assert.match(pair[layer].rgbaSha256, /^[0-9a-f]{64}$/);
      assert.equal(pair[layer].size.length, 2);
    }
    assert.notEqual(pair.base.rgbaSha256, pair.candidate.rgbaSha256);
  }
});

test('scoped exact re-reviews require a passing comparison and their own SHA', () => {
  const base = 'a'.repeat(40);
  const normal = { name: row.name, status: 'PASS', count: 1, ratio: 0.0001 };
  const sameSize = { ...baseline, data: Buffer.from([254, 255, 255, 255]) };
  const scope = {
    ...checked,
    screens: {
      [row.name]: {
        ...checked.screens[row.name],
        baseSha: base,
        candidate: imageSignature(sameSize),
      },
    },
  };
  assert.equal(applyReviewedPair(normal, baseline, sameSize, base, scope).status, 'PASS');
  assert.equal(
    applyReviewedPair(normal, baseline, sameSize, checked.baseSha, scope).status,
    'FAIL',
  );
  assert.equal(
    applyReviewedPair({ ...normal, status: 'FAIL' }, baseline, sameSize, base, scope).status,
    'FAIL',
  );
  assert.equal(applyReviewedPair(normal, baseline, candidate, base, scope).status, 'FAIL');
});

test('subthreshold RGBA and alpha differences remain failures with their exact coordinates', () => {
  const base = { width: 2, height: 2, data: Buffer.alloc(16, 255) };
  const current = { ...base, data: Buffer.from(base.data) };
  current.data[7] = 254;
  current.data[8] = 235;
  const normal = { name: row.name, status: 'PASS', ratio: 0, count: 0 };
  const record = applyReviewedPair(normal, base, current, checked.baseSha, checked);
  assert.equal(record.status, 'FAIL');
  assert.deepEqual(record.exactDelta, { pixels: 2, maxChannelDelta: 20, bbox: [0, 0, 1, 1] });
  assert.deepEqual(record.candidateSignature, imageSignature(current));
});

test('full tile pins apply only to four History screens and reject single-channel drift', () => {
  const method = 'chromium-full-tile-v1';
  const baseSha = review.fullTileHistory.baseSha;
  assert.equal(review.fullTileHistory.method, method);
  assert.deepEqual(Object.keys(review.fullTileHistory.screens).sort(), [
    'dark-1280-history.png',
    'dark-360-history.png',
    'light-1280-history.png',
    'light-360-history.png',
  ]);
  const routed = {
    ...checked,
    fullTileHistory: {
      method,
      baseSha,
      source: 'fixture',
      screens: { [row.name]: imageSignature(candidate) },
    },
  };
  const status = { name: row.name, status: 'PASS', count: 0, ratio: 0 };
  const alt = { ...candidate, data: Buffer.from(candidate.data) };
  alt.data[0]--;
  const compare = (a, b, m = method, sha = baseSha) =>
    applyReviewedPair(status, a, b, sha, routed, m);
  assert.equal(compare(candidate, candidate).disposition, 'exact-full-tile-reviewed-base');
  assert.equal(compare(candidate, candidate, method, 'e'.repeat(40)).status, 'PASS');
  for (const [a, b] of [
    [alt, candidate],
    [candidate, alt],
    [alt, alt],
  ])
    assert.equal(compare(a, b).status, 'FAIL');
  assert.equal(compare(candidate, candidate, 'unknown-method').status, 'FAIL');
  assert.equal(compare(candidate, candidate, method, 'not-a-sha').status, 'FAIL');
  assert.equal(
    applyReviewedPair({ ...status, status: 'FAIL' }, candidate, candidate, baseSha, routed, method)
      .status,
    'FAIL',
  );
});
