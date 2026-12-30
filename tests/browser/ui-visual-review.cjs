const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const review = require('./ui-visual-reviewed-pairs.json');

function imageSignature({ width, height, data }) {
  return {
    size: [width, height],
    rgbaSha256: createHash('sha256').update(data).digest('hex'),
  };
}

function samePicture(image, expected) {
  assert(expected && /^[0-9a-f]{64}$/.test(expected.rgbaSha256), 'Invalid reviewed image digest');
  assert(expected.size?.length === 2 && expected.size.every((n) => Number.isInteger(n) && n > 0));
  const observed = imageSignature(image);
  return (
    observed.size[0] === expected.size[0] &&
    observed.size[1] === expected.size[1] &&
    observed.rgbaSha256 === expected.rgbaSha256
  );
}

function applyReviewedPair(result, baseline, candidate, baseSha, reviewed = review) {
  if (!Object.hasOwn(reviewed.screens, result.name)) return result;
  assert.equal(reviewed.schema, 1);
  const pair = reviewed.screens[result.name];
  assert(typeof pair.why === 'string' && pair.why.length > 0, 'Unexplained reviewed image pair');
  const pinnedBase = pair.baseSha ?? reviewed.baseSha;
  if (pair.baseSha !== undefined) {
    assert.match(pair.baseSha, /^[a-f0-9]{40}$/, 'Invalid scoped comparison baseline');
    // A scoped re-review never approves a failed normal visual comparison.
    if (result.status !== 'PASS') return result;
  }
  // After a reviewed change lands, the formerly approved candidate can
  // become the new baseline. Only its exact bytes on BOTH sides qualify.
  if (
    pinnedBase !== baseSha &&
    /^[a-f0-9]{40}$/.test(baseSha ?? '') &&
    result.status === 'PASS' &&
    result.count === 0 &&
    result.ratio === 0 &&
    samePicture(baseline, pair.candidate) &&
    samePicture(candidate, pair.candidate)
  ) {
    return { ...result, disposition: 'exact-reviewed-candidate-on-both-sides', review: pair.why };
  }
  // Otherwise the original reviewed pair is still exact and bound to its base.
  if (
    pinnedBase !== baseSha ||
    !samePicture(baseline, pair.base) ||
    !samePicture(candidate, pair.candidate)
  ) {
    return { ...result, status: 'FAIL', disposition: 'reviewed-pair-changed' };
  }
  return { ...result, status: 'PASS', disposition: 'exact-reviewed-pair', review: pair.why };
}

module.exports = { applyReviewedPair, imageSignature, review };
