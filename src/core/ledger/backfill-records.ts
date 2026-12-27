import type { LedgerReceipt } from './ledger';

/** Versioned logical extension of the v1 schema: preserve native store/index compatibility. */
const ARCHIVE_PREFIX = 'cs-100:receipt:';

function prefix(eventId: string): string {
  return ARCHIVE_PREFIX + JSON.stringify(eventId) + ':';
}

export function archivedReceiptRange(eventId: string): IDBKeyRange {
  const start = prefix(eventId);
  // Exclusive ASCII successor avoids noncharacters in bundled content scripts.
  return IDBKeyRange.bound(start, start.slice(0, -1) + ';', false, true);
}

/** Indexed prefix for all archived delivery evidence, never including other metadata. */
export function archivedReceiptsRange(): IDBKeyRange {
  return IDBKeyRange.bound(ARCHIVE_PREFIX, ARCHIVE_PREFIX.slice(0, -1) + ';', false, true);
}

export function archivedReceiptRecord(receipt: LedgerReceipt) {
  if (!receipt.accountId) throw new Error('Cannot archive an unbound receipt');
  return {
    key: prefix(receipt.eventId) + JSON.stringify([receipt.backendId, receipt.accountId]),
    version: 1,
    receipt,
  };
}

export function BACKFILL_RECORD_RANGE(): IDBKeyRange {
  return IDBKeyRange.bound('cs-100:', 'cs-100;', false, true);
}
