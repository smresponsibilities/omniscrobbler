import { describe, expect, it, vi } from 'vitest';
import type { EncryptedSyncImplementation, Operation, TransportGate } from './sync-contract';

const modules = import.meta.glob<EncryptedSyncImplementation>('./sync-engine.ts', {
  eager: true,
});

function api() {
  const module = modules['./sync-engine.ts'];
  if (!module) throw new Error('CS-107 red-first: missing sync-engine.ts');
  return module;
}

const secret = {
  title: 'Private movie title',
  url: 'https://private.invalid/watch?secret=token',
  account: 'private-account',
  receipt: 'private-receipt',
};
const passphrase = 'fixture passphrase for device sync';

function operation(overrides: Partial<Operation> = {}): Operation {
  return {
    id: 'device-a:1',
    entity: 'occurrence',
    key: 'event-1',
    clock: { wall: 100, logical: 0, device: 'device-a' },
    value: secret,
    ...overrides,
  };
}

describe('CS-107 authenticated encryption', () => {
  it('uses strong KDF parameters and distinct random salts and nonces', async () => {
    const a = api();
    const first = await a.encrypt(passphrase, secret, 1);
    const second = await a.encrypt(passphrase, secret, 1);
    expect(first.iterations).toBeGreaterThanOrEqual(600_000);
    expect(Buffer.from(first.salt, 'base64')).toHaveLength(16);
    expect(Buffer.from(first.nonce, 'base64')).toHaveLength(12);
    expect(first.nonce).not.toBe(second.nonce);
    expect(first.salt).not.toBe(second.salt);
    expect(first.ciphertext).not.toBe(second.ciphertext);
  });

  it('round-trips authenticated ciphertext without plaintext leakage', async () => {
    const a = api();
    const envelope = await a.encrypt(passphrase, secret, 1);
    for (const value of Object.values(secret)) {
      expect(JSON.stringify(envelope)).not.toContain(value);
    }
    expect(await a.decrypt(passphrase, envelope)).toEqual(secret);
  });

  it('rejects a wrong passphrase', async () => {
    const a = api();
    const envelope = await a.encrypt(passphrase, secret, 1);
    await expect(a.decrypt('wrong passphrase', envelope)).rejects.toThrow(/auth/i);
  });

  it('rejects ciphertext bit flips', async () => {
    const a = api();
    const envelope = await a.encrypt(passphrase, secret, 1);
    const bytes = Buffer.from(envelope.ciphertext, 'base64');
    bytes[0] = (bytes[0] ?? 0) ^ 1;
    await expect(
      a.decrypt(passphrase, { ...envelope, ciphertext: bytes.toString('base64') }),
    ).rejects.toThrow(/auth/i);
  });

  it('authenticates the key generation as AAD', async () => {
    const a = api();
    const envelope = await a.encrypt(passphrase, secret, 1);
    await expect(a.decrypt(passphrase, { ...envelope, keyVersion: 2 })).rejects.toThrow(/auth/i);
  });

  it('rotates keys without accepting the old passphrase', async () => {
    const a = api();
    const old = await a.encrypt(passphrase, secret, 1);
    const rotated = await a.rotate(passphrase, 'new fixture passphrase', old);
    expect(rotated.keyVersion).toBe(2);
    expect(await a.decrypt('new fixture passphrase', rotated)).toEqual(secret);
    await expect(a.decrypt(passphrase, rotated)).rejects.toThrow(/auth/i);
  });
});

describe('CS-107 deterministic operation merge', () => {
  it('converges across orders and duplicate deltas without replay', () => {
    const a = api();
    const one = operation();
    const two = operation({
      id: 'device-b:1',
      entity: 'pin',
      key: 'pin-1',
      clock: { wall: 100, logical: 0, device: 'device-b' },
      value: { tmdb: 42 },
    });
    const three = operation({
      id: 'device-b:2',
      entity: 'triage',
      key: 'receipt-1',
      clock: { wall: 101, logical: 0, device: 'device-b' },
      value: { outcome: 'ok' },
    });
    const first = a.merge([one, two, three, one]);
    const second = a.merge([three, two, one]);
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    expect(first.operations).toHaveLength(3);
    expect(first.replayIds).toEqual([]);
  });

  it('retains a newer tombstone against an older delayed pin', () => {
    const a = api();
    const old = operation({ entity: 'pin', key: 'pin-1' });
    const removed = operation({
      id: 'device-b:2',
      entity: 'pin',
      key: 'pin-1',
      clock: { wall: 200, logical: 0, device: 'device-b' },
      deleted: true,
      value: null,
    });
    expect(a.merge([removed, old])).toEqual(a.merge([old, removed]));
    expect(a.merge([old, removed]).operations).toContainEqual(removed);
  });

  it('rejects two distinct contents carrying the same operation ID', () => {
    const a = api();
    expect(() => a.merge([operation(), operation({ value: 'different' })])).toThrow();
  });
});

