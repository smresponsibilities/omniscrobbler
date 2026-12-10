import type { ScrobbleEvent } from '../types';
import { emit, type EvidenceSink } from '../core/hardening/evidence';
import { fetchWithTimeout, validateEndpointUrl } from '../core/net';
import { BeforeMediaMutationError, ConsentRequiredError } from '../core/data-consent';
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
  readonly refreshToken?: string;
  readonly allowLocalNetwork?: boolean;
}

export type SdkOutcome =
  { outcome: 'ok' } | { outcome: DeliveryDisposition; message: string; restoreAttempt: boolean };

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
  authorize: () => Promise<SdkAccount | undefined>,
  observer?: EvidenceSink,
  onRateLimit?: (header: string) => Promise<void>,
): Promise<SdkOutcome> {
  let dispatched = false;
  let acknowledged = false;
  let mutations = 0;
  async function observedFetch(raw: string, init: RequestInit): Promise<Response> {
    let response: Response;
    try {
      response = await fetchWithTimeout(fetch, raw, init);
    } catch (cause) {
      const aborted = cause instanceof Error && cause.name === 'AbortError';
      const timeout = aborted && cause.message === 'Endpoint request timed out.';
      await emit(observer, {
        stage: 'transport',
        reason: timeout ? 'timeout' : aborted ? 'aborted' : 'network',
      });
      throw cause;
    }
    if (response.status === 429 && onRateLimit) {
      await onRateLimit(response.headers.get('Retry-After') ?? '60');
    }
    const status = Math.floor(response.status / 100);
    if (status === 2 || status === 3 || status === 4 || status === 5) {
      await emit(observer, { stage: 'http', statusClass: `${status}xx` });
    }
    return response;
  }

  async function currentAccount(): Promise<SdkAccount> {
    const current = await authorize();
    if (
      !current ||
      current.accountId !== account.accountId ||
      current.endpoint !== account.endpoint
    )
      throw new GateClosed();
    return current;
  }

  async function check(url: string): Promise<SdkAccount> {
    const current = await currentAccount();
    if (url !== current.endpoint) throw new GateClosed();
    return current;
  }

  async function request(raw: string | URL, init: RequestInit = {}): Promise<Response> {
    const current = await currentAccount();
    const url = validateEndpointUrl(String(raw), {
      allowLocalNetwork: current.allowLocalNetwork,
    });
    const phase = adapter.requestPolicy?.(new URL(current.endpoint), url, init);
    if (!phase) throw new GateClosed();
    const actual = new Headers(init.headers);
    const expected = new Headers(current.headers);
    if (phase === 'auth') {
      const body = init.body;
      let refresh: unknown;
      if (body instanceof URLSearchParams) refresh = body.get('refresh_token');
      else if (typeof body === 'string') {
        try {
          refresh = JSON.parse(body).refresh_token;
        } catch {
          refresh = new URLSearchParams(body).get('refresh_token');
        }
      }
      if (!current.refreshToken || refresh !== current.refreshToken) throw new GateClosed();
    } else {
      for (const [name, value] of expected.entries()) {
        if (name === 'content-type' || name === 'idempotency-key') continue;
        if (actual.get(name) !== value) throw new GateClosed();
      }
      for (const name of ['authorization', 'x-auth-user', 'x-auth-key']) {
        if (actual.get(name) !== expected.get(name)) throw new GateClosed();
      }
    }
    if (phase === 'mutation') {
      dispatched = true;
      mutations += 1;
    }
    const response = await observedFetch(url.href, init);
    if (phase === 'mutation' && response.ok) acknowledged = true;
    return response;
  }
  const read: DestinationReadContext = {
    async read(url) {
      const current = await check(url);
      return observedFetch(url, { method: 'GET', headers: current.headers });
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
    const current = await check(url);
    const headers = new Headers(current.headers);
    headers.set('Content-Type', contentType);
    dispatched = true;
    mutations += 1;
    const response = await observedFetch(url, { method, headers, body });
    if (!response.ok) {
      if (acknowledged) throw new Rejected({ kind: 'network', phase: 'possibly-dispatched' });
      if (response.status === 429) throw Object.assign(new Error('Rate limited'), { status: 429 });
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
      await adapter.boundary.deliver(event, Object.freeze({ ...read, mutate, request }));
    }
    return { outcome: 'ok' };
  } catch (cause) {
    if (
      cause instanceof GateClosed ||
      (cause instanceof BeforeMediaMutationError && cause.cause instanceof GateClosed) ||
      cause instanceof ConsentRequiredError
    ) {
      return dispatched
        ? { outcome: 'uncertain', message: 'Delivery outcome uncertain', restoreAttempt: false }
        : { outcome: 'paused', message: 'Delivery authorization changed', restoreAttempt: true };
    }
    const http =
      cause instanceof Error && 'status' in cause && typeof cause.status === 'number'
        ? (cause as Error & { status: number; retryable?: boolean; authFailed?: boolean })
        : undefined;
    // A successful earlier mutation or multiple attempted mutations may have
    // changed remote state. Never retry or claim a definitive rejection in that case.
    if (acknowledged || mutations > 1) {
      return { outcome: 'uncertain', message: 'Delivery outcome uncertain', restoreAttempt: false };
    }
    const capacity = http?.status === 403 && http.retryable === false && !http.authFailed;
    if (capacity) {
      classify(adapter, { kind: 'capacity' }, dispatched);
      return { outcome: 'failed', message: 'HTTP 403', restoreAttempt: false };
    }
    if (http && !http.authFailed && (http.status === 403 || http.status === 429)) {
      classify(adapter, { kind: 'network', phase: 'before-mutation' }, false);
      return { outcome: 'retry', message: `HTTP ${http.status}`, restoreAttempt: false };
    }
    const failure: DestinationFailure =
      cause instanceof Rejected
        ? cause.failure
        : (http?.authFailed || http?.status === 401)
          ? { kind: 'authentication' }
          : http && http.status >= 400 && http.status < 500 && http.status !== 408
            ? { kind: 'invalid-payload' }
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
