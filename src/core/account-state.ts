import { get } from './storage';
import type { Backend, ScrobbleEvent } from '../types';

export interface AccountRow {
  id: string;
  connected: boolean;
  accountName?: string;
  /** createdAt of the newest event this backend accepted */
  lastDeliveryAt?: number;
  lastError?: string;
}

/**
 * One row per backend for the options page (CS-021): connection state from the adapter,
 * the stored account name if the adapter saved one, and per-backend delivery outcome
 * derived from history; so a remote revoke shows up as an error state, never silently.
 */
export async function accountRows(
  backends: readonly Backend[],
  history: readonly ScrobbleEvent[],
): Promise<AccountRow[]> {
  return Promise.all(
    backends.map(async (backend) => {
      const connected = await backend.isConnected().catch(() => false);
      const tokens = await get(`backends:${backend.id}`);
      const delivered = history.filter((event) => event.delivered[backend.id] !== undefined);
      const lastDelivery = [...delivered]
        .reverse()
        .find((event) => event.delivered[backend.id] === 'ok');
      const lastFailure = [...delivered]
        .reverse()
        .find(
          (event) =>
            event.delivered[backend.id] === 'failed' || event.delivered[backend.id] === 'uncertain',
        );
      return {
        id: backend.id,
        connected,
        accountName: (tokens as { accountName?: string } | undefined)?.accountName,
        lastDeliveryAt: lastDelivery?.createdAt,
        lastError:
          lastFailure?.delivered[backend.id] === 'uncertain'
            ? 'Delivery outcome uncertain; check the destination before retrying.'
            : !connected || lastDelivery === undefined
              ? (lastFailure?.backendRetry?.[backend.id]?.lastError ?? lastFailure?.lastError)
              : undefined,
      };
    }),
  );
}
