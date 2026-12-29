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
