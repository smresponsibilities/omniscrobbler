// oxlint-disable-next-line no-unused-expressions -- Evaluated by both real-browser harnesses.
async (origin) => {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('omniscrobbler-ledger');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction('meta', 'readwrite');
      const store = tx.objectStore('meta');
      const request = store.get('cs-105:graph');
      const candidate = (title, id) => ({
        key: 'cs105-fixture-' + id,
        media: { title, kind: 'movie', ids: { trakt: id }, confidence: 1, source: 'user' },
      });
      request.onsuccess = () => {
        const graph = request.result ?? { key: 'cs-105:graph', entries: [], pins: [] };
        const now = Date.now();
        graph.entries.push(
          ...[7106, 7107].map((id) => ({
            candidate: candidate('Quasar Voyage', id),
            cachedAt: now,
            touchedAt: now,
          })),
        );
        graph.pins.push({
          lookup: { site: origin, kind: 'movie', title: 'Zircon Mountain' },
          candidate: candidate('Zircon Mountain', 7105),
        });
        store.put(graph);
      };
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
};
