import { createServer } from 'node:http';
import { describe, expect, it } from 'vitest';
import { createTransport, decrypt, encrypt } from './sync-engine';

describe('Encrypted transport over a disposable HTTP loopback server', () => {
  it('rejects a stale concurrent write and recovers after a fresh read', async () => {
    const passphrase = 'fixture transport passphrase';
    const first = await encrypt(passphrase, ['initial'], 1);
    const second = await encrypt(passphrase, ['device A'], 1);
    const third = await encrypt(passphrase, ['device B'], 1);
    let stored = JSON.stringify(first);
    let revision = 1;
    const writes: string[] = [];
    const server = createServer(async (request, response) => {
      if (request.method === 'GET') {
        response.setHeader('ETag', '"' + revision + '"');
        response.end(stored);
        return;
      }
      if (request.method !== 'PUT') {
        response.writeHead(405).end();
        return;
      }
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      if (request.headers['if-match'] !== '"' + revision + '"') {
        response.writeHead(412).end();
        return;
      }
      stored = Buffer.concat(chunks).toString('utf8');
      writes.push(stored);
      revision++;
      response.writeHead(204).end();
    });
    try {
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Missing fixture address');
      const endpoint = 'https://fixture.invalid/object';
      // Actual HTTP conditional requests against a local service; TLS and remote hosting are
      // intentionally outside this fixture. Production endpoint validation is not changed.
      const transport = () =>
        createTransport({
          kind: 'webdav',
          endpoint,
          gate: async () => ({ trustedUi: true, hostPermission: true, approvedEndpoint: true }),
          fetch: async (url, init) => {
            expect(String(url)).toBe(endpoint);
            return fetch('http://127.0.0.1:' + address.port + '/object', init);
          },
        });
      const a = transport();
      const b = transport();
      await Promise.all([a.pull(), b.pull()]);
      await a.push(second);
      await expect(b.push(third)).rejects.toThrow('Encrypted sync write failed');
      await expect(b.push(third)).rejects.toThrow(/ETag/);
      expect(await decrypt(passphrase, await b.pull())).toEqual(['device A']);
      await b.push(third);
      expect(await decrypt(passphrase, await a.pull())).toEqual(['device B']);
      expect(writes).toHaveLength(2);
      for (const body of writes) {
        expect(body).not.toContain('device A');
        expect(body).not.toContain('device B');
        expect(body).not.toContain(passphrase);
      }
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
