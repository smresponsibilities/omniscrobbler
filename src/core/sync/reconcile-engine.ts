import { readRequest } from '../ledger/database';
import type {
  AccountScope,
  Conflict,
  Progress,
  ReconciliationConflict,
  Scheduler,
  SyncDependencies,
} from './reconcile-contract';

const KEY = 'cs-108:scheduler';
const LIMIT = 400;
const FLOOR = 30_000;

interface Row {
  scope: AccountScope;
  watermark?: string;
  remote: Progress[];
  conflicts?: ReconciliationConflict[];
  blockedUntil: number;
  tokenUntil: number;
  revision: number;
}
interface State {
  key: string;
  rows: Row[];
}

function valid(value: string): boolean {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 4096 &&
    [...value].every((char) => {
      const code = char.codePointAt(0) ?? 0;
      return (
        code >= 32 &&
        !(code >= 55296 && code <= 57343) &&
        !(code >= 64976 && code <= 65007) &&
        code % 65536 < 65534
      );
    })
  );
}
function scopeKey(scope: AccountScope): string {
  if (!valid(scope.destination) || !valid(scope.accountId)) throw new Error('Invalid scope');
  return JSON.stringify([scope.destination, scope.accountId]);
}
function validProgress(row: Progress): boolean {
  return (
    !!row &&
    valid(row.identity) &&
    Number.isFinite(row.position) &&
    row.position >= 0 &&
    typeof row.deleted === 'boolean'
  );
}

export function classify(base: Progress, local: Progress, remote: Progress): Conflict {
  if (
    ![base, local, remote].every(validProgress) ||
    base.identity !== local.identity ||
    base.identity !== remote.identity
  )
    return 'divergent_conflict';
  const same = (a: Progress, b: Progress) => a.position === b.position && a.deleted === b.deleted;
  if (same(local, remote)) return 'monotonic_merge';
  if (same(remote, base)) return 'local_ahead';
  if (same(local, base)) return 'remote_ahead';
  return !base.deleted &&
    !local.deleted &&
    !remote.deleted &&
    local.position >= base.position &&
    remote.position >= base.position
    ? 'monotonic_merge'
    : 'divergent_conflict';
}

export function retryDeadline(header: string, now: number): number {
  const value = header.trim();
  const delay = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - now;
  if (!Number.isFinite(delay)) throw new Error('Invalid Retry-After');
  return Math.min(Number.MAX_SAFE_INTEGER, now + Math.max(FLOOR, delay));
}

