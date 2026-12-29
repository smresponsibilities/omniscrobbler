import { validMediaState } from './message-boundary';
import type { ScrobbleEvent } from '../types';

export const HEARTBEAT_RECEIPT_VERSION = 1;

export interface HeartbeatReceipt {
  version: typeof HEARTBEAT_RECEIPT_VERSION;
  occurrenceId: string | null;
  events: ScrobbleEvent[];
}

/** Ignore legacy arrays and malformed or unrelated events instead of presenting an unproven start. */
export function parseHeartbeatReceipt(value: unknown): HeartbeatReceipt | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const receipt = value as Record<string, unknown>;
  const id = receipt.occurrenceId;
  if (
    receipt.version !== HEARTBEAT_RECEIPT_VERSION ||
    !Array.isArray(receipt.events) ||
    receipt.events.length > 8 ||
    (id !== null && (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(id))) ||
    (id === null && receipt.events.length !== 0)
  )
    return undefined;
  const events = receipt.events.filter(
    (event): event is ScrobbleEvent =>
      event &&
      typeof event === 'object' &&
      event.id === id &&
      (event.status === 'pending' ||
        event.status === 'queued' ||
        event.status === 'needs-confirmation') &&
      validMediaState(event.state),
  );
  return events.length === receipt.events.length
    ? { version: HEARTBEAT_RECEIPT_VERSION, occurrenceId: id, events }
    : undefined;
}
