// Synthetic UI state only, in a fresh disposable extension profile.
(async () => {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('omniscrobbler-ledger');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(['events', 'meta'], 'readwrite');
      const events = tx.objectStore('events');
      const meta = tx.objectStore('meta');
      const now = Date.now() - 60000;
      for (let index = 0; index < 61; index++) {
        const createdAt = now - index * 60000;
        const manga = index === 1;
        const rawTitle =
          index === 0
            ? 'CI editable movie'
            : manga
              ? 'CI fractional chapter'
              : index === 2
                ? 'CI long title ' + 'unbroken'.repeat(40)
                : 'CI history ' + String(index).padStart(2, '0');
        events.add({
          id: 'ci-ui-' + index,
          createdAt,
          state: {
            connectorId: 'fixture',
            kind: manga ? 'manga' : 'movie',
            ...(manga ? { chapter: 12.5 } : {}),
            url: 'https://media.invalid/watch/' + index,
            rawTitle,
            capturedAt: createdAt,
            paused: false,
            progress: 1,
          },
          ...(manga
            ? {
                resolved: {
                  kind: 'manga',
                  title: rawTitle,
                  ids: { anilist: 987654 },
                  confidence: 1,
                  source: 'cache',
                },
              }
            : {}),
          status: 'pending',
          attempts: 0,
          delivered: {},
        });
      }
      const revision = meta.get('revision');
      revision.onsuccess = () => meta.put({ key: 'revision', value: revision.result.value + 1 });
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
})();
