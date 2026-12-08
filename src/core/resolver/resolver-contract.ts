import type { MediaKind, ResolvedMedia } from '../../types';
import type { LedgerDatabase } from '../ledger/database';

export interface Lookup {
  readonly site: string;
  readonly kind: MediaKind;
  readonly title: string;
  readonly year?: number;
  readonly episode?: number;
}

export interface Candidate {
  readonly key: string;
  readonly media: ResolvedMedia;
  readonly episode?: number;
}

export type Resolution =
  | { readonly status: 'hit'; readonly media: ResolvedMedia; readonly source: 'pin' | 'cache' }
  | { readonly status: 'ambiguous' | 'miss' };

export interface Pin {
  /** Exact storage decision associated with a user-created pin. */
  readonly decisionKey?: string;
  readonly lookup: Lookup;
  readonly candidate: Candidate;
}

export interface ResolverDependencies {
  readonly database: LedgerDatabase;
  readonly now: () => number;
  readonly capacity: number;
  readonly search: (lookup: Lookup) => Promise<readonly Candidate[]>;
  readonly diagnostic: (reason: 'ambiguous') => void;
}

export interface Resolver {
  remember(candidate: Candidate): Promise<void>;
  byId(namespace: keyof ResolvedMedia['ids'], id: string | number): Promise<readonly Candidate[]>;
  resolve(lookup: Lookup): Promise<Resolution>;
  localCandidates(lookup: Lookup): Promise<readonly Candidate[]>;
  pin(pin: Pin): Promise<void>;
  unpin(lookup: Lookup): Promise<void>;
  exportPins(): Promise<readonly Pin[]>;
  clearMatches(): Promise<void>;
  importPins(pins: readonly Pin[], missingOnly?: boolean): Promise<void>;
}

export interface ResolverImplementation {
  normalize(title: string): string;
  score(left: string, right: string): number;
  createResolver(deps: ResolverDependencies): Resolver;
}
