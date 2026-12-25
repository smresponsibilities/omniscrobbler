const assert = require('node:assert/strict');

// Installed popup document, real browser IDB, synthetic already-captured occurrences.
// No native toolbar, live reader, account, consent prompt, or provider acceptance is claimed.
async function reviewMangaReleases(page, extensionUrl) {
  await page.goto(extensionUrl + '/options.html#history');
  await page.getByRole('heading', { name: 'History', exact: true }).first().waitFor();
  await page.getByText('No scrobbles yet.', { exact: true }).waitFor();
  const fixtureIds = ['review-release-original', 'review-release-local', 'review-release-separate'];
  const source = require('./manga-release-state.cjs').toString();
  const inspect = (mode) => page.evaluate('(' + source + ')(' + JSON.stringify({ mode }) + ')');
  await page.waitForFunction('(' + source + ')({mode:"ready"})');
  const original = (await inspect('seed')).rows[0];
  try {
    await page.goto(extensionUrl + '/popup.html');
    const card = (id) =>
      page.locator('article').filter({ has: page.getByText(id, { exact: true }) });
    const local = card(fixtureIds[1]),
      separate = card(fixtureIds[2]);
    for (const review of [local, separate]) {
      await review.getByText('Possible alternate release of chapter 3').waitFor();
      assert.equal(
        await review.getByRole('button', { name: 'Not media; never ask again' }).count(),
        0,
      );
      assert.equal(await review.getByRole('button', { name: 'Search', exact: true }).count(), 0);
    }
    await local.getByRole('button', { name: 'Keep this occurrence local' }).press('Enter');
    await local.waitFor({ state: 'detached' });
    await separate.getByRole('button', { name: 'Review title match' }).press('Enter');
    await separate.getByRole('button', { name: 'Search', exact: true }).waitFor();
    await page.reload();
    await card(fixtureIds[2]).getByRole('button', { name: 'Search', exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Keep this occurrence local' }).count(), 0);
    assert.equal(
      await card(fixtureIds[2]).getByRole('button', { name: 'Not media; never ask again' }).count(),
      0,
    );
    await card(fixtureIds[2])
      .getByRole('button', { name: 'Keep this occurrence local instead' })
      .waitFor();
    const final = await inspect('read');
    assert.deepEqual(final.rows[0], original);
    assert.equal(final.rows[1].releaseReview, 'kept-local');
    assert.equal(final.rows[1].status, 'pending');
    assert.equal(final.rows[2].releaseReview, 'review-match');
    assert.equal(final.rows[2].status, 'needs-confirmation');
    assert.equal(final.jobs, 0);
    assert.equal(final.receipts, 0);
    console.log(
      'PASS installed popup release review: original unchanged, both choices survive reload, zero fixture jobs and receipts',
    );
  } finally {
    await inspect('clear');
  }
}
module.exports = { reviewMangaReleases };