export function createScheduler(deps: SyncDependencies): Scheduler & {
  blockedUntil(scope: AccountScope): Promise<number>;
} {
  function transaction<T>(fn: (state: State) => T): Promise<T> {
    return deps.database.transact(['meta'], 'readwrite', (tx, finish) => {
      const store = tx.objectStore('meta');
      readRequest(tx, store.get(KEY), (previous: State | undefined) => {
        const state = previous ?? { key: KEY, rows: [] };
        const result = fn(state);
        store.put(state);
        finish(result);
      });
    });
  }
  function row(state: State, scope: AccountScope, create = false): Row | undefined {
    const key = scopeKey(scope);
    const found = state.rows.find((entry) => scopeKey(entry.scope) === key);
    if (found || !create) return found;
    if (state.rows.length >= LIMIT) throw new Error('Scheduler capacity reached');
    const next = { scope: { ...scope }, remote: [], blockedUntil: 0, tokenUntil: 0, revision: 0 };
    state.rows.push(next);
    return next;
  }
  async function allowed(scope: AccountScope): Promise<boolean> {
    const gate = await deps.preflight(scope);
    return (
      gate.enabled === true &&
      gate.consent === true &&
      gate.approvedEndpoint === true &&
      gate.accountId === scope.accountId
    );
  }
  const alarmName = (scope: AccountScope) => 'cs-108:' + scopeKey(scope);
  async function ensureAlarm(scope: AccountScope, deadline: number): Promise<void> {
    const name = alarmName(scope);
    const when = Math.max(deps.now() + FLOOR, deadline);
    const prior = await deps.alarms.get(name);
    if (!prior || prior.scheduledTime !== when) await deps.alarms.create(name, when);
  }
  return {
    cursor(scope) {
      return transaction((state) => row(state, scope)?.watermark);
    },
    blockedUntil(scope) {
      return transaction((state) => row(state, scope)?.blockedUntil ?? 0);
    },
    conflicts(scope) {
      return transaction((state) => row(state, scope)?.conflicts ?? []);
    },
    async reconcile(scope) {
      try {
        if (!(await allowed(scope))) return false;
        const before = await transaction((state) => {
          const entry = row(state, scope, true)!;
          return { cursor: entry.watermark, revision: entry.revision, blocked: entry.blockedUntil };
        });
        if (before.blocked > deps.now() || !(await allowed(scope))) return false;
        const delta = await deps.pull(scope, before.cursor);
        if (
          !valid(delta.watermark) ||
          !Array.isArray(delta.progress) ||
          delta.progress.length > 5000 ||
          !delta.progress.every(validProgress)
        )
          return false;
        const local = deps.localProgress ? await deps.localProgress(scope) : [];
        if (!Array.isArray(local) || local.length > 5000 || !local.every(validProgress))
          return false;
        const localById = new Map(local.map((item) => [item.identity, item]));
        if (
          localById.size !== local.length ||
          new Set(delta.progress.map((item) => item.identity)).size !== delta.progress.length ||
          !(await allowed(scope))
        )
          return false;
        const committed = await transaction((state) => {
          const entry = row(state, scope)!;
          if (entry.revision !== before.revision || entry.blockedUntil > deps.now())
            return undefined;
          const remote = new Map(entry.remote.map((item) => [item.identity, item]));
          const conflicts = new Map((entry.conflicts ?? []).map((item) => [item.identity, item]));
          const created: string[] = [];
          for (const item of delta.progress) {
            const prior = remote.get(item.identity);
            const current = localById.get(item.identity);
            if (prior && current && classify(prior, current, item) === 'divergent_conflict') {
              if (!conflicts.has(item.identity)) {
                conflicts.set(item.identity, {
                  identity: item.identity,
                  base: prior,
                  local: current,
                  remote: item,
                  observedAt: deps.now(),
                });
                created.push(item.identity);
              }
              // Preserve the original comparison base until an explicit resolution exists.
              continue;
            }
            if (!conflicts.has(item.identity)) remote.set(item.identity, item);
          }
          if (remote.size > 5000 || conflicts.size > 5000) return undefined;
          entry.remote = [...remote.values()];
          entry.conflicts = [...conflicts.values()];
          entry.watermark = delta.watermark;
          entry.revision++;
          return created;
        });
        if (!committed) return false;
        for (const identity of committed) {
          // Notifications are advisory; durable conflicts were committed with the cursor.
          try {
            deps.conflict(scope, identity);
          } catch {
            // A failing notification must not roll back a committed cursor.
          }
        }
        return true;
      } catch {
        return false;
      }
    },
    async acquire(scope) {
      if (!(await allowed(scope))) return false;
      return transaction((state) => {
        const entry = row(state, scope, true)!;
        const now = deps.now();
        if (entry.blockedUntil > now || entry.tokenUntil > now) return false;
        entry.tokenUntil = now + FLOOR;
        return true;
      });
    },
    async defer(scope, header) {
      const now = deps.now();
      let deadline: number;
      try {
        deadline = retryDeadline(header, now);
      } catch {
        // A malformed provider header must not discard the rate-limit signal.
        deadline = retryDeadline('60', now);
      }
      const blocked = await transaction((state) => {
        const entry = row(state, scope, true)!;
        entry.blockedUntil = Math.max(entry.blockedUntil, deadline);
        return entry.blockedUntil;
      });
      await ensureAlarm(scope, blocked);
    },
    async restoreAlarms() {
      const rows = await transaction((state) => state.rows);
      for (const entry of rows) {
        if (entry.blockedUntil > deps.now()) await ensureAlarm(entry.scope, entry.blockedUntil);
        else await deps.alarms.clear(alarmName(entry.scope));
      }
    },
  };
}
