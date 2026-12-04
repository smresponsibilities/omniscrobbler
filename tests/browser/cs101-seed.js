// Disposable native-browser fixture: seed one more row than the former snapshot cap.
(async () => {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('omniscrobbler-ledger');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    const createdAt = Date.now() - 86400000;
    await new Promise((resolve, reject) => {
      const tx = db.transaction(['events', 'meta'], 'readwrite');
      const events = tx.objectStore('events');
      const meta = tx.objectStore('meta');
      for (let index = 0; index < 25001; index++) {
        events.add({
          id: 'cs101-' + String(index).padStart(6, '0'),
          createdAt,
          state: {
            connectorId: 'fixture',
            kind: 'movie',
            url: 'https://media.invalid/watch?token=PRIVATE_QUERY#PRIVATE_FRAGMENT',
            rawTitle: 'CS-101 fixture',
            capturedAt: createdAt,
            paused: false,
            progress: 1,
          },
          status: 'sent',
          attempts: 0,
          delivered: {},
        });
      }
      const revision = meta.get('revision');
      revision.onsuccess = () => meta.put({ key: 'revision', value: revision.result.value + 1 });
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(['events']);
      const count = tx.objectStore('events').count();
      tx.oncomplete = () => resolve(count.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
})();
