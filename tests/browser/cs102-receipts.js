// oxlint-disable-next-line no-unused-expressions -- Evaluated as a function by both browser harnesses.
async (mode, sourceId) => {
  const ids = ['cs102-fixture-confirm', 'cs102-fixture-dismiss', 'cs102-fixture-blocked'];
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('omniscrobbler-ledger');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(['events', 'receipts', 'meta'], 'readwrite');
      const events = tx.objectStore('events');
      const receipts = tx.objectStore('receipts');
      const meta = tx.objectStore('meta');
      const outcomes = {};
      tx.oncomplete = () => resolve(outcomes);
      tx.onabort = () => reject(tx.error);
      if (mode === 'seed') {
        const request = events.get(sourceId);
        request.onsuccess = () => {
          const source = request.result;
          if (!source) {
            tx.abort();
            return;
          }
          for (const id of ids) {
            events.add({
              ...source,
              id,
              state: { ...source.state, rawTitle: id },
              status: 'failed',
              attempts: 1,
              delivered: { webhook: 'uncertain' },
              destinationIds: ['webhook'],
              backendRetry: {},
              undoUntil: undefined,
              resolutionPending: false,
            });
            receipts.add({
              eventId: id,
              backendId: 'webhook',
              ...(id.endsWith('blocked') ? { accountId: 'cs102-fixture-account' } : {}),
              outcome: 'uncertain',
              outcomeAt: Date.now(),
              attempts: 1,
            });
          }
        };
      } else if (mode === 'outcomes') {
        for (const id of ids) {
          const request = receipts.get([id, 'webhook']);
          request.onsuccess = () => {
            outcomes[id] = request.result?.outcome;
          };
        }
      } else if (mode === 'cleanup') {
        for (const id of ids) {
          events.delete(id);
          receipts.delete([id, 'webhook']);
          const prefix = 'cs-102:receipt:' + JSON.stringify(id) + ':';
          meta.delete(IDBKeyRange.bound(prefix, prefix.slice(0, -1) + ';', false, true));
        }
      } else {
        tx.abort();
      }
    });
  } finally {
    db.close();
  }
};
