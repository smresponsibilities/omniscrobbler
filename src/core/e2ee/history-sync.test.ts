import { describe, expect, it, vi } from 'vitest';
import { syncHistory } from './history-sync';
import { encrypt, decrypt } from './sync-engine';
import type { Envelope } from './sync-contract';
import type { ScrobbleEvent } from '../../types';

describe('CS-107 inert history projection', () => {
  const passphrase = 'fixture recovery passphrase';
  const row: ScrobbleEvent = {
    id: 'remote-fixture',
    state: {
      connectorId: 'fixture',
      kind: 'movie',
      rawTitle: 'Fixture title',
      url: 'https://fixture.invalid/watch?private=secret',
      progress: 1,
      paused: false,
      capturedAt: 100,
    },
    createdAt: 100,
    status: 'sent',
    attempts: 2,
    delivered: { trakt: 'ok' },
  };

  it('does not project locally when a remote write is rejected', async () => {
    const transport = {
      pull: async () => encrypt(passphrase, [], 1),
      push: vi.fn(async () => {
        throw new Error('Conditional write rejected');
      }),
    };
    const ledger = {
      historySnapshot: vi.fn(async () => [row]),
      importHistory: vi.fn(async () => 0),
    };
    await expect(syncHistory(ledger, transport, passphrase, false)).rejects.toMatchObject({
      phase: 'conditional remote write',
    });
    expect(ledger.importHistory).not.toHaveBeenCalled();
  });

  it('recovers an acknowledged remote write after interrupted local projection', async () => {
    let remote: Envelope = await encrypt(passphrase, [], 1);
    const transport = {
      pull: async () => remote,
      push: vi.fn(async (value: Envelope) => {
        remote = value;
      }),
    };
    const ledger = {
      historySnapshot: vi.fn(async (): Promise<ScrobbleEvent[]> => [row]),
      importHistory: vi.fn(async (_records: readonly ScrobbleEvent[]) => 1),
    };
    ledger.importHistory.mockRejectedValueOnce(new Error('Local transaction interrupted'));
    await expect(syncHistory(ledger, transport, passphrase, false)).rejects.toMatchObject({
      phase: 'local projection after remote write',
    });
    const committed = await decrypt(passphrase, remote);
    expect(await syncHistory(ledger, transport, passphrase, false)).toBe(1);
    expect(await decrypt(passphrase, remote)).toEqual(committed);
    expect(ledger.importHistory).toHaveBeenLastCalledWith([
      expect.objectContaining({ id: row.id, status: 'pending', attempts: 0, delivered: {} }),
    ]);
  });

  it('imports an authenticated read-only source without a remote write', async () => {
    const transport = {
      readOnly: true,
      pull: async () => encrypt(passphrase, [], 1),
      push: vi.fn(async () => {}),
    };
    const ledger = {
      historySnapshot: vi.fn(async () => [row]),
      importHistory: vi.fn(async () => 1),
    };
    await expect(syncHistory(ledger, transport, passphrase, false)).resolves.toBe(1);
    expect(transport.push).not.toHaveBeenCalled();
    expect(ledger.importHistory).toHaveBeenCalledTimes(1);
  });

  it('omits manually entered occurrences from the existing encrypted History transport', async () => {
    const manual: ScrobbleEvent = {
      ...row,
      id: 'manual-history-12345678-1234-4234-8234-123456789abc',
      manualDate: '2024-02-29',
      state: {
        ...row.state,
        connectorId: 'manual-history',
        url: '',
        rawTitle: 'Private manual title',
      },
      status: 'pending',
      attempts: 0,
      delivered: {},
    };
    let remote = await encrypt(passphrase, [], 1);
    const transport = {
      pull: async () => remote,
      push: vi.fn(async (value: Envelope) => {
        remote = value;
      }),
    };
    const ledger = {
      historySnapshot: vi.fn(async () => [manual, row]),
      importHistory: vi.fn(async (_records: readonly ScrobbleEvent[]) => 1),
    };
    await expect(syncHistory(ledger, transport, passphrase, false)).resolves.toBe(1);
    expect(JSON.stringify(await decrypt(passphrase, remote))).not.toContain(manual.state.rawTitle);
    expect(ledger.importHistory).toHaveBeenCalledWith([expect.objectContaining({ id: row.id })]);
  });

  it('rejects a wrong passphrase without remote or local writes', async () => {
    const transport = {
      pull: async () => encrypt('fixture original passphrase', [], 1),
      push: vi.fn(async () => {}),
    };
    const ledger = {
      historySnapshot: vi.fn(async (): Promise<ScrobbleEvent[]> => []),
      importHistory: vi.fn(async () => 0),
    };
    await expect(syncHistory(ledger, transport, 'wrong passphrase', true)).rejects.toThrow();
    expect(transport.push).not.toHaveBeenCalled();
    expect(ledger.importHistory).not.toHaveBeenCalled();
  });
});
