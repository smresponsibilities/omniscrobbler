module.exports = async function releaseState({ mode }) {
  const isUnitCase = typeof mode === 'string' && mode.startsWith('unit-');
  if (isUnitCase) mode = mode.slice(5);
  const ids = isUnitCase
    ? ['unit-review-pending']
    : ['review-release-original', 'review-release-local', 'review-release-separate'];
  if (
    mode === 'ready' &&
    !(await indexedDB.databases()).some(({ name }) => name === 'omniscrobbler-ledger')
  )
    return false;
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open('omniscrobbler-ledger');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(
        ['events', 'queue', 'receipts', 'meta'],
        mode === 'read' || mode === 'ready' ? 'readonly' : 'readwrite',
      );
      tx.onabort = () => reject(tx.error);
      if (mode === 'ready') {
        const marker = tx.objectStore('meta').get('migrationVersion');
        tx.oncomplete = () => resolve(marker.result?.value === 1);
        return;
      }
      const events = tx.objectStore('events');
      const now = Date.now();
      if (mode === 'seed' && isUnitCase) {
        events.add({
          id: ids[0],
          createdAt: now,
          attempts: 0,
          delivered: {},
          resolutionPending: false,
          status: 'needs-confirmation',
          lastError: 'destination-unit-conflict',
          destinationIds: ['simkl'],
          resolved: {
            kind: 'show',
            title: 'Fixture resolved series',
            ids: { simkl: 123 },
            confidence: 1,
            source: 'user',
          },
          state: {
            connectorId: 'generic-video',
            kind: 'show',
            url: 'https://example.invalid/series',
            rawTitle: 'Fixture absolute episode',
            season: 1,
            episode: 42,
            progress: 1,
            paused: false,
            capturedAt: now,
          },
        });
      } else if (mode === 'seed')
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
              url: 'https://mangadex.org/chapter/' + i + '2345678-1234-1234-1234-123456789abc',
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
};
