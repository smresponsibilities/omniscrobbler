import { readRequest, scan, type LedgerDatabase } from '../ledger/database';
import { MATCH_DECISIONS_LOCK } from '../resolver/cache';
import { withStorageLock } from '../storage';
import { createResolver, keyOf, validatePin } from '../resolver/fuzzy-engine';
import type { Pin } from '../resolver/resolver-contract';
import { triageMetadataRange } from '../triage/records';
import type { TriageAudit } from '../triage/triage-contract';
import type { Operation } from './sync-contract';
import { canonical } from './sync-engine';

const PROJECTION = 'cs-107:triage-projection';
const LIMIT = 10_000;

export interface SyncedAudit {
  readonly key: string;
  readonly audit: TriageAudit;
}

function resolver(database: LedgerDatabase) {
  return createResolver({
    database,
    now: Date.now,
    capacity: 1000,
    search: async () => [],
    diagnostic: () => {},
  });
}

function encoded(value: unknown): string {
  return JSON.stringify(canonical(value));
}

async function digest(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Whitelist portable fields; never export arbitrary metadata or credential stores. */
function portablePin(value: unknown): Pin {
  const pin = value as Pin;
  validatePin(pin);
  const { lookup, candidate } = pin;
  const { media } = candidate;
  const clean = JSON.parse(
    JSON.stringify({
      lookup: {
        site: lookup.site,
        kind: lookup.kind,
        title: lookup.title,
        year: lookup.year,
        episode: lookup.episode,
      },
      candidate: {
        key: candidate.key,
        episode: candidate.episode,
        media: {
          kind: media.kind,
          title: media.title,
          year: media.year,
          ids: media.ids,
          confidence: media.confidence,
          source: media.source,
          synonyms: media.synonyms,
        },
      },
    }),
  ) as Pin;
  validatePin(clean);
  return clean;
}

function portableAudit(key: string, value: unknown): SyncedAudit {
  const match = /^cs-102:receipt:(.+):([a-f0-9]{64})$/.exec(key);
  const eventId: unknown = match ? JSON.parse(match[1] ?? '') : undefined;
  const audit = value as TriageAudit;
  if (
    typeof eventId !== 'string' ||
    !eventId ||
    eventId.length > 256 ||
    !audit ||
    audit.provenance !== 'explicit-user' ||
    !['confirm', 'dismiss', 'retry_once'].includes(audit.action) ||
    !Number.isSafeInteger(audit.at) ||
    audit.at < 0 ||
    (audit.outcome !== undefined && !['ok', 'failed', 'uncertain'].includes(audit.outcome))
  )
    throw new Error('Invalid portable triage audit');
  return {
    key,
    audit: {
      action: audit.action,
      at: audit.at,
      provenance: 'explicit-user',
      ...(audit.outcome === undefined ? {} : { outcome: audit.outcome }),
    },
  };
}

export async function collectState(database: LedgerDatabase): Promise<Operation[]> {
  const operations: Operation[] = [];
  for (const pin of await resolver(database).exportPins()) {
    const value = portablePin(pin);
    const key = await digest(keyOf(value.lookup));
    operations.push({
      id: 'pin:' + (await digest(encoded(value))),
      entity: 'pin',
      key,
      clock: { wall: 0, logical: 0, device: 'portable-pin' },
      value,
    });
  }
  const audits = await database.transact<(SyncedAudit & { version: number })[]>(
    ['meta'],
    'readonly',
    (tx, finish) =>
      scan(tx, tx.objectStore('meta'), triageMetadataRange(), 'next', LIMIT + 1, finish),
  );
  if (audits.length > LIMIT) throw new Error('Triage sync capacity exceeded');
  for (const row of audits) {
    if (row.version !== 1) throw new Error('Invalid local triage audit version');
    const value = portableAudit(row.key, row.audit);
    operations.push({
      id: 'triage:' + (await digest(encoded(value))),
      entity: 'triage',
      key: value.key,
      clock: { wall: value.audit.at, logical: 0, device: 'portable-triage' },
      value: value.audit,
    });
  }
  return operations;
}

/** Remote audits are advisory only, never CS-102 authorization records. */
export async function readSyncedAudits(database: LedgerDatabase): Promise<readonly SyncedAudit[]> {
  return database.transact(['meta'], 'readonly', (tx, finish) => {
    readRequest(tx, tx.objectStore('meta').get(PROJECTION), (row) => finish(row?.audits ?? []));
  });
}

/** Validate before remote or local writes; different pin choices fail closed. */
export async function prepareState(database: LedgerDatabase, operations: readonly Operation[]) {
  const pins = new Map<string, Pin>();
  const audits = new Map<string, SyncedAudit>();
  const deleted = new Set(
    operations.filter((op) => op.deleted).map((op) => op.entity + ':' + op.key),
  );
  for (const op of operations) {
    if (op.deleted || deleted.has(op.entity + ':' + op.key)) continue;
    if (op.entity === 'pin') {
      const pin = portablePin(op.value);
      if ((await digest(keyOf(pin.lookup))) !== op.key) throw new Error('Pin key mismatch');
      const prior = pins.get(op.key);
      if (prior && encoded(prior) !== encoded(pin)) throw new Error('Conflicting user pins');
      pins.set(op.key, pin);
    } else if (op.entity === 'triage') {
      const audit = portableAudit(op.key, op.value);
      audits.set(op.key, audit);
    }
  }
  if (pins.size > LIMIT || audits.size > LIMIT) throw new Error('State sync capacity exceeded');
  return async () => {
    // Missing-only import preserves concurrent local edits. No remote operation
    // may delete or overwrite a local pin or affect a receipt or queue.
    await withStorageLock(MATCH_DECISIONS_LOCK, () =>
      resolver(database).importPins([...pins.values()], true),
    );
    await database.transact(['meta'], 'readwrite', (tx, finish) => {
      tx.objectStore('meta').put({ key: PROJECTION, audits: [...audits.values()] });
      finish(undefined);
    });
  };
}
