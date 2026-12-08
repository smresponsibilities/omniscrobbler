// oxlint-disable-next-line no-unused-expressions -- Evaluated by both real browser harnesses.
async (mode, origin) => {
  const api = globalThis.browser ?? globalThis.chrome;
  const cases = [
    ['hardcover', 'novel', { hardcover: 701 }],
    ['anilist', 'anime', { anilist: 702 }],
    ['kosync', 'manga', {}],
    ['ryot', 'movie', { tmdb: 703 }],
    ['webhook', 'movie', {}],
  ];
  const account = (provider) => 'cs104-account-' + provider;
  const hash = async (value) => {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
    return Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, '0')).join('');
  };
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('omniscrobbler-ledger');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    if (mode === 'seed') {
      const configs = {
        hardcover: { token: 'fixture-token' },
        anilist: { accessToken: 'fixture-token' },
        kosync: {
          url: origin + '/ko',
          username: 'fixture',
          userkey: 'a'.repeat(32),
          documentMappings: {
            [origin + '/deliver']: {
              digest: 'b'.repeat(32),
              positions: { 'chapter:1': '1' },
              percentages: { 'chapter:1': 0.12 },
            },
          },
        },
        ryot: { url: origin + '/backend/graphql', token: 'fixture-token', userId: 'fixture-user' },
        webhook: { url: origin + '/webhook' },
      };
      const storage = {};
      for (const [provider, config] of Object.entries(configs)) {
        storage['backends:' + provider] = {
          ...config,
          accountId: account(provider),
          allowLocalNetwork: true,
          ...(config.url ? { approvedEndpointFingerprint: await hash(config.url) } : {}),
        };
      }
      await api.storage.local.set(storage);
    }
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(['events', 'receipts', 'queue', 'meta'], 'readwrite');
      const events = tx.objectStore('events');
      const receipts = tx.objectStore('receipts');
      const queue = tx.objectStore('queue');
      const meta = tx.objectStore('meta');
      const output = {};
      tx.oncomplete = () => resolve(output);
      tx.onabort = () => reject(tx.error);
      for (const [provider, kind, identity] of cases) {
        const id = 'cs104-' + provider;
        const key = [id, provider];
        if (mode === 'seed') {
          const now = Date.now();
          events.add({
            id,
            createdAt: now,
            state: {
              connectorId: 'fixture',
              kind,
              url: origin + '/deliver',
              rawTitle: id,
              episode: 1,
              chapter: 1,
              progress: 1,
              paused: false,
              capturedAt: now,
            },
            resolved: { kind, title: id, ids: identity, confidence: 1, source: 'user' },
            status: 'queued',
            attempts: 0,
            delivered: {},
            destinationIds: [provider],
          });
          queue.add({
            eventId: id,
            backendId: provider,
            accountId: account(provider),
            status: 'pending',
            nextAttemptAt: now,
            attempts: 0,
          });
        } else if (mode === 'outcomes') {
          const request = receipts.get(key);
          request.onsuccess = () => {
            output[provider] = request.result?.outcome ?? null;
          };
        } else if (mode === 'retry' && provider === 'webhook') {
          const request = receipts.get(key);
          request.onsuccess = () => {
            if (request.result?.outcome !== 'ok') return tx.abort();
            receipts.put({ ...request.result, outcome: 'uncertain', outcomeAt: Date.now() });
          };
        } else if (mode === 'cleanup') {
          events.delete(id);
          receipts.delete(key);
          queue.delete(key);
          const prefix = 'cs-102:receipt:' + JSON.stringify(id) + ':';
          meta.delete(IDBKeyRange.bound(prefix, prefix.slice(0, -1) + ';', false, true));
        }
      }
      if (mode === 'cleanup') {
        const request = meta.get('revision');
        request.onsuccess = () => meta.put({ key: 'revision', value: request.result.value + 1 });
      }
    });
  } finally {
    db.close();
    if (mode === 'cleanup') await api.storage.local.remove(cases.map(([id]) => 'backends:' + id));
  }
};
