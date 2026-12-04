import type { Backend, MediaKind, ScrobbleEvent } from '../types';

/** Capability claims describe verified guarantees, not guesses from a provider ID. */
export type DestinationAuthMode =
  | 'oauth-device'
  | 'oauth-redirect'
  | 'password'
  | 'api-token'
  | 'secret-url'
  | 'custom-headers';

export type DeliveryDisposition = 'retry' | 'uncertain' | 'failed' | 'paused';

export interface DestinationErrorTaxonomy {
  readonly preflightNetwork: 'retry';
  readonly ambiguousMutation: 'uncertain';
  readonly capacity: 'paused';
  readonly authentication: 'paused';
  readonly invalidPayload: 'failed';
}

export interface DestinationCapabilities {
  readonly authMode: DestinationAuthMode;
  readonly supportsHighWater: boolean;
  /** True only for a documented, verified server-side deduplication guarantee. */
  readonly supportsIdempotencyKey: boolean;
  /** Positive finite integer; use one until batching is proven safe. */
  readonly maxBatchSize: number;
  readonly errorTaxonomy: DestinationErrorTaxonomy;
  readonly consentFeature: 'tracker' | 'webhook';
  readonly needsResolution: boolean;
  readonly selfHosted: boolean;
}

export interface DestinationPreflight {
  readonly kind: MediaKind;
  readonly consentGranted: boolean;
  readonly endpointApproved: boolean;
  readonly authenticated: boolean;
  readonly accountMatches: boolean;
  readonly identityResolved: boolean;
  readonly capacityAvailable: boolean;
}

export type PreflightDenialReason =
  | 'consent'
  | 'endpoint'
  | 'authentication'
  | 'account'
  | 'identity'
  | 'unsupported-kind'
  | 'capacity';

export type PreflightResult =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly reason: PreflightDenialReason };

export type DestinationFailure =
  | { readonly kind: 'network'; readonly phase: 'before-mutation' | 'possibly-dispatched' }
  | { readonly kind: 'capacity' }
  | { readonly kind: 'authentication' }
  | { readonly kind: 'invalid-payload' };

export interface DestinationFailureDecision {
  readonly disposition: DeliveryDisposition;
  readonly preserveHistory: true;
  /** Never initiate a fresh media mutation as a side effect of classification. */
  readonly mutationAllowed: false;
}

/** Pure boundary contract; transport/claim ownership remains in the existing delivery path. */
export interface DestinationBoundary {
  preflight(input: DestinationPreflight): PreflightResult;
  classifyFailure(failure: DestinationFailure): DestinationFailureDecision;
  /** Actual provider request body projection, excluding transport credentials and ledger state. */
  encode(event: Readonly<ScrobbleEvent>): Readonly<Record<string, unknown>>;
}

/** Transition target. Legacy Backend fixtures stay valid until the migration is implemented. */
export interface CapabilityDestination extends Backend {
  readonly capabilities: DestinationCapabilities;
  readonly boundary: DestinationBoundary;
}
