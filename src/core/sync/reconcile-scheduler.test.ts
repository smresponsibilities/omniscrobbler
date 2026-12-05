import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LedgerDatabase } from '../ledger/database';
import type {
  AccountScope,
  Delta,
  Preflight,
  Progress,
  ReconcileImplementation,
} from './reconcile-contract';

const modules = import.meta.glob<ReconcileImplementation>('./reconcile-engine.ts', {
  eager: true,
});

function api() {
  const module = modules['./reconcile-engine.ts'];
  if (!module) throw new Error('CS-108 red-first: missing reconcile-engine.ts');
  return module;
}

const scope: AccountScope = { destination: 'trakt', accountId: 'account-a' };
const other: AccountScope = { ...scope, accountId: 'account-b' };
const alarms = new Map<string, { scheduledTime: number }>();
let database: LedgerDatabase;
let now: number;
const pull = vi.fn(async (_scope: AccountScope, _watermark?: string): Promise<Delta> => ({
  watermark: 'cursor-1',
  progress: [],
}));
const preflight = vi.fn(async (account: AccountScope): Promise<Preflight> => ({
  enabled: true,
  consent: true,
  accountId: account.accountId,
  approvedEndpoint: true,
}));
const conflict = vi.fn();
const localProgress = vi.fn(async (): Promise<readonly Progress[]> => []);

function scheduler() {
  return api().createScheduler({
    database,
    now: () => now,
    preflight,
    pull,
    conflict,
    localProgress,
    alarms: {
      get: async (name) => alarms.get(name),
      create: async (name, scheduledTime) => {
        alarms.set(name, { scheduledTime });
      },
      clear: async (name) => {
        alarms.delete(name);
      },
    },
  });
}

function progress(position: number, deleted = false): Progress {
  return { identity: 'work-1', position, deleted };
}

beforeEach(() => {
  database = new LedgerDatabase(new IDBFactory());
  now = 1_800_000_000_000;
  alarms.clear();
  pull.mockReset();
  pull.mockResolvedValue({ watermark: 'cursor-1', progress: [] });
  preflight.mockClear();
  conflict.mockClear();
  localProgress.mockReset();
  localProgress.mockResolvedValue([]);
});

afterEach(() => database.close());

describe('CS-108 incremental reconciliation', () => {
  it('persists the verified high-water cursor across reopen', async () => {
    const a = scheduler();
    expect(await a.reconcile(scope)).toBe(true);
    database.close();
    expect(await scheduler().cursor(scope)).toBe('cursor-1');
    await scheduler().reconcile(scope);
    expect(pull).toHaveBeenLastCalledWith(scope, 'cursor-1');

    pull.mockResolvedValueOnce({ watermark: 'cursor-2', progress: [progress(1)] });
    expect(await scheduler().reconcile(scope)).toBe(true);
    localProgress.mockResolvedValue([progress(2)]);
    pull.mockResolvedValueOnce({ watermark: 'cursor-3', progress: [progress(1, true)] });
    expect(await scheduler().reconcile(scope)).toBe(true);
    database.close();
    expect(await scheduler().cursor(scope)).toBe('cursor-3');
    expect(await scheduler().conflicts(scope)).toEqual([
      {
        identity: 'work-1',
        base: progress(1),
        local: progress(2),
        remote: progress(1, true),
        observedAt: now,
      },
    ]);
    expect(await scheduler().conflicts(other)).toEqual([]);
    pull.mockResolvedValueOnce({ watermark: 'cursor-4', progress: [progress(1, true)] });
    expect(await scheduler().reconcile(scope)).toBe(true);
    expect(conflict).toHaveBeenCalledTimes(1);
    expect(conflict).toHaveBeenCalledWith(scope, 'work-1');
  });

  it('isolates cursor state on account and destination switches', async () => {
    const a = scheduler();
    await a.reconcile(scope);
    expect(await a.cursor(other)).toBeUndefined();
    expect(await a.cursor({ ...scope, destination: 'simkl' })).toBeUndefined();
  });

  it('does not advance a cursor when a delta request fails', async () => {
    const a = scheduler();
    await a.reconcile(scope);
    pull.mockRejectedValueOnce(new Error('fixture offline'));
    expect(await a.reconcile(scope)).toBe(false);
    expect(await a.cursor(scope)).toBe('cursor-1');
  });

  it('isolates delimiter-bearing and supplementary Unicode scopes', async () => {
    const a = scheduler();
    const first = { destination: 'a', accountId: 'b:𠮷' };
    const second = { destination: 'a:b', accountId: '𠮷' };
    await a.reconcile(first);
    expect(await a.cursor(second)).toBeUndefined();
  });

  it('classifies one-sided local advance', () => {
    expect(api().classify(progress(1), progress(2), progress(1))).toBe('local_ahead');
  });

  it('classifies one-sided remote advance', () => {
    expect(api().classify(progress(1), progress(1), progress(2))).toBe('remote_ahead');
  });

  it('merges compatible monotonic progress', () => {
    expect(api().classify(progress(1), progress(2), progress(3))).toBe('monotonic_merge');
  });

  it('rejects deletion versus advance as a divergent conflict', () => {
    expect(api().classify(progress(1), progress(2), progress(1, true))).toBe('divergent_conflict');
  });
});

