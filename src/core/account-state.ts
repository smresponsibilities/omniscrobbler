import { get } from './storage';
import type { Backend, ScrobbleEvent } from '../types';

export interface AccountRow {
  id: string;
  connected: boolean;
  hasLocalAccountData: boolean;
  accountName?: string;
  /** Latest confirmed delivery time; legacy history falls back to occurrence time. */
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
      const at = (event: ScrobbleEvent) =>
        event.backendRetry?.[backend.id]?.outcomeAt ?? event.createdAt;
      const delivered = history
        .filter(
          (event) =>
            event.delivered[backend.id] !== undefined ||
            event.backendRetry?.[backend.id]?.lastError,
        )
        .sort((a, b) => at(b) - at(a));
      const lastDelivery = delivered.find((event) => event.delivered[backend.id] === 'ok');
      const lastFailure = delivered.find(
        (event) =>
          event.delivered[backend.id] === 'failed' ||
          event.delivered[backend.id] === 'uncertain' ||
          Boolean(event.backendRetry?.[backend.id]?.lastError),
      );
      return {
        id: backend.id,
        connected,
        hasLocalAccountData: Boolean(
          tokens && typeof tokens === 'object' && Object.keys(tokens).length,
        ),
        accountName: (tokens as { accountName?: string } | undefined)?.accountName,
        lastDeliveryAt: lastDelivery ? at(lastDelivery) : undefined,
        lastError:
          lastFailure && (!lastDelivery || at(lastFailure) > at(lastDelivery))
            ? lastFailure.delivered[backend.id] === 'uncertain'
              ? 'Delivery outcome uncertain; check the destination before retrying.'
              : (lastFailure.backendRetry?.[backend.id]?.lastError ?? lastFailure.lastError)
            : undefined,
      };
    }),
  );
}
