import type { CapabilityDestination } from '../../backends/destination-contract';
import type { MediaKind } from '../../types';
import type { LedgerDatabase } from '../ledger/database';
import type { Ledger } from '../ledger/ledger';

export type IdentifierNamespace =
  | 'tmdb'
  | 'imdb'
  | 'tvdb'
  | 'mal'
  | 'anilist'
  | 'kitsu'
  | 'isbn'
  | 'neodb'
  | 'hardcover'
  | 'trakt'
  | 'simkl';

export interface MediaIdentifier {
  readonly namespace: IdentifierNamespace;
  readonly value: string | number;
  /** Mandatory for instance-local IDs. Never a token or a secret URL. */
  readonly scope?: string;
}

export interface CanonicalIdentifier extends MediaIdentifier {
  readonly value: string;
}

/** Explicitly established identity evidence, not a fuzzy title match. */
export interface IdentityEvidence {
  readonly kind: MediaKind;
  readonly identifiers: readonly MediaIdentifier[];
  readonly provenance: 'user-confirmed' | 'verified-provider';
}

export type IdentityLookup =
  | { readonly status: 'resolved'; readonly identifiers: readonly CanonicalIdentifier[] }
  | { readonly status: 'missing' | 'ambiguous' };

export interface MediaIdGraph {
  lookup(
    kind: MediaKind,
    observed: readonly MediaIdentifier[],
    required: readonly IdentifierNamespace[],
  ): IdentityLookup;
}

export type HistoryCursor = readonly [createdAt: number, eventId: string];

export interface BackfillTarget {
  readonly destinationId: string;
  readonly accountId: string;
}

export interface BackfillRequest {
  readonly target: BackfillTarget;
  readonly cutoff: number;
  readonly pageSize: number;
  /** Minimum interval between new delivery jobs for this destination/account. */
  readonly pacingMs: number;
}

export interface PreviewCounts {
  readonly eligible: number;
  readonly alreadyDelivered: number;
  readonly skippedUnsupportedMedia: number;
  readonly skippedMissingId: number;
  readonly skippedAmbiguousId: number;
  readonly skippedDisabledOrUnauthorized: number;
}

export interface BackfillPreview {
  readonly request: BackfillRequest;
  readonly counts: PreviewCounts;
  readonly total: number;
  /** Durable revision/fence, including the identity graph and source history. */
  readonly revision: string;
}

export type BackfillStatus = 'running' | 'paused' | 'cancelled' | 'blocked' | 'complete';

export interface BackfillCheckpoint {
  readonly id: string;
  readonly request: BackfillRequest;
  readonly status: BackfillStatus;
  readonly cursor?: HistoryCursor;
  readonly enqueued: number;
  readonly nextEligibleAt: number;
}

export interface BackfillEngine {
  /** Explicit graph evidence installation; must never edit original occurrences. */
  installGraph(evidence: readonly IdentityEvidence[]): Promise<void>;
  /** No writes, network traffic, permission prompts or credential changes. */
  preview(request: BackfillRequest): Promise<BackfillPreview>;
  /** Explicit user confirmation; reject stale preview, account or authorization. */
  start(request: BackfillRequest, preview: BackfillPreview): Promise<BackfillCheckpoint>;
  /** One bounded atomic step; no remote mutation here. */
  step(id: string, signal?: AbortSignal): Promise<BackfillCheckpoint>;
  checkpoint(id: string): Promise<BackfillCheckpoint | undefined>;
  pause(id: string): Promise<BackfillCheckpoint>;
  resume(id: string): Promise<BackfillCheckpoint>;
  cancel(id: string): Promise<BackfillCheckpoint>;
}

/** Production must supply the real registry, ledger and queue-owned authorization boundary. */
export interface BackfillDependencies {
  readonly ledger: Ledger;
  readonly database: LedgerDatabase;
  readonly destinations: readonly CapabilityDestination[];
  readonly now: () => number;
}

/** The implementation module is deliberately absent at the red-first checkpoint. */
export interface BackfillImplementation {
  createMediaIdGraph(evidence: readonly IdentityEvidence[]): MediaIdGraph;
  createBackfillEngine(dependencies: BackfillDependencies): BackfillEngine;
}
