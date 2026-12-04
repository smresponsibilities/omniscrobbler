import { readRequest, type LedgerDatabase } from '../ledger/database';
import type {
  DecisionEvidence,
  DecisionInput,
  DiagnosticReason,
  DiagnosticRecord,
} from './triage-contract';

const KEY = 'cs-102:diagnostics';
const PER_TAB = 32;
const GLOBAL = 256;
const TTL = 30 * 60 * 1000;

interface TabDecisions {
  tabId: number;
  documentId: string;
  touchedAt: number;
  records: DiagnosticRecord[];
}

interface Journal {
  key: typeof KEY;
  version: 1;
  tabs: TabDecisions[];
}

export function validId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 256 &&
    Array.from(value).every((character) => {
      const n = character.codePointAt(0) ?? 0;
      return (
        n >= 32 &&
        n !== 127 &&
        !(n >= 55296 && n <= 57343) &&
        !(n >= 64976 && n <= 65007) &&
        n % 65536 < 65534
      );
    })
  );
}

export function validDestination(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z][a-z0-9-]{0,63}$/.test(value);
}

function validTab(tabId: number): boolean {
  return Number.isSafeInteger(tabId) && tabId >= 0;
}

function originOf(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || raw.length > 8192) return undefined;
  try {
    const url = new URL(raw);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
      return undefined;
    return url.origin;
  } catch {
    return undefined;
  }
}

function reason(evidence: DecisionEvidence): DiagnosticReason {
  if (evidence.stage === 'capture') {
    if (
      ![
        evidence.matched,
        evidence.hostPermission,
        evidence.consent,
        evidence.paused,
        evidence.shortPlayback,
        evidence.thresholdMet,
      ].every((value) => typeof value === 'boolean')
    )
      throw new Error('Invalid capture evidence');
    if (!evidence.matched) return 'unmatched-site';
    if (!evidence.hostPermission) return 'missing-host-permission';
    if (!evidence.consent) return 'missing-consent';
    if (evidence.paused) return 'paused';
    if (evidence.shortPlayback) return 'short-playback';
    return evidence.thresholdMet ? 'eligible' : 'threshold-not-met';
  }
  if (
    evidence.stage !== 'destination' ||
    !['active', 'disabled'].includes(evidence.availability) ||
    typeof evidence.consent !== 'boolean' ||
    typeof evidence.accountMatches !== 'boolean' ||
    !['missing', 'ambiguous', 'resolved', 'not-required'].includes(evidence.identity) ||
    ![
      'eligible',
      'delivered',
      'rate-limited',
      'capacity-rejected',
      'transport-error',
      'uncertain',
    ].includes(evidence.outcome)
  )
    throw new Error('Invalid destination evidence');
  if (evidence.availability === 'disabled') return 'disabled-destination';
  if (!evidence.consent) return 'missing-consent';
  if (!evidence.accountMatches) return 'account-mismatch';
  if (evidence.identity === 'missing') return 'missing-id';
  if (evidence.identity === 'ambiguous') return 'ambiguous-id';
  return evidence.outcome;
}

function journal(row: Journal | undefined): Journal {
  if (!row) return { key: KEY, version: 1, tabs: [] };
  if (row.version !== 1 || !Array.isArray(row.tabs) || row.tabs.length > GLOBAL)
    throw new Error('Invalid diagnostic journal');
  return row;
}

function fresh(record: DiagnosticRecord, now: number): boolean {
  return record.observedAt <= now && record.observedAt >= now - TTL;
}

function prune(data: Journal, now: number): void {
  for (const tab of data.tabs) {
    tab.records = tab.records.filter((row) => fresh(row, now)).slice(0, PER_TAB);
  }
  data.tabs = data.tabs.filter((tab) => tab.touchedAt >= now - TTL);
  // Only a bounded set of live document generations is retained.
  data.tabs.sort((a, b) => b.touchedAt - a.touchedAt || a.tabId - b.tabId);
  data.tabs = data.tabs.slice(0, GLOBAL);
  const ordered = data.tabs.flatMap((tab) => tab.records.map((row) => ({ tab, row })));
  ordered.sort((a, b) => b.row.observedAt - a.row.observedAt || a.tab.tabId - b.tab.tabId);
  for (const { tab, row } of ordered.slice(GLOBAL)) {
    tab.records = tab.records.filter((record) => record !== row);
  }
}

export function createInspector(database: LedgerDatabase, now: () => number) {
  function update(change: (data: Journal, at: number) => void): Promise<void> {
    const at = now();
    return database.transact(['meta'], 'readwrite', (tx, finish) => {
      const store = tx.objectStore('meta');
      readRequest(tx, store.get(KEY), (raw: Journal | undefined) => {
        const data = journal(raw);
        prune(data, at);
        change(data, at);
        prune(data, at);
        store.put(data);
        finish(undefined);
      });
    });
  }

  function beginDocument(tabId: number, documentId: string): Promise<void> {
    if (!validTab(tabId) || !validId(documentId)) throw new Error('Invalid document generation');
    return update((data, at) => {
      const prior = data.tabs.find((tab) => tab.tabId === tabId);
      if (prior?.documentId === documentId) {
        prior.touchedAt = at;
        return;
      }
      data.tabs = data.tabs.filter((tab) => tab.tabId !== tabId);
      data.tabs.push({ tabId, documentId, touchedAt: at, records: [] });
    });
  }

  function forgetTab(tabId: number): Promise<void> {
    return update((data) => {
      data.tabs = data.tabs.filter((tab) => tab.tabId !== tabId);
    });
  }

  function recordDecision(input: DecisionInput): Promise<void> {
    if (
      !validTab(input.tabId) ||
      !validId(input.documentId) ||
      !Number.isSafeInteger(input.observedAt)
    )
      throw new Error('Invalid diagnostic decision');
    const origin = originOf(input.siteUrl);
    const record: DiagnosticRecord = {
      reason: reason(input.evidence),
      observedAt: input.observedAt,
      ...(origin ? { origin } : {}),
      ...(validId(input.eventId) ? { eventId: input.eventId } : {}),
      ...(validDestination(input.destinationId) ? { destinationId: input.destinationId } : {}),
    };
    return update((data, at) => {
      const tab = data.tabs.find((entry) => entry.tabId === input.tabId);
      if (!tab || tab.documentId !== input.documentId || !fresh(record, at)) return;
      tab.touchedAt = at;
      tab.records.unshift(record);
      tab.records.sort((a, b) => b.observedAt - a.observedAt);
    });
  }

  function inspectTab(tabId: number): Promise<readonly DiagnosticRecord[]> {
    const at = now();
    return database.transact(['meta'], 'readonly', (tx, finish) => {
      readRequest(tx, tx.objectStore('meta').get(KEY), (raw: Journal | undefined) => {
        const tab = journal(raw).tabs.find((entry) => entry.tabId === tabId);
        finish(tab?.records.filter((record) => fresh(record, at)) ?? []);
      });
    });
  }

  return { beginDocument, forgetTab, recordDecision, inspectTab };
}
