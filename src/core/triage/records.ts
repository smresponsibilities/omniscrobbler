/** Logical metadata keys; the native ledger schema remains version 1. */
const ROOT = 'cs-102:receipt:';

function prefix(eventId: string): string {
  return ROOT + JSON.stringify(eventId) + ':';
}

export function triageAuditKey(eventId: string, version: string): string {
  return prefix(eventId) + version;
}

export function triageAuditRange(eventId: string): IDBKeyRange {
  const start = prefix(eventId);
  return IDBKeyRange.bound(start, start.slice(0, -1) + ';', false, true);
}

export function triageMetadataRange(): IDBKeyRange {
  return IDBKeyRange.bound(ROOT, ROOT.slice(0, -1) + ';', false, true);
}
