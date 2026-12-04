import { applicationLedgerDatabase } from '../ledger/runtime';
import { createInspector } from '../triage/inspector';
import type { EvidenceSink } from './evidence';

/** Only a trusted capture binding can associate a delivery with a tab/document. */
export function destinationObserver(eventId: string, destinationId: string): EvidenceSink {
  return async (evidence) => {
    if (import.meta.env.MODE === 'test') return;
    try {
      const database = await applicationLedgerDatabase();
      await createInspector(database, Date.now).recordEvent(eventId, destinationId, evidence);
    } catch {
      // Advisory evidence must not change delivery decisions.
    }
  };
}
