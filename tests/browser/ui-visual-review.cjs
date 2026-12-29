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
  // A changed base or a single changed pixel on either side invalidates this
  // specific review, even when the normal percentage budget would pass.
  if (
    reviewed.baseSha !== baseSha ||
    !samePicture(baseline, pair.base) ||
    !samePicture(candidate, pair.candidate)
  ) {
    return { ...result, status: 'FAIL', disposition: 'reviewed-pair-changed' };
  }
  return { ...result, status: 'PASS', disposition: 'exact-reviewed-pair', review: pair.why };
}

module.exports = { applyReviewedPair, imageSignature, review };
