import { describe, expect, it, vi } from 'vitest';
import { syncHistory } from './history-sync';
import { encrypt } from './sync-engine';
import type { ScrobbleEvent } from '../../types';

describe('CS-107 inert history projection', () => {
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
