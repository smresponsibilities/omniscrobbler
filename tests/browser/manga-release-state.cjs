module.exports = async function releaseState({ mode }) {
  const queuedEdit = typeof mode === 'string' && mode.startsWith('queued-edit-');
  if (queuedEdit) mode = mode.slice(12);
  const delivery = typeof mode === 'string' && mode.startsWith('delivery-');
  const fractional = delivery || (typeof mode === 'string' && mode.startsWith('fractional-'));
  const isUnitCase = fractional || (typeof mode === 'string' && mode.startsWith('unit-'));
  if (isUnitCase) mode = mode.slice(delivery ? 9 : fractional ? 11 : 5);
  const ids = queuedEdit
    ? ['queued-edit-ordinary', 'queued-edit-mapped']
    : isUnitCase
      ? [
          delivery
            ? 'episode-delivery-preview'
            : fractional
              ? 'fractional-review-pending'
              : 'unit-review-pending',
        ]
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
      if (mode === 'seed' && queuedEdit) {
        ids.forEach((id, index) => {
          const title = index ? 'Fixture mapped queued episode' : 'Fixture ordinary queued episode';
          events.add({
            id,
            createdAt: now + index,
            attempts: 0,
            delivered: {},
            resolutionPending: false,
            status: 'queued',
            destinationIds: ['simkl'],
            ...(index
              ? { destinationUnits: { simkl: { episode: 8, season: 2, providerId: '42' } } }
              : {}),
            resolved: { kind: 'show', title, ids: { simkl: 42 }, confidence: 1, source: 'user' },
            state: {
              connectorId: 'generic-video',
              kind: 'show',
              rawTitle: title,
              url: 'https://example.invalid/series',
              season: 1,
              episode: 3,
              progress: 1,
              paused: false,
              capturedAt: now + index,
            },
          });
          tx.objectStore('queue').add({
            eventId: id,
            backendId: 'simkl',
            accountId: 'synthetic-reviewed-account',
            status: 'pending',
            attempts: 0,
            nextAttemptAt: now + 86400000,
          });
        });
      } else if (mode === 'seed' && isUnitCase) {
        events.add({
          id: ids[0],
          createdAt: now,
          attempts: 0,
          delivered: {},
          resolutionPending: false,
          status: 'needs-confirmation',
          lastError: fractional ? 'destination-unit-unmapped' : 'destination-unit-conflict',
          destinationIds: delivery ? ['simkl', 'anilist'] : [fractional ? 'anilist' : 'simkl'],
          resolved: {
            kind: fractional ? 'anime' : 'show',
            title: 'Fixture resolved series',
            ids: delivery
              ? { anilist: 123, simkl: 456 }
              : fractional
                ? { anilist: 123 }
                : { simkl: 123 },
            confidence: 1,
            source: 'user',
          },
          state: {
            connectorId: 'generic-video',
            kind: fractional ? 'anime' : 'show',
            url: 'https://example.invalid/series',
            rawTitle: fractional ? 'Fixture fractional episode' : 'Fixture absolute episode',
            season: fractional ? 0 : 1,
            episode: fractional ? 6.5 : 42,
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
      if (mode === 'clear')
        ids.forEach((id) => {
          events.delete(id);
          if (queuedEdit) tx.objectStore('queue').delete([id, 'simkl']);
        });
      const rows = ids.map((id) => events.get(id));
      const jobs = tx.objectStore('queue').getAll();
      const receipts = tx.objectStore('receipts').getAll();
      tx.oncomplete = () =>
        resolve({
          rows: rows.map((r) => r.result),
          jobs: jobs.result.filter((r) => ids.includes(r.eventId)).length,
          ...(queuedEdit ? { jobRows: jobs.result.filter((r) => ids.includes(r.eventId)) } : {}),
          receipts: receipts.result.filter((r) => ids.includes(r.eventId)).length,
        });
    });
  } finally {
    db.close();
  }
};
