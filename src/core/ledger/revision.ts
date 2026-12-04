import { browser } from 'wxt/browser';

export const LEDGER_REVISION_KEY = 'ledgerRev';
export const LEDGER_CHANNEL = 'omniscrobbler-ledger';
const LOGICAL_KEYS = ['history', 'queue', 'sessions'] as const;

/** Advisory notification only. Never call this before the authoritative IDB commit. */
export async function publishLedgerRevision(revision: number): Promise<void> {
  if (!Number.isSafeInteger(revision) || revision < 1) throw new Error('Invalid ledger revision');
  if (typeof BroadcastChannel !== 'undefined') {
    const channel = new BroadcastChannel(LEDGER_CHANNEL);
    try {
      channel.postMessage({ revision });
    } finally {
      channel.close();
    }
  }
  // A read/compare/write of a local mirror is not atomic across contexts without Web Locks.
  // If locks are unavailable, use BroadcastChannel and reconcile from IDB on reconnect instead.
  if (typeof navigator === 'undefined' || typeof navigator.locks?.request !== 'function') return;
  await navigator.locks.request('omni:ledger:revision', async () => {
    const existing = (await browser.storage.local.get(LEDGER_REVISION_KEY))[LEDGER_REVISION_KEY];
    if (typeof existing !== 'number' || !Number.isSafeInteger(existing) || existing < revision) {
      await browser.storage.local.set({ [LEDGER_REVISION_KEY]: revision });
    }
  });
}

export function affectsLedger(matchesKey?: (key: string) => boolean): boolean {
  return !matchesKey || LOGICAL_KEYS.some(matchesKey);
}
