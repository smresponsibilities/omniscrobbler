import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import {
  createTransport,
  decrypt,
  encrypt,
  SyncObjectMissing,
} from '../../src/core/e2ee/sync-engine';
import { validateEndpointUrl } from '../../src/core/net';

it('verifies and removes a unique encrypted object on a dedicated HTTPS WebDAV collection', async () => {
  if (process.env.CI_SYNC_APPROVAL !== 'dedicated-collection-create-and-delete')
    throw new Error('Explicit disposable collection approval required');
  const base = validateEndpointUrl(process.env.CI_WEBDAV_COLLECTION ?? '');
  const authorization = process.env.CI_WEBDAV_AUTHORIZATION;
  if (base.protocol !== 'https:' || base.search || !base.pathname.endsWith('/') || !authorization)
    throw new Error('Dedicated HTTPS collection and authorization required');
  const endpoint = new URL('omni-ci-' + randomUUID() + '.json', base).href;
  const passphrase = randomUUID() + randomUUID();
  const first = await encrypt(passphrase, ['fixture-a'], 1);
  const second = await encrypt(passphrase, ['fixture-b'], 1);
  const transport = () =>
    createTransport({
      kind: 'webdav',
      endpoint,
      authorization,
      gate: async () => ({ trustedUi: true, hostPermission: true, approvedEndpoint: true }),
      fetch,
    });
  let created = false;
  let phase = 'initial-read';
  try {
    const a = transport();
    const b = transport();
    await expect(a.pull()).rejects.toBeInstanceOf(SyncObjectMissing);
    phase = 'conditional-create';
    await a.push(first);
    created = true;
    phase = 'two-device-read';
    expect(await decrypt(passphrase, await a.pull())).toEqual(['fixture-a']);
    expect(await decrypt(passphrase, await b.pull())).toEqual(['fixture-a']);
    phase = 'conditional-update';
    await a.push(second);
    phase = 'conflict-rejection';
    await expect(b.push(first)).rejects.toThrow('Encrypted sync write failed');
    phase = 'conflict-recovery';
    expect(await decrypt(passphrase, await b.pull())).toEqual(['fixture-b']);
  } catch {
    throw new Error('Remote synchronization failed during ' + phase);
  } finally {
    // Never delete an existing object that was not successfully created by this run.
    // Do not use wildcard deletion or retry after ambiguous acknowledgement.
    if (created) {
      try {
        const init = {
          headers: { Authorization: authorization },
          redirect: 'error' as const,
          signal: AbortSignal.timeout(15000),
        };
        const response = await fetch(endpoint, init);
        const etag = response.headers.get('etag');
        if (!response.ok || !etag || !/^"[\x21\x23-\x7e]*"$/.test(etag))
          throw new Error('Unsafe cleanup');
        const body = await response.text();
        if (body !== JSON.stringify(first) && body !== JSON.stringify(second)) {
          const decoded = JSON.parse(body);
          const value = await decrypt(passphrase, decoded);
          if (
            JSON.stringify(value) !== '["fixture-a"]' &&
            JSON.stringify(value) !== '["fixture-b"]'
          )
            throw new Error('Unexpected object');
        }
        const removed = await fetch(endpoint, {
          ...init,
          method: 'DELETE',
          headers: { ...init.headers, 'If-Match': etag },
        });
        if (!removed.ok) throw new Error('Cleanup rejected');
        if ((await fetch(endpoint, init)).status !== 404) throw new Error('Cleanup unconfirmed');
      } catch {
        throw new Error('Remote cleanup unconfirmed; inspect the dedicated CI collection manually');
      }
    } else if (phase === 'conditional-create') {
      // An ambiguous creation cannot be safely deleted without independent reconciliation.
      throw new Error('Remote creation unconfirmed; inspect the dedicated CI collection manually');
    }
  }
}, 120000);
