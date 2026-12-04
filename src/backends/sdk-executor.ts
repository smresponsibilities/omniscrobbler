import type { ScrobbleEvent } from '../types';
import { fetchWithTimeout } from '../core/net';
import type {
  CapabilityDestination,
  DeliveryDisposition,
  DestinationFailure,
  DestinationMutation,
  DestinationReadContext,
} from './destination-contract';

export interface SdkAccount {
  readonly accountId: string;
  readonly endpoint: string;
  readonly headers: Readonly<Record<string, string>>;
}

export type SdkOutcome =
  | { outcome: 'ok' }
  | { outcome: DeliveryDisposition; message: string; restoreAttempt: boolean };

class GateClosed extends Error {}
class Rejected extends Error {
  constructor(readonly failure: DestinationFailure) {
    super('Destination rejected request');
  }
}

function classify(
  adapter: CapabilityDestination,
  failure: DestinationFailure,
  dispatched: boolean,
): DeliveryDisposition {
  if (failure.kind === 'network' && dispatched) return 'uncertain';
  try {
    const decision = adapter.boundary.classifyFailure(failure);
    if (decision.preserveHistory !== true || decision.mutationAllowed !== false) return 'uncertain';
    if (failure.kind === 'capacity') return 'failed';
    if (failure.kind === 'authentication') return dispatched ? 'failed' : 'paused';
    if (failure.kind === 'invalid-payload') return 'failed';
    if (decision.disposition === 'retry' && !dispatched) return 'retry';
    return 'uncertain';
  } catch {
    return 'uncertain';
  }
}

/** Execute only after a committed claim. Authorization is rechecked by the queue before I/O. */
export async function executeDestination(
  adapter: CapabilityDestination,
  event: Readonly<ScrobbleEvent>,
  account: SdkAccount,
  authorize: () => Promise<boolean>,
): Promise<SdkOutcome> {
  let dispatched = false;
  let acknowledged = false;
  async function check(url: string): Promise<void> {
    if (!(await authorize()) || url !== account.endpoint) throw new GateClosed();
  }
  const read: DestinationReadContext = {
    async read(url) {
      await check(url);
      return fetchWithTimeout(fetch, url, { method: 'GET', headers: account.headers });
    },
    async query() {
      // No query operations are registered until the provider migration.
      throw new GateClosed();
    },
  };
  async function mutate(request: DestinationMutation): Promise<Response> {
    const { url, method, contentType, body } = request;
    if (
      !['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) ||
      typeof body !== 'string' ||
      !body.length ||
      typeof contentType !== 'string' ||
      !contentType.trim()
    )
      throw new Rejected({ kind: 'invalid-payload' });
    await check(url);
    const headers = new Headers(account.headers);
    headers.set('Content-Type', contentType);
    dispatched = true;
    const response = await fetchWithTimeout(fetch, url, { method, headers, body });
    if (!response.ok) {
      if (acknowledged)
        throw new Rejected({ kind: 'network', phase: 'possibly-dispatched' });
      if (response.status === 401) throw new Rejected({ kind: 'authentication' });
      if ([400, 404, 405, 415, 422].includes(response.status))
        throw new Rejected({ kind: 'invalid-payload' });
      throw new Rejected({ kind: 'network', phase: 'possibly-dispatched' });
    }
    acknowledged = true;
    return response;
  }
  try {
    await check(account.endpoint);
    await adapter.boundary.preflight?.(event, Object.freeze(read));
    await check(account.endpoint);
    if (adapter.encode) {
      // The encoder is called once; mutate sends its body verbatim.
      await mutate(adapter.encode(event));
    } else {
      // Multi-stage providers serialize each request once at the mutation boundary.
      await adapter.boundary.deliver(event, Object.freeze({ ...read, mutate }));
    }
    return { outcome: 'ok' };
  } catch (cause) {
    if (cause instanceof GateClosed) {
      return dispatched
        ? { outcome: 'uncertain', message: 'Delivery outcome uncertain', restoreAttempt: false }
        : { outcome: 'paused', message: 'Delivery authorization changed', restoreAttempt: true };
    }
    const failure: DestinationFailure =
      cause instanceof Rejected
        ? cause.failure
        : { kind: 'network', phase: dispatched ? 'possibly-dispatched' : 'before-mutation' };
    const outcome = classify(adapter, failure, dispatched);
    const message = outcome === 'uncertain' ? 'Delivery outcome uncertain' : 'Destination failed';
    return {
      outcome,
      message,
      restoreAttempt: outcome === 'paused' && !dispatched,
    };
  }
}
