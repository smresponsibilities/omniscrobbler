import type { LedgerDatabase } from '../ledger/database';

export interface AccountScope {
  readonly destination: string;
  readonly accountId: string;
}

export interface Progress {
  readonly identity: string;
  readonly position: number;
  readonly deleted: boolean;
}

export type Conflict = 'local_ahead' | 'remote_ahead' | 'monotonic_merge' | 'divergent_conflict';

export interface Delta {
  readonly watermark: string;
  readonly progress: readonly Progress[];
}

export interface Preflight {
  readonly enabled: boolean;
  readonly consent: boolean;
  readonly accountId: string;
  readonly approvedEndpoint: boolean;
}

export interface AlarmPort {
  get(name: string): Promise<{ readonly scheduledTime: number } | undefined>;
  create(name: string, scheduledTime: number): Promise<void>;
  clear(name: string): Promise<void>;
}

export interface ReconciliationConflict {
  readonly identity: string;
  readonly base: Progress;
  readonly local: Progress;
  readonly remote: Progress;
  readonly observedAt: number;
}

export interface SyncDependencies {
  readonly database: LedgerDatabase;
  readonly now: () => number;
  readonly alarms: AlarmPort;
  readonly preflight: (scope: AccountScope) => Promise<Preflight>;
  readonly pull: (scope: AccountScope, watermark?: string) => Promise<Delta>;
  readonly localProgress?: (scope: AccountScope) => Promise<readonly Progress[]>;
  readonly conflict: (scope: AccountScope, identity: string) => void;
}

export interface Scheduler {
  cursor(scope: AccountScope): Promise<string | undefined>;
  conflicts(scope: AccountScope): Promise<readonly ReconciliationConflict[]>;
  reconcile(scope: AccountScope): Promise<boolean>;
  acquire(scope: AccountScope): Promise<boolean>;
  defer(scope: AccountScope, retryAfter: string): Promise<void>;
  restoreAlarms(): Promise<void>;
}

export interface ReconcileImplementation {
  classify(base: Progress, local: Progress, remote: Progress): Conflict;
  createScheduler(deps: SyncDependencies): Scheduler;
}
