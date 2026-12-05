import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { expect, it, vi } from 'vitest';
import { LedgerDatabase } from '../ledger/database';
import { createArbitration } from './arbitration-engine';
import type { Observation } from './arbitration-contract';

it('reopens the durable reading deadline and admits only the final stable unit', async () => {
  const database = new LedgerDatabase(new IDBFactory());
  const engine = () => createArbitration({ database, diagnostic: vi.fn() });
  const observation = (unit: number, observedAt: number): Observation => ({
    tabId: 1,
    documentId: 'reader',
    canonicalKey: 'reader:book',
    kind: 'reading',
    progress: 1,
    observedAt,
    audible: false,
    focused: true,
    pip: false,
    playing: true,
    preview: false,
    unit,
  });
  try {
    for (const unit of [1, 2, 3]) {
      const result = await engine().observe(observation(unit, 1000 + unit * 100));
      expect(result.readingReady).toBe(false);
      expect(result.commit).toBe(false);
    }
    database.close();
    expect((await engine().observe(observation(3, 3299))).readingReady).toBe(false);
    expect((await engine().observe(observation(3, 3300))).readingReady).toBe(true);
    const checkpoints = await engine().flush(3300);
    expect(checkpoints.filter((row) => row.commit).map((row) => row.unit)).toEqual([3]);
    expect(await engine().flush(4300)).toEqual([]);
  } finally {
    database.close();
  }
});