describe('CS-108 durable scheduler', () => {
  it('persists Retry-After through worker reload', async () => {
    await scheduler().defer(scope, '120');
    database.close();
    now += 60_000;
    expect(await scheduler().acquire(scope)).toBe(false);
    now += 61_000;
    expect(await scheduler().acquire(scope)).toBe(true);
    await scheduler().defer(other, 'malformed-provider-header');
    database.close();
    now += 59_000;
    expect(await scheduler().acquire(other)).toBe(false);
    now += 2_000;
    expect(await scheduler().acquire(other)).toBe(true);
  });

  it('supports an HTTP-date Retry-After deadline', async () => {
    await scheduler().defer(scope, new Date(now + 120_000).toUTCString());
    now += 90_000;
    expect(await scheduler().acquire(scope)).toBe(false);
  });

  it('keeps a stronger existing backoff when a shorter delay arrives', async () => {
    const a = scheduler();
    await a.defer(scope, '120');
    await a.defer(scope, '1');
    now += 30_000;
    expect(await a.acquire(scope)).toBe(false);
  });

  it('reconciles missing alarms after browser restart with a bounded wakeup', async () => {
    const a = scheduler();
    await a.defer(scope, '120');
    alarms.clear();
    await scheduler().restoreAlarms();
    expect(alarms.size).toBeGreaterThan(0);
    expect(alarms.size).toBeLessThanOrEqual(500);
    for (const alarm of alarms.values()) expect(alarm.scheduledTime).toBeGreaterThanOrEqual(now);
  });

  it('does not spend one account backoff on a different account', async () => {
    const a = scheduler();
    await a.defer(scope, '120');
    expect(await a.acquire(other)).toBe(true);
  });

  it('atomically bounds concurrent token claims', async () => {
    const a = scheduler();
    const claims = await Promise.all(Array.from({ length: 20 }, () => a.acquire(scope)));
    expect(claims.filter(Boolean).length).toBeGreaterThan(0);
    expect(claims.filter(Boolean).length).toBeLessThan(20);
  });
});

describe('CS-108 wakeup safety', () => {
  it.each([
    { enabled: false },
    { consent: false },
    { accountId: 'changed' },
    { approvedEndpoint: false },
  ])('blocks network dispatch when the current gate is %o', async (change) => {
    const a = scheduler();
    preflight.mockResolvedValueOnce({
      enabled: true,
      consent: true,
      accountId: scope.accountId,
      approvedEndpoint: true,
      ...change,
    });
    expect(await a.reconcile(scope)).toBe(false);
    expect(pull).not.toHaveBeenCalled();
    expect(await a.cursor(scope)).toBeUndefined();
  });
});
