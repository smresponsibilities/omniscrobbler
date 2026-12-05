import type { CapabilityDestination } from '../../backends/destination-contract';
import type { LedgerDatabase } from '../ledger/database';
import type { Ledger } from '../ledger/ledger';
import type { Provenance } from '../extractors/cascade-contract';

export type DiagnosticReason =
  | 'background-session'
  | 'preview-session'
  | 'stale-session'
  | 'unmatched-site'
  | 'missing-host-permission'
  | 'missing-consent'
  | 'paused'
  | 'short-playback'
  | 'threshold-not-met'
  | 'disabled-destination'
  | 'missing-id'
  | 'ambiguous-id'
  | 'account-mismatch'
  | 'rate-limited'
  | 'capacity-rejected'
  | 'transport-error'
  | 'uncertain'
  | 'eligible'
  | 'delivered';

export type DecisionEvidence =
  | { stage: 'arbitration'; reason: 'background' | 'preview' | 'stale' }
  | {
      stage: 'capture';
      matched: boolean;
      hostPermission: boolean;
      consent: boolean;
      paused: boolean;
      shortPlayback: boolean;
      thresholdMet: boolean;
      ambiguousIdentity?: boolean;
      extraction?: Provenance;
    }
  | {
      stage: 'destination';
      availability: 'active' | 'disabled';
      consent: boolean;
      accountMatches: boolean;
      identity: 'missing' | 'ambiguous' | 'resolved' | 'not-required';
      outcome:
        | 'eligible'
        | 'delivered'
        | 'rate-limited'
        | 'capacity-rejected'
        | 'transport-error'
        | 'uncertain';
    };

/** Internal producer input, not a content-script RPC contract. */
export interface DecisionInput {
  readonly tabId: number;
  readonly documentId: string;
  readonly observedAt: number;
  readonly siteUrl?: string;
  readonly eventId?: string;
  readonly destinationId?: string;
  readonly evidence: DecisionEvidence;
}

export interface DiagnosticRecord {
  readonly reason: DiagnosticReason;
  readonly observedAt: number;
  readonly extraction?: Provenance;
  readonly origin?: string;
  readonly eventId?: string;
  readonly destinationId?: string;
}

/** Version is opaque and binds the exact receipt generation, including its account. */
export interface TriageTarget {
  readonly eventId: string;
  readonly destinationId: string;
  readonly version: string;
}

export interface TriageRow {
  readonly target: TriageTarget;
  readonly outcomeAt: number;
  readonly retryAllowed: boolean;
  readonly reason?: DiagnosticReason;
}

export interface TriagePage {
  readonly rows: readonly TriageRow[];
  readonly next?: string;
}

export type TriageAction = 'confirm' | 'retry_once' | 'dismiss';

export interface TriageRequest {
  readonly target: TriageTarget;
  readonly action: TriageAction;
  readonly acknowledgeDuplicateRisk?: boolean;
}

export interface TriageAudit {
  readonly action: TriageAction;
  readonly at: number;
  readonly provenance: 'explicit-user';
  readonly outcome?: 'ok' | 'failed' | 'uncertain';
}

export type TriageResult =
  | { readonly status: 'confirmed' | 'dismissed' }
  | { readonly status: 'retried'; readonly outcome: 'ok' | 'failed' | 'uncertain' }
  | { readonly status: 'blocked' | 'stale' | 'invalid' };

export interface TriageDependencies {
  readonly ledger: Ledger;
  readonly database: LedgerDatabase;
  readonly destinations: readonly CapabilityDestination[];
  readonly now: () => number;
}

export interface TriageEngine {
  beginDocument(tabId: number, documentId: string): Promise<void>;
  forgetTab(tabId: number): Promise<void>;
  recordDecision(input: DecisionInput): Promise<void>;
  inspectTab(tabId: number): Promise<readonly DiagnosticRecord[]>;
  list(limit?: number, after?: string): Promise<TriagePage>;
  audit(target: TriageTarget): Promise<TriageAudit | undefined>;
  apply(request: TriageRequest): Promise<TriageResult>;
}

export interface TriageImplementation {
  createTriageEngine(dependencies: TriageDependencies): TriageEngine;
}
