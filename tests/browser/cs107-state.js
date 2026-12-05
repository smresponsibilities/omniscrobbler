// oxlint-disable-next-line no-unused-expressions -- Evaluated by both real browser harnesses.
async (device, origin) => {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('omniscrobbler-ledger');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(
        ['events', 'queue', 'receipts', 'meta'],
        device ? 'readwrite' : 'readonly',
      );
      const events = tx.objectStore('events');
      const meta = tx.objectStore('meta');
      if (device) {
        const id = 'cs107-device-' + device;
        const now = Date.now();
        const title = 'CS107 device ' + device;
        const pin = {
          lookup: { site: origin, kind: 'movie', title },
          candidate: {
            key: id,
            media: {
              kind: 'movie',
              title,
              ids: { trakt: device === 'a' ? 8107 : 8108 },
              confidence: 1,
              source: 'user',
            },
          },
        };
        events.add({
          id,
          createdAt: now,
          state: {
            connectorId: 'fixture',
            kind: 'movie',
            url: origin + '/cs107-media',
            rawTitle: title,
            progress: 1,
            paused: false,
            capturedAt: now,
          },
          status: 'pending',
          attempts: 0,
          delivered: {},
        });
        const graph = meta.get('cs-105:graph');
        graph.onsuccess = () => {
          const row = graph.result ?? { key: 'cs-105:graph', entries: [], pins: [] };
          row.pins.push(pin);
          meta.put(row);
        };
        meta.add({
          key: 'cs-102:receipt:' + JSON.stringify(id) + ':' + device.repeat(64),
          version: 1,
          audit: { action: 'dismiss', at: now, provenance: 'explicit-user' },
        });
        tx.oncomplete = () => resolve(true);
      } else {
        const records = events.getAll();
        const graph = meta.get('cs-105:graph');
        const audits = meta.get('cs-107:triage-projection');
        const authority = meta.getAllKeys();
        const queue = tx.objectStore('queue').getAll();
        const receipts = tx.objectStore('receipts').getAll();
        tx.oncomplete = () =>
          resolve({
            records: records.result.map((row) => row.id).sort(),
            pins: (graph.result?.pins ?? []).map((row) => row.candidate.key).sort(),
            audits: (audits.result?.audits ?? []).map((row) => row.key).sort(),
            authority: authority.result.filter((key) => String(key).startsWith('cs-102:receipt:')),
            queue: queue.result.length,
            receipts: receipts.result.length,
          });
      }
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
};
