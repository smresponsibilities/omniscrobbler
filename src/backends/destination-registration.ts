import type { Backend } from '../types';
import type {
  CapabilityDestination,
  DestinationCapabilities,
  DestinationFailureDecision,
  DestinationRequestPolicy,
} from './destination-contract';

type Transport = (url: string | URL, init?: RequestInit) => Promise<Response>;
type Descriptor = Pick<DestinationCapabilities, 'authMode' | 'uiAuthKind' | 'endpointKind'> &
  Partial<DestinationCapabilities>;

export function registerDestination(
  backend: Backend,
  factory: (transport: Transport) => Backend,
  descriptor: Descriptor,
  requestPolicy: DestinationRequestPolicy,
  fixedEndpoint?: string,
): CapabilityDestination {
  const capabilities: DestinationCapabilities = Object.freeze({
    availability: 'active',
    connectionAvailability: 'active',
    supportsHighWater: false,
    supportsIdempotencyKey: false,
    supportsNowPlaying: false,
    maxBatchSize: 1,
    consentFeature: 'tracker',
    needsResolution: backend.needsResolution !== false,
    selfHosted: descriptor.endpointKind === 'configured',
    errorTaxonomy: {
      preflightNetwork: 'retry',
      ambiguousMutation: 'uncertain',
      capacity: 'paused',
      authentication: 'paused',
      invalidPayload: 'failed',
    } as const,
    ...descriptor,
  });
  return {
    ...backend,
    capabilities,
    fixedEndpoint,
    requestPolicy,
    boundary: {
      classifyFailure(failure): DestinationFailureDecision {
        return {
          disposition:
            failure.kind === 'network'
              ? failure.phase === 'before-mutation'
                ? 'retry'
                : 'uncertain'
              : failure.kind === 'invalid-payload'
                ? 'failed'
                : 'paused',
          preserveHistory: true,
          mutationAllowed: false,
        };
      },
      async deliver(event, context) {
        if (capabilities.availability !== 'active') throw new Error('Destination disabled');
        // Fresh factory, scoped SDK transport: retain actual provider serialization and receipts.
        await factory(context.request).scrobble(event);
      },
    },
  };
}

/** Storage-only test fixtures predate descriptors. */
export function legacyConsentFeature(id: string): 'tracker' | 'webhook' {
  const features: Readonly<Record<string, 'tracker' | 'webhook'>> = { webhook: 'webhook' };
  return features[id] ?? 'tracker';
}

export function graphQLPolicy(
  reads: readonly string[],
  writes: readonly string[],
): DestinationRequestPolicy {
  return (endpoint, url, init) => {
    if (url.href !== endpoint.href || init.method !== 'POST' || typeof init.body !== 'string')
      return undefined;
    try {
      const query: unknown = JSON.parse(init.body).query;
      if (typeof query !== 'string') return undefined;
      const normalized = query.trim().replace(/\s+/g, ' ');
      if (reads.includes(normalized)) return 'read';
      if (writes.includes(normalized)) return 'mutation';
    } catch {
      // Unknown operations are denied.
    }
    return undefined;
  };
}
