// oxlint-disable-next-line no-unused-expressions -- Evaluated by both real browser harnesses.
async (mode) => {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('omniscrobbler-ledger');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(['events', 'meta', 'queue'], 'readwrite');
      const events = tx.objectStore('events');
      const meta = tx.objectStore('meta');
      const range = IDBKeyRange.bound('cs104-archive:', 'cs104-archive;', false, true);
      const count = events.count(range);
      tx.onabort = () => reject(tx.error);
      tx.oncomplete = () => resolve(count.result);
      if (mode === 'count') return;
      if (mode === 'cleanup') events.delete(range);
      if (mode === 'seed') {
        // Stay within the existing 4096-character portable title limit while exceeding 8 MiB.
        const title = 'Archive fixture '.repeat(250);
        for (let i = 0; i < 1150; i++) {
          const id = 'cs104-archive:' + String(i).padStart(5, '0');
          const now = Date.now();
          events.add({
            id,
            createdAt: now,
            state: {
              connectorId: 'fixture',
              kind: 'movie',
              url: 'https://archive.invalid/movie',
              rawTitle: title,
              progress: 1,
              paused: false,
              capturedAt: now,
            },
            resolved: {
              kind: 'movie',
              title,
              ids: { tmdb: 1 },
              confidence: 1,
              source: 'user',
            },
            status: 'sent',
            attempts: 0,
            delivered: {},
          });
        }
      }
      const request = meta.get('revision');
      request.onsuccess = () => meta.put({ key: 'revision', value: request.result.value + 1 });
    });
  } finally {
    db.close();
  }
};
