import type { Backend, ScrobbleEvent } from '../types';

/** Auth protocol is independent of whether a flow is currently available. */
export type DestinationAuthMode =
  | 'none'
  | 'oauth-device'
  | 'oauth-redirect'
  | 'api-token'
  | 'userkey-digest'
  | 'secret-url'
  | 'custom-headers';

export type DestinationAvailability = 'active' | 'disabled';

/** Explicit UI selection; a PAT form and token+endpoint form are not interchangeable. */
export type DestinationUiAuthKind =
  | 'disabled'
  | 'device-code'
  | 'oauth-redirect'
  | 'personal-access-token'
  | 'instance-oauth'
  | 'instance-api-token'
  | 'kosync-userkey'
  | 'webhook-config'
  | 'secret-endpoint';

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
  /** Delivery availability; Kitsu is disabled. */
  readonly availability: DestinationAvailability;
  /** New connection availability; NeoDB existing credentials may still deliver. */
  readonly connectionAvailability: DestinationAvailability;
  readonly uiAuthKind: DestinationUiAuthKind;
  readonly endpointKind: 'fixed' | 'configured';
  readonly supportsHighWater: boolean;
  /** True only for a documented, verified server-side deduplication guarantee. */
  readonly supportsIdempotencyKey: boolean;
  /** Positive safe integer; default to one until batching is proven safe. */
  readonly maxBatchSize: number;
  readonly errorTaxonomy: DestinationErrorTaxonomy;
  readonly consentFeature: 'tracker' | 'webhook';
  readonly needsResolution: boolean;
  readonly selfHosted: boolean;
  /** True only for a destination with an implemented, opt-in now-playing contract. */
  readonly supportsNowPlaying?: boolean;
}

/** Opaque connection-generation identity, never a token, username or secret endpoint. */
export interface DestinationAccountBinding {
  readonly accountId: string;
  /** SHA-256 of the exact canonical approved endpoint, not its secret URL. */
  readonly approvedEndpointFingerprint: string;
}

/** Required on new ledger jobs and receipts. Old/unbound rows must never auto-send. */
export interface BoundDestinationIdentity {
  readonly accountId: string;
}

export type DestinationFailure =
  | { readonly kind: 'network'; readonly phase: 'before-mutation' | 'possibly-dispatched' }
  | { readonly kind: 'capacity' }
  | { readonly kind: 'authentication' }
  | { readonly kind: 'invalid-payload' };

export interface DestinationFailureDecision {
  readonly disposition: DeliveryDisposition;
  readonly preserveHistory: true;
  readonly mutationAllowed: false;
}

/** One provider-specific request. The SDK sends the exact serialized body without re-encoding. */
export interface DestinationMutation {
  readonly url: string;
  readonly method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  readonly contentType: string;
  readonly body: string;
}

/** Read-only operation identifier; the SDK validates the registered query and endpoint.
 * GraphQL read POSTs require an allowlisted operation, never a caller-supplied mutation body.
 */
export interface DestinationQuery {
  readonly operationId: string;
  readonly variables: Readonly<Record<string, unknown>>;
}

export interface DestinationReadContext {
  read(url: string): Promise<Response>;
  query(request: DestinationQuery): Promise<Response>;
}

/** SDK-owned transport tied to a committed claim and immutable credential snapshot.
 * Recheck consent, endpoint and active account before each request.
 */
export interface DestinationDeliveryContext extends DestinationReadContext {
  mutate(request: DestinationMutation): Promise<Response>;
  request(url: string | URL, init?: RequestInit): Promise<Response>;
}

/** Provider-specific checks only (e.g. remote high-water or a real KOSync digest).
 * The queue owns universal gates, claim and settlement. Disabled adapters never deliver.
 * All media mutations must use context.mutate; no independent fetch or separate encoder.
 */
export interface DestinationBoundary {
  preflight?(event: Readonly<ScrobbleEvent>, context: DestinationReadContext): Promise<void>;
  classifyFailure(failure: DestinationFailure): DestinationFailureDecision;
  deliver(event: Readonly<ScrobbleEvent>, context: DestinationDeliveryContext): Promise<void>;
}

/** Transition target. Legacy Backend fixtures remain unchanged during red-first development. */
export interface CapabilityDestination extends Backend {
  readonly capabilities: DestinationCapabilities;
  readonly boundary: DestinationBoundary;
  /** Optional single-request encoder; its serialized body is sent unchanged by the SDK. */
  encode?(event: Readonly<ScrobbleEvent>): DestinationMutation;
  /** Pinned exact endpoint for a fixed-endpoint adapter. */
  readonly fixedEndpoint?: string;
  readonly requestPolicy?: DestinationRequestPolicy;
}

/** Registered provider operations allowed through the scoped delivery transport. */
export type DestinationRequestPolicy = (
  endpoint: URL,
  request: URL,
  init: RequestInit,
) => 'read' | 'auth' | 'mutation' | undefined;
