const assert = require('node:assert/strict');

// Installed popup document, real browser IDB, synthetic already-captured occurrences.
// No native toolbar, live reader, account, consent prompt, or provider acceptance is claimed.
async function reviewMangaReleases(page, extensionUrl) {
  await page.goto(extensionUrl + '/options.html#history');
  await page.getByRole('heading', { name: 'History', exact: true }).first().waitFor();
  await page.getByText('No scrobbles yet.', { exact: true }).waitFor();
  const fixtureIds = ['review-release-original', 'review-release-local', 'review-release-separate'];
  const inspect = (mode) =>
    page.evaluate(
      async ({ mode, ids }) => {
        const db = await new Promise((resolve, reject) => {
          const req = indexedDB.open('omniscrobbler-ledger');
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        try {
          return await new Promise((resolve, reject) => {
            const tx = db.transaction(
              ['events', 'queue', 'receipts'],
              mode === 'read' ? 'readonly' : 'readwrite',
            );
            tx.onabort = () => reject(tx.error);
            const events = tx.objectStore('events');
            const now = Date.now();
            if (mode === 'seed')
              ids.forEach((id, i) =>
                events.add({
                  id,
                  createdAt: now + i,
                  attempts: 0,
                  delivered: {},
                  resolutionPending: false,
                  status: i ? 'needs-confirmation' : 'pending',
                  ...(i ? { releaseReview: 'unreviewed' } : {}),
                  state: {
                    connectorId: 'mangadex',
                    kind: 'manga',
                    mangaSeriesId: '7f9915f2-3c98-4eb6-ac6f-f0bb489c8cb7',
                    url:
                      'https://mangadex.org/chapter/' + i + '2345678-1234-1234-1234-123456789abc',
                    rawTitle: id,
                    chapter: 3,
                    ...(i ? {} : { volume: 1 }),
                    progress: 1,
                    paused: false,
                    capturedAt: now + i,
                  },
                }),
              );
            if (mode === 'clear') ids.forEach((id) => events.delete(id));
            const rows = ids.map((id) => events.get(id));
            const jobs = tx.objectStore('queue').getAll();
            const receipts = tx.objectStore('receipts').getAll();
            tx.oncomplete = () =>
              resolve({
                rows: rows.map((r) => r.result),
                jobs: jobs.result.filter((r) => ids.includes(r.eventId)).length,
                receipts: receipts.result.filter((r) => ids.includes(r.eventId)).length,
              });
          });
        } finally {
          db.close();
        }
      },
      { mode, ids: fixtureIds },
    );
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
    const final = await inspect('read');
    assert.deepEqual(final.rows[0], original);
    assert.equal(final.rows[1].releaseReview, 'kept-local');
    assert.equal(final.rows[1].status, 'pending');
    assert.equal(final.rows[2].releaseReview, undefined);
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
