import type { LedgerDatabase } from '../ledger/database';

export interface Observation {
  readonly tabId: number;
  readonly documentId: string;
  readonly canonicalKey: string;
  readonly kind: 'video' | 'reading';
  readonly progress: number;
  readonly observedAt: number;
  readonly audible: boolean;
  readonly focused: boolean;
  readonly pip: boolean;
  readonly playing: boolean;
  readonly preview: boolean;
  readonly explicitReplay?: boolean;
  readonly unit?: number;
}

export type Suppression = 'background' | 'preview' | 'scrub-back' | 'debounce' | 'stale';

export interface Decision {
  readonly occurrenceId?: string;
  readonly primaryTab?: number;
  readonly commit: boolean;
  readonly reason?: Suppression;
  readonly unit?: number;
  readonly readingReady?: boolean;
  readonly attentionInterruptedAt?: number;
}

export interface Arbitration {
  observe(input: Observation, audibleTabs?: readonly number[]): Promise<Decision>;
  flush(now: number): Promise<readonly Decision[]>;
}

export interface ArbitrationImplementation {
  createArbitration(deps: {
    readonly database: LedgerDatabase;
    readonly diagnostic: (reason: Suppression) => void;
  }): Arbitration;
}