describe('CS-107 BYO transport boundary', () => {
  it.each(['gist', 'webdav', 's3'] as const)('blocks unapproved %s transport', async (kind) => {
    const a = api();
    const fetch = vi.fn<typeof globalThis.fetch>();
    const transport = a.createTransport({
      kind,
      endpoint: 'https://fixture.invalid/sync',
      gate: async () => ({ trustedUi: true, hostPermission: true, approvedEndpoint: false }),
      fetch,
    });
    await expect(transport.pull()).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([{ trustedUi: false }, { hostPermission: false }])(
    'rejects a revoked gate before dispatch: %o',
    async (change) => {
      const a = api();
      const fetch = vi.fn<typeof globalThis.fetch>();
      const gate: TransportGate = {
        trustedUi: true,
        hostPermission: true,
        approvedEndpoint: true,
        ...change,
      };
      const transport = a.createTransport({
        kind: 'webdav',
        endpoint: 'https://fixture.invalid/sync',
        gate: async () => gate,
        fetch,
      });
      await expect(transport.pull()).rejects.toThrow();
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it.each(['timeout', 'conflict', 'success'])(
    'requires a fresh pull after a %s write',
    async (outcome) => {
      const a = api();
      const envelope = await a.encrypt(passphrase, secret, 1);
      const fetch = vi.fn<typeof globalThis.fetch>();
      const response = () =>
        new Response(JSON.stringify(envelope), { headers: { ETag: '"fixture-v1"' } });
      fetch.mockResolvedValueOnce(response());
      if (outcome === 'timeout') fetch.mockRejectedValueOnce(new Error('Network timeout'));
      else
        fetch.mockResolvedValueOnce(
          new Response('', { status: outcome === 'conflict' ? 412 : 200 }),
        );
      const transport = a.createTransport({
        kind: 'webdav',
        endpoint: 'https://fixture.invalid/sync',
        gate: async () => ({ trustedUi: true, hostPermission: true, approvedEndpoint: true }),
        fetch,
      });
      await transport.pull();
      if (outcome === 'success') await transport.push(envelope);
      else await expect(transport.push(envelope)).rejects.toThrow();
      await expect(transport.push(envelope)).rejects.toThrow(/ETag/);
      expect(fetch).toHaveBeenCalledTimes(2);
      fetch.mockResolvedValueOnce(response());
      fetch.mockResolvedValueOnce(new Response('', { status: 200 }));
      await transport.pull();
      await transport.push(envelope);
      expect(fetch).toHaveBeenCalledTimes(4);
      expect(new Headers(fetch.mock.calls[3]?.[1]?.headers).get('If-Match')).toBe('"fixture-v1"');
    },
  );

  it('reads a private Gist but never dispatches a non-atomic PATCH', async () => {
    const a = api();
    const envelope = await a.encrypt(passphrase, secret, 1);
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(
      Response.json(
        {
          public: false,
          files: {
            'omniscrobbler-sync.json': { truncated: false, content: JSON.stringify(envelope) },
          },
        },
        { headers: { ETag: '"fixture-v1"' } },
      ),
    );
    const transport = a.createTransport({
      kind: 'gist',
      endpoint: 'https://api.github.com/gists/abcdef',
      authorization: 'Bearer fixture-token',
      gate: async () => ({ trustedUi: true, hostPermission: true, approvedEndpoint: true }),
      fetch,
    });
    expect(transport.readOnly).toBe(true);
    expect(await transport.pull()).toEqual(envelope);
    await expect(transport.push(envelope)).rejects.toThrow(/read-only/);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('never sends private plaintext on an approved transport', async () => {
    const a = api();
    const envelope = await a.encrypt(passphrase, secret, 1);
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(new Response('', { status: 200 }));
    const transport = a.createTransport({
      kind: 'webdav',
      endpoint: 'https://fixture.invalid/sync',
      gate: async () => ({ trustedUi: true, hostPermission: true, approvedEndpoint: true }),
      authorization: 'Bearer fixture-token',
      fetch,
    });
    await transport.push(envelope);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(new Headers(fetch.mock.calls[0]?.[1]?.headers).get('Authorization')).toBe(
      'Bearer fixture-token',
    );
    const body = String(fetch.mock.calls[0]?.[1]?.body);
    expect(body).toContain(envelope.ciphertext);
    for (const value of Object.values(secret)) expect(body).not.toContain(value);

    fetch.mockClear();
    const s3 = a.createTransport({
      kind: 's3',
      endpoint: 'https://fixture.invalid/bucket/sync.json',
      gate: async () => ({ trustedUi: true, hostPermission: true, approvedEndpoint: true }),
      s3Credentials: {
        accessKeyId: 'AKIAEXAMPLE',
        secretAccessKey: 'fixture-secret',
        region: 'us-east-1',
      },
      now: () => new Date('2026-12-05T00:00:00Z'),
      fetch,
    });
    await s3.push(envelope);
    expect(fetch).toHaveBeenCalledTimes(1);
    const signed = new Headers(fetch.mock.calls[0]?.[1]?.headers);
    expect(signed.get('Authorization')).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE\//);
    expect(signed.get('x-amz-date')).toBe('20261205T000000Z');
    expect(signed.get('x-amz-content-sha256')).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(fetch.mock.calls[0]?.[1]?.body)).not.toContain('fixture-secret');
  });
});

describe('CS-107 deterministic high-volume merge', () => {
  it('converges across 256 operations, repeated deliveries and seeded arrival orders', () => {
    const a = api();
    const operations = Array.from({ length: 256 }, (_, index) =>
      operation({
        id: 'device-a:' + (index + 1),
        key: 'event-' + index,
        clock: { wall: index + 100, logical: 0, device: 'device-a' },
      }),
    );
    const baseline = a.merge(operations);
    expect(baseline.operations).toHaveLength(256);
    for (const seed of [104729, 130363]) {
      let state = seed;
      const shuffled = [...operations, ...operations.slice(0, 64)];
      for (let index = shuffled.length - 1; index > 0; index--) {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        const other = state % (index + 1);
        [shuffled[index]!, shuffled[other]!] = [shuffled[other]!, shuffled[index]!];
      }
      expect(a.merge(shuffled)).toEqual(baseline);
    }
  });
});

describe('conditional synchronization rejects unsafe entity tags', () => {
  it.each(['*', 'W/"fixture"', '"first", "second"', 'unquoted', ''])(
    'does not dispatch a write after an invalid ETag %s',
    async (tag) => {
      const a = api();
      const envelope = await a.encrypt(passphrase, secret, 1);
      const fetch = vi
        .fn<typeof globalThis.fetch>()
        .mockResolvedValue(new Response(JSON.stringify(envelope), { headers: { ETag: tag } }));
      const transport = a.createTransport({
        kind: 'webdav',
        endpoint: 'https://fixture.invalid/sync',
        gate: async () => ({ trustedUi: true, hostPermission: true, approvedEndpoint: true }),
        fetch,
      });
      await transport.pull();
      await expect(transport.push(envelope)).rejects.toThrow(/ETag/);
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );
});

describe('conditional synchronization accepts strong entity tags', () => {
  it.each(['"fixture-v1"', '"1"', '"abcXYZ-._:!~"', '""', '"a,b"'])(
    'preserves the exact tag %s on a conditional update',
    async (tag) => {
      const a = api();
      const envelope = await a.encrypt(passphrase, secret, 1);
      const fetch = vi
        .fn<typeof globalThis.fetch>()
        .mockResolvedValueOnce(new Response(JSON.stringify(envelope), { headers: { ETag: tag } }))
        .mockResolvedValueOnce(new Response(null, { status: 204 }));
      const transport = a.createTransport({
        kind: 'webdav',
        endpoint: 'https://fixture.invalid/sync',
        gate: async () => ({ trustedUi: true, hostPermission: true, approvedEndpoint: true }),
        fetch,
      });
      await transport.pull();
      await transport.push(envelope);
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(new Headers(fetch.mock.calls[1]?.[1]?.headers).get('If-Match')).toBe(tag);
    },
  );
});
