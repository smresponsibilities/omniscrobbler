// oxlint-disable-next-line no-unused-expressions -- Evaluated by both real browser harnesses.
async (mode) => {
  const api = globalThis.browser ?? globalThis.chrome;
  const accountId = 'cs108-fixture';
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('omniscrobbler-ledger');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    if (mode === 'seed')
      await api.storage.local.set({
        'backends:anilist': { accessToken: 'fixture-token', accountId },
      });
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(['events', 'receipts', 'meta'], 'readwrite');
      const meta = tx.objectStore('meta');
      let output;
      tx.oncomplete = () => resolve(output);
      tx.onabort = () => reject(tx.error);
      if (mode === 'state') {
        const request = meta.get('cs-108:scheduler');
        request.onsuccess = () => {
          output = request.result?.rows.find((row) => row.scope.accountId === accountId);
        };
        return;
      }
      for (let mediaId = 801; mediaId <= 806; mediaId++) {
        const id = 'cs108-' + mediaId;
        const events = tx.objectStore('events');
        const receipts = tx.objectStore('receipts');
        if (mode === 'cleanup') {
          events.delete(id);
          receipts.delete([id, 'anilist']);
          continue;
        }
        const now = Date.now();
        events.add({
          id,
          createdAt: now,
          state: {
            connectorId: 'fixture',
            kind: 'anime',
            url: 'http://127.0.0.1:18765/deliver',
            rawTitle: id,
            episode: 1,
            progress: 1,
            paused: false,
            capturedAt: now,
          },
          resolved: {
            kind: 'anime',
            title: id,
            ids: { anilist: mediaId },
            confidence: 1,
            source: 'user',
          },
          status: 'sent',
          attempts: 1,
          delivered: { anilist: 'ok' },
        });
        receipts.add({
          eventId: id,
          backendId: 'anilist',
          accountId,
          outcome: 'ok',
          outcomeAt: now,
          attempts: 1,
        });
      }
    });
  } finally {
    db.close();
    if (mode === 'cleanup') await api.storage.local.remove('backends:anilist');
  }
};
