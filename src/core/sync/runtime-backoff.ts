import { browser } from 'wxt/browser';
import { applicationLedgerDatabase } from '../ledger/runtime';
import type { LedgerDatabase } from '../ledger/database';
import { createScheduler } from './reconcile-engine';

export async function rateLimitScheduler(now = Date.now, database?: LedgerDatabase) {
  return createScheduler({
    database: database ?? (await applicationLedgerDatabase()),
    now,
    // This adapter provides deadline storage only. Network reconciliation is disabled
    // until a provider has an approved incremental read contract.
    preflight: async (scope) => ({
      enabled: false,
      consent: false,
      accountId: scope.accountId,
      approvedEndpoint: false,
    }),
    pull: async () => {
      throw new Error('Incremental pull not registered');
    },
    conflict: () => {},
    alarms: {
      get: async (name) => browser.alarms?.get?.(name),
      create: async (name, scheduledTime) => {
        await browser.alarms?.create?.(name, { when: scheduledTime });
      },
      clear: async (name) => {
        await browser.alarms?.clear?.(name);
      },
    },
  });
}
