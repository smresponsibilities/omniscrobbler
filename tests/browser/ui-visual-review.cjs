const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const review = require('./ui-visual-reviewed-pairs.json');

function imageSignature({ width, height, data }) {
  return {
    size: [width, height],
    rgbaSha256: createHash('sha256').update(data).digest('hex'),
  };
}

// Pixelmatch intentionally ignores some antialiasing differences. A reviewed
// screenshot does not: record the raw delta rather than reporting "0 pixels".
function exactRgbaDelta(baseline, candidate) {
  if (baseline.width !== candidate.width || baseline.height !== candidate.height) return null;
  let pixels = 0;
  let maxChannelDelta = 0;
  let minX = baseline.width;
  let minY = baseline.height;
  let maxX = -1;
  let maxY = -1;
  for (let i = 0; i < baseline.data.length; i += 4) {
    let delta = 0;
    for (let c = 0; c < 4; c++) {
      delta = Math.max(delta, Math.abs(baseline.data[i + c] - candidate.data[i + c]));
    }
    if (delta === 0) continue;
    pixels++;
    maxChannelDelta = Math.max(maxChannelDelta, delta);
    const x = (i / 4) % baseline.width;
    const y = Math.floor(i / 4 / baseline.width);
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return { pixels, maxChannelDelta, bbox: pixels ? [minX, minY, maxX, maxY] : null };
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

function applyReviewedPair(
  result,
  baseline,
  candidate,
  baseSha,
  reviewed = review,
  method = 'legacy-partial-raster-v1',
) {
  if (!Object.hasOwn(reviewed.screens, result.name)) return result;
  assert.equal(reviewed.schema, 1);
  const pair = reviewed.screens[result.name];
  assert(typeof pair.why === 'string' && pair.why.length > 0, 'Unexplained reviewed image pair');
  const migration = reviewed.fullTileHistory;
  if (migration?.screens[result.name] && method !== 'legacy-partial-raster-v1') {
    const signature = migration.screens[result.name];
    // This is a narrow render-mode migration, not an equal-images exception.
    // Preserve the old proof and require the approved NEW image on BOTH sides,
    // including after landing, just like exact-reviewed-candidate-on-both-sides.
    if (
      method === 'chromium-full-tile-v1' &&
      method === migration.method &&
      /^[a-f0-9]{40}$/.test(baseSha ?? '') &&
      result.status === 'PASS' &&
      result.count === 0 &&
      result.ratio === 0 &&
      samePicture(baseline, signature) &&
      samePicture(candidate, signature)
    ) {
      return {
        ...result,
        disposition:
          baseSha === migration.baseSha
            ? 'exact-full-tile-reviewed-base'
            : 'exact-full-tile-reviewed-candidate-on-both-sides',
        review: migration.source,
      };
    }
    return {
      ...result,
      status: 'FAIL',
      disposition: 'reviewed-pair-changed',
      baseSignature: imageSignature(baseline),
      candidateSignature: imageSignature(candidate),
      exactDelta: exactRgbaDelta(baseline, candidate),
    };
  }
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
    return {
      ...result,
      status: 'FAIL',
      disposition: 'reviewed-pair-changed',
      baseSignature: imageSignature(baseline),
      candidateSignature: imageSignature(candidate),
      exactDelta: exactRgbaDelta(baseline, candidate),
    };
  }
  return { ...result, status: 'PASS', disposition: 'exact-reviewed-pair', review: pair.why };
}

module.exports = { applyReviewedPair, imageSignature, review };
