import { isManualHistoryRecord } from '../manual-history-record';
import { portableEvent } from '../backup';
import type { ScrobbleEvent } from '../../types';
import type { Ledger } from '../ledger/ledger';
import type { LedgerDatabase } from '../ledger/database';
import { collectState, prepareState } from './state-sync';
import type { Operation, Transport } from './sync-contract';
import { decrypt, encrypt, merge, SyncObjectMissing } from './sync-engine';

function portable(value: unknown): ScrobbleEvent {
  const row = portableEvent(value);
  if (!row || isManualHistoryRecord(row)) throw new Error('Invalid synchronized occurrence');
  const url = new URL(row.state.url);
  url.search = '';
  url.hash = '';
  return {
    id: row.id,
    state: { ...row.state, url: url.href },
    ...(row.resolved ? { resolved: row.resolved } : {}),
    ...(row.startedOnly ? { startedOnly: true } : {}),
    createdAt: row.createdAt,
    status: 'pending',
    attempts: 0,
    delivered: {},
  };
}

export class SyncPhaseError extends Error {
  constructor(readonly phase: string) {
    super('Encrypted synchronization failed');
  }
}

/** User-invoked append-only history transfer. Never imports remote delivery intent. */
export async function syncHistory(
  ledger: Pick<Ledger, 'historySnapshot' | 'importHistory'>,
  transport: Transport,
  passphrase: string,
  initialize: boolean,
  database?: LedgerDatabase,
): Promise<number> {
  if (transport.readOnly && initialize) throw new SyncPhaseError('read-only transport');
  let remote: readonly Operation[] = [];
  let keyVersion = 1;
  try {
    const envelope = await transport.pull();
    const decoded = await decrypt(passphrase, envelope);
    if (!Array.isArray(decoded)) throw new Error('Invalid encrypted operation log');
    remote = merge(decoded as Operation[]).operations;
    keyVersion = envelope.keyVersion;
  } catch (error) {
    if (!(initialize && error instanceof SyncObjectMissing))
      throw new SyncPhaseError('remote read or authentication');
  }
  const known = new Set(
    remote
      .filter((operation) => operation.entity === 'occurrence')
      .map((operation) => operation.key),
  );
  const local: Operation[] = [];
  for (const value of await ledger.historySnapshot(5000)) {
    if (value.startedOnly || isManualHistoryRecord(value)) continue; // Neither incomplete nor local-only records can travel.
    const row = portable(value);
    if (known.has(row.id)) continue;
    known.add(row.id);
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(row.id));
    const id = Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
    local.push({
      id: 'occurrence:' + id,
      entity: 'occurrence',
      key: row.id,
      clock: { wall: row.createdAt, logical: 0, device: 'portable-history' },
      value: row,
    });
  }
  const state = await (database ? collectState(database) : Promise.resolve([])).catch(() => {
    throw new SyncPhaseError('local state collection');
  });
  const combined = merge([...remote, ...local, ...state]);
  const applyState = database ? await prepareState(database, combined.operations) : undefined;
  const winners = new Map<string, Operation>();
  for (const operation of combined.operations) {
    if (operation.entity === 'occurrence') winners.set(operation.key, operation);
  }
  const records: ScrobbleEvent[] = [];
  for (const operation of winners.values()) {
    if (operation.deleted) continue;
    const row = portable(operation.value);
    if (row.id !== operation.key) throw new Error('Occurrence key mismatch');
    records.push(row);
  }
  // Validate all operations before any write. A failed or stale remote write cannot
  // import local data, and a successful remote write is recoverable on the next pull.
  if (!transport.readOnly) {
    const envelope = await encrypt(passphrase, combined.operations, keyVersion).catch(() => {
      throw new SyncPhaseError('encryption');
    });
    await transport.push(envelope).catch(() => {
      throw new SyncPhaseError('conditional remote write');
    });
  }
  try {
    await applyState?.();
    return await ledger.importHistory(records);
  } catch {
    // The remote write was acknowledged; missing-only import makes the next
    // user-invoked pull recoverable without replaying delivery.
    throw new SyncPhaseError(
      transport.readOnly ? 'local read-only projection' : 'local projection after remote write',
    );
  }
}
