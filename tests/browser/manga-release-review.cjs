const assert = require('node:assert/strict');

// Installed popup document, real browser IDB, synthetic already-captured occurrences.
// No native toolbar, live reader, account, consent prompt, or provider acceptance is claimed.
async function reviewMangaReleases(page, extensionUrl) {
  const fixtureIds = ['review-release-original', 'review-release-local', 'review-release-separate'];
  const inspect = await openReviewLedger(page, extensionUrl);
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
        await review
          .getByRole('button', { name: 'Not media; never ask again', exact: true })
          .count(),
        0,
      );
      assert.equal(await review.getByRole('button', { name: 'Search', exact: true }).count(), 0);
    }
    await local
      .getByRole('button', { name: 'Keep this occurrence local', exact: true })
      .press('Enter');
    await local.waitFor({ state: 'detached' });
    await separate.getByRole('button', { name: 'Review title match', exact: true }).press('Enter');
    await separate.getByRole('button', { name: 'Search', exact: true }).waitFor();
    await page.reload();
    await card(fixtureIds[2]).getByRole('button', { name: 'Search', exact: true }).waitFor();
    // The review form has a different, longer button label after reload.
    assert.equal(
      await page.getByRole('button', { name: 'Keep this occurrence local', exact: true }).count(),
      0,
    );
    assert.equal(
      await card(fixtureIds[2])
        .getByRole('button', { name: 'Not media; never ask again', exact: true })
        .count(),
      0,
    );
    await card(fixtureIds[2])
      .getByRole('button', { name: 'Keep this occurrence local instead', exact: true })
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

async function openReviewLedger(page, extensionUrl) {
  await page.goto(extensionUrl + '/options.html#history');
  await page.getByRole('heading', { name: 'History', exact: true }).first().waitFor();
  await page.getByText('No scrobbles yet.', { exact: true }).waitFor();
  const source = require('./manga-release-state.cjs').toString();
  await page.waitForFunction('(' + source + ')({mode:"ready"})');
  return (mode) => page.evaluate('(' + source + ')(' + JSON.stringify({ mode }) + ')');
}

async function reviewEpisodeConflict(page, extensionUrl) {
  const inspect = await openReviewLedger(page, extensionUrl);
  const original = (await inspect('unit-seed')).rows[0];
  try {
    await page.goto(extensionUrl + '/popup.html');
    await page.getByText(/Episode numbering needs review. Nothing was queued/).waitFor();
    const opened = page.context().waitForEvent('page');
    await page.getByRole('button', { name: 'Open episode rules' }).press('Enter');
    const prefs = await opened;
    try {
      await prefs.waitForURL(extensionUrl + '/options.html?open=episode-numbering#preferences');
      await prefs
        .locator('details[open] summary')
        .filter({ hasText: 'Episode numbering rules' })
        .waitFor();
    } finally {
      await prefs.close();
    }
    await page.getByRole('button', { name: 'Correct episode or chapter…' }).press('Enter');
    await page.getByLabel('Provider season').fill('0');
    await page.getByLabel('Provider episode').fill('1');
    await page.getByRole('button', { name: 'Save unit for this capture' }).press('Enter');
    await page.getByRole('button', { name: 'Correct episode or chapter…' }).waitFor();
    await page.reload();
    await page.getByText(/Episode numbering needs review. Nothing was queued/).waitFor();
    const final = await inspect('unit-read');
    assert.equal(final.rows[0].capturedUnit.episode, original.state.episode);
    assert.equal(final.rows[0].capturedUnit.season, original.state.season);
    assert.equal(final.rows[0].state.season, 0);
    assert.equal(final.rows[0].state.episode, 1);
    assert.equal(final.rows[0].status, 'needs-confirmation');
    assert.equal(final.jobs, 0);
    assert.equal(final.receipts, 0);
  } finally {
    await inspect('unit-clear');
  }
}

module.exports = { reviewMangaReleases, reviewEpisodeConflict };
